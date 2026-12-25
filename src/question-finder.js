'use strict';

const MAX_PIECE_AGE_MS = 7000;
const MAX_PIECES = 3;
const WORDS_LIFETIME_MS = 2 * 60 * 1000;
const DEDUP_MS = 8000;

const LEAD_IN_RE = /^(?:(?:so|and|okay|ok|well|also|but|right|now|um+|uh+|er+|hmm+|alright|yeah|yes|sure)\b[\s,:-]*)+/i;
const OPENING_RE = /^(?:what|how|when|who|whom|whose|which|where|why|can you|could you|would you|will you|do you|does|did you|are you|is there|are there|have you|has|tell me about|explain|describe|please tell|i want to know|i'd like to know|do we|can we|should we|is it|was it|were there)\b/i;
const INDIRECT_OPEN_RE = /^(?:i was wondering|i am wondering|i'm wondering|i wanted to ask|i want to ask|i just wanted to ask|do you know|do you happen to know|any idea|have any idea|would you know|could you tell me|can you tell me|would you mind telling me)\b[\s,:-]*/i;
const INCOMPLETE_END_RE = /(?:^|\s)(?:the|a|an|is|are|was|were|of|for|to|about|my|our|your|their|this|that|these|those|and|or|do|does|did|can|could|would|will|should|you|we|they|i|it)\s*[?.!]*$/i;
const CUT_OFF_ENDINGS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'of', 'for', 'to', 'about', 'my', 'our', 'your',
  'their', 'this', 'that', 'these', 'those', 'and', 'or', 'do', 'does', 'did', 'can', 'could',
  'would', 'will', 'should', 'you', 'we', 'they', 'i', 'it', 'with', 'on', 'in', 'at', 'from', 'by'
]);
const SMALL_TALK_CORE = /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|thanks|thank you|okay|ok|great|sounds good|talk to you later|bye|goodbye|how are you(?: doing)?(?: today)?|how(?:'s| is) it going|can you hear me(?: now)?|can you hear us|can everyone hear me|can you guys hear me|are you there|is this on|testing(?: one two three)?|you there|hi there)(?:[\s,!.]*(?:how are you(?: doing)?(?: today)?|how(?:'s| is) it going|can you hear me(?: now)?|can you hear us|can everyone hear me|can you guys hear me|are you there|is this on|testing(?: one two three)?|you there))?[?.!]*$/i;

function stripSpeechTags(text) {
  return String(text || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\((?:music|applause|laughter|silence|inaudible|noise|blank audio|background noise)\)/gi, ' ');
}

function normalizeSpace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function stripShortLeadIns(text) {
  let value = normalizeSpace(text);
  for (let i = 0; i < 3; i++) {
    const next = value.replace(LEAD_IN_RE, '').trim();
    if (next === value) break;
    value = next;
  }
  return value;
}

function hasIndirectOpening(text) {
  return INDIRECT_OPEN_RE.test(stripShortLeadIns(text));
}

function stripLeadIns(text) {
  let value = normalizeSpace(text);
  for (let i = 0; i < 3; i++) {
    const before = value;
    value = value.replace(LEAD_IN_RE, '').trim();
    value = value.replace(INDIRECT_OPEN_RE, '').trim();
    if (value === before) break;
  }
  return value;
}

function isSmallTalk(text) {
  const value = stripLeadIns(stripSpeechTags(text));
  if (!value) return true;
  return SMALL_TALK_CORE.test(value);
}

function looksIncomplete(text) {
  const value = normalizeSpace(text);
  if (!value || /[?!.]$/.test(value)) return false;
  return INCOMPLETE_END_RE.test(value);
}

function splitSentences(text) {
  const value = normalizeSpace(text);
  if (!value) return [];
  const out = [];
  const endings = /[.!?]+(?=\s|$)/g;
  let start = 0;
  let match;
  while ((match = endings.exec(value)) !== null) {
    const end = match.index + match[0].length;
    const part = normalizeSpace(value.slice(start, end));
    if (part) out.push(part);
    start = end;
    endings.lastIndex = end;
  }
  if (start < value.length) {
    const tail = normalizeSpace(value.slice(start));
    if (tail) out.push(tail);
  }
  return out;
}

function isQuestionCore(cleanText, indirect = false) {
  const value = stripLeadIns(cleanText);
  if (!value || isSmallTalk(value)) return false;
  if (value.includes('?')) return true;
  if (!OPENING_RE.test(value) && !indirect) return false;
  if (looksIncomplete(value)) return false;
  return value.split(/\s+/).length >= 2;
}

// Returns only the question sentence(s), without lead-ins or unrelated statements.
function extractQuestion(text) {
  const cleaned = normalizeSpace(stripSpeechTags(text).replace(/\.{3,}|\u2026/g, ' '));
  if (!cleaned) return null;
  const questions = [];
  for (const segment of splitSentences(cleaned)) {
    const indirect = hasIndirectOpening(segment);
    const candidate = stripLeadIns(segment);
    if (isQuestionCore(candidate, indirect)) {
      if (!questions.includes(candidate)) questions.push(candidate);
    }
  }
  return questions.length ? questions.join(' ') : null;
}

function isQuestion(text) {
  return Boolean(extractQuestion(text));
}

function looksCutOff(text) {
  const value = normalizeSpace(stripSpeechTags(text));
  if (!value) return false;
  if (/(?:\.{3,}|\u2026)["')\]]*$/.test(value)) return true;
  if (/[.!?]["')\]]*$/.test(value)) return false;
  const words = value.split(/\s+/);
  const last = words[words.length - 1].toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '');
  return CUT_OFF_ENDINGS.has(last);
}

class QuestionTracker {
  constructor(nowFn = Date.now) {
    this.now = nowFn;
    this.pending = new Map();
    this.lastQuestion = null;
    this.lastQuestionAt = 0;
    this.lastQuestionKey = '';
    this.lastHeard = null;
    this.lastHeardAt = 0;
    this.lastHeardEndedAt = 0;
    this.lastHeardId = 0;
    this.lastQuestionId = 0;
    this.nextPieceId = 1;
  }

  push(channel, rawText, meta = {}) {
    // Speech program tags never become heard words and never replace the last thing heard.
    const text = normalizeSpace(stripSpeechTags(rawText));
    if (!text) return null;
    const now = this.now();
    const endedAt = Number.isFinite(Number(meta.endedAt)) ? Number(meta.endedAt) : now;

    const pieceId = this.nextPieceId++;
    const prior = (this.pending.get(channel) || [])
      .filter((p) => now - p.endedAt <= MAX_PIECE_AGE_MS && looksCutOff(p.text));
    prior.push({ id: pieceId, text, endedAt, heardAt: now });
    const capped = prior.slice(-MAX_PIECES);
    const candidate = normalizeSpace(capped.map((p) => p.text).join(' '));

    if (isSmallTalk(candidate)) {
      this.pending.set(channel, []);
      return null;
    }

    this.lastHeard = candidate;
    this.lastHeardAt = now;
    this.lastHeardEndedAt = endedAt;
    this.lastHeardId = pieceId;

    const question = extractQuestion(candidate);
    if (question) {
      this.pending.set(channel, []);
      const key = question.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
      if (key && key === this.lastQuestionKey && now - this.lastQuestionAt < DEDUP_MS) return null;
      this.lastQuestion = question;
      this.lastQuestionAt = now;
      this.lastQuestionKey = key;
      this.lastQuestionId = pieceId;
      return {
        channel,
        id: pieceId,
        question,
        endedAt,
        pieceCount: capped.length,
        joined: capped.length > 1
      };
    }

    this.pending.set(channel, looksCutOff(candidate) ? capped.slice(-MAX_PIECES) : []);
    this.prune(now);
    return null;
  }

  prune(now = this.now()) {
    for (const [channel, pieces] of this.pending.entries()) {
      const kept = pieces.filter((p) => now - p.endedAt <= MAX_PIECE_AGE_MS);
      if (kept.length) this.pending.set(channel, kept);
      else this.pending.delete(channel);
    }
    if (this.lastQuestion && now - this.lastQuestionAt > WORDS_LIFETIME_MS) {
      this.lastQuestion = null;
      this.lastQuestionAt = 0;
      this.lastQuestionKey = '';
      this.lastQuestionId = 0;
    }
    if (this.lastHeard && now - this.lastHeardAt > WORDS_LIFETIME_MS) {
      this.lastHeard = null;
      this.lastHeardAt = 0;
      this.lastHeardEndedAt = 0;
      this.lastHeardId = 0;
    }
  }

  getLastHeard(now = this.now()) {
    this.prune(now);
    if (!this.lastHeard) return null;
    if (now - this.lastHeardAt > WORDS_LIFETIME_MS) return null;
    return { id: this.lastHeardId, question: this.lastHeard, endedAt: this.lastHeardEndedAt || this.lastHeardAt };
  }

  getLastPiece() {
    if (!this.lastHeard) return null;
    return {
      id: this.lastHeardId,
      text: this.lastHeard,
      heardAt: this.lastHeardAt,
      endedAt: this.lastHeardEndedAt || this.lastHeardAt
    };
  }

  expirePiece(id) {
    let removed = false;
    for (const [channel, pieces] of this.pending.entries()) {
      const kept = pieces.filter((piece) => piece.id !== id);
      if (kept.length !== pieces.length) removed = true;
      if (kept.length) this.pending.set(channel, kept);
      else this.pending.delete(channel);
    }
    if (this.lastHeardId === id) {
      this.lastHeard = null;
      this.lastHeardAt = 0;
      this.lastHeardEndedAt = 0;
      this.lastHeardId = 0;
      removed = true;
    }
    if (this.lastQuestionId === id) {
      this.lastQuestion = null;
      this.lastQuestionAt = 0;
      this.lastQuestionKey = '';
      this.lastQuestionId = 0;
      removed = true;
    }
    return removed;
  }

  clear() {
    this.pending.clear();
    this.lastQuestion = null;
    this.lastQuestionAt = 0;
    this.lastQuestionKey = '';
    this.lastQuestionId = 0;
    this.lastHeard = null;
    this.lastHeardAt = 0;
    this.lastHeardEndedAt = 0;
    this.lastHeardId = 0;
  }
}

module.exports = {
  MAX_PIECE_AGE_MS,
  WORDS_LIFETIME_MS,
  normalizeSpace,
  stripSpeechTags,
  stripLeadIns,
  isSmallTalk,
  isQuestion,
  extractQuestion,
  QuestionTracker
};
