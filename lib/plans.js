'use strict';
/**
 * What each offer includes and how it is metered. The server enforces these names: a customer can only hold
 * features listed here. Charges are made by the payment provider; the numbers here are what the app shows
 * and checks.
 *
 * Prices are in euro and include VAT (23%), because that is what the customer sees. The margins behind them
 * are worked out on the net price, after the AI cost and the payment fee (see test/plans.test.js).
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
 */
const PLANS = Object.freeze({
  // Individual plans: 70% margin.
  teacher: Object.freeze({
    label: 'Teacher, monthly subscription',
    priceEur: 9,
    period: 'month',
    conversionsPerPeriod: 30,
    trial: Object.freeze({ days: 7, pages: 10 }),
    autoRenew: true,
    buyer: 'teacher',
    features: Object.freeze(['share-link'])
  }),
  student: Object.freeze({
    label: 'Student, monthly subscription',
    priceEur: 6.5,
    period: 'month',
    conversionsPerPeriod: 20,
    conversionsPerDay: 1,
    trial: null,
    autoRenew: true,
    // A student is a minor: a parent or guardian, or the school, buys this plan, never the student alone.
    buyer: 'school-or-guardian',
    features: Object.freeze([])
  }),
  credits: Object.freeze({ label: 'Credit pack, 50 conversions', priceEur: 15, conversions: 50, features: Object.freeze([]) }),
  'credits-200': Object.freeze({ label: 'Credit pack, 200 conversions', priceEur: 54, conversions: 200, features: Object.freeze([]) }),

  // Schools: 50% margin, per year.
  school: Object.freeze({ label: 'School, basic, per year', priceEur: 155, conversionsPerYear: 1000, features: Object.freeze([]) }),
  'school-plus': Object.freeze({ label: 'School, plus, per year', priceEur: 310, conversionsPerYear: 2000, features: Object.freeze([]) }),
  academy: Object.freeze({
    label: 'Academy or publisher, white label, per year',
    priceEur: 775,
    conversionsPerYear: 5000,
    features: Object.freeze(['remove-branding', 'custom-qr'])
  })
});

module.exports = { FEATURES, PLANS };
