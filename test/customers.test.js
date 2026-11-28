'use strict';
/** The stored record: contracts, codes, locks and what is kept. The endpoints are tested in account.test.js. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryBackend, createRedisBackend } = require('../lib/store');
const { createFakeRedis } = require('../scripts/fake-redis');
const customers = require('../lib/customers');
const { PLANS, FEATURES, planOf } = require('../lib/plans');
const { withdrawalAcceptedUntil, irishDay, momentText } = require('../lib/dates');
const { readConfig } = require('../lib/config');
const { parseCustomerArgs } = require('../scripts/create-customer');

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 10, 2, 9);

function setup() {
  const state = { time: START };
  return { state, store: createMemoryBackend(() => state.time), create: (store, options) => customers.createCustomer(store, { now: state.time, ...options }) };
}

test('the plans say who may buy them, and names from a request cannot reach inherited properties', () => {
  assert.deepEqual(Object.keys(PLANS).sort(), ['academy', 'credits', 'credits-200', 'school', 'school-plus', 'student', 'teacher']);
  ['constructor', '__proto__', 'toString', 5, null, undefined].forEach(name => assert.equal(planOf(name), null));
  Object.values(PLANS).forEach(plan => plan.features.forEach(name => assert.ok(FEATURES[name], name)));
  assert.deepEqual(PLANS.teacher.trial, { days: 7, pages: 10 });
  assert.equal(PLANS.student.buyer, 'school-or-guardian', 'a minor never buys alone');
  assert.equal(PLANS.student.needsStudentMode, true);
  assert.deepEqual(PLANS.student.features, [], 'students cannot share');
  assert.deepEqual([PLANS.school.teachers, PLANS['school-plus'].teachers], [15, 40]);
});

test('a new customer gets a random code, and only a hash of it is stored', async () => {
  const fake = createFakeRedis();
  const port = await fake.start();
  try {
    const redis = createRedisBackend({ url: 'http://127.0.0.1:' + port, token: 'test-token' });
    const first = await customers.createCustomer(redis, { plan: 'school', features: ['custom-qr'], validUntil: '2999-12-31' });
    const second = await customers.createCustomer(redis, { plan: 'school' });
    assert.match(first.code, /^[A-Za-z0-9_-]{32}$/);
    assert.notEqual(first.code, second.code);
    assert.equal((await customers.resolveCode(redis, first.code)).role, 'owner');
    const stored = JSON.stringify([...fake.data.entries()]);
    assert.ok(!stored.includes(first.code) && !stored.includes(second.code));
    assert.ok([...fake.data.values()].every(entry => entry.expiresAt !== null), 'every key expires');
  } finally {
    await fake.stop();
  }
});

test('a wrong, empty or expired code opens nothing', async () => {
  const { state, store, create } = setup();
  const { code } = await create(store, { plan: 'school', validUntil: '2027-01-10' });
  assert.ok(await customers.resolveCode(store, code, state.time));
  assert.equal(await customers.resolveCode(store, code + 'x', state.time), null);
  assert.equal(await customers.resolveCode(store, '', state.time), null);
  assert.equal(await customers.resolveCodeKey(store, 'vb:session:abc', state.time), null, 'only customer keys are looked up');
  state.time += 75 * DAY;
  assert.equal(await customers.resolveCode(store, code, state.time), null);
});

test('plans, features, credits and dates are checked before anything is stored', async () => {
  const { store, create } = setup();
  await assert.rejects(() => create(store, { plan: 'gold' }), /plan/);
  await assert.rejects(() => create(store, { plan: 'school', features: ['free-everything'] }), /feature/);
  await assert.rejects(() => create(store, { plan: 'credits', credits: -1 }), /credits/);
  await assert.rejects(() => create(store, { plan: 'school', validUntil: '2020-01-01' }), /validUntil/);
  await assert.rejects(() => create(store, { plan: 'school', validUntil: 'next year' }), /validUntil/);
  assert.deepEqual(await store.entries(''), []);
});

/* ---------- item 1: two changes at the same moment ---------- */

test('changes that happen at the same time are all kept, and a withdrawal is never undone', async () => {
  const { state, store, create } = setup();
  const { key, code, customer } = await create(store, { plan: 'teacher' });
  const { id } = customer.contracts[0];
  await Promise.all([
    customers.cancelContract(store, key, id, state.time).catch(error => assert.equal(error.code, 'ended')),
    customers.withdrawFromContract(store, key, id, state.time),
    ...Array.from({ length: 8 }, (item, i) => customers.updateCustomer(store, key, state.time, found => {
      found.features.push('feature-' + i);
      return found;
    }))
  ]);
  const after = await customers.getCustomer(store, key);
  assert.equal(after.features.length, 8, 'no change was lost');
  assert.equal(after.contracts[0].endReason, 'withdrawn');
  assert.equal(await customers.resolveCode(store, code, state.time), null);
  assert.equal((await store.peek('vb:lock:' + key)).count, 0, 'the lock is free again');
});

test('a lock that was left behind expires by itself, and an error frees it at once', async () => {
  const { state, store, create } = setup();
  const { key } = await create(store, { plan: 'teacher' });
  await assert.rejects(() => customers.updateCustomer(store, key, state.time, () => { throw new Error('bug'); }), /bug/);
  await store.hit('vb:lock:' + key, 30);
  const blocked = customers.updateCustomer(store, key, state.time, found => found);
  state.time += 31 * 1000;
  assert.ok(await blocked);
});

/* ---------- item 2: the withdrawal period ---------- */

test('a withdrawal is never refused too early, on any day, at any hour, over weekends and holidays', async () => {
  for (let day = 1; day <= 366; day += 1) {
    const bought = Date.UTC(2026, 0, day, 9);
    const lastLegalMoment = Date.UTC(2026, 0, day + 14, 23, 59, 59);
    assert.ok(Date.parse(withdrawalAcceptedUntil(new Date(bought).toISOString())) >= lastLegalMoment + 4 * DAY - DAY, 'day ' + day);
  }
  const { state, store, create } = setup();
  const { key, customer } = await create(store, { plan: 'teacher' });
  state.time = Date.UTC(2026, 10, 16, 20);   // the 14th day at 20:00, which was refused before
  assert.equal((await customers.withdrawFromContract(store, key, customer.contracts[0].id, state.time)).contracts[0].endReason, 'withdrawn');

  const late = setup();
  const other = await late.create(late.store, { plan: 'teacher' });
  late.state.time = Date.UTC(2026, 10, 22, 1);
  await assert.rejects(() => customers.withdrawFromContract(late.store, other.key, other.customer.contracts[0].id, late.state.time), { code: 'expired' });
});

test('an organisation has no consumer right to withdraw', async () => {
  const { state, store, create } = setup();
  const { key, customer } = await create(store, { plan: 'school' });
  await assert.rejects(() => customers.withdrawFromContract(store, key, customer.contracts[0].id, state.time), { code: 'not-consumer' });
});

test('dates: confirmations have a time, and the school day is the one in Ireland', () => {
  assert.equal(momentText(Date.UTC(2026, 10, 28, 14, 5, 9)), '2026-11-28 at 14:05:09 (UTC)');
  assert.deepEqual(irishDay(Date.UTC(2026, 10, 27, 12)), { date: '2026-11-27', schoolDay: true });
  assert.equal(irishDay(Date.UTC(2026, 10, 28, 12)).schoolDay, false, 'Saturday');
  assert.equal(irishDay(Date.UTC(2026, 6, 5, 23, 30)).date, '2026-07-06', 'summer time: it is already Monday in Dublin');
});

/* ---------- codes for other people ---------- */

test('a school gives out as many codes as it bought, and a removed code stops at once', async () => {
  const { state, store, create } = setup();
  const { key, code: ownerCode } = await create(store, { plan: 'school' });
  const codes = [];
  for (let i = 1; i <= 14; i++) codes.push(await customers.addMember(store, key, { role: 'teacher', label: 'Room ' + i }, state.time));
  await assert.rejects(() => customers.addMember(store, key, { role: 'teacher', label: 'Room 15' }, state.time), { code: 'no-seats' });
  await assert.rejects(() => customers.addMember(store, key, { role: 'student', label: 'S' }, state.time), { code: 'no-seats' });
  await assert.rejects(() => customers.addMember(store, key, { role: 'owner', label: 'X' }, state.time), { code: 'bad-role' });
  for (const label of ['', '<b>', 'x'.repeat(41), 5]) {
    await assert.rejects(() => customers.addMember(store, key, { role: 'teacher', label }, state.time), { code: 'bad-label' });
  }
  const found = await customers.resolveCode(store, codes[0].code, state.time);
  assert.deepEqual([found.role, found.customerKey], ['teacher', key], 'everyone shares the same balance');

  await customers.removeMember(store, key, customers.shortId(codes[0].member.key), state.time);
  assert.equal(await customers.resolveCode(store, codes[0].code, state.time), null);
  assert.ok(await customers.resolveCode(store, codes[13].code, state.time));
  await assert.rejects(() => customers.removeMember(store, key, 'unknown', state.time), { code: 'not-found' });

  await customers.deleteCustomer(store, key);
  assert.equal(await customers.resolveCode(store, codes[5].code, state.time), null);
  assert.equal(await customers.resolveCode(store, ownerCode, state.time), null);
  assert.deepEqual(await store.entries('vb:customer:'), [], 'nothing is left');
});

test('codes of colleagues live as long as the account, and a record is kept for 30 days after it ends', async () => {
  const { state, store, create } = setup();
  const { key } = await create(store, { plan: 'school', validUntil: '2026-12-01' });
  await customers.addMember(store, key, { role: 'teacher', label: 'Room 1' }, state.time);
  const ttls = (await store.entries('vb:customer:')).map(entry => Math.round(entry.ttl / 86400));
  assert.equal(ttls.length, 2);
  ttls.forEach(days => assert.ok(days >= 59 && days <= 61, String(days)));
});

/* ---------- settings ---------- */

test('in production a code is always required, and the demo mode can never be on', () => {
  assert.equal(readConfig({ VERCEL_ENV: 'production' }).requireCode, true);
  assert.equal(readConfig({}).requireCode, false, 'local development stays open when nothing is configured');
  assert.equal(readConfig({ MOCK: '1', VERCEL_ENV: 'production' }).mock, false);
  assert.equal(readConfig({ MOCK: '1' }).mock, true);
});

test('the admin script reads its options and refuses bad ones', () => {
  const parsed = parseCustomerArgs(['--plan', 'school', '--features', 'custom-qr,remove-branding', '--valid-until', '2027-12-31']);
  assert.deepEqual(parsed, { plan: 'school', features: ['custom-qr', 'remove-branding'], credits: null, validUntil: '2027-12-31' });
  assert.throws(() => parseCustomerArgs(['--plan']), /plan/);
  assert.throws(() => parseCustomerArgs(['--features', 'custom-qr']), /plan/);
});
