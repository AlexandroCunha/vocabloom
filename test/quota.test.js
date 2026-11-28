'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryBackend } = require('../lib/store');
const { createCustomer, keyFor, getRecord, saveRecord } = require('../lib/customers');
const { ConversionError } = require('../lib/claude');
const { reserveQuota } = require('../lib/quota');
const { createHandler } = require('../api/convert');

process.env.ACCESS_CODES = 'anna:anna-long-code';
process.env.ANTHROPIC_API_KEY = 'test-key';
delete process.env.MOCK;

const START = Date.UTC(2026, 10, 28, 12);
const DAY = 24 * 60 * 60 * 1000;

async function use(store, key, record, times, now) {
  let allowed = 0;
  for (let i = 0; i < times; i++) if ((await reserveQuota(store, key, record, now)).allowed) allowed += 1;
  return allowed;
}

test('each plan gives exactly the conversions it sells', async () => {
  const cases = [['teacher', null, 30], ['credits', 50, 50], ['credits-200', 200, 200], ['school', null, 1000]];
  for (const [plan, credits, limit] of cases) {
    assert.equal(await use(createMemoryBackend(() => START), 'k', { plan, credits }, limit + 5, START), limit, plan);
  }
});

test('a paid renewal starts a new period, a new calendar month alone does not', async () => {
  let time = START;
  const store = createMemoryBackend(() => time);
  const record = { plan: 'teacher', paidUntil: '2026-12-28' };
  assert.equal(await use(store, 'k', record, 31, time), 30);
  time += 10 * DAY;   // December, but still the period already paid for
  assert.equal(await use(store, 'k', record, 1, time), 0);
  assert.equal(await use(store, 'k', { ...record, paidUntil: '2027-01-28' }, 31, time), 30);
});

test('a student has one a day, and a refused one does not use up the month', async () => {
  const store = createMemoryBackend(() => START);
  const record = { plan: 'student', paidUntil: '2026-12-28' };
  assert.equal(await use(store, 'k', record, 5, START), 1);
  assert.equal((await store.peek('vb:quota:k:month:2026-12-28')).count, 1);
});

test('requests that arrive together cannot all use the last conversion', async () => {
  const store = createMemoryBackend(() => START);
  const results = await Promise.all(Array.from({ length: 5 }, () => reserveQuota(store, 'k', { plan: 'credits', credits: 1 }, START)));
  assert.ok(results.filter(result => result.allowed).length <= 1);
});

test('the conversion endpoint applies the quota, reads the live record and gives back failed work', async () => {
  const store = createMemoryBackend(() => START);
  const { code } = await createCustomer(store, { plan: 'credits', credits: 2, now: START });
  let failure = null;
  let paidCalls = 0;
  const handler = createHandler({
    store,
    now: () => START,
    convert: async () => {
      paidCalls += 1;
      if (failure) throw failure;
      return { title: 'T', sections: [] };
    }
  });
  let file = 0;
  const convert = async () => {
    const res = { statusCode: 200, setHeader() {}, end(text) { this.body = text; } };
    const pdf = Buffer.from('%PDF-1.4 ' + (file += 1)).toString('base64');
    await handler({ method: 'POST', headers: { 'x-access-code': code }, body: { pdf, fresh: true }, socket: { remoteAddress: '10.8.0.1' } }, res);
    return { status: res.statusCode, json: JSON.parse(res.body) };
  };

  failure = new ConversionError(503, 'busy');
  assert.equal((await convert()).status, 503);
  failure = null;
  assert.equal((await convert()).status, 200, 'the failed conversion was given back');
  assert.equal((await convert()).status, 200);
  const before = paidCalls;
  const refused = await convert();
  assert.equal(refused.status, 403);
  assert.match(refused.json.error, /this pack/);
  assert.equal(paidCalls, before, 'nothing was paid for');

  const record = await getRecord(store, keyFor(code));
  await saveRecord(store, keyFor(code), { ...record, credits: 3 }, START);
  assert.equal((await convert()).status, 200, 'the live record decides');
});
