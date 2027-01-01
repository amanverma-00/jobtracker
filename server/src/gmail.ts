import nodemailer from 'nodemailer';
import type { SentMessageInfo, Transporter } from 'nodemailer';
import type { ReminderEmail } from './reminders.js';

export function createGmailTransport(user: string, appPassword: string): Transporter {
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass: appPassword },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 15_000,
  });
}

export async function sendGmailEmail(
  transport: Pick<Transporter, 'sendMail'>,
  from: string,
  email: ReminderEmail,
): Promise<SentMessageInfo> {
  return transport.sendMail({ from, to: email.to, subject: email.subject, text: email.text });
}
