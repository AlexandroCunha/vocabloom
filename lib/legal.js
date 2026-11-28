'use strict';
/**
 * Facts that the checkout, the e-mails and the legal pages must agree on (see test/legal.test.js).
 *
 * The rules followed here come from Directive 2011/83/EU and from Directive (EU) 2023/2673, which added its
 * Article 11a. docs/legal/legal-basis.md says which rule is applied where.
 */
const fs = require('fs');
const path = require('path');

/** The version of public/terms.html a customer accepts. Change both together. */
const TERMS_VERSION = '2026-11-28';

const OPERATOR = Object.freeze({
  name: 'Alexandro Silva, a sole trader trading as Vocabloom',
  // The full postal address. Nothing can be sold while it is empty: every confirmation must include it.
  address: '24 Saint Patrick’s Road, Dublin 9, D09 TW82, Ireland',
  contact: 'alexandrocunha4@gmail.com'
});

/** Vocabloom is sold in the European Union only. */
const EU_COUNTRIES = Object.freeze({
  AT: 'Austria', BE: 'Belgium', BG: 'Bulgaria', HR: 'Croatia', CY: 'Cyprus', CZ: 'Czechia', DK: 'Denmark',
  EE: 'Estonia', FI: 'Finland', FR: 'France', DE: 'Germany', GR: 'Greece', HU: 'Hungary', IE: 'Ireland',
  IT: 'Italy', LV: 'Latvia', LT: 'Lithuania', LU: 'Luxembourg', MT: 'Malta', NL: 'Netherlands', PL: 'Poland',
  PT: 'Portugal', RO: 'Romania', SK: 'Slovakia', SI: 'Slovenia', ES: 'Spain', SE: 'Sweden'
});

/**
 * Everything a buyer may have to confirm, each with its own box that starts empty. The words are part of the
 * record: the purchase e-mail repeats the ones that were confirmed.
 */
const CONSENTS = Object.freeze({
  terms: 'I am at least 18 years old, I accept the terms of use, and I have read the privacy notice.',
  start: 'Please start the service now, before the 14-day withdrawal period ends. If I withdraw, I pay a share of the price for what I have already used. '
    + 'I lose the right to withdraw once the service has been fully provided.',
  organisation: 'I am buying for a school or another organisation, not as a consumer. I may accept the terms and the data processing agreement for it.',
  guardian: 'I am the student’s parent or guardian, or I act for the student’s school. I have read the student privacy page with the student, '
    + 'and I agree to this use of the service.'
});

/** Which confirmations a plan needs, by who may buy it. */
const CONSENTS_BY_BUYER = Object.freeze({
  teacher: Object.freeze(['terms', 'start']),
  organisation: Object.freeze(['terms', 'organisation']),
  'school-or-guardian': Object.freeze(['terms', 'start', 'guardian'])
});

/** The words of the buttons come from the law, which asks for these words or equally clear ones. */
const BUTTONS = Object.freeze({
  order: 'Order with obligation to pay',
  withdraw: 'Withdraw from contract here',
  confirmWithdrawal: 'Confirm withdrawal'
});

const LEGAL_PAGES = Object.freeze(['terms.html', 'privacy.html', 'school-agreement.html', 'student-privacy.html']);

/** What is still missing in the legal pages: drafts and every [gap]. Empty when they are ready to publish. */
function findLegalGaps() {
  const gaps = OPERATOR.address ? [] : ['lib/legal.js: the operator\'s address'];
  LEGAL_PAGES.forEach(page => {
    let html;
    try { html = fs.readFileSync(path.join(__dirname, '..', 'public', page), 'utf8'); } catch (error) {
      gaps.push(page + ': the page is missing');
      return;
    }
    if (/class="todo"/.test(html)) gaps.push(page + ': still marked as a draft');
    (html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, '').match(/\[[^\]]+\]/g) || [])
      .filter(gap => gap !== '[square brackets]')
      .forEach(gap => gaps.push(page + ': ' + gap));
  });
  return gaps;
}

// The pages do not change while a server runs.
let ready = null;
const legalTextsReady = () => (ready === null ? (ready = findLegalGaps().length === 0) : ready);

module.exports = {
  TERMS_VERSION, OPERATOR, EU_COUNTRIES, CONSENTS, CONSENTS_BY_BUYER, BUTTONS, LEGAL_PAGES, findLegalGaps, legalTextsReady
};
