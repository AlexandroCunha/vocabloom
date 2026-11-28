'use strict';
/**
 * Codes for colleagues and students. Only the owner of an account can use this.
 *
 *   POST   /api/team  { role, label } -> { code, account }: the code is shown once, and only its hash is kept
 *   DELETE /api/team  { id }          -> { account }: the code stops at once, and its logins end
 *
 * A label is only there to tell the codes apart ("Room 4"). The app asks people not to use full names.
 */
const { readConfig } = require('../lib/config');
const { hashClient, clientIp } = require('../lib/security');
const { sendJson, readJsonBody } = require('../lib/http');
const { storeFor } = require('../lib/store');
const { authenticate } = require('../lib/access');
const { accountView } = require('../lib/account');
const { addMember, removeMember, resolveCodeKey } = require('../lib/customers');
const { errorReply } = require('./account');

const TEAM_ERRORS = Object.freeze({
  'bad-role': [400, 'Choose a teacher or a student code.'],
  'bad-label': [400, 'Use a label of up to 40 letters and numbers, such as "Room 4".'],
  'no-seats': [403, 'All the codes of your plan are in use. Remove one first.'],
  'not-found': [404, 'This code was already removed.']
});

/** `deps` exists for tests: the store, the settings and the clock can be replaced. */
function createHandler(deps = {}) {
  return async function handler(req, res) {
    if (req.method !== 'POST' && req.method !== 'DELETE') {
      return sendJson(res, 405, { error: 'Use POST to add a code or DELETE to remove one.' }, { Allow: 'POST, DELETE' });
    }
    const config = deps.config || readConfig();
    const store = deps.store || storeFor(config);
    const now = deps.now ? deps.now() : Date.now();
    const client = hashClient(clientIp(req, { trustPlatformHeaders: config.trustPlatformHeaders }), config.clientSecret);

    const access = await authenticate({ req, res, config, store, client, now });
    if (!access) return;
    if (access.role !== 'owner') return sendJson(res, 403, { error: 'Only the person who bought the plan can change the team.' });

    const body = readJsonBody(req) || {};
    const strict = store.shared || store;
    try {
      const added = req.method === 'POST' ? await addMember(strict, access.customerKey, { role: body.role, label: body.label }, now) : null;
      if (!added) await removeMember(strict, access.customerKey, String(body.id || ''), now);
      const found = await resolveCodeKey(strict, access.codeKey, now);
      const account = found ? await accountView(strict, { ...access, ...found }, config, now) : null;
      return sendJson(res, 200, added ? { code: added.code, account } : { account });
    } catch (error) {
      const reply = TEAM_ERRORS[error.code] || errorReply(error);
      if (!reply) throw error;
      return sendJson(res, reply[0], { error: reply[1] });
    }
  };
}

module.exports = createHandler();
module.exports.createHandler = createHandler;
