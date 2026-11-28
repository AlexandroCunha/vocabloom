'use strict';
/**
 * A whole shop for the tests: a shared store, a clock, a fake Stripe, a fake Resend and every endpoint.
 * There is no network and there are no real keys.
 */
const crypto = require('node:crypto');
const { createMemoryBackend } = require('../lib/store');
const { readConfig, parsePrices } = require('../lib/config');
const { CONSENTS_BY_BUYER } = require('../lib/legal');
const { PLANS } = require('../lib/plans');

const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 10, 2, 9);   // Monday 2 November 2026, 09:00
const SECRET = 'test-webhook-secret';
const BUYER = 'buyer@example.com';
const OPERATOR_EMAIL = 'operator@example.com';
const seconds = ms => Math.floor(ms / 1000);

const CONFIG = Object.freeze({
  ...readConfig({ ACCESS_CODES: 'anna:anna-long-code', ANTHROPIC_API_KEY: 'test-ai-key', RATE_LIMIT_SECRET: 'test-limit-secret' }),
  legalTextsReady: true,
  studentMode: true,
  stripeSecretKey: 'test-key',
  stripeWebhookSecret: SECRET,
  codeSecret: 'a-test-secret-with-more-than-32-characters',
  stripePrices: parsePrices(Object.keys(PLANS).map((plan, i) => plan + ':price_' + i).join(',')),
  resendApiKey: 'test-resend',
  operatorEmail: OPERATOR_EMAIL,
  portalUrl: 'https://billing.stripe.com/p/login/test',
  publicUrl: 'https://example.test'
});

function createShop(overrides = {}) {
  const state = {
    time: START, calls: [], emails: [], failEmail: () => false, failStripe: false, payUrl: 'https://checkout.stripe.com/c/pay/cs_test',
    sessions: {}, subscriptions: {}, invoices: {}, invoiceOf: {}, disputes: {}, cards: {}, conversions: 0, conversion: null
  };
  const now = () => state.time;
  const memory = createMemoryBackend(now);
  const store = { ...memory, shared: memory };
  const config = { ...CONFIG, ...overrides };
  const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });

  function stripeReply(method, path, form) {
    const [, kind, id] = path.split('/');
    if (kind === 'checkout') {
      const sessionId = path.split('/')[3];
      if (method === 'POST') return { url: state.payUrl };
      if (sessionId) return state.sessions[sessionId];
      const email = form.get('customer_details[email]');
      const payment = form.get('payment_intent');
      return { data: Object.values(state.sessions).filter(item => (email ? item.customer_details.email === email : item.payment_intent === payment)) };
    }
    if (kind === 'invoice_payments') {
      const invoice = state.invoiceOf[form.get('payment[payment_intent]')];
      return { data: invoice ? [{ invoice }] : [] };
    }
    if (kind === 'invoices') return state.invoices[id];
    if (kind === 'disputes') return state.disputes[id];
    if (kind === 'payment_methods') return { card: { fingerprint: state.cards[id] } };
    const subscription = state.subscriptions[id];
    if (subscription && method === 'DELETE') subscription.status = 'canceled';
    if (subscription && method === 'POST') subscription.cancel_at_period_end = form.get('cancel_at_period_end') === 'true';
    return subscription;
  }

  async function fetch(url, options) {
    if (url === 'https://api.resend.com/emails') {
      const email = { ...JSON.parse(options.body), key: options.headers['idempotency-key'] };
      if (state.failEmail(email)) return answer(500, {});
      // Like Resend, the same key does not send twice.
      if (!state.emails.some(sent => sent.key === email.key)) state.emails.push(email);
      return answer(200, { id: 'e1' });
    }
    const [path, query] = url.replace('https://api.stripe.com/v1', '').split('?');
    const form = new URLSearchParams(query || options.body || '');
    state.calls.push({ method: options.method, path, form });
    if (state.failStripe) return answer(500, {});
    const body = stripeReply(options.method, path, form);
    return body ? answer(200, body) : answer(404, {});
  }

  const convert = async () => {
    state.conversions += 1;
    if (state.conversion) return state.conversion();
    return { worksheet: { title: 'T', sections: [{ type: 'short', items: [{ prompt: 'Q', answers: ['a'] }] }], aiAssisted: true }, personalData: false };
  };
  const deps = { store, config, fetch, now, convert };
  const handlers = Object.fromEntries(['account', 'team', 'help', 'checkout', 'session', 'convert', 'share']
    .map(name => [name, require('../api/' + name).createHandler(deps)]));
  const post = require('../api/stripe-webhook').createPost(deps);

  /** Calls an endpoint: call('account', { code, body }). */
  async function call(name, { method = 'POST', code, token, body, ip = '10.9.0.1' } = {}) {
    const headers = {};
    if (code) headers['x-access-code'] = code;
    if (token) headers.authorization = 'Bearer ' + token;
    const res = { statusCode: 200, headers: {}, setHeader(key, value) { this.headers[key.toLowerCase()] = value; }, end(text) { this.body = text; } };
    await handlers[name]({ method, headers, body, socket: { remoteAddress: ip } }, res);
    return { status: res.statusCode, json: JSON.parse(res.body) };
  }

  /** Sends a signed Stripe event and returns the status of the reply. */
  async function send(type, object, { secret = SECRET, at = state.time } = {}) {
    const payload = JSON.stringify({ id: 'evt_' + type, type, data: { object } });
    const signature = crypto.createHmac('sha256', secret).update(seconds(at) + '.' + payload).digest('hex');
    const response = await post(new Request('https://example.test/api/stripe-webhook', {
      method: 'POST', body: payload, headers: { 'stripe-signature': 't=' + seconds(at) + ',v1=' + signature }
    }));
    return response.status;
  }

  /** A completed order for a plan, as Stripe describes it. */
  function order(plan, { id = 'cs_test_' + plan.replace('-', ''), country = 'IE', email = BUYER, trial = false, customer, card = 'card-1' } = {}) {
    const renews = Boolean(PLANS[plan].autoRenew);
    const subscriptionId = 'sub_' + id.slice(8);
    const end = seconds(trial ? state.time + 7 * DAY : new Date(state.time).setUTCMonth(new Date(state.time).getUTCMonth() + 1));
    const metadata = {
      app: 'vocabloom', plan, country, consents: CONSENTS_BY_BUYER[PLANS[plan].buyer].join(','),
      ...(trial ? { trial: '1' } : {}), ...(customer ? { customer } : {})
    };
    const session = {
      id, created: seconds(state.time), payment_status: 'paid', amount_total: trial ? 0 : PLANS[plan].priceEur * 100, currency: 'eur', metadata,
      customer_details: { email, address: { country } }, subscription: renews ? subscriptionId : null, payment_intent: renews ? null : 'pi_' + id.slice(8)
    };
    state.sessions[id] = session;
    if (renews) {
      state.cards['pm_' + id.slice(8)] = card;
      state.subscriptions[subscriptionId] = {
        id: subscriptionId, status: trial ? 'trialing' : 'active', metadata, cancel_at_period_end: false, trial_end: trial ? end : null,
        default_payment_method: 'pm_' + id.slice(8), items: { data: [{ current_period_end: end }] }
      };
    }
    return session;
  }

  const invoice = (subscription, end, extra = {}) => ({
    id: 'in_1', billing_reason: 'subscription_cycle', parent: { subscription_details: { subscription } },
    lines: { data: [{ period: { end: seconds(end) } }] }, ...extra
  });

  /** Places and delivers an order. Returns { session, code, key, customer() }. */
  async function buy(plan, options) {
    const session = order(plan, options);
    const before = state.emails.length;
    const status = await send('checkout.session.completed', session);
    const email = state.emails.slice(before).find(item => item.to[0] === session.customer_details.email);
    const find = pattern => { const match = email && email.text.match(pattern); return match ? match[1] : null; };
    const code = find(/Your access code: (\S+)/);
    const link = await memory.getJson('vb:order:' + session.id);
    return { session, status, email, code, studentCode: find(/student’s code: (\S+)/), key: link && link.customerKey, customer: () => memory.getJson(link.customerKey) };
  }

  return {
    state, store, memory, config, fetch, call, send, order, invoice, buy, post,
    emailsTo: address => state.emails.filter(email => email.to[0] === address)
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

module.exports = { createShop, quietly, CONFIG, DAY, START, SECRET, BUYER, OPERATOR_EMAIL, seconds };
