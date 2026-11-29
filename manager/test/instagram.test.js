const test = require('node:test');
const assert = require('node:assert/strict');

process.env.INSTAGRAM_ACCESS_TOKEN = 'test-token-never-real';
process.env.INSTAGRAM_ACCOUNT_ID = '17841449292481728';
process.env.META_GRAPH_API_VERSION = 'v27.0';
const instagram = require('../src/instagram');

test('profile request uses server-side Bearer token and configured Instagram ID', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    let seen;
    global.fetch = async (url, options) => {
        seen = { url: new URL(url), options };
        return { ok: true, json: async () => ({ id: '17841449292481728', username: 'itcherkessk', followers_count: 17 }) };
    };
    const data = await instagram.profile();
    assert.equal(data.username, 'itcherkessk');
    assert.equal(data.followers_count, 17);
    assert.equal(seen.url.pathname, '/v27.0/17841449292481728');
    assert.equal(seen.url.searchParams.has('access_token'), false);
    assert.equal(seen.options.headers.Authorization, 'Bearer test-token-never-real');
});

test('media pagination returns only Meta cursor and includes insights', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    const calls = [];
    global.fetch = async (url) => {
        const parsed = new URL(url); calls.push(parsed);
        if (parsed.pathname.endsWith('/media')) return { ok: true, json: async () => ({ data: [{ id: '123', media_type: 'IMAGE', like_count: 2 }], paging: { next: 'https://example.invalid/ignore', cursors: { after: 'cursor-1' } } }) };
        return { ok: true, json: async () => ({ data: [{ name: 'reach', values: [{ value: 9 }] }] }) };
    };
    const result = await instagram.mediaPage({ limit: 1 });
    assert.equal(result.paging.next, true);
    assert.equal(result.paging.after, 'cursor-1');
    assert.equal(result.data[0].insights.reach, 9);
    assert.equal(calls.some(url => url.hostname === 'example.invalid'), false);
});

test('invalid Meta token maps to safe 401 without echoing provider details', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    global.fetch = async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 190, message: 'secret provider payload' } }) });
    await assert.rejects(instagram.profile(), error => error.status === 401 && !error.message.includes('secret provider payload'));
});

test('Direct send uses POST body and does not put the token in the URL', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    let seen;
    global.fetch = async (url, options) => { seen={url:new URL(url),options}; return {ok:true,json:async()=>({message_id:'456'})}; };
    const result = await instagram.sendMessage('987','Здравствуйте');
    assert.equal(result.message_id,'456');
    assert.equal(seen.options.method,'POST');
    assert.equal(seen.url.searchParams.has('access_token'),false);
    assert.match(String(seen.options.body),/recipient/);
});

test('media container rejects a non-HTTPS URL before contacting Meta', async () => {
    await assert.rejects(instagram.createMediaContainer({mediaUrl:'http://127.0.0.1/file.jpg'}), error => error.status === 400);
});

test('comment moderation uses official hide flag and delete method without exposing token', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    const calls=[];
    global.fetch=async(url,options)=>{calls.push({url:new URL(url),options});return{ok:true,json:async()=>({success:true})}};
    await instagram.setCommentHidden('987654',true);
    await instagram.deleteComment('987654');
    assert.equal(calls[0].options.method,'POST');
    assert.equal(calls[0].options.body.get('hide'),'true');
    assert.equal(calls[1].options.method,'DELETE');
    assert.equal(calls[0].url.searchParams.has('access_token'),false);
    await assert.rejects(instagram.setCommentHidden('bad/id',true),error=>error.status===400);
});

test('carousel creates Instagram child and parent containers with HTTPS server-side media', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    const calls=[];
    global.fetch=async(url,options)=>{calls.push({url:new URL(url),options});return{ok:true,json:async()=>({id:String(calls.length)})}};
    const child=await instagram.createCarouselItem({mediaUrl:'https://cdn.example.test/photo.jpg',mimeType:'image/jpeg'});
    const parent=await instagram.createCarouselContainer({caption:'Карусель',children:[child.id,'2']});
    assert.equal(parent.id,'2');
    assert.equal(calls[0].options.body.get('is_carousel_item'),'true');
    assert.equal(calls[0].options.body.get('image_url'),'https://cdn.example.test/photo.jpg');
    assert.equal(calls[1].options.body.get('media_type'),'CAROUSEL');
    assert.equal(calls[1].options.body.get('children'),'1,2');
    assert.equal(calls[0].url.searchParams.has('access_token'),false);
    await assert.rejects(instagram.createCarouselContainer({children:['1']}),error=>error.status===400);
});

test('Stories media is submitted with STORIES type and suitable media field', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    let sent;
    global.fetch=async(url,options)=>{sent=options.body;return{ok:true,json:async()=>({id:'story-container'})}};
    await instagram.createMediaContainer({mediaUrl:'https://cdn.example.test/story.png?sig=private',mediaType:'STORIES',mimeType:'image/png'});
    assert.equal(sent.get('media_type'),'STORIES');
    assert.equal(sent.get('image_url'),'https://cdn.example.test/story.png?sig=private');
});


test('Stories listing uses the official user stories edge and enriches returned media', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    const calls=[];
    global.fetch=async(url)=>{const parsed=new URL(url);calls.push(parsed);if(parsed.pathname.endsWith('/stories'))return{ok:true,json:async()=>({data:[{id:'789'}]})};if(parsed.pathname.endsWith('/insights'))return{ok:true,json:async()=>({data:[{name:'reach',values:[{value:42}]}]})};return{ok:true,json:async()=>({id:'789',media_type:'IMAGE',media_url:'https://cdn.example.test/story.jpg'})}};
    const result=await instagram.stories();
    assert.equal(result.data[0].id,'789');
    assert.equal(result.data[0].media_url,'https://cdn.example.test/story.jpg');
    assert.equal(result.data[0].insights.reach,42);
    assert.equal(calls[0].pathname,'/v27.0/17841449292481728/stories');
    assert.equal(calls.every(url=>url.hostname==='graph.facebook.com'),true);
});


test('Direct media attachment uses the Instagram messages edge and server supplied HTTPS URL', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    let seen;
    global.fetch=async(url,options)=>{seen={url:new URL(url),options};return{ok:true,json:async()=>({message_id:'media-42'})}};
    const result=await instagram.sendMediaMessage('987','image','https://storage.example.test/signed.jpg?temporary=secret');
    assert.equal(result.message_id,'media-42');
    assert.equal(seen.url.pathname,'/v27.0/17841449292481728/messages');
    assert.equal(seen.url.searchParams.has('access_token'),false);
    const body=new URLSearchParams(seen.options.body);
    assert.deepEqual(JSON.parse(body.get('recipient')),{id:'987'});
    assert.deepEqual(JSON.parse(body.get('message')),{attachment:{type:'image',payload:{url:'https://storage.example.test/signed.jpg?temporary=secret'}}});
});

test('account insights query uses official metrics and preserves returned periods and missing values', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    let seen;
    global.fetch = async url => {
        seen = new URL(url);
        return { ok: true, json: async () => ({ data: [
            { name: 'reach', title: 'Reach', values: [{ value: 42, end_time: '2026-11-28T00:00:00+0000' }] },
            { name: 'profile_views', values: [] }
        ] }) };
    };
    const data = await instagram.accountInsights({ period: 'day', since: '2026-11-01', until: '2026-11-29' });
    assert.equal(seen.pathname, '/v27.0/17841449292481728/insights');
    assert.equal(seen.searchParams.get('period'), 'day');
    assert.equal(seen.searchParams.get('since'), '2026-11-01');
    assert.equal(seen.searchParams.get('metric').includes('profile_views'), true);
    assert.equal(seen.searchParams.has('access_token'), false);
    assert.equal(data.data[0].values[0].value, 42);
    assert.deepEqual(data.data[1].values, []);
});

test('account insights rejects invalid period and inverted date range before network access', async () => {
    await assert.rejects(instagram.accountInsights({ period: 'year' }), error => error.status === 400);
    await assert.rejects(instagram.accountInsights({ since: '2026-11-30', until: '2026-11-01' }), error => error.status === 400);
    await assert.rejects(instagram.accountInsights({ since: '2026-02-30' }), error => error.status === 400);
});

test('account insights falls back to individual metrics when Meta rejects a combined set', async t => {
    const original = global.fetch;
    t.after(() => { global.fetch = original; });
    let calls = 0;
    global.fetch = async url => {
        const parsed = new URL(url);
        calls++;
        if (parsed.searchParams.get('metric').includes(',')) return { ok: false, status: 400, json: async () => ({ error: { code: 100, message: 'unsupported combination' } }) };
        if (parsed.searchParams.get('metric') === 'reach') return { ok: true, json: async () => ({ data: [{ name: 'reach', values: [{ value: 9 }] }] }) };
        return { ok: false, status: 400, json: async () => ({ error: { code: 100, message: 'metric unavailable' } }) };
    };
    const result = await instagram.accountInsights({ period: 'lifetime' });
    assert.equal(calls, 9);
    assert.equal(result.data[0].values[0].value, 9);
    assert.match(result.data[1].unavailable, /Instagram/);
});
