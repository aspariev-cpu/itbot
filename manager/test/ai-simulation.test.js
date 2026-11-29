const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createHmac, randomUUID } = require('node:crypto');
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
    assert.throws(() => readSimulation({ ...sample, history: Array(9).fill(sample.history[0]) }));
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
        AI_PROVIDER: 'groq', AI_MODEL: 'test-model',
        AI_ALLOW_FALLBACK_DATA: 'true', AI_FALLBACK_PROVIDERS: 'gemini',
        INSTAGRAM_ACCOUNT_ID: '17841449292481728', INSTAGRAM_PAGE_ID: '101010',
        INSTAGRAM_PAGE_ACCESS_TOKEN: 'page-token-fixture', META_APP_SECRET: 'webhook-secret-fixture',
        INSTAGRAM_ACCESS_TOKEN: 'system-token-fixture',
        AI_AUTO_REPLY_ENABLED: 'false', TELEGRAM_NOTIFICATION_BOT_TOKEN: '', TELEGRAM_NOTIFICATION_CHAT_ID: ''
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
    const directCalls = [];
    let publishAttempts = 0;
    t.mock.method(global, 'fetch', async (url, options) => {
        if (url instanceof URL && url.origin === 'https://graph.facebook.com') {
            if (url.pathname.endsWith('/70101')) return Response.json({ id: '70101', status_code: 'FINISHED' });
            if (url.pathname.endsWith('/media_publish')) {
                assert.equal(options.headers.Authorization, 'Bearer system-token-fixture');
                assert.equal(options.body.get('creation_id'), '70101');
                publishAttempts++;
                throw new DOMException('Timeout', 'TimeoutError');
            }
            assert.match(url.pathname, /^\/v\d+\.\d+\/101010\/messages$/);
            assert.equal(options.headers.Authorization, 'Bearer page-token-fixture');
            const payload = JSON.parse(options.body);
            directCalls.push(payload);
            if (payload.message.text === 'Ответ с тайм-аутом') throw new DOMException('Timeout', 'TimeoutError');
            return Response.json({ message_id: 'sent-by-meta-fixture' });
        }
        if (url === 'https://api.groq.com/openai/v1/models') {
            return Response.json({ data: [{ id: 'test-model' }] });
        }
        assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
        const request = JSON.parse(options.body);
        prompts.push(request.messages[1].content);
        const answer = request.messages[1].content.includes('Сделайте интеграцию с календарём')
            ? { reply: 'Уточните число менеджеров', handoff: false, lead: {
                title: 'Интеграция календаря', description: 'Настроить календарь', category: 'Интеграция API',
                evidence: 'Сделайте интеграцию с календарём'
            } }
            : { reply: 'Какие отчёты нужны?', request: null };
        return Response.json({
            choices: [{ message: { content: JSON.stringify(answer) } }],
            usage: { prompt_tokens: 10, completion_tokens: 7 }
        });
    });

    const { app, runOneJob } = require('../src/server');
    const http = app.listen(0, '127.0.0.1');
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

    await t.test('manual Direct route validates the participant and window and persists send idempotency', async () => {
        const { rows: [client] } = await pg.query(
            "INSERT INTO clients(instagram_scoped_id) VALUES('987654321') RETURNING id");
        const { rows: [thread] } = await pg.query(
            "INSERT INTO conversations(ig_conversation_id,client_id) VALUES('ig_thread_1',$1) RETURNING id", [client.id]);
        await pg.query(
            "INSERT INTO messages(ig_message_id,conversation_id,sender_id,direction,sent_at) " +
            "VALUES('old-inbound',$1,'987654321','inbound',now()-interval '25 hours')", [thread.id]);
        const path = '/api/instagram/messages';
        const body = { conversationId: 'ig_thread_1', recipientId: '987654321', text: 'Ответ', requestId: randomUUID() };
        assert.equal((await post(path, body, { Origin: appOrigin })).status, 401);
        assert.equal((await post(path, { ...body, recipientId: '123456' }, headers)).status, 400);
        assert.equal((await post(path, body, headers)).status, 403);
        assert.equal(directCalls.length, 0);
        await pg.query("UPDATE messages SET sent_at=now() WHERE ig_message_id='old-inbound'");
        const first = await post(path, body, headers);
        assert.equal(first.status, 201, await first.clone().text());
        assert.deepEqual(await (await post(path, body, headers)).json(), { id: 'sent-by-meta-fixture', replayed: true });
        assert.deepEqual(directCalls, [{ recipient: { id: body.recipientId }, messaging_type: 'RESPONSE', message: { text: body.text } }]);

        const ambiguous = { ...body, text: 'Ответ с тайм-аутом', requestId: randomUUID() };
        const failure = await post(path, ambiguous, headers);
        assert.equal(failure.status, 504, await failure.clone().text());
        assert.equal((await failure.json()).uncertain, true);
        for (const retry of [ambiguous, { ...ambiguous, requestId: randomUUID() }]) {
            const blocked = await post(path, retry, headers);
            assert.equal(blocked.status, 409);
            assert.equal((await blocked.json()).uncertain, true);
        }
        assert.equal(directCalls.length, 2);
    });

    await t.test('signed Instagram deliveries reach the worker and replay only once per event', async () => {
        const ownId = values.INSTAGRAM_ACCOUNT_ID;
        const peer = { sender: { id: '7123456' }, recipient: { id: ownId }, timestamp: Date.now() };
        const changes = Object.entries({
            messages: { ...peer, message: { mid: 'webhook-inbound', text: 'Здравствуйте' } },
            message_edit: { ...peer, message_edit: { mid: 'webhook-inbound', text: 'Уточнение' } },
            message_reactions: { ...peer, reaction: { mid: 'webhook-inbound', action: 'react' } },
            messaging_handover: { ...peer, pass_thread_control: { new_owner_app_id: '123' } },
            messaging_postbacks: { ...peer, postback: { payload: 'example' } },
            messaging_referral: { ...peer, referral: { source: 'SHORTLINK' } },
            messaging_seen: { ...peer, read: { mid: 'webhook-inbound' } },
            standby: { ...peer, message: { mid: 'webhook-inbound' } },
            comments: { comment_id: '455', parent_id: '123', media: { id: '700' }, text: 'Комментарий' },
            live_comments: { id: '456', media: { id: '700' }, text: 'Комментарий эфира' },
            mentions: { media_id: '700' },
            story_insights: { media_id: '700', reach: 5 }
        }).map(([field, value]) => ({ field, value }));
        const body = JSON.stringify({ object: 'instagram', entry: [{ id: ownId, changes }] });
        const signature = raw => 'sha256=' + createHmac('sha256', values.META_APP_SECRET).update(raw).digest('hex');
        const delivery = (raw, sig = signature(raw)) => nativeFetch(base + '/webhooks/instagram', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: raw
        });
        assert.equal((await delivery(body + ' ', signature(body))).status, 401);
        assert.equal((await delivery(body)).status, 200);
        assert.equal((await delivery(body)).status, 200);
        assert.equal((await delivery('[' + body + ']')).status, 200);
        for (let i = 0; i < 12; i++) await runOneJob();
        const endpoint = base + '/api/instagram/webhook-events';
        assert.equal((await nativeFetch(endpoint)).status, 401);
        const status = await nativeFetch(endpoint, { headers });
        assert.equal(status.status, 200);
        const { data } = await status.json();
        assert.equal(data.length, 12);
        assert.ok(data.every(item => item.count === 1 && item.lastEvent), JSON.stringify(data));
        assert.deepEqual((await pg.query(
            "SELECT direction,text FROM messages WHERE ig_message_id='webhook-inbound'")).rows,
        [{ direction: 'inbound', text: 'Уточнение' }]);
        assert.equal((await pg.query("SELECT count(*)::int AS count FROM ig_comments WHERE media_id='700'")).rows[0].count, 2);
        assert.equal((await pg.query("SELECT parent_comment_id FROM ig_comments WHERE ig_comment_id='455'")).rows[0].parent_comment_id, '123');
        assert.equal((await pg.query("SELECT count(*)::int AS count FROM direct_ai_replies WHERE inbound_id='webhook-inbound'")).rows[0].count, 0);
    });

    await t.test('an ambiguous publish stays failed and is never sent again by the worker or the publish route', async () => {
        const { rows: [draft] } = await pg.query(
            "INSERT INTO content_items(status,created_by) VALUES('publishing','fixture') RETURNING id");
        const { rows: [job] } = await pg.query(
            "INSERT INTO job_queue(kind,payload) VALUES('publish_content',$1) RETURNING id",
            [JSON.stringify({ contentId: draft.id, containerId: '70101' })]);
        await runOneJob();
        const { rows: [saved] } = await pg.query('SELECT state,payload FROM job_queue WHERE id=$1', [job.id]);
        assert.equal(saved.state, 'failed');
        assert.equal(saved.payload.publishingAttempted, true);
        const { rows: [content] } = await pg.query('SELECT status,last_error FROM content_items WHERE id=$1', [draft.id]);
        assert.equal(content.status, 'failed');
        assert.match(content.last_error, /не подтвердила результат/);
        await runOneJob();
        assert.equal((await post('/api/content/' + draft.id + '/publish', {}, headers)).status, 409);
        assert.equal(publishAttempts, 1);
    });

    await t.test('webhook logs report parse, signature, scope and worker outcomes without private data', async t => {
        const entries = [];
        t.mock.method(console, 'info', line => entries.push(JSON.parse(line)));
        const safeLogs = id => entries.filter(entry => entry.requestId === id);
        const endpoint = base + '/webhooks/instagram';
        const signed = (body, secret = values.META_APP_SECRET) =>
            'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
        const delivery = async (body, { signature, contentType = 'application/json', contentEncoding } = {}) => {
            const response = await nativeFetch(endpoint, { method: 'POST', body, headers: {
                'Content-Type': contentType, ...(signature ? { 'X-Hub-Signature-256': signature } : {}),
                ...(contentEncoding ? { 'Content-Encoding': contentEncoding } : {})
            } });
            await response.text();
            const id = response.headers.get('x-webhook-request-id');
            assert.match(id, /^[0-9a-f-]{36}$/);
            return { status: response.status, id };
        };
        const ownId = values.INSTAGRAM_ACCOUNT_ID;
        const identifier = 'marker-not-for-logs';
        const callback = (account, isSelf) => JSON.stringify({
            object: 'instagram',
            entry: [{ id: account, field: 'messages', value: [{
                sender: { id: '9988776655' }, recipient: { id: account }, timestamp: Date.now(),
                message: { mid: identifier, is_self: isSelf, text: 'unlogged fixture text' }
            }] }]
        });
        const body = callback(ownId, true);
        const invalidJson = '{';
        const foreign = callback('0', false);
        const wrongObject = JSON.stringify({object: 'page', entry: []});
        for (const fixture of [
            [body, {}, 401, 'missing', 'rejected'],
            [body, { signature: signed(body, 'wrong') }, 401, 'invalid', 'rejected'],
            [invalidJson, { signature: signed(invalidJson) }, 400, 'valid', 'invalid_json'],
            [body, { contentType: 'text/plain', signature: signed(body) }, 415, 'not_checked', 'unsupported_content_type'],
            [body, { contentEncoding: 'gzip', signature: signed(body) }, 415, 'not_checked', 'unsupported_content_encoding'],
            ['z'.repeat(1024 * 1024 + 1), {}, 413, 'not_checked', 'body_too_large'],
            [wrongObject, { signature: signed(wrongObject) }, 200, 'valid', 'ignored_object_or_empty']
        ]) {
            const [raw, options, expectedStatus, signatureStatus, outcome] = fixture;
            const { status, id } = await delivery(raw, options);
            assert.equal(status, expectedStatus);
            const logs = safeLogs(id);
            assert.deepEqual(logs.map(log => log.phase), ['received', 'http_result']);
            assert.equal(logs[1].status, expectedStatus);
            assert.equal(logs[1].signature, signatureStatus);
            assert.equal(logs[1].outcome, outcome);
        }

        const sample = await delivery(foreign, { signature: signed(foreign) });
        const probe = await delivery(body, { signature: signed(body) });
        const replay = await delivery(body, { signature: signed(body) });
        for (let i = 0; i < 4; i++) await runOneJob();
        assert.equal(sample.status, 200);
        assert.equal(probe.status, 200);
        assert.equal(replay.status, 200);
        const sampleLogs = safeLogs(sample.id);
        assert.deepEqual(sampleLogs[1].types, ['messages']);
        assert.equal(sampleLogs[2].outcome, 'ignored_scope_or_type');
        const probeLogs = safeLogs(probe.id);
        assert.equal(probeLogs[1].outcome, 'queued');
        assert.equal(probeLogs[2].outcome, 'processed');
        assert.equal(probeLogs[2].selfTests, 1);
        assert.equal(probeLogs[2].eventId, probeLogs[1].eventId);
        assert.equal(safeLogs(replay.id)[1].outcome, 'duplicate_delivery');
        assert.equal((await pg.query("SELECT state FROM webhook_events WHERE id=$1", [probeLogs[2].eventId])).rows[0].state, 'done');
        assert.equal((await pg.query("SELECT count(*)::int AS count FROM messages WHERE ig_message_id=$1", [identifier])).rows[0].count, 0);
        assert.equal((await pg.query("SELECT count(*)::int AS count FROM clients WHERE instagram_scoped_id='9988776655'")).rows[0].count, 0);
        const output = JSON.stringify(entries);
        for (const secret of [values.META_APP_SECRET, identifier, '9988776655', 'unlogged fixture text', signed(body)]) {
            assert.ok(!output.includes(secret), 'webhook logs must exclude private input');
        }
    });

    await t.test('Direct approval uses Groq, previous turns, knowledge and automation without sending', async () => {
        process.env.AI_DAILY_REQUEST_LIMIT = '5';
        await pg.query("INSERT INTO app_settings(key,value) VALUES('direct_ai',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",
            [JSON.stringify({ enabled: false, newMode: 'approval' })]);
        await pg.query("INSERT INTO knowledge_documents(title,body,tags,enabled) VALUES ('Интеграция календаря','Поддерживаем рабочие календари',ARRAY['календарём'],true)");
        await pg.query("INSERT INTO automation_rules(name,trigger_type,action,enabled,created_by) VALUES ('Проверка входящего','message','notify',true,'fixture')");
        await pg.query("INSERT INTO messages(ig_message_id,sender_id,direction,text,sent_at) VALUES ('previous-ig','778899','inbound','Работают три менеджера',now()-interval '5 minutes')");
        const raw = JSON.stringify({ object: 'instagram', entry: [{
            id: values.INSTAGRAM_ACCOUNT_ID, messaging: [{ sender: { id: '778899' },
                recipient: { id: values.INSTAGRAM_ACCOUNT_ID }, timestamp: Date.now(),
                message: { mid: 'approval-ig', text: 'Сделайте интеграцию с календарём' } }]
        }] });
        const signature = 'sha256=' + createHmac('sha256', values.META_APP_SECRET).update(raw).digest('hex');
        const received = await nativeFetch(base + '/webhooks/instagram', { method: 'POST', body: raw,
            headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature } });
        assert.equal(received.status, 200);
        await runOneJob();
        await pg.query("UPDATE job_queue SET run_at=now() WHERE kind='direct_ai' AND state='queued'");
        for (let i = 0; i < 5; i++) await runOneJob();
        assert.deepEqual((await pg.query("SELECT state,provider,draft FROM direct_ai_replies WHERE inbound_id='approval-ig'")).rows,
            [{ state: 'draft', provider: 'groq', draft: 'Уточните число менеджеров' }]);
        assert.match(prompts.at(-1), /Работают три менеджера/);
        assert.match(prompts.at(-1), /Поддерживаем рабочие календари/);
        assert.equal((await pg.query("SELECT count(*)::int AS count FROM requests WHERE created_by='direct-ai'")).rows[0].count, 1);
        assert.equal((await pg.query("SELECT count(*)::int AS count FROM automation_runs WHERE event_key='approval-ig' AND state='done'")).rows[0].count, 1);
        assert.equal(directCalls.length, 2);
    });

    await t.test('knowledge import preview requires a session and same origin and keeps the database unchanged', async () => {
        const before = (await pg.query('SELECT count(*)::int AS count FROM knowledge_documents')).rows[0].count;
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
        assert.equal((await pg.query('SELECT count(*)::int AS count FROM knowledge_documents')).rows[0].count, before);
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
