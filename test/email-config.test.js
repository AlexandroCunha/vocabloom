'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readConfig } = require('../lib/config');

test('the e-mail sender defaults to the Vocabloom domain, and the key is only read from the environment', () => {
  const config = readConfig({});
  assert.equal(config.emailFrom, 'Vocabloom <codes@vocabloom.io>');
  assert.equal(config.resendApiKey, '');
  assert.equal(readConfig({ RESEND_API_KEY: 're_test', EMAIL_FROM: 'Vocabloom <hello@vocabloom.io>' }).emailFrom, 'Vocabloom <hello@vocabloom.io>');
});
