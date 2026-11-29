const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { PGlite } = require('@electric-sql/pglite');
const { migrate, pool } = require('../src/db');
const { readSimulation, simulationPrompt, readSimulationResult, findAiKnowledge } = require('../src/ai-simulation');

const sample = {
    scenario: 'request', provider: 'groq', model: 'test-model', message: 'Отчёты по заявкам',
    instructions: 'Задавай по одному вопросу', useKnowledge: true,
    history: [{ message: 'Нужна CRM', reply: 'Какие отчёты нужны?' }]
};

test('simulation preserves ordered test turns and enforces the context limits', () => {
    const input = readSimulation(sample);
    const prompt = simulationPrompt(input, [{ title: 'Аналитика', excerpt: 'Подготовка отчётов' }]);
    const context = JSON.parse(prompt.split('\n\n').at(-1));
    assert.deepEqual(context.history, sample.history);
    assert.equal(context.customerMessage, sample.message);
    assert.equal(context.testInstructions, sample.instructions);
    assert.equal(context.knowledge[0].excerpt, 'Подготовка отчётов');
    assert.throws(() => readSimulation({ ...sample, history: Array(5).fill(sample.history[0]) }));
    assert.throws(() => readSimulation({ ...sample, history: [{ role: 'system', message: 'test' }] }));
    assert.throws(() => readSimulation({ ...sample, message: 'x'.repeat(1201) }));
});

test('simulation accepts an explicit unknown budget and rejects malformed request drafts', () => {
    const request = {
        title: 'CRM', description: 'Отчёт по заявкам', requirements: ['Фильтр по дате'], budget: null, deadline: null
    };
    const result = readSimulationResult(JSON.stringify({ reply: 'Уточните период', request }), 'request');
    assert.deepEqual(result, { reply: 'Уточните период', request });
    assert.deepEqual(readSimulationResult('{"reply":"Какой бюджет?","request":null}', 'request'),
        { reply: 'Какой бюджет?', request: null });
    assert.throws(() => readSimulationResult('обычный текст', 'request'));
    assert.throws(() => readSimulationResult('{"reply":"Готово","request":{"title":"CRM"}}', 'request'));
});

test('PostgreSQL schema initializes, migrates again and retrieves only enabled knowledge by tag', async t => {
    const pg = new PGlite();
    t.after(() => pg.close());
    const ddl = { query: sql => pg.exec(sql) };
    await migrate(ddl);
    await pg.query(
        'INSERT INTO knowledge_documents(title,body,category,tags,enabled) VALUES ($1,$2,$3,$4,true),($5,$2,$3,$4,false)',
        ['Активная статья', 'Описание проекта', 'Услуги', ['отчёты', 'корпоративная CRM'], 'Выключенная статья']);
    await migrate(ddl);
    const found = await findAiKnowledge(pg, 'Здравствуйте! Интересуют отчёты по моему проекту.');
    assert.deepEqual(found.map(item => item.title), ['Активная статья']);
    assert.equal(found[0].excerpt, 'Описание проекта');
    assert.equal((await pg.query('SELECT count(*)::int AS count FROM knowledge_documents')).rows[0].count, 2);
});

test('authenticated simulation uses the selected provider, shares AI limits and creates no CRM records', async t => {
    const pg = new PGlite();
    await migrate({ query: sql => pg.exec(sql) });
    t.after(() => pg.close());
    const query = async (sql, params) => {
        const result = sql.includes('CREATE TABLE') && !params?.length
            ? (await pg.exec(sql)).at(-1)
            : await pg.query(sql, params);
        return { ...result, rowCount: result.affectedRows || result.rows.length };
    };
    t.mock.method(pool, 'query', query);
    t.mock.method(pool, 'connect', async () => ({ query, release() {} }));
    const appOrigin = 'http://manager.test';
    const login = { login: 'test-owner', password: 'local-test-password' };
    const values = {
        NODE_ENV: 'test', APP_URL: appOrigin, INIT_ADMIN_LOGIN: login.login, INIT_ADMIN_PASSWORD: login.password,
        DATABASE_URL: 'postgresql://unused.invalid/manager', SESSION_SECRET: 'local-ephemeral-test-secret-32-bytes',
        DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'), GROQ_API_KEY: 'test-key', AI_CONFIRMED_FREE_PROVIDERS: 'groq',
        AI_DAILY_REQUEST_LIMIT: '2', AI_MONTHLY_TOKEN_LIMIT: '0', AI_FREE_ONLY: 'true',
        AI_ALLOW_FALLBACK_DATA: 'true', AI_FALLBACK_PROVIDERS: 'gemini'
    };
    const prior = new Map(Object.keys(values).map(key => [key, process.env[key]]));
    Object.assign(process.env, values);
    t.after(() => {
        for (const [key, value] of prior) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    const nativeFetch = global.fetch;
    const prompts = [];
    t.mock.method(global, 'fetch', async (url, options) => {
        if (url === 'https://api.groq.com/openai/v1/models') {
            return Response.json({ data: [{ id: 'test-model' }] });
        }
        assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
        const request = JSON.parse(options.body);
        prompts.push(request.messages[1].content);
        return Response.json({
            choices: [{ message: { content: JSON.stringify({ reply: 'Какие отчёты нужны?', request: null }) } }],
            usage: { prompt_tokens: 10, completion_tokens: 7 }
        });
    });

    const http = require('../src/server').app.listen(0, '127.0.0.1');
    await once(http, 'listening');
    t.after(() => new Promise(resolve => http.close(resolve)));
    const base = 'http://127.0.0.1:' + http.address().port;
    const send = (method, path, body, headers = {}) => nativeFetch(base + path, {
        method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body)
    });
    const post = (path, body, headers) => send('POST', path, body, headers);
    assert.equal((await post('/api/ai/simulate', sample, { Origin: appOrigin })).status, 401);
    const authenticated = await post('/api/login', login);
    assert.equal(authenticated.status, 200);
    const cookie = authenticated.headers.get('set-cookie').split(';', 1)[0];
    assert.equal((await post('/api/ai/simulate', sample, { Cookie: cookie })).status, 403);
    const headers = { Cookie: cookie, Origin: appOrigin };
    const simulated = await post('/api/ai/simulate', sample, headers);
    assert.equal(simulated.status, 200, await simulated.clone().text());
    const draft = await simulated.json();
    assert.equal(draft.reply, 'Какие отчёты нужны?');
    assert.equal(draft.request, null);
    assert.equal(draft.provider, 'groq');
    assert.deepEqual(draft.usage, { inputTokens: 10, outputTokens: 7 });
    assert.match(prompts[0], /Нужна CRM/);

    const generated = await post('/api/ai/generate', { provider: 'groq', model: 'test-model', prompt: 'Тест' }, headers);
    assert.equal(generated.status, 200, await generated.clone().text());
    const rejected = await post('/api/ai/simulate', sample, headers);
    assert.equal(rejected.status, 429);
    assert.equal(prompts.length, 2);
    for (const table of ['requests', 'messages', 'notifications']) {
        assert.equal((await pg.query('SELECT count(*)::int AS count FROM ' + table)).rows[0].count, 0);
    }
    assert.equal((await pg.query('SELECT count(*)::int AS count FROM ai_usage')).rows[0].count, 2);

    await t.test('knowledge import preview requires a session and same origin and keeps the database unchanged', async () => {
        const endpoint = base + '/api/knowledge/import-preview';
        const upload = (headers = {}) => {
            const data = new FormData();
            data.append('file', new Blob(['Заметка для базы знаний'], { type: 'text/plain' }), 'Тестовый документ.txt');
            data.append('encoding', 'utf-8');
            data.append('name', 'Тестовый документ.txt');
            return nativeFetch(endpoint, { method: 'POST', headers, body: data });
        };
        assert.equal((await upload({ Origin: appOrigin })).status, 401);
        assert.equal((await upload({ Cookie: cookie })).status, 403);
        const response = await upload(headers);
        assert.equal(response.status, 200, await response.clone().text());
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await response.json(), {
            title: 'Тестовый документ', body: 'Заметка для базы знаний', truncated: false
        });
        assert.equal((await pg.query('SELECT count(*)::int AS count FROM knowledge_documents')).rows[0].count, 0);
    });

    await t.test('knowledge edits keep one version per change and audit create, update, delete', async () => {
        const input = { title: 'Услуги', body: 'Строка знаний. '.repeat(2500), tags: ['разработка'] };
        assert.ok(Buffer.byteLength(JSON.stringify(input)) > 64 * 1024, 'exercise the dedicated JSON size limit');
        const created = await post('/api/knowledge', input, headers);
        assert.equal(created.status, 201, await created.clone().text());
        const { id } = await created.json();
        const path = '/api/knowledge/' + id;
        const updated = await send('PATCH', path, { ...input, title: 'Архив услуг', enabled: false }, headers);
        assert.equal(updated.status, 200, await updated.clone().text());

        const versions = await nativeFetch(base + path + '/versions', { headers });
        assert.equal(versions.status, 200);
        assert.deepEqual((await versions.json()).data.map(row => [row.title, row.enabled]), [
            ['Архив услуг', false], ['Услуги', true]
        ]);
        assert.equal((await send('DELETE', path, undefined, headers)).status, 200);
        const audit = await pg.query("SELECT action, actor FROM audit_log WHERE subject=$1 AND action LIKE 'knowledge.%' ORDER BY id", [String(id)]);
        assert.deepEqual(audit.rows, ['created', 'updated', 'deleted'].map(action => ({
            action: 'knowledge.' + action, actor: login.login
        })));
    });
});
