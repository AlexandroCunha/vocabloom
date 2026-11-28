'use strict';
/**
 * What happens between a payment and an access code, and everything Stripe tells us afterwards.
 *
 * Every function here can safely run twice, because Stripe repeats an event until it gets a success reply and
 * can deliver events out of order. The code of an order is worked out from the order and ACCESS_CODE_SECRET, so
 * a repeat produces the same code and the same customer, never a second one.
 *
 * `store` must be the shared database with no memory fallback: a paid order that is only in one server's
 * memory would be lost. When the database does not answer, the error makes Stripe try again later.
 */
const crypto = require('crypto');
const { planOf } = require('./plans');
const { CONSENTS, EU_COUNTRIES, TERMS_VERSION } = require('./legal');
const { dateOf, addMonths } = require('./dates');
const stripe = require('./stripe');
const { sendEmail, tellOperator, purchaseEmail, codeEmail, withdrawalEmail, reminderEmail, closedOrderEmail } = require('./email');
const {
  KEY_PREFIX, CustomerError, buildContract, buildCustomer, getCustomer, isLive, keyFor, liveContracts, secondsToKeep, seatsFor, updateCustomer, withLock
} = require('./customers');
const { usageOf } = require('./quota');

const APP = 'vocabloom';   // marks our payments: the same Stripe account may be used for something else
const ORDER_PREFIX = 'vb:order:';
const SUBSCRIPTION_PREFIX = 'vb:subscription:';
const TRIAL_PREFIX = 'vb:trial:';
const SENT_PREFIX = 'vb:sent:';
const DAY_SECONDS = 24 * 60 * 60;
const ORDER_MIN_SECONDS = 90 * DAY_SECONDS;         // longer than Stripe can repeat an event
const SUBSCRIPTION_SECONDS = 400 * DAY_SECONDS;     // starts again with every paid renewal
const TRIAL_SECONDS = 2 * 365 * DAY_SECONDS;
const MIN_SECRET_CHARS = 32;

/** An error that only means "another event has to arrive first". Stripe repeats the event, so nobody is alerted. */
class NotYetError extends Error {}

const mark = (config, text) => crypto.createHmac('sha256', config.codeSecret).update(text).digest('base64url');

/** The code of an order. `version` goes up when the code is replaced; 'student' is the student's own code. */
const orderCode = (config, orderId, version) => mark(config, 'vocabloom access code v1:' + orderId + ':' + version);

const euro = amount => '€' + (Number.isInteger(amount) ? String(amount) : amount.toFixed(2));

function priceText(session, plan) {
  if (!session.amount_total || !session.currency) return euro(plan.priceEur);   // a trial costs nothing today
  return (session.amount_total / 100).toFixed(2) + ' ' + String(session.currency).toUpperCase();
}

/* ---------- starting an order ---------- */

/** A plan that can be bought online right now: a price is set, and everything needed to deliver it works. */
function canSell(config, store, planKey) {
  const plan = planOf(planKey);
  return Boolean(plan && config.legalTextsReady && (!plan.needsStudentMode || config.studentMode)
    && config.stripePrices[planKey] && config.stripeSecretKey && config.stripeWebhookSecret
    && config.codeSecret.length >= MIN_SECRET_CHARS && config.resendApiKey && config.operatorEmail && store.shared);
}

const normalEmail = email => String(email).trim().toLowerCase().replace(/\+[^@]*@/, '@');
const trialMark = (config, kind, value) => TRIAL_PREFIX + mark(config, 'trial:' + kind + ':' + value);

/** True when this address has already had its free trial. */
const trialUsed = async (config, store, email) => Boolean(await store.getJson(trialMark(config, 'email', normalEmail(email))));

/**
 * Why an existing customer cannot add this plan, or ''. Packs can always be added, and the same school plan adds
 * 12 months. Two subscriptions at once, or a change between school plans, would charge for the same thing twice.
 */
function problemWithAdding(customer, planKey, now) {
  const plan = planOf(planKey);
  const live = liveContracts(customer, now);
  if (plan.autoRenew && live.some(contract => contract.plan === planKey && !contract.cancelledAt)) return 'You already have this plan.';
  if (plan.autoRenew && live.some(contract => contract.plan === planKey)) return 'You still have this plan. Open "My plan" to turn its renewal on again.';
  if (plan.teachers && live.some(contract => planOf(contract.plan).teachers && contract.plan !== planKey)) {
    return 'To change to another school plan, please write to us, so that you do not pay twice.';
  }
  return '';
}

function payNotice(plan, trial) {
  if (trial) {
    return 'Nothing is charged today. After ' + plan.trial.days + ' days the plan starts by itself and costs ' + euro(plan.priceEur) + ' each month, until you stop it.';
  }
  return plan.autoRenew
    ? 'This is an order with an obligation to pay: ' + euro(plan.priceEur) + ' now and then each month, until you stop it.'
    : 'This is an order with an obligation to pay: one payment of ' + euro(plan.priceEur) + '. It does not renew.';
}

/** `order` = { plan, trial, country, email, consents, customerKey, now }, already checked. */
function checkoutParams(config, order) {
  const plan = planOf(order.plan);
  const metadata = {
    app: APP,
    plan: order.plan,
    country: order.country,
    consents: order.consents.join(','),
    consent_at: new Date(order.now).toISOString(),
    terms_version: TERMS_VERSION,
    ...(order.trial ? { trial: '1' } : {}),
    ...(order.customerKey ? { customer: order.customerKey.slice(KEY_PREFIX.length) } : {})
  };
  return {
    mode: plan.autoRenew ? 'subscription' : 'payment',
    line_items: [{ price: config.stripePrices[order.plan], quantity: 1 }],
    metadata,
    locale: 'en',
    billing_address_collection: 'required',
    ...(order.email ? { customer_email: order.email } : {}),
    ...(plan.autoRenew
      ? { subscription_data: { metadata, ...(order.trial ? { trial_period_days: plan.trial.days } : {}) } }
      : {
        payment_intent_data: { metadata },
        customer_creation: 'always',
        // An organisation needs an invoice. Stripe charges for it, so packs get Stripe's free receipt instead.
        ...(plan.buyer === 'organisation' ? { invoice_creation: { enabled: true } } : {})
      }),
    ...(config.stripeTax ? { automatic_tax: { enabled: true }, tax_id_collection: { enabled: true } } : {}),
    custom_text: { submit: { message: payNotice(plan, order.trial) } },
    success_url: config.publicUrl + '/thanks.html',
    cancel_url: config.publicUrl + '/'
  };
}

/* ---------- a completed order ---------- */

const isStopped = subscription => subscription.status === 'canceled' || Boolean(subscription.cancel_at_period_end || subscription.cancel_at);

/** The end of the period a subscription is in. This API version keeps it on the subscription's items. */
function periodEnd(subscription) {
  const ends = ((subscription.items && subscription.items.data) || []).map(item => item.current_period_end).filter(Number.isFinite);
  if (!ends.length) throw new Error('subscription ' + subscription.id + ' has no period end');
  return dateOf(Math.max(...ends) * 1000);
}

/** Sends an e-mail once, even when Stripe repeats the event days later. */
async function sendOnce(store, config, key, message, fetch) {
  if (await store.getJson(SENT_PREFIX + key)) return;
  await sendEmail(config, { ...message, idempotencyKey: key }, fetch);
  await store.putJson(SENT_PREFIX + key, { sent: true }, ORDER_MIN_SECONDS);
}

/** One trial per address and per card. Returns false when either was already used by another order. */
async function claimTrial(session, subscription, { store, config, fetch }) {
  const marks = [trialMark(config, 'email', normalEmail(session.customer_details.email))];
  if (subscription.default_payment_method) {
    const method = await stripe.getPaymentMethod(config, subscription.default_payment_method, fetch);
    if (method.card && method.card.fingerprint) marks.push(trialMark(config, 'card', method.card.fingerprint));
  }
  return withLock(store, 'trial', async () => {
    for (const key of marks) {
      const used = await store.getJson(key);
      if (used && used.order !== session.id) return false;
    }
    for (const key of marks) await store.putJson(key, { order: session.id }, TRIAL_SECONDS);
    return true;
  });
}

/** An order that cannot be delivered: nothing renews, the buyer is told why, and any refund is asked for. */
async function closeOrder(session, reason, { store, config, fetch }) {
  const paid = session.amount_total > 0;
  if (session.subscription) {
    await stripe.endSubscription(config, session.subscription, fetch);
    await store.putJson(SUBSCRIPTION_PREFIX + session.subscription, { closed: true }, SUBSCRIPTION_SECONDS);
  }
  await sendOnce(store, config, 'closed/' + session.id, {
    to: session.customer_details.email,
    ...closedOrderEmail({ reason, paid, orderId: session.id, publicUrl: config.publicUrl })
  }, fetch);
  if (paid) {
    await tellOperator(config, 'Order ' + session.id + ' was not delivered (' + reason + '). Refund it in full in the Stripe dashboard within 14 days.', 'closed-refund/' + session.id, fetch);
  }
  await store.putJson(ORDER_PREFIX + session.id, { closed: reason }, ORDER_MIN_SECONDS);
}

/** When a contract that starts with this order ends. The same school plan bought again adds 12 months. */
function licenceEnd(customer, planKey, boughtAt) {
  const current = planOf(planKey).teachers
    ? customer.contracts.filter(contract => contract.plan === planKey && contract.paidUntil && isLive(contract, boughtAt)).map(contract => contract.paidUntil)
    : [];
  return addMonths(Math.max(boughtAt, ...current.map(date => Date.parse(date))), 12);
}

/** A completed and paid order: creates or extends the customer, and e-mails the code and the confirmation. */
async function fulfilOrder(session, deps) {
  const { store, config, fetch, now } = deps;
  const metadata = session.metadata || {};
  if (metadata.app !== APP || session.payment_status === 'unpaid') return;
  const plan = planOf(metadata.plan);
  const details = session.customer_details || {};
  if (!plan || !details.email) throw new Error('order ' + session.id + ' has no known plan or no e-mail address');

  const orderKey = ORDER_PREFIX + session.id;
  const order = await store.getJson(orderKey);
  if (order && (order.emailedAt || order.closed || order.deleted)) return;

  const country = details.address && details.address.country;
  if (!Object.prototype.hasOwnProperty.call(EU_COUNTRIES, country || '')) return closeOrder(session, 'country', deps);

  const subscription = session.subscription ? await stripe.getSubscription(config, session.subscription, fetch) : null;
  const trialing = Boolean(metadata.trial && subscription && subscription.trial_end);
  if (trialing && !(await claimTrial(session, subscription, deps))) return closeOrder(session, 'trial', deps);

  // Where the purchase goes: an account the buyer was logged in to, or a new one. An order that was started
  // keeps its account, whatever has changed since.
  const code = orderCode(config, session.id, 0);
  const chosen = metadata.customer ? KEY_PREFIX + metadata.customer : null;
  const key = order ? order.customerKey : (chosen && await getCustomer(store, chosen) ? chosen : keyFor(code));
  const isNew = order ? order.isNew : key !== chosen;
  if (isNew && key !== keyFor(code)) {
    throw new Error('order ' + session.id + ' was started with another ACCESS_CODE_SECRET and needs attention');
  }
  await store.putJson(orderKey, { customerKey: key, isNew }, ORDER_MIN_SECONDS);

  const boughtAt = session.created * 1000;   // not "now", so a late or repeated event cannot add time
  const createdAt = new Date(boughtAt).toISOString();
  const studentCode = plan.students ? orderCode(config, session.id, 'student') : null;
  await updateCustomer(store, key, now, found => {
    if (found && found.contracts.some(contract => contract.id === session.id)) return null;
    const customer = found || buildCustomer({ createdAt, contracts: [], codeOrder: session.id, codeVersion: 0 });
    customer.contracts.push(buildContract({
      id: session.id,
      plan: metadata.plan,
      createdAt,
      paidUntil: subscription ? periodEnd(subscription) : licenceEnd(customer, metadata.plan, boughtAt),
      orderId: session.id,
      subscriptionId: session.subscription || null,
      ...(trialing && subscription.status === 'trialing' ? { trialUntil: dateOf(subscription.trial_end * 1000) } : {}),
      ...(subscription && isStopped(subscription) ? { cancelledAt: new Date(now).toISOString() } : {})
    }));
    if (studentCode) {
      // The new code takes the place of the codes of earlier student plans that have ended.
      const seats = seatsFor(liveContracts(customer, now), 'student');
      const students = customer.members.filter(member => member.role === 'student');
      const kept = seats > 1 ? students.slice(-(seats - 1)) : [];
      customer.members = customer.members.filter(member => member.role !== 'student' || kept.includes(member));
      customer.members.push({ key: keyFor(studentCode), role: 'student', label: 'Student', createdAt });
    }
    return customer;
  });

  const customer = await getCustomer(store, key);
  const contract = customer && customer.contracts.find(item => item.id === session.id);
  if (!contract) throw new Error('order ' + session.id + ' was not saved');
  if (session.subscription) await store.putJson(SUBSCRIPTION_PREFIX + session.subscription, { customerKey: key }, SUBSCRIPTION_SECONDS);

  const consents = String(metadata.consents || '').split(',').filter(name => Object.prototype.hasOwnProperty.call(CONSENTS, name));
  await sendEmail(config, {
    to: details.email,
    ...purchaseEmail({
      code: isNew ? code : null,
      studentCode,
      label: plan.label,
      price: priceText(session, plan),
      renews: Boolean(plan.autoRenew),
      paidUntil: contract.paidUntil,
      trialUntil: contract.trialUntil,
      orderId: session.id,
      boughtAt,
      consents,
      consumer: plan.buyer !== 'organisation',
      publicUrl: config.publicUrl
    }),
    idempotencyKey: 'purchase/' + session.id
  }, fetch);
  await store.putJson(orderKey, { customerKey: key, isNew, emailedAt: new Date(now).toISOString() },
    Math.max(ORDER_MIN_SECONDS, secondsToKeep(customer, now)));
}

/* ---------- subscriptions ---------- */

/**
 * The customer key behind a subscription, or null when it is not ours or its order was closed. If it is ours
 * but its order has not been handled yet, Stripe has to send the event again later.
 */
async function customerOf(subscriptionId, { store, config, fetch }) {
  const link = await store.getJson(SUBSCRIPTION_PREFIX + subscriptionId);
  if (link) return link.customerKey || null;
  const subscription = await stripe.getSubscription(config, subscriptionId, fetch);
  if (!subscription.metadata || subscription.metadata.app !== APP) return null;
  throw new NotYetError('subscription ' + subscriptionId + ' has no customer yet');
}

/** The customer, with the contract of a subscription, or null when there is nothing to change. */
async function contractOf(subscriptionId, deps) {
  const key = subscriptionId ? await customerOf(subscriptionId, deps) : null;
  const customer = key && await getCustomer(deps.store, key);
  const contract = customer && customer.contracts.find(item => item.subscriptionId === subscriptionId);
  return contract ? { key, customer, contract } : null;
}

/** Newer API versions moved the subscription of an invoice, and the webhook's version is set in Stripe. */
function subscriptionOfInvoice(invoice) {
  const details = invoice.parent && invoice.parent.subscription_details;
  return (details && details.subscription) || invoice.subscription || null;
}

function invoiceEnd(invoice) {
  const ends = ((invoice.lines && invoice.lines.data) || []).map(line => line.period && line.period.end).filter(Number.isFinite);
  return ends.length ? dateOf(Math.max(...ends) * 1000) : null;
}

/** A paid invoice: access lasts until the end of the period that invoice paid for. */
async function renew(invoice, deps) {
  const { store, config, fetch, now } = deps;
  const subscriptionId = subscriptionOfInvoice(invoice);
  const found = await contractOf(subscriptionId, deps);
  if (!found) {
    // A payment that arrives long after the access has ended can find that the account was already deleted.
    if (subscriptionId && await customerOf(subscriptionId, deps)) {
      await tellOperator(config, 'Invoice ' + invoice.id + ' was paid, but the account of subscription ' + subscriptionId
        + ' was already deleted. Stop the subscription, refund the invoice and write to the customer.', 'no-account/' + invoice.id, fetch);
    }
    return;
  }

  if (found.contract.endedAt) {
    // Stopping the subscription must have failed when the contract ended. Stop it now and say so. The first
    // invoice can simply arrive late, and it is already part of the refund notice.
    await stripe.endSubscription(config, subscriptionId, fetch);
    if (invoice.billing_reason !== 'subscription_create') {
      await tellOperator(config, 'Refund to pay: invoice ' + invoice.id + ' was paid after the contract had ended. Subscription ' + subscriptionId + ' is now stopped.', 'late-invoice/' + invoice.id, fetch);
    }
    return;
  }

  const paidUntil = invoiceEnd(invoice);
  if (!paidUntil) throw new Error('invoice ' + invoice.id + ' has no period');
  const saved = await updateCustomer(store, found.key, now, customer => {
    const contract = customer && customer.contracts.find(item => item.subscriptionId === subscriptionId);
    if (!contract || (contract.paidUntil && paidUntil <= contract.paidUntil)) return null;
    contract.paidUntil = paidUntil;
    // The invoice for the trial itself is free and ends with it. Any later one means the plan has started.
    if (contract.trialUntil && paidUntil > contract.trialUntil) delete contract.trialUntil;
    return customer;
  });
  if (!saved) return;
  await store.putJson(SUBSCRIPTION_PREFIX + subscriptionId, { customerKey: found.key }, SUBSCRIPTION_SECONDS);
  const order = await store.getJson(ORDER_PREFIX + found.contract.orderId);
  if (order) await store.putJson(ORDER_PREFIX + found.contract.orderId, order, Math.max(ORDER_MIN_SECONDS, secondsToKeep(saved, now)));
}

/** A subscription changed or ended, perhaps in Stripe. Its current state is read, as events can arrive late. */
async function syncRenewal(subscriptionId, deps) {
  const { store, config, fetch, now } = deps;
  const found = await contractOf(subscriptionId, deps);
  if (!found) return;
  const stopped = isStopped(await stripe.getSubscription(config, subscriptionId, fetch));
  await updateCustomer(store, found.key, now, customer => {
    const contract = customer && customer.contracts.find(item => item.subscriptionId === subscriptionId);
    if (!contract || contract.endedAt || stopped === Boolean(contract.cancelledAt)) return null;
    if (stopped) contract.cancelledAt = new Date(now).toISOString();
    else delete contract.cancelledAt;
    return customer;
  });
}

/** Tells a customer before a trial becomes a paid plan, and before each renewal. */
async function remind(subscriptionId, { trial, date, amount, currency }, deps) {
  const { store, config, fetch } = deps;
  const found = await contractOf(subscriptionId, deps);
  if (!found || found.contract.endedAt) return;
  const subscription = await stripe.getSubscription(config, subscriptionId, fetch);
  // While a trial runs, only the trial reminder is sent.
  if (isStopped(subscription) || (subscription.status === 'trialing') !== trial) return;
  const plan = planOf(found.contract.plan);
  const session = await stripe.getCheckout(config, found.contract.orderId, fetch);
  await sendOnce(store, config, (trial ? 'trial-end/' : 'renewal/') + subscriptionId + '/' + date, {
    to: session.customer_details.email,
    ...reminderEmail({
      trial,
      label: plan.label,
      price: amount ? (amount / 100).toFixed(2) + ' ' + String(currency).toUpperCase() : euro(plan.priceEur),
      date,
      publicUrl: config.publicUrl
    })
  }, fetch);
}

/* ---------- refunds and disputes made in Stripe ---------- */

/** The contract a payment paid for: { key, contract, isCurrent }, or null. */
async function contractOfPayment(paymentIntent, deps) {
  const { store, config, fetch } = deps;
  if (!paymentIntent) return null;
  const session = (await stripe.findCheckouts(config, { paymentIntent }, fetch)).find(item => item.metadata && item.metadata.app === APP);
  if (session) {
    const order = await store.getJson(ORDER_PREFIX + session.id);
    const customer = order && order.customerKey && await getCustomer(store, order.customerKey);
    const contract = customer && customer.contracts.find(item => item.id === session.id);
    return contract ? { key: order.customerKey, contract, isCurrent: true } : null;
  }
  const invoice = await stripe.findInvoiceOf(config, paymentIntent, fetch);
  const found = invoice && await contractOf(subscriptionOfInvoice(invoice), deps);
  return found ? { ...found, isCurrent: !found.contract.paidUntil || invoiceEnd(invoice) >= found.contract.paidUntil } : null;
}

async function endContract(found, reason, { store, config, fetch, now }) {
  // Access ends first. If stopping the subscription fails, Stripe repeats the event and it is tried again.
  await updateCustomer(store, found.key, now, customer => {
    const contract = customer && customer.contracts.find(item => item.id === found.contract.id);
    if (!contract || contract.endedAt) return null;
    contract.endedAt = new Date(now).toISOString();
    contract.endReason = reason;
    return customer;
  });
  if (found.contract.subscriptionId) await stripe.endSubscription(config, found.contract.subscriptionId, fetch);
}

/** A full refund of the current period ends the contract. A partial one, or one for an older period, does not. */
async function applyRefund(charge, deps) {
  if (!charge.refunded) return;
  const found = await contractOfPayment(charge.payment_intent, deps);
  if (found && found.isCurrent) await endContract(found, 'refunded', deps);
}

const DISPUTE_OVER = new Set(['won', 'warning_closed', 'prevented']);
const ONLY_A_QUESTION = new Set(['warning_needs_response', 'warning_under_review']);

/** While a payment is disputed, its contract is paused. The newest state is read, as events can arrive late. */
async function applyDispute(disputeId, deps) {
  const { store, config, fetch, now } = deps;
  const dispute = await stripe.getDispute(config, disputeId, fetch);
  const found = await contractOfPayment(dispute.payment_intent, deps);
  if (!found) return;
  if (dispute.status === 'lost') await endContract(found, 'dispute-lost', deps);
  else {
    const over = DISPUTE_OVER.has(dispute.status);
    await updateCustomer(store, found.key, now, customer => {
      const contract = customer && customer.contracts.find(item => item.id === found.contract.id);
      if (!contract || contract.endedAt || ONLY_A_QUESTION.has(dispute.status)) return null;
      if (over) delete contract.disputedAt;
      else contract.disputedAt = contract.disputedAt || new Date(now).toISOString();
      return customer;
    });
  }
  if (!DISPUTE_OVER.has(dispute.status)) {
    await tellOperator(config, 'A payment is disputed (' + dispute.status + '). Order: ' + found.contract.orderId + '. Answer it in the Stripe dashboard.', 'dispute/' + disputeId + '/' + dispute.status, fetch);
  }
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
    case 'invoice.upcoming': {
      const at = object.next_payment_attempt || object.period_end;
      return remind(subscriptionOfInvoice(object), { trial: false, date: dateOf(at * 1000), amount: object.amount_due, currency: object.currency }, deps);
    }
    case 'customer.subscription.trial_will_end':
      return object.trial_end ? remind(object.id, { trial: true, date: dateOf(object.trial_end * 1000) }, deps) : undefined;
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return syncRenewal(object.id, deps);
    case 'charge.refunded':
      return applyRefund(object, deps);
    case 'charge.dispute.created':
    case 'charge.dispute.updated':
    case 'charge.dispute.closed':
      return applyDispute(object.id, deps);
    default:
      return undefined;
  }
}

/* ---------- withdrawals ---------- */

/**
 * Runs after a withdrawal has been recorded: stops the subscription, confirms the withdrawal to the customer
 * and tells the operator what to refund. The withdrawal is already valid, so a step that fails never undoes
 * it: it is logged and included in the message to the operator. Returns true when every step worked.
 */
async function settleWithdrawal({ key, contract }, { store, config, fetch, now }) {
  const { orderId, subscriptionId } = contract;
  const plan = planOf(contract.plan);
  const problems = [];
  let paid = 'unknown';
  let use = 'Used: unknown';
  const attempt = async (name, step) => {
    try { await step(); } catch (error) {
      problems.push(name);
      console.error('Withdrawal of order ' + orderId + ': could not ' + name + ' (' + error.message + ')');
    }
  };

  if (subscriptionId) await attempt('stop the subscription', () => stripe.endSubscription(config, subscriptionId, fetch));
  await attempt('confirm it to the customer', async () => {
    const session = await stripe.getCheckout(config, orderId, fetch);
    paid = contract.trialUntil ? 'nothing (free trial)' : priceText(session, plan);
    await sendEmail(config, {
      to: session.customer_details.email,
      ...withdrawalEmail({ label: plan.label, orderId, at: now }),
      idempotencyKey: 'withdrawal/' + orderId
    }, fetch);
  });
  await attempt('read what was used', async () => {
    const usage = await usageOf(store, key, contract, now);
    use = 'Used: ' + usage.used + ' of ' + usage.limit + ' ' + usage.unit + '. Share that was not used: '
      + Math.round((usage.limit ? usage.left / usage.limit : 1) * 100) + '%';
  });
  await attempt('tell the operator', () => tellOperator(config, [
    'A customer withdrew. Pay the refund that is due under section 9 of the terms, in the Stripe dashboard, within 14 days.',
    'Order: ' + orderId,
    'Subscription: ' + (subscriptionId || 'none'),
    'Paid at the start: ' + paid + '. Check in Stripe for later payments.',
    use,
    ...(problems.length ? ['This failed and must be done by hand: ' + problems.join('; ')] : [])
  ].join('\n'), 'refund/' + orderId, fetch));
  return problems.length === 0;
}

/* ---------- access codes ---------- */

/** The e-mail address of the first order. Codes go only there, whoever asks and whatever was bought later. */
async function ownerEmail(customer, { config, fetch }) {
  const session = await stripe.getCheckout(config, customer.codeOrder, fetch);
  return session.customer_details.email;
}

/** Replaces the owner's code. The old one stops at once, and the new one is e-mailed to the address of the first order. */
async function replaceCode(key, deps) {
  const { store, config, fetch, now } = deps;
  let oldPointer = null;
  let code = '';
  const customer = await updateCustomer(store, key, now, found => {
    if (!found) throw new CustomerError('ended');
    if (!found.codeOrder) throw new CustomerError('made-by-hand');
    oldPointer = found.ownerKey || null;
    found.codeVersion += 1;
    code = orderCode(config, found.codeOrder, found.codeVersion);
    found.ownerKey = keyFor(code);
    found.codeOff = true;
    return found;
  });
  if (oldPointer) await store.forget(oldPointer);
  await sendEmail(config, {
    to: await ownerEmail(customer, deps),
    ...codeEmail({ code, replaced: true, publicUrl: config.publicUrl }),
    idempotencyKey: 'new-code/' + customer.codeOrder + '/' + customer.codeVersion
  }, fetch);
}

/** Sends the owner's current code again, or a new one when ACCESS_CODE_SECRET has changed since. */
async function resendCode(key, deps) {
  const { store, config, fetch, now } = deps;
  const customer = await getCustomer(store, key);
  if (!customer || !customer.codeOrder) return false;
  const code = orderCode(config, customer.codeOrder, customer.codeVersion);
  if (keyFor(code) !== (customer.codeOff ? customer.ownerKey : key)) {
    await replaceCode(key, deps);
    return true;
  }
  await sendEmail(config, {
    to: await ownerEmail(customer, deps),
    ...codeEmail({ code, replaced: false, publicUrl: config.publicUrl }),
    idempotencyKey: 'code/' + customer.codeOrder + '/' + customer.codeVersion + '/' + Math.floor(now / 60000)
  }, fetch);
  return true;
}

/** Sends the code of every live account whose first order was made with this address. */
async function recoverCodes(email, deps) {
  const { store, config, fetch, now } = deps;
  for (const session of await stripe.findCheckouts(config, { email }, fetch)) {
    if (!session.metadata || session.metadata.app !== APP) continue;
    const order = await store.getJson(ORDER_PREFIX + session.id);
    const customer = order && order.customerKey && await getCustomer(store, order.customerKey);
    if (!customer || customer.codeOrder !== session.id || !liveContracts(customer, now).length) continue;
    await resendCode(order.customerKey, deps);
  }
}

module.exports = {
  APP, ORDER_PREFIX, NotYetError,
  canSell, checkoutParams, endContract, handleEvent, ownerEmail, problemWithAdding, recoverCodes, replaceCode, resendCode, settleWithdrawal, trialUsed
};
