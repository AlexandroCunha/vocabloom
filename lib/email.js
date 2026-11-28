'use strict';
/**
 * E-mails to customers and to the operator, sent with Resend. They are plain text, so no link can be rewritten
 * for tracking. Addresses and access codes are never logged, and an address is not kept after the e-mail is sent.
 */
const fs = require('fs');
const path = require('path');
const { OPERATOR, CONSENTS, TERMS_VERSION, BUTTONS } = require('./legal');
const { momentText } = require('./dates');

const RESEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10 * 1000;

class EmailError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EmailError';
  }
}

/** `idempotencyKey` stops Resend from sending the same e-mail twice when a request is repeated within a day. */
async function sendEmail(config, { to, subject, text, attachments, idempotencyKey }, fetchImpl) {
  if (!config.resendApiKey) throw new EmailError('E-mail is not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await (fetchImpl || globalThis.fetch)(RESEND_URL, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + config.resendApiKey,
        'content-type': 'application/json',
        'idempotency-key': idempotencyKey
      },
      body: JSON.stringify({ from: config.emailFrom, to: [to], reply_to: config.operatorEmail || undefined, subject, text, attachments }),
      signal: controller.signal
    });
    if (!response.ok) throw new EmailError('Resend answered with status ' + response.status);
  } catch (error) {
    throw error instanceof EmailError ? error : new EmailError('Resend request failed');
  } finally {
    clearTimeout(timer);
  }
}

const tellOperator = (config, text, idempotencyKey, fetchImpl) =>
  sendEmail(config, { to: config.operatorEmail, subject: 'Vocabloom: action needed', text, idempotencyKey }, fetchImpl);

/** The terms as they were accepted, so the customer has their own copy. */
function termsAttachment() {
  const file = fs.readFileSync(path.join(__dirname, '..', 'public', 'terms.html'));
  return { filename: 'vocabloom-terms-' + TERMS_VERSION + '.html', content: file.toString('base64') };
}

const signature = () => ['', OPERATOR.name, ...(OPERATOR.address ? [OPERATOR.address] : []), 'Contact: ' + OPERATOR.contact];
const howToStart = url => 'To start, open ' + url + ', choose how you use Vocabloom, then "I have an access code".';

function renewalLines({ renews, paidUntil, trialUntil, price }) {
  if (trialUntil) {
    return [
      'Your free trial ends on ' + trialUntil + '. Nothing is charged before then.',
      'The plan then starts by itself and costs ' + price + ' each month, until you stop it.'
    ];
  }
  if (renews) return ['This plan renews every month until you stop it. The period you have paid for ends on ' + paidUntil + '.'];
  return ['This is one payment and it does not renew. You can use it until ' + paidUntil + '.'];
}

/**
 * The purchase e-mail. It confirms the contract, so it names the plan, the price, the renewal, what the buyer
 * confirmed and the right to withdraw, and it carries a copy of the terms. Without `code`, the purchase was
 * added to an account that already exists.
 */
function purchaseEmail({ code, studentCode, label, price, renews, paidUntil, trialUntil, orderId, boughtAt, consents, consumer, publicUrl }) {
  return {
    subject: code ? 'Your Vocabloom access code' : 'Your Vocabloom purchase',
    attachments: [termsAttachment()],
    text: [
      'Thank you for choosing Vocabloom.',
      '',
      ...(code
        ? ['Your access code: ' + code, 'It opens your account. Do not share it. If you lose it, choose "I lost my code" in Vocabloom.']
        : ['This purchase was added to your account. Your access code has not changed.']),
      ...(studentCode ? ['', 'The student’s code: ' + studentCode, 'Give only this one to the student. It converts worksheets and cannot change the plan.'] : []),
      '',
      howToStart(publicUrl),
      '',
      'Plan: ' + label,
      'Price: ' + price,
      'Order: ' + orderId,
      'Ordered on: ' + momentText(boughtAt),
      ...renewalLines({ renews, paidUntil, trialUntil, price }),
      ...(renews ? ['To stop the renewal, log in, open "My plan" and choose "Terminate the contract here".'] : []),
      '',
      'When you ordered, you confirmed:',
      ...consents.map(name => '- ' + CONSENTS[name]),
      '',
      ...(consumer
        ? ['Right to withdraw: you can withdraw from this contract within 14 days of your order, without giving a reason. '
          + 'Use "' + BUTTONS.withdraw + '" in "My plan" or, without logging in, at ' + publicUrl + '/#contract. '
          + 'We will send you a confirmation with the date and time. You can also use the form in section 9 of the terms, or reply to this e-mail.',
        'You asked us to start now. If you withdraw, you pay a share of the price for what you have used until then, and we refund the rest within 14 days.']
        : ['You confirmed that you bought this for an organisation. The consumer right to withdraw does not apply.']),
      'The terms you accepted are attached. Privacy notice: ' + publicUrl + '/privacy.html',
      ...signature()
    ].join('\n')
  };
}

function codeEmail({ code, replaced, publicUrl }) {
  return {
    subject: replaced ? 'Your new Vocabloom access code' : 'Your Vocabloom access code',
    text: [
      'Your access code: ' + code,
      ...(replaced ? ['Your old code has stopped working, and everyone who used it was logged out.'] : []),
      '',
      howToStart(publicUrl),
      'If you did not ask for this, reply to this e-mail.',
      ...signature()
    ].join('\n')
  };
}

/** Confirms a withdrawal made while logged in. It repeats what was declared, with the date and the time. */
function withdrawalEmail({ label, orderId, at }) {
  return {
    subject: 'We have received your withdrawal from Vocabloom',
    text: [
      'We received this declaration on ' + momentText(at) + ':',
      '',
      '"I withdraw from my contract with Vocabloom."',
      'Plan: ' + label,
      'Order: ' + orderId,
      '',
      'Your access has ended. We will pay the refund due to you under section 9 of our terms to the payment method you used, within 14 days of that date.',
      'If you have a question, reply to this e-mail.',
      ...signature()
    ].join('\n')
  };
}

/** Confirms a declaration made with the public form, where nobody is logged in. */
function declarationEmail({ kind, name, reference, at }) {
  const withdraw = kind === 'withdraw';
  return {
    subject: withdraw ? 'We have received your withdrawal from Vocabloom' : 'We have received your cancellation of Vocabloom',
    text: [
      'We received this declaration on ' + momentText(at) + ':',
      '',
      withdraw ? '"I withdraw from my contract with Vocabloom."' : '"I terminate my contract with Vocabloom."',
      'Name: ' + name,
      'Order or plan: ' + (reference || 'not given'),
      '',
      'That date and time count as the moment of your declaration. We will now find the contract, carry this out and write to you.',
      'If you did not send this declaration, reply to this e-mail.',
      ...signature()
    ].join('\n')
  };
}

function reminderEmail({ trial, label, price, date, publicUrl }) {
  return {
    subject: trial ? 'Your Vocabloom trial ends on ' + date : 'Your Vocabloom plan renews on ' + date,
    text: [
      trial ? 'Your free trial ends on ' + date + '. Your plan then starts by itself.' : 'Your plan renews by itself on ' + date + '.',
      '',
      'Plan: ' + label,
      'Price: ' + price + ' each month, until you stop it',
      '',
      'To stop it before that date, open ' + publicUrl + ', log in, open "My plan" and choose "Terminate the contract here".',
      'Without your code, use ' + publicUrl + '/#contract or reply to this e-mail.',
      ...signature()
    ].join('\n')
  };
}

const CLOSED_REASONS = Object.freeze({
  country: 'Vocabloom is sold in the European Union only, and your billing address is in another country.',
  trial: 'The free trial can be used once, and it has already been used with this e-mail address or card.'
});

function closedOrderEmail({ reason, paid, orderId, publicUrl }) {
  return {
    subject: 'We could not open your Vocabloom account',
    text: [
      CLOSED_REASONS[reason],
      'No account was opened and nothing will renew. Order: ' + orderId,
      paid ? 'We will refund what you paid to the payment method you used, within 14 days.' : 'You have not been charged.',
      ...(reason === 'trial' ? ['You can still choose a plan without the trial at ' + publicUrl + '.'] : []),
      'If you think this is a mistake, reply to this e-mail.',
      ...signature()
    ].join('\n')
  };
}

module.exports = {
  EmailError, sendEmail, tellOperator, purchaseEmail, codeEmail, withdrawalEmail, declarationEmail, reminderEmail, closedOrderEmail
};
