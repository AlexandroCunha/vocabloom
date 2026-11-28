'use strict';
/**
 * Reads a PDF without dependencies, to do two things before the file is sent anywhere:
 *
 *   - count its pages, because a conversion covers up to two pages;
 *   - write a clean copy that holds only what the pages need. Document properties (author, program, dates),
 *     XMP metadata, attachments, scripts, comment authors, old versions of edited pages and the metadata inside
 *     JPEG photos are left out.
 *
 * Only the clean copy is used afterwards, so the pages counted here are the pages the AI reads. A file that
 * cannot be read is refused: passing it on unchanged would break both promises.
 */
const zlib = require('zlib');

const MAX_DEPTH = 60;
const MAX_OBJECTS = 50000;
const MAX_PAGES = 2000;
const MAX_INFLATED_BYTES = 32 * 1024 * 1024;

class PdfError extends Error {
  /** `reason`: 'protected' (it needs a password) or 'unreadable'. */
  constructor(reason, detail) {
    super(detail || reason);
    this.name = 'PdfError';
    this.reason = reason;
  }
}
const unreadable = detail => new PdfError('unreadable', detail);

/* ---------- values ----------
 * A name is { name, raw }, a reference is { ref }, a dictionary is a Map of name -> { raw, value }, an array is an
 * array, and everything else (numbers, strings, true, null) is kept as { text }, exactly as written. */

const SPACE = new Set(['\0', '\t', '\n', '\f', '\r', ' ']);
const DELIMITER = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%']);
const NULL = Object.freeze({ text: 'null' });

const decodeName = raw => raw.replace(/#([0-9a-fA-F]{2})/g, (match, hex) => String.fromCharCode(parseInt(hex, 16)));
const numberOf = value => (value && value.text !== undefined && /^[+-]?\d+(\.\d*)?$/.test(value.text) ? Number(value.text) : NaN);
const isName = (value, name) => Boolean(value && value.name === name);
const entry = (dict, name) => (dict instanceof Map && dict.has(name) ? dict.get(name).value : undefined);

function skipSpace(source, at) {
  for (;;) {
    while (at < source.length && SPACE.has(source[at])) at += 1;
    if (source[at] !== '%') return at;
    while (at < source.length && source[at] !== '\n' && source[at] !== '\r') at += 1;
  }
}

function endOfWord(source, at) {
  while (at < source.length && !SPACE.has(source[at]) && !DELIMITER.has(source[at])) at += 1;
  return at;
}

function endOfString(source, at) {
  let open = 0;
  for (; at < source.length; at += 1) {
    if (source[at] === '\\') at += 1;
    else if (source[at] === '(') open += 1;
    else if (source[at] === ')' && (open -= 1) === 0) return at + 1;
  }
  throw unreadable('a string never ends');
}

/** Reads the value at a position: { value, end }. */
function readValue(source, start, depth = 0) {
  if (depth > MAX_DEPTH) throw unreadable('the file is nested too deeply');
  let at = skipSpace(source, start);
  const char = source[at];
  if (char === undefined) throw unreadable('the file ends too early');

  if (char === '/') {
    const end = endOfWord(source, at + 1);
    const raw = source.slice(at, end);
    return { value: { name: decodeName(raw.slice(1)), raw }, end };
  }
  if (char === '(') {
    const end = endOfString(source, at);
    return { value: { text: source.slice(at, end) }, end };
  }
  if (char === '[') {
    const list = [];
    at = skipSpace(source, at + 1);
    while (source[at] !== ']') {
      const item = readValue(source, at, depth + 1);
      list.push(item.value);
      at = skipSpace(source, item.end);
    }
    return { value: list, end: at + 1 };
  }
  if (char === '<' && source[at + 1] === '<') {
    const dict = new Map();
    at = skipSpace(source, at + 2);
    while (!(source[at] === '>' && source[at + 1] === '>')) {
      const key = readValue(source, at, depth + 1);
      if (!key.value.name && key.value.raw !== '/') throw unreadable('a dictionary key is not a name');
      const item = readValue(source, key.end, depth + 1);
      dict.set(key.value.name, { raw: key.value.raw, value: item.value });
      at = skipSpace(source, item.end);
    }
    return { value: dict, end: at + 2 };
  }
  if (char === '<') {
    const end = source.indexOf('>', at);
    if (end < 0) throw unreadable('a string never ends');
    return { value: { text: source.slice(at, end + 1) }, end: end + 1 };
  }

  const end = endOfWord(source, at);
  if (end === at) throw unreadable('unexpected character');
  const word = source.slice(at, end);
  if (/^\d+$/.test(word)) {
    // "12 0 R" is a reference.
    const rest = source.slice(end, end + 24).match(/^[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+R(?![^\0\t\n\f\r ()<>[\]{}/%])/);
    if (rest) return { value: { ref: Number(word) }, end: end + rest[0].length };
  }
  return { value: { text: word }, end };
}

function writeValue(value) {
  if (value instanceof Map) {
    return '<<' + [...value.values()].map(item => item.raw + ' ' + writeValue(item.value)).join('\n') + '>>';
  }
  if (Array.isArray(value)) return '[' + value.map(writeValue).join(' ') + ']';
  if (value.ref !== undefined) return value.ref + ' 0 R';
  return value.raw !== undefined ? value.raw : value.text;
}

/* ---------- streams ---------- */

/** Undoes the PNG prediction that cross-reference and object streams often use. */
function undoPrediction(bytes, columns) {
  const rows = Math.floor(bytes.length / (columns + 1));
  const out = Buffer.alloc(rows * columns);
  for (let row = 0; row < rows; row += 1) {
    const type = bytes[row * (columns + 1)];
    if (type > 4) throw unreadable('unknown prediction');
    for (let i = 0; i < columns; i += 1) {
      const at = row * columns + i;
      const left = i ? out[at - 1] : 0;
      const up = row ? out[at - columns] : 0;
      const corner = i && row ? out[at - columns - 1] : 0;
      let guess = 0;
      if (type === 1) guess = left;
      if (type === 2) guess = up;
      if (type === 3) guess = (left + up) >> 1;
      if (type === 4) {
        const p = left + up - corner;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        guess = a <= b && a <= c ? left : (b <= c ? up : corner);
      }
      out[at] = (bytes[row * (columns + 1) + 1 + i] + guess) & 255;
    }
  }
  return out;
}

/** The plain content of a structural stream. Page content is never decoded, only copied. */
function inflateStream({ value: dict, data }) {
  const first = item => (Array.isArray(item) ? item[0] : item);
  const filters = entry(dict, 'Filter');
  if (Array.isArray(filters) && filters.length > 1) throw unreadable('unexpected filters');
  const filter = first(filters);
  if (!filter || filter === NULL) return data;
  if (!isName(filter, 'FlateDecode') && !isName(filter, 'Fl')) throw unreadable('unexpected filter');
  let bytes;
  try {
    bytes = zlib.inflateSync(data, { maxOutputLength: MAX_INFLATED_BYTES, finishFlush: zlib.constants.Z_SYNC_FLUSH });
  } catch (error) {
    throw unreadable('a stream could not be unpacked');
  }
  const options = first(entry(dict, 'DecodeParms') || entry(dict, 'DP'));
  const predictor = numberOf(entry(options, 'Predictor')) || 1;
  if (predictor === 1) return bytes;
  if (predictor < 10 || (numberOf(entry(options, 'Colors')) || 1) !== 1 || (numberOf(entry(options, 'BitsPerComponent')) || 8) !== 8) {
    throw unreadable('unexpected prediction');
  }
  return undoPrediction(bytes, numberOf(entry(options, 'Columns')) || 1);
}

/** Drops the parts of a JPEG that describe it (camera, place, author, comments) and keeps what is needed to draw it. */
function cleanJpeg(bytes) {
  if (bytes[0] !== 0xFF || bytes[1] !== 0xD8) return bytes;
  const kept = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xFF) {
    const marker = bytes[at + 1];
    if (marker === 0xFF) { at += 1; continue; }
    if (marker === 0xDA) break;   // the picture itself starts here
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    if (end > bytes.length) return bytes;
    const describes = marker === 0xFE || (marker >= 0xE1 && marker <= 0xEF && marker !== 0xE2 && marker !== 0xEE);
    if (!describes) kept.push(bytes.subarray(at, end));
    at = end;
  }
  kept.push(bytes.subarray(at));
  return Buffer.concat(kept);
}

/* ---------- finding the objects ---------- */

class PdfFile {
  constructor(bytes) {
    this.bytes = bytes;
    this.source = bytes.toString('latin1');
    this.places = new Map();     // object number -> { at } or { inside, index }, or null when it was deleted
    this.trailer = new Map();
    this.objects = new Map();
    this.packs = new Map();      // object streams that were already unpacked
  }

  /** Reads "12 0 obj ..." at a position. */
  readObjectAt(at, expected) {
    const head = this.source.slice(at, at + 40).match(/^[\0\t\n\f\r ]*(\d+)[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+obj/);
    if (!head || (expected !== undefined && Number(head[1]) !== expected)) throw unreadable('an object is not where it should be');
    const { value, end } = readValue(this.source, at + head[0].length);
    const next = skipSpace(this.source, end);
    if (!(value instanceof Map) || !this.source.startsWith('stream', next)) return { value, end: next };

    let start = next + 6;
    if (this.source[start] === '\r') start += 1;
    if (this.source[start] === '\n') start += 1;
    let length = numberOf(this.resolve(entry(value, 'Length')));
    if (!(length >= 0) || !/^[\0\t\n\f\r ]*endstream/.test(this.source.slice(start + length, start + length + 24))) {
      // The stated length is wrong: the content ends at the next "endstream".
      let stop = this.source.indexOf('endstream', start);
      if (stop < 0) throw unreadable('a stream never ends');
      if (this.source[stop - 1] === '\n') stop -= 1;
      if (this.source[stop - 1] === '\r') stop -= 1;
      length = Math.max(0, stop - start);
    }
    return { value, data: this.bytes.subarray(start, start + length), end: start + length };
  }

  /** The objects packed inside an object stream, by number. */
  unpack(number) {
    if (this.packs.has(number)) return this.packs.get(number);
    this.packs.set(number, new Map());   // also stops a stream that claims to be inside itself
    const pack = this.get(number);
    if (!pack.data) throw unreadable('an object stream is missing');
    const text = inflateStream(pack).toString('latin1');
    const first = numberOf(this.resolve(entry(pack.value, 'First')));
    const count = numberOf(this.resolve(entry(pack.value, 'N')));
    if (!(first >= 0) || !(count >= 0) || count > MAX_OBJECTS) throw unreadable('a broken object stream');
    const numbers = (text.slice(0, first).match(/\d+/g) || []).map(Number);
    const found = new Map();
    for (let i = 0; i < count && i * 2 + 1 < numbers.length; i += 1) {
      found.set(numbers[i * 2], readValue(text, first + numbers[i * 2 + 1]).value);
    }
    this.packs.set(number, found);
    return found;
  }

  /** { value, data? } for an object number. An object that does not exist is null, as the standard says. */
  get(number) {
    if (this.objects.has(number)) return this.objects.get(number);
    const place = this.places.get(number);
    this.objects.set(number, { value: NULL });   // stops an object that refers to itself while it is being read
    let object = { value: NULL };
    if (place && place.at !== undefined) object = this.readObjectAt(place.at, number);
    else if (place) object = { value: this.unpack(place.inside).get(number) || NULL };
    this.objects.set(number, object);
    return object;
  }

  resolve(value) {
    for (let i = 0; i < 20 && value && value.ref !== undefined; i += 1) value = this.get(value.ref).value;
    return value;
  }

  place(number, place) {
    if (this.places.size >= MAX_OBJECTS) throw unreadable('too many objects');
    if (!this.places.has(number)) this.places.set(number, place);   // the newest table is read first
  }

  useTrailer(dict) {
    dict.forEach((item, name) => { if (!this.trailer.has(name)) this.trailer.set(name, item); });
  }

  /** The normal way: follow the cross-reference tables, from the newest to the oldest. */
  readTables() {
    const starts = [...this.source.slice(-2048).matchAll(/startxref[\0\t\n\f\r ]+(\d+)/g)];
    if (!starts.length) throw unreadable('no startxref');
    const waiting = [Number(starts[starts.length - 1][1])];
    const seen = new Set();
    while (waiting.length) {
      const start = waiting.shift();
      if (seen.has(start)) continue;
      seen.add(start);
      const at = skipSpace(this.source, start);
      const dict = this.source.startsWith('xref', at) ? this.readTable(at + 4) : this.readStreamTable(at);
      this.useTrailer(dict);
      ['XRefStm', 'Prev'].forEach(name => {
        const next = numberOf(entry(dict, name));
        if (next >= 0) waiting.push(next);
      });
    }
  }

  readTable(start) {
    let at = start;
    for (;;) {
      at = skipSpace(this.source, at);
      if (this.source.startsWith('trailer', at)) break;
      const head = this.source.slice(at, at + 40).match(/^(\d+)[\0\t\n\f\r ]+(\d+)/);
      if (!head || Number(head[2]) > MAX_OBJECTS) throw unreadable('a broken cross-reference table');
      at += head[0].length;
      for (let i = 0; i < Number(head[2]); i += 1) {
        at = skipSpace(this.source, at);
        const row = this.source.slice(at, at + 40).match(/^(\d+)[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+([nf])/);
        if (!row) throw unreadable('a broken cross-reference table');
        this.place(Number(head[1]) + i, row[2] === 'n' && Number(row[1]) > 0 ? { at: Number(row[1]) } : null);
        at += row[0].length;
      }
    }
    const { value } = readValue(this.source, at + 7);
    if (!(value instanceof Map)) throw unreadable('no trailer');
    return value;
  }

  readStreamTable(at) {
    const table = this.readObjectAt(at);
    if (!table.data || !isName(entry(table.value, 'Type'), 'XRef')) throw unreadable('no cross-reference table');
    const widths = (entry(table.value, 'W') || []).map(numberOf);
    if (widths.length !== 3 || widths.some(width => !(width >= 0 && width <= 6))) throw unreadable('a broken cross-reference stream');
    const bytes = inflateStream(table);
    const index = entry(table.value, 'Index');
    const ranges = Array.isArray(index) ? index.map(numberOf) : [0, numberOf(entry(table.value, 'Size'))];
    let pos = 0;
    const field = (width, fallback) => {
      if (!width) return fallback;
      pos += width;
      return bytes.readUIntBE(pos - width, width);
    };
    const rowLength = widths[0] + widths[1] + widths[2];
    for (let r = 0; r + 1 < ranges.length; r += 2) {
      for (let i = 0; i < ranges[r + 1] && pos + rowLength <= bytes.length; i += 1) {
        const type = field(widths[0], 1);
        const second = field(widths[1], 0);
        const third = field(widths[2], 0);
        if (type === 1) this.place(ranges[r] + i, { at: second });
        else if (type === 2) this.place(ranges[r] + i, { inside: second, index: third });
        else this.place(ranges[r] + i, null);
      }
    }
    return table.value;
  }

  /** For a damaged file: look at every object in order. A later copy replaces an earlier one. */
  rebuild() {
    this.places.clear();
    this.objects.clear();
    this.packs.clear();
    this.trailer = new Map();
    const pattern = /(?:^|[\0\t\n\f\r ])(\d{1,10})[\0\t\n\f\r ]+\d{1,5}[\0\t\n\f\r ]+obj(?![A-Za-z])|trailer/g;
    const packs = [];
    let catalog = null;
    let match;
    while ((match = pattern.exec(this.source))) {
      try {
        if (match[1] === undefined) {
          const { value, end } = readValue(this.source, match.index + 7);
          if (value instanceof Map) value.forEach((item, name) => this.trailer.set(name, item));
          pattern.lastIndex = end;
          continue;
        }
        const number = Number(match[1]);
        const at = this.source.indexOf(match[1], match.index);
        const object = this.readObjectAt(at, number);
        if (this.places.size >= MAX_OBJECTS) throw unreadable('too many objects');
        this.places.set(number, { at });
        this.objects.delete(number);
        const type = entry(object.value, 'Type');
        if (isName(type, 'ObjStm')) packs.push(number);
        if (isName(type, 'Catalog')) catalog = number;
        if (isName(type, 'XRef')) object.value.forEach((item, name) => this.trailer.set(name, item));
        pattern.lastIndex = object.end;
      } catch (error) {
        pattern.lastIndex = match.index + match[0].length;
      }
    }
    this.objects.clear();
    packs.forEach(number => {
      try {
        this.unpack(number).forEach((value, inner) => {
          this.place(inner, { inside: number });
          if (isName(entry(value, 'Type'), 'Catalog')) catalog = catalog === null ? inner : catalog;
        });
      } catch (error) { /* this stream is damaged: the pages that need it will be reported as unreadable */ }
    });
    if (!this.trailer.has('Root') && catalog !== null) this.trailer.set('Root', { raw: '/Root', value: { ref: catalog } });
  }

  /** The pages in order, as their dictionaries. Also corrects the page counts written in the file. */
  pages() {
    const root = this.resolve(entry(this.trailer, 'Root'));
    const pages = [];
    const visit = (value, path) => {
      const node = this.resolve(value);
      if (!(node instanceof Map) || path.includes(node) || path.length > MAX_DEPTH) throw unreadable('a broken page list');
      const kids = this.resolve(entry(node, 'Kids'));
      if (!Array.isArray(kids)) {
        if (isName(this.resolve(entry(node, 'Type')), 'Pages')) return;   // an empty branch
        pages.push(node);
        if (pages.length > MAX_PAGES) throw unreadable('too many pages');
        return;
      }
      const before = pages.length;
      kids.forEach(kid => visit(kid, [...path, node]));
      node.set('Count', { raw: '/Count', value: { text: String(pages.length - before) } });
    };
    if (!(root instanceof Map) || !root.has('Pages')) throw unreadable('no page list');
    visit(entry(root, 'Pages'), []);
    if (!pages.length) throw unreadable('no pages');
    return pages;
  }
}

/* ---------- the clean copy ---------- */

// Never needed to draw a page: descriptions, editing data, attachments and actions that run by themselves.
const LEFT_OUT = new Set(['Metadata', 'PieceInfo', 'LastModified', 'EmbeddedFiles', 'JavaScript', 'OpenAction', 'Perms', 'Collection']);
// Short names that a program may also give to a font or a picture. A list of fonts or pictures has only references
// and groups in it, while the objects that use these names for attachments and actions also have plain values.
const LEFT_OUT_OF_OBJECTS = new Set(['AF', 'EF', 'JS', 'AA']);
// The author and the dates of a comment. A form field (Widget) uses T for its name, so it is kept there.
const COMMENT_DETAILS = new Set(['T', 'M', 'CreationDate', 'Subj']);

function cleanValue(value, depth = 0) {
  if (depth > MAX_DEPTH) throw unreadable('the file is nested too deeply');
  if (Array.isArray(value)) return value.map(item => cleanValue(item, depth + 1));
  if (!(value instanceof Map)) return value;
  const isObject = [...value.values()].some(item => item.value.text !== undefined || item.value.name !== undefined);
  const comment = value.has('Rect') && value.has('Subtype') && !isName(entry(value, 'Subtype'), 'Widget');
  const out = new Map();
  value.forEach((item, name) => {
    if (LEFT_OUT.has(name) || (isObject && LEFT_OUT_OF_OBJECTS.has(name)) || (comment && COMMENT_DETAILS.has(name))) return;
    out.set(name, { raw: item.raw, value: cleanValue(item.value, depth + 1) });
  });
  return out;
}

/** Copies only what can be reached from the pages, with new numbers. */
function writeCleanCopy(file) {
  const numbers = new Map();
  const queue = [];
  const renumber = value => {
    if (Array.isArray(value)) return value.map(renumber);
    if (value instanceof Map) return new Map([...value].map(([name, item]) => [name, { raw: item.raw, value: renumber(item.value) }]));
    if (value.ref === undefined) return value;
    if (!numbers.has(value.ref)) {
      if (numbers.size >= MAX_OBJECTS) throw unreadable('too many objects');
      numbers.set(value.ref, numbers.size + 1);
      queue.push(value.ref);
    }
    return { ref: numbers.get(value.ref) };
  };

  const version = /^%PDF-\d\.\d/.exec(file.source);
  const parts = [Buffer.from((version ? version[0] : '%PDF-1.7') + '\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let size = parts[0].length;
  const offsets = [];
  const add = part => { parts.push(part); size += part.length; };

  const rootValue = entry(file.trailer, 'Root');
  if (!rootValue || rootValue.ref === undefined) throw unreadable('no document root');
  const root = renumber(rootValue);
  while (queue.length) {
    const { value, data } = file.get(queue.shift());
    const clean = cleanValue(value);
    offsets.push(size);
    let content = data;
    if (data) {
      const filter = entry(clean, 'Filter');
      const only = Array.isArray(filter) && filter.length === 1 ? filter[0] : filter;
      if (isName(only, 'DCTDecode') || isName(only, 'DCT')) content = cleanJpeg(data);
      clean.set('Length', { raw: '/Length', value: { text: String(content.length) } });
    }
    add(Buffer.from(offsets.length + ' 0 obj\n' + writeValue(renumber(clean)) + (data ? '\nstream\n' : '\nendobj\n'), 'latin1'));
    if (data) {
      add(content);
      add(Buffer.from('\nendstream\nendobj\n', 'latin1'));
    }
  }

  const start = size;
  const count = offsets.length + 1;
  add(Buffer.from('xref\n0 ' + count + '\n0000000000 65535 f \n'
    + offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
    + 'trailer\n<</Size ' + count + ' /Root ' + writeValue(root) + '>>\nstartxref\n' + start + '\n%%EOF\n', 'latin1'));
  return Buffer.concat(parts);
}

function readAndClean(bytes, prepare) {
  const file = new PdfFile(bytes);
  prepare(file);
  const encryption = entry(file.trailer, 'Encrypt');
  if (encryption && encryption.text !== 'null') throw new PdfError('protected');
  const pages = file.pages().length;
  return { pages, bytes: writeCleanCopy(file) };
}

/** { pages, bytes }: how many pages the PDF has, and the clean copy. Throws PdfError. */
function cleanPdf(bytes) {
  try {
    return readAndClean(bytes, file => file.readTables());
  } catch (error) {
    if (error instanceof PdfError && error.reason === 'protected') throw error;
    // Any other problem, including one this reader did not expect, gets one more try without the tables.
    try {
      return readAndClean(bytes, file => file.rebuild());
    } catch (second) {
      throw second instanceof PdfError ? second : unreadable('unexpected structure');
    }
  }
}

module.exports = { cleanPdf, cleanJpeg, PdfError };
