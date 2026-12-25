'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scanFolder } = require('../src/file-index');
const { zip } = require('./support/docx-build');
const { tempDir } = require('./support/helpers');

function norm(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function escapePdf(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function makePdf(lines) {
  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  const catalogId = add('');
  const pagesId = add('');
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const content = 'BT /F1 11 Tf 50 760 Td 14 TL\n' + lines.map((line) => `(${escapePdf(line)}) Tj T*`).join('\n') + '\nET';
  const stream = `<< /Length ${Buffer.byteLength(content, 'utf8')} >>\nstream\n${content}\nendstream`;
  const contentId = add(stream);
  const pageId = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>`;
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

function buildRichDocx(bodyXml) {
  const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    bodyXml + '<w:sectPr/></w:body></w:document>';
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';
  return zip([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml }
  ]);
}

test('every passage is an exact source substring for txt, md, docx and pdf', async () => {
  const root = tempDir('whinchat-exact-quotes-');
  try {
    const tricky = 'The price is $2.50 for version 3.5 at e.g. www.example.com and the warranty lasts thirty days.';
    const longParagraph = [];
    while (longParagraph.join(' ').split(/\s+/).filter(Boolean).length < 220) longParagraph.push(tricky);
    const longText = longParagraph.join(' ');
    const txt = `${longText}\n\nThe 30th copy uses ↑ and ↩ arrows.`;
    fs.writeFileSync(path.join(root, 'long.txt'), txt);

    const md = `# Warranty details\n\n${longText}\n\n## Arrows\n\nUse ↑ and ↩ carefully.`;
    fs.writeFileSync(path.join(root, 'long.md'), md);

    const body =
      '<w:p>' +
        '<w:r><w:rPr><w:b/></w:rPr><w:t>Price</w:t></w:r>' +
        '<w:r><w:t xml:space="preserve">: $50 and version 3.5 at e.g. www.example.com.</w:t></w:r>' +
      '</w:p>' +
      '<w:p>' +
        '<w:r><w:t>The war</w:t></w:r>' +
        '<w:r><w:rPr><w:i/></w:rPr><w:t>ranty</w:t></w:r>' +
        '<w:r><w:t xml:space="preserve"> covers the 30</w:t></w:r>' +
        '<w:r><w:rPr><w:b/></w:rPr><w:t>th</w:t></w:r>' +
        '<w:r><w:t xml:space="preserve"> copy. Use ↑ and ↩.</w:t></w:r>' +
      '</w:p>' +
      `<w:p><w:r><w:t>${longText.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</w:t></w:r></w:p>`;
    fs.writeFileSync(path.join(root, 'formatted.docx'), buildRichDocx(body));
    const docxSource = `Price: $50 and version 3.5 at e.g. www.example.com.\nThe warranty covers the 30th copy. Use ↑ and ↩.\n${longText}`;

    const pdfLines = [tricky, tricky, tricky, tricky, tricky, 'Price: $50 and version 3.5 at e.g. www.example.com.'];
    fs.writeFileSync(path.join(root, 'long.pdf'), makePdf(pdfLines));
    const pdfSource = pdfLines.join('\n');

    const data = await scanFolder(root);
    const sources = {
      'long.txt': txt,
      'long.md': md,
      'formatted.docx': docxSource,
      'long.pdf': pdfSource
    };
    for (const [name, source] of Object.entries(sources)) {
      const passages = data.passages.filter((p) => p.fileName === name);
      assert.ok(passages.length >= 1, name + ' should produce passages');
      for (const passage of passages) {
        assert.ok(passage.wordCount <= 150, name + ' passage exceeded 150 words');
        assert.ok(
          norm(source).includes(norm(passage.text)),
          `${name} passage is not an exact source substring: ${passage.text.slice(0, 100)}`
        );
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
