const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/server.js'), 'utf8');

test('every directly referenced environment variable is documented in .env.example', () => {
    const used = new Set([...source.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map(match => match[1]));
    const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
    const listed = new Set([...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map(match => match[1]));
    assert.deepEqual([...used].filter(name => !listed.has(name)), []);
});

test('administrative API routes require a session and write routes require same origin', () => {
    const routes = [...source.matchAll(/app\.(get|post|put|patch|delete)\(['"](\/api\/[^'"]+)['"]/g)];
    assert.ok(routes.length > 20, 'expected the Manager REST API route map');
    for (const [index, match] of routes.entries()) {
        const end = source.indexOf('=>', match.index);
        const head = source.slice(match.index, end < 0 ? match.index + 500 : end);
        if (match[2] !== '/api/login') assert.match(head, /requireAuth/, `${match[1].toUpperCase()} ${match[2]} must require authentication`);
        if (['post', 'put', 'patch', 'delete'].includes(match[1]) && match[2] !== '/api/login') {
            assert.match(head, /requireSameOrigin/, `${match[1].toUpperCase()} ${match[2]} must validate request origin`);
        }
        assert.ok(index >= 0);
    }
});

test('the browser bundle never references or embeds the Instagram access token', () => {
    const publicFiles = ['app.js', 'index.html', 'login.html'].map(file => fs.readFileSync(path.join(root, 'public', file), 'utf8')).join('\n');
    assert.doesNotMatch(publicFiles, /INSTAGRAM_ACCESS_TOKEN|access_token\s*[:=]/i);
});
