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
