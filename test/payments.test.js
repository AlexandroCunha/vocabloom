'use strict';
/** Payments against a fake Stripe and a fake Resend: no network and no real key. */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createMemoryBackend } = require('../lib/store');
const { readConfig, parsePrices } = require('../lib/config');
const { PLANS } = require('../lib/plans');
const { findCustomer } = require('../lib/customers');
const { verifySignature, encodeForm } = require('../lib/stripe');
const { addMonths } = require('../lib/payments');
const { createHandler: createCheckoutHandler } = require('../api/checkout');
const { createHandler: createAccountHandler } = require('../api/account');
const { createPost } = require('../api/stripe-webhook');

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 10, 28, 12);
const SECRET = 'test-webhook-secret';
const BUYER = 'buyer@example.com';
const seconds = ms => Math.floor(ms / 1000);

const CONFIG = {
  ...readConfig({}),
  requireCode: true,
  stripeSecretKey: 'test-key',
  stripeWebhookSecret: SECRET,
  stripePrices: parsePrices('teacher:price_T,credits:price_C,credits-200:price_D,school:price_S,student:price_X,academy:price_A'),
  resendApiKey: 'test-resend',
  operatorEmail: 'operator@example.com',
  publicUrl: 'https://example.test'
};

/** One shop: a shared store, a clock, a fake Stripe and Resend, and the three endpoints. */
function shop(overrides = {}) {
  const state = { time: START, calls: [], emails: [], failEmail: false, failStripe: false, sessions: {}, subscriptions: {} };
  const now = () => state.time;
  const memory = createMemoryBackend(now);
  const store = { ...memory, shared: memory };
  const config = { ...CONFIG, ...overrides };
  const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });

  async function fetch(url, options) {
    if (url === 'https://api.resend.com/emails') {
      if (state.failEmail) return answer(500, {});
      state.emails.push({ ...JSON.parse(options.body), key: options.headers['idempotency-key'] });
      return answer(200, { id: 'e1' });
    }
    const path = url.replace('https://api.stripe.com/v1', '');
    state.calls.push({ method: options.method, path, form: new URLSearchParams(options.body || '') });
    if (state.failStripe) return answer(500, {});
    if (path === '/checkout/sessions') return answer(200, { url: state.payUrl || 'https://checkout.stripe.com/c/pay/cs_test_1' });
    if (path.startsWith('/checkout/sessions/')) return answer(200, state.sessions[path.split('/')[3]]);
    const subscription = state.subscriptions[path.split('/')[2]];
    if (!subscription) return answer(404, {});
    if (options.method === 'DELETE') subscription.status = 'canceled';
    if (options.method === 'POST') subscription.cancel_at_period_end = true;
    return answer(200, subscription);
  }

  const post = createPost({ store, config, fetch, now });
  async function send(type, object, { secret = SECRET, at = state.time } = {}) {
    const payload = JSON.stringify({ id: 'evt_1', type, data: { object } });
    const signature = crypto.createHmac('sha256', secret).update(seconds(at) + '.' + payload).digest('hex');
    const response = await post(new Request('https://example.test/api/stripe-webhook', {
      method: 'POST', body: payload, headers: { 'stripe-signature': 't=' + seconds(at) + ',v1=' + signature }
    }));
    return response.status;
  }

  async function call(handler, { method = 'GET', code, body }) {
    const res = { statusCode: 200, setHeader() {}, end(text) { this.body = text; } };
    await handler({ method, headers: code ? { 'x-access-code': code } : {}, body, socket: { remoteAddress: '10.9.0.1' } }, res);
    return { status: res.statusCode, json: JSON.parse(res.body) };
  }
  const checkoutHandler = createCheckoutHandler({ store, config, fetch });
  const accountHandler = createAccountHandler({ store, config, fetch, now });

  /** A paid order for a plan, as Stripe describes it. */
  function order(plan, id = 'cs_test_' + plan.replace('-', '')) {
    const renews = Boolean(PLANS[plan].autoRenew);
    const session = {
      id, created: seconds(START), payment_status: 'paid', amount_total: 1150, currency: 'eur',
      metadata: { app: 'vocabloom', plan }, customer_details: { email: BUYER }, subscription: renews ? 'sub_1' : null
    };
    state.sessions[id] = session;
    if (renews) {
      state.subscriptions.sub_1 = {
        id: 'sub_1', status: 'active', metadata: { app: 'vocabloom', plan }, cancel_at_period_end: false,
        items: { data: [{ current_period_end: seconds(Date.UTC(2026, 11, 28, 12)) }] }
      };
    }
    return session;
  }
  const invoice = (end, extra = {}) => ({
    id: 'in_1', billing_reason: 'subscription_cycle',
    parent: { subscription_details: { subscription: 'sub_1' } },
    lines: { data: [{ period: { end: seconds(end) } }] }, ...extra
  });
  const codeIn = email => email.text.match(/access code: (\S+)/)[1];

  return {
    state, store, send, order, invoice, codeIn, post,
    buyerEmails: () => state.emails.filter(email => email.to[0] === BUYER),
    checkout: options => call(checkoutHandler, options),
    account: options => call(accountHandler, options),
    customer: code => findCustomer(memory, code, state.time)
  };
}

/** Runs something that logs on purpose, and returns what was logged. */
async function quietly(run) {
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args.join(' '));
  try { await run(); } finally { console.error = original; }
  return lines.join('\n');
}

/* ---------- settings and signature ---------- */

test('the payment settings are empty, and tax is off, unless they are set', () => {
  const empty = readConfig({});
  assert.equal(empty.stripeSecretKey + empty.stripeWebhookSecret + empty.operatorEmail, '');
  assert.equal(empty.stripeTax, false);
  assert.deepEqual(empty.stripePrices, {});
  assert.deepEqual(parsePrices('teacher:price_1, credits-200:price_2,bad,school:prod_3'), { teacher: 'price_1', 'credits-200': 'price_2' });
  assert.equal(readConfig({ PUBLIC_URL: 'https://a.test/' }).publicUrl, 'https://a.test');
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

test('nested values are written the way Stripe reads them', () => {
  assert.equal(decodeURIComponent(encodeForm({ a: [{ b: 1 }], c: { d: true }, e: null }).toString()), 'a[0][b]=1&c[d]=true');
});

test('a month or a year later never skips into another month', () => {
  assert.equal(addMonths(Date.UTC(2026, 10, 28), 12), '2027-11-28');
  assert.equal(addMonths(Date.UTC(2028, 1, 29), 12), '2029-02-28');
});

/* ---------- checkout ---------- */

test('only plans that can be delivered are on sale, even when every plan has a price', async () => {
  const { checkout } = shop();
  assert.deepEqual((await checkout({})).json.plans, ['teacher', 'credits', 'credits-200', 'school']);
  for (const plan of ['student', 'academy']) assert.equal((await checkout({ method: 'POST', body: { plan } })).status, 503, plan);
  for (const plan of ['nope', '__proto__', 5, undefined]) assert.equal((await checkout({ method: 'POST', body: { plan } })).status, 400);
  assert.equal((await checkout({ method: 'PUT' })).status, 405);
});

test('nothing is on sale while any part of the delivery is missing', async () => {
  for (const missing of ['stripeSecretKey', 'stripeWebhookSecret', 'resendApiKey', 'operatorEmail']) {
    assert.deepEqual((await shop({ [missing]: '' }).checkout({})).json.plans, [], missing);
  }
  const closed = shop();
  closed.store.shared = null;
  assert.deepEqual((await closed.checkout({})).json.plans, [], 'no shared database');
  assert.equal(closed.state.calls.length, 0);
});

test('the price comes from the settings, and tax is only used when it is switched on', async () => {
  const { checkout, state } = shop();
  const reply = await checkout({ method: 'POST', body: { plan: 'teacher', price: 'price_FREE' } });
  assert.match(reply.json.url, /^https:\/\/checkout\.stripe\.com\//);
  const form = state.calls[0].form;
  assert.equal(form.get('mode'), 'subscription');
  assert.equal(form.get('line_items[0][price]'), 'price_T');
  assert.equal(form.get('subscription_data[metadata][app]'), 'vocabloom');
  assert.equal(form.has('automatic_tax[enabled]'), false);

  const taxed = shop({ stripeTax: true });
  await taxed.checkout({ method: 'POST', body: { plan: 'school' } });
  assert.equal(taxed.state.calls[0].form.get('mode'), 'payment');
  assert.equal(taxed.state.calls[0].form.get('automatic_tax[enabled]'), 'true');
});

test('a Stripe failure, a strange address or too many attempts never opens a page', async () => {
  const { checkout, state } = shop();
  await quietly(async () => {
    state.failStripe = true;
    assert.equal((await checkout({ method: 'POST', body: { plan: 'teacher' } })).status, 502);
    state.failStripe = false;
    state.payUrl = 'https://evil.example/';
    assert.equal((await checkout({ method: 'POST', body: { plan: 'teacher' } })).status, 502);
    for (let i = 0; i < 8; i++) await checkout({ method: 'POST', body: { plan: 'teacher' } });
  });
  assert.equal((await checkout({ method: 'POST', body: { plan: 'teacher' } })).status, 429);
});

/* ---------- orders ---------- */

test('a paid order creates one customer and e-mails one code, however often Stripe repeats it', async () => {
  const s = shop();
  const order = s.order('credits');
  assert.equal(await s.send('checkout.session.completed', order), 200);
  s.state.time += DAY;
  assert.equal(await s.send('checkout.session.completed', order), 200);
  assert.equal(s.state.emails.length, 1);

  const customer = await s.customer(s.codeIn(s.state.emails[0]));
  assert.equal(customer.plan, 'credits');
  assert.equal(customer.credits, 50);
  assert.equal(customer.validUntil, '2027-11-28', '12 months from the purchase');
  assert.doesNotMatch(JSON.stringify(customer), /example\.com/, 'the address is not stored');
  s.state.time = Date.UTC(2027, 10, 29, 1);
  assert.equal(await s.customer(s.codeIn(s.state.emails[0])), null, 'the pack has expired');
});

test('if the e-mail fails, Stripe is asked to repeat, and the same code is sent', async () => {
  const s = shop();
  const order = s.order('teacher');
  s.state.failEmail = true;
  const log = await quietly(async () => assert.equal(await s.send('checkout.session.completed', order), 500));
  assert.doesNotMatch(log, /example\.com|access code/);
  s.state.failEmail = false;
  s.state.time += DAY;
  assert.equal(await s.send('checkout.session.completed', order), 200);
  const [email] = s.state.emails;
  assert.equal((await s.customer(s.codeIn(email))).createdAt, new Date(START).toISOString(), 'a retry adds no time');
  assert.match(email.text, /11\.50 EUR/);
  assert.match(email.text, /withdraw within 14 days/);
  assert.match(email.text, /renews every month/);
});

test('an order that is unpaid, or belongs to something else, gives no access; a late payment does', async () => {
  const s = shop();
  const order = s.order('school');
  assert.equal(await s.send('checkout.session.completed', { ...order, payment_status: 'unpaid' }), 200);
  assert.equal(await s.send('checkout.session.completed', { ...order, metadata: {} }), 200);
  assert.equal(s.state.emails.length, 0);
  assert.equal(await s.send('checkout.session.async_payment_succeeded', order), 200);
  assert.equal(s.state.emails.length, 1);
});

test('a forged, replayed or badly signed event changes nothing', async () => {
  const s = shop();
  const order = s.order('school');
  assert.equal(await s.send('checkout.session.completed', order, { secret: 'wrong' }), 400);
  assert.equal(await s.send('checkout.session.completed', order, { at: START - DAY }), 400);
  assert.equal((await s.post(new Request('https://example.test/', { method: 'POST', body: '{}' }))).status, 400);
  assert.equal(s.state.emails.length, 0);
});

test('without the shared database, or while it fails, nothing is kept in memory and Stripe repeats later', async () => {
  const s = shop();
  const order = s.order('school');
  const shared = s.store.shared;
  s.store.shared = null;
  assert.equal(await s.send('checkout.session.completed', order), 503);
  s.store.shared = { ...shared, putJson: async () => { throw new Error('down'); } };
  await quietly(async () => assert.equal(await s.send('checkout.session.completed', order), 500));
  assert.equal(s.state.emails.length, 0, 'no code is sent for an order that was not saved');
  s.store.shared = shared;
  assert.equal(await s.send('checkout.session.completed', order), 200);
  assert.equal(s.state.emails.length, 1);
});

/* ---------- renewals ---------- */

async function subscriber() {
  const s = shop();
  await s.send('checkout.session.completed', s.order('teacher'));
  return { s, code: s.codeIn(s.state.emails[0]) };
}

test('a paid renewal extends access, in the old and the new invoice form; repeats and old invoices do not', async () => {
  const { s, code } = await subscriber();
  assert.equal((await s.customer(code)).paidUntil, '2026-12-28');
  assert.equal((await s.customer(code)).validUntil, '2026-12-30', 'two days for Stripe to take the payment');

  const january = s.invoice(Date.UTC(2027, 0, 28));
  await s.send('invoice.paid', january);
  await s.send('invoice.paid', january);
  await s.send('invoice.paid', s.invoice(Date.UTC(2026, 11, 28)));
  assert.equal((await s.customer(code)).paidUntil, '2027-01-28');
  await s.send('invoice.paid', s.invoice(Date.UTC(2027, 1, 28), { parent: undefined, subscription: 'sub_1' }));
  assert.equal((await s.customer(code)).paidUntil, '2027-02-28');
});

test('a customer who renews for years stays linked to the subscription', async () => {
  const { s, code } = await subscriber();
  for (let month = 12; month < 12 + 40; month++) {
    s.state.time = Date.UTC(2026, month, 28) - DAY;
    assert.equal(await s.send('invoice.paid', s.invoice(Date.UTC(2026, month + 1, 28))), 200);
  }
  assert.ok(await s.customer(code));
});

test('access ends when a renewal is not paid', async () => {
  const { s, code } = await subscriber();
  s.state.time = Date.UTC(2026, 11, 31, 1);
  assert.equal(await s.customer(code), null);
});

test('an invoice that arrives before its order is repeated later; someone else\'s is ignored', async () => {
  const s = shop();
  const order = s.order('teacher');
  await quietly(async () => assert.equal(await s.send('invoice.paid', s.invoice(Date.UTC(2026, 11, 28))), 500));
  await s.send('checkout.session.completed', order);
  assert.equal(await s.send('invoice.paid', s.invoice(Date.UTC(2026, 11, 28))), 200);

  s.state.subscriptions.sub_other = { id: 'sub_other', status: 'active', metadata: {} };
  assert.equal(await s.send('invoice.paid', s.invoice(Date.UTC(2027, 5, 1), { parent: undefined, subscription: 'sub_other' })), 200);
  assert.equal(await s.send('customer.subscription.deleted', { id: 'sub_other' }), 200);
});

/* ---------- cancelling and withdrawing ---------- */

test('cancelling stops the renewal in Stripe and keeps the whole period that was paid for', async () => {
  const { s, code } = await subscriber();
  const reply = await s.account({ method: 'POST', code, body: { action: 'cancel' } });
  assert.equal(reply.json.account.validUntil, '2026-12-28', 'not the end of November');
  assert.equal(s.state.subscriptions.sub_1.cancel_at_period_end, true);
  assert.equal(await s.send('customer.subscription.updated', { id: 'sub_1' }), 200);
  assert.equal((await s.customer(code)).validUntil, '2026-12-28');
});

test('if Stripe cannot stop the renewal, the customer is told and nothing changes', async () => {
  const { s, code } = await subscriber();
  s.state.failStripe = true;
  const log = await quietly(async () => {
    assert.equal((await s.account({ method: 'POST', code, body: { action: 'cancel' } })).status, 502);
  });
  assert.match(log, /could not be stopped/);
  assert.equal((await s.customer(code)).cancelledAt, undefined);
});

test('stopping and restarting a renewal in the Stripe dashboard is followed', async () => {
  const { s, code } = await subscriber();
  s.state.subscriptions.sub_1.cancel_at_period_end = true;
  await s.send('customer.subscription.updated', { id: 'sub_1' });
  assert.ok((await s.customer(code)).cancelledAt);
  s.state.subscriptions.sub_1.cancel_at_period_end = false;
  await s.send('customer.subscription.updated', { id: 'sub_1' });
  assert.equal((await s.customer(code)).cancelledAt, undefined);
  assert.equal((await s.customer(code)).validUntil, '2026-12-30');
});

test('withdrawing ends access and the subscription, confirms it, and asks the operator for the refund', async () => {
  const { s, code } = await subscriber();
  assert.equal((await s.account({ method: 'POST', code, body: { action: 'withdraw' } })).status, 200);
  assert.equal(await s.customer(code), null);
  assert.equal(s.state.subscriptions.sub_1.status, 'canceled');
  assert.match(s.buyerEmails()[1].text, /withdrawal from this contract on 2026-11-28/);
  const notice = s.state.emails.find(email => email.to[0] === 'operator@example.com');
  assert.match(notice.text, /cs_test_teacher/);
  assert.doesNotMatch(notice.text, /buyer@/);
  assert.equal(s.state.calls.some(call => call.path.includes('refund')), false, 'money is never sent automatically');

  // Stripe's own events about it, and a repeat of the order, must not bring the access back.
  await s.send('customer.subscription.deleted', { id: 'sub_1' });
  await s.send('checkout.session.completed', s.state.sessions.cs_test_teacher);
  assert.equal(await s.customer(code), null);
});

test('a withdrawal counts even if Stripe fails, and a later payment is stopped and reported', async () => {
  const { s, code } = await subscriber();
  s.state.failStripe = true;
  await quietly(async () => {
    assert.equal((await s.account({ method: 'POST', code, body: { action: 'withdraw' } })).status, 200);
  });
  assert.equal(await s.customer(code), null);
  assert.match(s.state.emails.at(-1).text, /by hand: stop the subscription; confirm it to the customer/);

  s.state.failStripe = false;
  assert.equal(await s.send('invoice.paid', s.invoice(Date.UTC(2027, 0, 28))), 200);
  assert.equal(s.state.subscriptions.sub_1.status, 'canceled');
  assert.match(s.state.emails.at(-1).text, /paid after the customer withdrew/);
  assert.equal(await s.customer(code), null);
});
