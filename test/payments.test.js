'use strict';
/** Orders, renewals, refunds and disputes, against a fake Stripe and a fake Resend. */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createShop, quietly, DAY, START, SECRET, BUYER, OPERATOR_EMAIL, seconds } = require('../scripts/fake-shop');
const { readConfig, parsePrices } = require('../lib/config');
const { CONSENTS, CONSENTS_BY_BUYER } = require('../lib/legal');
const { PLANS } = require('../lib/plans');
const { addMonths } = require('../lib/dates');
const { verifySignature, encodeForm } = require('../lib/stripe');

const orderBody = (plan, extra) => ({ plan, country: 'IE', consents: CONSENTS_BY_BUYER[PLANS[plan].buyer], ...extra });
const buyPlan = (shop, plan, extra, options) => shop.call('checkout', { body: orderBody(plan, extra), ...options });
const opens = async (shop, code) => (await shop.call('account', { method: 'GET', code })).status === 200;

/* ---------- settings and signature ---------- */

test('the payment settings are empty, and tax and student mode are off, unless they are set', () => {
  const empty = readConfig({});
  assert.equal(empty.stripeSecretKey + empty.stripeWebhookSecret + empty.operatorEmail + empty.codeSecret + empty.portalUrl, '');
  assert.equal(empty.stripeTax || empty.studentMode, false);
  assert.deepEqual(parsePrices('teacher:price_1, credits-200:price_2,bad,school:prod_3'), { teacher: 'price_1', 'credits-200': 'price_2' });
  assert.equal(readConfig({ PUBLIC_URL: 'https://a.test/' }).publicUrl, 'https://a.test');
  assert.equal(readConfig({ STRIPE_PORTAL_URL: 'https://evil.example/' }).portalUrl, '', 'only Stripe\'s own address');
});

test('only a recent, untouched request signed with our secret is accepted', () => {
  const sign = (text, secret = SECRET) => crypto.createHmac('sha256', secret).update(text).digest('hex');
  const t = seconds(START);
  const good = sign(t + '.body');
  assert.equal(verifySignature('body', 't=' + t + ',v1=' + good, SECRET, START), true);
  assert.equal(verifySignature('body', 't=' + t + ',v1=' + sign('x') + ',v1=' + good, SECRET, START), true, 'two secrets during a change');
  assert.equal(verifySignature('body ', 't=' + t + ',v1=' + good, SECRET, START), false, 'changed body');
  assert.equal(verifySignature('body', 't=' + t + ',v0=' + good, SECRET, START), false, 'v0 is ignored');
  assert.equal(verifySignature('body', 't=' + t + ',v1=' + good, SECRET, START + 301000), false, 'too old');
  assert.equal(verifySignature('body', 't=' + t + ',v1=' + good, SECRET, START - 301000), false, 'from the future');
  assert.equal(verifySignature('body', 't=' + t + ',v1=' + sign(t + '.body', ''), '', START), false, 'no secret set');
  for (const header of [null, '', 'v1=' + good, 't=' + t, 't=x,v1=' + good, 't=' + t + ',v1=zz']) {
    assert.equal(verifySignature('body', header, SECRET, START), false, String(header));
  }
});

test('nested values are written the way Stripe reads them, and months never skip', () => {
  assert.equal(decodeURIComponent(encodeForm({ a: [{ b: 1 }], c: { d: true }, e: null }).toString()), 'a[0][b]=1&c[d]=true');
  assert.equal(addMonths(Date.UTC(2026, 10, 28), 12), '2027-11-28');
  assert.equal(addMonths(Date.UTC(2028, 1, 29), 12), '2029-02-28');
});

/* ---------- starting an order ---------- */

test('nothing is on sale while any part of the delivery, or the legal texts, is missing', async () => {
  const onSale = async overrides => (await createShop(overrides).call('checkout', { method: 'GET' })).json.plans;
  assert.deepEqual(await onSale(), Object.keys(PLANS));
  for (const name of ['stripeSecretKey', 'stripeWebhookSecret', 'resendApiKey', 'operatorEmail']) assert.deepEqual(await onSale({ [name]: '' }), [], name);
  assert.deepEqual(await onSale({ codeSecret: 'short' }), []);
  assert.deepEqual(await onSale({ legalTextsReady: false }), []);
  assert.deepEqual(await onSale({ stripePrices: { teacher: 'price_1' } }), ['teacher']);
  assert.ok(!(await onSale({ studentMode: false })).includes('student'), 'student plans stay closed');
  const closed = createShop();
  closed.store.shared = null;
  assert.deepEqual((await closed.call('checkout', { method: 'GET' })).json.plans, [], 'no shared database');
  assert.equal((await buyPlan(closed, 'teacher')).status, 503);
  assert.equal(closed.state.calls.length, 0);
});

test('every confirmation and an EU country are needed, for each kind of buyer', async () => {
  const shop = createShop();
  for (const plan of Object.keys(PLANS)) {
    const needed = CONSENTS_BY_BUYER[PLANS[plan].buyer];
    assert.ok(needed.includes('terms'));
    for (const name of needed) {
      const without = needed.filter(item => item !== name);
      assert.equal((await buyPlan(shop, plan, { consents: without }, { ip: plan + name })).status, 400, plan + ' without ' + name);
    }
  }
  for (const country of ['GB', 'US', 'BR', 'constructor', undefined]) {
    assert.match((await buyPlan(shop, 'teacher', { country }, { ip: 'c' + country })).json.error, /European Union only/);
  }
  for (const plan of ['nope', '__proto__', 5, undefined]) assert.equal((await shop.call('checkout', { body: { plan }, ip: 'p' + plan })).status, 400);
  assert.equal((await shop.call('checkout', { method: 'PUT' })).status, 405);
  assert.equal(shop.state.calls.length, 0);
});

test('the price comes from the settings, the page is in English, and what was confirmed is recorded', async () => {
  const shop = createShop();
  const reply = await buyPlan(shop, 'teacher', { price: 'price_FREE' });
  assert.match(reply.json.url, /^https:\/\/checkout\.stripe\.com\//);
  const { form } = shop.state.calls[0];
  assert.equal(form.get('mode'), 'subscription');
  assert.equal(form.get('line_items[0][price]'), shop.config.stripePrices.teacher);
  assert.equal(form.get('locale'), 'en');
  assert.equal(form.get('billing_address_collection'), 'required');
  assert.equal(form.get('subscription_data[metadata][consents]'), 'terms,start');
  assert.equal(form.get('metadata[consent_at]'), new Date(START).toISOString());
  assert.match(form.get('metadata[terms_version]'), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(form.get('custom_text[submit][message]'), /obligation to pay: €11\.50 now and then each month/);
  assert.equal(form.has('automatic_tax[enabled]'), false);
  assert.equal(form.has('subscription_data[trial_period_days]'), false);

  await buyPlan(shop, 'school');
  const school = shop.state.calls[1].form;
  assert.equal(school.get('mode'), 'payment');
  assert.equal(school.get('invoice_creation[enabled]'), 'true', 'an organisation gets an invoice');
  await buyPlan(shop, 'credits');
  assert.equal(shop.state.calls[2].form.has('invoice_creation[enabled]'), false);

  const taxed = createShop({ stripeTax: true });
  await buyPlan(taxed, 'school');
  assert.equal(taxed.state.calls[0].form.get('automatic_tax[enabled]'), 'true');
});

test('a Stripe failure, a strange address or too many attempts never opens a page', async () => {
  const shop = createShop();
  await quietly(async () => {
    shop.state.failStripe = true;
    assert.equal((await buyPlan(shop, 'teacher')).status, 502);
    shop.state.failStripe = false;
    shop.state.payUrl = 'https://evil.example/';
    for (let i = 0; i < 9; i++) assert.equal((await buyPlan(shop, 'teacher')).status, 502);
  });
  assert.equal((await buyPlan(shop, 'teacher')).status, 429);
});

/* ---------- completed orders ---------- */

test('a paid order creates one customer and sends one complete confirmation, however often it is repeated', async () => {
  const shop = createShop();
  const { session, code, email, customer } = await shop.buy('credits');
  shop.state.time += DAY;
  assert.equal(await shop.send('checkout.session.completed', session), 200);
  assert.equal(shop.state.emails.length, 1);
  assert.ok(await opens(shop, code));

  const record = await customer();
  assert.equal(record.contracts.length, 1);
  assert.equal(record.contracts[0].credits, 50);
  assert.equal(record.contracts[0].paidUntil, '2027-11-02', '12 months from the purchase');
  assert.doesNotMatch(JSON.stringify(record), /example\.com/, 'the address is not stored');

  for (const words of ['16.50 EUR', session.id, '2026-11-02 at 09:00:00 (UTC)', 'within 14 days', 'Withdraw from contract here', '#contract', 'share of the price', CONSENTS.terms, CONSENTS.start, 'does not renew']) {
    assert.ok(email.text.includes(words), 'the confirmation says: ' + words);
  }
  assert.match(Buffer.from(email.attachments[0].content, 'base64').toString(), /Terms/, 'with a copy of the terms');

  shop.state.time = Date.UTC(2027, 10, 3, 1);
  assert.equal(await opens(shop, code), false, 'the pack has expired');
});

test('if the e-mail fails, Stripe repeats, the same code is sent, no time is added, and the operator is told once', async () => {
  const shop = createShop();
  shop.state.failEmail = email => email.to[0] === BUYER;
  const session = shop.order('teacher');
  const log = await quietly(async () => {
    assert.equal(await shop.send('checkout.session.completed', session), 500);
    assert.equal(await shop.send('checkout.session.completed', session), 500);
  });
  assert.doesNotMatch(log, /example\.com|access code/i);
  assert.equal(shop.emailsTo(OPERATOR_EMAIL).length, 1);
  assert.match(shop.emailsTo(OPERATOR_EMAIL)[0].text, /could not be handled/);

  shop.state.failEmail = () => false;
  shop.state.time += DAY;
  assert.equal(await shop.send('checkout.session.completed', session), 200);
  const { customerKey } = await shop.memory.getJson('vb:order:' + session.id);
  const code = shop.emailsTo(BUYER)[0].text.match(/access code: (\S+)/)[1];
  assert.ok(await opens(shop, code));
  assert.equal((await shop.memory.getJson(customerKey)).contracts[0].createdAt, new Date(START).toISOString());
});

test('unpaid orders and other products are ignored, a late payment is delivered, and forged events change nothing', async () => {
  const shop = createShop();
  const session = shop.order('school');
  assert.equal(await shop.send('checkout.session.completed', { ...session, payment_status: 'unpaid' }), 200);
  assert.equal(await shop.send('checkout.session.completed', { ...session, metadata: {} }), 200);
  assert.equal(await shop.send('checkout.session.completed', session, { secret: 'wrong' }), 400);
  assert.equal(await shop.send('checkout.session.completed', session, { at: START - DAY }), 400);
  assert.equal((await shop.post(new Request('https://example.test/', { method: 'POST', body: '{}' }))).status, 400);
  assert.equal(shop.state.emails.length, 0);
  assert.equal(await shop.send('checkout.session.async_payment_succeeded', session), 200);
  assert.match(shop.emailsTo(BUYER)[0].text, /consumer right to withdraw does not apply/);
});

test('without the shared database, or while it fails, no code is sent and Stripe repeats later', async () => {
  const shop = createShop();
  const session = shop.order('school');
  const { shared } = shop.store;
  shop.store.shared = null;
  assert.equal(await shop.send('checkout.session.completed', session), 503);
  shop.store.shared = { ...shared, putJson: async () => { throw new Error('down'); } };
  await quietly(async () => assert.equal(await shop.send('checkout.session.completed', session), 500));
  assert.equal(shop.emailsTo(BUYER).length, 0);
  shop.store.shared = shared;
  assert.equal(await shop.send('checkout.session.completed', session), 200);
  assert.equal(shop.emailsTo(BUYER).length, 1);
});

test('a billing address outside the EU closes the order: nothing renews, and the refund is asked for', async () => {
  for (const country of ['GB', 'US', null]) {
    const shop = createShop();
    const { session, code, status } = await shop.buy('teacher', { country });
    assert.equal(status, 200);
    assert.equal(code, null);
    assert.equal(shop.state.subscriptions[session.subscription].status, 'canceled');
    assert.match(shop.emailsTo(BUYER)[0].text, /European Union only[\s\S]*We will refund/);
    assert.match(shop.emailsTo(OPERATOR_EMAIL)[0].text, /Refund it in full/);
    // Stripe's events about the closed order are not errors.
    assert.equal(await shop.send('customer.subscription.deleted', { id: session.subscription }), 200);
    assert.equal(await shop.send('checkout.session.completed', session), 200);
    assert.equal(shop.emailsTo(BUYER).length, 1);
  }
});

/* ---------- buying more ---------- */

test('a logged-in customer adds a pack to the same account: same code, separate balance and end date', async () => {
  const shop = createShop();
  const first = await shop.buy('teacher');
  const reply = await buyPlan(shop, 'credits', {}, { token: (await shop.call('session', { code: first.code })).json.token });
  assert.equal(reply.status, 200);
  const customer = shop.state.calls.at(-1).form.get('metadata[customer]');
  assert.equal('vb:customer:' + customer, first.key);

  const second = await shop.buy('credits', { customer, email: 'another@example.com' });
  assert.equal(second.key, first.key);
  assert.equal(second.code, null, 'no second code');
  assert.match(second.email.text, /added to your account/);
  const { account } = (await shop.call('account', { method: 'GET', code: first.code })).json;
  assert.deepEqual(account.contracts.map(item => [item.plan, item.balance.left]), [['teacher', 30], ['credits', 50]]);
});

test('nobody can pay twice for the same thing, and only the owner can add a plan', async () => {
  const shop = createShop();
  const teacher = await shop.buy('teacher');
  const school = await shop.buy('school', { email: 'school@example.com' });
  const tokenOf = async code => (await shop.call('session', { code })).json.token;
  const teacherToken = await tokenOf(teacher.code);
  const schoolToken = await tokenOf(school.code);

  assert.match((await buyPlan(shop, 'teacher', {}, { token: teacherToken })).json.error, /already have/);
  await shop.call('account', { code: teacher.code, body: { action: 'cancel', contract: teacher.session.id } });
  assert.match((await buyPlan(shop, 'teacher', {}, { token: teacherToken })).json.error, /renewal on again/);
  assert.match((await buyPlan(shop, 'school-plus', {}, { token: schoolToken })).json.error, /another school plan/);
  assert.match((await buyPlan(shop, 'teacher', { trial: true, email: 'a@b.ie' }, { token: schoolToken })).json.error, /new customers/);

  const { code } = (await shop.call('team', { code: school.code, body: { role: 'teacher', label: 'Room 4' } })).json;
  assert.equal((await buyPlan(shop, 'credits', {}, { token: await tokenOf(code) })).status, 403);
  assert.equal((await buyPlan(shop, 'credits', {}, { token: 'made-up' })).status, 401, 'a wrong login never becomes a new account');
});

test('the same school plan bought again adds 12 months to the time that is left', async () => {
  const shop = createShop();
  const first = await shop.buy('school');
  shop.state.time += 300 * DAY;
  await shop.buy('school', { id: 'cs_test_again', customer: first.key.slice('vb:customer:'.length) });
  assert.deepEqual((await first.customer()).contracts.map(item => item.paidUntil), ['2027-11-02', '2028-11-02']);
});

/* ---------- renewals ---------- */

test('a paid renewal extends access, in the old and the new invoice form; repeats and old invoices do not', async () => {
  const shop = createShop();
  const { session, customer, code } = await shop.buy('teacher');
  const paidUntil = async () => (await customer()).contracts[0].paidUntil;
  assert.equal(await paidUntil(), '2026-12-02');

  const january = shop.invoice(session.subscription, Date.UTC(2027, 0, 2));
  await shop.send('invoice.paid', january);
  await shop.send('invoice.paid', january);
  await shop.send('invoice.paid', shop.invoice(session.subscription, Date.UTC(2026, 11, 2)));
  assert.equal(await paidUntil(), '2027-01-02');
  await shop.send('invoice.paid', shop.invoice(null, Date.UTC(2027, 1, 2), { parent: undefined, subscription: session.subscription }));
  assert.equal(await paidUntil(), '2027-02-02');

  shop.state.time = Date.UTC(2027, 1, 4, 20);
  assert.ok(await opens(shop, code), 'two days for Stripe to take the payment');
  shop.state.time = Date.UTC(2027, 1, 5, 1);
  assert.equal(await opens(shop, code), false, 'a renewal that is not paid ends the access');
});

test('a customer who renews for years stays linked, with their team codes and their order', async () => {
  const shop = createShop();
  const { session, code } = await shop.buy('student');
  for (let month = 11; month < 11 + 40; month++) {
    shop.state.time = Date.UTC(2026, month, 2) - DAY;
    assert.equal(await shop.send('invoice.paid', shop.invoice(session.subscription, Date.UTC(2026, month + 1, 2))), 200);
  }
  const { account } = (await shop.call('account', { method: 'GET', code })).json;
  assert.equal(account.team.members.length, 1);
  assert.ok(await shop.memory.getJson('vb:order:' + session.id), 'the order can still be found, for a lost code or a data request');
});

test('a payment for an account that was already deleted is reported, not lost', async () => {
  const shop = createShop();
  const { session } = await shop.buy('teacher');
  shop.state.time = Date.UTC(2027, 1, 20);
  assert.equal(await shop.send('invoice.paid', shop.invoice(session.subscription, Date.UTC(2027, 2, 2))), 200);
  assert.match(shop.emailsTo(OPERATOR_EMAIL)[0].text, /already deleted[\s\S]*refund the invoice/);
});

test('if the database fails while a student order is saved, a repeat still makes both codes work', async () => {
  const shop = createShop();
  const session = shop.order('student');
  const { putJson } = shop.store.shared;
  for (let failAt = 1; failAt <= 5; failAt += 1) {
    let writes = 0;
    shop.store.shared.putJson = async (...args) => {
      writes += 1;
      if (writes === failAt) throw new Error('down');
      return putJson(...args);
    };
    await quietly(async () => { await shop.send('checkout.session.completed', session); });
  }
  shop.store.shared.putJson = putJson;
  assert.equal(await shop.send('checkout.session.completed', session), 200);
  const { text } = shop.emailsTo(BUYER)[0];
  assert.ok(await opens(shop, text.match(/Your access code: (\S+)/)[1]));
  assert.ok(await opens(shop, text.match(/student’s code: (\S+)/)[1]));
});

test('an invoice that arrives before its order is repeated without an alert; someone else\'s is ignored', async () => {
  const shop = createShop();
  const session = shop.order('teacher');
  await quietly(async () => assert.equal(await shop.send('invoice.paid', shop.invoice(session.subscription, Date.UTC(2026, 11, 2))), 500));
  assert.equal(shop.state.emails.length, 0);
  await shop.send('checkout.session.completed', session);
  assert.equal(await shop.send('invoice.paid', shop.invoice(session.subscription, Date.UTC(2026, 11, 2))), 200);

  shop.state.subscriptions.sub_other = { id: 'sub_other', status: 'active', metadata: {} };
  assert.equal(await shop.send('invoice.paid', shop.invoice('sub_other', Date.UTC(2027, 5, 1))), 200);
  assert.equal(await shop.send('customer.subscription.deleted', { id: 'sub_other' }), 200);
  assert.equal(await shop.send('invoice.upcoming', { subscription: 'sub_other', period_end: 1, amount_due: 5, currency: 'eur' }), 200);
});

test('each renewal is announced once, with the price, the date and how to stop it; a stopped one is not', async () => {
  const shop = createShop();
  const { session, code } = await shop.buy('teacher');
  const upcoming = { subscription: session.subscription, next_payment_attempt: seconds(Date.UTC(2026, 11, 2)), amount_due: 1150, currency: 'eur' };
  await shop.send('invoice.upcoming', upcoming);
  shop.state.time += 2 * DAY;
  await shop.send('invoice.upcoming', upcoming);
  const reminders = shop.emailsTo(BUYER).filter(email => /renews on 2026-12-02/.test(email.subject));
  assert.equal(reminders.length, 1);
  assert.match(reminders[0].text, /11\.50 EUR[\s\S]*Terminate the contract here/);

  await shop.call('account', { code, body: { action: 'cancel', contract: session.id } });
  await shop.send('invoice.upcoming', { ...upcoming, next_payment_attempt: seconds(Date.UTC(2027, 0, 2)) });
  assert.equal(shop.emailsTo(BUYER).length, 2, 'the confirmation and one reminder');
});

/* ---------- the free trial ---------- */

test('the trial asks for a card and an address, charges nothing, and is confirmed with its end date', async () => {
  const shop = createShop();
  assert.equal((await buyPlan(shop, 'teacher', { trial: true })).status, 400, 'an address is needed');
  assert.equal((await buyPlan(shop, 'credits', { trial: true, email: 'a@b.ie' })).status, 400, 'packs have no trial');
  assert.equal((await buyPlan(shop, 'teacher', { trial: true, email: BUYER })).status, 200);
  const { form } = shop.state.calls[0];
  assert.equal(form.get('subscription_data[trial_period_days]'), '7');
  assert.equal(form.get('customer_email'), BUYER);
  assert.equal(form.has('payment_method_collection'), false, 'Stripe asks for a card unless told not to');
  assert.match(form.get('custom_text[submit][message]'), /Nothing is charged today\. After 7 days/);

  const { email, customer } = await shop.buy('teacher', { trial: true });
  assert.match(email.text, /free trial ends on 2026-11-09\. Nothing is charged before then[\s\S]*€11\.50 each month/);
  assert.equal((await customer()).contracts[0].trialUntil, '2026-11-09');
});

test('the trial ends with a reminder, and the first payment starts the plan with a full balance', async () => {
  const shop = createShop();
  const { session, code, customer } = await shop.buy('teacher', { trial: true });
  const subscription = shop.state.subscriptions[session.subscription];
  await shop.send('invoice.paid', shop.invoice(session.subscription, Date.UTC(2026, 10, 9, 9), { billing_reason: 'subscription_create' }));
  assert.ok((await customer()).contracts[0].trialUntil, 'the free invoice of the trial does not start the plan');
  await shop.send('invoice.upcoming', { subscription: session.subscription, period_end: subscription.trial_end, amount_due: 1150, currency: 'eur' });
  await shop.send('customer.subscription.trial_will_end', subscription);
  await shop.send('customer.subscription.trial_will_end', subscription);
  assert.deepEqual(shop.emailsTo(BUYER).slice(1).map(email => email.subject), ['Your Vocabloom trial ends on 2026-11-09']);

  subscription.status = 'active';
  await shop.send('invoice.paid', shop.invoice(session.subscription, Date.UTC(2026, 11, 9, 9)));
  const { account } = (await shop.call('account', { method: 'GET', code })).json;
  assert.equal(account.contracts[0].trial, false);
  assert.deepEqual([account.contracts[0].balance.unit, account.contracts[0].balance.left], ['conversions', 30]);
});

test('one trial per address and per card, even when two are started at the same time', async () => {
  const shop = createShop();
  await shop.buy('teacher', { trial: true });
  assert.equal((await buyPlan(shop, 'teacher', { trial: true, email: 'BUYER+again@example.com' })).status, 409, 'the same address, written differently');

  for (const [id, options] of Object.entries({ cs_test_sameaddress: { email: BUYER, card: 'card-2' }, cs_test_samecard: { email: 'new@example.com', card: 'card-1' } })) {
    const second = await shop.buy('teacher', { id, trial: true, ...options });
    assert.equal(second.code, null, id);
    assert.equal(shop.state.subscriptions[second.session.subscription].status, 'canceled', id);
    assert.match(second.email.text, /already been used[\s\S]*You have not been charged/);
  }
  assert.equal(shop.emailsTo(OPERATOR_EMAIL).length, 0, 'nothing to refund');

  const race = createShop();
  const sessions = [race.order('teacher', { id: 'cs_test_one', trial: true }), race.order('teacher', { id: 'cs_test_two', trial: true })];
  await Promise.all(sessions.map(session => race.send('checkout.session.completed', session)));
  assert.equal(Object.values(race.state.subscriptions).filter(item => item.status === 'trialing').length, 1);
});

/* ---------- refunds and disputes made in Stripe ---------- */

test('a full refund ends what it paid for, and nothing else', async () => {
  const shop = createShop();
  const pack = await shop.buy('credits');
  assert.equal(await shop.send('charge.refunded', { refunded: false, payment_intent: pack.session.payment_intent }), 200);
  assert.ok(await opens(shop, pack.code), 'a partial refund keeps the access');
  assert.equal(await shop.send('charge.refunded', { refunded: true, payment_intent: 'pi_unknown' }), 200);
  assert.equal(await shop.send('charge.refunded', { refunded: true, payment_intent: pack.session.payment_intent }), 200);
  assert.equal(await opens(shop, pack.code), false);

  const { session, code } = await shop.buy('teacher', { email: 'teacher@example.com' });
  shop.state.invoices.in_old = shop.invoice(session.subscription, Date.UTC(2026, 11, 2), { id: 'in_old' });
  shop.state.invoices.in_new = shop.invoice(session.subscription, Date.UTC(2027, 0, 2), { id: 'in_new' });
  shop.state.invoiceOf = { pi_old: 'in_old', pi_new: 'in_new' };
  await shop.send('invoice.paid', shop.state.invoices.in_new);
  await shop.send('charge.refunded', { refunded: true, payment_intent: 'pi_old' });
  assert.ok(await opens(shop, code), 'a refund of an older month keeps the current one');
  await shop.send('charge.refunded', { refunded: true, payment_intent: 'pi_new' });
  assert.equal(await opens(shop, code), false);
  assert.equal(shop.state.subscriptions[session.subscription].status, 'canceled');
});

test('a dispute pauses the access until it is won, whatever order the events arrive in', async () => {
  const shop = createShop();
  const { session, code } = await shop.buy('credits');
  const dispute = async (status, type = 'charge.dispute.updated') => {
    shop.state.disputes.dp_1 = { id: 'dp_1', status, payment_intent: session.payment_intent };
    assert.equal(await shop.send(type, { id: 'dp_1', status: 'needs_response' }), 200);
  };
  await dispute('warning_needs_response', 'charge.dispute.created');
  assert.ok(await opens(shop, code), 'a question from the bank does not pause anything');
  await dispute('needs_response', 'charge.dispute.created');
  assert.equal(await opens(shop, code), false);
  assert.match(shop.emailsTo(OPERATOR_EMAIL).at(-1).text, /disputed \(needs_response\)/);
  await dispute('won', 'charge.dispute.closed');
  assert.ok(await opens(shop, code));
  await dispute('won', 'charge.dispute.created');
  assert.ok(await opens(shop, code), 'a late event cannot pause it again');
  await dispute('lost', 'charge.dispute.closed');
  assert.equal(await opens(shop, code), false);
});
