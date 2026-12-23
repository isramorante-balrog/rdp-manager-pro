// The interface in a real browser: access control, sessions, files, and moving back and forth.
import { chromium } from 'playwright-core';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { call, createVault, launch, step } from './driver.mjs';
import { ssh } from './server.mjs';

const { app, page, errors } = await launch();
page.setDefaultTimeout(20000);
const X = (p, a) => p.locator(`[aria-label="${a}"]`).first();
await createVault(page);
await call(page, 'doc:settings', { lang: 'en', hostKeyPolicy: 'accept-new' });
const base = { kind: 'connection', parentId: null, order: 0, updatedAt: 0, host: '127.0.0.1', port: ssh.address().port, credMode: 'own', username: 'demo', domain: '', password: 'Secreta-1', tags: [], notes: '', favorite: false, options: {} };
await call(page, 'doc:saveItems', [{ ...base, id: 's', name: 'Shell', protocol: 'ssh' }, { ...base, id: 'f', name: 'Files', protocol: 'sftp' }, { ...base, id: 'r', name: 'Desk', protocol: 'rdp', port: 9 }]);
// The address is caught here instead of opening the browser of whoever runs the test.
await app.evaluate(({ shell }) => { shell.openExternal = async u => { globalThis.opened = u; }; });

const chrome = await chromium.launch(process.env.RMP_CHROME ? { executablePath: process.env.RMP_CHROME, args: ['--no-sandbox'] } : { channel: 'chrome' });
const ctx = await chrome.newContext({ locale: 'en-US', acceptDownloads: true });
const watch = p => { p.setDefaultTimeout(20000); p.on('pageerror', e => errors.push(`browser: ${e}`)); p.on('console', m => { if (m.type() === 'error' && !/ERR_CONNECTION_REFUSED|WebSocket connection/.test(m.text())) errors.push(`browser: ${m.text()}`); }); return p; };
const seen = async (p, re) => { const r = p.locator('.slot:not([hidden]) .xterm-rows').first(); for (let i = 0; i < 80; i++) { if (re.test(await r.innerText())) return; await p.waitForTimeout(100); } throw new Error(`${re} not in ${await r.innerText()}`); };
let web, url, b;

await step('the button moves the open session to the browser', async () => {
  await page.locator('.node', { hasText: 'Shell' }).dblclick();
  await page.waitForSelector('.tab .dot.open');
  await page.locator('.bar .swap').click();
  await page.locator('.dialog footer .primary').click();
  await page.locator('.tab').waitFor({ state: 'detached' });
  url = await app.evaluate(() => globalThis.opened);
  web = new URL(url).origin;
  b = watch(await ctx.newPage());
  await b.goto(url);
  await b.waitForSelector('.tab:has-text("Shell") .dot.open');
  await seen(b, /listo\$/); await b.locator('.xterm').first().click(); await b.keyboard.type('desde el navegador'); await seen(b, /desde el navegador/);
  if (b.url().includes('code=')) throw new Error('the code stayed in the address');
});
await step('the code works only once and other browsers are kept out', async () => {
  const other = await chrome.newContext({ locale: 'en-US' }), p = await other.newPage();
  await p.goto(url); await p.locator('.access', { hasText: 'no access yet' }).waitFor();
  if (await p.locator('.node').count()) throw new Error('connections visible without access');
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async o => { globalThis.asked = o.detail; return { response: 0 }; }; });
  await p.locator('.access button').click(); await p.locator('.access', { hasText: 'not approved' }).waitFor();
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async o => { globalThis.asked = o.detail; await new Promise(r => setTimeout(r, 700)); return { response: 1 }; }; });
  await p.locator('.access button').click(); const pin = await p.locator('.access b').innerText();
  await p.locator('.node', { hasText: 'Shell' }).waitFor();
  if (!(await app.evaluate(() => globalThis.asked)).includes(pin)) throw new Error('the numbers do not match');
  await other.close();
});
await step('foreign sites and names are refused', async () => {
  const get = (headers, p = '/') => new Promise((ok, no) => http.get(`${web}${p}`, { headers }, r => { r.resume(); ok(r.statusCode); }).on('error', no));
  if (await get({ host: 'evil.test' }) !== 403) throw new Error('DNS rebinding');
  if (await get({}, '/..%2f..%2fpackage.json') !== 404) throw new Error('path traversal');
  const up = origin => new Promise(ok => { const q = http.get(`${web}/ws`, { headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': 13, 'sec-websocket-key': 'AAAAAAAAAAAAAAAAAAAAAA==', origin } }); q.on('upgrade', (_r, s) => { s.destroy(); ok(true); }); q.on('error', () => ok(false)); q.on('response', () => ok(false)); });
  if (await up('https://evil.test')) throw new Error('foreign origin accepted');
  if (!await up(web)) throw new Error('own origin refused');
});
await step('a reload brings the session back', async () => {
  b.on('dialog', d => d.accept());
  await b.reload(); await b.waitForSelector('.tab:has-text("Shell") .dot.open');
});
await step('the bare address opens directly', async () => {
  const p = watch(await ctx.newPage()); await p.goto(web.replace('127.0.0.1', 'localhost'));
  await p.locator('.node', { hasText: 'Shell' }).waitFor(); await p.close();
});
await step('files: list, and an RDP error', async () => {
  await b.locator('.node', { hasText: 'Files' }).dblclick(); await b.locator('.frow', { hasText: 'remoto.txt' }).waitFor();
  await b.locator('.node', { hasText: 'Desk' }).dblclick(); await b.locator('.slot:not([hidden]) .cover .why', { hasText: 'ECONNREFUSED' }).waitFor();
});
await step('import and download a backup', async () => {
  const f = path.join(mkdtempSync(path.join(os.tmpdir(), 'rmp-b-')), 'c.csv'); writeFileSync(f, 'name,host,protocol\nImportado,10.0.0.1,rdp\n');
  await X(b, 'Import and export').click();
  const [c] = await Promise.all([b.waitForEvent('filechooser'), b.locator('.dialog button', { hasText: 'Choose file' }).click()]); await c.setFiles(f);
  await b.locator('.result').waitFor(); await b.locator('.dialog input[type=password]').last().fill('respaldo-1');
  const [d] = await Promise.all([b.waitForEvent('download'), b.locator('.dialog button', { hasText: 'Save' }).first().click()]);
  if (!readFileSync(await d.path(), 'utf8').includes('rdp-manager-pro-backup')) throw new Error('not a backup');
  await b.keyboard.press('Escape');
});
await step('back to the app with its sessions', async () => {
  await b.locator('.bar .swap').click(); await b.locator('.dialog footer .primary').click();
  await page.waitForSelector('.tab:has-text("Shell") .dot.open');
});
await step('turning access off closes the browser', async () => {
  await call(page, 'web:off'); await b.locator('.access', { hasText: 'turned off' }).waitFor();
  if (await fetch(web).then(() => 1, () => 0)) throw new Error('still answering');
});
await chrome.close();
await app.close();
if (errors.length) { console.log('page errors:', errors); process.exitCode = 1; }
process.exit();
