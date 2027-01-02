const $ = (selector) => document.querySelector(selector);
let draft = null;
let busy = false;
const fields = ['status', 'notes'];
$('.source').textContent = `v${chrome.runtime.getManifest().version}`;

async function send(type, data = {}) {
  const response = await chrome.runtime.sendMessage({ type, ...data });
  if (!response?.ok) throw new Error(response?.error || 'Trackit did not respond. Reopen the extension.');
  return response.data;
}
function notice(message, error = false) {
  $('#message').classList.remove('duplicate');
  $('#message').textContent = message;
  $('#message').dataset.error = String(error);
}
function duplicateNotice() {
  notice('Already in your tracker. The original saved details were kept.');
  $('#message').classList.add('duplicate');
}
function session(email) {
  $('#auth').hidden = !!email;
  $('#workspace').hidden = !email;
  $('#account-email').textContent = email || '';
}
function renderDraft(value) {
  draft = value;
  $('#job-form').hidden = !value;
  $('#capture').textContent = value ? 'Recapture current job' : 'Capture current job';
  if (!value) return;
  for (const field of fields) $('#job-form').elements[field].value = value[field] || (field === 'status' ? 'saved' : '');
  $('#job-link').href = value.url;
  const link = new URL(value.url);
  const source = { indeed: 'Indeed', naukri: 'Naukri', wellfound: 'Wellfound', greenhouse: 'Greenhouse' }[value.sourceWebsite] || 'LinkedIn';
  $('#job-source').textContent = source + ' listing';
  $('#job-link').textContent = `${link.hostname.replace(/^www\./, '')}${link.pathname}${link.search}`;
  $('#warnings').replaceChildren(...(value.warnings || []).filter((warning) => /collapsed|incomplete/i.test(warning)).map((warning) => {
    const item = document.createElement('li'); item.textContent = warning; return item;
  }));
  $('#copy-report').hidden = !value.captureReport;
}
function editedDraft() {
  return { ...draft, ...Object.fromEntries(fields.map((field) => [field, $('#job-form').elements[field].value])) };
}
async function act(action) {
  if (busy) return;
  busy = true;
  document.querySelectorAll('button, input, textarea, select').forEach((element) => { element.disabled = true; });
  try { await action(); }
  catch (error) {
    notice(error.message, true);
    const state = await send('STATE').catch(() => null);
    if (state) session(state.email);
  } finally {
    busy = false;
    document.querySelectorAll('button, input, textarea, select').forEach((element) => { element.disabled = false; });
  }
}
function signupStep(active) {
  $('#signup-step').hidden = !active;
  $('#auth-actions').hidden = active;
  $('#email').readOnly = active;
  $('#signup-code').required = active;
  $('#signup-code').value = '';
}
async function requestSignup() {
  const email = $('#email').value;
  await send('SIGNUP_CODE', { email });
  await chrome.storage.session.set({ signupEmail: email });
  signupStep(true);
  notice('Check your email for a six-digit code. It expires in 15 minutes.');
}
$('#resend').onclick = () => void act(requestSignup);
$('#back').onclick = () => void act(async () => {
  await chrome.storage.session.remove('signupEmail');
  signupStep(false);
  notice('');
});
$('#auth-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void act(async () => {
    notice('Connecting…');
    const verifying = !$('#signup-step').hidden;
    if (!verifying && event.submitter?.value === 'register') return requestSignup();
    const result = await send('AUTH', { mode: verifying ? 'register' : 'login', email: $('#email').value, password: $('#password').value, code: $('#signup-code').value });
    await chrome.storage.session.remove('signupEmail');
    signupStep(false);
    $('#password').value = '';
    session(result.email); notice('Signed in. Open a job listing to capture it.');
  });
});
$('#logout').addEventListener('click', () => void act(async () => {
  try { await send('LOGOUT'); } finally { session(null); renderDraft(null); notice('Signed out on this browser.'); }
}));
$('#capture').addEventListener('click', () => void act(async () => {
  notice('Reading the selected job…');
  renderDraft(null);
  renderDraft(await send('CAPTURE'));
  notice('');
}));
// Store edits as they happen so closing the popup does not discard the draft.
$('#job-form').addEventListener('input', () => {
  if (draft) { draft = editedDraft(); void send('DRAFT', { draft }).catch((error) => notice(error.message, true)); }
});
$('#job-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void act(async () => {
    notice('Saving…');
    const result = await send('SAVE', { job: editedDraft() });
    renderDraft(null);
    if (result.duplicate) duplicateNotice();
    else notice('Saved to your tracker.');
  });
});
$('#copy-report').addEventListener('click', async () => {
  if (!draft?.captureReport) return;
  try { await navigator.clipboard.writeText(JSON.stringify(draft.captureReport)); notice('Capture report copied. You can paste it into our chat.'); }
  catch { notice(`Capture report: ${JSON.stringify(draft.captureReport)}`); }
});
void act(async () => {
  const state = await send('STATE'); session(state.email); renderDraft(state.draft);
  const { signupEmail } = await chrome.storage.session.get('signupEmail');
  if (!state.email && signupEmail) {
    $('#email').value = signupEmail;
    signupStep(true);
    notice('Re-enter your password and the six-digit code from your email.');
  }
  if (state.recentDuplicate) duplicateNotice();
});
