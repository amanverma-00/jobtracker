import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envSchema } from '../src/configuration.js';

test('configuration accepts a PostgreSQL URL without an unused JWT secret', () => {
  assert.equal(envSchema.parse({ DATABASE_URL: 'postgresql://localhost/trackit' }).PORT, '3002');
});
test('configuration rejects invalid ports and non-PostgreSQL URLs', () => {
  for (const PORT of ['0', '-1', '65536', 'abc', '3000.5']) {
    assert.equal(envSchema.safeParse({ DATABASE_URL: 'postgres://localhost/test', PORT }).success, false);
  }
  assert.equal(envSchema.safeParse({ DATABASE_URL: 'https://example.com' }).success, false);
  assert.equal(envSchema.safeParse({ DATABASE_URL: 'not-a-url' }).success, false);
});
