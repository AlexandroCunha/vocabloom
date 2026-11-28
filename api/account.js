'use strict';
/**
 * GET  /api/account   -> { account }: what this customer has, and what they can still do.
 * POST /api/account   body { action: "cancel" | "withdraw" } -> { account, message }
 *
 *   cancel    stops the renewal of a subscription, in Stripe too. Access continues until the end of the paid period.
 *   withdraw  withdraws from the contract within the 14-day cooling-off period. Access ends at once and a refund is due.
 *
 * Replies never contain the code, the stored hash or anything about a student.
 */
const { readConfig } = require('../lib/config');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson, readJsonBody } = require('../lib/http');
const { storeFor } = require('../lib/store');
const { authenticate } = require('../lib/access');
const {
  accountView,
  customerAccountView,
  findCustomerByKey,
  cancelSubscription,
  withdrawFromContract
} = require('../lib/customers');
const { stopRenewal, StripeError } = require('../lib/stripe');
const { settleWithdrawal } = require('../lib/payments');

const ACTIONS = Object.freeze(['cancel', 'withdraw']);

/** What the account screen shows. A customer's view is read fresh from the store, never from the session. */
async function viewFor(store, teacher, now) {
  if (teacher.customerKey) {
    return customerAccountView(await findCustomerByKey(store, teacher.customerKey, now), now);
  }
  return { ...accountView(teacher), cancelled: false, canCancel: false, canWithdraw: false };
}

/** Each error the actions can raise, with the status and the words the customer sees. */
const ACTION_ERRORS = Object.freeze({
  'not-subscription': [400, 'This plan does not renew, so there is no subscription to cancel.'],
  ended: [409, 'This access has already ended.'],
  expired: [403, 'The 14-day period to withdraw has ended. You can cancel the renewal instead.']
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

    const teacher = await authenticate({ req, res, config, store, client, now });
    if (!teacher) return;

    if (req.method === 'GET') {
      return sendJson(res, 200, { account: await viewFor(store, teacher, now) });
    }

    const { action } = readJsonBody(req) || {};
    if (!ACTIONS.includes(action)) {
      return sendJson(res, 400, { error: 'action must be "cancel" or "withdraw".' });
    }
    if (!teacher.customerKey) {
      return sendJson(res, 400, { error: 'Only a paid customer can change a plan here.' });
    }

    try {
      if (action === 'cancel') {
        const record = await cancelSubscription(store, teacher.customerKey, now, async current => {
          const subscriptionId = current.stripe && current.stripe.subscriptionId;
          if (subscriptionId) await stopRenewal(config, subscriptionId, deps.fetch);
        });
        return sendJson(res, 200, {
          account: customerAccountView(record, now),
          message: 'Your renewal is cancelled. You keep access until ' + record.validUntil + '.'
        });
      }
      const record = await withdrawFromContract(store, teacher.customerKey, now);
      if (record.stripe) await settleWithdrawal(record, { config, fetch: deps.fetch, now });
      return sendJson(res, 200, {
        account: customerAccountView(record, now),
        message: 'You have withdrawn from your contract and your access has ended. A refund is due to you, and it will be paid to your original payment method.'
      });
    } catch (error) {
      if (error instanceof StripeError) {
        console.error('A renewal could not be stopped: ' + error.message);
        return sendJson(res, 502, { error: 'We could not stop the renewal, so nothing has changed. Please try again, or write to us.' });
      }
      const [status, message] = ACTION_ERRORS[error.code] || [];
      if (!status) throw error;
      return sendJson(res, status, { error: message });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
