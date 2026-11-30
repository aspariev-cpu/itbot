const { createReadStream } = require('node:fs');
const { open } = require('node:fs/promises');
const crypto = require('node:crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadBucketCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

function client() {
    if (!process.env.STORAGE_ENDPOINT || !process.env.STORAGE_BUCKET || !process.env.STORAGE_ACCESS_KEY || !process.env.STORAGE_SECRET_KEY) {
        const error = new Error('S3-совместимое хранилище не настроено.'); error.status = 503; throw error;
    }
    return new S3Client({ region: process.env.STORAGE_REGION || 'auto', endpoint: process.env.STORAGE_ENDPOINT,
        forcePathStyle: true, maxAttempts: 1, requestChecksumCalculation: 'WHEN_REQUIRED', credentials: { accessKeyId: process.env.STORAGE_ACCESS_KEY, secretAccessKey: process.env.STORAGE_SECRET_KEY } });
}

async function readHeader(file, length) {
    const fd = await open(file.path, 'r');
    try {
        const buffer = Buffer.alloc(Math.min(length, file.size));
        const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
        return buffer.subarray(0, bytesRead);
    } finally { await fd.close(); }
}

function inspect(file, b) {
    if (file.mimetype === 'image/jpeg' && b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (file.mimetype === 'image/png' && b.length > 8 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
    if (file.mimetype === 'video/mp4' && b.length > 12 && b.toString('ascii',4,8) === 'ftyp') return 'video/mp4';
    const error = new Error('Разрешены корректные файлы JPEG, PNG и MP4.'); error.status = 415; throw error;
}

async function put(file, mime) {
    const s3 = client();
    const key = 'media/' + crypto.randomUUID();
    const body = createReadStream(file.path);
    try {
        await s3.send(new PutObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: key, Body: body,
            ContentType: mime, ContentLength: file.size, CacheControl: 'private, max-age=0' }),
        { abortSignal: AbortSignal.timeout(120000) });
        return { key, mime };
    } finally {
        body.destroy();
        s3.destroy();
    }
}

async function upload(file) {
    const media = await put(file, inspect(file, await readHeader(file, 16)));
    return { ...media, url: await accessUrl(media.key) };
}

async function uploadDocument(file) {
    const b = await readHeader(file, 4096);
    const valid=file.mimetype==='application/pdf'&&b.subarray(0,5).toString('ascii')==='%PDF-'
        || file.mimetype==='text/plain'&&b.length>0&&b.subarray(0,Math.min(b.length,4096)).toString('utf8').includes('\ufffd')===false
        || file.mimetype==='application/vnd.openxmlformats-officedocument.wordprocessingml.document'&&b.length>4&&b[0]===0x50&&b[1]===0x4b;
    if(!valid){const error=new Error('Разрешены корректные PDF, TXT и DOCX-файлы.');error.status=415;throw error;}
    return put(file, file.mimetype);
}

async function accessUrl(key) {
    if (typeof key !== 'string' || !/^media\/[a-f0-9-]{36}$/.test(key)) throw new Error('Некорректный ключ медиафайла.');
    const s3 = client();
    try { return await getSignedUrl(s3, new GetObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: key }), { expiresIn: 21600 }); }
    finally { s3.destroy(); }
}

async function remove(key) {
    const s3 = client();
    try { await s3.send(new DeleteObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: key }), { abortSignal: AbortSignal.timeout(8000) }); }
    finally { s3.destroy(); }
}
async function checkBucket() {
    const s3 = client();
    try {
        await s3.send(new HeadBucketCommand({ Bucket: process.env.STORAGE_BUCKET }), { abortSignal: AbortSignal.timeout(8000) });
    } finally {
        s3.destroy();
    }
}
module.exports = { upload, uploadDocument, accessUrl, remove, checkBucket };
