'use strict';
/** Everything a customer can do: plans, withdrawal, codes, team, branding, conversions and the public forms. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createShop, quietly, DAY, BUYER, OPERATOR_EMAIL } = require('../scripts/fake-shop');
const { makePdf } = require('../scripts/fake-pdf');
const { ConversionError } = require('../lib/claude');

const view = async (shop, who) => (await shop.call('account', { method: 'GET', ...who }));
const act = (shop, who, action, extra) => shop.call('account', { ...who, body: { action, ...extra } });
const login = async (shop, code) => (await shop.call('session', { code })).json.token;
let files = 0;
const pdf = (pages = 1) => makePdf({ pages, text: 'File ' + (files += 1) }).toString('base64');
const convert = (shop, who, pages, extra) => shop.call('convert', { ...who, body: { pdf: pdf(pages), ...extra } });

/* ---------- my plan ---------- */

test('my plan shows each contract with its balance and what can be done, and never a code or a hash', async () => {
  const shop = createShop();
  const { code, key, session } = await shop.buy('teacher');
  await convert(shop, { code });
  const reply = await view(shop, { code });
  const [contract] = reply.json.account.contracts;
  assert.deepEqual(contract.balance, { scope: 'month', unit: 'conversions', limit: 30, used: 1, left: 29 });
  assert.deepEqual([contract.id, contract.canCancel, contract.canResume, contract.canWithdraw], [session.id, true, false, true]);
  assert.equal(reply.json.account.billingUrl, 'https://billing.stripe.com/p/login/test');
  assert.deepEqual(reply.json.account.featureNames, ['Short links and QR codes']);
  const text = JSON.stringify(reply.json);
  [code, key, key.slice(12, 40), BUYER].forEach(secret => assert.ok(!text.includes(secret)));
});

test('a code from ACCESS_CODES sees a simple account and cannot change anything', async () => {
  const shop = createShop();
  const { account } = (await view(shop, { code: 'anna-long-code' })).json;
  assert.deepEqual([account.kind, account.contracts], ['school-code', []]);
  assert.equal((await act(shop, { code: 'anna-long-code' }, 'replace-code')).status, 403);
  for (const action of ['delete-everything', '__proto__', 'constructor', undefined]) {
    assert.equal((await act(shop, { code: 'anna-long-code' }, action)).status, 400, String(action));
  }
  assert.equal((await shop.call('account', { method: 'PUT' })).status, 405);
});

test('cancelling stops the renewal in Stripe and keeps the paid period; resuming turns it on again', async () => {
  const shop = createShop();
  const { code, session } = await shop.buy('teacher');
  const stopped = await act(shop, { code }, 'cancel', { contract: session.id });
  assert.match(stopped.json.message, /until 2026-12-02/, 'the paid period, not the end of November');
  assert.equal(shop.state.subscriptions[session.subscription].cancel_at_period_end, true);
  assert.deepEqual([stopped.json.account.contracts[0].canCancel, stopped.json.account.contracts[0].canResume], [false, true]);
  assert.equal(await shop.send('customer.subscription.updated', { id: session.subscription }), 200);

  const resumed = await act(shop, { code }, 'resume', { contract: session.id });
  assert.equal(shop.state.subscriptions[session.subscription].cancel_at_period_end, false);
  assert.equal(resumed.json.account.contracts[0].cancelled, false);

  shop.state.subscriptions[session.subscription].cancel_at_period_end = true;   // in the Stripe dashboard or portal
  await shop.send('customer.subscription.updated', { id: session.subscription });
  assert.equal((await view(shop, { code })).json.account.contracts[0].cancelled, true);
});

test('if Stripe or the database fails, the customer is told and nothing changes', async () => {
  const shop = createShop();
  const { code, session } = await shop.buy('teacher');
  shop.state.failStripe = true;
  await quietly(async () => assert.equal((await act(shop, { code }, 'cancel', { contract: session.id })).status, 502));
  shop.state.failStripe = false;
  assert.equal((await view(shop, { code })).json.account.contracts[0].cancelled, false);

  const { putJson } = shop.store.shared;
  shop.store.shared.putJson = async () => { throw Object.assign(new Error('down'), { name: 'StoreError' }); };
  await quietly(async () => {
    const refused = await act(shop, { code }, 'withdraw', { contract: session.id });
    assert.equal(refused.status, 503);
    assert.match(refused.json.error, /nothing has changed/);
  });
  shop.store.shared.putJson = putJson;
  assert.equal(shop.state.emails.length, 1, 'a withdrawal that was not saved is not confirmed');
});

test('packs and school plans have nothing to cancel, and someone else\'s contract cannot be touched', async () => {
  const shop = createShop();
  const pack = await shop.buy('credits');
  const other = await shop.buy('teacher', { email: 'other@example.com' });
  assert.equal((await act(shop, pack, 'cancel', { contract: pack.session.id })).status, 400);
  for (const action of ['cancel', 'resume', 'withdraw']) {
    assert.equal((await act(shop, { code: pack.code }, action, { contract: other.session.id })).status, 409, action);
  }
  assert.equal(shop.state.subscriptions[other.session.subscription].status, 'active');
});

/* ---------- withdrawal (Article 11a) ---------- */

test('withdrawing ends access, confirms what was declared with date and time, and gives the operator the share to refund', async () => {
  const shop = createShop();
  const { code, session } = await shop.buy('credits-200');
  for (let i = 0; i < 10; i++) await convert(shop, { code }, 2);
  shop.state.time += 14 * DAY + 11 * 60 * 60 * 1000;
  const token = await login(shop, code);
  const reply = await act(shop, { token }, 'withdraw', { contract: session.id });
  assert.equal(reply.status, 200);
  assert.match(reply.json.message, /2026-11-16 at 20:00:00 \(UTC\)/);
  assert.equal(reply.json.account, null);
  assert.equal((await view(shop, { code })).status, 401);
  assert.equal((await view(shop, { token })).status, 401, 'the login ends too');

  const confirmation = shop.emailsTo(BUYER)[1].text;
  ['2026-11-16 at 20:00:00 (UTC)', '"I withdraw from my contract with Vocabloom."', session.id, 'within 14 days']
    .forEach(words => assert.ok(confirmation.includes(words), words));
  const notice = shop.emailsTo(OPERATOR_EMAIL)[0].text;
  assert.match(notice, /Used: 10 of 200 conversions\. Share that was not used: 95%/);
  assert.doesNotMatch(notice, /buyer@/);
  assert.equal(shop.state.calls.some(call => call.path.includes('refund')), false, 'money is never sent automatically');

  // Stripe's own events, and a repeat of the order, must not bring the access back.
  await shop.send('checkout.session.completed', session);
  assert.equal((await view(shop, { code })).status, 401);
});

test('a withdrawal counts even if Stripe fails, and a later payment is stopped and reported', async () => {
  const shop = createShop();
  const { code, session } = await shop.buy('teacher');
  shop.state.failStripe = true;
  await quietly(async () => {
    const reply = await act(shop, { code }, 'withdraw', { contract: session.id });
    assert.equal(reply.status, 200);
    assert.match(reply.json.message, /keep a copy of this message/);
  });
  assert.equal((await view(shop, { code })).status, 401);
  assert.match(shop.emailsTo(OPERATOR_EMAIL)[0].text, /by hand: stop the subscription; confirm it to the customer/);

  shop.state.failStripe = false;
  assert.equal(await shop.send('invoice.paid', shop.invoice(session.subscription, Date.UTC(2027, 0, 2))), 200);
  assert.equal(shop.state.subscriptions[session.subscription].status, 'canceled');
  assert.match(shop.emailsTo(OPERATOR_EMAIL).at(-1).text, /paid after the contract had ended/);
  assert.equal((await view(shop, { code })).status, 401);
});

test('withdrawing from one purchase keeps the others', async () => {
  const shop = createShop();
  const teacher = await shop.buy('teacher');
  const pack = await shop.buy('credits', { customer: teacher.key.slice('vb:customer:'.length) });
  const reply = await act(shop, { code: teacher.code }, 'withdraw', { contract: pack.session.id });
  assert.deepEqual(reply.json.account.contracts.map(item => item.plan), ['teacher']);
  assert.equal(shop.state.subscriptions[teacher.session.subscription].status, 'active');
});

test('a declaration needs no login: it is confirmed with its content, date and time, and changes nothing by itself', async () => {
  const shop = createShop();
  const { code, session } = await shop.buy('teacher');
  const body = { action: 'withdraw', name: 'Seán O’Brien', email: BUYER, reference: session.id };
  const reply = await shop.call('help', { body });
  assert.match(reply.json.message, /received your declaration on 2026-11-02 at 09:00:00 \(UTC\)\. That moment counts/);
  const confirmation = shop.emailsTo(BUYER)[1].text;
  ['"I withdraw from my contract with Vocabloom."', 'Name: Seán O’Brien', session.id, '2026-11-02 at 09:00:00 (UTC)']
    .forEach(words => assert.ok(confirmation.includes(words), words));
  assert.match(shop.emailsTo(OPERATOR_EMAIL)[0].text, /check that the order belongs to this address/);
  assert.equal((await view(shop, { code })).status, 200, 'anyone could have typed this address');

  await shop.call('help', { body: { ...body, action: 'cancel', reference: '' } });
  assert.match(shop.emailsTo(BUYER)[2].text, /"I terminate my contract with Vocabloom\."[\s\S]*not given/);
});

test('a declaration that arrived is never lost: only the confirmation can be late', async () => {
  const shop = createShop();
  const body = { action: 'withdraw', name: 'Anna', email: BUYER };
  shop.state.failEmail = email => email.to[0] === BUYER;
  await quietly(async () => {
    const late = await shop.call('help', { body });
    assert.equal(late.status, 200);
    assert.match(late.json.message, /keep a copy/);
  });
  assert.match(shop.emailsTo(OPERATOR_EMAIL).at(-1).text, /could not be sent\. Send it by hand today/);

  shop.state.failEmail = () => true;
  await quietly(async () => assert.equal((await shop.call('help', { body: { ...body, email: 'b@example.com' } })).status, 502));
});

test('the public forms cannot be used to send spam or strange text', async () => {
  const shop = createShop();
  const body = { action: 'withdraw', name: 'Anna', email: 'a@example.com' };
  for (const bad of [{ name: 'Visit http://evil.example' }, { name: 'A\nB' }, { name: '' }, { reference: '<a href=x>' }, { reference: 'see evil.example' },
    { email: 'a@b' }, { email: 'a@x.ie,b@x.ie' }, { email: 'a@x.ie\nBcc: b@x.ie' }, { email: ['a@x.ie'] }, { action: 'other' }]) {
    assert.equal((await shop.call('help', { body: { ...body, ...bad } })).status, 400, JSON.stringify(bad));
  }
  assert.equal(shop.state.emails.length, 0);
  for (let i = 0; i < 3; i++) assert.equal((await shop.call('help', { body, ip: '10.1.1.' + i })).status, 200);
  const limited = await shop.call('help', { body, ip: '10.1.1.9' });
  assert.equal(limited.status, 429);
  assert.match(limited.json.error, /write to/, 'there is always another way');
  assert.equal((await createShop({ resendApiKey: '' }).call('help', { body })).status, 503);
});

/* ---------- codes ---------- */

test('a lost code is sent again only to the address of the first order, and the reply never says who is a customer', async () => {
  const shop = createShop();
  const { code, key } = await shop.buy('teacher');
  await shop.buy('credits', { customer: key.slice('vb:customer:'.length), email: 'thief@example.com' });
  const ask = email => shop.call('help', { body: { action: 'lost-code', email } });
  const known = await ask(BUYER);
  const unknown = await ask('nobody@example.com');
  const thief = await ask('thief@example.com');
  assert.deepEqual([known.status, known.json], [unknown.status, unknown.json]);
  assert.deepEqual(known.json, thief.json);
  assert.ok(shop.emailsTo(BUYER).at(-1).text.includes(code));
  assert.equal(shop.emailsTo('thief@example.com').length, 1, 'only their own purchase confirmation');

  shop.state.failStripe = true;
  await quietly(async () => assert.deepEqual((await ask('x@example.com')).json, known.json, 'an error looks the same too'));
});

test('a leaked code can be replaced: the old one and its logins stop, and the new one goes to the first address', async () => {
  const shop = createShop();
  const { code, session } = await shop.buy('teacher');
  const token = await login(shop, code);
  await convert(shop, { token });
  const codes = [code];
  for (let round = 0; round < 2; round++) {
    const reply = await act(shop, { code: codes.at(-1) }, 'replace-code');
    assert.equal(reply.status, 200);
    assert.equal(reply.json.account, null);
    codes.push(shop.emailsTo(BUYER).at(-1).text.match(/Your access code: (\S+)/)[1]);
    assert.ok(!JSON.stringify(reply.json).includes(codes.at(-1)), 'whoever has the old code never sees the new one');
  }
  assert.equal(new Set(codes).size, 3);
  for (const old of codes.slice(0, 2)) assert.equal((await view(shop, { code: old })).status, 401);
  assert.equal((await view(shop, { token })).status, 401);
  assert.equal((await view(shop, { code: codes[2] })).json.account.contracts[0].balance.used, 1, 'the balance stays');

  await shop.call('help', { body: { action: 'lost-code', email: BUYER } });
  assert.ok(shop.emailsTo(BUYER).at(-1).text.includes(codes[2]), 'the newest code is the one sent again');
  await shop.send('invoice.paid', shop.invoice(session.subscription, Date.UTC(2027, 0, 2)));
  assert.equal((await view(shop, { code })).status, 401, 'a renewal does not bring the old code back');
});

test('if ACCESS_CODE_SECRET was changed, a lost code becomes a new one instead of failing', async () => {
  const shop = createShop();
  const { code } = await shop.buy('teacher');
  shop.config.codeSecret = 'another-secret-that-is-also-long-enough';
  await shop.call('help', { body: { action: 'lost-code', email: BUYER } });
  const next = shop.emailsTo(BUYER).at(-1).text.match(/Your access code: (\S+)/)[1];
  assert.notEqual(next, code);
  assert.equal((await view(shop, { code: next })).status, 200);
  assert.equal((await view(shop, { code })).status, 401);
});

/* ---------- logins and limits ---------- */

test('logging out ends the login, and a removed ACCESS_CODES teacher loses it at once', async () => {
  const shop = createShop();
  const token = await login(shop, 'anna-long-code');
  assert.equal((await view(shop, { token })).status, 200);
  await shop.call('session', { method: 'DELETE', token });
  assert.equal((await view(shop, { token })).status, 401);

  const second = await login(shop, 'anna-long-code');
  const { teachers } = shop.config;
  shop.config.teachers = teachers.map(teacher => ({ ...teacher, code: 'a-new-code' }));
  assert.equal((await view(shop, { token: second })).status, 401, 'the code was changed');
  shop.config.teachers = [];
  assert.equal((await view(shop, { token: second })).status, 401, 'the teacher was removed');
});

test('at one school address, typing mistakes never lock out customers or logins, but guessing is still limited', async () => {
  const shop = createShop();
  const { code } = await shop.buy('school');
  const token = await login(shop, code);
  for (let i = 0; i < 6; i++) await view(shop, { code: 'typo-' + i });
  assert.equal((await view(shop, { code: 'anna-long-code' })).status, 429, 'a short code could be a guess');
  assert.equal((await view(shop, { code })).status, 200);
  assert.equal((await view(shop, { token })).status, 200);
  for (let i = 0; i < 8; i++) assert.equal((await view(shop, { token: 'old-' + i, ip: '10.2.2.2' })).status, 401);
  assert.equal((await view(shop, { code: 'anna-long-code', ip: '10.2.2.2' })).status, 200, 'old logins are not guesses');
});

test('the hourly limit counts each person, not the address of the school', async () => {
  const shop = createShop();
  const { code } = await shop.buy('school');
  const colleague = (await shop.call('team', { code, body: { role: 'teacher', label: 'Room 2' } })).json.code;
  for (let i = 0; i < 20; i++) assert.equal((await convert(shop, { code })).status, 200);
  assert.equal((await convert(shop, { code })).status, 429);
  assert.equal((await convert(shop, { code: colleague })).status, 200);
});

/* ---------- the team ---------- */

test('the owner manages the team; colleagues share the balance and cannot change the plan', async () => {
  const shop = createShop();
  const { code, session } = await shop.buy('school');
  const added = await shop.call('team', { code, body: { role: 'teacher', label: 'Room 4' } });
  assert.deepEqual([added.status, added.json.account.team.seats.teacher, added.json.account.team.members[0].label], [200, 14, 'Room 4']);
  const colleague = { code: added.json.code };
  const token = await login(shop, colleague.code);
  await convert(shop, { token });
  assert.equal((await view(shop, { code })).json.account.contracts[0].balance.used, 1);

  const { account } = (await view(shop, colleague)).json;
  assert.deepEqual([account.role, account.team, account.billingUrl, account.contracts[0].canWithdraw], ['teacher', undefined, undefined, false]);
  assert.equal((await act(shop, colleague, 'cancel', { contract: session.id })).status, 403);
  assert.equal((await shop.call('team', { ...colleague, body: { role: 'teacher', label: 'X' } })).status, 403);

  assert.equal((await shop.call('team', { method: 'DELETE', code, body: { id: added.json.account.team.members[0].id } })).status, 200);
  assert.equal((await view(shop, { token })).status, 401, 'the login of a removed colleague ends');
  assert.equal((await shop.call('team', { method: 'DELETE', code, body: { id: 'x' } })).status, 404);
  assert.equal((await shop.call('team', { method: 'GET', code })).status, 405);
  const single = await shop.buy('teacher', { email: 'single@example.com' });
  assert.equal((await shop.call('team', { code: single.code, body: { role: 'teacher', label: 'X' } })).status, 403, 'a plan for one person');
});

/* ---------- conversions ---------- */

test('a conversion covers two pages: a longer PDF has to be agreed to first, and then uses more', async () => {
  const shop = createShop();
  const { code } = await shop.buy('credits');
  const left = async () => (await view(shop, { code })).json.account.contracts[0].balance.left;
  assert.equal((await convert(shop, { code }, 2)).status, 200);
  assert.equal(await left(), 49);

  const asked = await convert(shop, { code }, 5);
  assert.deepEqual([asked.status, asked.json.conversions, asked.json.pages], [409, 3, 5]);
  assert.equal(shop.state.conversions, 1);
  assert.equal((await convert(shop, { code }, 5, { conversions: 2 })).status, 409, 'agreeing to fewer is not enough');
  assert.equal(await left(), 49);
  assert.equal((await convert(shop, { code }, 5, { conversions: 3 })).status, 200);
  assert.equal(await left(), 46);
  assert.equal((await convert(shop, { code }, 21, { conversions: 11 })).status, 413);
});

test('a failed conversion is given back, and a balance that is too small is refused before anything is paid', async () => {
  const shop = createShop();
  const { code } = await shop.buy('credits');
  shop.state.conversion = () => { throw new ConversionError(503, 'busy'); };
  assert.equal((await convert(shop, { code }, 4, { conversions: 2 })).status, 503);
  assert.equal((await view(shop, { code })).json.account.contracts[0].balance.left, 50);
  shop.state.conversion = () => { throw new ConversionError(422, 'nothing found'); };
  await convert(shop, { code }, 4, { conversions: 2 });
  assert.equal((await view(shop, { code })).json.account.contracts[0].balance.left, 48, 'the AI did read it');

  const trial = await shop.buy('teacher', { trial: true, email: 'trial@example.com', card: 'card-t' });
  shop.state.conversion = null;
  assert.equal((await convert(shop, { code: trial.code }, 9, { conversions: 5 })).status, 200);
  assert.deepEqual((await view(shop, { code: trial.code })).json.account.contracts[0].balance, { scope: 'trial', unit: 'pages', limit: 10, used: 9, left: 1 });
  const before = shop.state.conversions;
  const refused = await convert(shop, { code: trial.code }, 2);
  assert.equal(refused.status, 403);
  assert.match(refused.json.error, /free trial/);
  assert.equal(shop.state.conversions, before);
  assert.equal((await convert(shop, { code: trial.code }, 1)).status, 200);
});

test('teachers and paying customers have separate daily totals, and the operator is told when the paid one is reached', async () => {
  const shop = createShop({ dailyLimitTotal: 1, dailyLimitPaid: 3 });
  const { code } = await shop.buy('credits');
  assert.equal((await convert(shop, { code: 'anna-long-code' })).status, 200);
  assert.equal((await convert(shop, { code: 'anna-long-code' })).status, 429);
  assert.equal((await convert(shop, { code }, 6, { conversions: 3 })).status, 200, 'not affected by the teachers');
  await quietly(async () => {
    const stopped = await convert(shop, { code });
    assert.equal(stopped.status, 429);
    assert.match(stopped.json.error, /Nothing was used/);
    await convert(shop, { code });
  });
  assert.equal((await view(shop, { code })).json.account.contracts[0].balance.left, 47);
  assert.equal(shop.emailsTo(OPERATOR_EMAIL).filter(email => /DAILY_LIMIT_PAID/.test(email.text)).length, 1);
});

test('a PDF that cannot be read or has a password is explained, and only the clean copy reaches the AI', async () => {
  const shop = createShop();
  const { code } = await shop.buy('credits');
  const send = bytes => shop.call('convert', { code, body: { pdf: bytes.toString('base64') } });
  assert.match((await send(makePdf({ trailer: ' /Encrypt 92 0 R' }))).json.error, /password/);
  assert.match((await send(Buffer.from('%PDF-1.4 nothing here'))).json.error, /Save as PDF/);
  assert.equal(shop.state.conversions, 0);

  let seen = '';
  const { createHandler } = require('../api/convert');
  const handler = createHandler({ store: shop.store, config: shop.config, now: () => shop.state.time, convert: async text => {
    seen = Buffer.from(text, 'base64').toString('latin1');
    return { worksheet: { title: 'T', sections: [] }, personalData: false };
  } });
  const res = { setHeader() {}, end() {} };
  await handler({ method: 'POST', headers: { 'x-access-code': code }, body: { pdf: makePdf({ text: 'Only this', info: 'Anna Teacher' }).toString('base64') }, socket: {} }, res);
  assert.match(seen, /Only this/);
  assert.doesNotMatch(seen, /Anna|Word|JavaScript/);
});

test('a worksheet with personal data is never kept, and the teacher is warned', async () => {
  const shop = createShop();
  const { code } = await shop.buy('credits');
  shop.state.conversion = () => ({ worksheet: { title: 'Marks', sections: [] }, personalData: true });
  const file = pdf();
  for (let i = 1; i <= 2; i++) {
    const reply = await shop.call('convert', { code, body: { pdf: file } });
    assert.equal(reply.json.personalData, true);
    assert.equal(shop.state.conversions, i, 'it was not saved for later');
  }
  assert.deepEqual(await shop.memory.entries('vb:cache:'), []);
});

/* ---------- students ---------- */

test('a student plan has two codes: the buyer manages it, and the student can only convert', async () => {
  const shop = createShop();
  const { code, studentCode, session } = await shop.buy('student');
  assert.ok(studentCode && studentCode !== code);
  const student = { code: studentCode };
  const { account } = (await view(shop, student)).json;
  assert.deepEqual([account.role, account.canShare, account.contracts[0].canCancel, account.team], ['student', false, false, undefined]);
  assert.equal((await act(shop, student, 'cancel', { contract: session.id })).status, 403);
  assert.equal((await act(shop, student, 'replace-code')).status, 403);
  assert.equal((await shop.call('share', { ...student, body: { worksheet: { title: 'T' } } })).status, 403);
  assert.equal((await convert(shop, { code })).status, 403, 'the buyer\'s code does not use the student\'s sheets');
  assert.equal((await view(shop, { code })).json.account.contracts[0].canCancel, true);
});

test('a student converts one short sheet on each school day, after confirming it has no personal data', async () => {
  const shop = createShop();
  const { studentCode } = await shop.buy('student');
  const student = { code: studentCode };
  const sheet = (pages = 1, extra = { noPersonalData: true }) => convert(shop, student, pages, extra);
  assert.equal((await sheet(1, {})).status, 400);
  assert.equal((await sheet(3)).status, 413);
  const saved = pdf();
  assert.equal((await shop.call('convert', { ...student, body: { pdf: saved, noPersonalData: true } })).status, 200);
  assert.match((await shop.call('convert', { ...student, body: { pdf: saved, noPersonalData: true } })).json.error, /today's sheet/, 'a saved sheet counts too');

  shop.state.time = Date.UTC(2026, 10, 7, 12);
  assert.match((await sheet()).json.error, /Monday to Friday/);
  shop.state.time = Date.UTC(2026, 10, 9, 12);
  shop.state.conversion = () => ({ worksheet: { title: 'Private', sections: [] }, personalData: true });
  const refused = await sheet();
  assert.equal(refused.status, 422);
  assert.doesNotMatch(JSON.stringify(refused.json), /Private/);
});

test('student mode closed: no sale, no conversion, whatever code is used', async () => {
  const shop = createShop();
  const { studentCode } = await shop.buy('student');
  shop.config.studentMode = false;
  assert.match((await convert(shop, { code: studentCode }, 1, { noPersonalData: true })).json.error, /not open yet/);
  assert.ok(!(await shop.call('checkout', { method: 'GET' })).json.plans.includes('student'));
});

/* ---------- branding and sharing ---------- */

test('each plan gets the branding it paid for, decided by the server and not by the request', async () => {
  const shop = createShop();
  const teacher = await shop.buy('teacher');
  const plus = await shop.buy('school-plus', { email: 'plus@example.com' });
  const academy = await shop.buy('academy', { email: 'academy@example.com' });
  assert.equal((await convert(shop, teacher)).json.worksheet.brand, undefined);
  assert.deepEqual((await convert(shop, academy)).json.worksheet.brand, { plain: true, name: '', colour: '' });

  assert.equal((await act(shop, { code: teacher.code }, 'branding', { colour: '#123456' })).status, 400);
  for (const bad of [{ colour: '#ffff00' }, { colour: 'red;x' }, { name: '<script>' }]) {
    assert.equal((await act(shop, { code: plus.code }, 'branding', bad)).status, 400, JSON.stringify(bad));
  }
  const saved = await act(shop, { code: plus.code }, 'branding', { name: 'My School', colour: '#123456' });
  assert.deepEqual(saved.json.account.branding, { name: '', colour: '#123456' }, 'a name is an extra that this plan does not have');
  assert.equal((await shop.call('session', { code: plus.code })).json.account.qrColour, '#123456');

  const worksheet = { title: 'T', sections: [{ type: 'short', items: [{ prompt: 'Q', answers: ['a'] }] }], brand: { plain: true, name: 'Fake' }, aiAssisted: true };
  const shared = await shop.call('share', { code: teacher.code, body: { worksheet } });
  assert.equal(shared.status, 200);
  const [stored] = await shop.memory.entries('vb:link:');
  assert.equal(JSON.parse(stored.value).brand, undefined, 'a teacher plan cannot remove the Vocabloom name');
  assert.equal(JSON.parse(stored.value).aiAssisted, true, 'the AI note travels with the link');
});
