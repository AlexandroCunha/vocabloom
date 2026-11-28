'use strict';
/** The legal pages, the order page and the code must say the same things, and everything must be in English. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { TERMS_VERSION, OPERATOR, BUTTONS, CONSENTS, CONSENTS_BY_BUYER, EU_COUNTRIES, LEGAL_PAGES, findLegalGaps } = require('../lib/legal');
const { PLANS, PAGES_PER_CONVERSION } = require('../lib/plans');
const { LIMITS, DEFAULTS } = require('../lib/config');
const { readConfig } = require('../lib/config');

const ROOT = path.join(__dirname, '..');
const pageText = name => fs.readFileSync(path.join(ROOT, 'public', name), 'utf8').replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]*>/g, ' ')
  .replace(/&rsquo;/g, '’').replace(/&[lr]dquo;/g, '"').replace(/\s+/g, ' ');
const says = (name, ...facts) => facts.forEach(fact => assert.ok(pageText(name).includes(fact), name + ' does not say: ' + fact));

test('customers accept the version of the terms that is published', () => {
  assert.ok(fs.readFileSync(path.join(ROOT, 'public', 'terms.html'), 'utf8').includes('datetime="' + TERMS_VERSION + '"'));
  LEGAL_PAGES.forEach(name => says(name, OPERATOR.contact, 'Alexandro Silva'));
});

test('nothing can be sold while a legal page has a gap, a draft note, or no address', () => {
  const gaps = findLegalGaps();
  assert.equal(readConfig({}).legalTextsReady, gaps.length === 0);
  LEGAL_PAGES.forEach(name => {
    const html = fs.readFileSync(path.join(ROOT, 'public', name), 'utf8');
    if (/class="todo"|\[(?!square brackets)[^\]]+\]/.test(html)) assert.ok(gaps.some(gap => gap.startsWith(name)), name);
  });
  if (!OPERATOR.address) assert.ok(gaps.some(gap => gap.includes('address')));
  else LEGAL_PAGES.forEach(name => says(name, OPERATOR.address));
});

test('the functions that read the legal pages have them when they run on Vercel', () => {
  const { functions } = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  for (const name of ['api/checkout.js', 'api/stripe-webhook.js']) {
    const included = functions[name].includeFiles;
    LEGAL_PAGES.forEach(page => assert.ok(included.startsWith('public/{') && included.includes(page.replace('.html', '')), name + ': ' + page));
  }
});

test('Article 11a: the words of the buttons, how to withdraw, and the model form are in the terms', () => {
  says('terms.html', BUTTONS.withdraw, BUTTONS.confirmWithdrawal, 'You do not need to log in', 'with the date and the time', '14 days',
    'Model withdrawal form', 'hereby give notice', 'Delete as appropriate', 'in proportion to what we provided', 'at the latest 14 days after the day you told us');
  const html = fs.readFileSync(path.join(ROOT, 'public', 'terms.html'), 'utf8');
  assert.ok(html.includes('id="withdrawal-form"') && html.includes('href="/#contract"'));
  for (const name of [...LEGAL_PAGES, 'thanks.html']) {
    assert.ok(fs.readFileSync(path.join(ROOT, 'public', name), 'utf8').includes('href="/#contract">' + BUTTONS.withdraw), name + ': the link to withdraw');
  }
});

test('the terms say what the plans and the server do', () => {
  const { teacher, student } = PLANS;
  says('terms.html',
    teacher.conversionsPerPeriod + ' conversions in each paid month',
    teacher.trial.days + ' days, for up to ' + teacher.trial.pages + ' pages',
    'up to ' + student.conversionsPerPeriod + ' in each paid month',
    'a PDF of up to ' + PAGES_PER_CONVERSION + ' pages',
    LIMITS.maxPdfPages + ' pages',
    PLANS.credits.conversions + ' or ' + PLANS['credits-200'].conversions + ' conversions, to use within 12 months',
    'within ' + DEFAULTS.cacheTtlDays + ' days', 'They do not renew by themselves', 'Monday to Friday', 'one trial for each e-mail address and each card',
    'at least 30 days before', 'Your access stops 2 days after');
  says('privacy.html', DEFAULTS.cacheTtlDays + ' days', DEFAULTS.shareTtlDays + ' days', 'At most 2 days', '400 days', '800 days', '2 years');
});

test('every buyer confirms the terms, and only consumers are asked about the early start and the right to withdraw', () => {
  Object.entries(CONSENTS_BY_BUYER).forEach(([buyer, names]) => {
    names.forEach(name => assert.ok(CONSENTS[name], name));
    assert.equal(names.includes('start'), buyer !== 'organisation', buyer);
  });
  assert.match(CONSENTS.start, /lose the right to withdraw once the service has been fully provided/);
  assert.equal(Object.keys(EU_COUNTRIES).length, 27);
  ['GB', 'NO', 'CH', 'IS'].forEach(code => assert.equal(EU_COUNTRIES[code], undefined));
});

test('Article 28: the agreement for schools has every required part', () => {
  says('school-agreement.html', 'documented instructions', 'Confidentiality', 'Article 32', 'general authorisation', 'can object', 'answer people who use their rights',
    'Articles 32 to 36', 'personal data breach without undue delay', 'deleted or returned', 'audits and inspections', 'Duration', 'Special categories', 'Anthropic', 'Vercel', 'Upstash');
});

test('the privacy notice names every provider, every right and the cleaning of PDFs', () => {
  says('privacy.html', 'Anthropic', 'Vercel', 'Upstash', 'Stripe', 'Resend', 'Gmail', 'access to your data', 'correction', 'deletion', 'restriction', 'object',
    'supervisory authority', 'document properties', 'Student mode', 'Free trial', 'team codes');
  assert.doesNotMatch(pageText('privacy.html'), /UK GDPR|United Kingdom/);
  says('student-privacy.html', 'Ask an adult first', 'The AI can be wrong', 'It is not a school mark', 'Clear everything on this device');
});

test('everything in the project is in English', () => {
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n')
    .filter(file => /\.(js|json|html|css|md|txt|yml|webmanifest|svg|example)$/.test(file) && file !== 'test/legal.test.js' && fs.existsSync(path.join(ROOT, file)));
  assert.ok(files.length > 60);
  const portuguese = /\b(não|você|também|então|já|até|são|está|através|código|página|português|obrigad[oa]|escola|professor(a|es)|aluno|aluna|senha|folha|usuário|configuração|pagamento|preço|teste grátis)\b/iu;
  files.forEach(file => {
    const found = fs.readFileSync(path.join(ROOT, file), 'utf8').match(portuguese);
    assert.equal(found && found[0], null, file);
  });
  assert.match(fs.readFileSync(path.join(ROOT, 'public/.well-known/security.txt'), 'utf8'), /^Preferred-Languages: en$/m);
  fs.readdirSync(path.join(ROOT, 'public')).filter(name => name.endsWith('.html')).forEach(name => {
    assert.match(fs.readFileSync(path.join(ROOT, 'public', name), 'utf8'), /<html lang="en-GB">/, name);
  });
});
