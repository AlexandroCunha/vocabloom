'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryBackend } = require('../lib/store');
const { createCustomer, findCustomer } = require('../lib/customers');
const { createSession, subjectOf } = require('../lib/sessions');
const { createHandler } = require('../api/account');

// The access codes must be configured, or the server lets everyone in as an open development server.
process.env.ACCESS_CODES = 'anna:anna-long-code';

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

const START = Date.UTC(2026, 10, 10, 9);   // 10 November 2026

/** Calls the account endpoint with a code, or with a bearer token. */
async function call(handler, { method = 'GET', code, token, body, ip = '10.4.0.1' }) {
  const headers = {};
  if (code) headers['x-access-code'] = code;
  if (token) headers.authorization = 'Bearer ' + token;
  const req = { method, headers, socket: { remoteAddress: ip } };
  if (body !== undefined) req.body = body;
  const res = fakeResponse();
  await handler(req, res);
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
}

test('a teacher can cancel the renewal, keeps access until the end of the month, then loses it', async () => {
  const now = clock(START);
  const store = createMemoryBackend(now);
  const { code } = await createCustomer(store, { plan: 'teacher', now: now() });
  const handler = createHandler({ store, now });

  const before = await call(handler, { code });
  assert.equal(before.status, 200);
  assert.equal(before.json.account.canCancel, true);
  assert.equal(before.json.account.canWithdraw, true);

  const cancel = await call(handler, { method: 'POST', code, body: { action: 'cancel' } });
  assert.equal(cancel.status, 200);
  assert.equal(cancel.json.account.validUntil, '2026-11-30', 'until the end of November');
  assert.equal(cancel.json.account.canCancel, false);
  assert.match(cancel.json.message, /2026-11-30/);

  now.advance(15);   // 25 November: still inside the month
  assert.equal((await call(handler, { code })).status, 200);

  now.advance(10);   // 5 December
  assert.equal((await call(handler, { code })).status, 401, 'access ends after the paid month');
});

test('withdrawing within 14 days ends access at once and records a refund', async () => {
  const now = clock(START);
  const store = createMemoryBackend(now);
  const { code } = await createCustomer(store, { plan: 'teacher', now: now() });
  const handler = createHandler({ store, now });

  now.advance(13);
  const withdraw = await call(handler, { method: 'POST', code, body: { action: 'withdraw' } });
  assert.equal(withdraw.status, 200);
  assert.match(withdraw.json.message, /refund/);
  assert.equal((await call(handler, { code })).status, 401, 'the code no longer works');
  assert.equal(await findCustomer(store, code, now()), null);
});

test('after 14 days the withdrawal is refused, but cancelling the renewal is still possible', async () => {
  const now = clock(START);
  const store = createMemoryBackend(now);
  const { code } = await createCustomer(store, { plan: 'teacher', now: now() });
  const handler = createHandler({ store, now });

  now.advance(15);
  const late = await call(handler, { code });
  assert.equal(late.json.account.canWithdraw, false);

  const refused = await call(handler, { method: 'POST', code, body: { action: 'withdraw' } });
  assert.equal(refused.status, 403);
  assert.match(refused.json.error, /cancel the renewal/);

  const cancel = await call(handler, { method: 'POST', code, body: { action: 'cancel' } });
  assert.equal(cancel.status, 200);
});

test('a withdrawn session is refused too, not just the code', async () => {
  const now = clock(START);
  const store = createMemoryBackend(now);
  const { code } = await createCustomer(store, { plan: 'student', now: now() });
  const handler = createHandler({ store, now });
  const { findCustomer: byCode } = require('../lib/customers');
  const customer = await byCode(store, code, now());
  assert.ok(customer);
  const { keyFor } = require('../lib/customers');
  const subject = subjectOf({ name: 'customer', shared: false, customerKey: keyFor(code), plan: 'student', features: [] });
  const { token } = await createSession(store, subject, now());

  assert.equal((await call(handler, { token })).status, 200);
  assert.equal((await call(handler, { method: 'POST', token, body: { action: 'withdraw' } })).status, 200);
  assert.equal((await call(handler, { token })).status, 401);
});

test('a plan that does not renew has no subscription to cancel', async () => {
  const now = clock(START);
  const store = createMemoryBackend(now);
  const { code } = await createCustomer(store, { plan: 'credits', credits: 50, now: now() });
  const handler = createHandler({ store, now });
  const refused = await call(handler, { method: 'POST', code, body: { action: 'cancel' } });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error, /does not renew/);
});

test('the actions are checked: a known action only, and only for paid customers', async () => {
  const now = clock(START);
  const store = createMemoryBackend(now);
  const { code } = await createCustomer(store, { plan: 'teacher', now: now() });
  const handler = createHandler({ store, now });

  const unknown = await call(handler, { method: 'POST', code, body: { action: 'delete-everything' } });
  assert.equal(unknown.status, 400);

  await withEnv({ ACCESS_CODES: 'anna:anna-long-code' }, async () => {
    const teacher = await call(handler, { method: 'POST', code: 'anna-long-code', body: { action: 'cancel' } });
    assert.equal(teacher.status, 400, 'a school-code teacher has no subscription here');
    const teacherView = await call(handler, { code: 'anna-long-code' });
    assert.equal(teacherView.json.account.canCancel, false);
    assert.equal(teacherView.json.account.canWithdraw, false);
  });
});
