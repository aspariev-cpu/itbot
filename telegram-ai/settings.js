const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const schema = readFileSync(join(__dirname, 'schema.sql'), 'utf8');

async function transaction(db, action) {
    await db.query('BEGIN');
    try {
        const result = await action(db);
        await db.query('COMMIT');
        return result;
    } catch (error) {
        await db.query('ROLLBACK').catch(() => {});
        throw error;
    }
}

async function channelEnabled(db, lock = false) {
    const { rows: [row] } = await db.query("SELECT value FROM app_settings WHERE key='telegram_auto_reply'" + (lock ? ' FOR SHARE' : ''));
    return row?.value?.enabled === true;
}

async function enqueue(db, ticketId, messageId) {
    const { rows } = await db.query(
        "INSERT INTO telegram_ai_work(ticket_id,latest_id,run_at,state) " +
        "SELECT id,$2,now()+interval '2500 milliseconds','queued' FROM tickets WHERE id=$1 AND status='new' " +
        "AND EXISTS(SELECT 1 FROM app_settings WHERE key='telegram_auto_reply' AND value->>'enabled'='true' FOR SHARE) " +
        "AND (EXISTS(SELECT 1 FROM telegram_ai_work WHERE ticket_id=$1 AND state IN ('queued','generating','ready')) OR " +
        "(SELECT count(*) FROM telegram_ai_work WHERE state IN ('queued','generating','ready','sending'))<250) " +
        "ON CONFLICT(ticket_id) DO UPDATE SET latest_id=EXCLUDED.latest_id," +
        "first_at=CASE WHEN telegram_ai_work.state IN ('queued','generating') THEN telegram_ai_work.first_at ELSE now() END," +
        "run_at=CASE WHEN telegram_ai_work.state IN ('queued','generating') THEN " +
        "greatest(now(),least(telegram_ai_work.first_at+interval '8 seconds',EXCLUDED.run_at)) ELSE EXCLUDED.run_at END," +
        "state=CASE WHEN telegram_ai_work.state='generating' THEN 'generating' ELSE 'queued' END," +
        "generation_attempts=0,send_attempts=0,decision=NULL,reason=NULL,private_message_id=NULL,group_message_id=NULL,updated_at=now() " +
        "WHERE telegram_ai_work.latest_id<EXCLUDED.latest_id AND telegram_ai_work.state NOT IN ('sending','unknown') RETURNING ticket_id",
        [ticketId, messageId]);
    return rows.length > 0;
}

async function cancel(db, ticketId, reason) {
    await db.query("UPDATE telegram_ai_work SET state='cancelled',reason=$2,owner=NULL,lease_until=NULL,updated_at=now() " +
        "WHERE ticket_id=$1 AND state IN ('queued','generating','ready')", [ticketId, reason]);
}

module.exports = { schema, transaction, channelEnabled, enqueue, cancel };
