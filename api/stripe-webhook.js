'use strict';
/**
 * POST /api/stripe-webhook: Stripe tells us about payments here.
 *
 * The signature covers the exact text of the request. The (req, res) functions in this folder receive a body
 * that is already parsed, so this one uses Vercel's web-standard form, where request.text() is untouched.
 *
 * Replies: 200 handled or ignored, 400 not signed by Stripe, 500 or 503 "send it again later".
 */
const { readConfig } = require('../lib/config');
const { SECURITY_HEADERS } = require('../lib/security');
const { storeFor } = require('../lib/store');
const { verifySignature } = require('../lib/stripe');
const { handleEvent, NotYetError } = require('../lib/payments');
const { tellOperator } = require('../lib/email');

const MAX_BODY_CHARS = 1024 * 1024;

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...SECURITY_HEADERS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

/** `deps` exists for tests: the store, the settings, fetch and the clock can be replaced. */
function createPost(deps = {}) {
  return async function POST(request) {
    const config = deps.config || readConfig();
    const store = deps.store || storeFor(config);
    const now = deps.now ? deps.now() : Date.now();
    if (!config.stripeWebhookSecret || !store.shared) return reply(503, { error: 'Payments are not set up.' });

    const payload = await request.text();
    if (payload.length > MAX_BODY_CHARS) return reply(413, { error: 'Request too large.' });
    if (!verifySignature(payload, request.headers.get('stripe-signature'), config.stripeWebhookSecret, now)) {
      return reply(400, { error: 'Invalid signature.' });
    }

    let event = null;
    try {
      event = JSON.parse(payload);
      await handleEvent(event, { store: store.shared, config, fetch: deps.fetch, now });
      return reply(200, { received: true });
    } catch (error) {
      // Our own errors name an order or a subscription, never a person or a code.
      const id = (event && event.id) || '(unreadable)';
      console.error('Stripe event ' + id + ' was not handled: ' + error.message);
      if (!(error instanceof NotYetError) && config.operatorEmail) {
        // At most one alert a day for each event, however often Stripe repeats it.
        await tellOperator(config, 'Stripe event ' + id + ' (' + ((event && event.type) || 'unknown') + ') could not be handled: ' + error.message
          + '. Stripe will repeat it. If it keeps failing, a customer may be waiting. See docs/OPERATIONS.md.', 'event-failed/' + id, deps.fetch)
          .catch(failure => console.error('The operator could not be told: ' + failure.message));
      }
      return reply(500, { error: 'Not handled. Please send it again.' });
    }
  };
}

module.exports = { POST: createPost(), createPost };
