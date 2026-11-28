/* What a customer can do without logging in: withdraw from a contract, terminate it, or get a lost code again.
 * The steps and the words of the buttons follow Article 11a of Directive 2011/83/EU. */

async function sendHelp(body) {
  return (await readReply(await fetch('/api/help', { method: 'POST', headers: apiHeaders(), body: JSON.stringify(body) }))).message;
}

/** A page of its own, with a heading and a way back. */
function helpPageHtml(title, content) {
  return '<div class="top"><div class="in">' + LOGO + '<div><h1>Vocabloom</h1><p>' + esc(title) + '</p></div></div></div>'
    + '<div class="wrap help-page"><section class="panel"><h2>' + esc(title) + '</h2>' + content
    + '<p class="sub"><a href="./">Back to Vocabloom</a> &middot; <a href="terms.html">Terms of use</a> &middot; <a href="privacy.html">Privacy notice</a></p></section></div>';
}

const emailFieldHtml = label => '<label class="f" for="h-email">' + esc(label) + '</label><input type="email" id="h-email" autocomplete="email" maxlength="254">';

/** Runs a request from a page, shows the answer in its place, and keeps the form when it fails. */
async function submitHelp(button, body, done) {
  $('#h-err').hidden = true;
  button.disabled = true;
  try {
    done(await sendHelp(body));
  } catch (error) {
    $('#h-err').textContent = messageOf(error);
    $('#h-err').hidden = false;
  } finally {
    button.disabled = false;
  }
}

function showHelpDone(message) {
  const panel = $('.help-page .panel');
  panel.innerHTML = '<h2 tabindex="-1">Received</h2><p role="status">' + esc(message) + '</p><p class="sub"><a href="./">Back to Vocabloom</a></p>';
  $('h2', panel).focus();
}

const DECLARATIONS = {
  withdraw: { start: 'Withdraw from contract here', text: 'I withdraw from my contract with Vocabloom.', confirm: 'Confirm withdrawal' },
  cancel: { start: 'Terminate the contract here', text: 'I terminate my contract with Vocabloom. It stays active until the end of the period I have paid for.', confirm: 'Confirm termination' }
};

/** Step 1: which contract, and where the confirmation goes. */
function renderContractPage(root, filled) {
  const values = filled || { name: '', email: '', reference: '' };
  document.title = 'Withdraw or terminate - Vocabloom';
  root.innerHTML = helpPageHtml('Withdraw from or terminate a contract',
    '<p>If you are a consumer, you can withdraw within 14 days of your order, without giving a reason. You can also terminate a subscription at any time. '
    + 'You do not need your code here. If you have it, "My plan" does both at once.</p>'
    + '<label class="f" for="h-name">Your name</label><input type="text" id="h-name" autocomplete="name" maxlength="80" value="' + esc(values.name) + '">'
    + emailFieldHtml('The e-mail address you used for the order. We send the confirmation there.')
    + '<label class="f" for="h-ref">The order number or the name of the plan</label><input type="text" id="h-ref" maxlength="120" autocomplete="off" value="' + esc(values.reference) + '">'
    + '<p class="sub">The order number is in your purchase e-mail. It starts with cs_.</p>'
    + '<div class="err" id="h-err" role="alert" hidden></div>'
    + '<div class="btns"><button class="wide" data-kind="withdraw">' + DECLARATIONS.withdraw.start + '</button>'
    + '<button class="ghost wide" data-kind="cancel">' + DECLARATIONS.cancel.start + '</button></div>');
  $('#h-email').value = values.email;
  root.querySelectorAll('[data-kind]').forEach(button => {
    button.onclick = () => {
      const next = { kind: button.dataset.kind, name: $('#h-name').value.trim(), email: $('#h-email').value.trim(), reference: $('#h-ref').value.trim() };
      if (next.name && next.email) { renderContractConfirm(root, next); return; }
      $('#h-err').textContent = 'Please enter your name and your e-mail address.';
      $('#h-err').hidden = false;
    };
  });
}

/** Step 2: the declaration as it will be sent, with one button that confirms it. */
function renderContractConfirm(root, values) {
  const declaration = DECLARATIONS[values.kind];
  root.innerHTML = helpPageHtml('Check your declaration',
    '<div class="card"><p><b>&ldquo;' + esc(declaration.text) + '&rdquo;</b></p>'
    + '<p>Name: ' + esc(values.name) + '<br>Order or plan: ' + esc(values.reference || 'not given') + '<br>Confirmation sent to: ' + esc(values.email) + '</p></div>'
    + '<p class="sub">The date and time when you confirm will count. We send them to you by e-mail, with this text.</p>'
    + '<div class="err" id="h-err" role="alert" hidden></div>'
    + '<div class="btns"><button class="wide" id="h-go">' + declaration.confirm + '</button><button class="ghost wide" id="h-back">Change something</button></div>');
  $('#h-back').onclick = () => renderContractPage(root, values);
  $('#h-go').onclick = () => submitHelp($('#h-go'), { action: values.kind, name: values.name, email: values.email, reference: values.reference }, showHelpDone);
}

function renderLostCodePage(root) {
  document.title = 'Lost code - Vocabloom';
  root.innerHTML = helpPageHtml('I lost my code',
    '<p>Enter the e-mail address of your first order. If it has an active plan, we will send your code there.</p>'
    + emailFieldHtml('Your e-mail address')
    + '<p class="sub">Did your school give you your code? Ask your school: only the person who bought the plan can make a new one.</p>'
    + '<div class="err" id="h-err" role="alert" hidden></div>'
    + '<div class="btns"><button class="wide" id="h-go">Send my code</button></div>');
  $('#h-go').onclick = () => submitHelp($('#h-go'), { action: 'lost-code', email: $('#h-email').value.trim() }, showHelpDone);
}
