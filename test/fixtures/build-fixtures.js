'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const outDir = path.join(__dirname, 'harborlight-files');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

function write(name, content) {
  fs.writeFileSync(path.join(outDir, name), content);
}

function escapePdf(text) {
  return String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function makePdf(pages) {
  const objects = [];
  const add = (body) => { objects.push(body); return objects.length; };
  const catalogId = add('');
  const pagesId = add('');
  const fontId = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageIds = [];
  for (const lines of pages) {
    const content = lines.length
      ? 'BT /F1 11 Tf 50 760 Td 14 TL\n' + lines.map((line) => `(${escapePdf(line)}) Tj T*`).join('\n') + '\nET'
      : '';
    const stream = `<< /Length ${Buffer.byteLength(content, 'utf8')} >>\nstream\n${content}\nendstream`;
    const contentId = add(stream);
    const pageId = add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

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

function xmlEscape(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c ^= buffer[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function zipStore(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const data = Buffer.from(file.data, 'utf8');
    const compressed = zlib.deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, compressed);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compressed.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += local.length + name.length + compressed.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, eocd]);
}

function makeDocx(paragraphs) {
  const body = paragraphs.map((p) => {
    const style = p.heading ? '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>' : '';
    return `<w:p>${style}<w:r><w:t xml:space="preserve">${xmlEscape(p.text)}</w:t></w:r></w:p>`;
  }).join('');
  const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    body + '<w:sectPr/></w:body></w:document>';
  const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/></w:style>' +
    '</w:styles>';
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';
  const docRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';
  return zipStore([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/_rels/document.xml.rels', data: docRels }
  ]);
}

write('warranty-policy.txt',
  'Harborlight Kite Works Limited Warranty Policy\n\n' +
  'Every new kite includes a warranty policy covering manufacturing defects for thirty (30) days from delivery. ' +
  'Keep the original receipt and the serial card. Damage from crashes, salt water, or modifying the bridle is not covered. ' +
  'Send the defective part to the warranty desk with a short description of the problem.\n\n' +
  'Warranty service is available only to the original buyer. A replacement part carries the remaining days of the original policy.');

write('returns.md',
  '# Returns and Refunds\n\n' +
  'Unused kites in their original packaging may be returned within thirty days of delivery. Include the order number and a note saying whether you want a replacement or a refund. ' +
  'Open kites can be returned only when they have a manufacturing defect.\n\n' +
  '## Refund timing\n\n' +
  'Approved refunds are paid to the original payment method within ten business days after approval. ' +
  'Return shipping is free when the kite arrived damaged; otherwise the buyer pays return shipping.');

write('shipping-and-delivery.txt',
  'Shipping and Delivery\n\n' +
  'Orders over seventy-five dollars ship free within the continental United States. Orders below that amount are charged a flat shipping fee of nine dollars. ' +
  'Standard delivery takes three to five business days after the order leaves the warehouse.\n\n' +
  'Shipments to Alaska and Hawaii take seven to ten business days and do not qualify for free shipping. ' +
  'Warehouse orders placed before 1:00 p.m. Central usually leave the same day.');

write('support-hours.md',
  '# Customer Support Hours\n\n' +
  'The Harborlight customer support desk is open from 8:00 a.m. to 6:00 p.m. Central, Monday through Friday. ' +
  'Call 555-0142 or email the help desk for order questions, missing parts, and warranty claims.\n\n' +
  'After hours, callers reach a recorded message with the storm damage hotline number. ' +
  'The support desk is closed on weekends and on New Year\'s Day.');

write('warranty-addendum.docx', makeDocx([
  { heading: true, text: 'Extended Warranty Addendum' },
  { text: 'Registered kite owners receive an extended warranty period of sixty (60) days from delivery. Registration must be completed within fourteen days of purchase.' },
  { text: 'The extended warranty covers the sail, spar, and line set, but not damage caused by misuse or unauthorised repairs.' }
]));

write('dealer-terms.docx', makeDocx([
  { heading: true, text: 'Dealer Wholesale Terms' },
  { text: 'Authorised dealers receive a wholesale discount of thirty-five percent off the listed retail price. The minimum order for dealers is twelve units.' },
  { text: 'Dealer invoices are payable in thirty days. Demo kites are billed at half of the wholesale price and may not be resold as new.' }
]));

write('repair-guide.pdf', makePdf([
  [
    'Repair Guide - Sail and Spar',
    'How to repair a torn sail:',
    'Clean the tear with fresh water and let the fabric dry completely.',
    'Apply a patch of ripstop tape to both sides and press for one minute.',
    'Let the patch cure for two hours before flying again.'
  ],
  [
    'Replacing a spar',
    'Lay the kite flat and slide the broken spar out of the sleeve.',
    'Insert the replacement spar and check that the end cap is tight.',
    'Test the kite in light wind before returning to normal use.'
  ]
]));

write('price-list.pdf', makePdf([
  [
    'Harborlight Kite Works 2026 Price List',
    'Standard kite: 120 dollars',
    'Pro kite, our largest and most advanced model: 240 dollars',
    'Replacement line set: 18 dollars',
    'Travel bag: 35 dollars'
  ]
]));

write('scanned-invoice.pdf', makePdf([
  []
]));

write('damaged.docx', Buffer.from('This is not a valid DOCX archive.\nPK\u0003\u0004 truncated', 'utf8'));

write('website-snippet.txt',
  '<html><body>\n' +
  '<h1>Harborlight contact form</h1>\n' +
  '<form action="/contact" method="post"><input name="email"><button>Send</button></form>\n' +
  '<script>alert("demo script should never run"); document.body.innerHTML = "owned";</script>\n' +
  '<img src="x" onerror="alert(1)">\n' +
  'The website contact form uses a simple POST to the /contact page and stores no payment details.\n' +
  '</body></html>');

const longSafety = [
  '# Safety Checklist',
  '',
  'Before flying, inspect the lines for cuts and knots, check the bridle attachment points, and confirm that the wind is steady. ' +
  'The safe wind range for the standard kite is 8 to 25 miles per hour. Do not fly near power lines, roads, airports, or crowded beaches. ' +
  'A helmet and gloves are recommended for high-wind sessions and for anyone learning to launch the Pro kite. Keep children and pets behind the launch area.',
  '',
  'Store the kite dry and loosely rolled so the sail does not crease. Rinse sand and salt from the lines with fresh water after every beach session. ' +
  'Replace a line immediately if it shows fraying or a knot that cannot be removed. Check the spar caps each season for cracks and replace worn parts before they fail in flight.'
].join('\n');
write('safety-checklist.md', longSafety);

function wRun(text) {
  return `<w:r><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
}

function wParagraph(text, options = {}) {
  let pPr = '';
  if (options.style) pPr = `<w:pStyle w:val="${options.style}"/>`;
  if (options.ilvl !== undefined) {
    pPr += `<w:numPr><w:ilvl w:val="${options.ilvl}"/><w:numId w:val="1"/></w:numPr>`;
  }
  const pPrXml = pPr ? `<w:pPr>${pPr}</w:pPr>` : '';
  const footnote = options.footnoteId
    ? `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${options.footnoteId}"/></w:r>`
    : '';
  return `<w:p>${pPrXml}${wRun(text)}${footnote}</w:p>`;
}

function wCell(text) {
  return `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/></w:tcPr>${wParagraph(text)}</w:tc>`;
}

function wRow(cells) {
  return `<w:tr>${cells.map(wCell).join('')}</w:tr>`;
}

function makeHandbookDocx() {
  const body = [
    wParagraph('Harborlight Dealer Handbook', { style: 'Heading1' }),
    wParagraph('This handbook covers ordering, delivery charges, and wholesale stock returns for authorised shops. It replaces the short dealer card and applies to every account opened in 2027.'),
    wParagraph('Dealer terms', { ilvl: 0 }),
    wParagraph('Pay in 30 days', { ilvl: 1 }),
    wParagraph('Minimum order 12 units', { ilvl: 1 }),
    wParagraph('Wholesale returns', { ilvl: 0 }),
    wParagraph('Send the RMA form', { ilvl: 1 }),
    wParagraph('Photograph the serial plate', { ilvl: 1 }),
    wParagraph('Delivery charge table', { style: 'Heading2' }),
    '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid>' +
      wRow(['Region', 'Delivery charge']) +
      wRow(['Highland', '65 dollars']) +
      wRow(['Lowland', '35 dollars']) +
      '</w:tbl>',
    wParagraph('The table charge is added once per order, not per kite.', { footnoteId: '1' }),
    wParagraph('Highland orders ship on Tuesdays.', {}),
    wParagraph('Dealer support is available from eight until five on weekdays. Send purchase orders to the wholesale desk and keep the confirmation email with the invoice number.')
  ].join('');

  const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>' +
    body + '<w:sectPr/></w:body></w:document>';
  const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/></w:style>' +
    '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/></w:style>' +
    '</w:styles>';
  const numberingXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:abstractNum w:abstractNumId="0">' +
    '<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/></w:lvl>' +
    '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/></w:lvl>' +
    '</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
  const footnotesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>' +
    '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>' +
    '<w:footnote w:id="1"><w:p><w:r><w:t>Remote areas may take an extra day.</w:t></w:r></w:p></w:footnote>' +
    '</w:footnotes>';
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
    '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>' +
    '</Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';
  const docRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>' +
    '</Relationships>';
  return zipStore([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/numbering.xml', data: numberingXml },
    { name: 'word/footnotes.xml', data: footnotesXml },
    { name: 'word/_rels/document.xml.rels', data: docRels }
  ]);
}

// 1. Three-page PDF with wrapped paragraph lines that have no end punctuation.
const guidePages = [
  [
    'Harborlight Launch Site Field Guide',
    'Choose a launch area with at least two hundred feet',
    'of open space in every direction',
    'Keep the kite away from power lines roads',
    'airports and crowded public beaches',
    'The crew should check the wind meter',
    'inspect every line for cuts and knots',
    'confirm that the bridle clips are closed',
    'and make sure the launch zone is marked',
    'with cones before any kite is unfolded',
    'Walk the field once to remove rocks',
    'bottles and other loose objects that could',
    'tangle the lines during a launch',
    'Keep spectators behind the marked boundary',
    'and ask them to hold dogs on a short leash',
    'Check that the anchor stake is driven',
    'deep enough to hold the expected load',
    'Test the release mechanism before the first',
    'flight and again after any hard landing',
    'Record the wind speed and direction',
    'in the crew log at the start of each session',
    'Stop flying if lightning is within ten miles',
    'or if the wind becomes gusty and unstable',
    'Pack the lines neatly at the end of the day',
    'and report any damaged part to the lead'
  ],
  [
    'Second page of the launch site field guide',
    'Crews should arrive thirty minutes before the first flight',
    'to set up signs and check the ground conditions',
    'Place a ready kite downwind of the launch line',
    'and keep the lines clear of every walking path',
    'Assign one person to watch the wind meter',
    'while another person holds the anchor stake',
    'Use a glove when handling the line reel',
    'and never wrap a line around an arm or wrist',
    'When the wind drops below four miles per hour',
    'wait for a steady breeze before launching',
    'If the kite drifts toward a road or building',
    'release the line and let the kite fall safely',
    'Do not chase a kite into traffic',
    'Record any near miss in the crew log',
    'and review the report before the next session',
    'At the end of each flight check the bridle',
    'and look for tears along the leading edge',
    'Wipe sand from the spars with a dry cloth',
    'Store the kite in its bag away from sharp tools',
    'Close the field gate when the crew leaves',
    'and leave the launch area cleaner than you found it'
  ],
  [
    'Third page of the launch site field guide',
    'Train every new crew member on these rules',
    'before they handle a kite on the field',
    'Practice a release drill in light wind',
    'and repeat the drill at the start of each season',
    'Keep a first aid kit beside the crew table',
    'and post the emergency number on the lid',
    'Carry water and sun protection on hot days',
    'because the field has no shade after noon',
    'Do not fly during a thunderstorm or dust storm',
    'and leave the field if visibility falls quickly',
    'Report damaged lines and spars to the lead',
    'so the parts can be replaced before the next launch',
    'Mark each kite with the crew initials and date',
    'and keep a spare anchor stake in the truck',
    'Review the weather forecast one hour before launch',
    'and check it again after lunch',
    'Keep the field radio on the shared channel',
    'and answer calls from the safety lead promptly',
    'Sign the daily safety sheet after the final flight',
    'and file it with the crew log'
  ]
];
write('3-page-wrapped-guide.pdf', makePdf(guidePages));

// 2. PDF price list with exactly 60 lines and no punctuation at all.
const priceLines = ['Harborlight 2027 trade price list'];
for (let i = 1; i <= 59; i++) {
  let price = 100 + i * 5;
  if (i === 7) price = 275;
  if (i === 45) price = 450;
  priceLines.push(`Kite model K${i} costs ${price} dollars each`);
}
write('price-list-60-lines.pdf', makePdf([priceLines.slice(0, 30), priceLines.slice(30)]));

// 3. Long DOCX with nested lists, a table, and a footnote reference.
write('dealer-handbook.docx', makeHandbookDocx());

// 4. Long Markdown with many headings.
const longManual = [
  '# Harborlight Field Manual',
  '',
  '## Battery storage',
  'Remove the battery pack before folding the kite and store it in the dry case. Keep the pack between five and thirty degrees Celsius and away from metal tools. Charge the pack to about sixty percent before long storage. Inspect the contacts for corrosion at the start of every season.',
  '',
  '## Charging',
  'Use only the supplied charger and connect it to a grounded outlet. A full charge takes about three hours. Unplug the charger when the indicator turns green. Do not charge a swollen pack or a pack that feels unusually hot.',
  '',
  '## Support hours',
  'Monday to Friday, nine to five.',
  '',
  '## Escalation number',
  'Dial extension 640 from any site phone.',
  '',
  '## Launch check',
  'Inspect the bridle, lines, and spars before each flight. Confirm that the release clip closes with a clear click. Keep the launch area free of spectators and loose objects. Record the wind speed in the field log before the kite leaves the ground.',
  '',
  '## Transport',
  'Carry the kite in its padded bag and keep the spars in the side pocket. Do not strap the bag to a roof rack without a waterproof cover. Remove sand from the zipper before closing the bag.',
  '',
  '## Cleaning',
  'Rinse the sail with fresh water and a soft cloth. Never use a pressure washer on the fabric. Let the kite dry completely before folding it. Wipe the spars with a dry cloth and check the end caps for cracks.',
  '',
  '## Repairs',
  'Apply ripstop tape to small tears on both sides of the sail. Replace a bent spar instead of trying to straighten it. Send major sail damage to the repair desk with a note describing the flight conditions.',
  '',
  '## Inspection',
  'Check every line for cuts and knots before each session. Look for fraying near the bridle loops and replace worn lines early. Test the release mechanism twice before the first launch of the day.',
  '',
  '## Weather limits',
  'Fly only when the wind is steady and below the limit printed on the kite. Stop at once if lightning is visible or thunder is heard. Avoid flying in rain, fog, or blowing dust.',
  '',
  '## Storage',
  'Store the kite dry and loosely rolled in a cool room. Keep it away from sharp tools, solvents, and direct sunlight. Hang the bag from a dry hook so air can move around the fabric.',
  '',
  '## Field log',
  'Write the date, wind speed, crew names, and any damage in the field log after every session. Report recurring faults to the lead so the parts can be replaced before the next launch.'
].join('\n');
write('long-field-manual.md', longManual);

function cp1252Encode(text) {
  const extra = {
    0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
    0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C, 0x017D: 0x8E, 0x2018: 0x91,
    0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98,
    0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B, 0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F
  };
  const out = [];
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code <= 0x7F || (code >= 0xA0 && code <= 0xFF)) out.push(code);
    else if (Object.prototype.hasOwnProperty.call(extra, code)) out.push(extra[code]);
    else throw new Error('Unmappable Windows-1252 character: ' + code);
  }
  return Buffer.from(out);
}

// 5. Windows-1252 text with accents, a pound sign, curly quotes, and an em dash.
const cp1252Text =
  'Harborlight Café Notes\n\n' +
  'The café fee is £50 per table booking. The “early bird” menu includes tea and scones. Please pay at the counter — we do not add a service charge.\n\n' +
  'Our patio opens at nine and closes at five. Guests may reserve a table for up to six people. The garden room is quiet in the morning and busy after lunch. Ask the host for the seasonal menu and the list of today’s soups.\n\n' +
  'The café is closed on public holidays. Private bookings include a pot of coffee, a plate of pastries, and a jug of water. Tell the team about allergies before the food is prepared. Card payments are welcome, and receipts are sent by email.';
write('windows1252-notes.txt', cp1252Encode(cp1252Text));

// 6. UTF-16LE text with a BOM.
const utf16Text =
  'Harborlight Winter Bulletin\n\n' +
  'The winter schedule begins on the first Monday of December. The workshop opens at 8:30 and closes at 4:00 on weekdays. Saturday classes run from ten until noon. The parts desk is closed on 25 December and 1 January.\n\n' +
  'Snow clearing starts before dawn when the forecast predicts ice. Use the south entrance while the north steps are frozen. Parking is free after 3:00 on Saturdays, but the main lot closes during the holiday parade.\n\n' +
  'The winter open house takes place on the second Saturday of January. Visitors can watch a kite repair demonstration, meet the workshop team, and sign up for spring classes. Bring warm clothing for the outdoor test field. Hot drinks are served in the lobby all afternoon.';
write('utf16-bulletin.txt', Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(utf16Text, 'utf16le')]));

console.log('fixture files:', fs.readdirSync(outDir).length);
