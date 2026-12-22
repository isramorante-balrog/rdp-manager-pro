// Shared helpers to launch the real app against a throwaway profile.
import { _electron } from 'playwright-core';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export async function launch(profile = mkdtempSync(path.join(os.tmpdir(), 'rmp-e2e-')), args = []) {
  const env = { ...process.env, RMP_DATA_DIR: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ args: [path.join(import.meta.dirname, '../..'), ...(process.platform === 'linux' ? ['--no-sandbox'] : []), ...args], env, ...(process.env.RMP_APP ? { executablePath: process.env.RMP_APP, args: process.platform === 'linux' ? ['--no-sandbox'] : [] } : {}) });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.waitForSelector('.gate form, .bar');
  return { app, page, errors, profile };
}
export async function createVault(page, pw = 'Maestra-123') {
  await page.locator('.opt input').nth(1).check();
  await page.locator('input[type=password]').nth(0).fill(pw);
  await page.locator('input[type=password]').nth(1).fill(pw);
  await page.locator('button.big').click();
  await page.waitForSelector('.bar');
}
export const call = (page, ch, ...a) => page.evaluate(async ([c, x]) => { const r = await window.bridge.call(c, ...x); if (!r.ok) throw new Error(r.error); return r.value; }, [ch, a]);
export const step = async (name, f) => { const t = Date.now(); try { await f(); console.log(`ok   ${name} (${Date.now() - t} ms)`); } catch (e) { console.log(`FAIL ${name}: ${e.message.split('\n').slice(0, 4).join(' | ')}`); process.exitCode = 1; } };
