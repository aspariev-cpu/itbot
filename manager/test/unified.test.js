const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { fork } = require('node:child_process');
const { createServer } = require('node:http');
const { createHmac } = require('node:crypto');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { setTimeout: delay } = require('node:timers/promises');

async function listen(server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
}

test('unified service handles Telegram AI, protects CRM sessions and streams large uploads', { timeout: 65000 }, async t => {
    const appOrigin = 'https://unified.test';
    const probe = createServer();
    const port = await listen(probe);
    await new Promise(resolve => probe.close(resolve));

    let uploadedBytes = 0;
    const storage = createServer(async (req, res) => {
        assert.equal(req.method, 'PUT');
        for await (const chunk of req) uploadedBytes += chunk.length;
        res.writeHead(200, { ETag: '"fixture"' }).end();
    });
    const storagePort = await listen(storage);
    t.after(() => storage.close());
    const owner = { login: 'test-owner', password: 'synthetic-password' };
    const fixtures = {
        NODE_ENV: 'production', PORT: String(port), WEBAPP_URL: appOrigin, APP_URL: appOrigin, GROUP_ID: '-100123',
        ADMIN_IDS: '123', BOT_TOKEN: '123:synthetic', DATABASE_URL: 'postgresql://unused.invalid/combined',
        SESSION_SECRET: 'synthetic-session-secret-over-32-bytes',
        DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
        INIT_ADMIN_LOGIN: owner.login, INIT_ADMIN_PASSWORD: owner.password,
        META_WEBHOOK_VERIFY_TOKEN: 'synthetic-verifier', META_APP_SECRET: 'synthetic-signing-secret',
        INSTAGRAM_ACCOUNT_ID: '99', INSTAGRAM_DIRECT_ENABLED: 'false', AI_AUTO_REPLY_ENABLED: 'false',
        AI_PROVIDER:'groq', AI_MODEL:'openai/gpt-oss-120b', GROQ_API_KEY:'synthetic-groq-key', AI_FREE_ONLY:'true',
        AI_CONFIRMED_FREE_PROVIDERS:'groq', AI_DAILY_REQUEST_LIMIT:'30', AI_MONTHLY_TOKEN_LIMIT:'0',
        STORAGE_ENDPOINT: 'http://127.0.0.1:' + storagePort, STORAGE_BUCKET: 'test-bucket',
        STORAGE_ACCESS_KEY: 'synthetic-key', STORAGE_SECRET_KEY: 'synthetic-secret', STORAGE_REGION: 'us-east-1'
    };

    // Keep PostgreSQL outside the application process, like the Render/Neon setup.
    const db = new PGlite();
    await db.waitReady;
    t.after(() => db.close());
    let logs = '';
    const calls = [];
    let nextGroq;
    let nextTelegram;
    const complete = {reply:'Ответ фикстуры: какие роли нужны?',summary:'CRM: роли и отчётность',handoff:null,
        buttons:['dika-demo','miniapp','https://invalid.example']};
    async function launch() {
        const child = fork(join(__dirname, '../../unified.js'), [], {
            execArgv: ['--require', join(__dirname, '../test-support/unified-preload.cjs')],
            env: { ...process.env, ...fixtures }, serialization: 'advanced', silent: true
        });
        for (const stream of [child.stdout, child.stderr]) {
            stream.on('data', chunk => { logs = (logs + chunk).slice(-4096); });
        }
        child.on('message', async message => {
            if (message.external) {
                const {id,kind,data} = message.external;
                calls.push({method:kind,body:data});
                const handler = kind === 'groq' ? nextGroq : nextTelegram;
                if (kind === 'groq') nextGroq=undefined;
                else nextTelegram=undefined;
                const result = handler ? await handler() : kind === 'groq' ? complete : null;
                if (child.connected) child.send({id,result});
                return;
            }
            if (!message.database) { calls.push(message); return; }
            const { id, sql, params } = message.database;
            let reply;
            try {
                const result = params?.length ? await db.query(sql, params) : (await db.exec(sql)).at(-1);
                reply = { id, result: { ...result, rowCount: result.affectedRows || result.rows.length } };
            } catch (error) { reply = { id, failure: { message: error.message, code: error.code } }; }
            if (child.connected) child.send(reply);
        });
        const exited = once(child, 'exit');
        t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill(); await exited; });
        let healthy;
        for (let attempt = 0; attempt < 100; attempt++) {
            healthy = await get('/health').catch(() => undefined);
            if (healthy?.ok || child.exitCode !== null) break;
            await healthy?.body?.cancel();
            await delay(100);
        }
        assert.ok(healthy?.ok, logs);
        assert.deepEqual(await healthy.json(), { ok: true });
        return async () => {
            child.send('shutdown');
            assert.deepEqual(await exited, [0, null]);
        };
    }

    const base = 'http://127.0.0.1:' + port;
    const get = (path, options) => fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(10000), ...options });
    const stop = await launch();
    assert.deepEqual(calls.filter(call => call.method === 'setWebhook'), [
        { method: 'setWebhook', webhookUrl: appOrigin + '/telegram/webhook' }
    ]);
    assert.equal((await get('/')).status, 200);
    assert.equal((await get('/demo/')).status, 200);
    assert.equal((await get('/api/config')).status, 200);
    const telegramHeaders = { 'content-type': 'application/json' };
    const webhookBody = JSON.stringify({ update_id: 1 });
    assert.equal((await get('/telegram/webhook', { method: 'POST', headers: telegramHeaders, body: webhookBody })).status, 404);
    telegramHeaders['x-telegram-bot-api-secret-token'] = createHmac('sha256', fixtures.BOT_TOKEN)
        .update('it-cherkessk:webhook').digest('hex');
    assert.equal((await get('/telegram/webhook', { method: 'POST', headers: telegramHeaders, body: webhookBody })).status, 200);
    const data = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)),
        user: JSON.stringify({ id: 501, first_name: 'Fixture' }) });
    const check = [...data].map(([key, value]) => key + '=' + value).join('\n');
    const initKey = createHmac('sha256', 'WebAppData').update(fixtures.BOT_TOKEN).digest();
    data.set('hash', createHmac('sha256', initKey).update(check).digest('hex'));
    const ticketRequest = JSON.stringify({ initData: data.toString(), service: 'general' });
    const submitTicket = () => get('/api/tickets', { method: 'POST',
        headers: { 'content-type': 'application/json' }, body: ticketRequest });
    const ticket = await submitTicket();
    assert.equal(ticket.status, 200, logs);
    const repeatedTicket = await submitTicket();
    assert.equal(repeatedTicket.status, 200, logs);
    assert.equal(calls.filter(call => call.method === 'createForumTopic').length, 1);
    assert.equal((await get('/auth/instagram/callback')).headers.get('location'), '/admin/login');
    assert.equal((await get('/manager')).headers.get('location'), '/manager/');
    assert.equal((await get('/manager/')).headers.get('location'), '/manager/login');
    assert.match(await (await get('/manager/login')).text(), /src="\.\/login\.js"/);
    assert.equal((await get('/manager/api/session')).status, 401);
    assert.equal((await get('/manager/styles.css')).status, 200);
    for (const path of ['/privacy', '/terms', '/data-deletion', '/legal.css']) {
        const response = await get(path);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('set-cookie'), null);
        await response.body.cancel();
    }
    const metaPath = '/webhooks/instagram';
    const challenge = await get(metaPath + '?hub.mode=subscribe&hub.verify_token=synthetic-verifier&hub.challenge=12345');
    assert.equal(await challenge.text(), '12345');
    const payload = JSON.stringify({ object: 'instagram', entry: [{ id: '99', changes: [{ field: 'story_insights', value: { id: '11' } }] }] });
    const webhook = { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload };
    assert.equal((await get(metaPath, webhook)).status, 401);
    webhook.headers['x-hub-signature-256'] = 'sha256=' + createHmac('sha256', fixtures.META_APP_SECRET).update(payload).digest('hex');
    assert.equal((await get(metaPath, webhook)).status, 200);
    assert.equal((await get(metaPath, webhook)).status, 200);
    for (let attempt = 0; attempt < 20 && !logs.includes('duplicate_delivery'); attempt++) await delay(25);
    assert.match(logs, /duplicate_delivery/);

    const credentials = await get('/manager/api/login', {
        method: 'POST', headers: { origin: appOrigin, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }, body: JSON.stringify(owner)
    });
    assert.equal(credentials.status, 200);
    const cookieHeader = credentials.headers.get('set-cookie');
    assert.match(cookieHeader, /Path=\/manager;/);
    assert.match(cookieHeader, /; Secure;/);
    const headers = { origin: appOrigin, 'x-forwarded-proto': 'https', cookie: cookieHeader.split(';')[0] };
    const crossOrigin = await get('/manager/api/logout', { method: 'POST',
        headers: { ...headers, origin: 'https://other.test' } });
    assert.equal(crossOrigin.status, 403);
    const dashboard = await (await get('/manager/', { headers })).text();
    assert.match(dashboard, /src="\.\/app\.js"/);
    assert.equal((await get('/manager/socket.io/socket.io.js')).status, 200);
    const socketEndpoint = '/manager/socket.io/?EIO=4&transport=polling';
    async function socketCheck(requestHeaders, expected) {
        const handshake = await (await get(socketEndpoint, { headers: requestHeaders })).text();
        assert.equal(handshake[0], '0');
        const url = socketEndpoint + '&sid=' + JSON.parse(handshake.slice(1)).sid;
        const packet = await get(url, { method: 'POST', headers: {...requestHeaders, 'content-type': 'text/plain'}, body: '40' });
        assert.equal(await packet.text(), 'ok');
        assert.match(await (await get(url, { headers: requestHeaders })).text(), expected);
        return url;
    }
    await socketCheck({ origin: appOrigin }, /^44/);
    const crmSocket = await socketCheck(headers, /^40/);

    async function memory() {
        const response = await get('/manager/api/system/status', { headers });
        const { runtime } = await response.json();
        assert.ok(runtime.timers >= 2);
        return runtime.memoryBytes.rss;
    }
    const idleRss = await memory();
    const limit = 512 * 1024 * 1024;
    assert.ok(idleRss < limit);
    let sampledPeak = idleRss;
    async function upload(mime, name, magic, size) {
        const boundary = 'fixtureboundary';
        const start = Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' + name +
            '"\r\nContent-Type: ' + mime + '\r\n\r\n');
        const end = Buffer.from('\r\n--' + boundary + '--\r\n');
        async function* body() {
            yield start;
            yield magic;
            const chunk = Buffer.alloc(256 * 1024, 17);
            for (let remain = size - magic.length; remain > 0; remain -= chunk.length) {
                yield chunk.subarray(0, Math.min(remain, chunk.length));
            }
            yield end;
        }
        let completed = false;
        const sending = get('/manager/api/media/upload', { method: 'POST', duplex: 'half',
            headers: { ...headers, 'content-type': 'multipart/form-data; boundary=' + boundary,
                'content-length': String(start.length + size + end.length) }, body: body() })
            .finally(() => { completed = true; });
        void sending.catch(() => {});
        while (!completed) {
            sampledPeak = Math.max(sampledPeak, await memory());
            await delay(25);
        }
        const response = await sending;
        assert.equal(response.status, 201, (await response.text()) + logs);
    }
    await upload('image/jpeg', 'example.jpg', Buffer.from([255, 216, 255, 224]), 1024);
    await upload('video/mp4', 'example.mp4', Buffer.from('0000ftypisom0000'), 96 * 1024 * 1024);
    assert.equal(uploadedBytes, 1024 + 96 * 1024 * 1024);
    assert.ok(sampledPeak < limit, 'Sampled peak RSS exceeds 512 MiB');
    t.diagnostic('Unified application process with external test DB: RSS idle ' +
        Math.round(idleRss / 1048576) + ' MiB, sampled upload peak ' + Math.round(sampledPeak / 1048576) + ' MiB');
    const clientId = 501;
    const update = payload => get('/telegram/webhook',{method:'POST',headers:telegramHeaders,body:JSON.stringify(payload)});
    const inbound = async (id,text,user=clientId) => {
        const res = await update({update_id:id,message:{message_id:id,date:Math.floor(Date.now()/1000),
            chat:{id:user,type:'private',first_name:'Fixture'},from:{id:user,is_bot:false,first_name:'Fixture'},text}});
        assert.equal(res.status,200,logs);
    };
    const getTicket = async user => (await db.query('SELECT * FROM tickets WHERE telegram_id=$1',[user])).rows[0];
    const waitFor = async (callback,message) => {
        for(let i=0;i<100;i++){
            const result=await callback();
            if(result)return result;
            await delay(80);
        }
        assert.fail(message+'\n'+logs);
    };
    const waitState = (id,state) => waitFor(async()=>{
        const {rows:[row]} = await db.query('SELECT * FROM telegram_ai_work WHERE ticket_id=$1',[id]);
        return row?.state===state && row;
    },'Expected assistant state '+state);
    await db.query("INSERT INTO knowledge_documents(title,body,enabled) VALUES('CRM','Отчётность на десять сотрудников',true)");
    const first = await getTicket(clientId);
    await inbound(100,'Нужна CRM');
    assert.match(await (await get(crmSocket,{headers})).text(), /telegram:changed/);
    await inbound(101,'На десять сотрудников');
    await inbound(101,'На десять сотрудников');
    const sent = await waitState(first.id,'sent');
    await waitFor(async()=>Boolean((await db.query('SELECT group_message_id FROM telegram_ai_work WHERE ticket_id=$1',[first.id])).rows[0]?.group_message_id),'AI answer mirrored');
    assert.equal(calls.filter(call=>call.method==='groq').length,1);
    const prompt = calls.find(call=>call.method==='groq').body.messages[1].content;
    assert.match(prompt,/Нужна CRM.*На десять сотрудников/s);
    assert.match(prompt,/Отчётность/);
    const outgoing = calls.find(call=>call.method==='telegram-send');
    assert.equal(outgoing.body.chat_id,'501');
    assert.deepEqual(outgoing.body.reply_markup.inline_keyboard.map(([b])=>b.url||b.web_app.url),[appOrigin+'/demo/',appOrigin+'/']);
    assert.ok(sent.private_message_id);
    assert.ok(calls.some(call=>call.method==='sendChatAction'));
    const record = await (await get('/manager/api/telegram/threads/'+first.id,{headers})).json();
    assert.equal(record.assistant.summary,complete.summary);
    assert.equal(record.messages.filter(row=>row.direction==='inbound').length,2);
    assert.equal(record.messages.filter(row=>row.origin==='ai').length,1);
    assert.ok(record.ticket.request_id);
    const press = async (action,id,actor=123,thread=first.thread_id) => {
        const result=await update({update_id:id,callback_query:{id:String(id),from:{id:actor,first_name:'Staff',is_bot:false},
            chat_instance:'fixture',data:action+':'+first.id,message:{message_id:Number(first.card_message_id),
                message_thread_id:Number(thread),date:1,text:'карточка',chat:{id:-100123,type:'supergroup',title:'Fixture'}}}});
        assert.equal(result.status,200);
    };
    let release;
    nextGroq=()=>new Promise(resolve=>{release=resolve;});
    await inbound(102,'Обсудим роли?');
    await waitFor(()=>release,'Groq started');
    const generationRss=await memory();
    assert.ok(generationRss<limit);
    t.diagnostic('RSS during Telegram AI generation: '+Math.round(generationRss/1048576)+' MiB');
    await press('work',103,999);
    assert.equal((await getTicket(clientId)).status,'new');
    await press('work',104);
    assert.equal((await getTicket(clientId)).status,'working');
    release(complete);
    await waitState(first.id,'cancelled');
    await inbound(105,'Сообщение для разработчика');
    assert.equal(calls.filter(call=>call.method==='telegram-send').length,1);
    const manual = await update({update_id:107,message:{message_id:107,date:Math.floor(Date.now()/1000),
        message_thread_id:Number(first.thread_id),chat:{id:-100123,type:'supergroup',title:'Fixture'},from:{id:123,is_bot:false,first_name:'Staff'},
        text:'Ответ разработчика вручную'}});
    assert.equal(manual.status,200);
    assert.ok((await db.query("SELECT 1 FROM telegram_crm_messages WHERE ticket_id=$1 AND origin='group' AND body='Ответ разработчика вручную'",
        [first.id])).rows.length);
    await press('resume',106);
    assert.equal((await getTicket(clientId)).status,'new');
    await press('work',104);
    assert.equal((await getTicket(clientId)).status,'new','a replay of a staff action must not take over again');
    const toggle = enabled => get('/manager/api/telegram/ai/settings',{method:'PATCH',
        headers:{...headers,'content-type':'application/json'},body:JSON.stringify({enabled})});
    assert.equal((await toggle(false)).status,200);
    await inbound(108,'Сообщение при глобальной паузе');
    assert.equal((await db.query('SELECT state FROM telegram_ai_work WHERE ticket_id=$1',[first.id])).rows[0].state,'cancelled');
    assert.equal((await toggle(true)).status,200);

    nextGroq=async()=>({status:429,headers:{'retry-after':'90'}});
    await inbound(110,'Отдельный проект для второго клиента',502);
    const second=await getTicket(502);
    const retry=await waitFor(async()=>{
        const {rows:[row]}=await db.query('SELECT * FROM telegram_ai_work WHERE ticket_id=$1',[second.id]);
        return row?.state==='queued' && row.reason && row;
    },'Retry-After stored');
    assert.ok(new Date(retry.run_at).getTime()-Date.now()>80000);
    const isolated=calls.filter(call=>call.method==='groq').at(-1).body.messages[1].content;
    assert.doesNotMatch(isolated,/Нужна CRM|Сообщение для разработчика/);
    nextTelegram=async()=>({status:429,retryAfter:90});
    await db.query('UPDATE telegram_ai_work SET run_at=now() WHERE ticket_id=$1',[second.id]);
    const ready=await waitState(second.id,'ready');
    assert.ok(new Date(ready.run_at).getTime()-Date.now()>80000);
    nextTelegram=async()=>({unknown:true});
    const generations=calls.filter(call=>call.method==='groq').length;
    await db.query('UPDATE telegram_ai_work SET run_at=now() WHERE ticket_id=$1',[second.id]);
    await waitState(second.id,'unknown');
    assert.equal(calls.filter(call=>call.method==='groq').length,generations);
    assert.equal((await db.query("SELECT count(*)::int AS count FROM telegram_crm_messages WHERE origin='ai' AND ticket_id=$1",[second.id])).rows[0].count,0);
    await stop();
    const { rows:[pending] } = await db.query("INSERT INTO telegram_crm_messages(ticket_id,private_message_id,direction,origin,body) " +
        "VALUES($1,111,'inbound','client','Новая задача после перезапуска') RETURNING id",[first.id]);
    await db.query("UPDATE telegram_ai_work SET state='generating',latest_id=$2,claimed_id=$2," +
        "lease_until=now()-interval '1 second',generation_attempts=1,decision=NULL WHERE ticket_id=$1",[first.id,pending.id]);
    await db.query("UPDATE telegram_ai_work SET state='sending',lease_until=now()-interval '1 second' WHERE ticket_id=$1",[second.id]);

    const sendCount = calls.filter(call => call.method === 'sendMessage').length;
    const stopAfterRestart = await launch();
    assert.equal((await get('/manager/api/session', { headers })).status, 200);
    assert.equal((await submitTicket()).status, 200, logs);
    assert.equal((await get(metaPath, webhook)).status, 200);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM webhook_events')).rows[0].count, 1);
    await waitState(second.id,'unknown');
    assert.equal(calls.filter(call => call.method === 'createForumTopic').length, 2);
    await waitState(first.id,'sent');
    await waitFor(async()=>Boolean((await db.query(
        'SELECT group_message_id FROM telegram_ai_work WHERE ticket_id=$1',[first.id])).rows[0]?.group_message_id),'Recovered answer mirrored');
    assert.equal(calls.filter(call => call.method === 'sendMessage').length, sendCount+1);
    assert.equal(calls.filter(call => call.method === 'setWebhook').length, 2);
    await stopAfterRestart();
});
