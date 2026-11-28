#!/usr/bin/env node
'use strict';
/**
 * Looks after customers. docs/OPERATIONS.md says when to use each command.
 *
 *   node scripts/admin.js list
 *   node scripts/admin.js show         --order cs_live_...       everything stored about a customer, as JSON
 *   node scripts/admin.js resend-code  --order cs_live_...       sends the code again
 *   node scripts/admin.js replace-code --order cs_live_... --yes stops the code and sends a new one
 *   node scripts/admin.js end-contract --order cs_live_... --yes ends only this purchase, and shows what was used
 *   node scripts/admin.js feature      --order cs_live_... --add branding-setup   (or --remove)
 *   node scripts/admin.js branding     --order cs_live_... --name "My School" --colour "#123456"
 *   node scripts/admin.js delete       --order cs_live_... --yes deletes a customer, their codes and counters
 *   node scripts/admin.js notify       --subject "..." --text-file message.txt [--yes]   without --yes, only counts
 *   node scripts/admin.js backup       --file backups/2026-11-28.json
 *   node scripts/admin.js restore      --file backups/2026-11-28.json --yes
 *   node scripts/admin.js check        what is still missing before anything can be sold
 *
 * --order also accepts a customer key (vb:customer:...), for customers made by hand.
 * It uses the same settings as the server (see .env.example), which can come from a .env file. It never prints a
 * code, a secret or an e-mail address.
 */
const fs = require('fs');
const path = require('path');
const { readConfig } = require('../lib/config');
const { createStore } = require('../lib/store');
const { findLegalGaps } = require('../lib/legal');
const { FEATURES, PLANS } = require('../lib/plans');
const { cleanName, cleanColour } = require('../lib/branding');
const { deleteCustomer, getCustomer, liveContracts, updateCustomer, KEY_PREFIX } = require('../lib/customers');
const { KEY_PREFIX: QUOTA_PREFIX, usageOf } = require('../lib/quota');
const { ORDER_PREFIX, canSell, endContract, ownerEmail, replaceCode, resendCode } = require('../lib/payments');
const { sendEmail } = require('../lib/email');

/** What a backup holds: customers, their links and their balances. Worksheets, logins and limits are left out. */
const BACKUP_PREFIXES = Object.freeze([KEY_PREFIX, ORDER_PREFIX, 'vb:subscription:', 'vb:trial:', QUOTA_PREFIX]);
const OPTIONS = Object.freeze(['order', 'add', 'remove', 'name', 'colour', 'subject', 'text-file', 'file']);
const ORDER_TOMBSTONE_SECONDS = 90 * 24 * 60 * 60;

/** Reads "command --name value --yes". Throws with a message a person can act on. */
function parseAdminArgs([command, ...rest]) {
  const options = { command, yes: false };
  for (let i = 0; i < rest.length; i += 1) {
    const name = rest[i].replace(/^--/, '');
    if (rest[i] === '--yes') { options.yes = true; continue; }
    if (!rest[i].startsWith('--') || !OPTIONS.includes(name)) throw new Error('unknown option ' + rest[i]);
    const value = rest[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error('--' + name + ' needs a value');
    options[name] = value;
    i += 1;
  }
  return options;
}

function need(options, ...names) {
  names.forEach(name => {
    if (name === 'yes' ? !options.yes : !options[name]) {
      throw new Error(name === 'yes' ? 'this cannot be undone: add --yes to confirm' : '--' + name + ' is required');
    }
  });
}

async function findKey(store, order) {
  if (order.startsWith(KEY_PREFIX)) return order;
  const link = await store.getJson(ORDER_PREFIX + order);
  if (!link || !link.customerKey) throw new Error('no customer was found for this order');
  return link.customerKey;
}

async function allCustomers(store) {
  return (await store.entries(KEY_PREFIX))
    .map(({ key, value }) => ({ key, customer: JSON.parse(value) }))
    .filter(({ customer }) => customer.kind === 'customer');
}

const COMMANDS = {
  async list({ store, now, print }) {
    const all = await allCustomers(store);
    all.forEach(({ key, customer }) => {
      const live = liveContracts(customer, now).map(contract => contract.plan + ' until ' + (contract.paidUntil || 'no end'));
      print((customer.codeOrder || key) + '  ' + (live.join(', ') || 'ended'));
    });
    print(all.length + ' customers');
  },

  async show({ store, options, print }) {
    need(options, 'order');
    const key = await findKey(store, options.order);
    const customer = await getCustomer(store, key);
    if (!customer) throw new Error('this customer has ended and was deleted');
    const balances = (await store.entries(QUOTA_PREFIX + key + ':')).map(item => ({ balance: item.key.slice((QUOTA_PREFIX + key + ':').length), used: Number(item.value) }));
    print(JSON.stringify({ key, customer, balances }, null, 2));
  },

  async 'resend-code'({ store, options, print, deps }) {
    need(options, 'order');
    if (!(await resendCode(await findKey(store, options.order), deps))) throw new Error('this customer was made by hand, so there is no address to send a code to');
    print('The code was sent to the e-mail address of the first order.');
  },

  async 'replace-code'({ store, options, print, deps }) {
    need(options, 'order', 'yes');
    await replaceCode(await findKey(store, options.order), deps);
    print('The old code has stopped. The new one was sent to the e-mail address of the first order.');
  },

  async 'end-contract'({ store, options, now, print, deps }) {
    need(options, 'order', 'yes');
    const key = await findKey(store, options.order);
    const customer = await getCustomer(store, key);
    const contract = customer && customer.contracts.find(item => item.id === options.order);
    if (!contract || contract.endedAt) throw new Error('this purchase has already ended, or it is not an order number');
    const { used, limit, unit } = await usageOf(store, key, contract, now);
    await endContract({ key, contract }, 'ended-by-operator', deps);
    print('Ended. Used: ' + used + ' of ' + limit + ' ' + unit + '. Share that was not used: ' + Math.round((limit ? (limit - used) / limit : 1) * 100) + '%');
    print('Other plans of this customer are not changed. Now pay the refund that is due, and write to the customer.');
  },

  async feature({ store, options, now, print }) {
    need(options, 'order');
    const name = options.add || options.remove;
    if (!name || !Object.prototype.hasOwnProperty.call(FEATURES, name)) throw new Error('--add or --remove needs one of: ' + Object.keys(FEATURES).join(', '));
    const customer = await updateCustomer(store, await findKey(store, options.order), now, found => {
      if (!found) throw new Error('this customer has ended and was deleted');
      found.features = found.features.filter(item => item !== name).concat(options.add ? [name] : []);
      return found;
    });
    print('Extra features: ' + (customer.features.join(', ') || 'none'));
  },

  async branding({ store, options, now, print }) {
    need(options, 'order');
    const branding = { name: cleanName(options.name || ''), colour: cleanColour(options.colour || '') };
    if ((options.name && !branding.name) || (options.colour && !branding.colour)) {
      throw new Error('use a name of up to 60 letters and numbers, and a colour such as #123456 that is dark enough to read on white');
    }
    await updateCustomer(store, await findKey(store, options.order), now, found => {
      if (!found) throw new Error('this customer has ended and was deleted');
      found.branding = branding;
      return found;
    });
    print('Saved. A name and colour on worksheets also need the feature branding-setup.');
  },

  async delete({ store, options, print }) {
    need(options, 'order', 'yes');
    const key = await findKey(store, options.order);
    const customer = await getCustomer(store, key);
    if (!customer) throw new Error('this customer has ended and was already deleted');
    const running = customer.contracts.filter(contract => contract.subscriptionId && !contract.endedAt && !contract.cancelledAt);
    if (running.length) throw new Error('stop these subscriptions in Stripe first, or the customer would still be charged: ' + running.map(item => item.subscriptionId).join(', '));
    await deleteCustomer(store, key);
    for (const { key: counter } of await store.entries(QUOTA_PREFIX + key + ':')) await store.forget(counter);
    // What stays says only that the order was deleted, so that a repeated Stripe event cannot bring it back.
    for (const contract of customer.contracts.filter(item => item.orderId)) {
      await store.putJson(ORDER_PREFIX + contract.orderId, { deleted: true }, ORDER_TOMBSTONE_SECONDS);
      if (contract.subscriptionId) await store.putJson('vb:subscription:' + contract.subscriptionId, { closed: true }, ORDER_TOMBSTONE_SECONDS);
    }
    print('Deleted. Payments and invoices stay in Stripe for as long as tax law requires.');
  },

  async notify({ store, config, options, now, print, deps }) {
    need(options, 'subject', 'text-file');
    const text = fs.readFileSync(options['text-file'], 'utf8').trim();
    if (!text) throw new Error('the message is empty');
    const everyone = (await allCustomers(store)).filter(({ customer }) => liveContracts(customer, now).length);
    const reachable = everyone.filter(({ customer }) => customer.codeOrder);
    const others = everyone.length - reachable.length;
    if (others) print(others + ' customers were made by hand. Write to them yourself.');
    if (!options.yes) return print('This would send the message to ' + reachable.length + ' customers. Add --yes to send it.');
    let failed = 0;
    for (const { customer } of reachable) {
      try {
        const id = require('crypto').createHash('sha256').update(options.subject + text).digest('hex').slice(0, 16);
        await sendEmail(config, { to: await ownerEmail(customer, deps), subject: options.subject, text, idempotencyKey: 'notice/' + id + '/' + customer.codeOrder }, deps.fetch);
      } catch (error) {
        failed += 1;
        print('Not sent for order ' + customer.codeOrder + ': ' + error.message);
      }
    }
    if (failed) throw new Error(failed + ' of ' + reachable.length + ' messages were not sent. Run the same command again today: nobody gets it twice');
    return print('Sent to ' + reachable.length + ' customers.');
  },

  async backup({ store, options, now, print }) {
    need(options, 'file');
    const entries = [];
    for (const prefix of BACKUP_PREFIXES) entries.push(...await store.entries(prefix));
    fs.mkdirSync(path.dirname(path.resolve(options.file)), { recursive: true });
    // Only this user may read it, and an older backup is never overwritten.
    fs.writeFileSync(options.file, JSON.stringify({ version: 1, madeAt: new Date(now).toISOString(), entries }), { mode: 0o600, flag: 'wx' });
    print('Saved ' + entries.length + ' entries. Keep this file private: it has order numbers and the labels of team codes.');
  },

  async restore({ store, options, now, print }) {
    need(options, 'file', 'yes');
    const backup = JSON.parse(fs.readFileSync(options.file, 'utf8'));
    if (backup.version !== 1 || !Array.isArray(backup.entries)) throw new Error('this is not a Vocabloom backup');
    const age = Math.floor((now - Date.parse(backup.madeAt)) / 1000);
    let restored = 0;
    let kept = 0;
    for (const { key, value, ttl } of backup.entries) {
      if (!BACKUP_PREFIXES.some(prefix => String(key).startsWith(prefix))) throw new Error('the backup has an unexpected entry');
      if (ttl - age <= 0) continue;
      // What is in the database now is newer than the backup, so it is never replaced.
      if ((await store.entries(key)).some(item => item.key === key)) { kept += 1; continue; }
      await store.restoreEntry({ key, value, ttl: ttl - age });
      restored += 1;
    }
    print('Restored ' + restored + ' missing entries and kept ' + kept + ' that already exist. '
      + 'Then follow "After restoring" in docs/OPERATIONS.md: changes made after the backup are not in it.');
  },

  async check({ store, config, print }) {
    const missing = [
      ['STRIPE_SECRET_KEY', config.stripeSecretKey], ['STRIPE_WEBHOOK_SECRET', config.stripeWebhookSecret],
      ['ACCESS_CODE_SECRET (32 characters or more)', config.codeSecret.length >= 32], ['RESEND_API_KEY', config.resendApiKey],
      ['OPERATOR_EMAIL', config.operatorEmail], ['the shared database (Upstash)', store],
      ['STRIPE_PORTAL_URL (so customers can change their card)', config.portalUrl]
    ].filter(([, value]) => !value).map(([name]) => 'Setting: ' + name);
    [...missing, ...findLegalGaps().map(gap => 'Legal text: ' + gap)].forEach(line => print(line));
    const onSale = Object.keys(PLANS).filter(plan => canSell(config, { shared: store }, plan));
    print(onSale.length ? 'On sale with these settings: ' + onSale.join(', ') : 'Nothing can be sold with these settings.');
  }
};

/** `deps` exists for tests: the store, the settings, fetch, the clock and the output can be replaced. */
async function runAdmin(argv, deps = {}) {
  const options = parseAdminArgs(argv);
  if (!Object.prototype.hasOwnProperty.call(COMMANDS, options.command || '')) {
    throw new Error('choose a command: ' + Object.keys(COMMANDS).join(', '));
  }
  const config = deps.config || readConfig();
  const store = deps.store || createStore(config).shared;
  if (!store && options.command !== 'check') throw new Error('Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN first.');
  const now = deps.now ? deps.now() : Date.now();
  const print = deps.print || console.log;
  await COMMANDS[options.command]({ store, config, options, now, print, deps: { store, config, fetch: deps.fetch, now } });
}

if (require.main === module) {
  require('./load-env').loadEnvFile();
  runAdmin(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { parseAdminArgs, runAdmin };
