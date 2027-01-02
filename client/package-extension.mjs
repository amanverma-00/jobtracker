import { readFileSync, writeFileSync } from 'node:fs';
import { loadEnv } from 'vite';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const { VITE_API_URL } = loadEnv('production', process.cwd());
if (process.env.VERCEL && !VITE_API_URL) throw new Error('Set VITE_API_URL on Vercel');
const api = new URL(VITE_API_URL || 'http://localhost:8080');
if (process.env.VERCEL) {
  const { rewrites } = JSON.parse(readFileSync('vercel.json', 'utf8'));
  const route = rewrites.find(rule => rule.source === '/api/:path*');
  if (route?.destination !== api.origin + '/api/:path*')
    throw new Error('Match the API rewrite in vercel.json to VITE_API_URL before deploying.');
}
const local = !process.env.VERCEL && ['localhost', '127.0.0.1'].includes(api.hostname);
if ((!local && api.protocol !== 'https:') || api.href !== api.origin + '/') {
  throw new Error('VITE_API_URL must be an HTTPS origin without credentials or path');
}
const archive = 'public/trackit-linkedin.zip';
const bundle = process.argv.includes('--bundle');
const files = bundle
  ? Object.fromEntries(['background.js','manifest.json','linkedin.js','indeed.js','posting.js','naukri.js','wellfound.js','greenhouse.js','popup.js','popup.html','popup.css']
    .map(name => [name, readFileSync('../extension/' + name)]))
  : unzipSync(readFileSync(archive));
const manifest = JSON.parse(strFromU8(files['manifest.json']));
manifest.host_permissions = [api.origin + '/*', ...manifest.host_permissions.filter(pattern =>
  !pattern.startsWith('http://') && pattern !== 'https://jobtracker-1bk8.onrender.com/*')];
files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
files['config.js'] = strToU8(`export const API_URL = ${JSON.stringify(api.origin)};\n`);
writeFileSync(bundle ? archive : 'dist/trackit-linkedin.zip', zipSync(files));
