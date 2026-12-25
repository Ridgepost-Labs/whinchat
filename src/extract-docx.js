'use strict';

const mammoth = require('mammoth');
const { inspectZip } = require('./zip-guard');
const { buildPassages } = require('./passages');

function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
  return String(text || '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
      const lower = name.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(named, lower)) return named[lower];
      let code = null;
      if (lower.startsWith('#x')) code = parseInt(lower.slice(2), 16);
      else if (lower.startsWith('#')) code = parseInt(lower.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return whole;
      try { return String.fromCodePoint(code); } catch { return whole; }
    });
}

function cleanText(text) {
  return decodeEntities(text)
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function parseHtmlTree(html) {
  const root = { tag: '#root', children: [] };
  const stack = [root];
  const voidTags = new Set(['br', 'img', 'hr', 'meta', 'link']);
  const tokenRe = /<[^>]+>|[^<]+/g;
  let token;
  while ((token = tokenRe.exec(html)) !== null) {
    const raw = token[0];
    if (raw.startsWith('<!--')) continue;
    if (raw.startsWith('</')) {
      const name = raw.slice(2, -1).trim().toLowerCase().split(/\s+/)[0];
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    if (raw.startsWith('<')) {
      const inside = raw.slice(1, -1).trim();
      if (!inside || inside.startsWith('!') || inside.startsWith('?')) continue;
      const selfClosing = inside.endsWith('/');
      const firstSpace = inside.search(/\s/);
      const tag = (firstSpace < 0 ? inside : inside.slice(0, firstSpace)).replace(/\/$/, '').toLowerCase();
      if (!tag) continue;
      const node = { tag, children: [] };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing && !voidTags.has(tag)) stack.push(node);
      continue;
    }
    stack[stack.length - 1].children.push({ text: raw });
  }
  return root;
}

const BLOCK_TAGS = new Set(['p', 'div', 'li', 'ul', 'ol', 'table', 'tr', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote']);

function collectText(node, skipTag, isRoot = true) {
  if (node.text !== undefined) return node.text;
  if (!isRoot && skipTag && skipTag(node)) return '';
  if (node.tag === 'br') return '\n';
  const blockBoundary = !isRoot && node.tag && BLOCK_TAGS.has(node.tag);
  let out = '';
  for (const child of node.children || []) out += collectText(child, skipTag, false);
  return blockBoundary ? '\n' + out + '\n' : out;
}

function nodeText(node, skipTag) {
  return cleanText(collectText(node, skipTag, true));
}

function collectRows(node, rows) {
  for (const child of node.children || []) {
    if (!child.tag) continue;
    if (child.tag === 'tr') rows.push(child);
    else if (child.tag === 'thead' || child.tag === 'tbody' || child.tag === 'tfoot') collectRows(child, rows);
  }
}

function visit(node, state) {
  const tag = node.tag;
  if (!tag) return;
  if (/^h[1-6]$/.test(tag)) {
    const heading = nodeText(node);
    if (heading) state.heading = heading;
    return;
  }
  if (tag === 'table') {
    const rows = [];
    collectRows(node, rows);
    for (const row of rows) {
      const cells = [];
      for (const cell of row.children || []) {
        if (!cell.tag || (cell.tag !== 'td' && cell.tag !== 'th')) continue;
        const value = nodeText(cell);
        if (value) cells.push(value);
      }
      const line = cleanText(cells.join(' '));
      if (line) state.blocks.push({ text: line, heading: state.heading, page: null });
    }
    return;
  }
  if (tag === 'p') {
    const text = nodeText(node);
    if (text) state.blocks.push({ text, heading: state.heading, page: null });
    return;
  }
  if (tag === 'li') {
    // Only the list item's own inline text belongs to this line. Nested lists,
    // paragraphs, and tables are visited separately so words never run together.
    const inline = cleanText(collectText(node, (child) => BLOCK_TAGS.has(child.tag), true));
    if (inline) state.blocks.push({ text: inline, heading: state.heading, page: null });
    for (const child of node.children || []) {
      if (child.tag && BLOCK_TAGS.has(child.tag)) visit(child, state);
    }
    return;
  }
  if (tag === 'ul' || tag === 'ol' || tag === 'div' || tag === 'blockquote' || tag === '#root') {
    for (const child of node.children || []) {
      if (child.tag) visit(child, state);
      else if (child.text && cleanText(child.text)) {
        state.blocks.push({ text: cleanText(child.text), heading: state.heading, page: null });
      }
    }
    return;
  }
  // Inline containers at block level: keep their text as a paragraph.
  const text = nodeText(node);
  if (text) state.blocks.push({ text, heading: state.heading, page: null });
}

function blocksFromMammothHtml(html) {
  const cleaned = String(html || '')
    .replace(/<sup>\s*<a[^>]*href="#(?:footnote|endnote)-[^"]*"[^>]*>[\s\S]*?<\/a>\s*<\/sup>/gi, '')
    .replace(/<a[^>]*href="#(?:footnote|endnote)-ref-[^"]*"[^>]*>[\s\S]*?<\/a>/gi, '');
  const tree = parseHtmlTree(cleaned);
  const state = { heading: null, blocks: [] };
  visit(tree, state);
  if (!state.blocks.length) {
    const text = cleanText(collectText(tree));
    if (text) state.blocks.push({ text, heading: null, page: null });
  }
  return state.blocks;
}

async function extractDocx(buffer) {
  const zip = inspectZip(buffer);
  if (!zip.ok) {
    const error = new Error(zip.reason);
    error.code = zip.reason === 'zip_bomb' ? 'DOCX_ZIP_BOMB' : 'DOCX_DAMAGED';
    throw error;
  }
  const result = await mammoth.convertToHtml({ buffer });
  const blocks = blocksFromMammothHtml(result && result.value);
  return buildPassages(blocks);
}

module.exports = { extractDocx, blocksFromMammothHtml, decodeEntities };
