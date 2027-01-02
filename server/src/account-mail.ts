import { gmailSender } from "./gmail-api.js";
import { createGmailTransport, sendGmailEmail } from "./gmail.js";
import { sendResendEmail } from "./resend.js";
import type { ReminderEmail } from "./reminders.js";

export type AccountMail = (message: ReminderEmail) => Promise<void>;

export function accountMail(env: NodeJS.ProcessEnv): AccountMail | undefined {
  const api = gmailSender(env);
  if (api) return api;
  const { RESEND_API_KEY, RESEND_FROM, GMAIL_USER, GMAIL_APP_PASSWORD } = env;
  if (RESEND_API_KEY && RESEND_FROM)
    return async message => { await sendResendEmail(RESEND_API_KEY, RESEND_FROM, message); };
  if (GMAIL_USER && GMAIL_APP_PASSWORD) {
    const transport = createGmailTransport(GMAIL_USER, GMAIL_APP_PASSWORD);
    return async message => { await sendGmailEmail(transport, env.GMAIL_FROM || GMAIL_USER, message); };
  }
}
