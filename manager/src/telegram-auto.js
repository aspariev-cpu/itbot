const crm = require('./telegram-crm');

async function channelSettings(db, { lock = false } = {}) {
    const { rows: [row] } = await db.query(
        "SELECT value FROM app_settings WHERE key='telegram_auto_reply'" + (lock ? ' FOR SHARE' : '')
    );
    return { enabled: row?.value?.enabled === true, newThreadsFrom: row?.value?.newThreadsFrom || null };
}

// Called inside a transaction so a settings change and queue cancellation are committed together.
async function setChannelEnabled(db, enabled) {
    const { rows: [row] } = await db.query("SELECT value FROM app_settings WHERE key='telegram_auto_reply' FOR UPDATE");
    const previous = row?.value?.enabled === true;
    const { rows: [updated] } = await db.query(
        "UPDATE app_settings SET value=jsonb_build_object('enabled',$1::boolean,'newThreadsFrom'," +
        "CASE WHEN $1::boolean THEN coalesce(value->>'newThreadsFrom',now()::text) ELSE NULL END),updated_at=now() " +
        "WHERE key='telegram_auto_reply' RETURNING value", [enabled]
    );
    if (!enabled) {
        await db.query(
            "UPDATE telegram_crm_outbox SET state='cancelled',last_error='Автоответы Telegram приостановлены',updated_at=now() " +
            "WHERE actor='telegram-ai' AND state='queued'"
        );
    } else if (!previous) {
        // A new activation should not answer messages received while the channel was paused.
        await db.query(
            'UPDATE telegram_crm_ai_modes a SET cursor_id=greatest(a.cursor_id,coalesce(' +
            '(SELECT max(m.id) FROM telegram_crm_messages m WHERE m.ticket_id=a.ticket_id),0)),revision=a.revision+1,updated_at=now() ' +
            'WHERE a.enabled'
        );
    }
    return updated.value;
}

async function enrollNewThreads(db, from) {
    if (!from) return;
    await db.query(
        "INSERT INTO telegram_crm_ai_modes(ticket_id,enabled,cursor_id,revision) SELECT t.id,true,0,1 FROM tickets t " +
        "WHERE t.created_at >= $1::timestamptz AND t.status <> 'closed' " +
        "AND NOT EXISTS (SELECT 1 FROM telegram_crm_ai_modes a WHERE a.ticket_id=t.id) " +
        "AND EXISTS (SELECT 1 FROM telegram_crm_messages m WHERE m.ticket_id=t.id AND m.direction='inbound' " +
        "AND m.sent_at > now()-interval '10 minutes') " +
        "AND NOT EXISTS (SELECT 1 FROM telegram_crm_messages m WHERE m.ticket_id=t.id AND m.direction='outbound' " +
        "AND m.origin IN ('manager','group')) ORDER BY t.id LIMIT 25 ON CONFLICT(ticket_id) DO NOTHING", [from]
    );
}

// Must run inside a transaction. Same advisory key as the original bot.
async function lockTicket(db,id){
    const {rows:[ticket]}=await db.query('SELECT telegram_id FROM tickets WHERE id=$1',[id]);
    if(!ticket)return false;
    await db.query('SELECT pg_advisory_xact_lock($1::bigint)',[ticket.telegram_id]);
    return true;
}
async function setMode(db,id,enabled,reason=null){
    const {rows:[row]}=await db.query(`INSERT INTO telegram_crm_ai_modes(ticket_id,enabled,cursor_id,revision,reason)
        SELECT t.id,$2,coalesce((SELECT max(id) FROM telegram_crm_messages WHERE ticket_id=t.id),0),1,$3
        FROM tickets t WHERE t.id=$1 AND (NOT $2::boolean OR t.status<>'closed')
        ON CONFLICT(ticket_id) DO UPDATE SET enabled=EXCLUDED.enabled,cursor_id=EXCLUDED.cursor_id,
        revision=telegram_crm_ai_modes.revision+1,reason=EXCLUDED.reason,updated_at=now() RETURNING enabled,reason`,[id,enabled,reason]);
    if(row)await db.query("UPDATE telegram_crm_outbox SET state='cancelled',last_error='Режим ИИ изменён',updated_at=now() WHERE ticket_id=$1 AND actor='telegram-ai' AND state='queued'",[id]);
    return row;
}
async function claim(db){
    const {rows:[row]}=await db.query(`WITH candidate AS (
        SELECT a.ticket_id,a.revision,m.id,m.body,m.message_type FROM telegram_crm_ai_modes a
        JOIN tickets t ON t.id=a.ticket_id AND t.status<>'closed'
        JOIN LATERAL (SELECT id,body,message_type,sent_at FROM telegram_crm_messages WHERE ticket_id=a.ticket_id AND direction='inbound' ORDER BY id DESC LIMIT 1) m ON true
        WHERE a.enabled AND m.id>a.cursor_id AND m.sent_at>now()-interval '10 minutes'
        AND NOT EXISTS (SELECT 1 FROM telegram_crm_messages x WHERE x.ticket_id=a.ticket_id AND x.id>m.id AND x.direction='outbound' AND x.origin IN ('manager','group','ai'))
        AND NOT EXISTS (SELECT 1 FROM telegram_crm_outbox o WHERE o.ticket_id=a.ticket_id AND o.state IN ('queued','sending','unknown'))
        ORDER BY m.id LIMIT 1 FOR UPDATE OF a SKIP LOCKED
    ) UPDATE telegram_crm_ai_modes a SET cursor_id=c.id,updated_at=now() FROM candidate c WHERE a.ticket_id=c.ticket_id
        RETURNING a.ticket_id,a.revision,c.id,c.body,c.message_type`);
    return row;
}
async function current(db,item){
    const {rows:[row]}=await db.query(`SELECT a.ticket_id FROM telegram_crm_ai_modes a JOIN tickets t ON t.id=a.ticket_id
        WHERE a.ticket_id=$1 AND a.enabled AND a.revision=$2 AND a.cursor_id=$3 AND t.status<>'closed'
        AND NOT EXISTS (SELECT 1 FROM telegram_crm_messages m WHERE m.ticket_id=a.ticket_id AND m.id>$3 AND (m.direction='inbound' OR m.origin IN ('manager','group','ai')))
        AND NOT EXISTS (SELECT 1 FROM telegram_crm_outbox o WHERE o.ticket_id=a.ticket_id AND o.state IN ('queued','sending','unknown'))`,[item.ticket_id,item.revision,item.id]);
    return Boolean(row);
}
function createTelegramAuto({pool,transaction,generate,knowledge,redact,wake=crm.wakeBot}){
    let busy=false;
    return async function run(){
        if(busy)return;
        busy=true;
        try{
            if(!await crm.hasBotTables(pool))return;
            const item = await transaction(async db => {
                const { enabled, newThreadsFrom } = await channelSettings(db, { lock: true });
                if (!enabled) return null;
                await enrollNewThreads(db, newThreadsFrom);
                return claim(db);
            });
            if(!item)return;
            let result;
            try{
                if(item.message_type!=='text'||!item.body.trim()||/(?:позовите|пригласите|соедините|переключите|хочу поговорить).{0,32}(?:человек|менеджер|оператор)|(?:talk|speak) to (?:a )?(?:human|manager)/iu.test(item.body))result={handoff:true};
                else result=await crm.makeDraft(pool,item.ticket_id,{generate,knowledge,redact,automatic:true});
            }catch{result={error:'ИИ недоступен или исчерпан лимит'};}
            const queued=await transaction(async db=>{
                if (!(await channelSettings(db, { lock: true })).enabled) return false;
                if(!await lockTicket(db,item.ticket_id)||!await current(db,item))return false;
                if(!result?.draft||result.handoff){
                    const reason=result?.error||'Требуется ответ менеджера';
                    await setMode(db,item.ticket_id,false,reason);
                    await db.query("INSERT INTO notifications(kind,title,body,source_key) VALUES('ai','Telegram: требуется менеджер',$1,$2) ON CONFLICT(source_key) DO NOTHING",[reason,'telegram-ai:'+item.id]);
                    return false;
                }
                const job=await crm.queueReply(db,item.ticket_id,'🤖 ITCherkessk AI\n'+result.draft,'telegram-ai:'+item.id,'telegram-ai');
                return Boolean(job);
            });
            if(queued)wake();
        }finally{busy=false;}
    };
}
module.exports={channelSettings,setChannelEnabled,lockTicket,setMode,claim,current,createTelegramAuto};
