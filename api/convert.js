'use strict';
/**
 * POST /api/convert
 * Body:   { pdf: "<base64 of the PDF>", fresh?: true, conversions?: 2, noPersonalData?: true }
 * Header: authorization: Bearer <token>, or x-access-code
 * Reply:  { worksheet: {...}, cached?: true, personalData?: true }
 *         409 { error, conversions, pages } when a long PDF uses more than one conversion: send the request
 *             again with that number in `conversions` to agree
 *
 * This file only orchestrates one request: who is asking, is the PDF acceptable, may this
 * conversion be paid for, then convert. The details live in lib/.
 */
const fs = require('fs');
const path = require('path');

const { LIMITS, readConfig } = require('../lib/config');
const { findPdfProblem } = require('../lib/pdf');
const { cleanPdf, PdfError } = require('../lib/pdf-file');
const { convertPdf, ConversionError } = require('../lib/claude');
const { normalize } = require('../lib/normalize');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson, sendTooManyRequests, readJsonBody } = require('../lib/http');
const { storeFor } = require('../lib/store');
const { createLimiter, createDailyBudget, utcDay } = require('../lib/limits');
const { authenticate } = require('../lib/access');
const { readCached, writeCached } = require('../lib/cache');
const { usableBy } = require('../lib/customers');
const { conversionsFor, reserveQuota } = require('../lib/quota');
const { PAGES_PER_CONVERSION } = require('../lib/plans');
const { brandFor } = require('../lib/branding');
const { tellOperator } = require('../lib/email');

function readDemoWorksheet() {
  const file = path.join(__dirname, '..', 'public', 'demo.json');
  return normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
}

function respondWithDemo(res) {
  try {
    sendJson(res, 200, { worksheet: readDemoWorksheet(), mock: true });
  } catch (error) {
    sendJson(res, 500, { error: 'Mock data missing.' });
  }
}

/** The server cannot convert: no API key, or it would be open to everyone on the live site. */
const isMisconfigured = config => !config.apiKey || (config.production && !config.requireCode);

const PDF_PROBLEMS = Object.freeze({
  protected: 'This PDF is protected with a password. Save a copy without it and try again.',
  unreadable: 'This PDF could not be read. Open it, use Print and "Save as PDF", and try with the new file.'
});

const QUOTA_MESSAGES = Object.freeze({
  'school-day': 'Student sheets can be converted from Monday to Friday.',
  day: 'You have used today\'s sheet. Try again on the next school day.',
  trial: 'This PDF needs more pages than your free trial has left. Your plan starts by itself when the trial ends. "My plan" shows the date.',
  month: 'This PDF needs more conversions than you have left this month. A credit pack adds more.',
  year: 'This PDF needs more conversions than your plan has left.',
  credits: 'This PDF needs more conversions than your pack has left.',
  none: 'You have no plan to convert with.'
});

/** Recording usage must never lose a worksheet that has already been paid for. */
const bestEffort = promises => Promise.allSettled(promises);

const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');

/** Why a student may not convert this, as [status, message], or null. */
function studentProblem(config, body, pages) {
  if (!config.studentMode) return [403, 'Student mode is not open yet.'];
  if (body.noPersonalData !== true) return [400, 'Please confirm that the PDF has no personal data.'];
  if (pages > PAGES_PER_CONVERSION) return [413, 'A student sheet can have up to ' + PAGES_PER_CONVERSION + ' pages. This PDF has ' + pages + '.'];
  return null;
}

/**
 * `deps` exists for tests: the store, the settings, the conversion function, fetch and the clock can be replaced.
 */
function createHandler(deps = {}) {
  const convert = deps.convert || convertPdf;
  const now = deps.now || Date.now;

  return async function handler(req, res) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST.' }, { Allow: 'POST' });

    const config = deps.config || readConfig();
    const store = deps.store || storeFor(config);
    const client = hashClient(clientIp(req, { trustPlatformHeaders: config.trustPlatformHeaders }), config.clientSecret);

    const access = await authenticate({ req, res, config, store, client, now: now() });
    if (!access) return;
    const isStudent = access.role === 'student';
    const isCustomer = access.kind === 'customer';

    const body = readJsonBody(req) || {};
    const pdf = typeof body.pdf === 'string' ? body.pdf : '';
    const problem = findPdfProblem(pdf);
    if (problem) return sendJson(res, problem.status, { error: problem.message });

    // Counted for each person. Only a shared code, or no code, is counted for each address.
    const burst = await createLimiter(store, { name: 'convert', ...LIMITS.conversions }).hit(access.limitId || client);
    if (burst.limited) return sendTooManyRequests(res, burst.retryAfter, 'Too many conversions. Try again later.');

    if (config.mock) return respondWithDemo(res);
    if (isMisconfigured(config)) return sendJson(res, 500, { error: 'The server is not configured yet.' });

    // From here on, only the clean copy is used: no document properties, attachments or old versions.
    let file;
    try {
      file = cleanPdf(Buffer.from(pdf, 'base64'));
    } catch (error) {
      if (!(error instanceof PdfError)) throw error;
      return sendJson(res, 400, { error: PDF_PROBLEMS[error.reason] });
    }
    const { pages } = file;
    if (pages > LIMITS.maxPdfPages) {
      return sendJson(res, 413, { error: 'This PDF has ' + pages + ' pages. The limit is ' + LIMITS.maxPdfPages + '. Split it into smaller parts.' });
    }
    const refused = isStudent ? studentProblem(config, body, pages) : null;
    if (refused) return sendJson(res, refused[0], { error: refused[1] });
    const cleanPdfText = file.bytes.toString('base64');
    const brand = brandFor(access);
    const finish = (worksheet, extra) => sendJson(res, 200, { worksheet: brand ? { ...worksheet, brand } : worksheet, ...extra });

    const contracts = isCustomer ? usableBy(access.contracts, access.role) : [];
    let quota = null;
    const takeQuota = async () => {
      quota = await reserveQuota(store, access.customerKey, contracts, pages, now());
      if (!quota.allowed) sendJson(res, 403, { error: QUOTA_MESSAGES[quota.scope] });
      return quota.allowed;
    };
    // A student has one sheet a day, so a sheet that was converted before counts too.
    if (isStudent && !(await takeQuota())) return;

    // The same PDF as a recent conversion: reuse it. It costs nothing and does not use up anything else.
    if (body.fresh !== true && config.cacheTtlSeconds > 0) {
      const cached = await readCached(store, cleanPdfText, config.model);
      if (cached) return finish(cached, { cached: true });
    }

    const conversions = conversionsFor(pages);
    if (isCustomer && !isStudent) {
      if (!contracts.length) return sendJson(res, 403, { error: QUOTA_MESSAGES.none });
      // Nobody should find out afterwards that a long PDF used several conversions.
      if (conversions > 1 && body.conversions !== conversions) {
        return sendJson(res, 409, {
          conversions,
          pages,
          error: 'This PDF has ' + plural(pages, 'page') + ', so it uses ' + plural(conversions, 'conversion')
            + ' (one for every ' + PAGES_PER_CONVERSION + ' pages). In a free trial it uses ' + plural(pages, 'page') + '.'
        });
      }
      if (!(await takeQuota())) return;
    }

    // Is there a place left in today's budget? Paying customers have their own, limited only by what they
    // bought and by a safety limit. A shared code counts against the total only. The place is taken before
    // the paid call, so requests that arrive together cannot all use the last one.
    const budget = createDailyBudget(store, { now });
    const room = isCustomer
      ? await budget.reserve(access.name, { perTeacher: 0, total: config.dailyLimitPaid }, { pool: 'paid', amount: conversions })
      : await budget.reserve(access.name, { perTeacher: access.shared ? 0 : config.dailyLimitPerTeacher, total: config.dailyLimitTotal });
    if (!room.allowed) {
      if (quota) await quota.release();
      if (isCustomer) {
        console.error('The daily limit for paying customers (DAILY_LIMIT_PAID) has been reached.');
        await bestEffort([tellOperator(config, 'Paying customers have reached DAILY_LIMIT_PAID (' + config.dailyLimitPaid + ') and cannot convert until midnight UTC. Check the use, and raise the limit if it is normal.', 'paid-limit/' + utcDay(now()), deps.fetch)]);
        return sendTooManyRequests(res, room.retryAfter, 'Vocabloom is very busy today. Nothing was used from your plan. Please try again tomorrow.');
      }
      const message = room.scope === 'teacher'
        ? 'You have reached your daily limit of conversions. Try again tomorrow.'
        : 'The school has reached its daily limit of conversions. Try again tomorrow.';
      return sendTooManyRequests(res, room.retryAfter, message);
    }

    try {
      const { worksheet, personalData } = await convert(cleanPdfText, config);
      // Nothing that came from a file with personal data is kept, and a student never gets it back.
      if (personalData && isStudent) {
        return sendJson(res, 422, { error: 'This PDF seems to have personal data, so it was not converted and nothing was kept. Please use a sheet without names, marks or photos.' });
      }
      if (!personalData) await bestEffort([writeCached(store, cleanPdfText, config.model, worksheet, config.cacheTtlSeconds)]);
      finish(worksheet, personalData ? { personalData: true } : {});
    } catch (error) {
      // "No exercises" and "too long" (422) mean the AI did read the PDF, so the place stays used. A provider
      // that is down or busy (502, 503), or any unexpected failure, did no paid work: the place is given back.
      if (!(error instanceof ConversionError) || error.status !== 422) {
        await room.release();
        if (quota) await quota.release();
      }
      if (!(error instanceof ConversionError)) throw error;
      sendJson(res, error.status, { error: error.publicMessage });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
module.exports.normalize = normalize;
