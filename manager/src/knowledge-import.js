const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const yauzl = require('yauzl');
const { SaxesParser } = require('saxes');

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_LENGTH = 50000;
const MAX_PDF_PAGES = 120;
const IMPORT_TIMEOUT_MS = 15000;
const DOCX_NS = new Set([
    'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'http://purl.oclc.org/ooxml/wordprocessingml/main'
]);
const PACKAGE_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const DOCX_MAIN_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const MAIN_XML = 'word/document.xml';
const TYPES_XML = '[Content_Types].xml';

class KnowledgeImportError extends Error {
    constructor(message, status = 422) {
        super(message);
        this.status = status;
    }
}

function decodeText(bytes, fallback = 'utf-8') {
    let encoding = fallback;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
    if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) encoding = 'utf-8';
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

function readTxt(bytes, encoding) {
    try {
        const text = decodeText(bytes, encoding);
        if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f-\u009f]/u.test(text)) {
            throw new Error('Unexpected control character');
        }
        return text;
    } catch {
        throw new KnowledgeImportError('TXT не читается. Выберите подходящую кодировку или сохраните файл в UTF-8.');
    }
}

function textCollector() {
    let text = '';
    let truncated = false;
    return {
        append(value) {
            const remaining = MAX_TEXT_LENGTH - text.length;
            text += value.slice(0, remaining);
            if (value.length > remaining) truncated = true;
        },
        get truncated() { return truncated; },
        finish() {
            const body = text.replace(/[\ud800-\udbff]$/u, '')
                .replace(/\r\n?/g, '\n').replace(/\f/g, '\n').replace(/\0/g, '')
                .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
            if (!body) throw new KnowledgeImportError('В документе нет текста для импорта.');
            return { body, truncated };
        }
    };
}

async function readDocxParts(bytes) {
    const limits = new Map([[TYPES_XML, 256 * 1024], [MAIN_XML, 4 * 1024 * 1024]]);
    const parts = new Map();
    const zip = await yauzl.fromBufferPromise(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), {
        validateEntrySizes: true, strictFileNames: true
    });
    try {
        if (zip.entryCount > 2000) throw new KnowledgeImportError('В DOCX слишком много внутренних файлов.');
        for await (const entry of zip.eachEntry()) {
            const limit = limits.get(entry.fileName);
            if (!limit) continue;
            if (parts.has(entry.fileName)) throw new KnowledgeImportError('В DOCX дублируется служебный файл.');
            if (entry.uncompressedSize > limit) throw new KnowledgeImportError('Текстовые данные внутри DOCX слишком велики.');
            const stream = await zip.openReadStreamPromise(entry);
            let size = 0;
            const chunks = [];
            for await (const chunk of stream) {
                size += chunk.length;
                if (size > limit) throw new KnowledgeImportError('Текстовые данные внутри DOCX слишком велики.');
                chunks.push(chunk);
            }
            parts.set(entry.fileName, decodeText(Buffer.concat(chunks)));
        }
    } finally {
        zip.close();
    }
    if (!parts.has(TYPES_XML) || !parts.has(MAIN_XML)) {
        throw new KnowledgeImportError('В DOCX отсутствует основной документ.');
    }
    return parts;
}

function parseXml(text, bind) {
    const parser = new SaxesParser({ xmlns: true });
    parser.on('doctype', () => { throw new KnowledgeImportError('DOCX содержит неподдерживаемое объявление XML.'); });
    bind(parser);
    parser.write(text).close();
}

async function readDocx(bytes, collector) {
    let parts;
    try {
        parts = await readDocxParts(bytes);
        let documentType = false;
        parseXml(parts.get(TYPES_XML), parser => {
            parser.on('opentag', tag => {
                if (tag.uri === PACKAGE_TYPES_NS && tag.local === 'Override' &&
                    tag.attributes.PartName?.value === '/' + MAIN_XML &&
                    tag.attributes.ContentType?.value === DOCX_MAIN_TYPE) documentType = true;
            });
        });
        if (!documentType) throw new KnowledgeImportError('Файл должен быть обычным документом DOCX.');

        let seenBody = false;
        let bodyDepth = 0;
        let textDepth = 0;
        let depth = 0;
        parseXml(parts.get(MAIN_XML), parser => {
            parser.on('opentag', tag => {
                depth += 1;
                if (depth > 128) throw new KnowledgeImportError('DOCX содержит слишком глубоко вложенную разметку.');
                const isWord = DOCX_NS.has(tag.uri);
                if (depth === 1 && (!isWord || tag.local !== 'document')) {
                    throw new KnowledgeImportError('Основной файл DOCX не является документом Word.');
                }
                if (!isWord) return;
                if (depth === 2 && tag.local === 'body') { bodyDepth = depth; seenBody = true; }
                if (!bodyDepth) return;
                if (tag.local === 't') textDepth = depth;
                if (tag.local === 'br' || tag.local === 'cr') collector.append('\n');
                if (tag.local === 'tab') collector.append('\t');
            });
            parser.on('text', value => {
                if (textDepth && depth === textDepth) collector.append(value);
            });
            parser.on('closetag', tag => {
                if (bodyDepth && DOCX_NS.has(tag.uri) && tag.local === 'p') collector.append('\n');
                if (depth === textDepth) textDepth = 0;
                if (depth === bodyDepth) bodyDepth = 0;
                depth -= 1;
            });
        });
        if (!seenBody) throw new KnowledgeImportError('В DOCX отсутствует основной текст.');
    } catch (error) {
        if (error instanceof KnowledgeImportError) throw error;
        throw new KnowledgeImportError('Не удалось прочитать DOCX. Проверьте, что файл открывается в Word.');
    }
}

async function readPdf(bytes, collector) {
    if (!Buffer.from(bytes.subarray(0, 1024)).includes('%PDF-')) {
        throw new KnowledgeImportError('Содержимое файла не соответствует формату PDF.');
    }
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const assets = path.dirname(require.resolve('pdfjs-dist/package.json'));
    const assetDirectory = name => path.join(assets, name).split(path.sep).join('/') + '/';
    const task = getDocument({
        data: bytes,
        cMapUrl: assetDirectory('cmaps'),
        standardFontDataUrl: assetDirectory('standard_fonts'),
        iccUrl: assetDirectory('iccs'),
        useWorkerFetch: false,
        useSystemFonts: false,
        useWasm: false,
        disableFontFace: true,
        enableXfa: false,
        verbosity: 0
    });
    try {
        const pdf = await task.promise;
        if (pdf.numPages > MAX_PDF_PAGES) {
            throw new KnowledgeImportError('В PDF больше 120 страниц. Разделите его на несколько файлов.');
        }
        for (let index = 1; index <= pdf.numPages && !collector.truncated; index += 1) {
            const page = await pdf.getPage(index);
            const reader = page.streamTextContent().getReader();
            try {
                while (!collector.truncated) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    for (const item of value.items) {
                        if (typeof item.str === 'string') collector.append(item.str);
                        if (item.hasEOL) collector.append('\n');
                        if (collector.truncated) break;
                    }
                }
            } finally {
                await reader.cancel().catch(() => {});
                page.cleanup();
            }
            collector.append('\n\n');
        }
    } catch (error) {
        if (error instanceof KnowledgeImportError) throw error;
        if (error.name === 'PasswordException') throw new KnowledgeImportError('PDF защищён паролем. Загрузите копию без пароля.');
        throw new KnowledgeImportError('Не удалось прочитать PDF или его текстовый слой.');
    } finally {
        await task.destroy().catch(() => {});
    }
}

async function readDocument({ bytes, extension, encoding }) {
    const collector = textCollector();
    if (['.txt', '.md'].includes(extension)) collector.append(readTxt(bytes, encoding));
    if (extension === '.docx') await readDocx(bytes, collector);
    if (extension === '.pdf') await readPdf(bytes, collector);
    if (extension === '.pdf') {
        try { return collector.finish(); } catch {
            throw new KnowledgeImportError('В PDF нет доступного текстового слоя. Для скана сначала распознайте текст.');
        }
    }
    return collector.finish();
}

let parsing = false;
async function previewKnowledgeFile(file, encoding = 'utf-8', displayName) {
    const name = path.basename(file?.originalname || '').normalize('NFC');
    const extension = path.extname(name).toLowerCase();
    if (!Buffer.isBuffer(file?.buffer) || file.buffer.length === 0) {
        throw new KnowledgeImportError('Выберите файл TXT, Markdown, PDF или DOCX.', 400);
    }
    if (file.buffer.length > MAX_FILE_BYTES) throw new KnowledgeImportError('Максимальный размер файла — 8 МБ.', 413);
    if (!['.txt', '.md', '.pdf', '.docx'].includes(extension)) {
        throw new KnowledgeImportError('Поддерживаются только TXT, Markdown, PDF и DOCX.', 415);
    }
    if (!['utf-8', 'windows-1251'].includes(encoding)) {
        throw new KnowledgeImportError('Неизвестная кодировка TXT.', 400);
    }
    if (parsing) throw new KnowledgeImportError('Другой файл ещё обрабатывается. Повторите через несколько секунд.', 429);
    parsing = true;
    try {
        const bytes = Uint8Array.from(file.buffer);
        const result = await new Promise((resolve, reject) => {
            const worker = new Worker(__filename, {
                workerData: { knowledgeImport: true, bytes, extension, encoding },
                transferList: [bytes.buffer],
                resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 8 }
            });
            let timedOut = false;
            const interrupt = setTimeout(() => {
                timedOut = true;
                worker.terminate().catch(() => {});
            }, IMPORT_TIMEOUT_MS);
            interrupt.unref();
            worker.once('message', message => {
                clearTimeout(interrupt);
                if (message.error) reject(new KnowledgeImportError(message.error));
                else resolve(message);
            });
            worker.once('error', () => {
                clearTimeout(interrupt);
                reject(new KnowledgeImportError('Не удалось обработать этот документ.'));
            });
            worker.once('exit', () => {
                clearTimeout(interrupt);
                const reason = timedOut ? 'Разбор занял слишком много времени.' : 'Разбор документа завершился без результата.';
                reject(new KnowledgeImportError(reason + ' Попробуйте разделить файл.'));
            });
        });
        const label = typeof displayName === 'string' && path.extname(displayName).toLowerCase() === extension
            ? path.basename(displayName.replace(/\\/g, '/')).normalize('NFC') : name;
        const title = label.slice(0, -extension.length).replace(/[\u0000-\u001f\u007f-\u009f]/gu, '').trim().slice(0, 240);
        return { ...result, title };
    } finally {
        parsing = false;
    }
}

if (!isMainThread && workerData?.knowledgeImport) {
    readDocument(workerData).then(
        result => parentPort.postMessage(result),
        error => parentPort.postMessage({
            error: error instanceof KnowledgeImportError ? error.message : 'Не удалось извлечь текст из файла.'
        })
    );
}

module.exports = { MAX_FILE_BYTES, MAX_TEXT_LENGTH, KnowledgeImportError, previewKnowledgeFile };
