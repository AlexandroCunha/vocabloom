'use strict';
/**
 * Paid customers. A customer is identified by an access code that is sent to them by email. The code is
 * random, and only its SHA-256 hash is stored, so a copy of the database cannot be used to log in.
 * Records live in the shared store (Redis) and expire after their validity, so nothing is kept longer than needed.
 */
const crypto = require('crypto');
const { FEATURES, PLANS } = require('./plans');

const KEY_PREFIX = 'vb:customer:';
const CODE_BYTES = 24;          // 192 random bits, shown as 32 characters
const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_MS = 30 * DAY_MS;   // a record stays a little longer than its validity, for the support window
const DEFAULT_TTL_SECONDS = 2 * 365 * 24 * 60 * 60;
const WITHDRAWAL_MS = 14 * DAY_MS;   // the statutory cooling-off period for consumers
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function newAccessCode() {
  return crypto.randomBytes(CODE_BYTES).toString('base64url');
}

function keyFor(code) {
  return KEY_PREFIX + crypto.createHash('sha256').update(String(code)).digest('hex');
}

function checkInput({ plan, features, credits, validUntil }, now) {
  if (typeof plan !== 'string' || !has(PLANS, plan)) {
    throw new Error('plan must be one of: ' + Object.keys(PLANS).join(', '));
  }
  for (const feature of features) {
    if (!has(FEATURES, feature)) throw new Error('unknown feature "' + feature + '"');
  }
  if (credits !== null && (!Number.isInteger(credits) || credits < 0)) {
    throw new Error('credits must be a whole number of 0 or more');
  }
  if (validUntil !== null) {
    if (typeof validUntil !== 'string' || !DATE.test(validUntil) || Number.isNaN(Date.parse(validUntil))) {
      throw new Error('validUntil must be a date such as 2027-12-31');
    }
    if (Date.parse(validUntil) + DAY_MS <= now) throw new Error('validUntil is already in the past');
  }
}

/** How long the store keeps a record: until its validity ends, plus a grace period, or two years without a validity. */
function ttlSecondsFor(validUntil, now) {
  return validUntil
    ? Math.max(DAY_MS / 1000, Math.ceil((Date.parse(validUntil) + GRACE_MS - now) / 1000))
    : DEFAULT_TTL_SECONDS;
}

/** A checked customer record, not stored yet. */
function buildRecord({ plan, features = [], credits = null, validUntil = null, now = Date.now() }) {
  const included = has(PLANS, plan) ? PLANS[plan].features : [];
  const plannedFeatures = [...new Set([...included, ...features])];
  checkInput({ plan, features: plannedFeatures, credits, validUntil }, now);

  return {
    plan,
    features: plannedFeatures,
    credits,
    validUntil,
    createdAt: new Date(now).toISOString()
  };
}

/**
 * Creates a customer and returns { code, record }. The code is returned once, so it can be emailed;
 * it is not stored anywhere in readable form.
 */
async function createCustomer(store, options) {
  const now = options.now ?? Date.now();
  const code = newAccessCode();
  const record = buildRecord({ ...options, now });
  await saveRecord(store, keyFor(code), record, now);
  return { code, record };
}

/** The stored record whatever its state, including withdrawn and expired ones. Never use it to let someone in. */
async function getRecord(store, key) {
  const record = await store.getJson(key);
  return record && typeof record === 'object' ? record : null;
}

/** A short, non-secret label for a customer: the start of the hash, never the code. */
function customerId(code) {
  return 'customer-' + keyFor(code).slice(KEY_PREFIX.length, KEY_PREFIX.length + 12);
}

/**
 * The live record behind a customer key, or null when it is unknown, withdrawn, or past its validity.
 * Sessions and the account actions use the key, so a withdrawn customer is refused everywhere at once.
 */
async function findCustomerByKey(store, key, now = Date.now()) {
  if (!key) return null;
  const record = await getRecord(store, key);
  if (!record) return null;
  if (record.revokedAt) return null;
  if (record.validUntil && Date.parse(record.validUntil) + DAY_MS <= now) return null;
  return record;
}

/** The customer record for this code, or null when the code is unknown, empty or the customer is not live. */
async function findCustomer(store, code, now = Date.now()) {
  if (!code) return null;
  return findCustomerByKey(store, keyFor(code), now);
}

/** The last day of the month that contains `now`, as YYYY-MM-DD (UTC). */
function endOfMonth(now) {
  const date = new Date(now);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return last.toISOString().slice(0, 10);
}

/** Saves a changed record with the same expiry rule as when it was created. */
async function saveRecord(store, key, record, now) {
  await store.putJson(key, record, ttlSecondsFor(record.validUntil, now));
}

/**
 * Cancels the renewal of a subscription. Access continues until the end of the period that was paid for.
 * A customer created by hand has no paid period, so the end of the month is used (or the validity already
 * set, if that is earlier).
 *
 * `stopRenewal(record)` stops the payments first. If it fails, nothing changes here, so a customer is never
 * told that a subscription has stopped while it is still being charged.
 */
async function cancelSubscription(store, key, now = Date.now(), stopRenewal = async () => {}) {
  const record = await findCustomerByKey(store, key, now);
  if (!record) throw Object.assign(new Error('ended'), { code: 'ended' });
  if (!PLANS[record.plan] || !PLANS[record.plan].autoRenew) {
    throw Object.assign(new Error('not-subscription'), { code: 'not-subscription' });
  }
  await stopRenewal(record);
  const monthEnd = endOfMonth(now);
  record.validUntil = record.paidUntil
    || (record.validUntil && record.validUntil < monthEnd ? record.validUntil : monthEnd);
  record.cancelledAt = new Date(now).toISOString();
  await saveRecord(store, key, record, now);
  return record;
}

/**
 * Withdraws from the contract within the 14-day cooling-off period. Access ends at once, and the customer is
 * owed a refund. The operator is told and pays it in Stripe: it is never sent automatically, so nobody can use
 * up a whole pack and get the money back without a person looking at it.
 */
async function withdrawFromContract(store, key, now = Date.now()) {
  const record = await findCustomerByKey(store, key, now);
  if (!record) throw Object.assign(new Error('ended'), { code: 'ended' });
  if (now - Date.parse(record.createdAt) > WITHDRAWAL_MS) {
    throw Object.assign(new Error('expired'), { code: 'expired' });
  }
  record.revokedAt = new Date(now).toISOString();
  record.refundDue = true;
  await saveRecord(store, key, record, now);
  return record;
}

/** What the customer may see about their account. Never the code, never the stored hash. */
function accountView(teacher) {
  return {
    plan: teacher.plan || 'legacy',
    features: [...(teacher.features || [])],
    validUntil: teacher.paidUntil ?? teacher.validUntil ?? null,
    credits: teacher.credits ?? null
  };
}

/** The account view for a stored customer, with what they can still do: cancel, and withdraw within 14 days. */
function customerAccountView(record, now = Date.now()) {
  return {
    ...accountView(record),
    cancelled: Boolean(record.cancelledAt),
    canCancel: Boolean(PLANS[record.plan] && PLANS[record.plan].autoRenew && !record.cancelledAt),
    canWithdraw: now - Date.parse(record.createdAt) <= WITHDRAWAL_MS
  };
}

module.exports = {
  buildRecord,
  createCustomer,
  getRecord,
  saveRecord,
  findCustomer,
  findCustomerByKey,
  cancelSubscription,
  withdrawFromContract,
  accountView,
  customerAccountView,
  customerId,
  keyFor,
  newAccessCode
};
