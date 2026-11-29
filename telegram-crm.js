const fs = require('node:fs');
const path = require('node:path');
const schema = fs.readFileSync(path.join(__dirname, 'telegram-crm-schema.sql'), 'utf8');

function botDatabaseUrl(connectionString) {
    let url;
    try { url = new URL(connectionString); }
    catch { return connectionString; }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname.endsWith('.neon.tech')) return connectionString;
    const directHostname = url.hostname.replace(/^([^.]+)-pooler\./, '$1.');
    if (directHostname === url.hostname) return connectionString;
    // Bot operations hold a session advisory lock across separate transactions and Telegram calls.
    url.hostname = directHostname;
    return url.toString();
}

function describeMessage(message) {
    const types = ['photo','video','document','voice','audio','video_note'];
    const messageType = types.find(type => message[type]) || 'text';
    const file = messageType === 'photo' ? message.photo.at(-1) : message[messageType];
    const attachment = messageType !== 'text' && file ? [{
        type: messageType,
        file_id: file.file_id,
        file_unique_id: file.file_unique_id,
        file_name: file.file_name,
        mime_type: file.mime_type,
        file_size: file.file_size,
        duration: file.duration
    }] : [];
    return { type: messageType, body: String(message.text || message.caption || '').replace(/\0/g,'').slice(0,10000), attachments: attachment };
}

async function recordMessage(db, ticketId, message, { origin, direction, privateId, groupId = null }) {
    if(origin==='group'&&direction==='outbound'){
        await db.query("UPDATE telegram_crm_ai_modes SET enabled=false,revision=revision+1,reason='Разработчик взял диалог',updated_at=now() WHERE ticket_id=$1 AND enabled",[ticketId]);
        await db.query("UPDATE telegram_crm_outbox SET state='cancelled',last_error='Разработчик взял диалог',updated_at=now() WHERE ticket_id=$1 AND actor='telegram-ai' AND state='queued'",[ticketId]);
    }
    const content = describeMessage(message);
    const sentAt = Number.isFinite(Number(message.date)) && Number(message.date) > 0 ? new Date(Number(message.date) * 1000) : new Date();
    await db.query(`INSERT INTO telegram_crm_messages(ticket_id,private_message_id,group_message_id,direction,origin,message_type,body,attachments,sent_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
        ON CONFLICT(ticket_id,private_message_id) DO UPDATE SET group_message_id=coalesce(telegram_crm_messages.group_message_id,EXCLUDED.group_message_id)`,
        [ticketId, privateId, groupId, direction, origin, content.type, content.body, JSON.stringify(content.attachments), sentAt]);
}

function wakeService(raw) {
    if (!raw) return;
    try {
        const url = new URL(raw);
        if (url.protocol !== 'https:' || url.username || url.password) return;
        fetch(new URL('/health', url), { signal: AbortSignal.timeout(10000), redirect: 'error' }).catch(() => {});
    } catch { /* Optional wake-up; queued data remains durable. */ }
}

function createOutboxWorker({ pool, bot, groupId, withClientLock, logError }) {
    let busy = false;
    return async function runOutbox() {
        if (busy) return;
        busy = true;
        try {
            // Never resend an uncertain external delivery after a crash.
            await pool.query("UPDATE telegram_crm_outbox SET state='unknown',last_error='Отправка могла состояться. Проверьте чат.',updated_at=now() WHERE state='sending' AND updated_at < now()-interval '10 minutes'");
            // A closed or missing ticket is never a valid target.
            await pool.query("UPDATE telegram_crm_outbox o SET state='cancelled',last_error='Заявка закрыта или отсутствует.',updated_at=now() WHERE state='queued' AND NOT EXISTS (SELECT 1 FROM tickets t WHERE t.id=o.ticket_id AND t.status<>'closed')");
            const { rows:[next] } = await pool.query("SELECT o.id,t.telegram_id FROM telegram_crm_outbox o JOIN tickets t ON t.id=o.ticket_id WHERE o.state='queued' ORDER BY o.id LIMIT 1");
            if (!next) return;
            await withClientLock(next.telegram_id, async db => {
                await db.query(`UPDATE telegram_crm_outbox o SET state='cancelled',last_error='Условия автоответа изменились',updated_at=now()
                    WHERE o.id=$1 AND o.state='queued' AND o.actor='telegram-ai' AND NOT EXISTS (
                        SELECT 1 FROM telegram_crm_ai_modes a JOIN telegram_crm_messages m ON m.ticket_id=a.ticket_id
                        WHERE a.ticket_id=o.ticket_id AND a.enabled AND o.dedupe_key='telegram-ai:'||m.id::text
                        AND m.direction='inbound' AND m.sent_at>now()-interval '10 minutes'
                        AND NOT EXISTS (SELECT 1 FROM telegram_crm_messages x WHERE x.ticket_id=a.ticket_id AND x.id>m.id AND (x.direction='inbound' OR x.origin IN ('manager','group','ai')))
                    )`,[next.id]);
                const { rows:[job] } = await db.query(`UPDATE telegram_crm_outbox o SET state='sending',updated_at=now()
                    FROM tickets t WHERE o.id=$1 AND o.state='queued' AND t.id=o.ticket_id AND t.status<>'closed'
                    RETURNING o.*,t.telegram_id,t.thread_id`, [next.id]);
                if (!job) return;
                let message;
                try {
                    message = await bot.telegram.sendMessage(String(job.telegram_id), job.body);
                } catch (error) {
                    const code = error.response?.error_code;
                    // A transport error or server error may have accepted the send.
                    const rejected = Number.isInteger(code) && code >= 400 && code < 500;
                    await db.query('UPDATE telegram_crm_outbox SET state=$2,last_error=$3,updated_at=now() WHERE id=$1',
                        [job.id, rejected ? 'failed' : 'unknown', rejected ? `Telegram отклонил отправку (${code}).` : 'Результат отправки неизвестен. Проверьте чат.']);
                    return;
                }
                // Persist confirmed delivery before copying to the staff group.
                await db.query('BEGIN');
                try {
                    await recordMessage(db,job.ticket_id,message,{origin:job.actor==='telegram-ai'?'ai':'manager',direction:'outbound',privateId:message.message_id});
                    await db.query("UPDATE telegram_crm_outbox SET state='sent',private_message_id=$2,updated_at=now() WHERE id=$1",[job.id,message.message_id]);
                    await db.query('COMMIT');
                } catch (error) {
                    await db.query('ROLLBACK').catch(()=>{});
                    // Keep the reservation; it becomes unknown, not retried.
                    throw error;
                }
                if (job.thread_id) {
                    try {
                        const copied = await bot.telegram.copyMessage(groupId, String(job.telegram_id), message.message_id, {message_thread_id:Number(job.thread_id)});
                        await db.query('INSERT INTO ticket_messages(ticket_id,private_message_id,group_message_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[job.ticket_id,message.message_id,copied.message_id]);
                        await recordMessage(db,job.ticket_id,message,{origin:job.actor==='telegram-ai'?'ai':'manager',direction:'outbound',privateId:message.message_id,groupId:copied.message_id});
                        await db.query('UPDATE telegram_crm_outbox SET group_message_id=$2,updated_at=now() WHERE id=$1',[job.id,copied.message_id]);
                    } catch (error) {
                        await db.query("UPDATE telegram_crm_outbox SET last_error='Клиенту отправлено, копия в группе не подтверждена.',updated_at=now() WHERE id=$1",[job.id]);
                        logError('CRM: копия сообщения в группу',error);
                    }
                }
            });
        } catch (error) { logError('CRM: очередь Telegram',error); }
        finally { busy = false; }
    };
}
module.exports = { schema, botDatabaseUrl, describeMessage, recordMessage, createOutboxWorker, wakeService };
