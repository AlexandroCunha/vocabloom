/* Logging in and out. The login token is kept for this browser tab only (session storage), never in local storage.
 * The code itself is not kept. Next to the token is what the server said this person may do. It only decides
 * what is shown: the server checks everything again. */

const SESSION_KEY = 'vb-session';
const ACCESS_KEY = 'vb-access';
const NO_ACCESS = { kind: '', role: '', canShare: true, features: [], qrColour: '' };

function rememberedSession() {
  try { return sessionStorage.getItem(SESSION_KEY) || ''; } catch (error) { return ''; }
}
function rememberSession(token, access) {
  try {
    sessionStorage.setItem(SESSION_KEY, token);
    sessionStorage.setItem(ACCESS_KEY, JSON.stringify(access));
  } catch (error) { /* private mode: nothing to remember */ }
}
function forgetSession() {
  try {
    sessionStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(ACCESS_KEY);
  } catch (error) { /* nothing to forget */ }
}

/** What the person who is logged in may do. */
function currentAccess() {
  try { return rememberedSession() ? Object.assign({}, NO_ACCESS, JSON.parse(sessionStorage.getItem(ACCESS_KEY))) : NO_ACCESS; } catch (error) { return NO_ACCESS; }
}
const mayUse = feature => currentAccess().features.indexOf(feature) !== -1;

/** The headers of a request: JSON, and the login when there is one. */
function apiHeaders() {
  const headers = { 'content-type': 'application/json' };
  if (rememberedSession()) headers.authorization = 'Bearer ' + rememberedSession();
  return headers;
}

/** The JSON of a reply, or an Error with words for the user. `error.reply` has the status and the whole reply. */
async function readReply(response) {
  let body = {};
  try { body = await response.json(); } catch (error) { /* not JSON: generic error below */ }
  if (response.ok) return body;
  const ended = response.status === 401 && rememberedSession();
  if (ended) forgetSession();
  const error = new Error(ended ? 'Your session has ended. Please enter your access code again.' : body.error || ('Server error (' + response.status + ')'));
  error.reply = Object.assign({}, body, { status: response.status });
  throw error;
}

/* Trades the access code for a session token. The code is sent once, here, and never kept. */
async function login(code) {
  const body = await readReply(await fetch('/api/session', { method: 'POST', headers: { 'x-access-code': code.trim() } }));
  rememberSession(body.token, body.account);
  return body.account;
}

/** Ends the login on the server too. Even if that fails, this tab forgets it, and the server ends it later. */
async function logout() {
  const headers = apiHeaders();
  forgetSession();
  try { await fetch('/api/session', { method: 'DELETE', headers }); } catch (error) { /* offline */ }
}

const messageOf = error => error.message || 'Something went wrong. Please try again.';

/** The links everyone must be able to find without logging in. */
const helpLinksHtml = () => '<p class="sub help-links"><a class="withdraw-link" href="#contract">Withdraw from contract here</a>'
  + '<a href="#contract">Terminate a contract</a><a href="#lost-code">I lost my code</a>'
  + '<a href="terms.html">Terms of use</a><a href="privacy.html">Privacy notice</a></p>';
