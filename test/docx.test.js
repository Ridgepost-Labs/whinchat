'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFolder } = require('../src/file-index');
const { FIXTURES, norm } = require('./support/helpers');

test('nested Word lists stay separate and footnote marks are not added to passage text', async () => {
  const data = await scanFolder(FIXTURES);
  const passages = data.passages.filter((p) => p.fileName === 'dealer-handbook.docx');
  assert.ok(passages.length >= 1);
  const all = passages.map((p) => p.text).join('\n\n');
  assert.equal(all.includes('Dealer termsPay in 30 days'), false);
  assert.match(all, /Dealer terms\n\nPay in 30 days/);
  assert.match(all, /Wholesale returns\n\nSend the RMA form/);
  assert.equal(all.includes('[1]'), false);
  assert.equal(all.includes('↑'), false);
  assert.ok(norm(all).includes('The table charge is added once per order, not per kite.'));
  assert.ok(norm(all).includes('Highland orders ship on Tuesdays.'));
  assert.ok(norm(all).includes('Highland 65 dollars'), 'table row should stay together as one line');
  assert.ok(norm(all).includes('Lowland 35 dollars'));
  assert.ok(passages.some((p) => p.locator === 'Delivery charge table'));
});
