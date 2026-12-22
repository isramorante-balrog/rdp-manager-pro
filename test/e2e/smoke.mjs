// End to end check of the real app, on any system, against an SSH server started here.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { call, createVault, launch, step } from './driver.mjs';

const { Server, utils: { sftp: S } } = createRequire(import.meta.url)('ssh2');
const key = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }).privateKey;
const web = createServer((_q, r) => r.end('tunnel-ok'));
await new Promise(r => web.listen(0, '127.0.0.1', r));
const FILE = Buffer.from('contenido remoto ñ\n');
const ssh = new Server({ hostKeys: [key] }, c => {
  c.on('error', () => {});
  c.on('authentication', a => a.method === 'password' && a.username === 'demo' && a.password === 'Secreta-1' ? a.accept() : a.reject(['password']));
  c.on('session', acc => {
    const s = acc();
    s.on('pty', a => a?.()); s.on('window-change', a => a?.()); s.on('exec', (_a, rej) => rej());
    s.on('shell', a => { const ch = a(); ch.write('listo$ '); ch.on('data', d => { const t = d.toString().replace(/\r/g, '\r\n'); ch.write(t); if (/exit/.test(t)) ch.end(); }); });
    s.on('sftp', a => {
      const f = a(); let done = false; const attrs = { mode: 0o100644, uid: 0, gid: 0, size: FILE.length, atime: 1, mtime: 1 };
      f.on('REALPATH', (id, p) => f.name(id, [{ filename: p === '.' ? '/' : p, longname: '', attrs: {} }]));
      f.on('OPENDIR', id => { done = false; f.handle(id, Buffer.from('d')); });
      f.on('READDIR', id => { if (done) return f.status(id, S.STATUS_CODE.EOF); done = true; f.name(id, [{ filename: 'remoto.txt', longname: '-rw-r--r-- 1 demo demo', attrs }]); });
      f.on('OPEN', id => f.handle(id, Buffer.from('f'))); f.on('CLOSE', id => f.status(id, S.STATUS_CODE.OK));
      for (const e of ['STAT', 'LSTAT', 'FSTAT']) f.on(e, id => f.attrs(id, attrs));
      f.on('READ', (id, _h, at, n) => at >= FILE.length ? f.status(id, S.STATUS_CODE.EOF) : f.data(id, FILE.subarray(at, at + n)));
    });
  });
  c.on('tcpip', async (acc, _r, i) => { const ch = acc(); const n = (await import('node:net')).connect(i.destPort, i.destIP); n.on('error', () => ch.end()); ch.pipe(n).pipe(ch); });
});
await new Promise(r => ssh.listen(0, '127.0.0.1', r));
const port = ssh.address().port, dir = mkdtempSync(path.join(os.tmpdir(), 'rmp-files-'));

let { app, page, errors, profile } = await launch();
page.setDefaultTimeout(20000);
const X = a => page.locator(`[aria-label="${a}"]`).first();
await step('create the vault', () => createVault(page));
await call(page, 'doc:settings', { lang: 'en' });
await step('save a connection from the editor', async () => {
  await X('New connection').click();
  await page.locator('.protos button', { hasText: 'SSH' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Demo');
  await page.getByLabel('Server', { exact: true }).fill('127.0.0.1');
  await page.getByLabel('Port', { exact: true }).fill(String(port));
  await page.getByLabel('Username', { exact: true }).fill('demo');
  await page.locator('.dialog .secret input').fill('Secreta-1');
  await page.locator('.dialog footer button', { hasText: 'Save and connect' }).click();
});
const rows = () => page.locator('.slot:not([hidden]) .xterm-rows').first().innerText();
const seen = async re => { for (let i = 0; i < 80; i++) { if (re.test(await rows())) return; await page.waitForTimeout(100); } throw new Error(`${re} not in ${await rows()}`); };
await step('ask for the host key, sign in and type', async () => {
  await page.locator('.dialog button', { hasText: 'Trust and connect' }).click();
  await page.waitForSelector('.tab .dot.open'); await seen(/listo\$/);
  await page.keyboard.type('hola mundo'); await seen(/hola mundo/);
});
await step('download over SFTP', async () => {
  const id = (await call(page, 'doc:get')).items[0].id;
  await call(page, 'fs:open', 'e2e', id);
  await call(page, 'fs:transfer', 'e2e', 'down', [{ path: '/remoto.txt', dir: false }], dir);
  for (let i = 0; i < 50; i++) { try { if (readFileSync(path.join(dir, 'remoto.txt')).equals(FILE)) return; } catch { /* not yet */ } await page.waitForTimeout(100); }
  throw new Error('the file did not arrive');
});
await step('local tunnel', async () => {
  const id = (await call(page, 'doc:get')).items[0].id, p = 20000 + Math.floor(Math.random() * 20000);
  await call(page, 'doc:saveTunnel', { id: 't', updatedAt: 0, name: 't', connectionId: id, type: 'L', bindHost: '127.0.0.1', bindPort: p, destHost: '127.0.0.1', destPort: web.address().port, autoStart: false });
  await call(page, 'tunnel:start', 't');
  if (await (await fetch(`http://127.0.0.1:${p}/`)).text() !== 'tunnel-ok') throw new Error('no answer through the tunnel');
});
await step('local terminal', async () => { await X('Local terminal').click(); await page.waitForSelector('.tab:has-text("Local terminal") .dot.open'); await page.waitForTimeout(1500); await page.keyboard.type('echo loc-ok'); await page.keyboard.press('Enter'); await seen(/loc-ok/); });
await step('import a CSV', async () => {
  const f = path.join(dir, 'c.csv'); writeFileSync(f, 'name,host,protocol\nImportado,10.0.0.1,rdp\n');
  await app.evaluate(({ dialog }, p) => { dialog.showOpenDialog = async () => ({ filePaths: [p] }); }, f);
  await X('Import and export').click(); await page.locator('.dialog button', { hasText: 'Choose file' }).click();
  await page.locator('.result').waitFor(); await page.keyboard.press('Escape'); await page.locator('.dialog').waitFor({ state: 'detached' });
});
await step('the RDP engine loads and explains a closed port', async () => {
  await call(page, 'doc:saveItems', [{ ...(await call(page, 'doc:get')).items.find(i => i.name === 'Importado'), host: '127.0.0.1', port: 9, username: 'u', password: 'p', credMode: 'own' }]);
  await page.locator('.node', { hasText: 'Importado' }).dblclick();
  await page.locator('.slot:not([hidden]) .cover .why', { hasText: 'ECONNREFUSED' }).waitFor();
});
await app.close();
await step('reopen: locked, nothing readable, data intact', async () => {
  if (/Demo|demo|Secreta|Importado/.test(readFileSync(path.join(profile, 'vault.json'), 'utf8'))) throw new Error('the vault leaks data');
  ({ app, page } = await launch(profile));
  await page.locator('.gate input[type=password]').fill('Maestra-123'); await page.keyboard.press('Enter');
  await page.locator('.node', { hasText: 'Demo' }).waitFor();
  await app.close();
});
if (errors.length) { console.log('page errors:', errors); process.exitCode = 1; }
process.exit();
