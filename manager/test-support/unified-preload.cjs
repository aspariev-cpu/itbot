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

function external(kind, data) {
    return new Promise((resolve,reject) => {
        const id=++sequence;
        pending.set(id,{resolve,reject});
        process.send({external:{id,kind,data}});
    });
}

const fetchLocal = global.fetch;
global.fetch = async (url, options) => {
    const link = String(url);
    if (link === 'https://api.groq.com/openai/v1/chat/completions') {
        const result = await external('groq',JSON.parse(options.body));
        if (result.status) return Response.json({}, {status:result.status,headers:result.headers});
        return Response.json({choices:[{message:{content:JSON.stringify(result)}}],usage:{prompt_tokens:20,completion_tokens:10}});
    }
    if (!link.startsWith('http://127.0.0.1:')) throw new Error('Unmocked network request: ' + new URL(link).hostname);
    return fetchLocal(url,options);
};

let nextMessage = Date.now() % 10000000 + 1000;
let topic = 16;
Telegram.prototype.callApi = async (method, body) => {
    process.send?.({ method, ...(method === 'setWebhook' && { webhookUrl: body.url }),
        ...(['sendMessage','copyMessage','sendChatAction'].includes(method) && {body}) });
    switch (method) {
        case 'getMe': return { id: 1, is_bot: true, username: 'test_fixture_bot' };
        case 'setWebhook': return true;
        case 'createForumTopic': return { message_thread_id: ++topic };
        case 'sendMessage': {
            if (String(body.chat_id) !== '-100123' && body.text.startsWith('Ответ фикстуры')) {
                const failure = await external('telegram-send',body);
                if (failure?.status) throw Object.assign(new Error('Fixture Telegram error'),
                    {response:{error_code:failure.status,parameters:{retry_after:failure.retryAfter}}});
                if (failure?.unknown) throw new Error('Fixture transport timeout');
            }
            return { message_id: ++nextMessage, date: Math.floor(Date.now() / 1000), text: body.text };
        }
        case 'copyMessage': return { message_id: ++nextMessage };
        case 'sendChatAction':
        case 'editMessageText':
        case 'answerCallbackQuery':
        case 'closeForumTopic':
        case 'reopenForumTopic':
            return true;
        default: throw new Error('Unexpected mock Telegram call: ' + method);
    }
};
