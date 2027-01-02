import { extractGreenhouseJob } from './greenhouse.js';
import { extractWellfoundJob } from './wellfound.js';
import { extractNaukriJob } from './naukri.js';
import { readPosting } from './posting.js';
import { extractIndeedJob } from './indeed.js';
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
  } catch { throw new Error(`Cannot reach Trackit at ${API}. Start the dashboard and try again.`); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) await chrome.storage.local.remove('session');
  if (!response.ok) throw new Error([data.error || `Request failed (${response.status}).`,
    ...(Array.isArray(data.fields) && data.fields.length ? [`Invalid fields: ${data.fields.join(', ')}`] : [])].join(' '));
  return data;
}

const sites = [
  { key: 'greenhouse', name: 'Greenhouse', pattern: /^https:\/\/(?:my|(?:boards|job-boards)(?:\.eu)?)\.greenhouse\.io\//i, extract: extractGreenhouseJob, metadata: true },
  { key: 'wellfound', name: 'Wellfound', pattern: /^https:\/\/(?:www\.)?wellfound\.com\//i, extract: extractWellfoundJob, metadata: true },
  { key: 'linkedin', name: 'LinkedIn', pattern: /^https:\/\/([a-z0-9-]+\.)?linkedin\.com\/jobs\//i, extract: extractLinkedInJob },
  { key: 'indeed', name: 'Indeed', pattern: /^https:\/\/(?:www\.|in\.)?indeed\.com\//i, extract: extractIndeedJob },
  { key: 'naukri', name: 'Naukri', pattern: /^https:\/\/(?:www\.)?naukri\.com\//i, extract: extractNaukriJob, metadata: true },
];

function ensureComplete(job) {
  if (job?.sourceWebsite && job.sourceWebsite !== 'linkedin') {
    if (!job.title?.trim() || !job.description?.trim()) throw new Error('Open the full listing and capture it again.');
    return;
  }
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
      const { session, draft, duplicateAt } = await chrome.storage.local.get(['session', 'draft', 'duplicateAt']);
      if (draft?.sourceWebsite === 'naukri') {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const id = tab?.url?.match(/^https:\/\/(?:www\.)?naukri\.com\/job-listings-[^?#]+-(\d{12})\/?(?:[?#]|$)/i)?.[1];
        if (id && id !== draft.externalId) return { email: session?.email || null, draft: null };
      }
      return { email: session?.email || null, draft: draft || null,
        recentDuplicate: !!session && !draft && Date.now() - duplicateAt < 60000 };
    }
    case 'SIGNUP_CODE': return request('/api/auth/signup-code', { email: message.email });
    case 'AUTH': {
      const session = await request(message.mode === 'register' ? '/api/auth/register' : '/api/auth/login', { email: message.email, password: message.password, code: message.code });
      await chrome.storage.local.set({ session, duplicateAt: 0 });
      return { email: session.email };
    }
    case 'LOGOUT': {
      try { await request('/api/auth/logout', {}); }
      finally { await chrome.storage.local.remove(['session', 'draft', 'duplicateAt']); }
      return {};
    }
    case 'CAPTURE': {
      await chrome.storage.local.remove(['draft', 'duplicateAt']);
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const site = sites.find(entry => entry.pattern.test(tab?.url || ''));
      if (!tab?.id || !site) throw new Error('Open a job on ' + sites.map(s => s.name).join(', ') + ' and capture again.');
      let result;
      try {
        const target = { tabId: tab.id };
        const args = [];
        if (site.metadata) {
          const [meta] = await chrome.scripting.executeScript({ target, func: readPosting });
          args.push(tab.url, meta?.result || {});
        }
        [result] = await chrome.scripting.executeScript({ target, func: site.extract, args });
        if (site.key === 'greenhouse' && result?.result?.greenhouseFrame) {
          const frameUrl = result.result.greenhouseFrame;
          const frames = await chrome.scripting.executeScript({
            target: { tabId: tab.id, allFrames: true }, func: extractGreenhouseJob, args: [frameUrl],
          });
          const matches = frames.filter(f => f.frameId !== 0 && f.result?.sourceWebsite === 'greenhouse');
          if (matches.length !== 1 || (await chrome.tabs.get(tab.id)).url !== tab.url)
            return Promise.reject(new Error('Open the embedded Greenhouse listing in its own tab and capture again.'));
          result = matches[0];
        }
      } catch (error) {
        throw new Error('Reload the ' + site.name + ' listing and capture it again.');
      }
      if (!result?.result) throw new Error('The page returned no job details. Reload it and try again.');
      if (result.result.captureError) throw new Error(result.result.captureError);
      const job = result.result;
      if (site.key !== (job.sourceWebsite || 'linkedin')) throw new Error('The listing changed. Capture it again.');
      ensureComplete(job);
      const cleaned = site.key !== 'linkedin' ? job : await request('/api/description/clean', { description: job.description });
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
      const cleaned = (message.job.sourceWebsite || 'linkedin') !== 'linkedin' ? message.job : await request('/api/description/clean', { description: message.job.description });
      if (!cleaned?.description?.trim()) throw new Error('The job description could not be cleaned. Capture the job again.');
      const saved = await request('/api/applications', { ...message.job, description: cleaned.description });
      await chrome.storage.local.set({ draft: null, duplicateAt: saved.duplicate ? Date.now() : 0 });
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
