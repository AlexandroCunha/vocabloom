'use strict';
/**
 * POST /api/help: what a customer must be able to do without logging in.
 *
 *   { action: "lost-code", email }
 *       sends the access code again. The reply is always the same, so it does not reveal who is a customer.
 *   { action: "withdraw" | "cancel", name, email, reference }
 *       records a declaration. The date and time of this request count, and a confirmation is sent at once.
 *       Nobody has proved who they are here, so nothing else changes by itself: the operator checks the order
 *       and carries the declaration out.
 *
 * Nothing that is typed here is stored. The limits stop this from being used to send e-mail to strangers, and
 * only letters, numbers and simple punctuation from the form appear in a message.
 */
const { LIMITS, readConfig } = require('../lib/config');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson, sendTooManyRequests, readJsonBody } = require('../lib/http');
const { storeFor } = require('../lib/store');
const { createLimiter } = require('../lib/limits');
const { OPERATOR } = require('../lib/legal');
const { momentText } = require('../lib/dates');
const { recoverCodes } = require('../lib/payments');
const { sendEmail, tellOperator, declarationEmail } = require('../lib/email');

const EMAIL = /^[^\s@<>"',;:()[\]\\]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const NAME = /^[\p{L}\p{M} .'’-]{2,80}$/u;
const REFERENCE = /^[\p{L}\p{M}\p{N} ,_#-]{0,120}$/u;
const ACTIONS = Object.freeze(['lost-code', 'withdraw', 'cancel']);
const WRITE_TO_US = ' Please write to ' + OPERATOR.contact + '.';

const text = value => (typeof value === 'string' ? value.trim() : '');

/** `deps` exists for tests: the store, the settings, fetch and the clock can be replaced. */
function createHandler(deps = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST.' }, { Allow: 'POST' });
    const config = deps.config || readConfig();
    const store = deps.store || storeFor(config);
    const now = deps.now ? deps.now() : Date.now();

    const body = readJsonBody(req) || {};
    const { action } = body;
    const email = text(body.email);
    const name = text(body.name);
    const reference = text(body.reference);
    if (!ACTIONS.includes(action)) return sendJson(res, 400, { error: 'Unknown action.' });
    if (email.length > 254 || !EMAIL.test(email)) return sendJson(res, 400, { error: 'Please check your e-mail address.' });
    if (action !== 'lost-code' && (!NAME.test(name) || !REFERENCE.test(reference))) {
      return sendJson(res, 400, { error: 'Please check your name and the order. Use letters, numbers and simple punctuation.' });
    }
    if (!config.resendApiKey || !config.operatorEmail || (action === 'lost-code' && !(config.stripeSecretKey && config.codeSecret && store.shared))) {
      return sendJson(res, 503, { error: 'This form is not available yet.' + WRITE_TO_US });
    }

    const client = hashClient(clientIp(req, { trustPlatformHeaders: config.trustPlatformHeaders }), config.clientSecret);
    const address = hashClient('email:' + email.toLowerCase(), config.clientSecret);
    const byClient = await createLimiter(store, { name: 'form', ...LIMITS.publicForms }).hit(client);
    const byAddress = await createLimiter(store, { name: 'form-to', ...LIMITS.publicFormsPerAddress }).hit(address);
    if (byClient.limited || byAddress.limited) {
      return sendTooManyRequests(res, Math.max(byClient.retryAfter, byAddress.retryAfter), 'Too many requests.' + WRITE_TO_US);
    }

    try {
      if (action === 'lost-code') {
        await recoverCodes(email, { store: store.shared, config, fetch: deps.fetch, now });
        return sendJson(res, 200, { message: 'If this address was used to buy a plan that is still active, the code is on its way. Check your spam folder too.' });
      }
      const key = action + '/' + address + '/' + now;
      // The operator first: once the customer has a confirmation, the declaration must not be lost.
      await tellOperator(config, [
        'A declaration was made with the public form. Nobody logged in, so check that the order belongs to this address, then carry it out.',
        'Declaration: ' + (action === 'withdraw' ? 'withdrawal' : 'termination'),
        'Received: ' + momentText(now),
        'Name: ' + name,
        'E-mail: ' + email,
        'Order or plan: ' + (reference || 'not given'),
        'The steps are in docs/OPERATIONS.md.'
      ].join('\n'), 'operator/' + key, deps.fetch);
      const received = 'We received your declaration on ' + momentText(now) + '. That moment counts. ';
      try {
        await sendEmail(config, { to: email, ...declarationEmail({ kind: action, name, reference, at: now }), idempotencyKey: key }, deps.fetch);
      } catch (error) {
        // The declaration has arrived, so it is valid. Only the confirmation is late.
        console.error('A confirmation could not be sent: ' + error.message);
        await tellOperator(config, 'The confirmation of the declaration received on ' + momentText(now) + ' could not be sent. Send it by hand today.', 'unconfirmed/' + key, deps.fetch)
          .catch(failure => console.error('The operator could not be told: ' + failure.message));
        return sendJson(res, 200, { message: received + 'We could not send the confirmation yet, so please keep a copy of this message. We will send it by e-mail.' });
      }
      return sendJson(res, 200, { message: received + 'A confirmation is on its way to your e-mail address.' });
    } catch (error) {
      console.error('Public form "' + action + '" failed: ' + error.message);
      // For a lost code, an error would reveal that the address belongs to a customer.
      if (action === 'lost-code') {
        return sendJson(res, 200, { message: 'If this address was used to buy a plan that is still active, the code is on its way. Check your spam folder too.' });
      }
      return sendJson(res, 502, { error: 'We could not receive your declaration.' + WRITE_TO_US });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
