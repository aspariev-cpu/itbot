const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { migrate } = require('../src/db');
const crm = require('../src/telegram-crm');
const bot = require('../../telegram-crm');
const { redact } = require('../src/direct-ai');

const original = fs.readFileSync(path.resolve(__dirname,'../../schema.sql'),'utf8');
const KEY = '12345678-1234-4234-9234-123456789012';
function adapter(pg) {
    return { async query(sql,args) {
        if (!args?.length && /;\s*\S/.test(sql.trim())) {const r=(await pg.exec(sql)).at(-1);return {...r,rowCount:r.affectedRows||r.rows.length};}
        const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows||r.rows.length};
    }};
}
async function setup(t) {
    const pg=new PGlite(); t.after(()=>pg.close());
    const db=adapter(pg);await pg.exec(original);await pg.exec(bot.schema);
    await migrate({query:sql=>pg.exec(sql)});return {pg,db};
}
async function ticket(db,uid='123456789',threadId=100) {
    const {rows:[t]}=await db.query("INSERT INTO tickets(telegram_id,name,username,service,thread_id) VALUES($1,'Тестовый клиент','test_client','crm',$2) RETURNING *",[uid,threadId]);return t;
}

test('common schema remains additive and migration is idempotent',async t=>{
    const {pg,db}=await setup(t);const row=await ticket(db);
    await db.query('INSERT INTO ticket_messages(ticket_id,private_message_id,group_message_id) VALUES($1,10,1000)',[row.id]);
    await migrate({query:sql=>pg.exec(sql)});await pg.exec(bot.schema);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM tickets')).rows[0].n,1);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM ticket_messages')).rows[0].n,1);
    const managerSchema = fs.readFileSync(path.resolve(__dirname, '../src/telegram-crm-schema.sql'), 'utf8');
    assert.equal(bot.schema.replace(/\r\n/g, '\n'), managerSchema.replace(/\r\n/g, '\n'));
    await crm.syncTelegram(db);await crm.syncTelegram(db);
    const {rows:[client]}=await db.query('SELECT id,source,telegram_id FROM clients');
    assert.equal(client.source,'telegram');assert.equal(String(client.telegram_id),String(row.telegram_id));
    const {rows:[request]}=await db.query('SELECT * FROM requests');
    assert.equal(String(request.telegram_ticket_id),String(row.id));assert.equal(String(request.client_id),String(client.id));
    assert.equal(request.category,'Разработка CRM');
    await db.query("UPDATE tickets SET status='working' WHERE id=$1",[row.id]);await crm.syncTelegram(db);
    assert.equal((await db.query('SELECT status FROM requests')).rows[0].status,'in_progress');
    await db.query("UPDATE requests SET status='waiting',description='Ручное описание'");
    await db.query("UPDATE tickets SET status='closed',project='[{\"name\":\"CRM\",\"features\":[\"Отчёты\"]}]'::jsonb WHERE id=$1",[row.id]);await crm.syncTelegram(db);
    assert.equal((await db.query('SELECT status,description FROM requests')).rows[0].status,'waiting');
    assert.equal((await db.query('SELECT description FROM requests')).rows[0].description,'Ручное описание');
});
test('Telegram inbound content is saved once, attached file metadata is not leaked to browser',async t=>{
    const {db}=await setup(t);const row=await ticket(db);await crm.syncTelegram(db);
    const m={message_id:11,date:1700000000,caption:'Фото магазина',photo:[{file_id:'small',file_unique_id:'small-id'},{file_id:'private-file-id',file_unique_id:'unique',file_size:200}]};
    await bot.recordMessage(db,row.id,m,{origin:'client',direction:'inbound',privateId:11});
    await bot.recordMessage(db,row.id,m,{origin:'client',direction:'inbound',privateId:11,groupId:200});
    const threads=await crm.listThreads(db);assert.equal(threads.data.length,1);assert.equal(threads.data[0].preview,'Фото магазина');
    const thread=await crm.getThread(db,row.id);assert.equal(thread.messages.length,1);assert.equal(String(thread.messages[0].group_message_id),'200');
    assert.equal(thread.messages[0].attachments[0].file_size,200);assert.equal(thread.messages[0].attachments[0].file_id,undefined);
});
test('CRM reply queue is idempotent, uses only the linked Telegram chat, mirrors reply to group',async t=>{
    const {db}=await setup(t);const row=await ticket(db);await crm.syncTelegram(db);
    const job=await crm.queueReply(db,row.id,'Здравствуйте',KEY,'owner');const retry=await crm.queueReply(db,row.id,'Здравствуйте',KEY,'owner');
    assert.equal(String(job.id),String(retry.id));assert.equal(await crm.queueReply(db,row.id,'Другой текст',KEY,'owner'),null);
    const sent=[];const group=[];
    const worker=bot.createOutboxWorker({pool:db,bot:{telegram:{sendMessage:async(id,text)=>{sent.push({id,text});return {message_id:12,text,date:1700000000}},copyMessage:async(...args)=>{group.push(args);return {message_id:1200}}}},groupId:'-1001',withClientLock:async(_,action)=>action(db),logError:(where,e)=>{throw e}});
    await worker();await worker();
    assert.deepEqual(sent,[{id:String(row.telegram_id),text:'Здравствуйте'}]);assert.equal(group.length,1);
    assert.equal((await db.query('SELECT state FROM telegram_crm_outbox')).rows[0].state,'sent');
    assert.equal((await db.query('SELECT origin FROM telegram_crm_messages')).rows[0].origin,'manager');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM ticket_messages')).rows[0].n,1);
});
test('closed tickets cannot be sent to; uncertain transport is never retried',async t=>{
    const {db}=await setup(t);const row=await ticket(db);let attempts=0;
    await crm.queueReply(db,row.id,'Тест',KEY,'owner');
    const worker=bot.createOutboxWorker({pool:db,bot:{telegram:{sendMessage:async()=>{attempts++;throw new Error('timeout')}}},groupId:'-1001',withClientLock:async(_,action)=>action(db),logError:(where,e)=>{throw e}});
    await worker();await worker();assert.equal(attempts,1);assert.equal((await db.query('SELECT state FROM telegram_crm_outbox')).rows[0].state,'unknown');
    await db.query("UPDATE tickets SET status='closed' WHERE id=$1",[row.id]);assert.equal(await crm.queueReply(db,row.id,'Тест2','22345678-1234-4234-9234-123456789012','owner'),null);
});
test('Telegram AI draft uses conversation and knowledge, does not queue delivery',async t=>{
    const {db}=await setup(t);const row=await ticket(db);await bot.recordMessage(db,row.id,{message_id:11,date:1700000000,text:'Нужна CRM, телефон +7 999 123 45 67'},{origin:'client',direction:'inbound',privateId:11});
    let prompt;
    const answer=await crm.makeDraft(db,row.id,{redact,knowledge:async()=>[{title:'CRM',excerpt:'Учёт заявок'}],generate:async p=>{prompt=p;return {text:'Какие данные нужно учитывать?',provider:'test',model:'test'}}});
    assert.equal(answer.draft,'Какие данные нужно учитывать?');assert.match(prompt,/Учёт заявок/);assert.match(prompt,/\[phone\]/);assert.doesNotMatch(prompt,/999 123 45 67/);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM telegram_crm_outbox')).rows[0].n,0);
});

test('Telegram auto ignores old history, claims only enabled new messages and queues once',async t=>{
    const {db}=await setup(t);const row=await ticket(db);const auto=require('../src/telegram-auto');
    const message=(id,text)=>bot.recordMessage(db,row.id,{message_id:id,date:Math.floor(Date.now()/1000),text},{origin:'client',direction:'inbound',privateId:id});
    await message(101,'Старое сообщение');await auto.setMode(db,row.id,true);
    let calls=0;const run=auto.createTelegramAuto({pool:db,transaction:fn=>fn(db),generate:async()=>{calls++;return {text:'{"reply":"Какая CRM нужна?","handoff":false}'};},knowledge:async()=>[],redact,wake:()=>{}});
    await run();assert.equal(calls,0);await message(102,'Нужна CRM');await run();await run();assert.equal(calls,1);
    const {rows:[job]}=await db.query('SELECT actor,state FROM telegram_crm_outbox');assert.equal(job.actor,'telegram-ai');assert.equal(job.state,'queued');
    await auto.setMode(db,row.id,false);assert.equal((await db.query('SELECT state FROM telegram_crm_outbox')).rows[0].state,'cancelled');
});

test('Telegram automatically enrolls new threads and leaves older and manually handled threads alone', async t => {
    const { db } = await setup(t);
    const auto = require('../src/telegram-auto');
    const old = await ticket(db, '222000001');
    const fresh = await ticket(db, '222000002', 101);
    const handled = await ticket(db, '222000003', 102);
    await db.query("UPDATE tickets SET created_at=now()-interval '1 hour' WHERE id=$1", [old.id]);
    const message = (row, id, origin, direction) => bot.recordMessage(db, row.id, {
        message_id: id, date: Math.floor(Date.now()/1000), text: 'Интересует CRM'
    }, { origin, direction, privateId:id });
    await message(old, 101, 'client', 'inbound');
    await message(fresh, 102, 'client', 'inbound');
    await message(handled, 103, 'client', 'inbound');
    await message(handled, 104, 'group', 'outbound');
    await message(handled, 105, 'client', 'inbound');
    let generated = 0;
    const run = auto.createTelegramAuto({
        pool: db, transaction: action => action(db), knowledge: async () => [], redact, wake: () => {},
        generate: async () => { generated++; return { text: '{"reply":"Уточните задачу","handoff":false}' }; }
    });
    await run();
    await run();
    assert.equal(generated, 1);
    const { rows: [job] } = await db.query('SELECT ticket_id,state FROM telegram_crm_outbox');
    assert.equal(String(job.ticket_id), String(fresh.id));
    assert.equal(job.state, 'queued');
    assert.equal((await db.query('SELECT count(*)::int AS count FROM telegram_crm_ai_modes')).rows[0].count, 1);

    await auto.setChannelEnabled(db, false);
    assert.equal((await db.query('SELECT state FROM telegram_crm_outbox')).rows[0].state, 'cancelled');
    const paused = await ticket(db, '222000004', 103);
    await message(fresh, 106, 'client', 'inbound');
    await message(paused, 107, 'client', 'inbound');
    await run();
    await auto.setChannelEnabled(db, true);
    await run();
    assert.equal(generated, 1, 'Resuming skips messages and tickets created during the pause');
    await message(fresh, 108, 'client', 'inbound');
    await run();
    assert.equal(generated, 2);
});
