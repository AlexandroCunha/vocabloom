/* The start screen (who is using Vocabloom) and the plans. The prices must match lib/plans.js: test/offers.test.js checks it.
 * A plan gets a purchase button only when the server says it can be bought. The free trial is not available yet. */

const OFFERS = {
  teacher: { price: 11.5, conversions: 30, trialDays: 7, trialPages: 10 },
  student: { price: 8.9, conversions: 20 },
  credits50: { price: 16.5, conversions: 50 },
  credits200: { price: 56, conversions: 200 },
  school: { price: 160, conversions: 1000 },
  schoolPlus: { price: 315, conversions: 2000 },
  academy: { price: 775, conversions: 5000 }
};

/** A price as the customer reads it, including VAT: "€160", "€11.50". */
function priceText(amount) {
  return '€' + (Number.isInteger(amount) ? String(amount) : amount.toFixed(2));
}

/** An empty place for a purchase button. It stays empty while the plan cannot be bought. */
function buySlot(plan, label) {
  return '<div class="btns" data-buy="' + esc(plan) + '" data-label="' + esc(label) + '"></div>';
}

/** Asks the server which plans are on sale and adds their buttons. Without an answer, nothing can be bought. */
async function showBuyButtons(stage) {
  let plans = [];
  try {
    const response = await fetch('/api/checkout');
    if (response.ok) plans = (await response.json()).plans || [];
  } catch (error) { /* offline: the plans are still readable */ }
  stage.querySelectorAll('[data-buy]').forEach(slot => {
    if (!plans.includes(slot.dataset.buy)) {
      slot.innerHTML = '<p class="sub">Not on sale yet</p>';
      return;
    }
    const button = document.createElement('button');
    button.textContent = slot.dataset.label;
    button.onclick = () => buyPlan(slot.dataset.buy, button);
    slot.append(button);
  });
}

/** Opens Stripe's payment page. Nothing about the customer is sent from here, only the name of the plan. */
async function buyPlan(plan, button) {
  button.disabled = true;
  try {
    const response = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan })
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error);
    location.href = body.url;
  } catch (error) {
    button.disabled = false;
    toast(error.message || 'The payment page could not be opened. Please try again.');
  }
}

function planCard(title, price, lines, action) {
  return '<article class="card offer"><h3>' + esc(title) + '</h3><p class="price">' + esc(price) + '</p>'
    + '<ul>' + lines.map(line => '<li>' + esc(line) + '</li>').join('') + '</ul>' + (action || '') + '</article>';
}

function teacherPlans() {
  return '<h3>For teachers</h3><div class="offers">'
    + planCard('Teacher', priceText(OFFERS.teacher.price) + ' per month',
      [OFFERS.teacher.conversions + ' conversions a month', 'Renews every month until you stop it', 'Free ' + OFFERS.teacher.trialDays + '-day trial: coming soon', 'Short link and QR code to share with students'],
      buySlot('teacher', 'Subscribe'))
    + planCard('Credit pack', priceText(OFFERS.credits50.price) + ' for ' + OFFERS.credits50.conversions + ' conversions', ['One payment, no renewal', 'Valid for 12 months'], buySlot('credits', 'Buy'))
    + planCard('Credit pack, large', priceText(OFFERS.credits200.price) + ' for ' + OFFERS.credits200.conversions + ' conversions', ['One payment, no renewal', 'Valid for 12 months'], buySlot('credits-200', 'Buy'))
    + '</div>';
}

function studentPlans() {
  return '<h3>For students</h3><div class="offers">'
    + planCard('Student', priceText(OFFERS.student.price) + ' per month',
      [OFFERS.student.conversions + ' sheets a month, one per school day', 'Log in with a code from your school. Students cannot share the page', 'Bought by a parent, guardian or school, never by the student alone'], buySlot('student', 'Subscribe'))
    + '</div>';
}

function schoolPlans() {
  return '<h3>For schools</h3><div class="offers">'
    + planCard('School, basic', priceText(OFFERS.school.price) + ' per year', [OFFERS.school.conversions.toLocaleString('en-GB') + ' conversions a year', 'One payment for 12 months, no renewal', 'Up to 15 teachers'], buySlot('school', 'Buy'))
    + planCard('School, plus', priceText(OFFERS.schoolPlus.price) + ' per year', [OFFERS.schoolPlus.conversions.toLocaleString('en-GB') + ' conversions a year', 'QR code in the school colours', 'Up to 40 teachers'], buySlot('school-plus', 'Buy'))
    + planCard('Academy or publisher', priceText(OFFERS.academy.price) + ' per year', [OFFERS.academy.conversions.toLocaleString('en-GB') + ' conversions a year', 'Without the Vocabloom name', 'Print and offline packs'], buySlot('academy', 'Buy'))
    + '</div>';
}

/** Shows the plans, the teacher's or the school's first. `onCode` opens the upload step with a school code. */
function showPlans(stage, focus, onCode, onBack) {
  const sections = focus === 'school' ? [schoolPlans(), teacherPlans()] : [teacherPlans(), schoolPlans()];
  stage.innerHTML = '<section class="panel plans"><h2>Plans</h2><p class="sub">The price shown is the total you pay, including any VAT.</p>'
    + sections.join('') + studentPlans()
    + '<div class="btns"><button id="have-code">I have an access code</button></div>'
    + '<div class="btns"><button class="ghost" id="plans-back">Back</button></div>'
    + '<p class="sub"><a href="terms.html">Terms of use and licence</a> &middot; <a href="privacy.html">Privacy notice</a></p></section>';
  $('#have-code').onclick = onCode;
  $('#plans-back').onclick = onBack;
  showBuyButtons(stage);
}

function showStudentScreen(stage, onBack) {
  stage.innerHTML = '<section class="panel"><h2>Student mode</h2>'
    + '<p class="sub">Student mode is coming soon. Ask your teacher or school for access.</p>'
    + '<div class="btns"><button class="ghost" id="student-back">Back</button></div></section>';
  $('#student-back').onclick = onBack;
}

/** The first screen: who is using Vocabloom. `onCode` opens the upload step for teachers and schools. */
function showStartScreen(stage, onCode) {
  const again = () => showStartScreen(stage, onCode);
  stage.innerHTML = '<section class="panel start"><h2>Who is using Vocabloom?</h2>'
    + '<p class="sub">Pick the option that fits you. You can see the plans first.</p>'
    + '<div class="btns"><button id="who-teacher">I am a teacher</button></div>'
    + '<div class="btns"><button id="who-school">I am a school</button></div>'
    + '<div class="btns"><button class="ghost" id="who-student">I am a student</button></div></section>';
  $('#who-teacher').onclick = () => showPlans(stage, 'teacher', onCode, again);
  $('#who-school').onclick = () => showPlans(stage, 'school', onCode, again);
  $('#who-student').onclick = () => showStudentScreen(stage, again);
}
