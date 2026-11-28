'use strict';
/**
 * GET  /api/account  -> { account }: what this person has, and what they can still do.
 * POST /api/account  -> { account, message }. Only the owner of the account can use it.
 *   { action: "cancel",   contract }       stops a renewal, in Stripe too. Access lasts to the end of the paid period.
 *   { action: "resume",   contract }       turns the renewal on again
 *   { action: "withdraw", contract }       withdraws from a contract. Its access ends at once and a refund is due.
 *   { action: "replace-code" }             makes a new access code and e-mails it to the address of the first order
 *   { action: "branding", name, colour }   the school's own name and colour, when the plan includes them
 *
 * Replies never contain a code, a stored hash or anything about a student.
 */
const { readConfig } = require('../lib/config');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson, readJsonBody } = require('../lib/http');
const { storeFor } = require('../lib/store');
const { authenticate } = require('../lib/access');
const { accountView } = require('../lib/account');
const { cleanName, cleanColour } = require('../lib/branding');
const { cancelContract, liveContracts, resolveCodeKey, resumeContract, updateCustomer, withdrawFromContract, CustomerError } = require('../lib/customers');
const { planOf } = require('../lib/plans');
const { momentText } = require('../lib/dates');
const { setRenewal } = require('../lib/stripe');
const { replaceCode, settleWithdrawal } = require('../lib/payments');

/** Each error the actions can raise, with the status and the words the customer sees. */
const ERRORS = Object.freeze({
  CustomerError: {
    'not-subscription': [400, 'This plan does not renew, so there is no subscription to cancel.'],
    'not-consumer': [400, 'This plan was bought for an organisation, so the consumer right to withdraw does not apply. Please write to us.'],
    'made-by-hand': [400, 'This account was made by hand. Please write to us for a new code.'],
    ended: [409, 'This contract has already ended.'],
    expired: [403, 'The period to withdraw has ended. You can stop the renewal instead.'],
    busy: [503, 'This account is being changed right now. Please try again.']
  },
  StripeError: [502, 'We could not reach the payment service, so nothing has changed. Please try again, or write to us.'],
  EmailError: [502, 'Your code was replaced, but the e-mail could not be sent. Choose "I lost my code" to have it sent again.'],
  StoreError: [503, 'The service is not available right now, so nothing has changed. Please try again.']
});

function errorReply(error) {
  const found = ERRORS[error.name];
  return Array.isArray(found) ? found : found && found[error.code];
}

/** Finds a live contract of this account by its ID, which comes from the request. */
function chosenContract(access, id) {
  const contract = access.contracts.find(item => item.id === id);
  if (!contract) throw new CustomerError('ended');
  return contract;
}

const ACTIONS = Object.freeze({
  async cancel({ access, body, store, config, fetch, now }) {
    const contract = chosenContract(access, body.contract);
    if (!planOf(contract.plan).autoRenew) throw new CustomerError('not-subscription');
    // Stripe first: a customer is never told that a renewal has stopped while it would still be charged.
    if (contract.subscriptionId) await setRenewal(config, contract.subscriptionId, false, fetch);
    const customer = await cancelContract(store, access.customerKey, contract.id, now);
    const { paidUntil } = customer.contracts.find(item => item.id === contract.id);
    return 'Your renewal is cancelled. You keep access until ' + paidUntil + '.';
  },

  async resume({ access, body, store, config, fetch, now }) {
    const contract = chosenContract(access, body.contract);
    if (!contract.subscriptionId || !contract.cancelledAt) throw new CustomerError('not-subscription');
    await setRenewal(config, contract.subscriptionId, true, fetch);
    await resumeContract(store, access.customerKey, contract.id, now);
    return 'Your renewal is on again.';
  },

  async withdraw({ access, body, store, config, fetch, now }) {
    const contract = chosenContract(access, body.contract);
    await withdrawFromContract(store, access.customerKey, contract.id, now);
    const confirmed = !contract.orderId || await settleWithdrawal({ key: access.customerKey, contract }, { store, config, fetch, now });
    return 'We received your withdrawal on ' + momentText(now) + ', and your access to this plan has ended. '
      + 'We will pay the refund that is due to your original payment method. '
      + (confirmed && contract.orderId ? 'We have also sent you a confirmation by e-mail.' : 'Please keep a copy of this message. We will confirm it by e-mail.');
  },

  async 'replace-code'({ access, store, config, fetch, now }) {
    await replaceCode(access.customerKey, { store, config, fetch, now });
    return 'Your old code has stopped working. The new one was sent to the e-mail address of your first order. Please log in again.';
  },

  async branding({ access, body, store, now }) {
    const name = cleanName(body.name);
    const colour = cleanColour(body.colour);
    if ((body.name && !name) || (body.colour && !colour)) {
      return { error: 'Use a name of up to 60 letters and numbers, and a colour dark enough to read on white.' };
    }
    if (!access.features.some(feature => feature === 'custom-qr' || feature === 'branding-setup')) {
      return { error: 'Your plan does not include this.' };
    }
    await updateCustomer(store, access.customerKey, now, customer => {
      if (!customer) throw new CustomerError('ended');
      customer.branding = { name: access.features.includes('branding-setup') ? name : '', colour };
      return customer;
    });
    return 'Saved. New worksheets and QR codes will use it.';
  }
});

/**
 * `deps` exists for tests: the store, the settings, fetch and the clock can be replaced.
 */
function createHandler(deps = {}) {
  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') {
      return sendJson(res, 405, { error: 'Use GET to read your account or POST to change it.' }, { Allow: 'GET, POST' });
    }

    const config = deps.config || readConfig();
    const store = deps.store || storeFor(config);
    const now = deps.now ? deps.now() : Date.now();
    const client = hashClient(clientIp(req, { trustPlatformHeaders: config.trustPlatformHeaders }), config.clientSecret);

    const access = await authenticate({ req, res, config, store, client, now });
    if (!access) return;
    if (req.method === 'GET') return sendJson(res, 200, { account: await accountView(store, access, config, now) });

    const body = readJsonBody(req) || {};
    if (typeof body.action !== 'string' || !Object.prototype.hasOwnProperty.call(ACTIONS, body.action)) {
      return sendJson(res, 400, { error: 'Unknown action.' });
    }
    if (access.role !== 'owner') return sendJson(res, 403, { error: 'Only the person who bought the plan can change it.' });

    // A change must reach the shared database. If it only reached one server's memory, it would be lost.
    const strict = store.shared || store;
    try {
      const message = await ACTIONS[body.action]({ access, body, store: strict, config, fetch: deps.fetch, now });
      if (message.error) return sendJson(res, 400, message);
      // Read again: the action may have ended the last contract, or this person's own code.
      const found = await resolveCodeKey(strict, access.codeKey, now);
      const account = found && liveContracts(found.customer, now).length ? await accountView(strict, { ...access, ...found }, config, now) : null;
      return sendJson(res, 200, { account, message });
    } catch (error) {
      const reply = errorReply(error);
      if (!reply) throw error;
      if (reply[0] >= 500) console.error('Account action "' + body.action + '" failed: ' + error.message);
      return sendJson(res, reply[0], { error: reply[1] });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.errorReply = errorReply;
