'use strict';
/**
 * What each offer includes and how it is metered. The server enforces these names and numbers. Charges are made
 * by the payment provider; the numbers here are what the app shows and checks.
 *
 * Prices are in euro and are the total a customer pays. They are worked out so that 23% VAT fits inside them.
 * The margins behind them are in test/plans.test.js.
 */

/** One conversion covers up to this many pages. A longer PDF uses more conversions. */
const PAGES_PER_CONVERSION = 2;

const FEATURES = Object.freeze({
  'share-link': 'Short links and QR codes',
  'remove-branding': 'Worksheets without the Vocabloom name',
  'print-pack': 'Printable worksheet and answer key',
  'offline-pack': 'Offline pack for students',
  'custom-qr': 'QR codes in your colour',
  'branding-setup': 'Your name and colour on worksheets'
});

/**
 * `buyer` decides what must be confirmed before paying (see lib/legal.js). Only an organisation buys a school
 * plan, so the consumer's right to withdraw does not apply to it.
 * `teachers` is how many people may use the plan, including the person who bought it.
 * `students` is how many student codes come with it. A student code can convert, and nothing else.
 * `trial` is a free start: `pages` pages in `days` days. It asks for a card, and the subscription then starts by itself.
 * `needsStudentMode` keeps a plan closed until STUDENT_MODE=1 (see docs/legal/student-mode.md).
 */
const PLANS = Object.freeze({
  // Individual plans: 70% margin.
  teacher: Object.freeze({
    label: 'Teacher, monthly subscription',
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
    schoolDaysOnly: true,
    trial: null,
    autoRenew: true,
    students: 1,
    needsStudentMode: true,
    // A student is a minor: a parent or guardian, or the school, buys this plan, never the student alone.
    buyer: 'school-or-guardian',
    features: Object.freeze([])
  }),
  // Packs and school plans are one payment and last 12 months. They never renew by themselves.
  credits: Object.freeze({
    label: 'Credit pack, 50 conversions', priceEur: 16.5, conversions: 50, buyer: 'teacher', features: Object.freeze(['share-link'])
  }),
  'credits-200': Object.freeze({
    label: 'Credit pack, 200 conversions', priceEur: 56, conversions: 200, buyer: 'teacher', features: Object.freeze(['share-link'])
  }),

  // Schools: about 50% margin, per year.
  school: Object.freeze({
    label: 'School, basic, 12 months', priceEur: 160, conversionsPerYear: 1000, teachers: 15, buyer: 'organisation',
    features: Object.freeze(['share-link'])
  }),
  'school-plus': Object.freeze({
    label: 'School, plus, 12 months', priceEur: 315, conversionsPerYear: 2000, teachers: 40, buyer: 'organisation',
    features: Object.freeze(['share-link', 'custom-qr'])
  }),
  academy: Object.freeze({
    label: 'Academy or publisher, white label, 12 months',
    priceEur: 775,
    conversionsPerYear: 5000,
    teachers: 40,
    buyer: 'organisation',
    features: Object.freeze(['share-link', 'remove-branding', 'custom-qr', 'print-pack', 'offline-pack'])
  })
});

/** A plan by its name, or null. Names come from requests, so inherited names such as "constructor" must not match. */
const planOf = name => (typeof name === 'string' && Object.prototype.hasOwnProperty.call(PLANS, name) ? PLANS[name] : null);

module.exports = { FEATURES, PLANS, PAGES_PER_CONVERSION, planOf };
