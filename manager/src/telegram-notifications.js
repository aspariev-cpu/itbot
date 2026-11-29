function directTelegramEnabled() {
    return process.env.TELEGRAM_NOTIFY_DIRECT_AI === 'true' &&
        Boolean(process.env.TELEGRAM_NOTIFICATION_BOT_TOKEN && process.env.TELEGRAM_NOTIFICATION_CHAT_ID);
}

async function queueDirectTelegram(db, event) {
    if (!directTelegramEnabled()) return;
    await db.query("INSERT INTO job_queue(kind,payload) VALUES('telegram_notify',$1)", [JSON.stringify({ event })]);
}

async function sendTelegramNotification(text) {
    const token = process.env.TELEGRAM_NOTIFICATION_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_NOTIFICATION_CHAT_ID;
    if (!/^\d+:[a-z0-9_-]+$/i.test(token || '') || !chatId) {
        throw new Error('Канал Telegram не настроен.');
    }
    let response;
    try {
        response = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: String(text).trim().slice(0, 3000) }),
            redirect: 'error',
            signal: AbortSignal.timeout(10000)
        });
        if (response.ok && (await response.json()).ok === true) return;
    } catch { /* Do not include the Telegram URL, token or raw API error in diagnostics. */ }
    throw new Error('Telegram не подтвердил доставку уведомления.');
}

async function checkTelegram() {
    const token = process.env.TELEGRAM_NOTIFICATION_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_NOTIFICATION_CHAT_ID;
    if (!/^\d+:[a-z0-9_-]+$/i.test(token || '') || !chatId) return false;
    const response = await fetch('https://api.telegram.org/bot' + token + '/getChat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId }), redirect: 'error', signal: AbortSignal.timeout(8000)
    });
    return response.ok && (await response.json()).ok === true;
}
module.exports = { directTelegramEnabled, queueDirectTelegram, sendTelegramNotification, checkTelegram };
