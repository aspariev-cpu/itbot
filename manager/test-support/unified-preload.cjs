const { PGlite } = require('@electric-sql/pglite');
const { Pool } = require('pg');
const { Telegram } = require('telegraf');

const db = new PGlite();
const query = async (sql, params) => {
    const result = !params?.length
        ? (await db.exec(sql)).at(-1) : await db.query(sql, params);
    return { ...result, rowCount: result.affectedRows || result.rows.length };
};
Pool.prototype.query = query;
Pool.prototype.connect = async () => ({ query, release() {} });
Pool.prototype.end = () => db.close();

Telegram.prototype.callApi = async (method, body) => {
    process.send?.({ method, ...(method === 'setWebhook' && { webhookUrl: body.url }) });
    switch (method) {
        case 'getMe': return { id: 1, is_bot: true, username: 'test_fixture_bot' };
        case 'setWebhook': return true;
        case 'createForumTopic': return { message_thread_id: 17 };
        case 'sendMessage': return { message_id: 23, date: Math.floor(Date.now() / 1000), text: body.text };
        default: throw new Error('Unexpected mock Telegram call: ' + method);
    }
};


process.on('message', message => { if (message === 'shutdown') process.emit('SIGTERM'); });
