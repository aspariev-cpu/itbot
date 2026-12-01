const { statSync, createReadStream } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');

const reasons = {
    order: 'Клиент готов обсудить заказ',
    human: 'Клиент просит связаться с разработчиком',
    quote: 'Нужен расчёт стоимости',
    brief: 'Клиент сформулировал требования',
    unknown: 'Нужна консультация разработчика',
    error: 'Ошибка автоматической обработки'
};

function createActions({ bot, publicDir, services, webAppUrl, pool }) {
    const assets = new Map();
    const buttons = new Map([
        ['miniapp', { text:'Открыть Mini App', web_app:{url:webAppUrl.href} }],
        ['request', { text:'Оставить заявку', callback_data:'contact' }],
        ['developer', { text:'Связаться с разработчиком', callback_data:'ai-developer' }]
    ]);
    const catalog = services.map(service => {
        const available = [];
        if (service.demo === 'dika') {
            const code = service.id + '-demo';
            buttons.set(code,{text:'Демо «' + service.name + '»',url:new URL('/demo/',webAppUrl).href});
            available.push(code);
        }
        for (const [field, method, label] of [['presentation','sendDocument','Презентация'],['video','sendVideo','Видео'],['cover','sendPhoto','Фото']]) {
            const relative = service[field];
            if (typeof relative !== 'string' || !/^\/(?:media|demo)\/[a-z0-9_.-]+$/i.test(relative)) continue;
            const path = join(publicDir, relative.slice(1));
            const stat = statSync(path,{throwIfNoEntry:false});
            if (!stat?.isFile()) continue;
            const code = service.id + '-' + field;
            assets.set(code,{path,method});
            buttons.set(code,{text:label + ' · ' + service.name,callback_data:'ai-asset:' + code});
            available.push(code);
        }
        return { name:service.name, description:service.description, features:service.features, buttons:available };
    });
    async function sendAsset(chatId, code) {
        const asset = assets.get(code);
        if (!asset) return null;
        if (!asset.key) {
            const hash = createHash('sha256').update(code);
            for await (const chunk of createReadStream(asset.path)) hash.update(chunk);
            asset.key = hash.digest('hex');
        }
        const { rows: [cached] } = await pool.query('SELECT file_id FROM telegram_ai_media WHERE asset=$1',[asset.key]);
        let result;
        try { result = await bot.telegram[asset.method](chatId,cached?.file_id || {source:asset.path}); }
        catch (error) {
            if (!cached || error.response?.error_code !== 400) throw error;
            result = await bot.telegram[asset.method](chatId,{source:asset.path});
        }
        const fileId = result.document?.file_id || result.video?.file_id || result.photo?.at(-1)?.file_id;
        if (fileId) await pool.query('INSERT INTO telegram_ai_media(asset,file_id) VALUES($1,$2) ' +
            'ON CONFLICT(asset) DO UPDATE SET file_id=EXCLUDED.file_id,updated_at=now()',[asset.key,fileId]).catch(() => {});
        return result;
    }

    return {
        catalog: { services:catalog, generalButtons:['miniapp','request','developer'] },
        allowedButtons: buttons,
        sendAsset,
        markup: codes => ({ inline_keyboard:(codes || []).filter(code => buttons.has(code)).map(code => [buttons.get(code)]) })
    };
}

module.exports = { createActions, reasons };
