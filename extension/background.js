import { extractLinkedInJob } from './linkedin.js';
import { API_URL } from './config.js';

const API = API_URL.replace(/\/$/, '');
const initializeStorage = () => chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
chrome.runtime.onInstalled.addListener(() => { void initializeStorage(); });
chrome.runtime.onStartup.addListener(() => { void initializeStorage(); });

async function request(path, body, method = 'POST') {
  const { session } = await chrome.storage.local.get('session');
  let response;
  try {
    response = await fetch(`${API}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw new Error('Cannot reach Trackit. Start the backend on localhost:3002 and try again.'); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) await chrome.storage.local.remove('session');
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

function ensureComplete(job) {
  if (!job?.title?.trim() || !job?.company?.trim() || !job?.description?.trim()) {
    throw new Error('The job title, company, or description could not be captured. Reload the LinkedIn job and try again.');
  }
  if (/^(?:set alert for similar jobs|about the job|people you can reach out to)$/i.test(job.title.trim())
    || /\b(?:internship|intern|developer|engineer|designer|analyst|manager|architect|consultant|specialist)\b/i.test(job.location || '')) {
    throw new Error('LinkedIn mixed the job title and location. Reload the listing and capture again.');
  }
}

async function handle(message) {
  await initializeStorage();
  switch (message.type) {
    case 'STATE': {
      const { session, draft } = await chrome.storage.local.get(['session', 'draft']);
      return { email: session?.email || null, draft: draft || null };
    }
    case 'AUTH': {
      const session = await request(message.mode === 'register' ? '/api/auth/register' : '/api/auth/login', { email: message.email, password: message.password });
      await chrome.storage.local.set({ session });
      return { email: session.email };
    }
    case 'LOGOUT': {
      try { await request('/api/auth/logout', {}); }
      finally { await chrome.storage.local.remove(['session', 'draft']); }
      return {};
    }
    case 'CAPTURE': {
      await chrome.storage.local.remove('draft');
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !/^https:\/\/([a-z0-9-]+\.)?linkedin\.com\/jobs\//i.test(tab.url || '')) throw new Error('Open a LinkedIn job, then click Capture current job.');
      let result;
      try {
        [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractLinkedInJob });
      } catch (error) {
        throw new Error(`Could not read this LinkedIn job. ${error instanceof Error ? error.message : 'Reload the page and try again.'}`);
      }
      if (!result?.result) throw new Error('The page returned no job details. Reload it and try again.');
      if (result.result.captureError) throw new Error(result.result.captureError);
      const job = result.result;
      ensureComplete(job);
      const cleaned = await request('/api/description/clean', { description: job.description });
      if (!cleaned?.description?.trim()) throw new Error('The job description could not be cleaned. Try capturing again.');
      job.captureReport = { ...job.captureReport, rawDescriptionLength: job.description.length, descriptionLength: cleaned.description.length };
      job.captureReport.extensionVersion = chrome.runtime.getManifest().version;
      job.description = cleaned.description;
      await chrome.storage.local.set({ draft: job });
      return job;
    }
    case 'DRAFT':
      await chrome.storage.local.set({ draft: message.draft });
      return {};
    case 'SAVE': {
      ensureComplete(message.job);
      const cleaned = await request('/api/description/clean', { description: message.job.description });
      if (!cleaned?.description?.trim()) throw new Error('The job description could not be cleaned. Capture the job again.');
      const saved = await request('/api/applications', { ...message.job, description: cleaned.description });
      await chrome.storage.local.remove('draft');
      return saved;
    }
    case 'LIST': return request('/api/applications', undefined, 'GET');
    default: throw new Error('Unknown action.');
  }
}

let pending = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) return false;
  pending = pending.then(() => handle(message)).then((data) => { sendResponse({ ok: true, data }); }).catch((error) => { sendResponse({ ok: false, error: error.message }); });
  return true;
});
