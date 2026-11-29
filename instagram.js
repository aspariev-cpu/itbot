const crypto = require('node:crypto');
const express = require('express');

const adminPath = '/admin';
const loginPath = '/admin/login';
const callbackPath = '/auth/instagram/callback';
const adminCookie = '__Host-itcherkessk-admin';
const sessionDuration = 60 * 60 * 1000;
const secretPattern = /^[a-f0-9]{64}$/;
const graphHost = 'https://graph.facebook.com';
const loginHost = 'https://www.facebook.com';

function newSecret() {
    return crypto.randomBytes(32).toString('hex');
}

function hash(secret) {
    return crypto.createHash('sha256').update(secret).digest('hex');
}

function configFromEnv(origin) {
    const {
        META_APP_ID: appId,
        META_APP_SECRET: appSecret,
        META_INSTAGRAM_CONFIG_ID: configId,
        META_INSTAGRAM_TOKEN_KEY: tokenKey,
        META_GRAPH_API_VERSION: version = 'v27.0'
    } = process.env;
    if (!/^\d+$/.test(appId || '') || !appSecret || !/^\d+$/.test(configId || '') ||
        !/^[A-Za-z0-9+/]{43}=$/.test(tokenKey || '') || !/^v\d+\.\d+$/.test(version)) return null;

    return { appId, appSecret, configId, key: Buffer.from(tokenKey, 'base64'), version,
        redirectUri: new URL(callbackPath, origin).href };
}

function tokenContext(config, businessId) {
    return Buffer.from(`${config.appId}:${config.configId}:${businessId}`);
}

function sealToken(config, businessId, token) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', config.key, iv);
    cipher.setAAD(tokenContext(config, businessId));
    const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function openToken(config, businessId, packed) {
    const decipher = crypto.createDecipheriv('aes-256-gcm', config.key, packed.subarray(0, 12));
    decipher.setAuthTag(packed.subarray(12, 28));
    decipher.setAAD(tokenContext(config, businessId));
    return Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString('utf8');
}

class GraphError extends Error {
    constructor(code) {
        super('Meta Graph API request failed');
        this.code = Number.isSafeInteger(code) ? code : null;
    }
}

async function graphRequest(config, path, params, signal, token) {
    const url = new URL(`/${config.version}/${path}`, graphHost);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const headers = { Accept: 'application/json' };
    if (token) {
        headers.Authorization = `Bearer ${token}`;
        const proof = crypto.createHmac('sha256', config.appSecret).update(token).digest('hex');
        url.searchParams.set('appsecret_proof', proof);
    }
    const response = await fetch(url, { headers, signal, redirect: 'error', cache: 'no-store' });
    const result = await response.json();
    if (!response.ok || !result || result.error) throw new GraphError(result?.error?.code);
    return result;
}

async function assignedAccounts(config, token, signal) {
    const accounts = new Map();
    const params = { fields: 'id,username', limit: 100 };
    const cursors = new Set();
    do {
        const result = await graphRequest(config, 'me/assigned_instagram_accounts', params, signal, token);
        if (!Array.isArray(result.data)) throw new GraphError();
        for (const { id, username } of result.data) {
            if (typeof id === 'string' && /^\d+$/.test(id) && typeof username === 'string' && username.length) {
                accounts.set(id, { id, username });
            }
        }
        if (!result.paging?.next) return [...accounts.values()];
        const cursor = result.paging.cursors?.after;
        if (!cursor || cursors.has(cursor)) throw new GraphError();
        cursors.add(cursor);
        // Use the cursor on our fixed Graph endpoint instead of following a response URL.
        params.after = cursor;
    } while (true);
}

async function exchangeAndReadProfile(config, code) {
    const signal = AbortSignal.timeout(12000);
    const result = await graphRequest(config, 'oauth/access_token', {
        client_id: config.appId,
        client_secret: config.appSecret,
        redirect_uri: config.redirectUri,
        code
    }, signal);
    const token = result.access_token;
    if (typeof token !== 'string' || !token) throw new GraphError();

    const [business, accounts] = await Promise.all([
        graphRequest(config, 'me', { fields: 'client_business_id' }, signal, token),
        assignedAccounts(config, token, signal)
    ]);
    const businessId = business.client_business_id;
    if (typeof businessId !== 'string' || !/^\d+$/.test(businessId)) throw new GraphError();

    const lifetime = Number(result.expires_in);
    const expiryMillis = Date.now() + lifetime * 1000;
    const expiresAt = Number.isFinite(lifetime) && lifetime > 0 && expiryMillis < 8640000000000000
        ? new Date(expiryMillis) : null;
    return { token, businessId, accounts, expiresAt };
}

async function readConnection(config, row) {
    if (row.expires_at && row.expires_at <= new Date()) {
        return { status: 'Срок действия истёк. Подключите аккаунт заново.', accounts: row.accounts };
    }
    let token;
    try {
        token = openToken(config, row.business_id, row.token_encrypted);
    } catch {
        return { status: 'Подключите аккаунт заново.', accounts: row.accounts };
    }
    try {
        const shared = await assignedAccounts(config, token, AbortSignal.timeout(6000));
        const savedIds = new Set(row.accounts.map(account => account.id));
        const accounts = shared.filter(account => savedIds.has(account.id));
        if (!accounts.length) return { status: 'Доступ отозван. Подключите аккаунт заново.', accounts: row.accounts };
        return { status: 'Подключено', accounts };
    } catch (error) {
        const status = [10, 190, 200].includes(error.code)
            ? 'Доступ недействителен. Подключите аккаунт заново.'
            : 'Meta временно не подтверждает подключение.';
        return { status, accounts: row.accounts };
    }
}

function escapeText(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
}

function secureHeaders(req, res) {
    res.set({
        'Cache-Control': 'no-store',
        'Referrer-Policy': req.path === callbackPath ? 'no-referrer' : 'same-origin',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex',
        'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${loginHost}`
    });
}

function page(content, login = false) {
    return `<!doctype html>
<html lang="ru">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Админ-панель · IT Черкесск</title>
    <link rel="stylesheet" href="/style.css">
    ${login ? '<script defer src="/admin-login.js"></script>' : ''}
</head>
<body>
    <header class="site-header shell"><strong class="brand">IT Черкесск</strong></header>
    <main class="shell"><h1>Админ-панель</h1><section class="catalog-section blueprint">${content}</section></main>
</body>
</html>`;
}

const notices = new Map([
    ['connected', 'Meta подтвердила подключение.'],
    ['cancelled', 'Подключение отменено.'],
    ['state', 'Ссылка подключения недействительна или истекла. Запустите подключение снова.'],
    ['no-accounts', 'Meta не предоставила ни одного Instagram-аккаунта. Выберите профессиональный аккаунт в настройках доступа.'],
    ['error', 'Не удалось подключить Instagram. Проверьте конфигурацию Unified Login и повторите попытку.']
]);

function registerInstagram(app, bot, pool, admins, origin) {
    const config = configFromEnv(origin);
    const json = express.json({ limit: '1kb' });

    function handle(action) {
        return async (req, res) => {
            secureHeaders(req, res);
            try {
                await action(req, res);
            } catch {
                // Provider and database errors may contain credentials or request details.
                console.error('Instagram integration: request failed');
                if (!res.headersSent) res.status(503).send('Раздел Instagram временно недоступен.');
            }
        };
    }

    async function adminSession(req) {
        const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
            .find(part => part.startsWith(`${adminCookie}=`));
        const secret = cookie?.slice(adminCookie.length + 1);
        if (!secretPattern.test(secret || '')) return null;
        const { rows: [session] } = await pool.query(
            'SELECT session_hash, admin_id FROM instagram_admin_sessions WHERE session_hash=$1 AND expires_at>now()',
            [hash(secret)]
        );
        return session && admins.has(String(session.admin_id)) ? session : null;
    }

    bot.command('admin', async ctx => {
        if (ctx.chat.type !== 'private' || !admins.has(String(ctx.from.id))) return;
        const loginSecret = newSecret();
        try {
            await pool.query('DELETE FROM instagram_admin_logins WHERE expires_at<=now()');
            await pool.query(
                "INSERT INTO instagram_admin_logins(login_hash,admin_id,expires_at) VALUES($1,$2,now()+interval '5 minutes')",
                [hash(loginSecret), ctx.from.id]
            );
            const url = new URL(loginPath, origin);
            url.hash = loginSecret;
            await ctx.reply('Откройте админ-панель в браузере. Ссылка действует 5 минут и используется один раз.', {
                protect_content: true,
                reply_markup: { inline_keyboard: [[{ text: 'Открыть админ-панель', url: url.href }]] }
            });
        } catch {
            console.error('Instagram integration: admin link could not be issued');
            await ctx.reply('Не удалось открыть админ-панель. Попробуйте ещё раз.');
        }
    });

    app.get(loginPath, handle(async (_, res) => {
        res.send(page('<h2>Вход</h2><p id="loginStatus" role="status">Для входа отправьте /admin в личном чате с ботом.</p>', true));
    }));

    app.post(loginPath, (req, res, next) => {
        json(req, res, error => error ? res.sendStatus(400) : next());
    }, handle(async (req, res) => {
        if (req.get('Origin') !== origin) return res.sendStatus(403);
        const secret = req.body?.secret;
        if (typeof secret !== 'string' || !secretPattern.test(secret)) return res.sendStatus(400);
        const { rows: [grant] } = await pool.query(
            'DELETE FROM instagram_admin_logins WHERE login_hash=$1 AND expires_at>now() RETURNING admin_id',
            [hash(secret)]
        );
        if (!grant || !admins.has(String(grant.admin_id))) return res.sendStatus(403);

        const session = newSecret();
        await pool.query('DELETE FROM instagram_admin_sessions WHERE expires_at<=now()');
        await pool.query(
            "INSERT INTO instagram_admin_sessions(session_hash,admin_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
            [hash(session), grant.admin_id]
        );
        res.cookie(adminCookie, session, {
            httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: sessionDuration
        }).sendStatus(204);
    }));

    app.get(adminPath, handle(async (req, res) => {
        if (!await adminSession(req)) return res.redirect(303, loginPath);
        if (!config) {
            return res.send(page('<h2>Instagram</h2><p>Интеграция ещё не настроена на сервере.</p>'));
        }
        const { rows } = await pool.query(
            `SELECT business_id, accounts, token_encrypted, expires_at FROM instagram_connections
             WHERE app_id=$1 AND config_id=$2 ORDER BY connected_at DESC`,
            [config.appId, config.configId]
        );
        const connections = await Promise.all(rows.map(row => readConnection(config, row)));
        const notice = notices.get(req.query.instagram);
        const details = connections.map(({ status, accounts }) => `
            <p><strong>${escapeText(status)}</strong></p>
            <ul>${accounts.map(account => `<li>@${escapeText(account.username)}</li>`).join('')}</ul>`).join('');
        res.send(page(`<h2>Instagram</h2>
            ${notice ? `<p role="status">${notice}</p>` : ''}
            ${details || '<p>Аккаунт не подключён.</p>'}
            <p>В Meta выберите бизнес-портфолио и профессиональный аккаунт Instagram, который нужно подключить.</p>
            <form method="post" action="/admin/instagram/connect">
                <button class="primary" type="submit">${connections.length ? 'Подключить аккаунт заново' : 'Подключить Instagram'}</button>
            </form>`));
    }));

    app.post('/admin/instagram/connect', handle(async (req, res) => {
        if (req.get('Origin') !== origin) return res.sendStatus(403);
        const session = await adminSession(req);
        if (!session) return res.redirect(303, loginPath);
        if (!config) return res.redirect(303, adminPath);

        const state = newSecret();
        await pool.query('DELETE FROM instagram_oauth_states WHERE expires_at<=now()');
        await pool.query(
            `INSERT INTO instagram_oauth_states(state_hash, session_hash, app_id, config_id, expires_at)
             VALUES($1,$2,$3,$4,now()+interval '10 minutes')`,
            [hash(state), session.session_hash, config.appId, config.configId]
        );
        const url = new URL('/dialog/oauth', loginHost);
        url.search = new URLSearchParams({
            client_id: config.appId,
            config_id: config.configId,
            redirect_uri: config.redirectUri,
            response_type: 'code',
            prompt: 'login',
            state
        });
        res.redirect(303, url.href);
    }));

    app.get(callbackPath, handle(async (req, res) => {
        const back = result => res.redirect(303, `${adminPath}?instagram=${result}`);
        const session = await adminSession(req);
        if (!session) return res.redirect(303, loginPath);
        if (!config) return res.redirect(303, adminPath);
        const { state, code, error, error_reason: errorReason } = req.query;
        if (typeof state !== 'string' || !secretPattern.test(state)) return back('state');

        const consumed = await pool.query(
            `DELETE FROM instagram_oauth_states WHERE state_hash=$1 AND session_hash=$2
             AND app_id=$3 AND config_id=$4 AND expires_at>now()`,
            [hash(state), session.session_hash, config.appId, config.configId]
        );
        if (!consumed.rowCount) return back('state');
        if (error === 'access_denied' || errorReason === 'user_denied') return back('cancelled');
        if (error || typeof code !== 'string' || !code || code.length > 8192) return back('error');

        try {
            const { token, businessId, accounts, expiresAt } = await exchangeAndReadProfile(config, code);
            if (!accounts.length) return back('no-accounts');
            const encrypted = sealToken(config, businessId, token);
            await pool.query(
                `INSERT INTO instagram_connections(app_id,config_id,business_id,accounts,token_encrypted,expires_at,connected_by)
                 VALUES($1,$2,$3,$4,$5,$6,$7)
                 ON CONFLICT(app_id,config_id,business_id) DO UPDATE
                 SET accounts=EXCLUDED.accounts, token_encrypted=EXCLUDED.token_encrypted,
                     expires_at=EXCLUDED.expires_at, connected_by=EXCLUDED.connected_by, connected_at=now()`,
                [config.appId, config.configId, businessId, JSON.stringify(accounts), encrypted, expiresAt, session.admin_id]
            );
            return back('connected');
        } catch (error) {
            console.error('Instagram integration: connection failed',
                error instanceof GraphError && error.code !== null ? `(Graph code ${error.code})` : '');
            return back('error');
        }
    }));
}

module.exports = { registerInstagram };
