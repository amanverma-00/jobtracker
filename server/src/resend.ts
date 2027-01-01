import type { ReminderEmail } from './reminders.js';

export async function sendResendEmail(
  apiKey: string,
  from: string,
  email: ReminderEmail,
  fetchImpl: typeof fetch = fetch,
) {
  const response = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [email.to],
      subject: email.subject,
      text: email.text,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`Resend request failed (${response.status}): ${data?.message || data?.error || 'unknown error'}`);
  }
  return data;
}
