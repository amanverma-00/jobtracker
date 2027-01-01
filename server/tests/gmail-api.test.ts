import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gmailSender } from '../src/gmail-api.js';

const env = { GMAIL_USER: 'sender@gmail.com', GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'secret', GMAIL_REFRESH_TOKEN: 'refresh' };
const email = { to: 'recipient@example.org', subject: 'Follow up', text: 'Test reminder' };

test('OAuth is optional but partial credentials fail closed', () => {
  assert.equal(gmailSender({}), null);
  assert.throws(() => gmailSender({ GMAIL_CLIENT_ID: 'id' }), /Incomplete/);
});

test('Gmail sends MIME to a different recipient, refreshes after 401 and reuses token', async () => {
  let tokens = 0;
  let sends = 0;
  const send = gmailSender(env, async (url, init) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      assert.equal((init?.body as URLSearchParams).get('refresh_token'), 'refresh');
      return Response.json({ access_token: 'token' + ++tokens, expires_in: 3600 });
    }
    assert.equal(url, 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer token' + tokens);
    const raw = Buffer.from(JSON.parse(String(init?.body)).raw, 'base64url').toString();
    assert.match(raw, /To: recipient@example.org/);
    assert.match(raw, /Test reminder/);
    return ++sends === 1 ? new Response(null, { status: 401 }) : Response.json({ id: 'accepted' });
  })!;
  await send(email);
  await send(email);
  assert.deepEqual([tokens, sends], [2, 3]);
});

test('OAuth and delivery errors propagate without leaking response data', async () => {
  for (const status of [400, 403, 429, 503]) {
    const send = gmailSender(env, async url => status !== 400 && String(url).endsWith('/token')
      ? Response.json({ access_token: 'token' }) : new Response('private', { status }))!;
    await assert.rejects(send(email), error => error instanceof Error && error.message.includes(String(status)) && !error.message.includes('private'));
  }
});
