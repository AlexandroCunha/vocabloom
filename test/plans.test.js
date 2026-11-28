'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PLANS } = require('../lib/plans');

// The model behind the prices. Costs are estimates for a worksheet of up to 2 pages, which is one conversion.
const AI_COST_PER_CONVERSION = 0.06;          // euro, average
const PAYMENT_PERCENT = 0.015;                // Stripe, EU cards
const PAYMENT_FIXED = 0.25;                   // Stripe, EU cards, per charge
const TAX_PERCENT = 0.005;                    // Stripe Tax on Checkout and Billing, once STRIPE_TAX=1
const BILLING_PERCENT = 0.007;                // Stripe Billing, on subscriptions only
const INVOICE_PERCENT = 0.004;                // Stripe's invoice for one payment (school plans only)
const INVOICE_MAX = 1.9;                      // its limit of 2 US dollars, in euro
const VAT = 1.23;                             // prices leave room for 23%

/** Margin on the net price: what is left after the AI and every Stripe fee, divided by the net price. */
function margin(plan) {
  const price = plan.priceEur;
  const conversions = plan.conversionsPerPeriod ?? plan.conversions ?? plan.conversionsPerYear;
  const net = price / VAT;
  const cost = conversions * AI_COST_PER_CONVERSION + PAYMENT_FIXED + price * (PAYMENT_PERCENT + TAX_PERCENT)
    + (plan.autoRenew ? price * BILLING_PERCENT : 0)
    + (plan.buyer === 'organisation' ? Math.min(INVOICE_MAX, price * INVOICE_PERCENT) : 0);
  return (net - cost) / net;
}

test('individual plans keep at least a 70% margin, even if every conversion is used', () => {
  for (const key of ['teacher', 'student', 'credits', 'credits-200']) assert.ok(margin(PLANS[key]) >= 0.70, key + ': ' + margin(PLANS[key]));
});

test('school plans keep a margin of about 50%, even if every conversion is used', () => {
  for (const key of ['school', 'school-plus', 'academy']) assert.ok(margin(PLANS[key]) >= 0.49, key + ': ' + margin(PLANS[key]));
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
