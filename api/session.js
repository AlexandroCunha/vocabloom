'use strict';
/**
 * POST   /api/session   Header: x-access-code               -> { token, expiresAt, account }
 * DELETE /api/session   Header: authorization: Bearer <token> -> ends that session
 *
 * The code is used once, to log in. After that the browser sends only the token, which the server keeps
 * as a hash and deletes at logout or when it expires.
 */
const { readConfig } = require('../lib/config');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson } = require('../lib/http');
const { storeFor } = require('../lib/store');
const { authenticate, bearerToken } = require('../lib/access');
const { accountView } = require('../lib/customers');
const { createSession, revokeSession, subjectOf } = require('../lib/sessions');

/**
 * `deps` exists for tests: a store and the clock can be replaced.
 */
function createHandler(deps = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST' && req.method !== 'DELETE') {
      return sendJson(res, 405, { error: 'Use POST to log in or DELETE to log out.' }, { Allow: 'POST, DELETE' });
    }

    const config = readConfig();
    const store = deps.store || storeFor(config);
    const now = deps.now ? deps.now() : Date.now();

    if (req.method === 'DELETE') {
      await revokeSession(store, bearerToken(req));
      return sendJson(res, 200, { ok: true });
    }

    const client = hashClient(clientIp(req, { trustPlatformHeaders: config.trustPlatformHeaders }), config.clientSecret);
    const teacher = await authenticate({ req, res, config, store, client, now });
    if (!teacher) return;

    const { token, expiresAt } = await createSession(store, subjectOf(teacher), now);
    return sendJson(res, 200, {
      token,
      expiresAt: new Date(expiresAt).toISOString(),
      account: accountView(teacher)
    });
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
