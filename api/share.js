'use strict';
/**
 * Optional short links (they make QR codes possible). Needs the shared database (Upstash Redis).
 *
 *   GET  /api/share           -> { available: true | false }
 *   GET  /api/share?id=ID     -> { worksheet }        students open a short link; no access code needed
 *   POST /api/share           -> { id, days }         teachers store a reviewed worksheet; needs x-access-code
 *        body: { worksheet: {...} }
 */
const { LIMITS, readConfig, DAY_SECONDS } = require('../lib/config');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson, sendTooManyRequests, readJsonBody, readQuery } = require('../lib/http');
const { storeFor, createMemoryBackend } = require('../lib/store');
const { createLimiter } = require('../lib/limits');
const { authenticate } = require('../lib/access');
const { brandFor } = require('../lib/branding');
const { createLink, readLink, LinkError } = require('../lib/links');

function respondWithLinkError(res, error) {
  if (!(error instanceof LinkError)) throw error;
  sendJson(res, error.status, { error: error.publicMessage });
}

/** `deps` exists for tests: the store, the settings and the clock can be replaced. */
function createHandler(deps = {}) {
  // Reading a link costs next to nothing, so its limit lives in this instance's memory and never
  // adds load to the database. Creating a link is limited in the shared store, like conversions.
  const readCounters = createMemoryBackend(deps.now);

  async function open(req, res, config, store, client) {
    const id = readQuery(req, 'id');
    if (!id) return sendJson(res, 200, { available: Boolean(store.shared) });

    const attempt = await createLimiter(readCounters, { name: 'share-read', ...LIMITS.shareReads }).hit(client);
    if (attempt.limited) return sendTooManyRequests(res, attempt.retryAfter, 'Too many requests. Try again in a minute.');

    try {
      sendJson(res, 200, { worksheet: await readLink(store.shared, id) });
    } catch (error) {
      respondWithLinkError(res, error);
    }
  }

  async function create(req, res, config, store, client) {
    const access = await authenticate({ req, res, config, store, client, now: deps.now ? deps.now() : Date.now() });
    if (!access) return;
    if (access.role === 'student' || !access.features.includes('share-link')) {
      return sendJson(res, 403, { error: 'Your plan does not include short links.' });
    }

    const attempt = await createLimiter(store, { name: 'share-create', ...LIMITS.shareCreations }).hit(access.limitId || client);
    if (attempt.limited) return sendTooManyRequests(res, attempt.retryAfter, 'Too many short links created. Try again later.');

    const body = readJsonBody(req);
    try {
      // The brand comes from the plan, never from the request.
      const worksheet = body && body.worksheet && { ...body.worksheet, brand: brandFor(access) };
      const id = await createLink(store.shared, worksheet, config.shareTtlSeconds);
      sendJson(res, 200, { id, days: Math.round(config.shareTtlSeconds / DAY_SECONDS) });
    } catch (error) {
      respondWithLinkError(res, error);
    }
  }

  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') {
      return sendJson(res, 405, { error: 'Use GET or POST.' }, { Allow: 'GET, POST' });
    }
    const config = deps.config || readConfig();
    const store = deps.store || storeFor(config);
    const client = hashClient(clientIp(req, { trustPlatformHeaders: config.trustPlatformHeaders }), config.clientSecret);
    return req.method === 'GET' ? open(req, res, config, store, client) : create(req, res, config, store, client);
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
