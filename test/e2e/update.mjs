// A real update, from an older build to the current one, with a local server in place of GitHub:
//   node test/e2e/update.mjs <executable of the older build> <new installer>
// On Windows the installer opens the app again with the real profile, so run this only on a test machine.
import { chromium } from 'playwright-core';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { call, createVault, step } from './driver.mjs';

const [, , exe, file] = process.argv, version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const win = process.platform === 'win32';
if (win && !process.env.CI) { console.log('On Windows this only runs in CI'); process.exit(1); }
const sleep = n => new Promise(r => setTimeout(r, n));
const sum = createHash('sha256').update(readFileSync(file)).digest('hex'), name = path.basename(file);
let bad = true;
const server = http.createServer((q, r) => {
  if (q.url === '/latest') r.end(JSON.stringify({ tag_name: `v${version}`, body: '**Español**\n- Prueba\n\n**English**\n- **Test** update', assets: [{ name }, { name: 'SHA256SUMS.txt' }] }));
  else if (q.url?.endsWith('SHA256SUMS.txt')) r.end(`${bad ? 'f'.repeat(64) : sum}  ${name}\n`);
  else if (q.url?.endsWith(name)) { r.setHeader('content-length', statSync(file).size); createReadStream(file).pipe(r); }
  else { r.statusCode = 404; r.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const data = win ? path.join(process.env.APPDATA, 'RDP Manager Pro') : mkdtempSync(path.join(os.tmpdir(), 'rmp-upd-'));
mkdirSync(data, { recursive: true });
writeFileSync(path.join(data, 'browser.json'), JSON.stringify({ on: true, port: 7391, background: false, browsers: [] }));
const env = { ...process.env, RMP_UPDATE_URL: `http://127.0.0.1:${server.address().port}`, APPIMAGE_EXTRACT_AND_RUN: '1', ...(win ? {} : { RMP_DATA_DIR: data }) };
delete env.ELECTRON_RUN_AS_NODE;
// Every macOS build has a different signature, so the system asks a person before one reads the key another one saved.
// Nobody can answer here: start with no saved key, and keep the older build from saving one.
const mac = process.platform === 'darwin';
if (mac && process.env.CI) await new Promise(r => execFile('security', ['delete-generic-password', '-s', 'RDP Manager Pro Safe Storage'], r));
const child = spawn(exe, ['--remote-debugging-port=7392', ...(process.platform === 'linux' ? ['--no-sandbox'] : mac ? ['--use-mock-keychain'] : [])], { env, stdio: 'ignore', detached: true });
child.on('error', e => { console.log('FAIL start:', e.message); process.exit(1); });
let browser;
for (let i = 0; i < 80 && !browser; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:7392'); } catch { await sleep(500); } }
if (!browser) { console.log('FAIL the app did not start'); process.exit(1); }
const ctx = browser.contexts()[0], page = ctx.pages()[0] ?? await ctx.waitForEvent('page');
page.setDefaultTimeout(60000);
await page.waitForSelector('.gate form');
await createVault(page);
await call(page, 'doc:settings', { lang: 'en' });
const old = await call(page, 'app:version');
const served = async () => /data-version="([^"]+)"/.exec(await fetch('http://127.0.0.1:7391/').then(r => r.text(), () => ''))?.[1];
await step(`a notice appears by itself (${old} to ${version})`, async () => {
  if (old === version) throw new Error('the older build has the same version');
  await page.locator('.bar button', { hasText: 'Update' }).click();
  await page.locator('.dialog .notes', { hasText: '• Test update' }).waitFor();
  if (process.env.RMP_SHOT) await page.screenshot({ path: process.env.RMP_SHOT });
});
await step('a file with the wrong fingerprint is not installed', async () => {
  await page.locator('.dialog footer .primary').click();
  await page.locator('.dialog .paneerr', { hasText: 'fingerprint' }).waitFor();
  if (await served() !== old) throw new Error('something was installed');
});
await step('it installs and opens again by itself', async () => {
  bad = false;
  await page.locator('.dialog footer .primary').click();
  for (let i = 0; i < 180; i++) { if (await served() === version) return; await sleep(1000); }
  throw new Error(`still at ${await served() ?? 'nothing'}`);
});
await new Promise(r => win ? execFile('taskkill', ['/F', '/IM', 'RDP Manager Pro.exe'], r) : execFile('pkill', ['-x', process.platform === 'darwin' ? 'RDP Manager Pro' : 'rdp-manager-pro'], r));
process.exit();
