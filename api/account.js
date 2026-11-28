'use strict';
/**
 * GET /api/account
 * Header: x-access-code
 * Reply:  { account: { plan, features, validUntil, credits } }
 *
 * Tells the app what this customer has, so it shows only the features they bought. It never returns the
 * code, the stored hash or anything about a student.
 */
const { readConfig } = require('../lib/config');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson } = require('../lib/http');
const { storeFor } = require('../lib/store');
const { authenticate } = require('../lib/access');
const { accountView } = require('../lib/customers');

/**
 * `deps` exists for tests: a store and the clock can be replaced.
 */
function createHandler(deps = {}) {
  return async function handler(req, res) {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Use GET.' }, { Allow: 'GET' });

    const config = readConfig();
    const store = deps.store || storeFor(config);
    const now = deps.now ? deps.now() : Date.now();
    const client = hashClient(clientIp(req, { trustPlatformHeaders: config.trustPlatformHeaders }), config.clientSecret);

    const teacher = await authenticate({ req, res, config, store, client, now });
    if (!teacher) return;
    return sendJson(res, 200, { account: accountView(teacher) });
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
