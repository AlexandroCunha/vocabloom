'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { PLANS, PAGES_PER_CONVERSION } = require('../lib/plans');
const { BUTTONS } = require('../lib/legal');
const { SRC } = require('../scripts/build');

const source = name => fs.readFileSync(path.join(SRC, 'js/teacher', name), 'utf8');

/** The page's price list runs in a sandbox: it only defines constants and functions, so no DOM is needed. */
const { OFFERS, OFFER_GROUPS, PAGES_NOTE, priceText, orderTermsHtml } = vm.runInNewContext(
  'const esc = text => String(text);' + source('offers.js') + '\n({ OFFERS, OFFER_GROUPS, PAGES_NOTE, priceText, orderTermsHtml })', {});

test('every plan is on the page with the numbers of lib/plans.js, in the list and in its words', () => {
  assert.deepEqual(Object.keys(OFFERS).sort(), Object.keys(PLANS).sort());
  assert.deepEqual(Object.values(OFFER_GROUPS).flat().sort(), Object.keys(PLANS).sort());
  for (const [name, plan] of Object.entries(PLANS)) {
    const offer = OFFERS[name];
    const words = Array.from(offer.lines).join(' | ');
    const conversions = plan.conversionsPerPeriod ?? plan.conversions ?? plan.conversionsPerYear;
    assert.deepEqual([offer.price, offer.conversions, offer.teachers], [plan.priceEur, conversions, plan.teachers], name);
    assert.ok(words.includes(conversions.toLocaleString('en-GB')), name + ': conversions');
    if (plan.teachers) assert.ok(words.includes('Up to ' + plan.teachers + ' teachers'), name);
    assert.equal(/Renews every month/.test(words), Boolean(plan.autoRenew), name);
    assert.equal(/no renewal/.test(words), !plan.autoRenew, name);
    assert.equal(offer.per === 'month', Boolean(plan.autoRenew), name);
  }
  assert.deepEqual([OFFERS.teacher.trialDays, OFFERS.teacher.trialPages], [PLANS.teacher.trial.days, PLANS.teacher.trial.pages]);
  assert.ok(PAGES_NOTE.includes('up to ' + PAGES_PER_CONVERSION + ' pages'));
});

test('what a plan promises is what its features give, and nothing more', () => {
  const promises = {
    'share-link': /Short links and QR codes/, 'custom-qr': /QR codes in your/, 'remove-branding': /without the Vocabloom name/,
    'print-pack': /Printable/, 'offline-pack': /offline packs/
  };
  for (const [name, plan] of Object.entries(PLANS)) {
    const words = Array.from(OFFERS[name].lines).join(' | ');
    for (const [feature, promise] of Object.entries(promises)) {
      assert.equal(promise.test(words), plan.features.includes(feature), name + ': ' + feature);
    }
  }
});

test('prices are written the way a customer reads them', () => {
  assert.deepEqual([11.5, 8.9, 160].map(priceText), ['€11.50', '€8.90', '€160']);
});

test('right before the order button: the total, how long it lasts, and how it ends (Article 8(2))', () => {
  const monthly = orderTermsHtml(OFFERS.teacher, false);
  ['€11.50 now', '€11.50 each month', 'no end date and no minimum period', 'stop it at any time', 'remind you'].forEach(words => assert.ok(monthly.includes(words), words));
  const trial = orderTermsHtml(OFFERS.teacher, true);
  ['Today you pay nothing', '7 days', '10 pages', 'starts by itself and costs €11.50 each month', 'before the trial ends'].forEach(words => assert.ok(trial.includes(words), words));
  const pack = orderTermsHtml(OFFERS.credits, false);
  ['€16.50 once', '12 months', 'does not renew'].forEach(words => assert.ok(pack.includes(words), words));

  const code = source('offers.js');
  assert.ok(code.indexOf('orderTermsHtml(offer, trial)') < code.indexOf(BUTTONS.order), 'the summary comes before the button');
});

test('the buttons use the words of the law, and every confirmation starts empty', () => {
  const offers = source('offers.js');
  const help = source('help.js');
  const account = source('account.js');
  assert.ok(offers.includes('>' + BUTTONS.order + '</button>'));
  for (const code of [help, account]) {
    assert.ok(code.includes(BUTTONS.withdraw));
    assert.ok(code.includes("'" + BUTTONS.confirmWithdrawal + "'"), 'the second button has only these words');
  }
  assert.doesNotMatch(offers, /checkbox"[^>]*checked/);
  assert.match(offers, /model withdrawal form/);
  // The withdrawal link is on the first page, the plans, the upload step and My plan, without logging in.
  assert.ok(source('session.js').includes('href="#contract">' + BUTTONS.withdraw));
  [offers, account, source('upload.js')].forEach(code => assert.ok(code.includes('helpLinksHtml()')));
});
