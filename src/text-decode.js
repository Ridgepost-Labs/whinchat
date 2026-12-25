'use strict';

const CP1252_HIGH = {
  0x80: 0x20AC, 0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02C6, 0x89: 0x2030, 0x8A: 0x0160, 0x8B: 0x2039, 0x8C: 0x0152, 0x8E: 0x017D, 0x91: 0x2018,
  0x92: 0x2019, 0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02DC,
  0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A, 0x9C: 0x0153, 0x9E: 0x017E, 0x9F: 0x0178
};
const CP1252_UNDEFINED = new Set([0x81, 0x8D, 0x8F, 0x90, 0x9D]);

function fail(code) {
  const err = new Error(code);
  err.code = code;
  return err;
}

function strictDecode(encoding, bytes) {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw fail('UNKNOWN_ENCODING');
  }
}

function hasBadControl(text) {
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFD]/.test(text);
}

function decodeWindows1252(buffer) {
  const CHUNK = 16384;
  const parts = [];
  for (let start = 0; start < buffer.length; start += CHUNK) {
    const end = Math.min(buffer.length, start + CHUNK);
    const codes = new Uint16Array(end - start);
    for (let i = start; i < end; i++) {
      const byte = buffer[i];
      if (CP1252_UNDEFINED.has(byte)) throw fail('UNKNOWN_ENCODING');
      if (byte < 0x80) {
        if (byte !== 0x09 && byte !== 0x0A && byte !== 0x0D && byte < 0x20) throw fail('UNKNOWN_ENCODING');
        codes[i - start] = byte;
      } else if (byte >= 0xA0) {
        codes[i - start] = byte;
      } else {
        codes[i - start] = CP1252_HIGH[byte];
      }
    }
    parts.push(String.fromCharCode.apply(null, codes));
  }
  return parts.join('');
}

function guessUtf16(buffer) {
  if (buffer.length < 4 || buffer.length % 2 !== 0) return null;
  const sample = Math.min(buffer.length, 256);
  let evenZero = 0;
  let oddZero = 0;
  for (let i = 0; i < sample; i++) {
    if (buffer[i] === 0) (i % 2 === 0 ? evenZero++ : oddZero++);
  }
  if (oddZero > sample / 5 && evenZero < sample / 10) return 'utf-16le';
  if (evenZero > sample / 5 && oddZero < sample / 10) return 'utf-16be';
  return null;
}

function decodeUtf16Be(buffer) {
  if (buffer.length % 2 !== 0) throw fail('UNKNOWN_ENCODING');
  const swapped = Buffer.alloc(buffer.length);
  for (let i = 0; i < buffer.length; i += 2) {
    swapped[i] = buffer[i + 1];
    swapped[i + 1] = buffer[i];
  }
  return strictDecode('utf-16le', swapped);
}

// Returns { text, encoding }. Throws UNKNOWN_ENCODING when the bytes are not
// clearly UTF-8, BOM-marked/obvious UTF-16, or valid Windows-1252 text.
function decodeTextBuffer(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (!buffer.length) return { text: '', encoding: 'utf-8' };
  let text;
  let encoding;

  if (buffer.length >= 3 && buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
    text = strictDecode('utf-8', buffer.subarray(3));
    encoding = 'utf-8-bom';
  } else if (buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) {
    if ((buffer.length - 2) % 2 !== 0) throw fail('UNKNOWN_ENCODING');
    text = strictDecode('utf-16le', buffer.subarray(2));
    encoding = 'utf-16le';
  } else if (buffer.length >= 2 && buffer[0] === 0xFE && buffer[1] === 0xFF) {
    text = decodeUtf16Be(buffer.subarray(2));
    encoding = 'utf-16be';
  } else {
    const guessed = guessUtf16(buffer);
    if (guessed === 'utf-16le') {
      text = strictDecode('utf-16le', buffer);
      encoding = 'utf-16le';
    } else if (guessed === 'utf-16be') {
      text = decodeUtf16Be(buffer);
      encoding = 'utf-16be';
    } else if (buffer.includes(0)) {
      throw fail('UNKNOWN_ENCODING');
    } else {
      try {
        text = strictDecode('utf-8', buffer);
        encoding = 'utf-8';
      } catch {
        text = decodeWindows1252(buffer);
        encoding = 'windows-1252';
      }
    }
  }

  if (hasBadControl(text)) throw fail('UNKNOWN_ENCODING');
  return { text, encoding };
}

module.exports = { decodeTextBuffer, decodeWindows1252 };
