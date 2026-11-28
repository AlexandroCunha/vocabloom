/* The worksheet on paper: a clean copy for students, and an answer key for the teacher. */

const PRINT_STYLE = 'body{font:12pt/1.5 Georgia,serif;color:#000;margin:2cm}h1{font-size:20pt}h2{font-size:14pt;margin:18pt 0 4pt}'
  + 'li{margin:0 0 10pt;break-inside:avoid}.line{border-bottom:1px solid #000;height:20pt}.passage,.bank{border:1px solid #999;padding:8pt;white-space:pre-line}'
  + '.who{display:flex;justify-content:space-between}.small{font-size:9pt}';

const AI_NOTE = 'This worksheet was made with the help of AI and checked by a teacher.';

function printableItemHtml(section, item, choices, withAnswers) {
  const lines = count => new Array(count).fill('<div class="line"></div>').join('');
  const prompt = esc(item.prompt).replace(/___/g, '______________');
  if (withAnswers) return '<li>' + prompt + '<br><b>' + (esc(answerText(section.type, item)) || 'Open answer') + '</b>' + (item.explanation ? '<br><i>' + esc(item.explanation) + '</i>' : '') + '</li>';
  if (section.type === 'fill') return '<li>' + prompt + '</li>';
  if (section.type === 'choice' || section.type === 'truefalse') return '<li>' + prompt + '<br>' + item.options.map(option => '&#9744; ' + esc(option)).join(' &nbsp; ') + '</li>';
  if (section.type === 'match') return '<li>' + prompt + ' &rarr; ______________</li>';
  return '<li>' + prompt + lines(section.type === 'open' ? 5 : 1) + '</li>';
}

/** The content of the page. Matching exercises list their choices in a mixed order. */
function printableHtml(worksheet, withAnswers) {
  const index = buildItemIndex(worksheet);
  const brand = worksheet.brand || {};
  const maker = brand.name || (brand.plain ? '' : 'Vocabloom');
  return '<h1>' + esc(worksheet.title) + (withAnswers ? ' (answer key)' : '') + '</h1>'
    + (withAnswers ? '' : '<p class="who"><span>Name: ____________________</span><span>Date: ____________</span></p>')
    + worksheet.sections.map((section, sectionIndex) => '<h2>' + esc(section.title || 'Exercise ' + (sectionIndex + 1)) + '</h2>'
      + (section.instructions ? '<p>' + esc(section.instructions) + '</p>' : '')
      + (section.passage && !withAnswers ? '<p class="passage">' + esc(section.passage) + '</p>' : '')
      + (section.wordBank.length && !withAnswers ? '<p class="bank">' + section.wordBank.map(esc).join(' &middot; ') + '</p>' : '')
      + (section.type === 'match' && !withAnswers ? '<p class="bank">' + (index.matchOptions[sectionIndex] || []).map(esc).join(' &middot; ') + '</p>' : '')
      + '<ol>' + section.items.map(item => printableItemHtml(section, item, null, withAnswers)).join('') + '</ol>').join('')
    + '<p class="small">' + (maker ? esc(maker) + '. ' : '') + (worksheet.aiAssisted ? AI_NOTE : '') + '</p>';
}

function printablePage(worksheet, withAnswers) {
  return '<!DOCTYPE html>\n<html lang="en-GB">\n<head>\n<meta charset="utf-8">\n' + (worksheet.aiAssisted ? '<meta name="ai-assisted" content="true">\n' : '')
    + '<title>' + esc(worksheet.title) + '</title>\n<style>' + PRINT_STYLE + '</style>\n</head>\n<body>\n' + printableHtml(worksheet, withAnswers) + '\n</body>\n</html>\n';
}

/** Opens the print window with only the worksheet, or only the answer key. */
function printWorksheet(worksheet, withAnswers) {
  const sheet = document.createElement('div');
  sheet.id = 'print-sheet';
  sheet.innerHTML = '<style>@media print{body>*:not(#print-sheet){display:none!important}#print-sheet{display:block!important}' + PRINT_STYLE.replace('margin:2cm', 'margin:0;background:#fff') + '}</style>' + printableHtml(worksheet, withAnswers);
  document.body.appendChild(sheet);
  window.addEventListener('afterprint', () => sheet.remove(), { once: true });
  window.print();
}

/** Everything for a class without internet: the interactive page, the paper copy and the answer key. */
function offlinePackFiles(worksheet) {
  return [
    { name: 'student-page.html', text: buildStandalonePage(worksheet) },
    { name: 'worksheet-to-print.html', text: printablePage(worksheet, false) },
    { name: 'teacher-answer-key.html', text: printablePage(worksheet, true) },
    { name: 'READ ME.txt', text: 'student-page.html: give this file to students. It opens in a browser without internet, and their answers stay on their device.\n'
      + 'worksheet-to-print.html: open it and print it.\nteacher-answer-key.html: for the teacher only. Do not give it to students.\n' }
  ];
}
