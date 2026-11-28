'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryBackend, createRedisBackend, createStore } = require('../lib/store');
const { createFakeRedis } = require('../scripts/fake-redis');
const { createCustomer, findCustomer, accountView } = require('../lib/customers');
const { PLANS, FEATURES } = require('../lib/plans');
const { createHandler } = require('../api/account');
const { parseCustomerArgs } = require('../scripts/create-customer');

const DAY = 24 * 60 * 60 * 1000;

function clock(start) {
  const state = { time: start };
  const now = () => state.time;
  now.advance = days => { state.time += days * DAY; };
  return now;
}

function fakeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name] = value; },
    end(text) { this.body = text; }
  };
}

async function withEnv(vars, run) {
  const saved = { ...process.env };
  Object.assign(process.env, vars);
  try {
    return await run();
  } finally {
    for (const name of Object.keys(vars)) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
}

test('the plans and features are the ones the server knows about', () => {
  assert.deepEqual(Object.keys(PLANS).sort(), ['academy', 'credits', 'credits-200', 'school', 'school-plus', 'student', 'teacher']);
  assert.ok(FEATURES['remove-branding']);
  assert.ok(FEATURES['custom-qr']);
});

test('teachers get the 7-day trial and renew automatically; students get neither the trial nor sharing', () => {
  assert.deepEqual(PLANS.teacher.trial, { days: 7, pages: 10 });
  assert.equal(PLANS.teacher.autoRenew, true);
  assert.equal(PLANS.teacher.conversionsPerPeriod, 30);
  assert.ok(PLANS.teacher.features.includes('share-link'));
  assert.equal(PLANS.student.trial, null);
  assert.equal(PLANS.student.conversionsPerDay, 1);
  assert.equal(PLANS.student.buyer, 'school-or-guardian', 'a minor never buys alone');
  assert.ok(!PLANS.student.features.includes('share-link'), 'students cannot share the page');
  assert.ok(!Object.prototype.hasOwnProperty.call(PLANS, 'constructor'));
});

test('a new customer gets a random code, and only a hash of it is stored', async () => {
  const fake = createFakeRedis();
  const port = await fake.start();
  try {
    const redis = createRedisBackend({ url: 'http://127.0.0.1:' + port, token: 'test-token' });
    const { code, record } = await createCustomer(redis, { plan: 'school', features: ['custom-qr'], validUntil: '2027-12-31' });
    assert.match(code, /^[A-Za-z0-9_-]{32}$/);
    assert.equal(record.plan, 'school');
    assert.deepEqual(record.features, ['custom-qr']);
    assert.equal(fake.data.size, 1);
    assert.ok(!JSON.stringify([...fake.data.entries()]).includes(code), 'the code itself is never stored');
  } finally {
    await fake.stop();
  }
});

test('two customers never get the same code', async () => {
  const store = createMemoryBackend(clock(Date.UTC(2026, 10, 28)));
  const first = await createCustomer(store, { plan: 'credits', credits: 50 });
  const second = await createCustomer(store, { plan: 'credits', credits: 50 });
  assert.notEqual(first.code, second.code);
});

test('the right code finds the customer, and a wrong one does not', async () => {
  const now = clock(Date.UTC(2026, 10, 28));
  const store = createMemoryBackend(now);
  const { code } = await createCustomer(store, { plan: 'credits', credits: 50, now: now() });
  assert.equal((await findCustomer(store, code, now())).plan, 'credits');
  assert.equal(await findCustomer(store, code + 'x', now()), null);
  assert.equal(await findCustomer(store, '', now()), null);
});

test('a customer whose validity has ended is refused', async () => {
  const now = clock(Date.UTC(2026, 10, 28));
  const store = createMemoryBackend(now);
  const { code } = await createCustomer(store, { plan: 'school', validUntil: '2027-01-10', now: now() });
  assert.ok(await findCustomer(store, code, now()));
  now.advance(60);
  assert.equal(await findCustomer(store, code, now()), null);
});

test('plans, features, credits and dates are checked before anything is stored', async () => {
  const store = createMemoryBackend(clock(Date.UTC(2026, 10, 28)));
  await assert.rejects(() => createCustomer(store, { plan: 'gold' }), /plan/);
  await assert.rejects(() => createCustomer(store, { plan: 'school', features: ['free-everything'] }), /feature/);
  await assert.rejects(() => createCustomer(store, { plan: 'credits', credits: -1 }), /credits/);
  await assert.rejects(() => createCustomer(store, { plan: 'school', validUntil: '2020-01-01' }), /validUntil/);
  await assert.rejects(() => createCustomer(store, { plan: 'school', validUntil: 'next year' }), /validUntil/);
});

test('the account view shows the plan and its features, never the code', () => {
  const view = accountView({ plan: 'academy', features: ['remove-branding'], validUntil: null, credits: null, shared: false, name: 'x' });
  assert.deepEqual(view, { plan: 'academy', features: ['remove-branding'], validUntil: null, credits: null });
});

test('GET /api/account tells a customer their plan, and refuses a wrong or expired code', async () => {
  const now = clock(Date.UTC(2026, 10, 28));
  const store = createMemoryBackend(now);
  const { code } = await createCustomer(store, { plan: 'academy', features: ['custom-qr'], validUntil: '2027-06-01', now: now() });
  const handler = createHandler({ store, now });
  const env = { ACCESS_CODES: 'anna:anna-long-code' };

  await withEnv(env, async () => {
    const ok = fakeResponse();
    await handler({ method: 'GET', headers: { 'x-access-code': code }, socket: { remoteAddress: '10.0.0.1' } }, ok);
    assert.equal(ok.statusCode, 200);
    const body = JSON.parse(ok.body);
    assert.equal(body.account.plan, 'academy');
    assert.ok(body.account.features.includes('custom-qr'));
    assert.ok(!ok.body.includes(code), 'the response never repeats the code');

    const wrong = fakeResponse();
    await handler({ method: 'GET', headers: { 'x-access-code': 'nope' }, socket: { remoteAddress: '10.0.0.2' } }, wrong);
    assert.equal(wrong.statusCode, 401);

    const teacher = fakeResponse();
    await handler({ method: 'GET', headers: { 'x-access-code': 'anna-long-code' }, socket: { remoteAddress: '10.0.0.3' } }, teacher);
    assert.equal(JSON.parse(teacher.body).account.plan, 'legacy', 'codes from ACCESS_CODES keep working');

    now.advance(400);
    const expired = fakeResponse();
    await handler({ method: 'GET', headers: { 'x-access-code': code }, socket: { remoteAddress: '10.0.0.4' } }, expired);
    assert.equal(expired.statusCode, 401, 'expired customers are refused');
  });
});

test('GET /api/account refuses other methods', async () => {
  const handler = createHandler({ store: createMemoryBackend(clock(0)), now: clock(0) });
  const res = fakeResponse();
  await handler({ method: 'POST', headers: {}, socket: { remoteAddress: '10.0.0.5' } }, res);
  assert.equal(res.statusCode, 405);
});

test('in production a code is always required, even when no code is configured', async () => {
  const { readConfig } = require('../lib/config');
  assert.equal(readConfig({ VERCEL_ENV: 'production' }).requireCode, true);
  assert.equal(readConfig({}).requireCode, false, 'local development stays open when nothing is configured');
});

test('the admin script reads its options and refuses bad ones', () => {
  const parsed = parseCustomerArgs(['--plan', 'school', '--features', 'custom-qr,remove-branding', '--valid-until', '2027-12-31']);
  assert.deepEqual(parsed, { plan: 'school', features: ['custom-qr', 'remove-branding'], credits: null, validUntil: '2027-12-31' });
  assert.throws(() => parseCustomerArgs(['--plan']), /plan/);
  assert.throws(() => parseCustomerArgs(['--features', 'custom-qr']), /plan/);
});
