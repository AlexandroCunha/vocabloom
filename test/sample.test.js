'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { SRC, SCRIPTS } = require('../scripts/build');
const demo = require('../public/demo.json');

const source = fs.readFileSync(path.join(SRC, 'js/teacher/sample.js'), 'utf8');
const { SAMPLE, PETALS } = vm.runInNewContext(source + '\n({ SAMPLE, PETALS })', {});

test('the sample on the first screen uses real sentences and answers from the demo worksheet', () => {
  const items = demo.sections.flatMap(section => section.items);
  const known = demo.sections[0].wordBank.map(word => word.toLowerCase());
  for (const { sentence, answer, words } of SAMPLE) {
    const item = items.find(entry => entry.prompt === sentence);
    assert.ok(item, sentence);
    assert.equal(item.answers[0].toLowerCase(), answer);
    assert.equal(new Set(words).size, 3, 'three different words');
    assert.ok(words.includes(answer));
    words.forEach(word => assert.ok(known.includes(word), word + ' is in the word bank'));
  }
});

test('each sentence of the sample opens one petal, and the sample is part of the page', () => {
  assert.equal(SAMPLE.length, PETALS.length);
  assert.ok(SCRIPTS.indexOf('js/teacher/sample.js') >= 0);
  assert.ok(SCRIPTS.indexOf('js/teacher/sample.js') < SCRIPTS.indexOf('js/teacher/offers.js'), 'before the screen that uses it');
  assert.doesNotMatch(source, /fetch\(|localStorage|sessionStorage/, 'it sends and keeps nothing');
});
