/* My plan: what the customer has, and the two actions the terms describe.
 *   "Terminate the contract here" stops the renewal; access continues until the end of the paid period.
 *   The withdrawal button is shown only within the 14-day cooling-off period. The server checks both. */

const PLAN_NAMES = {
  teacher: 'Teacher, monthly',
  student: 'Student, monthly',
  credits: 'Credit pack, 50 conversions',
  'credits-200': 'Credit pack, 200 conversions',
  school: 'School, basic, per year',
  'school-plus': 'School, plus, per year',
  academy: 'Academy or publisher, per year',
  legacy: 'School access code'
};

function planName(plan) {
  return PLAN_NAMES[plan] || plan;
}

/** Calls the account endpoint with this tab's login token. */
async function accountRequest(method, body) {
  const response = await fetch('/api/account', {
    method,
    headers: body ? { 'content-type': 'application/json', 'authorization': 'Bearer ' + rememberedSession() } : { 'authorization': 'Bearer ' + rememberedSession() },
    body: body ? JSON.stringify(body) : undefined
  });
  let json = {};
  try { json = await response.json(); } catch (error) { /* not JSON: generic error below */ }
  if (response.status === 401) {
    forgetSession();
    throw new Error('Your session has ended. Please enter the school access code again.');
  }
  if (!response.ok) throw new Error(json.error || ('Server error (' + response.status + ')'));
  return json;
}

function renderAccountView(stage, account, onBack, note) {
  const features = account.features.length
    ? account.features.map(feature => '<li>' + esc(feature) + '</li>').join('')
    : '<li>No extra features</li>';
  const validity = account.validUntil ? 'Access until ' + account.validUntil : 'No end date';
  stage.innerHTML = '<section class="panel account"><h2>My plan</h2>'
    + (note ? '<p class="sub" role="status">' + esc(note) + '</p>' : '')
    + '<div class="card offer"><h3>' + esc(planName(account.plan)) + '</h3><p>' + esc(validity) + '</p><ul>' + features + '</ul></div>'
    + (account.cancelled ? '<p class="sub">Your renewal is cancelled.</p>' : '')
    + (account.canCancel ? '<div class="btns"><button class="ghost" id="acc-cancel">Terminate the contract here</button></div><div id="acc-confirm"></div>' : '')
    + (account.canWithdraw ? '<div class="btns"><button class="ghost" id="acc-withdraw">Withdraw from the contract (14-day right)</button></div><div id="acc-withdraw-confirm"></div>' : '')
    + '<div class="btns"><button class="ghost" id="acc-back">Back</button></div></section>';

  $('#acc-back').onclick = onBack;
  if (account.canCancel) {
    $('#acc-cancel').onclick = () => {
      $('#acc-confirm').innerHTML = '<p class="sub">This stops the renewal. You keep access until the end of the period you have paid for.</p>'
        + '<div class="btns"><button id="acc-cancel-go">Confirm: stop the renewal</button></div>';
      $('#acc-cancel-go').onclick = () => runAccountAction(stage, onBack, 'cancel');
    };
  }
  if (account.canWithdraw) {
    $('#acc-withdraw').onclick = () => {
      $('#acc-withdraw-confirm').innerHTML = '<p class="sub">Withdrawing ends your access now. You are owed a refund for this contract.</p>'
        + '<div class="btns"><button id="acc-withdraw-go">Confirm: withdraw</button></div>';
      $('#acc-withdraw-go').onclick = () => runAccountAction(stage, onBack, 'withdraw');
    };
  }
}

async function runAccountAction(stage, onBack, action) {
  try {
    const result = await accountRequest('POST', { action });
    renderAccountView(stage, result.account, onBack, result.message);
  } catch (error) {
    toast(error.message || 'Something went wrong. Please try again.');
  }
}

/** Opens "My plan" from the upload step. `onBack` returns to the upload step. */
async function renderAccount(stage, onBack) {
  stage.innerHTML = '<section class="panel account"><h2>My plan</h2><p class="sub" role="status">Loading your plan&hellip;</p></section>';
  try {
    const result = await accountRequest('GET');
    renderAccountView(stage, result.account, onBack);
  } catch (error) {
    toast(error.message || 'Something went wrong. Please try again.');
    onBack();
  }
}
