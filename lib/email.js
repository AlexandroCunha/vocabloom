'use strict';
/**
 * E-mails to customers and to the operator, sent with Resend. They are plain text, so no link can be rewritten
 * for tracking. Addresses and access codes are never logged, and an address is not kept after the e-mail is sent.
 */
const RESEND_URL = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10 * 1000;

class EmailError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EmailError';
  }
}

/** `idempotencyKey` stops Resend from sending the same e-mail twice when a request is repeated within a day. */
async function sendEmail(config, { to, subject, text, idempotencyKey }, fetchImpl) {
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
      body: JSON.stringify({ from: config.emailFrom, to: [to], reply_to: config.operatorEmail || undefined, subject, text }),
      signal: controller.signal
    });
    if (!response.ok) throw new EmailError('Resend answered with status ' + response.status);
  } catch (error) {
    throw error instanceof EmailError ? error : new EmailError('Resend request failed');
  } finally {
    clearTimeout(timer);
  }
}

/** Confirms the contract as well, so it names the plan, the price, the renewal and the right to withdraw. */
function accessCodeEmail({ code, label, price, renews, paidUntil, publicUrl }) {
  return {
    subject: 'Your Vocabloom access code',
    text: [
      'Thank you for choosing Vocabloom.',
      '',
      'Your access code: ' + code,
      '',
      'To start, open ' + publicUrl + ', choose "I am a teacher" or "I am a school", then "I have an access code".',
      'Keep this e-mail. We store only a scrambled form of the code, so we cannot show it to you again.',
      '',
      'Plan: ' + label,
      'Price: ' + price,
      renews
        ? 'This plan renews every month until you stop it. The period you have paid for ends on ' + paidUntil + '.'
        : 'This is one payment and it does not renew. You can use it until ' + paidUntil + '.',
      '',
      ...(renews ? ['To stop the renewal, log in, open "My plan" and choose "Terminate the contract here".'] : []),
      'If you are a consumer, you can withdraw within 14 days of your purchase, without giving a reason: log in, open "My plan" and choose "Withdraw from the contract", or reply to this e-mail.',
      'Terms: ' + publicUrl + '/terms.html',
      'Privacy notice: ' + publicUrl + '/privacy.html'
    ].join('\n')
  };
}

function withdrawalEmail({ label, date }) {
  return {
    subject: 'We have received your withdrawal from Vocabloom',
    text: [
      'We received your withdrawal from this contract on ' + date + '.',
      '',
      'Plan: ' + label,
      '',
      'Your access has ended. We will pay the refund due to you under section 9 of our terms to the payment method you used, within 14 days of that date.',
      'If you have a question, reply to this e-mail.'
    ].join('\n')
  };
}

module.exports = { EmailError, sendEmail, accessCodeEmail, withdrawalEmail };
