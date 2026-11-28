/* The worksheet data model: shapes, defaults and the question "does this item count for the score?". */

const TYPE_NAMES = {
  fill: 'Fill in the blanks',
  short: 'Short answer',
  choice: 'Multiple choice',
  truefalse: 'True / False',
  match: 'Matching',
  open: 'Open writing'
};

/** Fills in every missing field, so the rest of the app never has to check for undefined. */
function normaliseItem(type, raw) {
  const item = {
    prompt: raw.prompt || '',
    answers: raw.answers || [],
    options: raw.options || [],
    left: raw.left || '',
    right: raw.right || '',
    hint: raw.hint || '',
    explanation: raw.explanation || ''
  };
  // The server does this too; doing it here keeps hand-made worksheets (and the demo) working.
  if (type === 'truefalse' && !item.options.length) item.options = ['True', 'False'];
  if (type === 'match') {
    item.prompt = item.prompt || item.left;
    if (!item.answers.length && item.right) item.answers = [item.right];
  }
  return item;
}

/* A school's own name and colour. Links can be edited by anyone, so the rules of lib/branding.js are checked here too. */
const BRAND_NAME = /^[\p{L}\p{M}\p{N} .,'’()&+-]{1,60}$/u;

/** The colour when it is written as #123456 and white text can be read on it, otherwise ''. */
function safeColour(value) {
  const colour = String(value || '').trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(colour)) return '';
  const [r, g, b] = [1, 3, 5].map(at => {
    const part = parseInt(colour.slice(at, at + 2), 16) / 255;
    return part <= 0.03928 ? part / 12.92 : Math.pow((part + 0.055) / 1.055, 2.4);
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5 ? colour : '';
}

function readBrand(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' && BRAND_NAME.test(raw.name.trim()) ? raw.name.trim() : '';
  const brand = { plain: raw.plain === true, name, colour: safeColour(raw.colour) };
  return brand.plain || brand.name || brand.colour ? brand : null;
}

function normaliseWorksheet(raw) {
  raw = raw || {};
  const brand = readBrand(raw.brand);
  return {
    // A machine-readable note that AI helped to write this. It stays with every link, download and printed page.
    ...(raw.aiAssisted === true ? { aiAssisted: true } : {}),
    ...(brand ? { brand } : {}),
    title: String(raw.title || 'Worksheet'),
    answerKeyFound: !!raw.answerKeyFound,
    sections: (raw.sections || []).map(section => {
      const type = section.type || 'open';
      return {
        type,
        title: section.title || '',
        instructions: section.instructions || '',
        passage: section.passage || '',
        wordBank: section.wordBank || [],
        items: (section.items || []).map(item => normaliseItem(type, item))
      };
    })
  };
}

/** JSON without empty strings and empty lists: keeps share links short. */
const slimJSON = worksheet => JSON.stringify(worksheet, (key, value) =>
  (value === '' || (Array.isArray(value) && !value.length)) ? undefined : value);

const blankCount = item => (item.prompt.match(/___/g) || []).length;

/** Open writing is never scored, and neither is an item that has no known answer. */
function isScored(section, item) {
  if (section.type === 'open') return false;
  if (section.type === 'match') return !!item.answers[0];
  return item.answers.length > 0;
}
