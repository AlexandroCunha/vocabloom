'use strict';
/** Who is asking? Checks the access code of a request, with a limit on wrong guesses. */
const { LIMITS } = require('./config');
const { findTeacher } = require('./security');
const { createLimiter } = require('./limits');
const { sendJson, sendTooManyRequests } = require('./http');
const { findCustomer, findCustomerByKey, customerId, keyFor } = require('./customers');
const { findSession } = require('./sessions');

/** Used when no access code is configured at all (local development, demos). */
const OPEN_ACCESS = Object.freeze({ name: 'open', shared: true, plan: 'open', features: Object.freeze([]) });

/** A paid customer, identified by a short hash of the code, so the code itself is never used as a key. */
async function customerFor(store, code, now) {
  const record = await findCustomer(store, code, now);
  if (!record) return null;
  return {
    name: customerId(code),
    shared: false,
    customerKey: keyFor(code),
    plan: record.plan,
    features: record.features,
    validUntil: record.validUntil,
    credits: record.credits
  };
}

/** A session belongs to a customer who may since have withdrawn or expired: check the live record each time. */
async function liveSession(store, token, now) {
  const subject = await findSession(store, token, now);
  if (!subject) return null;
  if (subject.customerKey && !(await findCustomerByKey(store, subject.customerKey, now))) return null;
  return subject;
}

/**
 * Returns the teacher or customer making the request, or null after sending the error response itself.
 * `client` is the fingerprint of the caller's address (see hashClient), never the address.
 */
async function authenticate({ req, res, config, store, client, now = Date.now() }) {
  if (!config.requireCode) return OPEN_ACCESS;

  const wrongCodes = createLimiter(store, { name: 'wrong', ...LIMITS.wrongCodes });
  // Checked before the code is even looked at: a client that is over the limit gets no more guesses,
  // not even a correct one.
  const before = await wrongCodes.check(client);
  if (before.limited) {
    sendTooManyRequests(res, before.retryAfter, 'Too many wrong access codes. Try again later.');
    return null;
  }

  // A session token (after one login with the code) or, for the login itself, the code. A wrong token
  // counts as a wrong guess, exactly like a wrong code.
  const token = bearerToken(req);
  const code = req.headers['x-access-code'] || '';
  const teacher = token
    ? await liveSession(store, token, now)
    : findTeacher(code, config.teachers) || await customerFor(store, code, now);
  if (!teacher) {
    await wrongCodes.hit(client);
    sendJson(res, 401, { error: 'Wrong or missing access code.' });
    return null;
  }
  if (before.count > 0) await wrongCodes.reset(client);
  return teacher;
}

/** The token from "Authorization: Bearer <token>", or ''. */
function bearerToken(req) {
  const value = req.headers && req.headers.authorization;
  const match = typeof value === 'string' ? value.match(/^Bearer\s+(\S+)$/i) : null;
  return match ? match[1] : '';
}

module.exports = { authenticate, bearerToken, OPEN_ACCESS };
