'use strict';
/**
 * Who is asking? Checks the access code or the login token of a request.
 *
 * Returns an access: { kind, role, name, features, limitId, subject } and, for a paid customer, also
 * { customerKey, codeKey, customer, contracts } from the newest record.
 *   kind      'open' (no code is set up), 'school-code' (a code from ACCESS_CODES) or 'customer'
 *   role      'owner', 'teacher' or 'student'
 *   limitId   what hourly limits count, or null to count the address. People at one school share an address.
 *   subject   what a login session remembers. Never a code.
 */
const crypto = require('crypto');
const { LIMITS } = require('./config');
const { findTeacher } = require('./security');
const { createLimiter } = require('./limits');
const { sendJson, sendTooManyRequests } = require('./http');
const { resolveCode, resolveCodeKey, shortId } = require('./customers');
const { findSession } = require('./sessions');
const { FEATURES } = require('./plans');

/** Generated codes are this long or longer, so they cannot be guessed. Codes in ACCESS_CODES are chosen by people. */
const GENERATED_CODE_CHARS = 32;

/** Used when no access code is configured at all (local development, demos). */
const OPEN_ACCESS = Object.freeze({
  kind: 'open', role: 'teacher', name: 'open', shared: true, features: Object.freeze(Object.keys(FEATURES)), limitId: null, subject: Object.freeze({ open: true })
});

/** Ties a session to a code in ACCESS_CODES without storing it. Removing or changing the code ends the session. */
const teacherMark = (teacher, secret) =>
  crypto.createHmac('sha256', String(secret)).update('vocabloom:teacher:' + teacher.name + ':' + teacher.code).digest('hex').slice(0, 32);

function teacherAccess(teacher, config) {
  return {
    kind: 'school-code',
    role: 'teacher',
    name: teacher.name,
    shared: teacher.shared,
    features: ['share-link'],
    limitId: teacher.shared ? null : 'teacher-' + teacher.name,
    subject: { teacher: teacherMark(teacher, config.clientSecret) }
  };
}

function customerAccess(found) {
  if (!found) return null;
  const name = 'customer-' + shortId(found.codeKey);
  return { ...found, kind: 'customer', name, shared: false, limitId: name, subject: { codeKey: found.codeKey } };
}

/** The access behind a login token, checked against today's codes and the newest customer record. */
async function sessionAccess(store, token, config, now) {
  const subject = await findSession(store, token, now);
  if (!subject) return null;
  if (subject.codeKey) return customerAccess(await resolveCodeKey(store, subject.codeKey, now));
  const teacher = subject.teacher && config.teachers.find(item => teacherMark(item, config.clientSecret) === subject.teacher);
  return teacher ? teacherAccess(teacher, config) : null;
}

function refuse(res) {
  sendJson(res, 401, { error: 'Wrong or missing access code.' });
  return null;
}

/**
 * Returns the access of a request, or null after sending the error response itself.
 * `client` is the fingerprint of the caller's address (see hashClient), never the address.
 */
async function authenticate({ req, res, config, store, client, now = Date.now() }) {
  if (!config.requireCode) return OPEN_ACCESS;

  // A token and a generated code are far too long to guess, so they are never held back. Otherwise one person's
  // typing mistakes would lock out everyone else at the same school.
  const token = bearerToken(req);
  if (token) return await sessionAccess(store, token, config, now) || refuse(res);

  const code = String(req.headers['x-access-code'] || '');
  if (code.length >= GENERATED_CODE_CHARS) {
    const customer = customerAccess(await resolveCode(store, code, now));
    if (customer) return customer;
  }

  // A client that is over the limit gets no more guesses, not even a correct one.
  const wrongCodes = createLimiter(store, { name: 'wrong', ...LIMITS.wrongCodes });
  const before = await wrongCodes.check(client);
  if (before.limited) {
    sendTooManyRequests(res, before.retryAfter, 'Too many wrong access codes. Try again later.');
    return null;
  }
  const teacher = findTeacher(code, config.teachers);
  if (!teacher) {
    await wrongCodes.hit(client);
    return refuse(res);
  }
  if (before.count > 0) await wrongCodes.reset(client);
  return teacherAccess(teacher, config);
}

/** The token from "Authorization: Bearer <token>", or ''. */
function bearerToken(req) {
  const value = req.headers && req.headers.authorization;
  const match = typeof value === 'string' ? value.match(/^Bearer\s+(\S+)$/i) : null;
  return match ? match[1] : '';
}

module.exports = { authenticate, bearerToken, OPEN_ACCESS };
