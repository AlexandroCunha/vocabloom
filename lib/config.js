'use strict';
/** Every setting the server reads, in one place. Nothing else touches process.env. */

const { legalTextsReady } = require('./legal');

const MB = 1024 * 1024;
const DAY_SECONDS = 24 * 60 * 60;

const LIMITS = Object.freeze({
  // Vercel serverless request bodies are limited to 4.5 MB, and base64 adds a third.
  maxPdfBase64Chars: 4.2 * MB,
  // Wrong access codes: 5 tries per 15 minutes, per client.
  wrongCodes: { limit: 5, windowSeconds: 15 * 60 },
  // Conversions cost money: 20 per hour per client (answers reused from the cache count too).
  conversions: { limit: 20, windowSeconds: 60 * 60 },
  // Short links: how many one client may create per hour, and how many it may open per minute.
  shareCreations: { limit: 30, windowSeconds: 60 * 60 },
  shareReads: { limit: 120, windowSeconds: 60 },
  // Pages a PDF may have. Longer ones are too long for one AI answer anyway.
  maxPdfPages: 20,
  // Payment pages one client may open per hour.
  checkouts: { limit: 10, windowSeconds: 60 * 60 },
  // The public forms that send an e-mail: per client, and per address that would receive one.
  publicForms: { limit: 20, windowSeconds: 60 * 60 },
  publicFormsPerAddress: { limit: 3, windowSeconds: 24 * 60 * 60 },
  // A stored worksheet is the validated JSON and never larger than this.
  maxSharedWorksheetBytes: 200 * 1024
});

const DEFAULTS = Object.freeze({
  dailyLimitPerTeacher: 30,
  dailyLimitTotal: 150,
  dailyLimitPaid: 500,
  cacheTtlDays: 7,
  shareTtlDays: 90
});

const TEACHER_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
/** The example file uses CHANGE-ME codes. If one is deployed by mistake it must never work as a real code. */
const PLACEHOLDER_CODE = /change-me/i;

/**
 * ACCESS_CODES="anna:her-own-long-code,ben:his-own-long-code" gives every teacher a code of their own,
 * so one code can be withdrawn without changing the others. The older single ACCESS_CODE still works
 * and counts as one shared teacher. Entries that are not "name:code" are ignored, and so are placeholder
 * codes copied from .env.example (access is still required, so nobody gets in until a real code is set).
 */
function parseTeachers(accessCodes, accessCode) {
  const teachers = [];
  String(accessCodes || '').split(',').forEach(entry => {
    const separator = entry.indexOf(':');
    if (separator < 1) return;
    const name = entry.slice(0, separator).trim().toLowerCase();
    const code = entry.slice(separator + 1).trim();
    if (TEACHER_NAME.test(name) && code && !PLACEHOLDER_CODE.test(code) && !teachers.some(teacher => teacher.name === name)) {
      teachers.push({ name, code, shared: false });
    }
  });
  if (accessCode && !PLACEHOLDER_CODE.test(accessCode) && !teachers.some(teacher => teacher.name === 'shared')) {
    teachers.push({ name: 'shared', code: accessCode, shared: true });
  }
  return teachers;
}

/** STRIPE_PRICES="teacher:price_123,credits:price_456" links a plan to its Stripe price. Anything else is ignored. */
function parsePrices(value) {
  const prices = {};
  String(value || '').split(',').forEach(entry => {
    const match = entry.trim().match(/^([a-z0-9-]+):(price_[A-Za-z0-9]+)$/);
    if (match) prices[match[1]] = match[2];
  });
  return prices;
}

/** A whole number from the environment, or the fallback when it is missing or not a valid number. */
function readWholeNumber(value, fallback, min) {
  if (value === undefined || String(value).trim() === '') return fallback;
  const number = Number(value);
  return Number.isInteger(number) && number >= min ? Math.min(number, 100000) : fallback;
}

/** Read at request time so tests (and a redeploy with new variables) see the current values. */
function readConfig(env = process.env) {
  const apiKey = env.ANTHROPIC_API_KEY || '';
  return {
    // Any access setting at all means a code is required, even if none of the entries could be read:
    // a typo must lock people out, never open the door.
    // On the live site a code is always required, so an empty configuration can never open the door.
    requireCode: Boolean(env.ACCESS_CODES || env.ACCESS_CODE) || env.VERCEL_ENV === 'production',
    teachers: parseTeachers(env.ACCESS_CODES, env.ACCESS_CODE),
    apiKey,
    apiUrl: env.ANTHROPIC_API_URL || 'https://api.anthropic.com/v1/messages',
    model: env.CLAUDE_MODEL || 'claude-sonnet-5-5',
    // Never on the live site: a customer would get the demo instead of their worksheet.
    mock: env.MOCK === '1' && env.VERCEL_ENV !== 'production',
    production: env.VERCEL_ENV === 'production',
    // Vercel sets VERCEL itself. Only there is the platform's client-address header trustworthy.
    trustPlatformHeaders: Boolean(env.VERCEL),
    // E-mail (Resend) sends the access codes. The key is set in Vercel, never in the code.
    resendApiKey: env.RESEND_API_KEY || '',
    emailFrom: env.EMAIL_FROM || 'Vocabloom <codes@vocabloom.io>',
    // Where the operator is told about refunds to pay and payments that need attention.
    operatorEmail: env.OPERATOR_EMAIL || '',
    // Payments (Stripe). The keys are set in Vercel, never in the code. Without them nothing can be bought.
    stripeSecretKey: env.STRIPE_SECRET_KEY || '',
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
    stripePrices: parsePrices(env.STRIPE_PRICES),
    // Access codes of online orders are worked out from this secret, so a lost code can be sent again.
    // Keep it safe and do not change it.
    codeSecret: env.ACCESS_CODE_SECRET || '',
    // The login page of Stripe's customer portal, where a customer changes their card and finds invoices.
    portalUrl: /^https:\/\/billing\.stripe\.com\//.test(env.STRIPE_PORTAL_URL || '') ? env.STRIPE_PORTAL_URL : '',
    // Nothing can be sold while a legal page has a gap or is marked as a draft.
    legalTextsReady: legalTextsReady(),
    // Student plans stay closed until every condition in docs/legal/student-mode.md is met.
    studentMode: env.STUDENT_MODE === '1',
    // Stripe Tax is off until there is a VAT registration.
    stripeTax: env.STRIPE_TAX === '1',
    publicUrl: (env.PUBLIC_URL || 'https://vocabloom.io').replace(/\/+$/, ''),
    // Optional shared database (Upstash Redis). The KV_ names are the ones Vercel's marketplace adds.
    redisUrl: env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL || '',
    redisToken: env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || '',
    // 0 means "no limit" for the daily limits and "off" for the cache.
    dailyLimitPerTeacher: readWholeNumber(env.DAILY_LIMIT_PER_TEACHER, DEFAULTS.dailyLimitPerTeacher, 0),
    dailyLimitTotal: readWholeNumber(env.DAILY_LIMIT_TOTAL, DEFAULTS.dailyLimitTotal, 0),
    dailyLimitPaid: readWholeNumber(env.DAILY_LIMIT_PAID, DEFAULTS.dailyLimitPaid, 0),
    cacheTtlSeconds: readWholeNumber(env.CACHE_TTL_DAYS, DEFAULTS.cacheTtlDays, 0) * DAY_SECONDS,
    shareTtlSeconds: readWholeNumber(env.SHARE_TTL_DAYS, DEFAULTS.shareTtlDays, 1) * DAY_SECONDS,
    // Secret that keeps stored client fingerprints from being turned back into IP addresses.
    clientSecret: env.RATE_LIMIT_SECRET || apiKey || 'vocabloom-local-development'
  };
}

module.exports = { LIMITS, DEFAULTS, DAY_SECONDS, readConfig, parseTeachers, parsePrices };
