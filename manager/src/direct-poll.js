'use strict';

// Only explicitly enabled, known conversations. The first observation is a baseline.
function createDirectPoll({ pool, instagram, directAi, settings, accountId, pageId, enabled, onUpdate = () => {}, log = console, now = Date.now }) {
    let busy = false;
    let blockedUntil = 0;
    let delay = 30000;
    const baselines = new Map();
    return async function poll() {
        if (busy || now() < blockedUntil) return;
        busy = true;
        try {
            if (!enabled() || !(await settings(pool)).enabled) { baselines.clear(); return; }
            const account = accountId();
            if (!/^\d+$/.test(account || '')) return;
            const owners = new Set([account, pageId()].filter(Boolean));
            const { rows } = await pool.query(`SELECT DISTINCT ON (c.id) c.id AS client_id,c.instagram_scoped_id AS participant,
                t.id,t.ig_conversation_id,t.status FROM clients c JOIN conversations t ON t.client_id=c.id
                WHERE c.direct_ai_mode='auto' AND c.instagram_scoped_id IS NOT NULL
                ORDER BY c.id,t.last_message_at DESC NULLS LAST,t.id DESC`);
            const active = rows.filter(t => !['closed','archived'].includes(t.status));
            const keys = new Set(active.map(t => t.ig_conversation_id));
            for (const key of baselines.keys()) if (!keys.has(key)) baselines.delete(key);
            let fetched = false;
            for (const thread of active) {
                try {
                    const result = await instagram.conversationMessages(thread.ig_conversation_id, { limit: 30 });
                    fetched = true;
                    const messages = (result.data || []).map(m => ({m, sender: m.from?.id, time: Date.parse(m.created_time)}))
                        .filter(x => typeof x.m.id === 'string' && x.m.id && Number.isFinite(x.time))
                        .sort((a,b) => b.time-a.time);
                    if (!messages.length) { baselines.set(thread.ig_conversation_id, now()); continue; }
                    const latest = messages[0];
                    const previous = baselines.get(thread.ig_conversation_id);
                    // Do not guess in case the latest timestamp is shared by multiple messages.
                    const ambiguous = messages.some((x,i) => i>0 && x.time===latest.time && x.m.id!==latest.m.id);
                    if (messages.some(x => !owners.has(x.sender) && x.sender !== thread.participant)) continue;
                    for (const {m,sender,time} of messages) {
                        const direction = owners.has(sender) ? 'outbound' : 'inbound';
                        const attachments = Array.isArray(m.attachments?.data) ? m.attachments.data : [];
                        const text = typeof m.message === 'string' ? m.message.replace(/\0/g,'').slice(0,10000) : null;
                        await pool.query(`INSERT INTO messages(ig_message_id,conversation_id,sender_id,direction,message_type,text,attachments,sent_at,raw)
                            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(ig_message_id) DO UPDATE SET
                            conversation_id=coalesce(messages.conversation_id,EXCLUDED.conversation_id)`,
                            [m.id,thread.id,direction==='outbound'?account:sender,direction,attachments.length?'attachment':'text',text,JSON.stringify(attachments),new Date(time),JSON.stringify(m)]);
                    }
                    if (previous === undefined) {
                        baselines.set(thread.ig_conversation_id, Math.max(now(),latest.time));
                        log.info('Instagram Direct polling baseline ready');
                        continue;
                    }
                    if (latest.time <= previous) continue;
                    if (!ambiguous && latest.sender === thread.participant && latest.time <= now() && now()-latest.time < 5*60*1000 && typeof latest.m.message === 'string' && latest.m.message.trim()) {
                        await directAi.ingest({recipient:account,sender:latest.sender,inboundId:latest.m.id,
                            text:latest.m.message.replace(/\0/g,'').slice(0,10000),attachments:Array.isArray(latest.m.attachments?.data)?latest.m.attachments.data:[],sentAt:new Date(latest.time),raw:latest.m});
                        log.info('Instagram Direct polling inbound processed');
                        onUpdate();
                    }
                    baselines.set(thread.ig_conversation_id, latest.time);
                } catch (error) {
                    const status = Number(error?.httpStatus);
                    const code = Number(error?.metaCode);
                    if (status === 429 || [4, 17, 32, 613, 80002, 80004].includes(code)) {
                        blockedUntil = now() + delay;
                        log.warn('Instagram Direct polling rate limited', { status, code, backoffMs: delay });
                        delay = Math.min(delay * 2, 30 * 60 * 1000);
                        return;
                    }
                    log.error('Instagram Direct polling conversation failed', error?.httpStatus || 'UNKNOWN');
                }
            }
            if (fetched) delay = 30000;
        } finally { busy = false; }
    };
}
module.exports = { createDirectPoll };
