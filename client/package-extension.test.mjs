import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { strFromU8, unzipSync } from 'fflate';

test('dashboard download matches its API and includes the job extractors', () => {
  const api = 'https://jobtracker-1bk8.onrender.com';
  const run = (url) => spawnSync(process.execPath, ['package-extension.mjs'], {
    env: { ...process.env, VERCEL: '1', VITE_API_URL: url }
  });
  const original = readFileSync('dist/trackit-linkedin.zip');
  try {
    for (const invalid of ['', 'http://localhost:8080', api + '/api', 'https://different.example']) {
      assert.equal(run(invalid).status, 1);
    }
    assert.equal(run(api + '/').status, 0);
    const zip = unzipSync(readFileSync('dist/trackit-linkedin.zip'));
    assert.equal(strFromU8(zip['config.js']), `export const API_URL = "${api}";\n`);
    assert.deepEqual(JSON.parse(strFromU8(zip['manifest.json'])).host_permissions,
      [api + '/*', 'https://www.linkedin.com/*', 'https://www.indeed.com/*', 'https://in.indeed.com/*', 'https://www.naukri.com/*', 'https://wellfound.com/*',
        'https://my.greenhouse.io/*',
        'https://job-boards.greenhouse.io/*', 'https://job-boards.eu.greenhouse.io/*',
        'https://boards.greenhouse.io/*', 'https://boards.eu.greenhouse.io/*']);
    assert.ok(zip['greenhouse.js']);
    assert.ok(zip['posting.js'] && zip['naukri.js'] && zip['wellfound.js']);
    assert.ok(zip['background.js'] && zip['linkedin.js'] && zip['indeed.js'] && zip['popup.html']);
  } finally {
    writeFileSync('dist/trackit-linkedin.zip', original);
  }
});
