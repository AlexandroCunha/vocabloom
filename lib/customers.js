'use strict';
/**
 * Paid customers. A customer logs in with a random access code, and only its SHA-256 hash is stored, so a copy
 * of the database cannot be used to log in. Nothing here holds a name or an e-mail address.
 *
 * A customer has one or more contracts. Each purchase is a contract with its own balance, end date and right to
 * withdraw, so buying a second pack never changes the first.
 *
 *   customer  { kind: 'customer', createdAt, features, branding, contracts, members, codeOff, ownerKey, codeOrder, codeVersion }
 *   contract  { id, plan, createdAt, paidUntil, credits, orderId, subscriptionId, trialUntil, cancelledAt, endedAt, endReason, disputedAt }
 *   pointer   { kind: 'pointer', customerKey }   another code for the same customer: a colleague, a student, or
 *             the owner's new code after the first one was replaced (then `codeOff` is set)
 *
 * Every change goes through updateCustomer, which reads the newest record under a lock. Two changes at the same
 * moment can therefore never undo each other.
 */
const crypto = require('crypto');
const { FEATURES, planOf } = require('./plans');
const { DAY_MS, dateOf, addDays, notOver, endOfMonth, withdrawalAcceptedUntil } = require('./dates');

const KEY_PREFIX = 'vb:customer:';
const CODE_BYTES = 24;          // 192 random bits, shown as 32 characters
const KEPT_AFTER_END_DAYS = 30; // a record stays a little longer than its access, for support and refunds
const NO_END_SECONDS = 2 * 365 * 24 * 60 * 60;
// Stripe takes a renewal payment a little after the period ends, so access must not stop in between.
const RENEWAL_GRACE_DAYS = 2;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LABEL = /^[\p{L}\p{N} .,'()&_-]{1,40}$/u;

const LOCK_SECONDS = 30;
const LOCK_TRIES = 40;
const LOCK_WAIT_MS = 100;

class CustomerError extends Error {
  constructor(code) {
    super(code);
    this.name = 'CustomerError';
    this.code = code;
  }
}

const newAccessCode = () => crypto.randomBytes(CODE_BYTES).toString('base64url');
const keyFor = code => KEY_PREFIX + crypto.createHash('sha256').update(String(code)).digest('hex');

/** A short, non-secret label for a key, for counters and lists. */
const shortId = key => key.slice(KEY_PREFIX.length, KEY_PREFIX.length + 12);

/* ---------- contracts ---------- */

/** The last day of access, with the extra days a renewing subscription needs. Null means no end. */
function accessUntil(contract) {
  if (!contract.paidUntil) return null;
  return contract.subscriptionId && !contract.cancelledAt ? addDays(contract.paidUntil, RENEWAL_GRACE_DAYS) : contract.paidUntil;
}

const isLive = (contract, now) => !contract.endedAt && !contract.disputedAt && notOver(accessUntil(contract), now);
const liveContracts = (customer, now) => customer.contracts.filter(contract => isLive(contract, now));

/** A consumer may withdraw within the legal period (see lib/dates.js). Organisations buy without this right. */
function canWithdraw(contract, now) {
  const plan = planOf(contract.plan);
  return Boolean(plan && plan.buyer !== 'organisation' && !contract.endedAt && notOver(withdrawalAcceptedUntil(contract.createdAt), now));
}

function featuresOf(customer, contracts) {
  const names = new Set(customer.features || []);
  contracts.forEach(contract => planOf(contract.plan).features.forEach(name => names.add(name)));
  return [...names].filter(name => Object.prototype.hasOwnProperty.call(FEATURES, name));
}

/** How many extra codes of a kind the live contracts allow. The owner counts as one of the teachers. */
function seatsFor(contracts, role) {
  const plans = contracts.map(contract => planOf(contract.plan));
  if (role === 'student') return plans.reduce((sum, plan) => sum + (plan.students || 0), 0);
  return Math.max(0, ...plans.map(plan => (plan.teachers || 1) - 1));
}

/** The contracts a person may use: students use student plans, everyone else uses the rest. */
const usableBy = (contracts, role) => contracts.filter(contract => Boolean(planOf(contract.plan).students) === (role === 'student'));

/* ---------- storing ---------- */

function secondsToKeep(customer, now) {
  const ends = customer.contracts.map(contract => (contract.endedAt ? contract.endedAt.slice(0, 10) : accessUntil(contract)));
  if (!ends.length || ends.includes(null)) return NO_END_SECONDS;
  const last = Math.max(...ends.map(Date.parse), now) + DAY_MS;
  return Math.ceil((last + KEPT_AFTER_END_DAYS * DAY_MS - now) / 1000);
}

/**
 * Saves a customer, and keeps their other codes for just as long. The other codes are saved first: alone, they
 * open nothing. If something fails in between, the same change can simply be made again. They are saved together,
 * so a large team does not hold the lock for long.
 */
async function saveCustomer(store, key, customer, now) {
  const seconds = secondsToKeep(customer, now);
  const pointers = [...customer.members.map(member => member.key), ...(customer.ownerKey ? [customer.ownerKey] : [])];
  await Promise.all(pointers.map(pointer => store.putJson(pointer, { kind: 'pointer', customerKey: key }, seconds)));
  await store.putJson(key, customer, seconds);
}

/** The stored customer whatever its state, including ended ones. Never use it to let someone in. */
async function getCustomer(store, key) {
  const record = typeof key === 'string' && key.startsWith(KEY_PREFIX) ? await store.getJson(key) : null;
  return record && record.kind === 'customer' ? record : null;
}

async function withLock(store, key, run) {
  const lock = 'vb:lock:' + key;
  for (let attempt = 0; attempt < LOCK_TRIES; attempt += 1) {
    if ((await store.hit(lock, LOCK_SECONDS)).count === 1) {
      try { return await run(); } finally { await store.forget(lock); }
    }
    await new Promise(resolve => { setTimeout(resolve, LOCK_WAIT_MS); });
  }
  throw new CustomerError('busy');
}

/**
 * Changes a customer safely: `change(customer)` gets the newest record, or null when there is none, and returns
 * the record to save, or null to leave everything as it is. Keep slow calls (Stripe, e-mail) outside of it.
 */
function updateCustomer(store, key, now, change) {
  return withLock(store, key, async () => {
    const next = change(await getCustomer(store, key));
    if (next) await saveCustomer(store, key, next, now);
    return next;
  });
}

function buildContract({ id, plan, credits = null, paidUntil = null, createdAt, ...rest }) {
  return { id, plan, createdAt, paidUntil, credits: credits ?? planOf(plan).conversions ?? null, ...rest };
}

const buildCustomer = ({ contracts, features = [], createdAt, ...rest }) =>
  ({ kind: 'customer', createdAt, features, branding: null, contracts, members: [], ...rest });

function checkInput({ plan, features, credits, validUntil }, now) {
  if (!planOf(plan)) throw new Error('unknown plan "' + plan + '"');
  for (const feature of features) {
    if (!Object.prototype.hasOwnProperty.call(FEATURES, feature)) throw new Error('unknown feature "' + feature + '"');
  }
  if (credits !== null && (!Number.isInteger(credits) || credits < 0)) throw new Error('credits must be a whole number of 0 or more');
  if (validUntil !== null) {
    if (typeof validUntil !== 'string' || !DATE.test(validUntil) || Number.isNaN(Date.parse(validUntil))) {
      throw new Error('validUntil must be a date such as 2027-12-31');
    }
    if (!notOver(validUntil, now)) throw new Error('validUntil is already in the past');
  }
}

/** Creates a customer by hand. Returns { code, key, customer }. The code is returned once and is not stored. */
async function createCustomer(store, { plan, features = [], credits = null, validUntil = null, now = Date.now() }) {
  checkInput({ plan, features, credits, validUntil }, now);
  const createdAt = new Date(now).toISOString();
  const code = newAccessCode();
  const customer = buildCustomer({
    createdAt,
    features,
    contracts: [buildContract({ id: 'manual-' + crypto.randomBytes(6).toString('hex'), plan, credits, paidUntil: validUntil, createdAt })]
  });
  await saveCustomer(store, keyFor(code), customer, now);
  return { code, key: keyFor(code), customer };
}

/* ---------- logging in ---------- */

/**
 * Who a code belongs to, from the newest record, or null when the code must not open anything:
 * { customerKey, codeKey, role: 'owner' | 'teacher' | 'student', customer, contracts, features }.
 * Sessions keep the key of the code and come through here on every request, so a replaced or removed code, an
 * ended contract and a full team take effect at once.
 */
async function resolveCodeKey(store, codeKey, now = Date.now()) {
  if (typeof codeKey !== 'string' || !codeKey.startsWith(KEY_PREFIX)) return null;
  const found = await store.getJson(codeKey);
  if (!found) return null;
  const customerKey = found.kind === 'pointer' ? found.customerKey : codeKey;
  const customer = found.kind === 'customer' ? found : await getCustomer(store, customerKey);
  if (!customer) return null;

  const live = liveContracts(customer, now);
  const features = featuresOf(customer, live);
  const ownerKey = customer.codeOff ? customer.ownerKey : customerKey;
  if (codeKey === ownerKey) {
    return live.length ? { customerKey, codeKey, role: 'owner', customer, contracts: live, features } : null;
  }
  const member = customer.members.find(item => item.key === codeKey);
  if (!member) return null;
  // After a change to a smaller plan, the oldest codes keep working.
  const place = customer.members.filter(item => item.role === member.role).indexOf(member);
  if (place >= seatsFor(live, member.role)) return null;
  const contracts = usableBy(live, member.role);
  return contracts.length ? { customerKey, codeKey, role: member.role, customer, contracts, features: member.role === 'student' ? [] : features } : null;
}

const resolveCode = (store, code, now) => (code ? resolveCodeKey(store, keyFor(code), now) : Promise.resolve(null));

/* ---------- changes ---------- */

function contractIn(customer, contractId) {
  const contract = customer && customer.contracts.find(item => item.id === contractId);
  if (!contract || contract.endedAt) throw new CustomerError('ended');
  return contract;
}

/**
 * Stops the renewal of a subscription. Access continues to the end of the paid period, or of the month for a
 * subscription that was created by hand. Stop the payments in Stripe before calling this.
 */
function cancelContract(store, key, contractId, now) {
  return updateCustomer(store, key, now, customer => {
    const contract = contractIn(customer, contractId);
    if (!planOf(contract.plan).autoRenew) throw new CustomerError('not-subscription');
    contract.cancelledAt = contract.cancelledAt || new Date(now).toISOString();
    if (!contract.subscriptionId) {
      const monthEnd = endOfMonth(now);
      contract.paidUntil = contract.paidUntil && contract.paidUntil < monthEnd ? contract.paidUntil : monthEnd;
    }
    return customer;
  });
}

/** Turns the renewal on again. Do it in Stripe first. */
function resumeContract(store, key, contractId, now) {
  return updateCustomer(store, key, now, customer => {
    delete contractIn(customer, contractId).cancelledAt;
    return customer;
  });
}

/**
 * Withdraws from one contract. Its access ends at once, and nothing can bring it back. The refund is paid by a
 * person: it is never sent automatically, so nobody can use up a pack and get the money back unseen.
 */
function withdrawFromContract(store, key, contractId, now) {
  return updateCustomer(store, key, now, customer => {
    const contract = contractIn(customer, contractId);
    if (planOf(contract.plan).buyer === 'organisation') throw new CustomerError('not-consumer');
    if (!canWithdraw(contract, now)) throw new CustomerError('expired');
    contract.endedAt = new Date(now).toISOString();
    contract.endReason = 'withdrawn';
    return customer;
  });
}

/** Adds a code for a colleague or a student. Returns { code, member }. The code is shown once. */
async function addMember(store, key, { role, label }, now) {
  if (role !== 'teacher' && role !== 'student') throw new CustomerError('bad-role');
  if (typeof label !== 'string' || !LABEL.test(label.trim())) throw new CustomerError('bad-label');
  const code = newAccessCode();
  const member = { key: keyFor(code), role, label: label.trim(), createdAt: new Date(now).toISOString() };
  await updateCustomer(store, key, now, customer => {
    if (!customer) throw new CustomerError('ended');
    const used = customer.members.filter(item => item.role === role).length;
    if (used >= seatsFor(liveContracts(customer, now), role)) throw new CustomerError('no-seats');
    customer.members.push(member);
    return customer;
  });
  return { code, member };
}

async function removeMember(store, key, memberId, now) {
  let removed = null;
  await updateCustomer(store, key, now, customer => {
    removed = customer && customer.members.find(item => shortId(item.key) === memberId);
    if (!removed) throw new CustomerError('not-found');
    customer.members = customer.members.filter(item => item !== removed);
    return customer;
  });
  await store.forget(removed.key);
}

/** Deletes a customer and every code that opens it. Counters expire by themselves or are deleted by the caller. */
async function deleteCustomer(store, key) {
  const customer = await getCustomer(store, key);
  if (!customer) return false;
  for (const member of customer.members) await store.forget(member.key);
  if (customer.ownerKey) await store.forget(customer.ownerKey);
  await store.forget(key);
  return true;
}

module.exports = {
  KEY_PREFIX,
  CustomerError,
  accessUntil,
  addMember,
  buildContract,
  buildCustomer,
  cancelContract,
  canWithdraw,
  createCustomer,
  deleteCustomer,
  getCustomer,
  isLive,
  keyFor,
  liveContracts,
  newAccessCode,
  removeMember,
  resolveCode,
  resolveCodeKey,
  resumeContract,
  saveCustomer,
  seatsFor,
  secondsToKeep,
  shortId,
  updateCustomer,
  usableBy,
  withLock,
  withdrawFromContract
};
