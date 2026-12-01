require('dotenv').config();
const express = require('express');
const http = require('node:http');
const { readFileSync } = require('node:fs');
const { once } = require('node:events');

const publicManagerPaths = new Set(['/webhooks/instagram', '/privacy', '/terms', '/data-deletion', '/legal.css']);

function createGateway({ telegram, manager, isReady }) {
    const app = express();
    app.disable('x-powered-by');
    app.use((req, res, next) => {
        if (isReady()) return next();
        if (req.path === '/health') return res.status(503).json({ ok: false });
        res.sendStatus(503);
    });
    app.get('/manager', (req, res, next) => {
        if (req.path === '/manager') return res.redirect(308, '/manager/');
        next();
    });
    app.use('/manager', manager.app);
    app.use((req, res, next) => {
        if (publicManagerPaths.has(req.path)) return manager.app(req, res, next);
        next();
    });
    app.use(telegram.app);
    return app;
}

function readCgroupNumber(file) {
    try {
        const value = Number(readFileSync(file, 'utf8').trim());
        return Number.isSafeInteger(value) && value > 0 ? value : null;
    } catch { return null; }
}

function diagnostics(httpConnections, pool, manager) {
    const { rss, heapTotal, heapUsed, external } = process.memoryUsage();
    return {
        memoryBytes: { rss, heapTotal, heapUsed, external,
            instance: readCgroupNumber('/sys/fs/cgroup/memory.current'),
            limit: readCgroupNumber('/sys/fs/cgroup/memory.max') },
        httpConnections,
        databasePool: { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
        ...manager.diagnostics()
    };
}

function origin(key, value) {
    try {
        const url = new URL(value);
        if (url.protocol === 'https:' && url.pathname === '/' && !url.search && !url.hash &&
            !url.username && !url.password) return url.origin;
    } catch { /* Report the variable name only. */ }
    throw new Error(key + ' must be an HTTPS origin');
}

async function start() {
    const telegramOrigin = origin('WEBAPP_URL', process.env.WEBAPP_URL);
    if (origin('APP_URL', process.env.APP_URL || telegramOrigin) !== telegramOrigin) {
        throw new Error('APP_URL and WEBAPP_URL must use the same origin');
    }
    const port = Number(process.env.PORT || 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');

    process.env.APP_URL = telegramOrigin;
    process.env.ITCHERKESSK_UNIFIED = 'true';
    process.env.BOT_WEBHOOK = 'true';

    const manager = require('./manager/src/server');
    const telegram = require('./server');
    const { pool } = require('./manager/src/db');
    let ready = false;
    let stopping = false;
    let phase = 'HTTP listener';
    const server = http.createServer(createGateway({ telegram, manager, isReady: () => ready }));
    const connections = new Set();
    server.on('connection', socket => {
        connections.add(socket);
        socket.once('close', () => connections.delete(socket));
    });
    manager.attachSockets(server);

    async function shutdown(code) {
        if (stopping) return;
        stopping = true;
        ready = false;
        const deadline = setTimeout(() => {
            for (const socket of connections) socket.destroy();
            process.exit(code || 1);
        }, 20000);
        const drained = new Promise(resolve => server.close(resolve));
        try {
            await Promise.all([drained, manager.stopManager(), telegram.stopTelegram()]);
            await pool.end();
        } catch { code = 1; }
        clearTimeout(deadline);
        process.exit(code);
    }
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void shutdown(0); });

    try {
        const listening = once(server, 'listening');
        server.listen(port, '0.0.0.0');
        await listening;
        phase = 'Telegram startup';
        await telegram.startTelegram({ listen: false, onInbound: manager.telegramChanged, ai: true });
        if (stopping) return;
        phase = 'Manager startup';
        await manager.startManager({ listen: false, onOutbox: telegram.wakeOutbox, onControl:telegram.controlTelegramAi,
            diagnostics: () => diagnostics(connections.size, pool, manager) });
        if (stopping) return;
        telegram.startAssistant();
        ready = true;
        console.log('ITCherkessk unified HTTP port', port);
    } catch {
        console.error('Unified startup failed [' + phase + ']');
        await shutdown(1);
    }
}

if (require.main === module) {
    start().catch(error => {
        const message = error?.message || '';
        const safe = /^(?:Invalid PORT|(?:APP_URL|WEBAPP_URL) must be an HTTPS origin|APP_URL and WEBAPP_URL must use the same origin|Missing required environment variable: [A-Z_]+|SESSION_SECRET must be at least 32 bytes|DATA_ENCRYPTION_KEY must decode to exactly 32 bytes|INIT_ADMIN_PASSWORD must be at least 12 characters)$/.test(message);
        console.error(safe ? message : 'Unified startup configuration failed');
        process.exit(1);
    });
}

module.exports = { createGateway };
