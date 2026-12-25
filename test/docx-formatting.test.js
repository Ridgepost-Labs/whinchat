'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { zip } = require('./support/docx-build');
const { extractDocx, blocksFromMammothHtml } = require('../src/extract-docx');

function buildDocx(bodyXml) {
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

test('inline Word formatting is joined without invented spaces and typed arrows survive', async () => {
  const body =
    '<w:p>' +
      '<w:r><w:rPr><w:b/></w:rPr><w:t>Price</w:t></w:r>' +
      '<w:r><w:t xml:space="preserve">: $50</w:t></w:r>' +
    '</w:p>' +
    '<w:p>' +
      '<w:r><w:t xml:space="preserve">The war</w:t></w:r>' +
      '<w:r><w:rPr><w:i/></w:rPr><w:t>ranty</w:t></w:r>' +
      '<w:r><w:t xml:space="preserve"> covers the product.</w:t></w:r>' +
    '</w:p>' +
    '<w:p>' +
      '<w:r><w:rPr><w:b/></w:rPr><w:t>30</w:t></w:r>' +
      '<w:r><w:t>th</w:t></w:r>' +
      '<w:r><w:t xml:space="preserve"> day and 2</w:t></w:r>' +
      '<w:r><w:rPr><w:i/></w:rPr><w:t>nd</w:t></w:r>' +
      '<w:r><w:t xml:space="preserve"> copy.</w:t></w:r>' +
    '</w:p>' +
    '<w:p><w:r><w:t xml:space="preserve">Use ↑ for increase and ↩ for return.</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>first line</w:t><w:br/><w:t>second line</w:t></w:r></w:p>';
  const passages = await extractDocx(buildDocx(body));
  const all = passages.map((p) => p.text).join('\n\n');
  assert.ok(all.includes('Price: $50'), all);
  assert.equal(all.includes('Price : $50'), false);
  assert.ok(all.includes('warranty covers the product.'), all);
  assert.equal(all.includes('war ranty'), false);
  assert.ok(all.includes('30th day and 2nd copy.'), all);
  assert.equal(all.includes('30 th'), false);
  assert.ok(all.includes('Use ↑ for increase and ↩ for return.'), all);
  assert.ok(all.includes('first line\nsecond line'), all);
});

test('only generated footnote and endnote links are stripped from Word HTML', () => {
  const blocks = blocksFromMammothHtml(
    '<p>Typed ↑ and ↩ stay. Fact' +
    '<a href="#footnote-ref-1"><sup>[1]</sup></a>' +
    '<a href="#endnote-ref-2"><sup>[2]</sup></a>' +
    '</p>'
  );
  assert.equal(blocks.length, 1);
  assert.ok(blocks[0].text.includes('Typed ↑ and ↩ stay. Fact'));
  assert.equal(blocks[0].text.includes('[1]'), false);
  assert.equal(blocks[0].text.includes('[2]'), false);
});
