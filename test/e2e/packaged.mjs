// Checks an installed or unpacked build: node test/e2e/packaged.mjs <path to the executable>
// The released app refuses the Node inspector, so it is driven through Chromium's own port instead.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { call, createVault, step } from './driver.mjs';

const exe = process.argv[2];
const port = await new Promise(r => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const env = { ...process.env, RMP_DATA_DIR: mkdtempSync(path.join(os.tmpdir(), 'rmp-pack-')) };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(exe, [`--remote-debugging-port=${port}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], { env, stdio: 'inherit' });
child.on('error', e => { console.log('FAIL start:', e.message); process.exit(1); });
let browser;
for (let i = 0; i < 60 && !browser; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); } catch { await new Promise(r => setTimeout(r, 500)); } }
if (!browser) { console.log('FAIL the app did not start'); child.kill(); process.exit(1); }
const ctx = browser.contexts()[0];
const page = ctx.pages()[0] ?? await ctx.waitForEvent('page');
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.waitForSelector('.gate form');
await step('create the vault', () => createVault(page));
await call(page, 'doc:settings', { lang: 'en' });
await step('local terminal (native module)', async () => {
  await page.locator('[aria-label="Local terminal"]').first().click();
  await page.waitForSelector('.tab .dot.open'); await page.waitForTimeout(2000);
  await page.keyboard.type('echo loc-ok'); await page.keyboard.press('Enter');
  await page.locator('.slot:not([hidden]) .xterm-rows', { hasText: /loc-ok[\s\S]*loc-ok/ }).waitFor();
});
await step('RDP engine loads (WebAssembly)', async () => {
  const base = { kind: 'connection', parentId: null, order: 0, updatedAt: 0, host: '127.0.0.1', credMode: 'own', username: 'u', domain: '', password: 'p', tags: [], notes: '', favorite: false, options: {} };
  await call(page, 'doc:saveItems', [{ ...base, id: 'r', name: 'Desk', protocol: 'rdp', port: 9 }]);
  await page.locator('.node', { hasText: 'Desk' }).dblclick();
  await page.locator('.slot:not([hidden]) .cover .why', { hasText: 'ECONNREFUSED' }).waitFor();
});
if (errors.length) { console.log('page errors:', errors); process.exitCode = 1; }
console.log(`version ${await call(page, 'app:version')}`);
child.kill();
process.exit();
