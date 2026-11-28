'use strict';
/**
 * What each offer includes and how it is metered. The server enforces these names: a customer can only hold
 * features listed here. Charges are made by the payment provider; the numbers here are what the app shows
 * and checks.
 *
 * Prices are in euro and include VAT (23%), because that is what the customer sees. The margins behind them
 * are worked out on the net price, after the AI cost, the payment fee, the Stripe Tax fee and, for subscriptions,
 * the Stripe Billing fee (see test/plans.test.js).
 */

const FEATURES = Object.freeze({
  'share-link': 'Short link and QR code for the worksheet (teachers and schools only; students cannot share)',
  'remove-branding': 'Worksheets without the Vocabloom name',
  'print-pack': 'Print-ready pack of the worksheet',
  'offline-pack': 'Offline pack for students',
  'custom-qr': 'QR code in the school colours',
  'branding-setup': 'School branding set up with support'
});

/**
 * `features` are included by default; any extra is added per customer (for example branding-setup).
 * A plan with `trial` starts with a free trial of `trial.pages` pages in `trial.days` days, after which the
 * subscription starts and renews automatically (`autoRenew`).
 *
 * `onSale: true` means the plan can be bought online. It is only for plans where everything promised exists.
 * Not on sale yet: student (the student mode and its legal conditions are missing), school-plus (no QR code in
 * the school colours) and academy (no white label, print pack or offline pack).
 */
const PLANS = Object.freeze({
  // Individual plans: 70% margin.
  teacher: Object.freeze({
    label: 'Teacher, monthly subscription',
    onSale: true,
    priceEur: 11.5,
    period: 'month',
    conversionsPerPeriod: 30,
    trial: Object.freeze({ days: 7, pages: 10 }),
    autoRenew: true,
    buyer: 'teacher',
    features: Object.freeze(['share-link'])
  }),
  student: Object.freeze({
    label: 'Student, monthly subscription',
    priceEur: 8.9,
    period: 'month',
    conversionsPerPeriod: 20,
    conversionsPerDay: 1,
    trial: null,
    autoRenew: true,
    // A student is a minor: a parent or guardian, or the school, buys this plan, never the student alone.
    buyer: 'school-or-guardian',
    features: Object.freeze([])
  }),
  // Packs and school plans bought online are valid for 12 months from the purchase (see lib/payments.js).
  credits: Object.freeze({ label: 'Credit pack, 50 conversions', onSale: true, priceEur: 16.5, conversions: 50, features: Object.freeze([]) }),
  'credits-200': Object.freeze({ label: 'Credit pack, 200 conversions', onSale: true, priceEur: 56, conversions: 200, features: Object.freeze([]) }),

  // Schools: 50% margin, per year.
  school: Object.freeze({ label: 'School, basic, per year', onSale: true, priceEur: 160, conversionsPerYear: 1000, features: Object.freeze([]) }),
  'school-plus': Object.freeze({ label: 'School, plus, per year', priceEur: 315, conversionsPerYear: 2000, features: Object.freeze([]) }),
  academy: Object.freeze({
    label: 'Academy or publisher, white label, per year',
    priceEur: 775,
    conversionsPerYear: 5000,
    features: Object.freeze(['remove-branding', 'custom-qr'])
  })
});

module.exports = { FEATURES, PLANS };
