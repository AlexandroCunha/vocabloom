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

/**
 * Creates a customer and returns { code, record }. The code is returned once, so it can be emailed;
 * it is not stored anywhere in readable form.
 */
async function createCustomer(store, { plan, features = [], credits = null, validUntil = null, now = Date.now() }) {
  const included = has(PLANS, plan) ? PLANS[plan].features : [];
  const plannedFeatures = [...new Set([...included, ...features])];
  checkInput({ plan, features: plannedFeatures, credits, validUntil }, now);

  const code = newAccessCode();
  const record = {
    plan,
    features: plannedFeatures,
    credits,
    validUntil,
    createdAt: new Date(now).toISOString()
  };
  const ttlSeconds = validUntil
    ? Math.max(DAY_MS / 1000, Math.ceil((Date.parse(validUntil) + GRACE_MS - now) / 1000))
    : DEFAULT_TTL_SECONDS;
  await store.putJson(keyFor(code), record, ttlSeconds);
  return { code, record };
}

/** A short, non-secret label for a customer: the start of the hash, never the code. */
function customerId(code) {
  return 'customer-' + keyFor(code).slice(KEY_PREFIX.length, KEY_PREFIX.length + 12);
}

/** The customer record for this code, or null when the code is unknown, empty or the validity has ended. */
async function findCustomer(store, code, now = Date.now()) {
  if (!code) return null;
  const record = await store.getJson(keyFor(code));
  if (!record || typeof record !== 'object') return null;
  if (record.validUntil && Date.parse(record.validUntil) + DAY_MS <= now) return null;
  return record;
}

/** What the customer may see about their account. Never the code, never the stored hash. */
function accountView(teacher) {
  return {
    plan: teacher.plan || 'legacy',
    features: [...(teacher.features || [])],
    validUntil: teacher.validUntil ?? null,
    credits: teacher.credits ?? null
  };
}

module.exports = { createCustomer, findCustomer, accountView, customerId, keyFor, newAccessCode };
