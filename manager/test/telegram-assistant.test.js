const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { readDecision } = require('../../telegram-ai/context');
const { createActions } = require('../../telegram-ai/actions');

test('Telegram AI accepts only configured actions and strips links supplied by the model', () => {
    const buttons = new Map([['miniapp',{}],['dika-demo',{}],['request',{}],['developer',{}]]);
    const result = readDecision(JSON.stringify({
        reply:'Посмотрите https://fake.example/test или fake.example. Какие роли нужны?',
        summary:'Две роли, контакт test@example.com',
        handoff:'erase-database',
        buttons:['miniapp','https://fake.example','miniapp','dika-demo','developer','request']
    }),buttons);
    assert.deepEqual(result.buttons,['miniapp','dika-demo','developer']);
    assert.equal(result.handoff,null);
    assert.doesNotMatch(result.reply,/fake\.example/);
    assert.match(result.summary,/\[email\]/);
    assert.throws(()=>readDecision('{"reply":"https://fake.example"}',buttons),/invalid_decision/);
});

test('same registered content uses Telegram file_id across assistant instances', async () => {
    const assets=new Map(), sends=[];
    const pool={query:async(sql,[key,fileId])=>{
        if(sql.startsWith('SELECT'))return {rows:assets.has(key)?[{file_id:assets.get(key)}]:[]};
        assets.set(key,fileId);
        return {rows:[]};
    }};
    const bot={telegram:{sendPhoto:async(chat,file)=>{
        sends.push({chat,file});
        return {message_id:123,photo:[{file_id:'saved-telegram-file'}]};
    }}};
    const services=require('../../public/services.json');
    const config={pool,bot,services,publicDir:join(__dirname,'../../public'),webAppUrl:new URL('https://unified.test')};
    const first=createActions(config);
    assert.ok(first.allowedButtons.has('dika-cover'));
    assert.equal(first.allowedButtons.has('dika-presentation'),false);
    assert.equal(await first.sendAsset(99,'../../package.json'),null);
    await first.sendAsset(99,'dika-cover');
    await createActions(config).sendAsset(99,'dika-cover');
    assert.match(sends[0].file.source,/admin\.webp$/);
    assert.equal(sends[1].file,'saved-telegram-file');
});
