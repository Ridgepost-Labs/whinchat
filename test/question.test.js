'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { QuestionTracker, isQuestion, extractQuestion } = require('../src/question-finder');

test('earlier complete speech does not make the next question miss', () => {
  let now = 1000;
  const tracker = new QuestionTracker(() => now);
  assert.equal(tracker.push('them', 'We shipped the order Tuesday.', { endedAt: now }), null);
  now += 1500;
  const heard = tracker.push('them', 'Tell me about the warranty.', { endedAt: now });
  assert.ok(heard);
  assert.equal(heard.question, 'Tell me about the warranty.');
  assert.equal(heard.pieceCount, 1);
  assert.equal(heard.joined, false);
});

test('short lead-ins are allowed on common question openings', () => {
  const cases = [
    ['So tell me about the warranty.', 'tell me about the warranty.'],
    ['And how long is the warranty', 'how long is the warranty'],
    ['Okay, can you walk me through pricing', 'can you walk me through pricing']
  ];
  for (const [input, expected] of cases) {
    let now = 1000;
    const tracker = new QuestionTracker(() => now);
    const heard = tracker.push('them', input, { endedAt: now });
    assert.ok(heard, input + ' should be detected');
    assert.equal(heard.question, expected);
    assert.equal(isQuestion(input), true);
  }
});

test('a multi-sentence utterance searches only the question sentence', () => {
  let now = 1000;
  const tracker = new QuestionTracker(() => now);
  const heard = tracker.push('them', 'We shipped the order Tuesday. Our team is in Dallas. What is the return window?', { endedAt: now });
  assert.ok(heard);
  assert.equal(heard.question, 'What is the return window?');
});

test('a genuinely cut-off sentence is still joined across a pause', () => {
  let now = 1000;
  const tracker = new QuestionTracker(() => now);
  assert.equal(tracker.push('them', 'What is the', { endedAt: now }), null);
  now = 1800;
  const heard = tracker.push('them', 'warranty period', { endedAt: now });
  assert.ok(heard);
  assert.equal(heard.question, 'What is the warranty period');
  assert.equal(heard.joined, true);
});

test('speech program tags are ignored and never replace the last thing heard', () => {
  let now = 1000;
  const tracker = new QuestionTracker(() => now);
  const first = tracker.push('them', 'What is the return window?', { endedAt: now });
  assert.ok(first);
  now += 1000;
  assert.equal(tracker.push('them', '[BLANK_AUDIO]', { endedAt: now }), null);
  now += 1000;
  assert.equal(tracker.push('them', '(music)', { endedAt: now }), null);
  now += 1000;
  assert.equal(tracker.push('them', '[BLANK_AUDIO] (music)', { endedAt: now }), null);
  assert.equal(tracker.getLastHeard(now).question, 'What is the return window?');
});

test('small talk with a lead-in is still ignored', () => {
  let now = 1000;
  const tracker = new QuestionTracker(() => now);
  assert.equal(tracker.push('them', 'Okay, how are you?', { endedAt: now }), null);
  assert.equal(tracker.getLastHeard(now), null);
});

test('sentences ending in three dots or an ellipsis are joined as cut off', () => {
  for (const [first, second, expected] of [
    ['What is the...', 'warranty period.', 'What is the warranty period.'],
    ['What is the…', 'warranty period', 'What is the warranty period']
  ]) {
    let now = 1000;
    const tracker = new QuestionTracker(() => now);
    assert.equal(tracker.push('them', first, { endedAt: now }), null, first + ' should wait for more speech');
    now += 1800;
    const heard = tracker.push('them', second, { endedAt: now });
    assert.ok(heard, first + ' + ' + second + ' should be detected');
    assert.equal(heard.question, expected);
    assert.equal(heard.joined, true);
  }
});

test('common indirect question openings are detected and stripped for search', () => {
  const cases = [
    ['I was wondering how long shipping takes.', 'how long shipping takes.'],
    ['I wanted to ask when support closes.', 'when support closes.'],
    ['Do you know if the store is open?', 'if the store is open?'],
    ['Any idea where the manual is?', 'where the manual is?']
  ];
  for (const [input, expected] of cases) {
    let now = 1000;
    const tracker = new QuestionTracker(() => now);
    const heard = tracker.push('them', input, { endedAt: now });
    assert.ok(heard, input + ' should be detected');
    assert.equal(heard.question, expected);
    assert.equal(isQuestion(input), true);
  }
});

test('full stops inside web addresses and numbers do not end a sentence', () => {
  assert.equal(extractQuestion('Is example.com your site?'), 'Is example.com your site?');
  assert.equal(extractQuestion('What changed in version 3.5?'), 'What changed in version 3.5?');
  assert.equal(extractQuestion('We shipped Tuesday. What is the return window?'), 'What is the return window?');
});
