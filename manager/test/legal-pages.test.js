const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

test('legal documents are public, bilingual and do not start a browser session', async t => {
    Object.assign(process.env, {
        NODE_ENV: 'test',
        APP_URL: 'http://manager.test',
        DATABASE_URL: 'postgresql://unused.invalid/manager',
        SESSION_SECRET: 'test-legal-pages-session-secret-32',
        DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
        INIT_ADMIN_LOGIN: 'legal-test',
        INIT_ADMIN_PASSWORD: 'local-test-password'
    });
    const { app } = require('../src/server');
    const server = app.listen(0, '127.0.0.1');
    t.after(() => new Promise(resolve => server.close(resolve)));
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const pages = [
        ['/privacy', 'Политика конфиденциальности', 'Privacy Policy'],
        ['/terms', 'Условия использования', 'Terms of Use'],
        ['/data-deletion', 'Удаление пользовательских данных', 'User Data Deletion']
    ];
    for (const [route, russian, english] of pages) {
        const response = await fetch(base + route, { redirect: 'manual' });
        assert.equal(response.status, 200, route);
        assert.match(response.headers.get('content-type'), /^text\/html; charset=utf-8$/i);
        assert.equal(response.headers.get('location'), null);
        assert.equal(response.headers.get('set-cookie'), null);
        const body = await response.text();
        assert.ok(body.includes(russian) && body.includes(english), route);
        assert.match(body, /<article id="ru" lang="ru"/);
        assert.match(body, /<article id="en" lang="en"/);
        assert.match(body, /href="\/legal.css"/);
        assert.doesNotMatch(body, /<script\b/i);
        for (const [otherRoute] of pages) assert.ok(body.includes('href="' + otherRoute + '"'), route);
    }
    const style = await fetch(base + '/legal.css');
    assert.equal(style.status, 200);
    assert.match(style.headers.get('content-type'), /^text\/css/);
    await style.text();
    const workspace = await fetch(base + '/', { redirect: 'manual' });
    assert.equal(workspace.status, 302);
    assert.equal(workspace.headers.get('location'), '/login');
    await workspace.text();
});
