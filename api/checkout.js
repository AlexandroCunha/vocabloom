'use strict';
/**
 * GET  /api/checkout                  -> { plans: [...] }: the plans that can be bought right now
 * POST /api/checkout  { plan: "..." } -> { url }: the Stripe page where the customer pays
 *
 * No login is needed, because this is how a new customer starts. Card details and the customer's address are
 * typed on Stripe's page and never reach this server. The price comes from the settings, never from the request.
 */
const { LIMITS, readConfig } = require('../lib/config');
const { PLANS } = require('../lib/plans');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson, sendTooManyRequests, readJsonBody } = require('../lib/http');
const { storeFor } = require('../lib/store');
const { createLimiter } = require('../lib/limits');
const { canSell, checkoutParams } = require('../lib/payments');
const { createCheckout, StripeError } = require('../lib/stripe');

const STRIPE_PAGE = 'https://checkout.stripe.com/';

/** `deps` exists for tests: the store, the settings and fetch can be replaced. */
function createHandler(deps = {}) {
  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') {
      return sendJson(res, 405, { error: 'Use GET or POST.' }, { Allow: 'GET, POST' });
    }
    const config = deps.config || readConfig();
    const store = deps.store || storeFor(config);
    if (req.method === 'GET') {
      return sendJson(res, 200, { plans: Object.keys(PLANS).filter(plan => canSell(config, store, plan)) });
    }

    const client = hashClient(clientIp(req, { trustPlatformHeaders: config.trustPlatformHeaders }), config.clientSecret);
    const attempt = await createLimiter(store, { name: 'checkout', ...LIMITS.checkouts }).hit(client);
    if (attempt.limited) return sendTooManyRequests(res, attempt.retryAfter, 'Too many attempts. Try again later.');

    const { plan } = readJsonBody(req) || {};
    if (typeof plan !== 'string' || !Object.prototype.hasOwnProperty.call(PLANS, plan)) {
      return sendJson(res, 400, { error: 'Unknown plan.' });
    }
    if (!canSell(config, store, plan)) return sendJson(res, 503, { error: 'This plan cannot be bought online yet.' });

    try {
      const session = await createCheckout(config, checkoutParams(config, plan), deps.fetch);
      if (typeof session.url !== 'string' || !session.url.startsWith(STRIPE_PAGE)) throw new StripeError('Stripe returned no payment page');
      return sendJson(res, 200, { url: session.url });
    } catch (error) {
      if (!(error instanceof StripeError)) throw error;
      console.error('Checkout could not be started: ' + error.message);
      return sendJson(res, 502, { error: 'The payment page could not be opened. You have not been charged. Please try again.' });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
