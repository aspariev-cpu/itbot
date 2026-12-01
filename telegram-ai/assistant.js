const { randomUUID } = require('node:crypto');
const { buildContext, readDecision } = require('./context');
const { channelEnabled, transaction } = require('./settings');
const { reasons } = require('./actions');

const log = (event, item) => console.info(JSON.stringify({ component:'telegram_ai', event,
    ticketId:item?.ticket_id && String(item.ticket_id), messageId:(item?.claimed_id || item?.latest_id)?.toString() }));
const apiError = error => Number(error.response?.error_code) || 0;

function createAssistant({ pool, bot, groupId, withClientLock, recordMessage, generate, knowledge, actions, changed }) {
    let running;
    let timer;
    let intakeTimer;
    let stopped = true;
    let nextCleanup = 0;
    let nextRecovery = 0;
    const owner = randomUUID();
    const telegram = (method, body, timeout = 12000) =>
        bot.telegram.callApi(method, body, { signal: AbortSignal.timeout(timeout) });

    async function claim() {
        if (Date.now() >= nextCleanup) {
            await pool.query("DELETE FROM telegram_ai_updates WHERE received_at < now()-interval '7 days'");
            await pool.query("DELETE FROM telegram_ai_media WHERE updated_at < now()-interval '180 days'");
            nextCleanup = Date.now()+3600000;
        }
        if (Date.now() >= nextRecovery) {
            nextRecovery = Date.now()+15000;
            await pool.query("UPDATE telegram_ai_work SET state='failed',reason='Истекло время автоматической обработки',updated_at=now() " +
                "WHERE state IN ('queued','ready') AND first_at<now()-interval '30 minutes'");
            const recovered = await pool.query("UPDATE telegram_ai_work SET state=CASE WHEN state='sending' THEN 'unknown' " +
                "WHEN generation_attempts>=3 THEN 'failed' ELSE 'queued' END,reason=CASE WHEN state='sending' THEN " +
                "'Результат отправки неизвестен. Проверьте личный чат.' ELSE 'Процесс генерации был прерван' END,owner=NULL,lease_until=NULL,updated_at=now() " +
                "WHERE state IN ('sending','generating') AND lease_until<now()");
            if (recovered.rowCount) changed();
        }
        const { rows:[item] } = await pool.query("WITH picked AS (SELECT w.ticket_id FROM telegram_ai_work w " +
            "JOIN tickets t ON t.id=w.ticket_id AND t.status='new' WHERE w.state IN ('queued','ready') AND w.run_at<=now() " +
            "AND EXISTS(SELECT 1 FROM app_settings WHERE key='telegram_auto_reply' AND value->>'enabled'='true') " +
            "ORDER BY w.run_at,w.ticket_id LIMIT 1 FOR UPDATE OF w SKIP LOCKED) " +
            "UPDATE telegram_ai_work w SET claimed_id=latest_id,owner=$1,lease_until=now()+interval '2 minutes'," +
            "state='generating',generation_attempts=generation_attempts+CASE WHEN decision IS NULL THEN 1 ELSE 0 END,updated_at=now() " +
            "FROM picked,tickets t WHERE w.ticket_id=picked.ticket_id AND t.id=w.ticket_id " +
            "RETURNING w.*,t.telegram_id,t.thread_id", [owner]);
        return item;
    }

    async function update(db, item, sql, params = []) {
        const { rows:[current] } = await db.query("UPDATE telegram_ai_work SET " + sql +
            ',updated_at=now() WHERE ticket_id=$1 AND owner=$2 AND latest_id=$3 RETURNING *',
            [item.ticket_id,owner,item.claimed_id,...params]);
        return current;
    }

    async function releaseSuperseded(item) {
        const result = await pool.query("UPDATE telegram_ai_work SET state='queued',owner=NULL,lease_until=NULL,updated_at=now() " +
            "WHERE ticket_id=$1 AND owner=$2 AND state='generating' AND latest_id<>$3",[item.ticket_id,owner,item.claimed_id]);
        if (result.rowCount) log('batch_superseded',item);
    }

    async function notify(db, item, kind, summary) {
        if (!kind || !item.thread_id) return;
        const { rowCount } = await db.query("UPDATE telegram_ai_work SET notified_at=now() WHERE ticket_id=$1 " +
            "AND (notified_at IS NULL OR notified_at<now()-interval '30 minutes')",[item.ticket_id]);
        if (!rowCount) return;
        const text = 'ИИ: требуется внимание\nПричина: ' + reasons[kind] + '\nЗаявка: #' + item.ticket_id +
            (summary ? '\nСводка: ' + summary : '');
        await telegram('sendMessage',{chat_id:groupId,message_thread_id:Number(item.thread_id),text}).catch(() => log('staff_notification_error',item));
    }

    async function generateDecision(item) {
        if (item.decision) return item.decision;
        const shown = () => telegram('sendChatAction',{chat_id:String(item.telegram_id),action:'typing'},4000).catch(() => {});
        void shown();
        const typing = setInterval(shown,4000);
        typing.unref();
        try {
            const { rows:[message] } = await pool.query('SELECT message_type,body FROM telegram_crm_messages WHERE id=$1 AND ticket_id=$2',
                [item.claimed_id,item.ticket_id]);
            if (message?.message_type !== 'text' && !message?.body?.trim()) {
                return { reply:'Я передам вложение разработчику. Если можете, кратко опишите задачу текстом.',
                    summary:item.summary || '',handoff:'unknown',buttons:[] };
            }
            if (/(?:позовите|пригласите|соедините|переключите|хочу поговорить).{0,32}(?:человек|менеджер|оператор)|(?:talk|speak) to (?:a )?(?:human|manager)/iu.test(message?.body || '')) {
                return { reply:'Передам запрос разработчику. Пока можете добавить детали задачи.',
                    summary:item.summary || '',handoff:'human',buttons:[] };
            }
            log('batch_claimed',item);
            log('generation_started',item);
            const context = await buildContext(pool,item,knowledge,actions.catalog);
            const response = await generate(context);
            const result = readDecision(response.text,actions.allowedButtons);
            log('generation_finished',item);
            return result;
        } finally { clearInterval(typing); }
    }

    async function process(item) {
        let decision;
        try { decision = await generateDecision(item); }
        catch (error) {
            const retryable = Boolean(error.retryable) && item.generation_attempts < 3;
            const reason = error.safeForTelegram ? error.message : 'ИИ недоступен. Требуется ответ разработчика.';
            log(retryable ? 'provider_retry' : error.safeForTelegram && /лимит/i.test(reason) ? 'limit_reached' : 'provider_error',item);
            await withClientLock(item.telegram_id, async db => {
                if (retryable) {
                    const delay = Math.min(3600,Math.max(3,Number(error.retryAfter) || 3 * item.generation_attempts));
                    await update(db,item,"state='queued',owner=NULL,lease_until=NULL,run_at=now()+make_interval(secs=>$4),reason=$5",[delay,reason]);
                } else {
                    const failed = await update(db,item,"state='failed',owner=NULL,lease_until=NULL,reason=$4",[reason]);
                    if (failed) await notify(db,item,'error',item.summary);
                }
            });
            return;
        }

        await withClientLock(item.telegram_id, async db => {
            const reserved = await transaction(db, async tx => {
                const enabled = await channelEnabled(tx,true);
                const { rows:[ticket] } = await tx.query('SELECT status FROM tickets WHERE id=$1',[item.ticket_id]);
                if (!enabled || ticket?.status !== 'new') {
                    await update(tx,item,"state='cancelled',owner=NULL,lease_until=NULL,reason=$4",
                        [enabled ? 'Диалог закрыт или передан разработчику' : 'Автоответы отключены глобально']);
                    log(enabled ? 'human_control' : 'channel_disabled',item);
                    return null;
                }
                return update(tx,item,"state='sending',lease_until=now()+interval '2 minutes',decision=$4,summary=$5,send_attempts=send_attempts+1",
                    [JSON.stringify(decision),decision.summary || item.summary || null]);
            });
            if (!reserved) return;
            let response;
            try {
                response = await telegram('sendMessage', { chat_id:String(item.telegram_id), text:decision.reply,
                    ...(decision.buttons.length && { reply_markup:actions.markup(decision.buttons) }) });
                if (!Number.isSafeInteger(response?.message_id)) throw new Error('unconfirmed');
            } catch (error) {
                const code = apiError(error);
                const retry = code === 429 && reserved.send_attempts < 3;
                const known = code >= 400 && code < 500;
                const delay = Math.min(3600,Math.max(1,Number(error.response?.parameters?.retry_after) || 5));
                log(retry ? 'telegram_rate_limited' : 'telegram_error',item);
                const updated = await update(db,item,
                    "state=$4,owner=NULL,lease_until=NULL,run_at=now()+make_interval(secs=>$5),reason=$6",
                    [retry ? 'ready' : known ? 'failed' : 'unknown',delay,
                        retry ? 'Telegram ограничил частоту отправки' : known ? 'Telegram отклонил отправку ('+code+')' :
                            'Результат отправки неизвестен. Проверьте личный чат.']);
                if (updated && !retry) await notify(db,item,'error',decision.summary);
                return;
            }
            await transaction(db, async tx => {
                await recordMessage(tx,item.ticket_id,response,{origin:'ai',direction:'outbound',privateId:response.message_id});
                await update(tx,item,"state='sent',owner=NULL,lease_until=NULL,reason=NULL,private_message_id=$4",
                    [response.message_id]);
            });
            log('reply_sent',item);
            changed(item.ticket_id);
            if (item.thread_id) {
                try {
                    const copied = await telegram('copyMessage',{ chat_id:groupId,from_chat_id:String(item.telegram_id),
                        message_id:response.message_id,message_thread_id:Number(item.thread_id) });
                    await transaction(db,async tx => {
                        await tx.query('INSERT INTO ticket_messages(ticket_id,private_message_id,group_message_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
                            [item.ticket_id,response.message_id,copied.message_id]);
                        await recordMessage(tx,item.ticket_id,response,{origin:'ai',direction:'outbound',privateId:response.message_id,groupId:copied.message_id});
                        await tx.query('UPDATE telegram_ai_work SET group_message_id=$2 WHERE ticket_id=$1 AND private_message_id=$3',
                            [item.ticket_id,copied.message_id,response.message_id]);
                    });
                } catch {
                    await db.query("UPDATE telegram_ai_work SET reason='Клиенту отправлено. Копия в группе не подтверждена.' WHERE ticket_id=$1",
                        [item.ticket_id]);
                    log('mirror_error',item);
                }
            }
            await notify(db,item,decision.handoff,decision.summary);
        });
    }

    function tick() {
        if (stopped || running) return;
        running = (async () => {
            const item = await claim();
            if (!item) return;
            changed();
            try { await process(item); }
            finally { await releaseSuperseded(item); changed(); }
        })().catch(() => log('worker_error')).finally(() => { running = undefined; });
    }

    return {
        start() { if (!stopped) return; stopped = false; timer = setInterval(tick,2500); timer.unref(); tick(); },
        wake() {
            if (stopped || intakeTimer) return;
            intakeTimer = setTimeout(() => { intakeTimer=undefined; tick(); },2500);
            intakeTimer.unref();
        },
        async stop() { stopped = true; clearInterval(timer); clearTimeout(intakeTimer); await running; }
    };
}

module.exports = { createAssistant, log };
