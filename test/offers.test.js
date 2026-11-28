'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { PLANS } = require('../lib/plans');
const { SRC } = require('../scripts/build');

/** The page's price list runs in a sandbox: it only defines constants and functions, so no DOM is needed. */
function loadOffers() {
  const code = fs.readFileSync(path.join(SRC, 'js/teacher/offers.js'), 'utf8');
  return vm.runInNewContext(code + '\n({ OFFERS, priceText })', {});
}

test('the prices and quotas on the page are the ones in lib/plans.js', () => {
  const { OFFERS } = loadOffers();
  const pairs = [
    [OFFERS.teacher, PLANS.teacher],
    [OFFERS.student, PLANS.student],
    [OFFERS.credits50, PLANS.credits],
    [OFFERS.credits200, PLANS['credits-200']],
    [OFFERS.school, PLANS.school],
    [OFFERS.schoolPlus, PLANS['school-plus']],
    [OFFERS.academy, PLANS.academy]
  ];
  for (const [shown, plan] of pairs) {
    assert.equal(shown.price, plan.priceEur, plan.label + ': price');
    assert.equal(shown.conversions, plan.conversionsPerPeriod ?? plan.conversions ?? plan.conversionsPerYear, plan.label + ': conversions');
  }
  assert.equal(OFFERS.teacher.trialDays, PLANS.teacher.trial.days);
  assert.equal(OFFERS.teacher.trialPages, PLANS.teacher.trial.pages);
});

test('prices are written the way a customer reads them', () => {
  const { priceText } = loadOffers();
  assert.equal(priceText(11.5), '€11.50');
  assert.equal(priceText(8.9), '€8.90');
  assert.equal(priceText(160), '€160');
});
