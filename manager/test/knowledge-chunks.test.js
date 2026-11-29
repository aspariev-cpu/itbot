const test = require('node:test');
const assert = require('node:assert/strict');
const { knowledgeChunks, rankKnowledge, findAiKnowledge, simulationPrompt, conversationRules, readSimulation } = require('../src/ai-simulation');
const doc = {id: 1,title:'Единый документ',category:'Общее',tags:[],body:'# Сайты\n'+('Интернет-магазины, каталог товаров. '.repeat(100))+'\n# Производство\nDika Knit: учёт выработки, смены, остатки заказов и вязальные машины.'};
test('finds a relevant passage beyond the first 1200 characters',()=>{
    const result=rankKnowledge([doc],'Как учитывать выработку сотрудников за смену?');
    assert.match(result[0].excerpt,/Dika Knit/);
    assert.ok(result[0].excerpt.length<=1161);
    assert.equal(rankKnowledge([doc],'Здравствуйте!').length,0);
});
test('chunks preserve headings, and are bounded',()=>{
    const chunks=knowledgeChunks(doc.body);
    assert.ok(chunks.length>3);
    assert.ok(chunks.every(x=>x.text.length<=1000));
    assert.equal(chunks.at(-1).heading,'Производство');
});
test('knowledge query handles inflections and uses enabled-document filter',async()=>{
    const db={query:async(sql,params)=>{assert.match(sql,/enabled = true/);assert.match(params[0],/отчёт/);return {rows:[doc]};}};
    await findAiKnowledge(db,'отчёты и выработка');
});
test('continuation explicitly suppresses repeated greeting',()=>{
    assert.match(conversationRules(false),/представься виртуальным/);
    assert.match(conversationRules(true),/не здоровайся/);
    const input=readSimulation({scenario:'conversation',provider:'groq',model:'test',message:'Расскажите подробнее',instructions:'',useKnowledge:true,history:Array(8).fill({message:'CRM',reply:'Уточните задачу'})});
    assert.match(simulationPrompt(input,[]),/не здоровайся/);
});
