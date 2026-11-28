/* My plan: every contract with its balance, and what its owner can do. The server checks every action.
 *   "Terminate the contract here" stops the renewal; access continues until the end of the paid period.
 *   "Withdraw from contract here" ends a contract at once. Its words and steps follow Article 11a of Directive
 *   2011/83/EU. The person is logged in, so the name and the contract do not have to be typed again. */

async function accountRequest(body) {
  return readReply(await fetch('/api/account', body
    ? { method: 'POST', headers: apiHeaders(), body: JSON.stringify(body) }
    : { method: 'GET', headers: apiHeaders() }));
}

async function teamRequest(method, body) {
  return readReply(await fetch('/api/team', { method, headers: apiHeaders(), body: JSON.stringify(body) }));
}

function contractDates(contract) {
  if (contract.trial) return 'Free trial until ' + contract.until + (contract.cancelled ? '. It will not continue.' : '. The plan then starts by itself.');
  if (!contract.until) return 'No end date';
  if (contract.renews && !contract.cancelled) return 'Renews on ' + contract.until;
  return 'Active until ' + contract.until + (contract.renews ? '. It will not renew.' : '');
}

function contractHtml(contract, index) {
  const { left, limit, unit } = contract.balance;
  const actions = (contract.canCancel ? '<button class="ghost" data-do="cancel" data-i="' + index + '">Terminate the contract here</button>' : '')
    + (contract.canResume ? '<button class="ghost" data-do="resume" data-i="' + index + '">Turn the renewal on again</button>' : '')
    + (contract.canWithdraw ? '<button class="ghost" data-do="withdraw" data-i="' + index + '">Withdraw from contract here</button>' : '');
  return '<div class="card offer"><h3>' + esc(contract.name) + '</h3>'
    + '<p class="price">' + left + ' of ' + limit + ' ' + esc(unit) + ' left</p><p>' + esc(contractDates(contract)) + '</p>'
    + (contract.id.indexOf('cs_') === 0 ? '<p class="sub order-id">Order: ' + esc(contract.id) + '</p>' : '')
    + (actions ? '<div class="btns">' + actions + '</div>' : '') + '<div data-confirm="' + index + '"></div></div>';
}

const ACTION_STEPS = {
  cancel: contract => ['This stops the renewal. You keep access until ' + contract.until + '.', 'Confirm termination'],
  resume: contract => ['Your plan will renew again on ' + contract.until + '.', 'Confirm renewal'],
  withdraw: contract => ['“I withdraw from my contract with Vocabloom.” Contract: ' + contract.name + '. Your access to it ends now. '
    + 'We send the confirmation, with the date and time, to the e-mail address of your order.', 'Confirm withdrawal']
};

function teamHtml(team) {
  if (!team) return '';
  const used = role => team.members.filter(member => member.role === role).length;
  const free = role => team.seats[role] - used(role);
  const roles = ['teacher', 'student'].filter(role => free(role) > 0);
  return '<h3>Team codes</h3><p class="sub">'
    + (team.seats.teacher ? 'Besides you, ' + team.seats.teacher + ' teachers can have their own code. In use: ' + used('teacher') + '. ' : '')
    + (team.seats.student ? 'Your plan has ' + team.seats.student + ' student code. To replace it, remove it and make a new one.' : '') + '</p>'
    + team.members.map(member => '<div class="member"><span>' + esc(member.label) + '<small>' + esc(member.role) + ', since ' + esc(member.createdAt.slice(0, 10)) + '</small></span>'
      + '<button class="danger sm" data-remove="' + esc(member.id) + '" aria-label="Remove ' + esc(member.label) + '">Remove</button></div>').join('')
    + (roles.length
      ? '<label class="f" for="t-label">A label for the new code, such as &ldquo;Room 4&rdquo;. Please do not use a full name.</label><input type="text" id="t-label" maxlength="40" autocomplete="off">'
        + '<div class="btns">' + roles.map(role => '<button class="sec" data-add="' + role + '">Make a ' + role + ' code</button>').join('') + '</div>'
      : '<p class="sub">All the codes are in use.</p>')
    + '<div id="t-new" aria-live="polite"></div>';
}

function brandingHtml(account) {
  const has = name => account.features.indexOf(name) !== -1;
  if (!has('custom-qr') && !has('branding-setup')) return '';
  return '<h3>Your branding</h3>'
    + (has('branding-setup') ? '<label class="f" for="b-name">The name shown on worksheets</label><input type="text" id="b-name" maxlength="60" value="' + esc(account.branding.name) + '">' : '')
    + '<label class="f" for="b-colour">Colour' + (has('custom-qr') ? ' for QR codes' : '') + (has('branding-setup') ? ' and worksheets' : '') + '. It must be dark enough to read on white.</label>'
    + '<input type="color" id="b-colour" value="' + esc(account.branding.colour || '#14586b') + '">'
    + '<div class="btns"><button class="sec" id="b-save">Save branding</button></div>';
}

/** `screen` = { stage, onBack, onPlans }. `note` is a message from the last action. */
function renderAccountView(screen, account, note) {
  const { stage } = screen;
  const isOwner = account.role === 'owner';
  stage.innerHTML = '<section class="panel account"><h2 tabindex="-1">My plan</h2>'
    + (note ? '<div class="note ok" role="status">' + esc(note) + '</div>' : '')
    + '<div class="err" id="acc-err" role="alert" hidden></div>'
    + (account.kind === 'customer' ? '' : '<p>You use a code from your school.</p>')
    + account.contracts.map(contractHtml).join('')
    + (account.featureNames.length ? '<h3>Included</h3><ul>' + account.featureNames.map(name => '<li>' + esc(name) + '</li>').join('') + '</ul>' : '')
    + (isOwner ? '<div class="btns"><button class="sec" id="acc-more">Buy more conversions</button>'
      + (account.billingUrl ? '<a class="button-link" href="' + esc(account.billingUrl) + '" target="_blank" rel="noopener">Change my card or see invoices</a>' : '') + '</div>' : '')
    + (isOwner ? teamHtml(account.team) + brandingHtml(account) : '')
    + (account.canReplaceCode ? '<h3>Access code</h3><p class="sub">If someone else may know your code, replace it. The old code and everyone who used it stop at once. '
      + 'The new code goes to the e-mail address of your first order.</p><div class="btns"><button class="danger" id="acc-code">Replace my access code</button></div><div id="acc-code-confirm"></div>' : '')
    + '<div class="btns"><button class="ghost" id="acc-out">Log out</button><button class="ghost" id="acc-back">Back</button></div>' + helpLinksHtml() + '</section>';

  const fail = error => {
    if (!rememberedSession()) { toast(messageOf(error)); screen.onBack(); return; }
    $('#acc-err').textContent = messageOf(error);
    $('#acc-err').hidden = false;
    $('#acc-err').scrollIntoView({ block: 'center' });
  };
  /** Runs an action and shows its result. Without an account left, only the message stays. */
  const run = async (button, action) => {
    button.disabled = true;
    try {
      const result = await action();
      if (result.account) renderAccountView(screen, result.account, result.message);
      else showAccountEnded(screen, result.message);
      window.scrollTo(0, 0);
      $('h2', stage).focus({ preventScroll: true });
    } catch (error) {
      button.disabled = false;
      fail(error);
    }
  };
  /** Nothing happens with one tap: the second button says what it confirms. */
  const askFirst = (place, text, label, action) => {
    place.innerHTML = '<p>' + esc(text) + '</p><div class="btns"><button class="wide">' + esc(label) + '</button></div>';
    const button = $('button', place);
    button.onclick = () => run(button, action);
    button.focus();
  };

  $('#acc-back').onclick = screen.onBack;
  $('#acc-out').onclick = async () => { await logout(); screen.onBack(); };
  if ($('#acc-more')) $('#acc-more').onclick = screen.onPlans;
  stage.querySelectorAll('[data-do]').forEach(button => {
    const contract = account.contracts[+button.dataset.i];
    const [text, label] = ACTION_STEPS[button.dataset.do](contract);
    button.onclick = () => askFirst($('[data-confirm="' + button.dataset.i + '"]', stage), text, label,
      () => accountRequest({ action: button.dataset.do, contract: contract.id }));
  });
  if ($('#acc-code')) {
    $('#acc-code').onclick = () => askFirst($('#acc-code-confirm'), 'You will be logged out, and you will need the new code from your e-mail.', 'Confirm: replace my code',
      () => accountRequest({ action: 'replace-code' }));
  }
  if ($('#b-save')) {
    $('#b-save').onclick = () => run($('#b-save'), async () => {
      const result = await accountRequest({ action: 'branding', name: $('#b-name') ? $('#b-name').value : '', colour: $('#b-colour').value });
      rememberSession(rememberedSession(), result.account);
      return result;
    });
  }
  stage.querySelectorAll('[data-remove]').forEach(button => {
    button.onclick = () => run(button, async () => Object.assign(await teamRequest('DELETE', { id: button.dataset.remove }), { message: 'The code was removed. It no longer works.' }));
  });
  stage.querySelectorAll('[data-add]').forEach(button => {
    button.onclick = async () => {
      button.disabled = true;
      try {
        const result = await teamRequest('POST', { role: button.dataset.add, label: $('#t-label').value });
        renderAccountView(screen, result.account);
        $('#t-new').innerHTML = '<div class="note ok"><p><b>Copy this code now.</b> It is shown only once.</p>'
          + '<div class="linkbox"><input type="text" id="t-code" readonly aria-label="New code"><button id="t-copy">Copy</button></div></div>';
        $('#t-code').value = result.code;
        $('#t-copy').onclick = () => copyText(result.code, 'Copy the code');
        $('#t-new').scrollIntoView({ block: 'center' });
        $('#t-copy').focus({ preventScroll: true });
      } catch (error) {
        button.disabled = false;
        fail(error);
      }
    };
  });
}

/** After the last contract has ended, or the code was replaced: the message has to stay readable. */
function showAccountEnded(screen, message) {
  forgetSession();
  screen.stage.innerHTML = '<section class="panel account"><h2 tabindex="-1">Done</h2><p role="status">' + esc(message) + '</p>'
    + '<div class="btns"><button class="ghost" id="acc-back">Back</button></div>' + helpLinksHtml() + '</section>';
  $('#acc-back').onclick = screen.onBack;
}

/** Opens "My plan". `screen` = { stage, onBack, onPlans }. */
async function renderAccount(screen) {
  screen.stage.innerHTML = '<section class="panel account"><h2>My plan</h2><p class="sub" role="status">Loading your plan&hellip;</p></section>';
  try {
    const { account } = await accountRequest();
    rememberSession(rememberedSession(), account);
    renderAccountView(screen, account);
  } catch (error) {
    toast(messageOf(error));
    screen.onBack();
  }
}
