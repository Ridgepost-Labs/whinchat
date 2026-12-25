'use strict';

const STOPWORDS = new Set((
  'a an the and or but if then than so of to in on at for from by with is are was were be been being am ' +
  'do does did done have has had having i you he she it we they me him her us them my your his its our their ' +
  'this that these those what which who whom whose when where why how can could should would will shall may ' +
  'might must about into over under again further once here there all any both each few more most other some ' +
  'such only own same too very just also as get got tell please'
).split(/\s+/));

function undouble(base) {
  if (base.length < 4) return base;
  const last = base[base.length - 1];
  const prev = base[base.length - 2];
  if (last !== prev) return base;
  if (!/[bcdfghjklmnpqrstvwxyz]/.test(last)) return base;
  if (last === 'l' || last === 's' || last === 'z') return base;
  return base.slice(0, -1);
}

function stem(term) {
  let value = term;
  if (value.length > 4 && value.endsWith('ies')) {
    value = value.slice(0, -3) + 'y';
  } else if (value.length > 4 && /(?:s|x|z|ch|sh)es$/.test(value)) {
    value = value.slice(0, -2);
  } else if (value.length > 3 && value.endsWith('s') && !value.endsWith('ss')) {
    value = value.slice(0, -1);
  }
  if (value.length > 4 && value.endsWith('ing')) {
    const base = value.slice(0, -3);
    if (base.length >= 3) value = undouble(base);
  } else if (value.length > 3 && value.endsWith('ed')) {
    let base = undouble(value.slice(0, -2));
    if (base.length === 2 && !/[aeiou]{2}/.test(base)) base += 'e';
    if (base.length >= 2) value = base;
  }
  if (value.length > 4 && value.endsWith('e')) value = value.slice(0, -1);
  return value;
}

function foldText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ø/g, 'o')
    .replace(/đ/g, 'd')
    .replace(/ł/g, 'l')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
}

function tokenize(text) {
  const raw = foldText(text).match(/[a-z0-9]+(?:['’][a-z]+)?/g) || [];
  const out = [];
  for (const word of raw) {
    if (word.length < 2 && !/^\d$/.test(word)) continue;
    const clean = word.replace(/['’]s$/, '');
    if (STOPWORDS.has(clean)) continue;
    const term = stem(clean);
    if (!term || STOPWORDS.has(term)) continue;
    out.push(term);
  }
  return out;
}

function queryTerms(query) {
  const all = tokenize(query);
  const unique = [];
  const seen = new Set();
  for (const t of all) {
    if (!seen.has(t)) { seen.add(t); unique.push(t); }
  }
  return unique;
}

class BM25Index {
  constructor(texts, { k1 = 1.5, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.docs = [];
    this.df = new Map();
    this.postings = new Map();
    for (let i = 0; i < texts.length; i++) {
      const terms = tokenize(texts[i]);
      const tf = new Map();
      for (const term of terms) tf.set(term, (tf.get(term) || 0) + 1);
      for (const [term, count] of tf) {
        if (!this.postings.has(term)) this.postings.set(term, []);
        this.postings.get(term).push({ doc: i, tf: count });
        this.df.set(term, (this.df.get(term) || 0) + 1);
      }
      this.docs.push({ length: Math.max(1, terms.length) });
    }
    this.avgLength = this.docs.length
      ? this.docs.reduce((sum, d) => sum + d.length, 0) / this.docs.length
      : 1;
  }

  idf(term) {
    const n = this.docs.length;
    const df = this.df.get(term) || 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  search(query, limit = 10) {
    const terms = queryTerms(query);
    if (!terms.length || !this.docs.length) return [];
    const scores = new Map();
    const matched = new Map();
    for (const term of terms) {
      const postings = this.postings.get(term);
      if (!postings) continue;
      const idf = this.idf(term);
      for (const { doc, tf } of postings) {
        const dl = this.docs[doc].length;
        const denom = tf + this.k1 * (1 - this.b + this.b * (dl / this.avgLength));
        const value = idf * (tf * (this.k1 + 1)) / Math.max(1e-9, denom);
        scores.set(doc, (scores.get(doc) || 0) + value);
        if (!matched.has(doc)) matched.set(doc, new Set());
        matched.get(doc).add(term);
      }
    }
    const results = [];
    for (const [doc, score] of scores) {
      const hit = matched.get(doc) || new Set();
      results.push({
        passageIndex: doc,
        score,
        normalized: score / (score + 2.5),
        coverage: hit.size / terms.length,
        matchedTerms: Array.from(hit)
      });
    }
    results.sort((a, b) => b.score - a.score || a.passageIndex - b.passageIndex);
    return results.slice(0, limit);
  }
}

// More than half the meaningful query terms must match for a combined-search
// candidate to be considered keyword evidence; without meaning, a good match
// needs every main query word.
function keywordStrongEnough(match) {
  if (!match || match.score <= 0) return false;
  return match.coverage >= 0.6;
}

function keywordAllWordsEnough(match) {
  if (!match || match.score <= 0) return false;
  return match.coverage >= 1;
}

function keywordPossibleEnough(match) {
  if (!match || match.score <= 0) return false;
  return match.coverage >= 0.5;
}

module.exports = {
  STOPWORDS,
  stem,
  tokenize,
  queryTerms,
  BM25Index,
  keywordStrongEnough,
  keywordAllWordsEnough,
  keywordPossibleEnough
};
