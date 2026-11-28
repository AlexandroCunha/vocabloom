'use strict';
/**
 * What happens between a payment and an access code.
 *
 * Every function here can safely run twice for the same payment, because Stripe repeats an event until it gets
 * a success reply and can deliver events out of order. The access code of an order is worked out from the order
 * and the webhook secret, so a repeat produces the same code and the same customer, never a second one.
 *
 * `store` must be the shared database with no memory fallback: a paid order that is only in one server's
 * memory would be lost. When the database does not answer, the error makes Stripe try again later.
 */
const crypto = require('crypto');
const { PLANS } = require('./plans');
const stripe = require('./stripe');
const { sendEmail, accessCodeEmail, withdrawalEmail } = require('./email');
const { keyFor, buildRecord, getRecord, saveRecord } = require('./customers');

const APP = 'vocabloom';   // marks our payments: the same Stripe account may be used for something else
const ORDER_PREFIX = 'vb:order:';
const SUBSCRIPTION_PREFIX = 'vb:subscription:';
const ORDER_SECONDS = 90 * 24 * 60 * 60;           // longer than Stripe can repeat an event
const SUBSCRIPTION_SECONDS = 400 * 24 * 60 * 60;   // starts again with every paid renewal
const DAY_MS = 24 * 60 * 60 * 1000;
// Stripe takes a renewal payment a little after the period ends, so access must not stop in between.
const RENEWAL_GRACE_DAYS = 2;

const dateOf = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (date, days) => dateOf(Date.parse(date) + days * DAY_MS);

/** The same day some months later, or the last day of that month when it is shorter. */
function addMonths(ms, months) {
  const date = new Date(ms);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months + 1, 0)).getUTCDate();
  return dateOf(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, Math.min(date.getUTCDate(), lastDay)));
}

/** A plan that can be bought online today: marked as on sale, with everything needed to deliver it. */
function canSell(config, store, planKey) {
  return Object.prototype.hasOwnProperty.call(PLANS, planKey) && PLANS[planKey].onSale === true
    && Boolean(config.stripePrices[planKey] && config.stripeSecretKey && config.stripeWebhookSecret
      && config.resendApiKey && config.operatorEmail && store.shared);
}

function checkoutParams(config, planKey) {
  const metadata = { app: APP, plan: planKey };
  const renews = Boolean(PLANS[planKey].autoRenew);
  return {
    mode: renews ? 'subscription' : 'payment',
    line_items: [{ price: config.stripePrices[planKey], quantity: 1 }],
    metadata,
    ...(renews ? { subscription_data: { metadata } } : { payment_intent_data: { metadata } }),
    ...(config.stripeTax ? { automatic_tax: { enabled: true }, tax_id_collection: { enabled: true } } : {}),
    custom_text: {
      submit: {
        message: 'By paying, you accept the terms at ' + config.publicUrl + '/terms.html and ask us to start the service now. '
          + 'Consumers can withdraw within 14 days.'
      }
    },
    success_url: config.publicUrl + '/thanks.html',
    cancel_url: config.publicUrl + '/'
  };
}

const orderCode = (config, sessionId) => crypto.createHmac('sha256', config.stripeWebhookSecret)
  .update('vocabloom access code v1:' + sessionId).digest('base64url');

/** The end of the period a subscription is in. This API version keeps it on the subscription's items. */
function periodEnd(subscription) {
  const ends = ((subscription.items && subscription.items.data) || []).map(item => item.current_period_end).filter(Number.isFinite);
  if (!ends.length) throw new Error('the subscription has no period end');
  return dateOf(Math.max(...ends) * 1000);
}

function priceText(session) {
  if (!Number.isInteger(session.amount_total) || !session.currency) return 'see your receipt';
  return (session.amount_total / 100).toFixed(2) + ' ' + String(session.currency).toUpperCase();
}

/** A completed and paid order: creates the customer and e-mails the code. */
async function fulfilOrder(session, { store, config, fetch, now }) {
  const metadata = session.metadata || {};
  if (metadata.app !== APP || session.payment_status === 'unpaid') return;
  const plan = Object.prototype.hasOwnProperty.call(PLANS, metadata.plan) ? PLANS[metadata.plan] : null;
  const email = session.customer_details && session.customer_details.email;
  if (!plan || !email) throw new Error('order ' + session.id + ' has no known plan or no e-mail address');

  const orderKey = ORDER_PREFIX + session.id;
  const order = await store.getJson(orderKey);
  if (order && order.emailedAt) return;

  const code = orderCode(config, session.id);
  const key = keyFor(code);
  if (order && order.customerKey !== key) {
    throw new Error('order ' + session.id + ' was started with another webhook secret and needs attention');
  }

  let record = await getRecord(store, key);
  if (!record) {
    // Counted from the purchase, not from now, so a late or repeated event cannot add time.
    const boughtAt = session.created * 1000;
    const paidUntil = session.subscription
      ? periodEnd(await stripe.getSubscription(config, session.subscription, fetch))
      : addMonths(boughtAt, 12);
    record = {
      ...buildRecord({
        plan: metadata.plan,
        credits: plan.conversions ?? null,
        validUntil: session.subscription ? addDays(paidUntil, RENEWAL_GRACE_DAYS) : paidUntil,
        now: boughtAt
      }),
      paidUntil,
      stripe: { sessionId: session.id, subscriptionId: session.subscription || null }
    };
    await saveRecord(store, key, record, now);
  }
  if (session.subscription) await store.putJson(SUBSCRIPTION_PREFIX + session.subscription, { customerKey: key }, SUBSCRIPTION_SECONDS);
  await store.putJson(orderKey, { customerKey: key }, ORDER_SECONDS);

  await sendEmail(config, {
    to: email,
    ...accessCodeEmail({
      code,
      label: plan.label,
      price: priceText(session),
      renews: Boolean(plan.autoRenew),
      paidUntil: record.paidUntil,
      publicUrl: config.publicUrl
    }),
    idempotencyKey: 'access-code/' + session.id
  }, fetch);
  await store.putJson(orderKey, { customerKey: key, emailedAt: new Date(now).toISOString() }, ORDER_SECONDS);
}

/**
 * The customer key behind a subscription, or null when the subscription is not ours. If it is ours but its
 * order has not been handled yet, this fails, and Stripe sends the event again later.
 */
async function customerOf(subscriptionId, { store, config, fetch }) {
  const link = await store.getJson(SUBSCRIPTION_PREFIX + subscriptionId);
  if (link) return link.customerKey;
  const subscription = await stripe.getSubscription(config, subscriptionId, fetch);
  if (!subscription.metadata || subscription.metadata.app !== APP) return null;
  throw new Error('subscription ' + subscriptionId + ' has no customer yet');
}

/** Newer API versions moved the subscription of an invoice, and the webhook's version is set in Stripe. */
function subscriptionOfInvoice(invoice) {
  const details = invoice.parent && invoice.parent.subscription_details;
  return (details && details.subscription) || invoice.subscription || null;
}

/** A paid invoice: access lasts until the end of the period that invoice paid for. */
async function renew(invoice, deps) {
  const { store, config, fetch, now } = deps;
  const subscriptionId = subscriptionOfInvoice(invoice);
  if (!subscriptionId) return;
  const key = await customerOf(subscriptionId, deps);
  const record = key && await getRecord(store, key);
  if (!record) return;

  if (record.revokedAt) {
    // Stopping the subscription must have failed when the customer withdrew. Stop it now and say so.
    await stripe.endSubscription(config, subscriptionId, fetch);
    // The first invoice can arrive after a quick withdrawal. That one is already part of the refund notice.
    if (invoice.billing_reason !== 'subscription_create') {
      await tellOperator(config, 'Refund to pay: invoice ' + invoice.id + ' was paid after the customer withdrew. Subscription ' + subscriptionId + ' is now stopped.', 'late-invoice/' + invoice.id, fetch);
    }
    return;
  }

  const ends = ((invoice.lines && invoice.lines.data) || []).map(line => line.period && line.period.end).filter(Number.isFinite);
  if (!ends.length) throw new Error('invoice ' + invoice.id + ' has no period');
  const paidUntil = dateOf(Math.max(...ends) * 1000);
  if (record.paidUntil && paidUntil <= record.paidUntil) return;
  record.paidUntil = paidUntil;
  record.validUntil = record.cancelledAt ? paidUntil : addDays(paidUntil, RENEWAL_GRACE_DAYS);
  await saveRecord(store, key, record, now);
  await store.putJson(SUBSCRIPTION_PREFIX + subscriptionId, { customerKey: key }, SUBSCRIPTION_SECONDS);
}

/** A subscription changed or ended, perhaps in the Stripe dashboard. Its current state is read, as events can arrive late. */
async function syncRenewal(subscriptionId, deps) {
  const { store, config, fetch, now } = deps;
  const key = await customerOf(subscriptionId, deps);
  if (!key) return;
  const subscription = await stripe.getSubscription(config, subscriptionId, fetch);
  const record = await getRecord(store, key);
  if (!record || record.revokedAt || !record.paidUntil) return;

  const stopped = subscription.status === 'canceled' || Boolean(subscription.cancel_at_period_end || subscription.cancel_at);
  if (stopped === Boolean(record.cancelledAt)) return;
  if (stopped) record.cancelledAt = new Date(now).toISOString();
  else delete record.cancelledAt;
  record.validUntil = stopped ? record.paidUntil : addDays(record.paidUntil, RENEWAL_GRACE_DAYS);
  await saveRecord(store, key, record, now);
}

/** Handles one verified event. Unknown events are ignored. An error means "send it again later". */
async function handleEvent(event, deps) {
  const object = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
      return fulfilOrder(object, deps);
    case 'invoice.paid':
      return renew(object, deps);
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return syncRenewal(object.id, deps);
    default:
      return undefined;
  }
}

const tellOperator = (config, text, idempotencyKey, fetch) =>
  sendEmail(config, { to: config.operatorEmail, subject: 'Vocabloom: action needed', text, idempotencyKey }, fetch);

/**
 * Runs after a withdrawal has been recorded: stops the subscription, confirms the withdrawal to the customer
 * and tells the operator which refund to pay. The withdrawal is already valid, so a step that fails never
 * undoes it: it is logged and included in the message to the operator. Returns true when every step worked.
 */
async function settleWithdrawal(record, { config, fetch, now }) {
  const { sessionId, subscriptionId } = record.stripe;
  const problems = [];
  const attempt = async (name, step) => {
    try { await step(); } catch (error) {
      problems.push(name);
      console.error('Withdrawal of order ' + sessionId + ': could not ' + name + ' (' + error.message + ')');
    }
  };

  if (subscriptionId) await attempt('stop the subscription', () => stripe.endSubscription(config, subscriptionId, fetch));
  await attempt('confirm it to the customer', async () => {
    const session = await stripe.getCheckout(config, sessionId, fetch);
    await sendEmail(config, {
      to: session.customer_details.email,
      ...withdrawalEmail({ label: PLANS[record.plan].label, date: dateOf(now) }),
      idempotencyKey: 'withdrawal/' + sessionId
    }, fetch);
  });
  await attempt('tell the operator', () => tellOperator(config, [
    'A customer withdrew. Pay the refund that is due under section 9 of the terms, in the Stripe dashboard, within 14 days.',
    'Order: ' + sessionId,
    'Subscription: ' + (subscriptionId || 'none'),
    ...(problems.length ? ['This failed and must be done by hand: ' + problems.join('; ')] : [])
  ].join('\n'), 'refund/' + sessionId, fetch));
  return problems.length === 0;
}

module.exports = { canSell, checkoutParams, handleEvent, settleWithdrawal, addMonths };
