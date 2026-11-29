const crypto = require('node:crypto');

function key() {
    const raw = Buffer.from(process.env.DATA_ENCRYPTION_KEY || '', 'base64');
    if (raw.length !== 32) { const error = new Error('DATA_ENCRYPTION_KEY должен содержать 32 байта Base64.'); error.status = 503; throw error; }
    return raw;
}

function encrypt(value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

function decrypt(value) {
    const packed = Buffer.from(value);
    if (packed.length < 29) throw new Error('Invalid encrypted data');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), packed.subarray(0,12));
    decipher.setAuthTag(packed.subarray(12,28));
    return Buffer.concat([decipher.update(packed.subarray(28)),decipher.final()]).toString('utf8');
}

module.exports = { encrypt, decrypt };
