#!/usr/bin/env node
'use strict';
/**
 * Creates the products and prices in Stripe's TEST mode, and prints the STRIPE_PRICES line for Preview.
 *
 *   STRIPE_SECRET_KEY=your-test-key node scripts/stripe-test-setup.js
 *
 * It refuses a live key, and it can be run again: prices that already exist are reused.
 */
const { PLANS } = require('../lib/plans');
const { encodeForm } = require('../lib/stripe');

const API = 'https://api.stripe.com/v1';

async function setUp(key, fetchImpl, print) {
  if (!/^(sk|rk)_test_/.test(key || '')) throw new Error('Set STRIPE_SECRET_KEY to a test key. A live key is never used here.');
  const call = async (method, path, params) => {
    const form = encodeForm(params).toString();
    const response = await fetchImpl(API + path + (method === 'GET' ? '?' + form : ''), {
      method,
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/x-www-form-urlencoded' },
      body: method === 'GET' ? undefined : form
    });
    if (!response.ok) throw new Error('Stripe answered with status ' + response.status);
    return response.json();
  };

  const pairs = [];
  for (const [name, plan] of Object.entries(PLANS)) {
    const amount = Math.round(plan.priceEur * 100);
    const lookup = 'vocabloom_' + name + '_' + amount;
    const found = (await call('GET', '/prices', { lookup_keys: [lookup], limit: 1 })).data[0];
    const price = found || await call('POST', '/prices', {
      currency: 'eur',
      unit_amount: amount,
      tax_behavior: 'inclusive',
      lookup_key: lookup,
      product_data: { name: plan.label },
      ...(plan.autoRenew ? { recurring: { interval: 'month' } } : {})
    });
    pairs.push(name + ':' + price.id);
  }
  print('STRIPE_PRICES=' + pairs.join(','));
}

if (require.main === module) {
  require('./load-env').loadEnvFile();
  setUp(process.env.STRIPE_SECRET_KEY, globalThis.fetch, console.log).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { setUp };
