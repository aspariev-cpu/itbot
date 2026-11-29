const test = require('node:test');
const assert = require('node:assert/strict');
const { crc32, deflateRawSync } = require('node:zlib');
const { MAX_FILE_BYTES, previewKnowledgeFile } = require('../src/knowledge-import');

function docxBytes() {
    const types = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '</Types>';
    const rels = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '</Relationships>';
    const document = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:p><w:r><w:t>Услуги &amp; проекты</w:t></w:r></w:p>' +
        '<w:p><w:r><w:t>Условия</w:t><w:br/><w:t>Оплата</w:t></w:r></w:p></w:body></w:document>';
    const files = { '[Content_Types].xml': types, '_rels/.rels': rels, 'word/document.xml': document };
    const local = [], directory = [];
    let offset = 0;
    for (const [filename, text] of Object.entries(files)) {
        const name = Buffer.from(filename), plain = Buffer.from(text);
        const compressed = deflateRawSync(plain);
        const entry = Buffer.alloc(30), index = Buffer.alloc(46);
        entry.writeUInt32LE(0x04034b50, 0);
        entry.writeUInt16LE(20, 4);
        entry.writeUInt16LE(8, 8);
        entry.writeUInt32LE(crc32(plain), 14);
        entry.writeUInt32LE(compressed.length, 18);
        entry.writeUInt32LE(plain.length, 22);
        entry.writeUInt16LE(name.length, 26);
        index.writeUInt32LE(0x02014b50, 0);
        index.writeUInt16LE(20, 4);
        entry.copy(index, 6, 4, 30);
        index.writeUInt32LE(offset, 42);
        local.push(entry, name, compressed);
        directory.push(index, name);
        offset += entry.length + name.length + compressed.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(files).length, 8);
    end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(directory.reduce((sum, item) => sum + item.length, 0), 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, ...directory, end]);
}

function pdfBytes(text) {
    const stream = text ? 'BT /F1 12 Tf 50 700 Td (' + text + ') Tj ET' : '';
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'
    ];
    let file = '%PDF-1.4\n';
    const offsets = ['0000000000 65535 f \n'];
    for (const [index, object] of objects.entries()) {
        offsets.push(String(Buffer.byteLength(file)).padStart(10, '0') + ' 00000 n \n');
        file += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
    }
    const start = Buffer.byteLength(file);
    return Buffer.from(file + 'xref\n0 6\n' + offsets.join('') + 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n');
}

test('TXT import supports UTF-8, UTF-16 with BOM and explicit Windows-1251', async () => {
    const plain = await previewKnowledgeFile({ originalname: 'file.txt', buffer: Buffer.from('Услуги\r\nКонтакты') }, 'utf-8', 'Компания.txt');
    assert.deepEqual(plain, { title: 'Компания', body: 'Услуги\nКонтакты', truncated: false });
    const utf16 = Buffer.from('\uFEFFПривет', 'utf16le');
    assert.equal((await previewKnowledgeFile({ originalname: 'utf16.txt', buffer: utf16 })).body, 'Привет');
    const cp1251 = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
    assert.equal((await previewKnowledgeFile({ originalname: 'legacy.txt', buffer: cp1251 }, 'windows-1251')).body, 'Привет');
});

test('DOCX import reads text runs, paragraphs and line breaks', async () => {
    const result = await previewKnowledgeFile({ originalname: 'services.docx', buffer: docxBytes() });
    assert.deepEqual(result, { title: 'services', body: 'Услуги & проекты\nУсловия\nОплата', truncated: false });
});

test('PDF import reads selectable text and reports when no text can be extracted', async () => {
    const preview = await previewKnowledgeFile({ originalname: 'services.pdf', buffer: pdfBytes('Price list') });
    assert.deepEqual(preview, { title: 'services', body: 'Price list', truncated: false });
    await assert.rejects(previewKnowledgeFile({ originalname: 'empty.pdf', buffer: pdfBytes('') }), /текстового слоя/);
});

test('import enforces size and extension limits and signals preview truncation', async () => {
    await assert.rejects(previewKnowledgeFile({ originalname: 'large.txt', buffer: Buffer.alloc(MAX_FILE_BYTES + 1) }), { status: 413 });
    await assert.rejects(previewKnowledgeFile({ originalname: 'other.exe', buffer: Buffer.from('Text') }), { status: 415 });
    await assert.rejects(previewKnowledgeFile({ originalname: 'not-a-pdf.pdf', buffer: Buffer.from('Text') }), { status: 422 });
    await assert.rejects(previewKnowledgeFile({ originalname: 'not-a-docx.docx', buffer: Buffer.from('Text') }), { status: 422 });
    const result = await previewKnowledgeFile({ originalname: 'long.txt', buffer: Buffer.from('А'.repeat(50001)) });
    assert.equal(result.truncated, true);
    assert.equal(result.body.length, 50000);
});
