'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryBackend, createRedisBackend } = require('../lib/store');
const { createFakeRedis } = require('../scripts/fake-redis');
const { createSession, findSession, revokeSession, SESSION_SECONDS } = require('../lib/sessions');
const { createHandler: createSessionHandler } = require('../api/session');
const { createHandler: createAccountHandler } = require('../api/account');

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

const SUBJECT = Object.freeze({ name: 'anna', shared: false, plan: 'legacy', features: [], validUntil: null, credits: null });

test('a session token is random, and only its hash is stored', async () => {
  const fake = createFakeRedis();
  const port = await fake.start();
  try {
    const store = createRedisBackend({ url: 'http://127.0.0.1:' + port, token: 'test-token' });
    const now = Date.UTC(2026, 10, 28);
    const { token, expiresAt } = await createSession(store, SUBJECT, now);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(expiresAt, now + SESSION_SECONDS * 1000);
    assert.equal(fake.data.size, 1);
    assert.ok(!JSON.stringify([...fake.data.entries()]).includes(token), 'the token itself is never stored');
  } finally {
    await fake.stop();
  }
});

test('a session finds its subject, a wrong token does not, and an expired session is refused', async () => {
  const now = clock(Date.UTC(2026, 10, 28));
  const store = createMemoryBackend(now);
  const { token } = await createSession(store, SUBJECT, now());
  assert.deepEqual(await findSession(store, token, now()), SUBJECT);
  assert.equal(await findSession(store, token + 'x', now()), null);
  assert.equal(await findSession(store, '', now()), null);
  now.advance(SESSION_SECONDS / 86400 + 1);
  assert.equal(await findSession(store, token, now()), null);
});

test('revoking a session ends it at once', async () => {
  const now = clock(Date.UTC(2026, 10, 28));
  const store = createMemoryBackend(now);
  const { token } = await createSession(store, SUBJECT, now());
  await revokeSession(store, token);
  assert.equal(await findSession(store, token, now()), null);
});

test('POST /api/session trades a code for a token, and the token opens the account', async () => {
  const now = clock(Date.UTC(2026, 10, 28));
  const store = createMemoryBackend(now);
  const sessions = createSessionHandler({ store, now });
  const account = createAccountHandler({ store, now });
  await withEnv({ ACCESS_CODES: 'anna:anna-long-code' }, async () => {
    const login = fakeResponse();
    await sessions({ method: 'POST', headers: { 'x-access-code': 'anna-long-code' }, socket: { remoteAddress: '10.0.1.1' } }, login);
    assert.equal(login.statusCode, 200);
    const { token } = JSON.parse(login.body);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.ok(!login.body.includes('anna-long-code'), 'the code is not sent back');

    const ok = fakeResponse();
    await account({ method: 'GET', headers: { authorization: 'Bearer ' + token }, socket: { remoteAddress: '10.0.1.1' } }, ok);
    assert.equal(ok.statusCode, 200);
    assert.equal(JSON.parse(ok.body).account.plan, 'legacy');

    const out = fakeResponse();
    await sessions({ method: 'DELETE', headers: { authorization: 'Bearer ' + token }, socket: { remoteAddress: '10.0.1.1' } }, out);
    assert.equal(out.statusCode, 200);

    const after = fakeResponse();
    await account({ method: 'GET', headers: { authorization: 'Bearer ' + token }, socket: { remoteAddress: '10.0.1.1' } }, after);
    assert.equal(after.statusCode, 401, 'a logged-out token is refused');
  });
});

test('POST /api/session refuses a wrong code, and other methods', async () => {
  const now = clock(Date.UTC(2026, 10, 28));
  const sessions = createSessionHandler({ store: createMemoryBackend(now), now });
  await withEnv({ ACCESS_CODES: 'anna:anna-long-code' }, async () => {
    const wrong = fakeResponse();
    await sessions({ method: 'POST', headers: { 'x-access-code': 'nope' }, socket: { remoteAddress: '10.0.2.1' } }, wrong);
    assert.equal(wrong.statusCode, 401);

    const get = fakeResponse();
    await sessions({ method: 'GET', headers: {}, socket: { remoteAddress: '10.0.2.2' } }, get);
    assert.equal(get.statusCode, 405);
  });
});

test('a wrong token counts as a wrong guess, so token guessing is limited too', async () => {
  const now = clock(Date.UTC(2026, 10, 28));
  const store = createMemoryBackend(now);
  const account = createAccountHandler({ store, now });
  await withEnv({ ACCESS_CODES: 'anna:anna-long-code' }, async () => {
    let last = null;
    for (let i = 0; i < 6; i++) {
      last = fakeResponse();
      await account({ method: 'GET', headers: { authorization: 'Bearer guess-' + i }, socket: { remoteAddress: '10.0.3.1' } }, last);
    }
    assert.equal(last.statusCode, 429, 'after several wrong tokens the client is held back');
  });
});
