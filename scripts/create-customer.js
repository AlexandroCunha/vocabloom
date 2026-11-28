#!/usr/bin/env node
'use strict';
/**
 * Creates a paid customer and prints their access code once, so it can be emailed to them.
 *
 *   node scripts/create-customer.js --plan school --valid-until 2027-12-31
 *   node scripts/create-customer.js --plan credits --credits 50
 *   node scripts/create-customer.js --plan school --features branding-setup
 *
 * Needs UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (or the KV_ names): a customer must live in the
 * shared database, or the code would work on one server only.
 */
const { readConfig } = require('../lib/config');
const { createStore } = require('../lib/store');
const { createCustomer } = require('../lib/customers');

const VALUE_OPTIONS = Object.freeze(['--plan', '--features', '--credits', '--valid-until']);

/** Reads "--name value" pairs. Throws with a message a person can act on. */
function parseCustomerArgs(argv) {
  const options = { plan: null, features: [], credits: null, validUntil: null };
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!VALUE_OPTIONS.includes(flag)) throw new Error('unknown option ' + flag);
    if (value === undefined || value.startsWith('--')) throw new Error(flag + ' needs a value');
    if (flag === '--plan') options.plan = value;
    if (flag === '--features') options.features = value.split(',').map(name => name.trim()).filter(Boolean);
    if (flag === '--credits') options.credits = Number(value);
    if (flag === '--valid-until') options.validUntil = value;
  }
  if (!options.plan) throw new Error('--plan is required');
  return options;
}

async function main(argv) {
  const options = parseCustomerArgs(argv);
  const shared = createStore(readConfig()).shared;
  if (!shared) {
    throw new Error('Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN first: customers must be stored in the shared database.');
  }
  const { code, key } = await createCustomer(shared, { ...options, now: Date.now() });
  console.log('Customer created: plan ' + options.plan + (options.validUntil ? ', valid until ' + options.validUntil : ''));
  console.log('Key, for scripts/admin.js: ' + key);
  console.log('Access code (shown once: send it to the customer, it is not stored in readable form):');
  console.log(code);
}

if (require.main === module) {
  require('./load-env').loadEnvFile();
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { parseCustomerArgs };
