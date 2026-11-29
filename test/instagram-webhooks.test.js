const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { fields, normalizeEntries, validSignature } = require('../src/instagram-webhooks');

test('signature binds the exact bytes and rejects missing or altered inputs', () => {
    const body = Buffer.from('{"object":"instagram","entry":[]}');
    const signature = 'sha256=' + createHmac('sha256','fixture-secret').update(body).digest('hex');
    assert.equal(validSignature(body,signature,'fixture-secret'),true);
    assert.equal(validSignature(Buffer.concat([body,Buffer.from(' ')]),signature,'fixture-secret'),false);
    assert.equal(validSignature(body,signature,'wrong'),false);
    assert.equal(validSignature({},signature,'fixture-secret'),false);
});

const own = '1234', page = '9876', customer = '6543';
const participant = { sender:{id:customer},recipient:{id:own},timestamp:1795945000000 };
const events = {
    comments:{id:'123',media:{id:'999'}}, live_comments:{id:'124',media:{id:'999'}},
    mentions:{media_id:'999',comment_id:'125'}, story_insights:{media_id:'777',reach:8},
    messages:{...participant,message:{mid:'m_1',text:'Hello'}},
    message_edit:{...participant,message_edit:{mid:'m_1',text:'Hi'}},
    message_reactions:{...participant,reaction:{mid:'m_1',action:'react'}},
    messaging_handover:{...participant,pass_thread_control:{new_owner_app_id:'100'}},
    messaging_postbacks:{...participant,postback:{payload:'fixture'}},
    messaging_referral:{...participant,referral:{source:'SHORTLINK'}},
    messaging_seen:{...participant,read:{mid:'m_1'}},
    standby:{...participant,message:{mid:'m_1'}}
};

test('all twelve subscribed changes are recognized, with stable keys and foreign accounts filtered', () => {
    const changes = Object.entries(events).map(([field,value]) => ({field,value}));
    const first = normalizeEntries([{id:own,changes}],own,page);
    assert.deepEqual(first.map(item=>item.type).sort(), [...fields].sort());
    const duplicate = normalizeEntries([{id:own,changes},{id:own,changes}],own,page);
    assert.deepEqual(duplicate.map(item=>item.key),first.map(item=>item.key));
    assert.deepEqual(normalizeEntries([{id:'1111',changes:[{field:'comments',value:events.comments}]}],own,page),[]);
});

test('messaging and standby envelopes do not create a second incoming message; field order does not affect keys', () => {
    const entries = [{id:own,messaging:[events.messages,events.message_reactions],standby:[events.standby]},
        {id:own,changes:[{field:'messages',value:events.messages},
            {field:'message_reactions',value:Object.fromEntries(Object.entries(events.message_reactions).reverse())}]}];
    const result = normalizeEntries(entries,own,page);
    assert.deepEqual(result.map(item=>item.type),['messages','message_reactions','standby']);
    const echo = normalizeEntries([{id:page,messaging:[{...participant,sender:{id:page},recipient:{id:customer},message:{mid:'echo',is_echo:true}}]}],own,page)[0];
    assert.equal(echo.ownSender,true);
    assert.equal(echo.ownRecipient,false);
});
