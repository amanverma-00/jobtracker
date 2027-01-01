import nodemailer from 'nodemailer';
import type { ReminderEmail } from './reminders.js';

export function gmailSender(env: NodeJS.ProcessEnv, request: typeof fetch = fetch) {
  const { GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN, GMAIL_USER } = env;
  if (!GMAIL_CLIENT_ID && !GMAIL_CLIENT_SECRET && !GMAIL_REFRESH_TOKEN) return null;
  if (!GMAIL_CLIENT_ID || !GMAIL_CLIENT_SECRET || !GMAIL_REFRESH_TOKEN || !GMAIL_USER)
    throw new Error('Incomplete Gmail API configuration. Check Gmail OAuth credentials and GMAIL_USER.');
  const credentials = new URLSearchParams({
    client_id: GMAIL_CLIENT_ID, client_secret: GMAIL_CLIENT_SECRET,
    refresh_token: GMAIL_REFRESH_TOKEN, grant_type: 'refresh_token',
  });
  const mime = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  let token = '';
  let expires = 0;
  return async (email: ReminderEmail) => {
    const { message } = await mime.sendMail({ from: GMAIL_USER, ...email });
    const body = JSON.stringify({ raw: Buffer.from(message as Buffer).toString('base64url') });
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!token || Date.now() >= expires) {
        const auth = await request('https://oauth2.googleapis.com/token', {
          method: 'POST', body: credentials, signal: AbortSignal.timeout(15000),
        });
        const data = await auth.json();
        if (!auth.ok) throw new Error(`Gmail OAuth refresh failed (${auth.status}): ${data?.error || 'unknown error'}`);
        if (!data?.access_token) throw new Error('Missing Gmail access token');
        token = data.access_token;
        expires = Date.now() + (Number(data.expires_in || 0) - 60) * 1000;
      }
      const result = await request('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST', body, signal: AbortSignal.timeout(15000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      });
      if (result.status === 401 && !attempt) { token = ''; continue; }
      if (!result.ok) throw new Error(`Gmail send failed (${result.status})`);
      if (!(await result.json())?.id) throw new Error('Missing Gmail message ID');
      return;
    }
  };
}
