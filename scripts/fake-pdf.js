'use strict';
/**
 * Writes small, valid PDFs for the tests.
 *
 *   makePdf({ pages: 3, text: 'A', info: 'Anna Teacher' })   a classic PDF, with document properties
 *   makePackedPdf({ pages: 2, info: 'Anna Teacher' })        a modern one: packed objects and a packed, predicted table
 */
const zlib = require('zlib');

function pageObjects(pages, text) {
  const kids = Array.from({ length: pages }, (item, i) => (4 + i) + ' 0 R').join(' ');
  return [
    [1, '<</Type /Catalog /Pages 2 0 R /Metadata 90 0 R /OpenAction 91 0 R>>'],
    [2, '<</Type /Pages /Kids [' + kids + '] /Count ' + pages + '>>'],
    ...Array.from({ length: pages }, (item, i) => [4 + i, '<</Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 3 0 R>>'])
  ].map(([number, body]) => ({ number, body, text }));
}

const streamObject = (number, dict, data) => Buffer.concat([
  Buffer.from(number + ' 0 obj\n<<' + dict + ' /Length ' + data.length + '>>\nstream\n', 'latin1'), data, Buffer.from('\nendstream\nendobj\n', 'latin1')
]);

const content = text => Buffer.from('BT (' + text + ') Tj ET');
const extras = info => [
  { number: 3, make: text => streamObject(3, '', content(text)) },
  { number: 90, make: () => streamObject(90, '/Type /Metadata /Subtype /XML', Buffer.from('<x:xmpmeta>' + info + '</x:xmpmeta>')) }
];

function makePdf({ pages = 1, text = 'Q1', info = 'Anna Teacher', trailer = '' } = {}) {
  const parts = [Buffer.from('%PDF-1.4\n')];
  const places = new Map();
  let size = parts[0].length;
  const add = (number, part) => { places.set(number, size); parts.push(part); size += part.length; };
  pageObjects(pages, text).forEach(({ number, body }) => add(number, Buffer.from(number + ' 0 obj\n' + body + '\nendobj\n')));
  extras(info).forEach(({ number, make }) => add(number, make(text)));
  add(91, Buffer.from('91 0 obj\n<</S /JavaScript /JS (app.alert\\(1\\))>>\nendobj\n'));
  add(92, Buffer.from('92 0 obj\n<</Author (' + info + ') /Producer (Word) /CreationDate (D:20260101)>>\nendobj\n'));
  const rows = [...places].map(([number, at]) => number + ' 1\n' + String(at).padStart(10, '0') + ' 00000 n \n').join('');
  parts.push(Buffer.from('xref\n0 1\n0000000000 65535 f \n' + rows
    + 'trailer\n<</Size 100 /Root 1 0 R /Info 92 0 R' + trailer + '>>\nstartxref\n' + size + '\n%%EOF\n'));
  return Buffer.concat(parts);
}

function makePackedPdf({ pages = 1, text = 'Q1', info = 'Anna Teacher' } = {}) {
  const parts = [Buffer.from('%PDF-1.7\n')];
  const rows = new Map();   // number -> [type, second, third]
  let size = parts[0].length;
  const add = (number, part) => { rows.set(number, [1, size, 0]); parts.push(part); size += part.length; };
  extras(info).forEach(({ number, make }) => add(number, make(text)));

  const packed = [...pageObjects(pages, text), { number: 92, body: '<</Author (' + info + ')>>' }];
  let head = '';
  let body = '';
  packed.forEach(({ number, body: one }, index) => {
    head += number + ' ' + body.length + ' ';
    body += one + '\n';
    rows.set(number, [2, 95, index]);
  });
  add(95, streamObject(95, '/Type /ObjStm /N ' + packed.length + ' /First ' + head.length + ' /Filter /FlateDecode', zlib.deflateSync(Buffer.from(head + body))));

  // The table itself, with PNG "up" prediction, as most programs write it.
  rows.set(96, [1, size, 0]);
  const columns = 7;
  let previous = Buffer.alloc(columns);
  const table = Buffer.concat(Array.from({ length: 97 }, (item, number) => {
    const [type, second, third] = rows.get(number) || [0, 0, 0];
    const row = Buffer.alloc(columns);
    row[0] = type;
    row.writeUInt32BE(second, 1);
    row.writeUInt16BE(third, 5);
    const coded = Buffer.from([2, ...row.map((value, i) => (value - previous[i]) & 255)]);
    previous = row;
    return coded;
  }));
  parts.push(streamObject(96, '/Type /XRef /Size 97 /W [1 4 2] /Root 1 0 R /Info 92 0 R /Filter /FlateDecode /DecodeParms <</Predictor 12 /Columns 7>>', zlib.deflateSync(table)));
  parts.push(Buffer.from('startxref\n' + size + '\n%%EOF\n'));
  return Buffer.concat(parts);
}

module.exports = { makePdf, makePackedPdf };
