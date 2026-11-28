'use strict';
/**
 * The few Stripe calls Vocabloom makes, and the check that a webhook really comes from Stripe.
 * Replies can hold a customer's e-mail address, so neither replies nor Stripe's own messages are ever logged.
 */
const crypto = require('crypto');

const API = 'https://api.stripe.com/v1';
// Pinned, so a change of the account's default version cannot change the fields read here.
const API_VERSION = '2025-03-31.basil';
const TIMEOUT_MS = 10 * 1000;
const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;

class StripeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StripeError';
  }
}

/** Stripe reads forms, with nested values written as parent[child]. */
function encodeForm(value, prefix = '', form = new URLSearchParams()) {
  Object.entries(value).forEach(([name, item]) => {
    if (item === undefined || item === null) return;
    const key = prefix ? prefix + '[' + name + ']' : name;
    if (typeof item === 'object') encodeForm(item, key, form);
    else form.append(key, String(item));
  });
  return form;
}

async function call(config, method, path, params, fetchImpl) {
  if (!config.stripeSecretKey) throw new StripeError('Stripe is not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await (fetchImpl || globalThis.fetch)(API + path, {
      method,
      headers: {
        authorization: 'Bearer ' + config.stripeSecretKey,
        'stripe-version': API_VERSION,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: params ? encodeForm(params).toString() : undefined,
      signal: controller.signal
    });
    if (!response.ok) throw new StripeError('Stripe answered with status ' + response.status);
    return await response.json();
  } catch (error) {
    throw error instanceof StripeError ? error : new StripeError('Stripe request failed');
  } finally {
    clearTimeout(timer);
  }
}

/** An ID goes into the address of a request, so only Stripe's own format is accepted. */
function checkId(id, prefix) {
  if (typeof id !== 'string' || !new RegExp('^' + prefix + '_[A-Za-z0-9_]+$').test(id)) throw new StripeError('Unexpected Stripe ID');
  return id;
}

const createCheckout = (config, params, fetchImpl) => call(config, 'POST', '/checkout/sessions', params, fetchImpl);
const getCheckout = (config, id, fetchImpl) => call(config, 'GET', '/checkout/sessions/' + checkId(id, 'cs'), null, fetchImpl);
const getSubscription = (config, id, fetchImpl) => call(config, 'GET', '/subscriptions/' + checkId(id, 'sub'), null, fetchImpl);
const stopRenewal = (config, id, fetchImpl) => call(config, 'POST', '/subscriptions/' + checkId(id, 'sub'), { cancel_at_period_end: true }, fetchImpl);

/** Ends a subscription at once. Safe to repeat: one that has already ended is left alone. */
async function endSubscription(config, id, fetchImpl) {
  const subscription = await getSubscription(config, id, fetchImpl);
  if (subscription.status === 'canceled' || subscription.status === 'incomplete_expired') return subscription;
  return call(config, 'DELETE', '/subscriptions/' + checkId(id, 'sub'), null, fetchImpl);
}

/**
 * True when `payload` (the exact text of the request) was signed with our secret in the last five minutes.
 * Several v1 signatures can be present while a secret is being replaced. Every other entry is ignored.
 */
function verifySignature(payload, header, secret, now = Date.now()) {
  if (!secret || typeof header !== 'string') return false;
  const entries = header.split(',').map(entry => {
    const at = entry.indexOf('=');
    return [entry.slice(0, at).trim(), entry.slice(at + 1).trim()];
  });
  const timestamp = (entries.find(([name]) => name === 't') || [])[1];
  if (!/^\d{1,12}$/.test(timestamp || '')) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > SIGNATURE_TOLERANCE_SECONDS) return false;

  const expected = crypto.createHmac('sha256', secret).update(timestamp + '.' + payload).digest();
  return entries.some(([name, value]) => name === 'v1' && /^[0-9a-f]{64}$/.test(value)
    && crypto.timingSafeEqual(Buffer.from(value, 'hex'), expected));
}

module.exports = { StripeError, encodeForm, createCheckout, getCheckout, getSubscription, stopRenewal, endSubscription, verifySignature };
