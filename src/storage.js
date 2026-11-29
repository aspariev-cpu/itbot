const crypto = require('node:crypto');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadBucketCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

function client() {
    if (!process.env.STORAGE_ENDPOINT || !process.env.STORAGE_BUCKET || !process.env.STORAGE_ACCESS_KEY || !process.env.STORAGE_SECRET_KEY) {
        const error = new Error('S3-совместимое хранилище не настроено.'); error.status = 503; throw error;
    }
    return new S3Client({ region: process.env.STORAGE_REGION || 'auto', endpoint: process.env.STORAGE_ENDPOINT,
        forcePathStyle: true, credentials: { accessKeyId: process.env.STORAGE_ACCESS_KEY, secretAccessKey: process.env.STORAGE_SECRET_KEY } });
}

function inspect(file) {
    const b = file.buffer;
    if (file.mimetype === 'image/jpeg' && b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (file.mimetype === 'image/png' && b.length > 8 && b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
    if (file.mimetype === 'video/mp4' && b.length > 12 && b.toString('ascii',4,8) === 'ftyp') return 'video/mp4';
    const error = new Error('Разрешены корректные файлы JPEG, PNG и MP4.'); error.status = 415; throw error;
}

async function upload(file) {
    const mime = inspect(file);
    const s3 = client();
    const key = `media/${crypto.randomUUID()}`;
    await s3.send(new PutObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: key, Body: file.buffer, ContentType: mime, ContentLength: file.size, CacheControl: 'private, max-age=0' }));
    return { key, mime, url: await accessUrl(key) };
}

async function uploadDocument(file) {
    const b=file.buffer;
    const valid=file.mimetype==='application/pdf'&&b.subarray(0,5).toString('ascii')==='%PDF-'
        || file.mimetype==='text/plain'&&b.length>0&&b.subarray(0,Math.min(b.length,4096)).toString('utf8').includes('\ufffd')===false
        || file.mimetype==='application/vnd.openxmlformats-officedocument.wordprocessingml.document'&&b.length>4&&b[0]===0x50&&b[1]===0x4b;
    if(!valid){const error=new Error('Разрешены корректные PDF, TXT и DOCX-файлы.');error.status=415;throw error;}
    const s3=client(),key=`media/${crypto.randomUUID()}`;
    await s3.send(new PutObjectCommand({Bucket:process.env.STORAGE_BUCKET,Key:key,Body:b,ContentType:file.mimetype,ContentLength:file.size,CacheControl:'private, max-age=0'}));
    return {key,mime:file.mimetype};
}

async function accessUrl(key) {
    if (typeof key !== 'string' || !/^media\/[a-f0-9-]{36}$/.test(key)) throw new Error('Некорректный ключ медиафайла.');
    return getSignedUrl(client(), new GetObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: key }), { expiresIn: 21600 });
}

async function remove(key) { await client().send(new DeleteObjectCommand({ Bucket: process.env.STORAGE_BUCKET, Key: key })); }
async function checkBucket() {
    const s3 = client();
    try {
        await s3.send(new HeadBucketCommand({ Bucket: process.env.STORAGE_BUCKET }), { abortSignal: AbortSignal.timeout(8000) });
    } finally {
        s3.destroy();
    }
}
module.exports = { upload, uploadDocument, accessUrl, remove, checkBucket };
