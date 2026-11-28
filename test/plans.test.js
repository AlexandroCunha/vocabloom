'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PLANS } = require('../lib/plans');

// The model behind the prices. Costs are estimates for a typical 2-page worksheet (see the pricing notes).
const AI_COST_PER_CONVERSION = 0.06;          // euro, average
const PAYMENT_PERCENT = 0.015;                // Stripe, EU cards
const PAYMENT_FIXED = 0.25;                   // Stripe, EU cards, per charge
const VAT = 1.23;                             // 23%: prices include it

/** Margin on the net price: (net − AI cost − payment fee) / net. */
function margin(priceIncludingVat, conversions) {
  const net = priceIncludingVat / VAT;
  const cost = conversions * AI_COST_PER_CONVERSION + priceIncludingVat * PAYMENT_PERCENT + PAYMENT_FIXED;
  return (net - cost) / net;
}

test('individual plans keep at least a 70% margin', () => {
  assert.ok(margin(PLANS.teacher.priceEur, PLANS.teacher.conversionsPerPeriod) >= 0.70);
  assert.ok(margin(PLANS.student.priceEur, PLANS.student.conversionsPerPeriod) >= 0.70);
  assert.ok(margin(PLANS.credits.priceEur, PLANS.credits.conversions) >= 0.70);
  assert.ok(margin(PLANS['credits-200'].priceEur, PLANS['credits-200'].conversions) >= 0.70);
});

test('school plans keep at least a 50% margin', () => {
  for (const key of ['school', 'school-plus', 'academy']) {
    assert.ok(margin(PLANS[key].priceEur, PLANS[key].conversionsPerYear) >= 0.50, key);
  }
});

test('prices are proportional: the price per conversion falls with volume and with the plan level', () => {
  const unit = plan => plan.priceEur / (plan.conversionsPerPeriod ?? plan.conversions ?? plan.conversionsPerYear);
  assert.ok(unit(PLANS['credits-200']) < unit(PLANS.credits), 'the bigger pack costs less per conversion');
  assert.ok(unit(PLANS.school) < unit(PLANS.teacher), 'schools pay less per conversion than individuals');
  assert.ok(Math.abs(unit(PLANS.school) - unit(PLANS['school-plus'])) < 0.01, 'school tiers scale linearly');
  assert.ok(Math.abs(unit(PLANS.school) - unit(PLANS.academy)) < 0.01, 'academy scales linearly too');
  assert.ok(PLANS.student.priceEur < PLANS.teacher.priceEur, 'the student plan is cheaper, with fewer conversions');
});

test('a student plan never exceeds one sheet per school day', () => {
  assert.equal(PLANS.student.conversionsPerDay, 1);
  assert.ok(PLANS.student.conversionsPerPeriod <= 21);
});
