/* The start screen (who is using Vocabloom), the plans, and the order page. The numbers must match lib/plans.js:
 * test/offers.test.js checks it. A plan gets a button only when the server says it can be bought. */

const OFFERS = {
  teacher: {
    title: 'Teacher', price: 11.5, conversions: 30, per: 'month', trialDays: 7, trialPages: 10, action: 'Subscribe',
    lines: ['30 conversions a month', 'Renews every month until you stop it', 'Short links and QR codes for your students']
  },
  credits: {
    title: 'Credit pack', price: 16.5, conversions: 50, action: 'Buy',
    lines: ['50 conversions', 'One payment, no renewal', 'Valid for 12 months', 'Short links and QR codes for your students']
  },
  'credits-200': {
    title: 'Credit pack, large', price: 56, conversions: 200, action: 'Buy',
    lines: ['200 conversions', 'One payment, no renewal', 'Valid for 12 months', 'Short links and QR codes for your students']
  },
  student: {
    title: 'Student', price: 8.9, conversions: 20, per: 'month', action: 'Subscribe',
    lines: ['20 sheets a month: one each school day, with up to 2 pages', 'Renews every month until you stop it', 'A code for one student, who cannot share the page',
      'Bought by a parent, guardian or school, never by the student alone']
  },
  school: {
    title: 'School, basic', price: 160, conversions: 1000, teachers: 15, per: '12 months', action: 'Buy',
    lines: ['1,000 conversions for the school', 'Up to 15 teachers, each with their own code', 'One payment for 12 months, no renewal', 'Short links and QR codes']
  },
  'school-plus': {
    title: 'School, plus', price: 315, conversions: 2000, teachers: 40, per: '12 months', action: 'Buy',
    lines: ['2,000 conversions for the school', 'Up to 40 teachers, each with their own code', 'QR codes in your school colour', 'One payment for 12 months, no renewal', 'Short links and QR codes']
  },
  academy: {
    title: 'Academy or publisher', price: 775, conversions: 5000, teachers: 40, per: '12 months', action: 'Buy',
    lines: ['5,000 conversions', 'Up to 40 teachers, each with their own code', 'Worksheets without the Vocabloom name', 'Printable worksheets and answer keys, and offline packs',
      'QR codes in your colour', 'One payment for 12 months, no renewal', 'Short links and QR codes']
  }
};
const OFFER_GROUPS = { teacher: ['teacher', 'credits', 'credits-200'], school: ['school', 'school-plus', 'academy'], student: ['student'] };
const PAGES_NOTE = 'One conversion covers up to 2 pages. A longer PDF uses more, and we always ask you first.';

/** A price as the customer reads it, including VAT: "€160", "€11.50". */
function priceText(amount) {
  return '€' + (Number.isInteger(amount) ? String(amount) : amount.toFixed(2));
}

const fullPrice = offer => priceText(offer.price) + (offer.per ? (offer.per === 'month' ? ' per month' : ' for ' + offer.per) : ' in total');

/** What can be bought right now. Without an answer from the server, nothing can. */
async function loadShop() {
  try {
    return await readReply(await fetch('/api/checkout'));
  } catch (error) {
    return { plans: [], trials: [], countries: {}, consents: {}, studentMode: false };
  }
}

function planCardHtml(plan) {
  const offer = OFFERS[plan];
  return '<article class="offer"><div><h4>' + esc(offer.title) + '</h4>'
    + '<ul>' + offer.lines.map(line => '<li>' + esc(line) + '</li>').join('') + '</ul></div>'
    + '<div><p class="price">' + esc(priceText(offer.price)) + '<span>' + esc(fullPrice(offer).slice(priceText(offer.price).length)) + '</span></p>'
    + '<div class="btns" data-buy="' + esc(plan) + '"><p class="sub">Checking&hellip;</p></div></div></article>';
}

const planGroupHtml = (title, plans) => '<h3>' + esc(title) + '</h3><div class="offers">' + plans.map(planCardHtml).join('') + '</div>';

function addBuyButtons(stage, shop, onBack) {
  stage.querySelectorAll('[data-buy]').forEach(slot => {
    const plan = slot.dataset.buy;
    slot.textContent = '';
    const add = (label, className, trial) => {
      const button = document.createElement('button');
      button.textContent = label;
      button.className = className;
      button.onclick = () => renderOrder(stage, shop, { plan, trial }, onBack);
      slot.append(button);
    };
    if (shop.plans.indexOf(plan) === -1) { slot.innerHTML = '<p class="sub">Not on sale yet</p>'; return; }
    if (shop.trials.indexOf(plan) !== -1 && !rememberedSession()) {
      add('Try it free for ' + OFFERS[plan].trialDays + ' days (' + OFFERS[plan].trialPages + ' pages)', '', true);
      add(OFFERS[plan].action + ' without the trial', 'ghost', false);
    } else add(OFFERS[plan].action, '', false);
  });
}

/** Shows the plans, the teacher's or the school's first. `onCode` opens the upload step with an access code. */
async function showPlans(stage, focus, onCode, onBack) {
  const groups = { teacher: planGroupHtml('For teachers', OFFER_GROUPS.teacher), school: planGroupHtml('For schools', OFFER_GROUPS.school) };
  stage.innerHTML = '<section class="panel plans"><h2>Plans</h2>'
    + '<p class="sub">The price shown is the total you pay, including any VAT. Vocabloom is sold in the European Union only. '
    + 'You can pay by card and with the other methods shown on the payment page. ' + esc(PAGES_NOTE) + '</p>'
    + (focus === 'school' ? groups.school + groups.teacher : groups.teacher + groups.school)
    + planGroupHtml('For students', OFFER_GROUPS.student)
    + '<div class="btns"><button id="have-code">' + (rememberedSession() ? 'Convert a worksheet' : 'I have an access code') + '</button></div>'
    + '<div class="btns"><button class="ghost" id="plans-back">Back</button></div>' + helpLinksHtml() + '</section>';
  $('#have-code').onclick = onCode;
  $('#plans-back').onclick = onBack;
  const panel = $('.plans', stage);
  const shop = await loadShop();
  if (panel.isConnected) addBuyButtons(stage, shop, () => showPlans(stage, focus, onCode, onBack));
}

/* ---------- the order page ---------- */

/** How long the contract lasts and what it costs, in full, as the law asks for right before the button. */
function orderTermsHtml(offer, trial) {
  const lines = [];
  if (trial) {
    lines.push('Today you pay nothing. Your trial lasts ' + offer.trialDays + ' days and covers ' + offer.trialPages + ' pages in total.',
      'After that, the plan starts by itself and costs ' + priceText(offer.price) + ' each month. We remind you before the trial ends.');
  } else if (offer.per === 'month') lines.push('You pay ' + priceText(offer.price) + ' now, and then ' + priceText(offer.price) + ' each month.');
  else lines.push('You pay ' + priceText(offer.price) + ' once. It lasts 12 months and does not renew.');
  if (offer.per === 'month') {
    lines.push('The contract has no end date and no minimum period. You can stop it at any time in "My plan", and it then ends with the period you have paid for.', 'We remind you by e-mail before each renewal.');
  }
  return '<ul>' + lines.map(line => '<li>' + esc(line) + '</li>').join('') + '</ul>';
}

function withdrawalInfoHtml(consumer) {
  if (!consumer) return '<p class="sub">This plan is for schools and other organisations. The consumer right to withdraw does not apply to it.</p>';
  return '<h3>Your right to withdraw</h3><p class="sub">You can withdraw from this contract within 14 days of your order, without giving a reason. '
    + 'Choose &ldquo;Withdraw from contract here&rdquo;, which is on the first page, on the plans page and in &ldquo;My plan&rdquo;. You do not need to log in. '
    + 'We will confirm it by e-mail with the date and the time. You can also use the <a href="terms.html#withdrawal-form" target="_blank" rel="noopener">model withdrawal form</a>. '
    + 'We refund you within 14 days. If you ask us to start now, you pay a share of the price for what you have used until you withdraw. '
    + 'If nothing is used, you get everything back.</p>';
}

/** Each confirmation has its own box, and every box starts empty. */
function consentsHtml(consents) {
  return consents.map(({ name, text }) => '<label class="tick"><input type="checkbox" data-consent="' + esc(name) + '"><span>' + esc(text) + '</span></label>').join('');
}

const ORDER_PAGES = {
  terms: [['terms.html', 'Terms of use'], ['privacy.html', 'Privacy notice']],
  organisation: [['school-agreement.html', 'Data processing agreement']],
  guardian: [['student-privacy.html', 'Student privacy page']]
};

function renderOrder(stage, shop, { plan, trial }, onBack) {
  const offer = OFFERS[plan];
  const consents = shop.consents[plan];
  const pages = consents.reduce((list, { name }) => list.concat(ORDER_PAGES[name] || []), []);
  const countries = Object.keys(shop.countries).map(code => '<option value="' + esc(code) + '">' + esc(shop.countries[code]) + '</option>').join('');
  stage.innerHTML = '<section class="panel order"><h2 tabindex="-1">Your order</h2>'
    + (currentAccess().role === 'owner' ? '<div class="note ok">This will be added to your account. Your access code stays the same.</div>' : '')
    + '<label class="f" for="o-country">Your country</label><select id="o-country"><option value="">Choose&hellip;</option>' + countries + '</select>'
    + '<p class="sub">It must be the country of your billing address.</p>'
    + (trial ? '<label class="f" for="o-email">Your e-mail address</label><input type="email" id="o-email" autocomplete="email" maxlength="254">'
      + '<p class="sub">There is one free trial for each e-mail address and card.</p>' : '')
    + consentsHtml(consents)
    + '<p class="sub">Please read: ' + pages.map(([href, label]) => '<a href="' + href + '" target="_blank" rel="noopener">' + label + '</a>').join(' &middot; ') + '</p>'
    + withdrawalInfoHtml(!consents.some(({ name }) => name === 'organisation'))
    + '<div class="offer summary"><h3>' + esc(offer.title) + '</h3><p class="price">' + esc(fullPrice(offer)) + '</p>'
    + '<ul>' + offer.lines.map(line => '<li>' + esc(line) + '</li>').join('') + '<li>' + esc(PAGES_NOTE) + '</li></ul>'
    + '<h4>Price and length</h4>' + orderTermsHtml(offer, trial) + '</div>'
    + '<div class="err" id="o-err" role="alert" hidden></div>'
    + '<div class="btns"><button class="wide" id="o-go">Order with obligation to pay</button></div>'
    + '<p class="sub">You enter your payment details on the next page, which is run by Stripe.</p>'
    + '<div class="btns"><button class="ghost" id="o-back">Back</button></div></section>';
  window.scrollTo(0, 0);
  $('h2', stage).focus({ preventScroll: true });
  $('#o-back').onclick = onBack;
  $('#o-go').onclick = async () => {
    const button = $('#o-go');
    $('#o-err').hidden = true;
    button.disabled = true;
    try {
      const { url } = await readReply(await fetch('/api/checkout', {
        method: 'POST',
        headers: apiHeaders(),
        body: JSON.stringify({
          plan,
          trial,
          country: $('#o-country').value,
          email: trial ? $('#o-email').value.trim() : undefined,
          consents: Array.from(stage.querySelectorAll('[data-consent]:checked')).map(box => box.dataset.consent)
        })
      }));
      location.href = url;
    } catch (error) {
      button.disabled = false;
      $('#o-err').textContent = messageOf(error);
      $('#o-err').hidden = false;
    }
  };
}

/* ---------- the first screen ---------- */

/** Who is using Vocabloom. `onCode` opens the upload step for teachers and schools. */
function showStartScreen(stage, onCode) {
  const again = () => showStartScreen(stage, onCode);
  stage.innerHTML = '<div class="start"><div class="start-intro"><h2>Turn a PDF worksheet into a page students can answer on their phones</h2>'
    + '<p class="lead">AI finds the exercises. You check them and share a link. Students do not need to log in to open it.</p></div>'
    + '<section class="who" aria-labelledby="who-title"><h3 id="who-title">Who is using Vocabloom?</h3><div class="who-list">'
    + '<button id="who-teacher"><b>I am a teacher</b>See the plans or use your code</button>'
    + '<button id="who-school"><b>I am a school</b>See school plans or use your code</button>'
    + '<button id="who-student"><b>I am a student</b>See if student mode is open</button></div>'
    + '<p class="who-deck">Do you already practise here? <a href="#review">Open my review deck</a></p></section>'
    + sampleHtml() + helpLinksHtml() + '</div>';
  startSample($('.sample', stage));
  $('#who-teacher').onclick = () => showPlans(stage, 'teacher', onCode, again);
  $('#who-school').onclick = () => showPlans(stage, 'school', onCode, again);
  $('#who-student').onclick = () => showStudentScreen(stage, again);
}
