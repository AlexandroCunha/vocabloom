/* The start screen (who is using Vocabloom) and the plans. The prices must match lib/plans.js: test/offers.test.js checks it.
 * Payments are not connected yet, so the free trial and the purchase buttons are shown as coming soon. */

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

function planCard(title, price, lines, action) {
  return '<article class="card offer"><h3>' + esc(title) + '</h3><p class="price">' + esc(price) + '</p>'
    + '<ul>' + lines.map(line => '<li>' + esc(line) + '</li>').join('') + '</ul>' + (action || '') + '</article>';
}

function teacherPlans() {
  return '<h3>For teachers</h3><div class="offers">'
    + planCard('Teacher', priceText(OFFERS.teacher.price) + ' per month',
      [OFFERS.teacher.conversions + ' conversions a month', 'Free ' + OFFERS.teacher.trialDays + '-day trial: ' + OFFERS.teacher.trialPages + ' pages, then it renews automatically', 'Short link and QR code to share with students'],
      '<button class="ghost" disabled>Start free trial (coming soon)</button>')
    + planCard('Credit pack', priceText(OFFERS.credits50.price) + ' for ' + OFFERS.credits50.conversions + ' conversions', ['One payment, no renewal'])
    + planCard('Credit pack, large', priceText(OFFERS.credits200.price) + ' for ' + OFFERS.credits200.conversions + ' conversions', ['One payment, no renewal'])
    + '</div>';
}

function studentPlans() {
  return '<h3>For students</h3><div class="offers">'
    + planCard('Student', priceText(OFFERS.student.price) + ' per month',
      [OFFERS.student.conversions + ' sheets a month, one per school day', 'Log in with a code from your school. Students cannot share the page', 'Bought by a parent, guardian or school, never by the student alone'])
    + '</div>';
}

function schoolPlans() {
  return '<h3>For schools</h3><div class="offers">'
    + planCard('School, basic', priceText(OFFERS.school.price) + ' per year', [OFFERS.school.conversions.toLocaleString('en-GB') + ' conversions a year', 'Up to 15 teachers'])
    + planCard('School, plus', priceText(OFFERS.schoolPlus.price) + ' per year', [OFFERS.schoolPlus.conversions.toLocaleString('en-GB') + ' conversions a year', 'QR code in the school colours', 'Up to 40 teachers'])
    + planCard('Academy or publisher', priceText(OFFERS.academy.price) + ' per year', [OFFERS.academy.conversions.toLocaleString('en-GB') + ' conversions a year', 'Without the Vocabloom name', 'Print and offline packs'])
    + '</div>';
}

/** Shows the plans, the teacher's or the school's first. `onCode` opens the upload step with a school code. */
function showPlans(stage, focus, onCode, onBack) {
  const sections = focus === 'school' ? [schoolPlans(), teacherPlans()] : [teacherPlans(), schoolPlans()];
  stage.innerHTML = '<section class="panel plans"><h2>Plans</h2><p class="sub">Prices include VAT.</p>'
    + sections.join('') + studentPlans()
    + '<div class="btns"><button id="have-code">I have a school access code</button></div>'
    + '<div class="btns"><button class="ghost" id="plans-back">Back</button></div>'
    + '<p class="sub"><a href="terms.html">Terms of use and licence</a> &middot; <a href="privacy.html">Privacy notice</a></p></section>';
  $('#have-code').onclick = onCode;
  $('#plans-back').onclick = onBack;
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
