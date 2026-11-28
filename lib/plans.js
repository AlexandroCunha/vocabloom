'use strict';
/**
 * What the paid offers include. The server enforces these names: a customer can only hold features listed
 * here. Prices live in the payment provider, not in the code.
 */

const FEATURES = Object.freeze({
  'remove-branding': 'Worksheets without the Vocabloom name',
  'print-pack': 'Print-ready pack of the worksheet',
  'offline-pack': 'Offline pack for students',
  'custom-qr': 'QR code in the school colours',
  'branding-setup': 'School branding set up with support'
});

/** `features` are included by default; any extra is added per customer (for example branding-setup). */
const PLANS = Object.freeze({
  credits: Object.freeze({ label: 'Credit pack', features: Object.freeze([]) }),
  school: Object.freeze({ label: 'School licence, per year', features: Object.freeze([]) }),
  academy: Object.freeze({ label: 'Academy or publisher, white label', features: Object.freeze(['remove-branding', 'custom-qr']) })
});

module.exports = { FEATURES, PLANS };
