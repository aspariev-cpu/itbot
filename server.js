require('dotenv').config();
const express = require('express');
const { Telegraf, Markup } = require('telegraf');
const { Pool } = require('pg');
const { registerInstagram } = require('./instagram');
const crmBridge = require('./telegram-crm');
const aiSettings = require('./telegram-ai/settings');
const { createAssistant, log: logAi } = require('./telegram-ai/assistant');
const { createActions } = require('./telegram-ai/actions');
const { createTelegramProvider } = require('./telegram-ai/provider');
const { findAiKnowledge } = require('./manager/src/ai-simulation');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const services = require('./public/services.json');
const directions = require('./public/project.json');

const { BOT_TOKEN, WEBAPP_URL, DATABASE_URL, PORT = 3000 } = process.env;
const GROUP_ID = process.env.GROUP_ID?.trim();
const admins = new Set((process.env.ADMIN_IDS || '').split(',').map(id => id.trim()).filter(Boolean));
if (!BOT_TOKEN || !WEBAPP_URL || !DATABASE_URL || !/^-100\d+$/.test(GROUP_ID) ||
    !admins.size || [...admins].some(id => !/^[1-9]\d*$/.test(id))) {
    throw new Error('Заполните BOT_TOKEN, WEBAPP_URL, GROUP_ID, ADMIN_IDS и DATABASE_URL по .env.example');
}
const webAppUrl = new URL(WEBAPP_URL);
if (webAppUrl.protocol !== 'https:') throw new Error('WEBAPP_URL должен начинаться с https://');

const brand = 'IT Черкесск';
const embedded = process.env.ITCHERKESSK_UNIFIED === 'true';
const pool = embedded ? require('./manager/src/db').pool : new Pool({
    connectionString: crmBridge.botDatabaseUrl(DATABASE_URL),
    application_name: 'itcherkessk-telegram',
    connectionTimeoutMillis: 5000,
    ...(process.env.DB_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : {})
});
const bot = new Telegraf(BOT_TOKEN);
// Send Telegram requests separately so their results are available even in webhook handlers.
bot.telegram.webhookReply = false;
const app = express();
const publicDir = path.join(__dirname, 'public');
const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const webhookPath = '/telegram/webhook';
const useWebhook = process.env.RENDER === 'true' || process.env.BOT_WEBHOOK === 'true';
const webhookSecret = crypto.createHmac('sha256', BOT_TOKEN).update('it-cherkessk:webhook').digest('hex');
const serviceById = new Map(services.map(service => [service.id, service]));
const labels = { new: 'Новая', working: 'В работе', closed: 'Закрыта' };
const timeFormat = new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Moscow'
});
const privateMenu = () => Markup.inlineKeyboard([
    [Markup.button.webApp('🚀 Открыть возможности', webAppUrl.href)],
    [Markup.button.callback('💬 Связаться с разработчиком', 'contact')]
]);
const allowedMedia = ['text', 'photo', 'video', 'document', 'voice', 'audio', 'video_note'];
const updates = ['message', 'callback_query'];
let httpServer;
let ready = false;
let crmTimer;
let outboxRun;
let assistant;
let aiActions;
const processCrmOutbox = crmBridge.createOutboxWorker({pool,bot,groupId:GROUP_ID,withClientLock,logError,allowLegacyAi:!embedded,onChange:wakeManager});
function runCrmOutbox() {
    if (!ready || outboxRun) return;
    outboxRun = processCrmOutbox().finally(() => { outboxRun = undefined; });
}
function startCrmOutbox() {
    ready = true;
    void runCrmOutbox();
    crmTimer = setInterval(runCrmOutbox, 1500);
    crmTimer.unref();
}
let notifyManager;
function wakeManager(ticketId) {
    if (embedded) notifyManager?.(ticketId);
    else crmBridge.wakeService(process.env.CRM_MANAGER_URL);
}

function logError(operation, error) {
    console.error(operation, error.response?.description || error.message);
}

function mediaFile(url) {
    if (!url || !/^\/media\/[a-z\d_.-]+$/i.test(url)) return null;
    const file = path.join(publicDir, url.slice(1));
    return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

function validateInitData(raw) {
    if (typeof raw !== 'string' || raw.length > 10000) throw new Error('Нет данных Telegram');
    const params = new URLSearchParams(raw);
    const hash = params.get('hash');
    params.delete('hash');
    if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) throw new Error('Неверная подпись');

    const data = [...params.entries()]
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([key, value]) => `${key}=${value}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const expected = crypto.createHmac('sha256', secret).update(data).digest();
    if (!crypto.timingSafeEqual(expected, Buffer.from(hash, 'hex'))) throw new Error('Неверная подпись');
    const age = Date.now() / 1000 - Number(params.get('auth_date'));
    if (!Number.isFinite(age) || age > 86400 || age < -60) throw new Error('Откройте приложение заново');

    const user = JSON.parse(params.get('user'));
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) throw new Error('Нет пользователя');
    return user;
}

function readProject(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const project = directions.flatMap(direction => {
        const selected = input[direction.id];
        if (!Array.isArray(selected)) return [];
        return [{
            name: direction.name,
            features: direction.features.filter(feature => selected.includes(feature))
        }];
    });
    return project.length ? project : null;
}

async function withClientLock(userId, action) {
    const db = await pool.connect();
    let locked = false;
    let releaseError;
    try {
        await db.query('SELECT pg_advisory_lock($1::bigint)', [userId]);
        locked = true;
        return await action(db);
    } finally {
        if (locked) {
            try {
                const { rows: [row] } = await db.query('SELECT pg_advisory_unlock($1::bigint) AS unlocked', [userId]);
                if (row?.unlocked !== true) throw new Error('Блокировка клиента отсутствует на текущем подключении.');
            } catch (error) {
                releaseError = error;
                logError('PostgreSQL unlock', error);
            }
        }
        db.release(releaseError);
    }
}

function cardText(row) {
    const lines = [
        `Заявка №${row.id}`,
        `Клиент: ${row.name}${row.username ? ' · @' + row.username : ''}`,
        `Telegram ID: ${row.telegram_id}`,
        `Услуга: ${serviceById.get(row.service)?.name || 'Общая консультация'}`,
        `Обращение: ${timeFormat.format(row.created_at)} МСК`,
        `Статус: ${labels[row.status]}`
    ];
    if (row.developer_id) lines.push(`Ответственный: ${row.developer_id}`);
    if (row.accepted_at) lines.push(`Принята: ${timeFormat.format(row.accepted_at)} МСК`);
    if (row.closed_at) lines.push(`Закрыта: ${timeFormat.format(row.closed_at)} МСК`);
    if (row.project) {
        lines.push('', 'Параметры проекта');
        for (const part of row.project) {
            lines.push(part.features.length ? `• ${part.name}: ${part.features.join(', ')}` : `• ${part.name}`);
        }
    }
    return lines.join('\n');
}

function cardKeyboard(row) {
    if (row.status === 'closed') return { inline_keyboard: [] };
    const buttons = [];
    if (assistant && row.status === 'working') buttons.push(Markup.button.callback('Передать ИИ', 'resume:' + row.id));
    if (row.status === 'new') buttons.push(Markup.button.callback('Взять в работу', `work:${row.id}`));
    buttons.push(Markup.button.callback('Закрыть заявку', `close:${row.id}`));
    const rows = [buttons];
    if (assistant) rows.push([Markup.button.callback('Сводка', 'summary:' + row.id),
        Markup.button.callback('О клиенте', 'client:' + row.id)]);
    return Markup.inlineKeyboard(rows).reply_markup;
}

async function refreshCard(row) {
    try {
        if (row.card_message_id) {
            await bot.telegram.editMessageText(GROUP_ID, Number(row.card_message_id), undefined, cardText(row), {
                reply_markup: cardKeyboard(row)
            });
        } else {
            const message = await bot.telegram.sendMessage(GROUP_ID, cardText(row), {
                message_thread_id: Number(row.thread_id), reply_markup: cardKeyboard(row)
            });
            return message.message_id;
        }
    } catch (error) {
        if (!error.response?.description?.includes('message is not modified')) throw error;
    }
    return row.card_message_id;
}

async function latestTicket(db, userId, openOnly = false) {
    const result = await db.query(
        "SELECT * FROM tickets WHERE telegram_id=$1 AND (NOT $2::boolean OR status!='closed') ORDER BY id DESC LIMIT 1",
        [userId, openOnly]
    );
    return result.rows[0];
}

async function changeStatus(db, update, params, actorId) {
    const actor = params.length + 1;
    const { rows: [row] } = await db.query(
        `WITH changed AS (${update}), recorded AS (
            INSERT INTO ticket_status_history(ticket_id,status,actor_id)
            SELECT id,status,$${actor} FROM changed
         )
         SELECT * FROM changed`, [...params, actorId]
    );
    return row;
}

async function createTicket(db, user, service, project) {
    let topic;
    await db.query('BEGIN');
    try {
        const name = [user.first_name, user.last_name].filter(Boolean).join(' ').slice(0, 100) || 'Клиент';
        const { rows: [row] } = await db.query(
            'INSERT INTO tickets(telegram_id,name,username,service,project) VALUES($1,$2,$3,$4,$5) RETURNING *',
            [user.id, name, user.username || null, service, project ? JSON.stringify(project) : null]
        );
        const forum = await bot.telegram.createForumTopic(GROUP_ID, `#${row.id} · ${name}`.slice(0, 120));
        topic = forum.message_thread_id;
        row.thread_id = topic;
        row.card_message_id = await refreshCard(row);
        await db.query('UPDATE tickets SET thread_id=$1, card_message_id=$2 WHERE id=$3', [
            topic, row.card_message_id, row.id
        ]);
        await db.query('COMMIT');
        wakeManager(row.id);
        return row;
    } catch (error) {
        const rolledBack = await db.query('ROLLBACK').then(() => true, () => false);
        if (topic && rolledBack) {
            await bot.telegram.deleteForumTopic(GROUP_ID, topic).catch(e => logError('Удаление темы', e));
        }
        throw error;
    }
}

async function deliverWelcome(db, user, row) {
    if (!row.greeted_at) {
        try {
            const welcome = await bot.telegram.sendMessage(user.id,
                `Здравствуйте, ${user.first_name || row.name}! 👋\n\nСпасибо за интерес к нашим услугам.\n\nПока разработчик подключается к диалогу, можете познакомиться с презентацией или сразу рассказать о своём проекте.`);
            await crmBridge.recordMessage(db,row.id,welcome,{origin:'bot',direction:'outbound',privateId:welcome.message_id});
        } catch (error) {
            if ([400, 403].includes(error.response?.error_code) &&
                /chat not found|bot was blocked|can't initiate|can not initiate|forbidden/i.test(error.response.description)) {
                return false;
            }
            throw error;
        }
        await db.query('UPDATE tickets SET greeted_at=now() WHERE id=$1', [row.id]);
    }

    const video = mediaFile(serviceById.get(row.service)?.video);
    if (video && !row.promo_sent_at) {
        try {
            const promo = await bot.telegram.sendVideo(user.id, { source: video }, { supports_streaming: true });
            await crmBridge.recordMessage(db,row.id,promo,{origin:'bot',direction:'outbound',privateId:promo.message_id});
            await db.query('UPDATE tickets SET promo_sent_at=now() WHERE id=$1', [row.id]);
        } catch (error) {
            logError('Проморолик', error);
        }
    }
    return true;
}

async function contact(user, service, project, resumeOnly = false) {
    return withClientLock(user.id, async db => {
        const existing = await latestTicket(db, user.id, true);
        if (resumeOnly && !existing) return null;
        const row = existing || await createTicket(db, user, service, project);
        const updateService = service !== 'general' && service !== existing?.service;
        if (existing && (project || updateService)) {
            const result = await db.query(
                `UPDATE tickets SET service=$1, project=COALESCE($2,project),
                    promo_sent_at=CASE WHEN service=$1 THEN promo_sent_at END, updated_at=now()
                 WHERE id=$3 RETURNING *`,
                [updateService ? service : row.service, project ? JSON.stringify(project) : null, row.id]
            );
            Object.assign(row, result.rows[0]);
            const cardId = await refreshCard(row);
            if (!row.card_message_id) {
                await db.query('UPDATE tickets SET card_message_id=$1 WHERE id=$2', [cardId, row.id]);
            }
        }
        const notified = await deliverWelcome(db,user,row);
        wakeManager(row.id);
        return {id:row.id,notified};
    });
}

const ticketJson = express.json({ limit: '16kb' });
app.get('/health', async (_, res) => {
    if (!ready) return res.status(503).json({ ok: false });
    try {
        await pool.query('SELECT 1');
        return res.json({ ok: true });
    } catch {
        return res.status(503).json({ ok: false });
    }
});
app.get('/api/config', (_, res) => {
    res.set('Cache-Control', 'no-cache');
    res.json({
        botUsername: bot.botInfo?.username,
        services: services.map(service => ({
            ...service,
            video: mediaFile(service.video) ? service.video : null,
            presentation: mediaFile(service.presentation) ? service.presentation : null
        }))
    });
});
app.post('/api/tickets', ticketJson, async (req, res) => {
    let user;
    try {
        user = validateInitData(req.body?.initData);
    } catch {
        return res.status(401).json({ error: 'Откройте приложение заново через Telegram.' });
    }
    const { service, project } = req.body;
    if (service !== 'general' && !serviceById.has(service)) {
        return res.status(400).json({ error: 'Неизвестная услуга.' });
    }
    try {
        const result = await contact(user, service, readProject(project));
        return res.json({ ok: true, ...result });
    } catch (error) {
        logError('Создание обращения', error);
        return res.status(500).json({ error: 'Не удалось обработать заявку. Попробуйте ещё раз.' });
    }
});
if (useWebhook) {
    const handleWebhook = bot.webhookCallback(webhookPath, { secretToken: webhookSecret });
    app.post(webhookPath, express.json({ limit: '128kb' }), (req, res, next) => {
        handleWebhook(req, res, next).catch(next);
    });
}


bot.use(async (ctx, next) => {
    ctx.telegram.webhookReply = false;
    await next();
});
registerInstagram(app, bot, pool, admins, webAppUrl.origin);
app.use(express.static(publicDir));

bot.start(async ctx => {
    if (ctx.chat.type !== 'private') return;
    if (ctx.startPayload === 'contact' && await contact(ctx.from, 'general', null, true)) return;
    await withClientLock(ctx.from.id, async db => {
        const seen = await db.query('SELECT 1 FROM bot_welcomes WHERE telegram_id=$1', [ctx.from.id]);
        if (seen.rowCount) return;
        const caption = `Добро пожаловать в ${brand}!\n\nСоздаём цифровые решения для вашего бизнеса. От идеи до полноценного программного продукта.\n\nПознакомьтесь с нашими возможностями или сразу обсудите свой проект с разработчиком.`;
        const banner = mediaFile('/media/welcome.png');
        if (banner) {
            await ctx.replyWithPhoto({ source: banner }, { caption, ...privateMenu() });
        } else {
            await ctx.reply(caption, privateMenu());
        }
        await db.query('INSERT INTO bot_welcomes(telegram_id) VALUES($1)', [ctx.from.id]);
    });
});
bot.command('menu', ctx => {
    if (ctx.chat.type === 'private') return ctx.reply('Возможности IT Черкесск', privateMenu());
});
bot.command('id', ctx => ctx.reply(`Ваш ID: ${ctx.from.id}\nID чата: ${ctx.chat.id}`));
bot.action('contact', async ctx => {
    await ctx.answerCbQuery().catch(e => logError('Ответ на кнопку связи', e));
    if (ctx.chat?.type !== 'private') return;
    try {
        const result = await contact(ctx.from, 'general');
        if (!result.notified) await ctx.reply('Разрешите боту отправлять сообщения в этом чате.');
    } catch (error) {
        logError('Обращение из чата', error);
        await ctx.reply('Не удалось обработать заявку. Попробуйте ещё раз.');
    }
});

function isDeveloper(ctx) {
    return String(ctx.chat?.id) === GROUP_ID && admins.has(String(ctx.from?.id));
}

bot.action(/^(work|close|resume|summary|client):(\d{1,18})$/, async ctx => {
    if (!isDeveloper(ctx)) return ctx.answerCbQuery('Нет доступа', { show_alert: true });
    const [, action, id] = ctx.match;
    if (!embedded && !['work','close'].includes(action)) return ctx.answerCbQuery('Действие недоступно');
    const message = ctx.callbackQuery.message;
    let answered = false;
    const answer = async (text, alert = false) => {
        answered = true;
        await ctx.answerCbQuery(text, { show_alert: alert }).catch(e => logError('Ответ на кнопку заявки', e));
    };

    try {
        const match = await pool.query(
            `SELECT telegram_id FROM tickets WHERE id=$1 AND thread_id IS NOT NULL
             AND ($2::bigint IS NULL OR thread_id=$2)
             AND (card_message_id=$3 OR (card_message_id IS NULL AND thread_id=$2))`,
            [id, message?.message_thread_id || null, message?.message_id || null]
        );
        if (!match.rowCount) return await answer('Карточка заявки недоступна', true);
        if (['summary','client'].includes(action)) {
            const { rows:[details] } = await pool.query('SELECT t.name,t.username,t.service,w.summary FROM tickets t ' +
                'LEFT JOIN telegram_ai_work w ON w.ticket_id=t.id WHERE t.id=$1',[id]);
            if (!details) return answer('Заявка не найдена',true);
            const info = action === 'summary' ? details.summary || 'Сводка ещё не собрана.' :
                [details.name,details.username && '@'+details.username,serviceById.get(details.service)?.name].filter(Boolean).join(' · ');
            return answer(info.slice(0,200),true);
        }
        if (action === 'resume') {
            const row = await controlTelegramAi(id,'resume',{telegramId:ctx.from.id,updateId:ctx.update.update_id});
            if (!row) return answer('Диалог недоступен',true);
            return answer(await aiSettings.channelEnabled(pool) ? 'ИИ ответит на следующее сообщение клиента' :
                'Диалог передан ИИ. Глобально автоответы приостановлены.');
        }
        await withClientLock(match.rows[0].telegram_id, async db => {
            const setStatus = async tx => {
                if (assistant && !await acceptAssistantUpdate(tx,id,ctx.update.update_id)) return null;
                const changed = await changeStatus(tx, action === 'work'
                    ? `UPDATE tickets SET status='working', developer_id=$3, accepted_at=now(), updated_at=now(),
                       card_message_id=COALESCE(card_message_id,$2) WHERE id=$1 AND status='new' RETURNING *`
                    : `UPDATE tickets SET status='closed', closed_at=now(), updated_at=now(),
                       card_message_id=COALESCE(card_message_id,$2) WHERE id=$1 AND status!='closed' RETURNING *`,
                    action === 'work' ? [id, message.message_id, ctx.from.id] : [id, message.message_id], ctx.from.id);
                if (changed && assistant) await aiSettings.cancel(tx,id,'Диалог закрыт или передан разработчику');
                return changed;
            };
            const row = assistant ? await aiSettings.transaction(db,setStatus) : await setStatus(db);
            if (!row) return answer('Статус уже изменён');
            if (assistant) logAi(action === 'work' ? 'human_control' : 'ticket_closed',{ticket_id:id});
            await answer(labels[row.status]);

            const work = row.status === 'working';
            const text = work
                ? '👨‍💻 Разработчик подключился к диалогу. Можете рассказать подробнее о вашей задаче'
                : 'Спасибо за обращение в IT Черкесск! Если появятся дополнительные вопросы, просто напишите в этот чат.';
            try {
                await refreshCard(row);
            } catch (error) {
                logError('Обновление карточки', error);
            }
            try {
                const sent = await bot.telegram.sendMessage(row.telegram_id, text);
                await crmBridge.recordMessage(db,row.id,sent,{origin:'bot',direction:'outbound',privateId:sent.message_id});
            } catch (e) { logError('Уведомление клиента',e); }
            wakeManager(row.id);
            if (!work) {
                try {
                    await bot.telegram.closeForumTopic(GROUP_ID, Number(row.thread_id));
                } catch (error) {
                    logError('Закрытие темы', error);
                    await ctx.reply('Не удалось закрыть тему в Telegram. Проверьте право бота на управление темами.', {
                        message_thread_id: Number(row.thread_id)
                    });
                }
            }
        });
    } catch (error) {
        logError('Изменение статуса заявки', error);
    } finally {
        if (!answered) await answer('Не удалось изменить статус. Попробуйте ещё раз.', true);
    }
});

async function acceptAssistantUpdate(db,ticketId,updateId) {
    const {rowCount}=await db.query('INSERT INTO telegram_ai_updates(update_id,ticket_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [updateId,ticketId]);
    return rowCount>0;
}

async function controlTelegramAi(id, action, actor) {
    if (!assistant || !['work','resume'].includes(action)) return null;
    const { rows:[ticket] } = await pool.query("SELECT telegram_id FROM tickets WHERE id=$1 AND status<>'closed'",[id]);
    if (!ticket) return null;
    return withClientLock(ticket.telegram_id, async db => {
        const row = await aiSettings.transaction(db, async tx => {
            if (actor.updateId && !await acceptAssistantUpdate(tx,id,actor.updateId)) return null;
            const next = action === 'work' ? 'working' : 'new';
            const { rows:[saved] } = await tx.query("UPDATE tickets SET status=$2,developer_id=CASE WHEN $2='working' THEN $3::bigint ELSE NULL END," +
                "accepted_at=CASE WHEN $2='working' THEN now() END,updated_at=now() WHERE id=$1 AND status<>'closed' RETURNING *",
                [id,next,actor.telegramId || null]);
            if (!saved) return null;
            if (actor.telegramId) await tx.query('INSERT INTO ticket_status_history(ticket_id,status,actor_id) VALUES($1,$2,$3)',
                [id,next,actor.telegramId]);
            else await tx.query("INSERT INTO audit_log(actor,action,subject) VALUES($1,$2,$3)", [actor.login,'telegram.ai.'+action,id]);
            await aiSettings.cancel(tx,id,action === 'work' ? 'Разработчик взял диалог' : 'Автоответы возобновлены со следующего входящего');
            if (action === 'resume') await tx.query("UPDATE telegram_ai_work SET state='cancelled',reason='Автоответы возобновлены со следующего входящего'," +
                "owner=NULL,lease_until=NULL,updated_at=now() WHERE ticket_id=$1 AND state='unknown'",[id]);
            return saved;
        });
        if (row) {
            logAi(action === 'work' ? 'human_control' : 'automation_resumed',{ticket_id:id});
            wakeManager(row.id);
            await refreshCard(row).catch(error => logError('Обновление карточки',error));
        }
        return row;
    });
}

bot.action('ai-developer', async ctx => {
    if (ctx.chat?.type !== 'private' || !assistant) return ctx.answerCbQuery('Действие недоступно');
    const sent = await withClientLock(ctx.from.id,async db => {
        const row = await latestTicket(db,ctx.from.id,true);
        if (!row?.thread_id) return false;
        const { rows:[claimed] } = await db.query("UPDATE telegram_ai_work SET notified_at=now() WHERE ticket_id=$1 " +
            "AND (notified_at IS NULL OR notified_at<now()-interval '30 minutes') RETURNING summary",[row.id]);
        if (claimed) await bot.telegram.sendMessage(GROUP_ID,'Клиент просит связаться с разработчиком. Заявка #' + row.id +
            (claimed.summary ? '\nСводка: '+claimed.summary : ''),{message_thread_id:Number(row.thread_id)});
        return true;
    });
    return ctx.answerCbQuery(sent ? 'Запрос передан в тему заявки' : 'Сначала оставьте заявку');
});

bot.action(/^ai-asset:([a-z0-9-]{1,48})$/, async ctx => {
    if (ctx.chat?.type !== 'private' || !aiActions?.allowedButtons.has(ctx.match[1])) return ctx.answerCbQuery('Материал недоступен');
    await ctx.answerCbQuery();
    await withClientLock(ctx.from.id,async db => {
        const row = await latestTicket(db,ctx.from.id,true);
        if (!row || !await acceptAssistantUpdate(db,row.id,ctx.update.update_id)) return;
        const asset = await aiActions.sendAsset(ctx.chat.id,ctx.match[1]);
        if (!asset) return;
        await crmBridge.recordMessage(db,row.id,asset,{origin:'ai',direction:'outbound',privateId:asset.message_id});
        wakeManager(row.id);
        const copy = await bot.telegram.copyMessage(GROUP_ID, ctx.chat.id, asset.message_id, {message_thread_id:Number(row.thread_id)});
        await db.query('INSERT INTO ticket_messages(ticket_id,private_message_id,group_message_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
            [row.id,asset.message_id,copy.message_id]);
        await crmBridge.recordMessage(db,row.id,asset,{origin:'ai',direction:'outbound',privateId:asset.message_id,groupId:copy.message_id});
        wakeManager();
    }).catch(() => ctx.reply('Материал сейчас недоступен.').catch(() => {}));
});

async function relay(db, ctx, row, fromClient) {
    const source = fromClient ? 'private_message_id' : 'group_message_id';
    const target = fromClient ? 'group_message_id' : 'private_message_id';
    const message = ctx.message;
    const replyId = message.reply_to_message?.message_id ?? null;
    const { rows } = await db.query(
        `SELECT ${source} AS original, ${target} AS copy FROM ticket_messages
           WHERE ticket_id=$1 AND ${source} IN ($2,$3)`, [row.id, message.message_id, replyId]
    );
    const duplicate = rows.find(pair => Number(pair.original) === message.message_id);
    if (duplicate) {
        await crmBridge.recordMessage(db,row.id,message,{origin:fromClient?'client':'group',direction:fromClient?'inbound':'outbound',privateId:fromClient?message.message_id:duplicate.copy,groupId:fromClient?duplicate.copy:message.message_id});
        return;
    }
    if (fromClient) {
        if (assistant) {
            const enqueued = await aiSettings.transaction(db,async tx => {
                const id = await crmBridge.recordMessage(tx,row.id,message,{origin:'client',direction:'inbound',privateId:message.message_id});
                const fresh = await acceptAssistantUpdate(tx,row.id,ctx.update.update_id);
                const queued = fresh && await aiSettings.enqueue(tx,row.id,id);
                const event = queued ? 'inbound_accepted' : !fresh ? 'duplicate_update' :
                    row.status !== 'new' ? 'human_control' :
                    await aiSettings.channelEnabled(tx) ? 'inbound_saved_without_auto' : 'channel_disabled';
                logAi(event,{ticket_id:row.id,latest_id:id});
                return queued;
            });
            if (enqueued) assistant.wake();
        } else await crmBridge.recordMessage(db,row.id,message,{origin:'client',direction:'inbound',privateId:message.message_id});
        wakeManager(row.id);
    }
    const reply = rows.find(pair => Number(pair.original) === replyId);
    const extra = {
        ...(fromClient ? { message_thread_id: Number(row.thread_id) } : {}),
        ...(reply ? { reply_parameters: { message_id: Number(reply.copy), allow_sending_without_reply: true } } : {})
    };
    const copy = await bot.telegram.copyMessage(
        fromClient ? GROUP_ID : row.telegram_id, ctx.chat.id, message.message_id, extra
    );
    await db.query(
        'INSERT INTO ticket_messages(ticket_id, private_message_id, group_message_id) VALUES($1,$2,$3)',
        [row.id, fromClient ? message.message_id : copy.message_id, fromClient ? copy.message_id : message.message_id]
    );
    await crmBridge.recordMessage(db,row.id,message,{origin:fromClient?'client':'group',direction:fromClient?'inbound':'outbound',privateId:fromClient?message.message_id:copy.message_id,groupId:fromClient?copy.message_id:message.message_id});
    wakeManager(row.id);
}

async function reopenTicket(db, row) {
    try {
        await bot.telegram.reopenForumTopic(GROUP_ID, Number(row.thread_id));
    } catch (error) {
        if (!error.response?.description?.includes('TOPIC_NOT_MODIFIED')) throw error;
    }
    const reopened = await changeStatus(db,
        `UPDATE tickets SET status='new', developer_id=NULL, accepted_at=NULL, closed_at=NULL, updated_at=now()
         WHERE id=$1 AND status='closed' RETURNING *`, [row.id], row.telegram_id
    );
    try {
        const cardId = await refreshCard(reopened);
        if (!reopened.card_message_id) {
            await db.query('UPDATE tickets SET card_message_id=$1 WHERE id=$2', [cardId, reopened.id]);
        }
    } catch (error) {
        logError('Карточка повторного обращения', error);
    }
    return reopened;
}

bot.command('ai', async ctx => {
    const thread = ctx.message?.message_thread_id;
    if (!assistant || !thread || !isDeveloper(ctx)) return;
    const { rows:[ticket] } = await pool.query("SELECT telegram_id FROM tickets WHERE thread_id=$1 AND status<>'closed'",[thread]);
    if (!ticket) return;
    await withClientLock(ticket.telegram_id,async db => {
        const { rows:[row] } = await db.query("SELECT * FROM tickets WHERE thread_id=$1 AND status<>'closed'",[thread]);
        if (!row) return;
        const id = await refreshCard(row);
        if (!row.card_message_id && id) await db.query('UPDATE tickets SET card_message_id=$2 WHERE id=$1',[row.id,id]);
    });
});

bot.on('message', async ctx => {
    const message = ctx.message;
    if (!ctx.from || ctx.from.is_bot || message.sender_chat || message.text?.startsWith('/') ||
        message.caption_entities?.some(entity => entity.type === 'bot_command' && entity.offset === 0) ||
        !allowedMedia.some(type => type in message)) return;

    const fromClient = ctx.chat.type === 'private';
    const thread = message.message_thread_id;
    if (!fromClient && (!isDeveloper(ctx) || !thread)) return;
    try {
        if (fromClient) {
            await withClientLock(ctx.from.id, async db => {
                let row = await latestTicket(db, ctx.from.id);
                if (!row) row = await createTicket(db,ctx.from,'general',null);
                const previous = await db.query(
                    `SELECT 1 FROM ticket_messages JOIN tickets ON tickets.id=ticket_messages.ticket_id
                     WHERE telegram_id=$1 AND private_message_id=$2 LIMIT 1`,
                    [ctx.from.id, message.message_id]
                );
                if (previous.rowCount) {
                    const {rows:[saved]} = await db.query('SELECT m.ticket_id,m.group_message_id FROM ticket_messages m JOIN tickets t ON t.id=m.ticket_id WHERE t.telegram_id=$1 AND m.private_message_id=$2 ORDER BY m.ticket_id DESC LIMIT 1',[ctx.from.id,message.message_id]);
                    if (saved) {
                        await crmBridge.recordMessage(db,saved.ticket_id,message,{origin:'client',direction:'inbound',privateId:message.message_id,groupId:saved.group_message_id});
                        wakeManager();
                    }
                    return;
                }
                if (row.status === 'closed') row = await reopenTicket(db, row);
                await relay(db, ctx, row, true);
            });
        } else {
            const { rows: [match] } = await pool.query('SELECT telegram_id FROM tickets WHERE thread_id=$1', [thread]);
            if (!match) return;
            await withClientLock(match.telegram_id, async db => {
                const { rows: [row] } = await db.query(
                    "SELECT * FROM tickets WHERE thread_id=$1 AND status!='closed'", [thread]
                );
                if (row) await relay(db, ctx, row, false);
            });
        }
    } catch (error) {
        logError('Доставка сообщения', error);
        await ctx.reply('Не удалось доставить сообщение. Попробуйте отправить его ещё раз.',
            fromClient ? {} : { message_thread_id: thread });
    }
});

bot.catch(error => logError('Telegram', error));
pool.on('error', error => logError('PostgreSQL', error));

async function startTelegram({ listen = true, onInbound, ai } = {}) {
    notifyManager = onInbound;
    await pool.query(schema);
    await pool.query(crmBridge.schema);
    await pool.query('UPDATE tickets SET greeted_at=created_at WHERE card_message_id IS NULL AND greeted_at IS NULL AND thread_id IS NOT NULL');
    if (ai) {
        await pool.query(aiSettings.schema);
        aiActions = createActions({bot,publicDir,services,webAppUrl,pool});
        await pool.query("UPDATE telegram_crm_outbox SET state='cancelled',last_error='Заменено обработчиком Telegram AI',updated_at=now() WHERE actor='telegram-ai' AND state='queued'");
        assistant = createAssistant({pool,bot,groupId:GROUP_ID,withClientLock,recordMessage:crmBridge.recordMessage,
            generate:createTelegramProvider(pool),knowledge:findAiKnowledge,actions:aiActions,changed:wakeManager});
    }
    bot.botInfo = await bot.telegram.getMe();
    if (listen) httpServer = app.listen(Number(PORT), '0.0.0.0', () => console.log('HTTP port', PORT));
    if (useWebhook) {
        await bot.telegram.setWebhook(new URL(webhookPath, webAppUrl).href, {
            secret_token: webhookSecret,
            allowed_updates: updates
        });
        startCrmOutbox();
    } else {
        await bot.launch({ allowedUpdates: updates }, startCrmOutbox);
    }
}

async function stopTelegram() {
    ready = false;
    clearInterval(crmTimer);
    if (!useWebhook) {
        try { bot.stop('shutdown'); } catch { /* Polling has not started. */ }
    }
    await Promise.all([outboxRun,assistant?.stop()]);
}

if (require.main === module) {
  startTelegram().catch(error => {
    logError('Запуск', error);
    process.exit(1);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
        const stopping = stopTelegram();
        const shutdown = () => stopping.then(() => pool.end()).finally(() => process.exit(0));
        if (httpServer) httpServer.close(shutdown);
        else shutdown();
    });
  }
}
module.exports = { app, startTelegram, stopTelegram, controlTelegramAi, startAssistant: () => assistant?.start(), wakeOutbox: () => { if (ready) void runCrmOutbox(); } };

