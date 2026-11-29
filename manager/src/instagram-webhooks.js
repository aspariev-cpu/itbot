const { createHash,createHmac,timingSafeEqual } = require('node:crypto');
const fields = ['comments','live_comments','mentions','message_edit','message_reactions','messages',
    'messaging_handover','messaging_postbacks','messaging_referral','messaging_seen','standby','story_insights'];
const supported = new Set(fields);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const asList = value => Array.isArray(value) ? value : [];

function validSignature(raw,signature,secret) {
    if (!Buffer.isBuffer(raw) || !secret || !/^sha256=[a-f0-9]{64}$/i.test(signature || '')) return false;
    const expected = createHmac('sha256',secret).update(raw).digest();
    return timingSafeEqual(expected,Buffer.from(signature.slice(7),'hex'));
}

function classify(event) {
    if (event.message_edit || event.edit) return 'message_edit';
    if (event.reaction) return 'message_reactions';
    if (event.pass_thread_control || event.take_thread_control || event.request_thread_control || event.app_roles) return 'messaging_handover';
    if (event.postback) return 'messaging_postbacks';
    if (event.referral) return 'messaging_referral';
    if (event.read || event.seen) return 'messaging_seen';
    if (event.message) return 'messages';
    return null;
}

function visitEvents(entries, visit) {
    const field = (entry, change) => {
        if (!supported.has(change.field)) return;
        for (const value of (Array.isArray(change.value) ? change.value : [change.value]).filter(object)) {
            visit(entry, change.field, value);
        }
    };
    for (const entry of asList(entries).filter(object)) {
        field(entry, entry);
        for (const change of asList(entry.changes).filter(object)) field(entry, change);
        for (const value of asList(entry.messaging).filter(object)) {
            const type = classify(value);
            if (type) visit(entry, type, value);
        }
        for (const value of asList(entry.standby).filter(object)) visit(entry, 'standby', value);
    }
}

function eventTypes(entries) {
    const seen = new Set();
    visitEvents(entries, (_entry, type) => seen.add(type));
    return fields.filter(type => seen.has(type));
}

function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (!object(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])]));
}

function normalizeEntries(entries,accountId,pageId) {
    const events = new Map();
    if (!Array.isArray(entries) || !accountId) return [];
    const owner = new Set([accountId,pageId].filter(Boolean));
    const messagingField = new Set(fields.filter(type => !['comments','live_comments','mentions','story_insights'].includes(type)));
    const add = (entry,type,value) => {
        if (!supported.has(type) || !object(value)) return;
        const sender = String(value.sender?.id || ''), recipient = String(value.recipient?.id || '');
        const entryOwned = owner.has(String(entry.id));
        if (messagingField.has(type) ? !entryOwned && !owner.has(sender) && !owner.has(recipient) : String(entry.id) !== accountId) return;
        if (messagingField.has(type) && sender && recipient && !owner.has(sender) && !owner.has(recipient)) return;
        const messageId = String(value.message_edit?.mid || value.edit?.mid || value.message?.mid ||
            value.reaction?.mid || value.read?.mid || value.seen?.mid || value.postback?.mid || value.mid || '').slice(0,512);
        const stamp = value.timestamp ?? entry.time;
        const numeric = Number(stamp);
        const at = typeof stamp === 'number' || /^\d+$/.test(String(stamp ?? ''))
            ? new Date(numeric < 1e12 ? numeric * 1000 : numeric) : new Date(stamp);
        const time = Number.isFinite(at.getTime()) && at.getTime() > 0 ? at : null;
        const identity = type === 'messages' && messageId
            ? [type,messageId,Boolean(value.message?.is_deleted)]
            : [type, time?.toISOString() || null, canonical(value)];
        const key = createHash('sha256').update(JSON.stringify([accountId,identity])).digest('hex');
        events.set(key,{ key,type,value,messageId,sender,recipient,time,
            ownSender:owner.has(sender),ownRecipient:owner.has(recipient) });
    };
    visitEvents(entries, add);
    return [...events.values()];
}

module.exports = { fields,validSignature,eventTypes,normalizeEntries };
