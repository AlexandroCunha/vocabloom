'use strict';
/** Branding, the AI note, printing and the offline pack: browser code that runs in a sandbox. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { SRC } = require('../scripts/build');
const { cleanBrand } = require('../lib/branding');
const { normalize } = require('../lib/normalize');

const FILES = ['js/core/text.js', 'js/core/worksheet.js', 'js/core/grading.js', 'js/share/qr.js', 'js/share/zip.js', 'js/player/items.js', 'js/player/markup.js', 'js/share/print.js'];
const f = vm.runInNewContext(
  "const esc = value => String(value == null ? '' : value).replace(/[&<>\"']/g, c => '&#' + c.charCodeAt(0) + ';'); const LOGO = '<svg>logo</svg>'; const location = { protocol: 'https:' };"
  + "const buildStandalonePage = worksheet => 'PAGE ' + worksheet.title;"
  + FILES.map(file => fs.readFileSync(path.join(SRC, file), 'utf8')).join('\n')
  + '\n({ normaliseWorksheet, readBrand, slimJSON, qrMatrix, qrSvg, makeZip, crc32, playerHtml, buildItemIndex, printablePage, offlinePackFiles })',
  { TextEncoder, Uint8Array, Math, JSON });

const WORKSHEET = {
  title: 'Unit <1>', aiAssisted: true,
  sections: [
    { type: 'fill', title: 'A', items: [{ prompt: 'I ___ here.', answers: ['am'], explanation: 'Because.' }] },
    { type: 'match', title: 'B', items: [{ left: 'cat', right: 'gato' }, { left: 'dog', right: 'perro' }] },
    { type: 'choice', title: 'C', items: [{ prompt: 'Pick', options: ['secret-right', 'other'], answers: ['secret-right'] }] },
    { type: 'open', title: 'D', items: [{ prompt: 'Write' }] }
  ]
};
const page = worksheet => f.playerHtml(f.normaliseWorksheet(worksheet), f.buildItemIndex(f.normaliseWorksheet(worksheet)), { listen: false, home: false });

test('the server and the page follow the same branding rules, whatever a link contains', () => {
  const cases = [
    null, 'x', {}, { plain: true }, { plain: 'yes' }, { name: 'Scoil Íde, No. 5' }, { name: '<b>x</b>' }, { name: 'x'.repeat(61) }, { name: 5 },
    { colour: '#123456' }, { colour: '#ABCDEF' }, { colour: '#ffff00' }, { colour: '#767676' }, { colour: '#777777' }, { colour: 'red' }, { colour: '#123456;x:url(y)' },
    { plain: true, name: 'A', colour: '#000000' }
  ];
  cases.forEach(raw => assert.deepEqual(JSON.parse(JSON.stringify(f.readBrand(raw))), cleanBrand(raw), JSON.stringify(raw)));
  assert.equal(cleanBrand({ colour: '#ffff00' }), null, 'yellow cannot be read on white');
  assert.equal(cleanBrand({ colour: '#123456;x:url(y)' }), null);
});

test('a worksheet shows its own brand, and a white label never hides the AI note or the privacy link', () => {
  assert.match(page(WORKSHEET), /logo[\s\S]*Made with Vocabloom/);
  const plain = page({ ...WORKSHEET, brand: { plain: true, name: 'My School', colour: '#123456' } });
  assert.doesNotMatch(plain, /Vocabloom|logo/);
  assert.match(plain, /style="background:#123456"[\s\S]*My School/);
  assert.match(plain, /privacy\.html[\s\S]*created with AI and may contain mistakes\.<\/p><\/div>$/);
  assert.match(page({ title: 'An old link', sections: [] }), /created with AI/, 'links made before this note have it too');
  assert.doesNotMatch(page({ ...WORKSHEET, brand: { plain: true } }), /Vocabloom|brand-mini/);
  assert.match(page({ ...WORKSHEET, brand: { name: 'My School' } }), /Made with Vocabloom/, 'a name alone does not remove it');
});

test('the AI note is machine-readable in links, short links and printed pages, and old links do not change', () => {
  assert.match(f.slimJSON(f.normaliseWorksheet(WORKSHEET)), /"aiAssisted":true/);
  assert.equal(normalize({ ...WORKSHEET }).aiAssisted, true);
  assert.match(f.printablePage(f.normaliseWorksheet(WORKSHEET), false), /<meta name="ai-assisted" content="true">[\s\S]*created with AI/);
  assert.match(f.printablePage(f.normaliseWorksheet({ title: 'T', sections: [] }), true), /created with AI/);
  const old = f.slimJSON(f.normaliseWorksheet({ title: 'T', sections: [] }));
  assert.doesNotMatch(old, /aiAssisted|brand/, 'the saved answers of old worksheets are found by this text');
});

test('a QR code uses a school colour only when cameras can read it', () => {
  const matrix = f.qrMatrix('https://example.test/#w=abcdefghijkl');
  assert.match(f.qrSvg(matrix, '#123456'), /fill="#123456"/);
  for (const colour of [undefined, '', '#ffff00', '"><script>']) assert.match(f.qrSvg(matrix, colour), /fill="#0B1D24"/);
});

test('the printed worksheet has no answers, the answer key has them all, and text cannot become HTML', () => {
  const worksheet = f.normaliseWorksheet(WORKSHEET);
  const student = f.printablePage(worksheet, false);
  assert.doesNotMatch(student, /Because|<b>am<\/b>|cat[^<]*gato|<1>/);
  ['______________', 'gato', 'perro', 'secret-right', 'Name:', 'class="line"'].forEach(text => assert.ok(student.includes(text), text));
  assert.ok(student.indexOf('gato') < student.indexOf('cat'), 'the choices are in a box, not next to their question');
  const key = f.printablePage(worksheet, true);
  ['<b>am</b>', 'Because.', '<b>gato</b>', '<b>secret-right</b>', 'Open answer'].forEach(text => assert.ok(key.includes(text), text));
});

test('the offline pack is a valid ZIP with the four files', () => {
  assert.equal(f.crc32(new TextEncoder().encode('123456789')), 0xCBF43926, 'the standard check value');
  const files = f.offlinePackFiles(f.normaliseWorksheet(WORKSHEET));
  const zip = Buffer.concat(Array.from(f.makeZip(files)).map(part => Buffer.from(part)));
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054B50);
  assert.equal(zip.readUInt16LE(end + 10), 4);
  let at = zip.readUInt32LE(end + 16);
  assert.equal(at + zip.readUInt32LE(end + 12), end);
  Array.from(files).forEach(file => {
    assert.equal(zip.readUInt32LE(at), 0x02014B50);
    const nameLength = zip.readUInt16LE(at + 28);
    const size = zip.readUInt32LE(at + 24);
    const local = zip.readUInt32LE(at + 42);
    assert.equal(zip.toString('utf8', at + 46, at + 46 + nameLength), file.name);
    assert.equal(zip.readUInt32LE(local), 0x04034B50);
    const start = local + 30 + zip.readUInt16LE(local + 26);
    assert.equal(zip.toString('utf8', start, start + size), file.text);
    assert.equal(zip.readUInt32LE(at + 16), f.crc32(zip.subarray(start, start + size)));
    at += 46 + nameLength;
  });
  if (process.env.SAVE_ZIP) fs.writeFileSync(process.env.SAVE_ZIP, zip);
});
