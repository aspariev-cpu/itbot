const { Pool } = require('pg');
const { Telegram } = require('telegraf');

let sequence = 0;
const pending = new Map();
function query(sql, params) {
    return new Promise((resolve, reject) => {
        const id = ++sequence;
        pending.set(id, { resolve, reject });
        process.send({ database: { id, sql, params } });
    });
}

process.on('message', message => {
    if (message === 'shutdown') return process.emit('SIGTERM');
    const { id, result, failure } = message;
    const request = pending.get(id);
    if (!request) return;
    pending.delete(id);
    if (failure) request.reject(Object.assign(new Error(failure.message), failure));
    else request.resolve(result);
});

Pool.prototype.query = query;
Pool.prototype.connect = async () => ({ query, release() {} });
Pool.prototype.end = async () => {};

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
