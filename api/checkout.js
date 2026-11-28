'use strict';
/**
 * GET  /api/checkout -> { plans, trials, countries, consents, studentMode }: what can be bought right now, and
 *                       what must be confirmed first
 * POST /api/checkout  { plan, country, consents: [...], trial?, email? } -> { url }: Stripe's payment page
 *
 * No login is needed, because this is how a new customer starts. When the owner of an account is logged in, the
 * purchase is added to that account. Card details are typed on Stripe's page and never reach this server. The
 * price comes from the settings, never from the request.
 */
const { LIMITS, readConfig } = require('../lib/config');
const { PLANS, planOf } = require('../lib/plans');
const { CONSENTS, CONSENTS_BY_BUYER, EU_COUNTRIES } = require('../lib/legal');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson, sendTooManyRequests, readJsonBody } = require('../lib/http');
const { storeFor } = require('../lib/store');
const { createLimiter } = require('../lib/limits');
const { authenticate, bearerToken } = require('../lib/access');
const { canSell, checkoutParams, problemWithAdding, trialUsed } = require('../lib/payments');
const { createCheckout, StripeError } = require('../lib/stripe');

const STRIPE_PAGE = 'https://checkout.stripe.com/';
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/;

/** What is wrong with an order, or ''. */
function problemWithOrder(plan, { country, consents, trial, email }) {
  if (typeof country !== 'string' || !Object.prototype.hasOwnProperty.call(EU_COUNTRIES, country)) return 'Vocabloom is sold in the European Union only. Please choose your country.';
  if (!Array.isArray(consents) || CONSENTS_BY_BUYER[plan.buyer].some(name => !consents.includes(name))) return 'Please tick every box to continue.';
  if (trial && !plan.trial) return 'This plan has no free trial.';
  if (trial && (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email))) return 'Please check your e-mail address.';
  return '';
}

function shopView(config, store) {
  const plans = Object.keys(PLANS).filter(plan => canSell(config, store, plan));
  return {
    plans,
    trials: plans.filter(plan => PLANS[plan].trial),
    countries: EU_COUNTRIES,
    studentMode: config.studentMode,
    consents: Object.fromEntries(plans.map(plan => [plan, CONSENTS_BY_BUYER[PLANS[plan].buyer].map(name => ({ name, text: CONSENTS[name] }))]))
  };
}

/** `deps` exists for tests: the store, the settings, fetch and the clock can be replaced. */
function createHandler(deps = {}) {
  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') {
      return sendJson(res, 405, { error: 'Use GET or POST.' }, { Allow: 'GET, POST' });
    }
    const config = deps.config || readConfig();
    const store = deps.store || storeFor(config);
    const now = deps.now ? deps.now() : Date.now();
    if (req.method === 'GET') return sendJson(res, 200, shopView(config, store));

    const client = hashClient(clientIp(req, { trustPlatformHeaders: config.trustPlatformHeaders }), config.clientSecret);
    const attempt = await createLimiter(store, { name: 'checkout', ...LIMITS.checkouts }).hit(client);
    if (attempt.limited) return sendTooManyRequests(res, attempt.retryAfter, 'Too many attempts. Try again later.');

    const body = readJsonBody(req) || {};
    const plan = planOf(body.plan);
    if (!plan) return sendJson(res, 400, { error: 'Unknown plan.' });
    if (!canSell(config, store, body.plan)) return sendJson(res, 503, { error: 'This plan cannot be bought online yet.' });
    const trial = body.trial === true;
    const problem = problemWithOrder(plan, { ...body, trial });
    if (problem) return sendJson(res, 400, { error: problem });

    let customerKey = null;
    if (bearerToken(req)) {
      const access = await authenticate({ req, res, config, store, client, now });
      if (!access) return;
      if (access.kind === 'customer' && access.role !== 'owner') {
        return sendJson(res, 403, { error: 'Only the person who bought the plan can add to it. Log out to buy your own.' });
      }
      if (access.kind === 'customer') {
        const reason = problemWithAdding(access.customer, body.plan, now) || (trial ? 'The free trial is for new customers.' : '');
        if (reason) return sendJson(res, 409, { error: reason });
        customerKey = access.customerKey;
      }
    }

    try {
      if (trial && await trialUsed(config, store.shared, body.email)) {
        return sendJson(res, 409, { error: 'The free trial has already been used with this e-mail address. You can still subscribe without it.' });
      }
      const session = await createCheckout(config, checkoutParams(config, {
        plan: body.plan, trial, country: body.country, email: trial ? body.email.trim() : '', consents: CONSENTS_BY_BUYER[plan.buyer], customerKey, now
      }), deps.fetch);
      if (typeof session.url !== 'string' || !session.url.startsWith(STRIPE_PAGE)) throw new StripeError('Stripe returned no payment page');
      return sendJson(res, 200, { url: session.url });
    } catch (error) {
      if (error.name !== 'StripeError' && error.name !== 'StoreError') throw error;
      console.error('Checkout could not be started: ' + error.message);
      return sendJson(res, 502, { error: 'The payment page could not be opened. You have not been charged. Please try again.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
