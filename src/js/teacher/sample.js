/* The first screen's sample: five sentences from the demo worksheet. Each right answer opens a petal of the flower.
 * test/sample.test.js checks that the sentences and answers are the ones in public/demo.json. */

const SAMPLE = [
  { sentence: 'The storm caused complete ___ in the town.', answer: 'havoc', words: ['lavish', 'havoc', 'assume'] },
  { sentence: 'He was wearing a ___ old jacket.', answer: 'raggedy', words: ['raggedy', 'impact', 'restore'] },
  { sentence: 'You should never ___ that everyone agrees with you.', answer: 'assume', words: ['technique', 'tantrum', 'assume'] },
  { sentence: 'The school aims to create an ___ environment.', answer: 'inclusive', words: ['havoc', 'inclusive', 'assume'] },
  { sentence: 'The children had a ___ when they were told they couldn\'t go outside.', answer: 'tantrum', words: ['tantrum', 'raggedy', 'lavish'] }
];

/** The petals of the logo, in the order they open. */
const PETALS = [[16, 8], [24, 14], [21, 24], [11, 24], [8, 14]];

function sampleHtml() {
  return '<section class="sample" aria-labelledby="sample-title">'
    + '<svg class="flower" viewBox="0 0 32 32" aria-hidden="true">'
    + PETALS.map(([x, y]) => '<circle class="petal" cx="' + x + '" cy="' + y + '" r="6"/>').join('')
    + '<circle class="heart" cx="16" cy="16" r="5.5"/></svg>'
    + '<div class="sample-page"><h3 id="sample-title">Try a question, as a student</h3>'
    + '<p class="sample-sentence" tabindex="-1"></p></div>'
    + '<div class="sample-tools"><div class="sample-words" role="group" aria-label="Choose the missing word"></div>'
    + '<p class="sample-message" role="status"></p></div></section>';
}

/** Makes the sample work. Nothing is sent or kept. */
function startSample(root) {
  const sentence = $('.sample-sentence', root);
  const words = $('.sample-words', root);
  const message = $('.sample-message', root);
  let at = 0;

  function showSentence(word) {
    const [before, after] = SAMPLE[at].sentence.split('___');
    sentence.dataset.number = at + 1;   // drawn in the margin
    sentence.innerHTML = esc(before) + (word ? '<mark>' + esc(word) + '</mark>' : '<span class="gap" role="img" aria-label="missing word"></span>') + esc(after);
  }

  /** One button that moves on. It takes the focus, so the keyboard stays where the person is working. */
  function offer(label, action) {
    words.innerHTML = '<button class="sec">' + label + '</button>';
    const button = $('button', words);
    button.onclick = () => { action(); sentence.focus(); };
    button.focus();
  }

  function choose(button) {
    if (button.textContent !== SAMPLE[at].answer) {
      button.disabled = true;
      message.textContent = 'Not this word. Try another one.';
      const next = $('button:not(:disabled)', words);
      if (next) next.focus();
      return;
    }
    showSentence(SAMPLE[at].answer);
    root.querySelectorAll('.petal')[at].classList.add('open');
    if (at + 1 < SAMPLE.length) {
      message.textContent = 'Correct: ' + (at + 1) + ' of ' + SAMPLE.length + '.';
      offer('Next sentence', () => { at += 1; ask(); });
      return;
    }
    message.textContent = 'All five are correct. Your students get pages like this, made from your own worksheets.';
    offer('Start again', () => {
      at = 0;
      root.querySelectorAll('.petal').forEach(petal => petal.classList.remove('open'));
      ask();
    });
  }

  function ask() {
    showSentence('');
    message.textContent = 'Choose the missing word.';
    words.innerHTML = SAMPLE[at].words.map(word => '<button class="ghost">' + esc(word) + '</button>').join('');
    words.querySelectorAll('button').forEach(button => { button.onclick = () => choose(button); });
  }

  ask();
}
