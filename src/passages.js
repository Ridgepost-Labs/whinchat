'use strict';

const TARGET_MIN = 80;
const TARGET_MAX = 150;

function wordCount(text) {
  const t = String(text || '').trim();
  return t ? t.split(/\s+/).length : 0;
}

function cleanLines(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

// Cut directly from the original text by character position. A sentence ends only
// when . ! or ? is followed by whitespace or the end of the line, so prices,
// decimals, abbreviations and web addresses are never broken or rewritten.
function splitLongLine(line, maxWords = TARGET_MAX) {
  const text = String(line || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  const spans = [];
  const wordRe = /\S+/g;
  let match;
  while ((match = wordRe.exec(text)) !== null) {
    spans.push({ start: match.index, end: match.index + match[0].length });
  }
  if (spans.length <= maxWords) return [text];

  const sentenceEnds = new Set();
  for (let i = 0; i < spans.length; i++) {
    const word = text.slice(spans[i].start, spans[i].end);
    if (!/[.!?]["')\]]*$/.test(word)) continue;
    const after = spans[i].end;
    if (after >= text.length || /\s/.test(text[after])) sentenceEnds.add(i);
  }

  const pieces = [];
  let first = 0;
  while (first < spans.length) {
    let last = Math.min(spans.length - 1, first + maxWords - 1);
    if (last < spans.length - 1) {
      for (let i = last; i >= first; i--) {
        if (sentenceEnds.has(i)) { last = i; break; }
      }
    }
    const piece = text.slice(spans[first].start, spans[last].end).trim();
    if (piece) pieces.push(piece);
    first = last + 1;
  }
  return pieces;
}

function splitLongText(text, maxWords = TARGET_MAX) {
  const pieces = [];
  for (const line of cleanLines(text)) pieces.push(...splitLongLine(line, maxWords));
  return pieces;
}

function locatorFor(block) {
  if (block.page) return `Page ${block.page}`;
  if (block.heading) return block.heading;
  return 'Document';
}

function sameKey(a, b) {
  if (!a || !b) return false;
  return (a.page || null) === (b.page || null) && (a.heading || null) === (b.heading || null);
}

// Blocks are { text, heading, page }. Lines are kept whole whenever they fit;
// splitting happens between lines first. Only an individual line over 150 words
// is split internally. Words are never rewritten.
function buildPassages(blocks) {
  const passages = [];
  let acc = '';
  let accWords = 0;
  let accMeta = null;

  const flush = () => {
    const text = acc.trim();
    if (text && accMeta) {
      passages.push({
        text,
        page: accMeta.page || null,
        heading: accMeta.heading || null,
        locator: locatorFor(accMeta),
        wordCount: wordCount(text)
      });
    }
    acc = '';
    accWords = 0;
    accMeta = null;
  };

  const add = (text, separator, meta) => {
    if (!text) return;
    if (!acc) {
      acc = text;
      accMeta = meta;
    } else {
      acc += separator + text;
    }
    accWords += wordCount(text);
  };

  for (const rawBlock of blocks) {
    const text = String(rawBlock.text || '').replace(/\r\n?/g, '\n').trim();
    if (!text) continue;
    const block = { ...rawBlock, text };
    if (acc && !sameKey(accMeta, block)) flush();

    const blockWords = wordCount(text);
    if (blockWords <= TARGET_MAX) {
      if (acc && accWords + blockWords > TARGET_MAX) flush();
      add(text, acc ? '\n\n' : '', block);
      if (accWords >= TARGET_MIN) flush();
      continue;
    }

    // A long block is split between its source lines before anything is split inside a line.
    flush();
    const lines = cleanLines(text);
    for (const line of lines) {
      const lineWords = wordCount(line);
      if (lineWords > TARGET_MAX) {
        const pieces = splitLongLine(line);
        pieces.forEach((piece, index) => {
          const pieceWords = wordCount(piece);
          if (acc && accWords + pieceWords > TARGET_MAX) flush();
          const separator = !acc ? '' : (index === 0 ? '\n' : ' ');
          add(piece, separator, block);
          if (accWords >= TARGET_MAX) flush();
        });
        continue;
      }
      if (acc && accWords + lineWords > TARGET_MAX) flush();
      add(line, acc ? '\n' : '', block);
      if (accWords >= TARGET_MAX) flush();
    }
    flush();
  }
  flush();
  return passages;
}

function parseTextBlocks(text, markdown = false) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let heading = null;
  let paragraph = [];
  const flush = () => {
    const value = paragraph.join('\n').trim();
    if (value) blocks.push({ text: value, heading, page: null });
    paragraph = [];
  };
  for (const line of lines) {
    const match = markdown ? line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/) : null;
    if (match) {
      flush();
      heading = match[1].trim();
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}

module.exports = {
  TARGET_MIN,
  TARGET_MAX,
  wordCount,
  splitLongText,
  buildPassages,
  parseTextBlocks,
  locatorFor
};
