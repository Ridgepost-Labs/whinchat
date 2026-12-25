'use strict';

const path = require('path');
const { performance } = require('perf_hooks');
const { scanFolder, SearchEngine } = require('../src/file-index');
const { SemanticIndex } = require('../src/semantic');
const questions = require('./benchmark-questions');

function cell(value) {
  return String(value == null ? '' : value).replace(/\|/g, '\\|');
}

(async () => {
  const fixtures = path.join(__dirname, 'fixtures', 'harborlight-files');
  const data = await scanFolder(fixtures);
  const engine = new SearchEngine();
  engine.setIndex(data);
  const semantic = new SemanticIndex(engine);
  engine.setSemantic(semantic);
  semantic.setIndexData(data);
  const ready = await semantic.ensureVectors(60000);
  if (!ready) throw new Error('Local Ollama embeddinggemma is not ready: ' + semantic.getStatus().detail);

  const rows = [];
  let right = 0;
  let maxSeconds = 0;
  for (let i = 0; i < questions.length; i++) {
    const item = questions[i];
    const t0 = performance.now();
    const result = await engine.search(item.question, 3);
    const seconds = (performance.now() - t0) / 1000;
    maxSeconds = Math.max(maxSeconds, seconds);
    let shown = 'Nothing found in your files.';
    let level = 'nothing';
    if (result.found && result.results.length) {
      shown = result.results[0].fileName;
      level = result.results[0].possible ? 'possible' : 'good';
    }
    let okay;
    if (item.type === 'none') {
      okay = level !== 'good';
    } else {
      okay = level !== 'nothing' && shown === item.expected;
    }
    if (okay) right++;
    rows.push({ i: i + 1, type: item.type, question: item.question, expected: item.expected || '(nothing)', shown, level, okay, seconds });
  }

  const good = rows.filter((r) => r.level === 'good').length;
  const possible = rows.filter((r) => r.level === 'possible').length;
  const nothing = rows.filter((r) => r.level === 'nothing').length;
  console.log('| # | Type | Question | Expected file | File shown first | Match | Right? | Seconds |');
  console.log('|---:|---|---|---|---|---|---:|---:|');
  for (const row of rows) {
    console.log(`| ${row.i} | ${row.type} | ${cell(row.question)} | ${cell(row.expected)} | ${cell(row.shown)} | ${row.level} | ${row.okay ? 'Yes' : 'No'} | ${row.seconds.toFixed(3)} |`);
  }
  console.log(`\nCorrect: ${right}/${rows.length}. Levels: good ${good}, possible ${possible}, nothing ${nothing}. Slowest search: ${maxSeconds.toFixed(3)} s.`);
  if (right !== rows.length) process.exitCode = 1;
})().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
