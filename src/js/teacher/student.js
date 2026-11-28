/* Student mode: a student turns their own sheet into a page to practise with. There is nothing to share. The
 * sheet is kept only on this device, so it can be opened again. The server checks every rule. */

function studentFormHtml() {
  return '<section class="panel"><h2>Student mode</h2>'
    + '<p>You can convert one sheet each school day, with up to 2 pages.</p>'
    + '<div class="note warn"><b>Keep it private.</b> Do not use a sheet with names, marks, photos, addresses, or anything about health, religion or family. '
    + '<a href="student-privacy.html" target="_blank" rel="noopener">What happens to my sheet?</a></div>'
    + (rememberedSession() ? '' : '<label class="f" for="st-code">Your student code</label><input type="password" id="st-code" autocomplete="current-password">')
    + '<label class="f" for="st-file">Your sheet (PDF)</label><input type="file" id="st-file" accept="application/pdf,.pdf">'
    + '<label class="tick"><input type="checkbox" id="st-ok"><span>I checked: my sheet has no personal data about me or anyone else.</span></label>'
    + '<div class="err" id="st-err" role="alert" hidden></div>'
    + '<div class="btns"><button class="wide" id="st-go">Make my practice page</button></div>'
    + (loadLastSheet() ? '<div class="btns"><a class="button-link" href="#sheet">Open my last sheet</a></div>' : '')
    + (rememberedSession() ? '<div class="btns"><button class="ghost" id="st-out">Log out</button></div>' : '')
    + '<div class="btns"><button class="ghost" id="st-back">Back</button></div>'
    + '<p class="sub">The AI can make mistakes. If something looks wrong, ask your teacher.</p></section>';
}

async function showStudentScreen(stage, onBack) {
  stage.innerHTML = '<section class="panel"><h2>Student mode</h2><p class="sub" role="status">One moment&hellip;</p></section>';
  const panel = $('.panel', stage);
  const shop = await loadShop();
  if (!panel.isConnected) return;
  if (!shop.studentMode) {
    stage.innerHTML = '<section class="panel"><h2>Student mode</h2><p>Student mode is not open yet. Your teacher can send you worksheets to practise with.</p>'
      + '<div class="btns"><a class="button-link" href="#review">Open my review deck</a><button class="ghost" id="st-back">Back</button></div></section>';
    $('#st-back').onclick = onBack;
    return;
  }

  // Someone else's login in this tab must not be used here.
  if (rememberedSession() && currentAccess().role !== 'student') await logout();
  stage.innerHTML = studentFormHtml();
  const fail = message => { $('#st-err').textContent = message; $('#st-err').hidden = false; };
  $('#st-back').onclick = onBack;
  if ($('#st-out')) $('#st-out').onclick = async () => { await logout(); showStudentScreen(stage, onBack); };
  $('#st-go').onclick = async () => {
    $('#st-err').hidden = true;
    const file = $('#st-file').files[0];
    const problem = file ? problemWithFile(file) : 'Please choose your sheet.';
    if (problem) { fail(problem); return; }
    if (!$('#st-ok').checked) { fail('Please check your sheet, then tick the box.'); return; }
    const hideOverlay = showLoadingOverlay();
    try {
      if (!rememberedSession()) {
        const access = await login($('#st-code').value);
        if (access.role !== 'student') { await logout(); throw new Error('This is not a student code. Ask the person who gave it to you.'); }
      }
      const { worksheet } = await requestConversion(file, { noPersonalData: true });
      saveLastSheet(worksheet);
      location.hash = '#sheet';
    } catch (error) {
      fail(messageOf(error));
    } finally {
      hideOverlay();
    }
  };
}
