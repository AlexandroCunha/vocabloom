'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createShop, DAY, BUYER } = require('../scripts/fake-shop');
const { createRedisBackend, createMemoryBackend } = require('../lib/store');
const { createFakeRedis } = require('../scripts/fake-redis');
const { parseAdminArgs, runAdmin } = require('../scripts/admin');
const { setUp } = require('../scripts/stripe-test-setup');
const { PLANS } = require('../lib/plans');

async function admin(shop, args, store = shop.memory) {
  const lines = [];
  await runAdmin(args, { store, config: shop.config, fetch: shop.fetch, now: () => shop.state.time, print: line => lines.push(line) });
  return lines.join('\n');
}
const opens = async (shop, code) => (await shop.call('account', { method: 'GET', code })).status === 200;
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vocabloom-test-'));

test('options are read strictly, and nothing that cannot be undone runs without --yes', async () => {
  assert.deepEqual(parseAdminArgs(['delete', '--order', 'cs_1', '--yes']), { command: 'delete', order: 'cs_1', yes: true });
  assert.throws(() => parseAdminArgs(['list', '--everything']), /unknown option/);
  assert.throws(() => parseAdminArgs(['show', '--order']), /needs a value/);
  const shop = createShop();
  const { session, code } = await shop.buy('credits');
  for (const command of ['delete', 'replace-code']) await assert.rejects(admin(shop, [command, '--order', session.id]), /--yes/);
  await assert.rejects(admin(shop, ['restore', '--file', 'x']), /--yes/);
  await assert.rejects(admin(shop, ['constructor']), /choose a command/);
  await assert.rejects(admin(shop, ['show', '--order', 'cs_unknown']), /no customer/);
  assert.ok(await opens(shop, code));
});

test('a data request: everything stored can be shown and then deleted, and a repeated event does not bring it back', async () => {
  const shop = createShop();
  const { session, code, key } = await shop.buy('school');
  const { code: colleague } = (await shop.call('team', { code, body: { role: 'teacher', label: 'Room 4' } })).json;
  const { makePdf } = require('../scripts/fake-pdf');
  await shop.call('convert', { code, body: { pdf: makePdf().toString('base64') } });

  const shown = JSON.parse(await admin(shop, ['show', '--order', session.id]));
  assert.equal(shown.customer.members[0].label, 'Room 4');
  assert.equal(shown.balances[0].used, 1);
  assert.ok(!JSON.stringify(shown).includes(code) && !JSON.stringify(shown).includes(BUYER));

  await admin(shop, ['delete', '--order', session.id, '--yes']);
  assert.equal(await opens(shop, code) || await opens(shop, colleague), false);
  const left = (await shop.memory.entries('vb:')).filter(entry => entry.key.includes(key.slice(12)) || entry.value.includes(key.slice(12)));
  assert.deepEqual(left.filter(entry => !entry.key.startsWith('vb:session:') && !/^vb:(day|convert)/.test(entry.key)), []);
  assert.equal(await shop.send('checkout.session.completed', session), 200);
  assert.equal(await opens(shop, code), false);
});

test('one purchase can be ended without touching the others, and the share to refund is shown', async () => {
  const shop = createShop();
  const teacher = await shop.buy('teacher');
  const pack = await shop.buy('credits', { customer: teacher.key.slice('vb:customer:'.length) });
  const { makePdf } = require('../scripts/fake-pdf');
  await shop.call('convert', { code: teacher.code, body: { pdf: makePdf().toString('base64') } });
  await assert.rejects(admin(shop, ['end-contract', '--order', teacher.session.id]), /--yes/);
  assert.match(await admin(shop, ['end-contract', '--order', teacher.session.id, '--yes']), /Used: 1 of 30 conversions\. Share that was not used: 97%/);
  assert.equal(shop.state.subscriptions[teacher.session.subscription].status, 'canceled');
  const { account } = (await shop.call('account', { method: 'GET', code: teacher.code })).json;
  assert.deepEqual(account.contracts.map(item => item.id), [pack.session.id]);
  await assert.rejects(admin(shop, ['end-contract', '--order', teacher.session.id, '--yes']), /already ended/);
});

test('a customer who would still be charged is not deleted', async () => {
  const shop = createShop();
  const { session } = await shop.buy('teacher');
  await assert.rejects(admin(shop, ['delete', '--order', session.id, '--yes']), /still be charged: sub_/);
});

test('codes can be sent again or replaced, without ever being printed', async () => {
  const shop = createShop();
  const { session, code } = await shop.buy('teacher');
  const output = await admin(shop, ['resend-code', '--order', session.id]) + await admin(shop, ['replace-code', '--order', session.id, '--yes']);
  const next = shop.emailsTo(BUYER).at(-1).text.match(/Your access code: (\S+)/)[1];
  assert.ok(!output.includes(code) && !output.includes(next) && !output.includes(BUYER));
  assert.deepEqual([await opens(shop, code), await opens(shop, next)], [false, true]);
});

test('branding is set up by hand for a school that asked for it', async () => {
  const shop = createShop();
  const { session, code } = await shop.buy('school');
  assert.match(await admin(shop, ['feature', '--order', session.id, '--add', 'branding-setup']), /branding-setup/);
  await assert.rejects(admin(shop, ['feature', '--order', session.id, '--add', 'everything']), /needs one of/);
  await assert.rejects(admin(shop, ['branding', '--order', session.id, '--colour', '#ffff00']), /dark enough/);
  await admin(shop, ['branding', '--order', session.id, '--name', 'Scoil Íde', '--colour', '#123456']);
  const { makePdf } = require('../scripts/fake-pdf');
  const { worksheet } = (await shop.call('convert', { code, body: { pdf: makePdf().toString('base64') } })).json;
  assert.deepEqual(worksheet.brand, { plain: false, name: 'Scoil Íde', colour: '#123456' });
  assert.match(await admin(shop, ['feature', '--order', session.id, '--remove', 'branding-setup']), /none/);
});

test('a notice counts first, then reaches every live customer once, even when it is run again', async () => {
  const shop = createShop();
  await shop.buy('teacher');
  await shop.buy('credits', { email: 'second@example.com' });
  await runAdmin(['list'], { store: shop.memory, config: shop.config, now: () => shop.state.time, print: () => {} });
  const file = path.join(scratch(), 'notice.txt');
  fs.writeFileSync(file, 'The terms change on 1 January.');
  const args = ['notify', '--subject', 'A change', '--text-file', file];
  assert.match(await admin(shop, args), /would send the message to 2 customers/);
  assert.equal(shop.state.emails.length, 2, 'only the two confirmations so far');

  shop.state.failEmail = email => email.to[0] === 'second@example.com';
  await assert.rejects(admin(shop, [...args, '--yes']), /1 of 2 messages were not sent/);
  shop.state.failEmail = () => false;
  assert.match(await admin(shop, [...args, '--yes']), /Sent to 2/);
  assert.equal(shop.emailsTo(BUYER).filter(email => email.subject === 'A change').length, 1);
});

test('a backup brings back what was lost, with its remaining time, and never replaces what is newer', async () => {
  const shop = createShop();
  const first = await shop.buy('credits');
  const second = await shop.buy('teacher', { email: 'second@example.com' });
  await shop.call('session', { code: first.code });
  const file = path.join(scratch(), 'backup.json');
  await admin(shop, ['backup', '--file', file]);
  assert.equal(fs.statSync(file).mode & 0o077, 0, 'nobody else on this computer can read it');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /vb:session|example\.com/);
  await assert.rejects(admin(shop, ['backup', '--file', file]), /EEXIST/, 'an older backup is never overwritten');

  const ttl = async key => (await shop.memory.entries(key))[0].ttl;
  const before = await ttl(first.key);
  await shop.memory.forget(first.key);
  await shop.call('account', { code: second.code, body: { action: 'withdraw', contract: second.session.id } });
  shop.state.time += 5 * DAY;
  assert.match(await admin(shop, ['restore', '--file', file, '--yes']), /Restored 1 missing/);
  assert.ok(await opens(shop, first.code));
  assert.equal(await ttl(first.key), before - 5 * 86400);
  assert.equal(await opens(shop, second.code), false, 'the withdrawal after the backup still counts');
});

test('the database can list and restore entries, over several pages, and count by more than one', async () => {
  const fake = createFakeRedis();
  const port = await fake.start();
  try {
    for (const store of [createRedisBackend({ url: 'http://127.0.0.1:' + port, token: 'test-token' }), createMemoryBackend()]) {
      for (let i = 0; i < 5; i++) await store.putJson('vb:a:' + i, { i }, 100);
      await store.hit('vb:b:1', 50, 7);
      await store.release('vb:b:1', 3);
      assert.deepEqual((await store.entries('vb:a:')).map(entry => JSON.parse(entry.value).i).sort(), [0, 1, 2, 3, 4]);
      const [counter] = await store.entries('vb:b:');
      assert.deepEqual([counter.value, counter.ttl > 0], ['4', true]);
      await store.forget('vb:b:1');
      await store.restoreEntry(counter);
      assert.equal((await store.hit('vb:b:1', 50, 2)).count, 6, 'a restored counter still counts');
      await store.release('vb:gone', 4);
      assert.equal((await store.entries('vb:gone')).length, 0);
    }
  } finally {
    await fake.stop();
  }
});

test('the check lists what is missing, and the test set-up never uses a live key', async () => {
  const shop = createShop({ stripeSecretKey: '', legalTextsReady: false });
  const output = await admin(shop, ['check']);
  assert.match(output, /STRIPE_SECRET_KEY/);
  assert.match(output, /Nothing can be sold/);
  assert.match(await admin(createShop(), ['check']), /On sale with these settings: teacher/);

  for (const key of ['sk_live_x', 'rk_live_x', '', undefined]) {
    await assert.rejects(setUp(key, () => assert.fail('no request may be made'), () => {}), /live key is never used/);
  }
  const made = [];
  const fetch = async (url, options) => ({ ok: true, json: async () => {
    if (options.method === 'GET') return { data: url.includes('vocabloom_teacher_1150') ? [{ id: 'price_old' }] : [] };
    made.push(new URLSearchParams(options.body));
    return { id: 'price_' + made.length };
  } });
  let line = '';
  await setUp('sk_test_x', fetch, text => { line = text; });
  assert.match(line, /^STRIPE_PRICES=teacher:price_old,student:price_1,/);
  assert.equal(made.length, Object.keys(PLANS).length - 1);
  assert.deepEqual([made[0].get('unit_amount'), made[0].get('recurring[interval]'), made[0].get('tax_behavior')], ['890', 'month', 'inclusive']);
});
