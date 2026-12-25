'use strict';

const { buildPassages } = require('./passages');

let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs');
  }
  return pdfjsPromise;
}

async function extractPdf(buffer) {
  const pdfjs = await loadPdfjs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0
  });
  let doc;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    if (err && (err.name === 'PasswordException' || err.code === 1 || err.code === 2)) {
      const locked = new Error('password protected');
      locked.code = 'PDF_PASSWORD';
      throw locked;
    }
    throw err;
  }
  const blocks = [];
  let nonSpace = 0;
  try {
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const content = await page.getTextContent({ includeMarkedContent: false });
      let text = '';
      for (const item of content.items) {
        if (!item || typeof item.str !== 'string') continue;
        text += item.str;
        if (item.hasEOL) text += '\n';
      }
      nonSpace += text.replace(/\s+/g, '').length;
      const paragraphs = text
        .replace(/\r\n?/g, '\n')
        .split(/\n\s*\n+/)
        .map((part) => part.trim())
        .filter(Boolean);
      for (const paragraph of paragraphs) {
        blocks.push({ text: paragraph, heading: null, page: pageNumber });
      }
    }
  } finally {
    try { await doc.destroy(); } catch { /* ignore */ }
  }
  if (nonSpace < 20) {
    const error = new Error('scanned');
    error.code = 'PDF_SCANNED';
    throw error;
  }
  return buildPassages(blocks);
}

module.exports = { extractPdf };
