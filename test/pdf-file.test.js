'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanPdf, cleanJpeg, PdfError } = require('../lib/pdf-file');
const { makePdf, makePackedPdf } = require('../scripts/fake-pdf');

const SECRET = 'Anna Teacher';
const textOf = bytes => bytes.toString('latin1');

for (const [name, make] of [['a classic PDF', makePdf], ['a PDF with packed objects and a predicted table', makePackedPdf]]) {
  test(name + ': the pages are counted, and the clean copy keeps the content but no properties or scripts', () => {
    for (const pages of [1, 2, 7]) {
      const original = make({ pages, text: 'The question', info: SECRET });
      const clean = cleanPdf(original);
      assert.equal(clean.pages, pages);
      const text = textOf(clean.bytes);
      assert.match(text, /The question/);
      ['Anna', 'xmpmeta', '/Metadata', '/Author', '/Producer', '/OpenAction', 'JavaScript', '/Info'].forEach(word => {
        assert.ok(!text.includes(word), word + ' is left out');
      });
      assert.equal(cleanPdf(clean.bytes).pages, pages, 'the copy can be read again');
    }
  });
}

test('the same worksheet saved by two people gives the same clean copy, so it is only converted once', () => {
  assert.deepEqual(cleanPdf(makePdf({ info: 'Anna' })).bytes, cleanPdf(makePdf({ info: 'Somebody Else' })).bytes);
});

test('a false page count cannot make a long PDF cheaper', () => {
  const forged = Buffer.from(textOf(makePdf({ pages: 9 })).replace('/Count 9', '/Count 1'), 'latin1');
  const clean = cleanPdf(forged);
  assert.equal(clean.pages, 9);
  assert.match(textOf(clean.bytes), /\/Count 9/);
});

test('an edited PDF: the newest version counts, and the old one is not sent', () => {
  const first = textOf(makePdf({ pages: 1, text: 'OLD TEXT' }));
  const at = first.length;
  const start = first.match(/startxref\n(\d+)/)[1];
  const edit = '3 0 obj\n<</Length 8>>\nstream\nNEW TEXT\nendstream\nendobj\n';
  const edited = first + edit + 'xref\n3 1\n' + String(at).padStart(10, '0') + ' 00000 n \ntrailer\n<</Size 100 /Root 1 0 R /Prev ' + start + '>>\nstartxref\n' + (at + edit.length) + '\n%%EOF\n';
  const text = textOf(cleanPdf(Buffer.from(edited, 'latin1')).bytes);
  assert.match(text, /NEW TEXT/);
  assert.doesNotMatch(text, /OLD TEXT/);
});

test('a damaged table or a wrong length is repaired', () => {
  const good = textOf(makePdf({ pages: 3, text: 'Still here' }));
  for (const broken of [good.replace(/startxref\n\d+/, 'startxref\n5'), good.replace(/xref\n0 1[\s\S]*?trailer/, 'trailer'), good.replace(/\/Length \d+/g, '/Length 2')]) {
    const clean = cleanPdf(Buffer.from(broken, 'latin1'));
    assert.equal(clean.pages, 3);
    assert.match(textOf(clean.bytes), /Still here/);
  }
  const packed = textOf(makePackedPdf({ pages: 2, text: 'Packed' })).replace(/startxref\n\d+/, 'startxref\n1');
  assert.equal(cleanPdf(Buffer.from(packed, 'latin1')).pages, 2);
});

test('comment authors and attachments are left out, and form fields keep their names', () => {
  const pdf = textOf(makePdf()).replace('/Contents 3 0 R>>', '/Contents 3 0 R /Annots ['
    + '<</Type /Annot /Subtype /Text /Rect [0 0 1 1] /T (Anna) /CreationDate (D:2026) /Contents (A note)>>'
    + '<</Type /Annot /Subtype /Widget /Rect [0 0 1 1] /T (answer1)>>'
    + '<</Type /Annot /Subtype /FileAttachment /Rect [0 0 1 1] /FS <</F (x) /EF <</F 90 0 R>>>>>>]>>');
  const text = textOf(cleanPdf(Buffer.from(pdf, 'latin1')).bytes);
  assert.match(text, /A note/);
  assert.match(text, /answer1/);
  assert.doesNotMatch(text, /Anna|D:2026|xmpmeta/);
});

test('a font or a picture keeps its name, even when attachments and actions use the same one', () => {
  const pdf = textOf(makePdf()).replace('/Contents 3 0 R>>', '/Contents 3 0 R /AA <</O 91 0 R>> /Resources <</Font <</AA 3 0 R /JS 3 0 R>> /XObject <</EF 3 0 R /AF 3 0 R>>>>>>');
  const text = textOf(cleanPdf(Buffer.from(pdf, 'latin1')).bytes);
  assert.match(text, /\/Font <<\/AA \d+ 0 R\s\/JS \d+ 0 R>>/);
  assert.match(text, /\/XObject <<\/EF \d+ 0 R\s\/AF \d+ 0 R>>/);
  assert.doesNotMatch(text, /app\.alert|\/O \d/, 'the action of the page is still left out');
});

test('a photo keeps its picture and loses what describes it', () => {
  const part = (marker, body) => Buffer.concat([Buffer.from([0xFF, marker, 0, body.length + 2]), Buffer.from(body)]);
  const picture = Buffer.from([0xFF, 0xDA, 0, 2, 1, 2, 3, 0xFF, 0xD9]);
  const photo = Buffer.concat([Buffer.from([0xFF, 0xD8]), part(0xE0, 'JFIF'), part(0xE1, 'Exif GPS 53.3'), part(0xFE, 'by Anna'), part(0xDB, 'table'), picture]);
  const clean = textOf(cleanJpeg(photo));
  assert.doesNotMatch(clean, /GPS|Anna/);
  assert.match(clean, /JFIF/);
  assert.match(clean, /table/);
  assert.ok(clean.endsWith(textOf(picture)));
  assert.deepEqual(cleanJpeg(Buffer.from('not a jpeg')), Buffer.from('not a jpeg'));
});

test('a protected PDF and something that only looks like a PDF are refused, with the reason', () => {
  const reason = bytes => {
    try { cleanPdf(bytes); } catch (error) { assert.ok(error instanceof PdfError, String(error)); return error.reason; }
    return 'accepted';
  };
  assert.equal(reason(makePdf({ trailer: ' /Encrypt 92 0 R' })), 'protected');
  ['%PDF-1.4\n', '%PDF-1.4\nAAAA', '%PDF-1.4\ntrailer\n<</Root 1 0 R>>', textOf(makePdf()).replace('/Pages 2 0 R', '/Pages 77 0 R')]
    .forEach(text => assert.equal(reason(Buffer.from(text, 'latin1')), 'unreadable', text.slice(0, 40)));
});

test('hostile files end quickly: loops, deep nesting and packed bombs', () => {
  const zlib = require('zlib');
  const bomb = zlib.deflateSync(Buffer.alloc(40 * 1024 * 1024)).toString('latin1');
  const files = [
    textOf(makePdf()).replace('/Kids [4 0 R]', '/Kids [2 0 R]'),
    textOf(makePdf()).replace(/\/Length \d+/, '/Length 3 0 R'),
    '%PDF-1.4\n1 0 obj\n' + '['.repeat(20000) + '\nendobj\ntrailer\n<</Root 1 0 R>>',
    '%PDF-1.4\n1 0 obj\n<</Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ' + bomb.length + '>>\nstream\n' + bomb + '\nendstream\nendobj\ntrailer\n<</Root 2 0 R>>',
    '%PDF-1.4\n' + '1 0 obj '.repeat(50000)
  ];
  files.forEach((text, i) => {
    const started = Date.now();
    try { cleanPdf(Buffer.from(text, 'latin1')); } catch (error) { assert.ok(error instanceof PdfError, i + ': ' + error); }
    assert.ok(Date.now() - started < 3000, 'file ' + i + ' took ' + (Date.now() - started) + ' ms');
  });
});
