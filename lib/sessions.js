'use strict';
/**
 * Login sessions. A teacher or customer trades their access code for a session token once. The token is kept
 * in the browser tab (session storage), not in cookies, and the server keeps only its SHA-256 hash, with an expiry.
 * Logging out deletes the record at once.
 */
const crypto = require('crypto');

const KEY_PREFIX = 'vb:session:';
const TOKEN_BYTES = 32;               // 43 characters in base64url
const SESSION_SECONDS = 14 * 24 * 60 * 60;

function keyFor(token) {
  return KEY_PREFIX + crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** What a session remembers about its owner. Never the access code. */
function subjectOf(teacher) {
  return {
    name: teacher.name,
    shared: Boolean(teacher.shared),
    customerKey: teacher.customerKey ?? null,
    plan: teacher.plan ?? null,
    features: [...(teacher.features ?? [])],
    validUntil: teacher.validUntil ?? null,
    credits: teacher.credits ?? null
  };
}

/** Returns { token, expiresAt } (milliseconds). The token is shown to the browser once and never stored. */
async function createSession(store, subject, now = Date.now()) {
  const token = crypto.randomBytes(TOKEN_BYTES).toString('base64url');
  const expiresAt = now + SESSION_SECONDS * 1000;
  await store.putJson(keyFor(token), { subject, expiresAt }, SESSION_SECONDS);
  return { token, expiresAt };
}

/** The subject of a live session, or null for an unknown, empty or expired token. */
async function findSession(store, token, now = Date.now()) {
  if (!token) return null;
  const record = await store.getJson(keyFor(token));
  if (!record || typeof record !== 'object' || !(record.expiresAt > now)) return null;
  return record.subject;
}

async function revokeSession(store, token) {
  if (token) await store.forget(keyFor(token));
}

module.exports = { createSession, findSession, revokeSession, subjectOf, SESSION_SECONDS };
