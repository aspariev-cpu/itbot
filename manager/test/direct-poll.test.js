const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createDirectPoll}=require('../src/direct-poll');
test('poll baselines history, ingests a new inbound only once, skips outbound and disabled modes',async()=>{
 let enabled=true, rows=[{id:1,ig_conversation_id:'thread',participant:'22',status:'open'}], data=[], ingested=[];
 const pool={query:async sql=>({rows:sql.startsWith('SELECT')?rows:[]})};
 const make=(id,sender,time)=>({id,from:{id:sender},created_time:new Date(time).toISOString(),message:'test'});
 const realNow=Date.now; let now=realNow(); Date.now=()=>now;
 try {
 const poll=createDirectPoll({pool,instagram:{conversationMessages:async()=>({data})},directAi:{ingest:async x=>ingested.push(x)},settings:async()=>({enabled:true}),accountId:()=> '11',pageId:()=> '33',enabled:()=>enabled,log:{info(){},error(){throw Error('poll error')}}});
 data=[make('old','22',now-10000)]; await poll(); assert.equal(ingested.length,0);
 now+=30000; data.unshift(make('new','22',now-1000)); await poll(); await poll(); assert.equal(ingested.length,1); assert.equal(ingested[0].inboundId,'new');
 now+=30000; data.unshift(make('manual','33',now-1000)); await poll(); assert.equal(ingested.length,1);
 enabled=false; await poll(); enabled=true; now+=30000; data.unshift(make('after','22',now-1000)); await poll(); assert.equal(ingested.length,1);
 } finally {Date.now=realNow;}
});

test('Meta 403 / code 4 stops the current poll and doubles subsequent delays', async () => {
    let time = 0;
    let attempts = 0;
    let failing = true;
    const calls = [];
    const make = id => ({ id, ig_conversation_id: 'thread-' + id, participant: '22', status: 'open' });
    const poll = createDirectPoll({
        pool: { query: async () => ({ rows: [make(1), make(2)] }) },
        instagram: { conversationMessages: async id => {
            calls.push(id);
            if (failing) {
                attempts++;
                throw Object.assign(new Error('Fixture rate limit'), { httpStatus: 403, metaCode: 4 });
            }
            return { data: [] };
        } },
        settings: async () => ({ enabled: true }), accountId: () => '11', pageId: () => undefined,
        enabled: () => true, now: () => time, log: { warn() {}, error() { throw new Error('Unexpected error'); } }
    });
    await poll();
    time = 29999;
    await poll();
    assert.equal(attempts, 1);
    time = 30000;
    await poll();
    time = 60000;
    await poll();
    assert.equal(attempts, 2);
    assert.deepEqual(calls, ['thread-1', 'thread-1']);
    time = 90000;
    failing = false;
    await poll();
    assert.deepEqual(calls.slice(-2), ['thread-1', 'thread-2']);
});
