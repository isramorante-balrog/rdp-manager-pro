import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net as enet, nativeImage, powerMonitor, protocol, safeStorage, session, shell, Tray, type WebContents } from 'electron';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import { promises as fs, readFileSync, watchFile, writeFileSync, unwatchFile } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { newItem, parseQuick, uid, type Doc, type Handoff, type Item, type PromptReq, type PromptRes, type Rpc, type VaultStatus } from '../shared/types.ts';
import { emit, errText, type Ctx, type Peer } from './context.ts';
import { Files } from './files.ts';
import { Gateway } from './gateway.ts';
import { detect, fromSshConfig, toCsv, toRdpFile } from './importers.ts';
import { redact, resolveCreds } from './resolve.ts';
import { askCreds, Cancelled, tcpConnect } from './ssh.ts';
import { localItem, Terminals } from './terminals.ts';
import { Tunnels } from './tunnels.ts';
import { Updates } from './updates.ts';
import { BrowserPeer, Web } from './web.ts';
import { exportBackup, importBackup, Vault } from './vault.ts';

if (process.env.RMP_DATA_DIR) app.setPath('userData', process.env.RMP_DATA_DIR);
// The app only talks to the servers you add: no Chromium component or dictionary downloads.
for (const f of ['disable-component-update', 'disable-background-networking', 'no-pings']) app.commandLine.appendSwitch(f);
app.on('session-created', s => { s.setSpellCheckerLanguages([]); s.setSpellCheckerEnabled(false); });
app.setAppUserModelId('com.rdpmanagerpro.app');
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
if (!app.requestSingleInstanceLock()) app.exit(0);

const pointer = () => path.join(app.getPath('userData'), 'location.json');
const defaultVault = () => path.join(app.getPath('userData'), 'vault.json');
function vaultPath(): string { try { return (JSON.parse(readFileSync(pointer(), 'utf8')) as { path: string }).path || defaultVault(); } catch { return defaultVault(); } }

const osAvailable = () => { try { return safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'); } catch { return false; } };
const vault = new Vault(vaultPath(), {
  available: osAvailable,
  protect: b => safeStorage.encryptString(b.toString('base64')),
  unprotect: b => Buffer.from(safeStorage.decryptString(b), 'base64'),
});

const windows = new Set<BrowserWindow>();
const peers = (): Peer[] => [...[...windows].filter(w => !w.isDestroyed()).map(w => w.webContents), ...web.peers];
const need = (): Doc => { if (!vault.doc) throw new Error('The vault is locked'); return vault.doc; };
const find = (id: string): Item => { const i = need().items.find(x => x.id === id) ?? temp.get(id); if (!i) throw new Error('The connection no longer exists'); return i; };
/** Quick connections and local terminals that were never saved. */
const temp = new Map<string, Item>();

const prompts = new Map<string, { done: (r: PromptRes) => void; to: Peer }>();
const ctx: Ctx = {
  doc: need,
  settings: () => need().settings,
  prompt: (to: Peer, req: PromptReq) => new Promise(ok => {
    if (to.isDestroyed()) return ok(null);
    const id = uid();
    prompts.set(id, { done: ok, to });
    emit(to, 'prompt', id, req);
  }),
  remember: async (key, fingerprint, kind) => { need().knownHosts[key] = { fingerprint, kind, addedAt: Date.now() }; await commit(); },
  logDir: () => path.join(app.getPath('documents'), 'RDP Manager Pro', 'logs'),
};
const terms = new Terminals(ctx), files = new Files(ctx), gateway = new Gateway(ctx), tunnels = new Tunnels(ctx, peers);

/** Saves and tells every window about the new state. */
async function commit(): Promise<Doc> {
  await vault.save();
  const d = redact(need());
  for (const p of peers()) emit(p, 'doc', d);
  return d;
}
function track(item: Item, ok: boolean, detail?: string): void {
  if (!vault.doc) return;
  const d = vault.doc;
  d.history.unshift({ at: Date.now(), itemId: item.id, name: item.name, protocol: item.protocol, host: item.host, ok, detail });
  d.history.length = Math.min(d.history.length, 500);
  const saved = d.items.find(i => i.id === item.id);
  if (saved && ok) saved.lastUsed = Date.now();
  void commit().catch(() => {});
}
async function tracked<T>(item: Item, f: () => Promise<T>): Promise<T> {
  try { const r = await f(); track(item, true); return r; }
  catch (e) { if (!(e instanceof Cancelled)) track(item, false, errText(e)); throw e; }
}

let idle: NodeJS.Timeout | undefined;
async function lock(): Promise<void> {
  clearInterval(idle);
  unwatchFile(vault.file);
  terms.closeAll(); files.closeAll(); tunnels.stopAll(); gateway.closeAll();
  for (const p of prompts.values()) p.done(null);
  prompts.clear(); temp.clear();
  await vault.lock();
  for (const p of peers()) emit(p, 'locked');
}
function opened(peer: Peer): Doc {
  const d = need();
  watchFile(vault.file, { interval: 3000 }, () => {
    void vault.refresh().then(ch => { if (ch) { const r = redact(need()); for (const p of peers()) emit(p, 'doc', r); } }).catch(() => {});
  });
  clearInterval(idle);
  idle = setInterval(() => { const m = vault.doc?.settings.autoLockMinutes ?? 0; if (m > 0 && vault.mode === 'password' && powerMonitor.getSystemIdleTime() >= m * 60) void lock(); }, 15000);
  updates.start();
  for (const t of d.tunnels) if (t.autoStart) void tunnels.start(peer, t).catch(() => {});
  for (const p of peers()) if (p !== peer) emit(p, 'doc', redact(d));
  return redact(d);
}

const status = async (): Promise<VaultStatus> => {
  const p = await vault.peek();
  return { state: vault.doc ? 'open' : p.exists ? 'locked' : 'new', mode: p.mode, osAvailable: osAvailable(), path: vault.file };
};

const handlers = new Map<string, (peer: Peer, ...a: never[]) => unknown>();
function handle<K extends keyof Rpc>(ch: K, f: (peer: Peer, ...a: Parameters<Rpc[K]>) => Promise<ReturnType<Rpc[K]>> | ReturnType<Rpc[K]>): void {
  handlers.set(ch, f as never);
  ipcMain.handle(ch, async (e, ...a) => {
    if (!e.senderFrame || e.senderFrame !== e.sender.mainFrame || !e.senderFrame.url.startsWith('app://main/')) throw new Error('Forbidden');
    // Electron adds noise to thrown errors, so they travel as plain data.
    try { return { ok: true, value: await f(e.sender, ...a as Parameters<Rpc[K]>) }; } catch (err) { return { ok: false, error: errText(err) }; }
  });
}

/** Puts back the secrets the UI never had. Undefined means "not touched", an empty text means "remove". */
const keep = <T extends { password?: string }>(next: T, old: T | undefined): T => ({ ...next, password: next.password === undefined ? old?.password : next.password });

/** File dialogs belong to a window. A browser picks and downloads files by itself. */
const winOf = (p: Peer) => { const w = p instanceof BrowserPeer ? null : BrowserWindow.fromWebContents(p as WebContents); if (!w) throw new Error('Do this in the app window'); return w; };
async function saveAs(p: Peer, name: string, data: string | Uint8Array): Promise<string | null> {
  if (p instanceof BrowserPeer) { p.send('download', name, typeof data === 'string' ? new TextEncoder().encode(data) : data); return name; }
  const r = await dialog.showSaveDialog(winOf(p), { defaultPath: name });
  if (!r.filePath) return null;
  await fs.writeFile(r.filePath, data, { mode: 0o600 });
  return r.filePath;
}


function wire(): void {
  handle('vault:status', status);
  handle('vault:create', async (p, mode, pw) => { await vault.create(mode, pw); return opened(p); });
  handle('vault:unlock', async (p, pw) => { if (!vault.doc) await vault.unlock(pw); return opened(p); });
  handle('vault:lock', lock);
  handle('vault:changePassword', async (_p, mode, cur, next) => {
    need();
    if (vault.mode === 'password' && !await vault.verify(cur)) throw new Error('WRONG_PASSWORD');
    await vault.rewrap(mode, next);
  });
  handle('vault:move', async (p, how) => {
    if (how === 'default') { await lock(); vault.file = defaultVault(); await fs.rm(pointer(), { force: true }); return status(); }
    if (how === 'open') {
      const r = await dialog.showOpenDialog(winOf(p), { filters: [{ name: 'Vault', extensions: ['json'] }], properties: ['openFile'] });
      if (!r.filePaths[0]) return null;
      await new Vault(r.filePaths[0], { available: () => false, protect: b => b, unprotect: b => b }).peek();
      await lock(); vault.file = r.filePaths[0];
    } else {
      need();
      if (vault.mode === 'os') throw new Error('Set a master password first: a vault tied to this computer cannot be opened on another one.');
      const r = await dialog.showSaveDialog(winOf(p), { defaultPath: 'rdp-manager-pro-vault.json' });
      if (!r.filePath) return null;
      await vault.save();
      await fs.copyFile(vault.file, r.filePath);
      await lock(); vault.file = r.filePath;
    }
    writeFileSync(pointer(), JSON.stringify({ path: vault.file }));
    return status();
  });

  handle('doc:get', () => redact(need()));
  handle('doc:saveItems', (_p, items) => {
    const d = need(), now = Date.now();
    for (const { hasPassword: _h, ...raw } of items) {
      const at = d.items.findIndex(x => x.id === raw.id);
      const next = { ...keep(raw as Item, at < 0 ? temp.get(raw.id) : d.items[at]), updatedAt: now };
      if (at < 0) d.items.push(next); else d.items[at] = next;
      temp.delete(raw.id);
    }
    // A folder can never end up inside itself.
    for (const i of d.items) { const seen = new Set<string>(); for (let c: Item | undefined = i; c; c = d.items.find(x => x.id === c!.parentId)) { if (seen.has(c.id)) { i.parentId = null; break; } seen.add(c.id); } }
    return commit();
  });
  handle('doc:deleteItems', (_p, ids) => {
    const d = need(), dead = new Set(ids), now = Date.now();
    for (let n = -1; n !== dead.size;) { n = dead.size; for (const i of d.items) if (i.parentId && dead.has(i.parentId)) dead.add(i.id); }
    for (const id of dead) d.deleted[id] = now;
    d.items = d.items.filter(i => !dead.has(i.id));
    for (const t of d.tunnels.filter(x => dead.has(x.connectionId))) { tunnels.stop(t.id); d.deleted[t.id] = now; }
    d.tunnels = d.tunnels.filter(t => !dead.has(t.connectionId));
    return commit();
  });
  handle('doc:saveCredential', (_p, { hasPassword: _h, hasKey: _k, ...c }) => {
    const d = need(), at = d.credentials.findIndex(x => x.id === c.id), old = d.credentials[at];
    const next = { ...keep(c, old), privateKey: c.privateKey ?? old?.privateKey, passphrase: c.passphrase ?? old?.passphrase, updatedAt: Date.now() };
    if (at < 0) d.credentials.push(next); else d.credentials[at] = next;
    return commit();
  });
  const put = <T extends { id: string; updatedAt: number }>(l: T[], v: T) => { const n = { ...v, updatedAt: Date.now() }, at = l.findIndex(x => x.id === v.id); if (at < 0) l.push(n); else l[at] = n; return commit(); };
  handle('doc:saveSnippet', (_p, s) => put(need().snippets, s));
  handle('doc:saveTunnel', (_p, t) => { tunnels.stop(t.id); return put(need().tunnels, t); });
  handle('doc:remove', (_p, kind, id) => {
    const d = need();
    if (!['credentials', 'snippets', 'tunnels'].includes(kind)) throw new Error('Unknown kind');
    if (kind === 'tunnels') tunnels.stop(id);
    (d[kind] as { id: string }[]) = (d[kind] as { id: string }[]).filter(x => x.id !== id);
    d.deleted[id] = Date.now();
    return commit();
  });
  handle('doc:settings', (_p, s) => { const d = need(); d.settings = { ...d.settings, ...s }; d.settingsAt = Date.now(); return commit(); });
  handle('doc:forgetHost', (_p, k) => { delete need().knownHosts[k]; return commit(); });
  handle('doc:clearHistory', () => { need().history = []; return commit(); });
  handle('secret:reveal', (_p, kind, id) => (kind === 'item' ? find(id).password : need().credentials.find(c => c.id === id)?.password) ?? '');

  handle('term:open', async (p, sid, id, c, r) => { const i = id === 'local' ? localItem() : find(id); if (id === 'local') await terms.open(p, sid, i, c, r); else await tracked(i, () => terms.open(p, sid, i, c, r)); });
  handle('term:write', (_p, sid, d) => terms.write(sid, d));
  handle('term:resize', (_p, sid, c, r) => terms.resize(sid, c, r));
  handle('term:ack', (_p, sid, n) => terms.ack(sid, n));
  handle('term:close', (_p, sid) => terms.close(sid));
  handle('term:log', (_p, sid, on) => terms.log(sid, on));

  handle('desk:open', async (p, _sid, id) => {
    const i = find(id);
    const c = await askCreds(ctx, p, i, resolveCreds(need(), i));
    if (!c) throw new Cancelled();
    return { url: gateway.ticket(p, i), username: c.username, domain: c.domain, password: c.password, host: i.host, port: i.port };
  });
  handle('desk:result', (_p, id, ok, detail) => {
    const i = need().items.find(x => x.id === id) ?? temp.get(id);
    const why = detail?.startsWith('ws://') ? gateway.takeError(detail) : detail;
    if (detail?.startsWith('ws://') && !why) return; // the bridge saw nothing wrong; the engine reports next
    if (i && why !== 'CANCELLED') track(i, ok, why);
    if (why && !ok) throw new Error(why);
  });
  handle('desk:native', async (_p, id) => {
    const i = find(id);
    const c = resolveCreds(need(), i);
    if (i.jumpId) throw new Error('The native client cannot use the SSH jump host. Create a tunnel and connect to it instead.');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rmp-'));
    const f = path.join(dir, 'connection.rdp');
    await fs.writeFile(f, toRdpFile(i, c.username, c.domain), { mode: 0o600 });
    setTimeout(() => void fs.rm(dir, { recursive: true, force: true }), 60000);
    if (process.platform === 'win32') { spawn('mstsc.exe', [f], { detached: true, stdio: 'ignore' }).unref(); return 'mstsc'; }
    if (process.platform === 'darwin') { const e = await shell.openPath(f); if (e) throw new Error('Install "Windows App" from the App Store to use the native client.'); return 'Windows App'; }
    for (const bin of ['xfreerdp3', 'xfreerdp']) {
      const ok = await new Promise<boolean>(res => { const k = spawn(bin, [f, '/dynamic-resolution', '+clipboard', '/sound'], { detached: true, stdio: 'ignore' }); k.once('error', () => res(false)); k.once('spawn', () => { k.unref(); res(true); }); });
      if (ok) return bin;
    }
    throw new Error('Install FreeRDP (xfreerdp) to use the native client.');
  });

  handle('fs:open', async (p, sid, id) => { const i = find(id); const as = i.protocol === 'ssh' ? { ...i, protocol: 'sftp' as const } : i; return tracked(as, () => files.open(p, sid, as)); });
  handle('fs:close', (_p, sid) => files.close(sid));
  handle('fs:list', (_p, sid, side, q) => files.list(sid, side, q));
  handle('fs:mkdir', (_p, sid, side, q) => files.mkdir(sid, side, q));
  handle('fs:rename', (_p, sid, side, a, b) => files.rename(sid, side, a, b));
  handle('fs:delete', (_p, sid, side, q, dir) => files.delete(sid, side, q, dir));
  handle('fs:chmod', (_p, sid, q, m) => files.chmod(sid, q, m));
  handle('fs:read', (_p, sid, side, q) => files.read(sid, side, q));
  handle('fs:write', (_p, sid, side, q, t) => files.write(sid, side, q, t));
  handle('fs:transfer', (_p, sid, dir, src, dest) => files.transfer(sid, dir, src, dest));
  handle('fs:cancel', (_p, id) => files.cancel(id));

  handle('tunnel:start', (p, id) => { const t = need().tunnels.find(x => x.id === id); if (!t) throw new Error('The tunnel no longer exists'); return tunnels.start(p, t); });
  handle('tunnel:stop', (_p, id) => tunnels.stop(id));
  handle('tunnel:states', () => tunnels.states());

  handle('net:probe', async (_p, ids) => {
    const out: Record<string, number> = {};
    const list = [...ids];
    // -1 is down and -2 cannot be known from here because it sits behind a jump host.
    await Promise.all(Array.from({ length: 24 }, async () => {
      for (let id = list.pop(); id; id = list.pop()) {
        const i = need().items.find(x => x.id === id);
        if (!i || !i.host || i.protocol === 'local') continue;
        if (i.jumpId) { out[id] = -2; continue; }
        const t = performance.now();
        out[id] = await tcpConnect(i.host, i.port, 3000).then(s => { s.destroy(); return Math.max(1, Math.round(performance.now() - t)); }, () => -1);
      }
    }));
    return out;
  });
  handle('net:wake', async (_p, id) => {
    const i = find(id);
    const hex = (i.mac ?? '').replace(/[^0-9a-f]/gi, '');
    if (hex.length !== 12) throw new Error('This connection has no valid MAC address');
    const pkt = Buffer.concat([Buffer.alloc(6, 255), ...Array.from({ length: 16 }, () => Buffer.from(hex, 'hex'))]);
    const targets = new Set(['255.255.255.255']);
    for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === 'IPv4' && !a.internal) targets.add(a.address.split('.').map((o, k) => Number(o) | (~Number(a.netmask.split('.')[k]) & 255)).join('.'));
    const s = dgram.createSocket('udp4');
    try {
      await new Promise<void>((ok, no) => { s.once('error', no); s.bind(0, ok); });
      s.setBroadcast(true);
      const r = await Promise.allSettled([...targets].map(t => new Promise<void>((ok, no) => s.send(pkt, 9, t, e => e ? no(e) : ok()))));
      if (r.every(x => x.status === 'rejected')) throw new Error('The wake packet could not be sent on any network');
    } finally { s.close(); }
  });

  let pending: { name: string; text: string } | null = null;
  handle('io:import', async (p, pw, file) => {
    const read = (name: string, b: Buffer) => { pending = { name, text: b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le').replace(/^\uFEFF/, '') : b.toString('utf8') }; };
    if (file) read(path.basename(file.name), Buffer.from(file.data));
    else if (!pw || !pending) {
      const r = await dialog.showOpenDialog(winOf(p), { properties: ['openFile'], filters: [{ name: 'Connections', extensions: ['xml', 'rdg', 'rdp', 'csv', 'reg', 'mxtsessions', 'json', 'config', 'conf', 'txt'] }, { name: '*', extensions: ['*'] }] });
      if (!r.filePaths[0]) return null;
      read(path.basename(r.filePaths[0]), await fs.readFile(r.filePaths[0]));
    }
    const { name, text } = pending!;
    if (/"format"\s*:\s*"rdp-manager-pro-backup"/.test(text.slice(0, 200))) {
      if (!pw) return { items: [], warnings: [], needsPassword: true };
      const b = await importBackup(text, pw), d = need(), now = Date.now();
      const add = <T extends { id: string; updatedAt: number }>(cur: T[], inc: T[]) => { for (const x of inc) if (!cur.some(y => y.id === x.id)) { cur.push({ ...x, updatedAt: now }); delete d.deleted[x.id]; } };
      const before = d.items.length;
      add(d.items, b.items); add(d.credentials, b.credentials); add(d.snippets, b.snippets); add(d.tunnels, b.tunnels);
      d.knownHosts = { ...b.knownHosts, ...d.knownHosts };
      pending = null;
      await commit();
      return { items: redact(d).items.slice(before), warnings: [] };
    }
    const r = detect(name, text, pw);
    if (r.needsPassword) return r;
    pending = null;
    return store(r);
  });
  const store = async (r: { items: Item[]; warnings: string[] }) => {
    const now = Date.now();
    need().items.push(...r.items.map(i => ({ ...i, updatedAt: now })));
    await commit();
    return { warnings: r.warnings, items: redact({ ...need(), items: r.items }).items };
  };
  handle('io:sshConfig', async () => {
    const f = path.join(os.homedir(), '.ssh', 'config');
    const t = await fs.readFile(f, 'utf8').catch(() => { throw new Error(`There is no ${f}`); });
    return store(fromSshConfig(t));
  });
  handle('io:export', async (p, kind, pw) => {
    const body = kind === 'csv' ? '\uFEFF' + toCsv(need().items) : await exportBackup(need(), pw ?? '');
    const day = new Date().toISOString().slice(0, 10);
    return saveAs(p, kind === 'csv' ? `connections-${day}.csv` : `rdp-manager-pro-backup-${day}.json`, body);
  });

  handle('prompt:answer', (_p, id, r) => { prompts.get(id)?.done(r); prompts.delete(id); });
  handle('app:openWindow', (_p, id) => { find(id); void createWindow(id); });
  handle('app:external', async (_p, u) => { if (/^https?:\/\//i.test(u)) await shell.openExternal(u); });
  handle('app:version', () => app.getVersion());
  handle('app:saveFile', (p, name, data) => saveAs(p, path.basename(name), data));
  handle('app:handoff', p => { const k = p instanceof BrowserPeer ? 'web' : 'app', h = handoff[k]; handoff[k] = undefined; return h ?? null; });
  handle('update:state', () => updates.state);
  handle('update:check', () => updates.check());
  handle('update:install', () => updates.install());
  handle('web:state', () => web.state());
  handle('web:open', async (p, h) => {
    await web.start();
    handoff.web = h;
    await shell.openExternal(web.invite());
    if (!(p instanceof BrowserPeer)) winOf(p).minimize();
  });
  handle('web:leave', async (_p, h) => { handoff.app = h; if (!await showWindow()) for (const w of windows) emit(w.webContents, 'handoff'); });
  handle('web:background', async (_p, on) => { if (on) await web.start(); web.setBackground(on); await startWithSystem(on); return web.state(); });
  handle('web:off', async () => { await startWithSystem(false); if (!windows.size) await showWindow(); web.stop(); return web.state(); });
  handle('web:revoke', (_p, id) => { web.revoke(id); return web.state(); });
  handle('fs:stage', async (p, at, name, data) => {
    if (!(p instanceof BrowserPeer)) throw new Error('Forbidden');
    const mine = staged.get(p) ?? new Set<string>(); staged.set(p, mine);
    const f = at ?? path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'rmp-up-')), path.basename(name) || 'file');
    if (at && !mine.has(at)) throw new Error('Forbidden');
    mine.add(f);
    await fs.appendFile(f, data, { mode: 0o600 });
    return f;
  });
  handle('clip:read', () => clipboard.readText());
  handle('clip:write', (_p, t) => clipboard.writeText(t));
  // Registers a connection that is not saved, so it can be opened like any other.
  const quick = (text: unknown) => {
    const i = vault.doc ? parseQuick(String(text)) : null;
    if (i) temp.set(i.id, i);
    return i ? newItem(i) : null;
  };
  handlers.set('quick', (_p, text) => quick(text));
  ipcMain.handle('quick', (e, text: string) => e.senderFrame !== e.sender.mainFrame || !e.senderFrame?.url.startsWith('app://main/') ? null : quick(text));
}

const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' ws://127.0.0.1:*; frame-src 'none'; base-uri 'none'; form-action 'none'";

/** Ends everything a window or browser tab had open. */
function leave(p: Peer): void {
  terms.closeFor(p); files.closeFor(p);
  for (const [k, x] of prompts) if (x.to === p) { x.done(null); prompts.delete(k); }
}
/** Files dropped on a browser, kept only while its tab is open. */
const staged = new WeakMap<Peer, Set<string>>();
const handoff: { app?: Handoff; web?: Handoff } = {};
const web = new Web({
  file: path.join(app.getPath('userData'), 'browser.json'), root: path.join(import.meta.dirname, '../renderer'), csp: CSP, platform: process.platform, version: app.getVersion(),
  call: async (p, ch, args) => { const f = handlers.get(ch); if (!f) throw new Error('Unknown call'); return f(p, ...args as never[]); },
  approve: async (name, code) => {
    const es = (vault.doc?.settings.lang ?? app.getLocale()).startsWith('es');
    app.focus({ steal: true });
    const r = await dialog.showMessageBox({
      type: 'question', title: 'RDP Manager Pro', message: es ? `¿Dejar entrar a ${name}?` : `Let ${name} in?`,
      detail: es ? `Podrá usar todas tus conexiones desde este equipo. Permítelo solo si lo acabas de pedir y el navegador muestra el número ${code}.` : `It will be able to use all your connections from this computer. Allow it only if you just asked for it and the browser shows the number ${code}.`,
      buttons: es ? ['No permitir', 'Permitir'] : ['Do not allow', 'Allow'], defaultId: 0, cancelId: 0, noLink: true,
    });
    return r.response === 1;
  },
  gone: p => { leave(p); for (const f of staged.get(p) ?? []) void fs.rm(path.dirname(f), { recursive: true, force: true }); },
  changed: () => { for (const p of peers()) emit(p, 'web', web.state()); tray(); },
});

const updates = new Updates({
  version: app.getVersion(), exe: process.execPath, packaged: app.isPackaged,
  fetch: u => enet.fetch(u, { headers: { 'User-Agent': 'rdp-manager-pro' }, cache: 'no-store', credentials: 'omit' }),
  wanted: () => vault.doc?.settings.checkUpdates ?? false,
  changed: s => { for (const p of peers()) emit(p, 'update', s); },
  restart: exe => {
    // Comes back the way it was: with a window, or only serving the browser.
    if (exe) app.relaunch({ execPath: exe, args: windows.size ? [] : ['--background'] });
    app.quit();
  },
});

let icon: Tray | undefined;
function tray(): void {
  if (!web.on) { icon?.destroy(); icon = undefined; return; }
  if (icon) return;
  try { icon = new Tray(nativeImage.createFromPath(path.join(import.meta.dirname, '../renderer/icon.png')).resize({ width: process.platform === 'darwin' ? 18 : 24 })); } catch { return; }
  const es = app.getLocale().startsWith('es');
  icon.setToolTip('RDP Manager Pro');
  icon.setContextMenu(Menu.buildFromTemplate([
    { label: es ? 'Abrir en el navegador' : 'Open in the browser', click: () => void shell.openExternal(web.invite()) },
    { label: es ? 'Abrir la ventana' : 'Open the window', click: () => void showWindow() },
    { type: 'separator' }, { label: es ? 'Salir' : 'Quit', click: () => app.quit() },
  ]));
  icon.on('click', () => { if (process.platform !== 'darwin') void showWindow(); });
}
/** Brings the window back. True if it had to be created. */
async function showWindow(): Promise<boolean> {
  const w = [...windows][0];
  if (!w) { await createWindow(); return true; }
  if (w.isMinimized()) w.restore();
  w.show(); w.focus();
  return false;
}
async function startWithSystem(on: boolean): Promise<void> {
  if (!app.isPackaged) return;
  if (process.platform !== 'linux') { app.setLoginItemSettings({ openAtLogin: on, args: ['--background'] }); return; }
  const dir = path.join(app.getPath('appData'), 'autostart'), f = path.join(dir, 'rdp-manager-pro.desktop');
  if (!on) { await fs.rm(f, { force: true }); return; }
  await fs.mkdir(dir, { recursive: true });
  const exe = (process.env.APPIMAGE ?? process.execPath).replace(/(["`$\\])/g, '\\$1');
  await fs.writeFile(f, `[Desktop Entry]\nType=Application\nName=RDP Manager Pro\nExec="${exe}" --background\nX-GNOME-Autostart-enabled=true\n`);
}

async function createWindow(solo?: string): Promise<BrowserWindow> {
  const mac = process.platform === 'darwin';
  const w = new BrowserWindow({
    width: 1360, height: 860, minWidth: 820, minHeight: 520, show: false, backgroundColor: '#14161a',
    icon: path.join(import.meta.dirname, '../renderer/icon.png'),
    titleBarStyle: mac ? 'hiddenInset' : 'hidden', trafficLightPosition: { x: 13, y: 13 },
    ...(mac ? {} : { titleBarOverlay: { color: '#14161a', symbolColor: '#aab1bd', height: 40 } }),
    webPreferences: { preload: path.join(import.meta.dirname, '../preload/preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true, spellcheck: false, backgroundThrottling: false },
  });
  windows.add(w);
  const wc = w.webContents;
  const gone = () => leave(wc);
  w.once('ready-to-show', () => w.show());
  wc.on('destroyed', gone); wc.on('render-process-gone', gone);
  w.on('closed', () => windows.delete(w));
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  wc.on('will-navigate', e => e.preventDefault());
  wc.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload;
    prefs.nodeIntegration = false; prefs.contextIsolation = true; prefs.sandbox = true;
    if (!/^https?:\/\//i.test(params.src ?? '') || params.partition !== 'persist:web') e.preventDefault();
  });
  await w.loadURL(`app://main/index.html${solo ? `#${encodeURIComponent(solo)}` : ''}`);
  return w;
}

app.on('web-contents-created', (_e, wc) => {
  if (wc.getType() !== 'webview') return;
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) void wc.loadURL(url); return { action: 'deny' }; });
});
app.on('second-instance', (_e, argv) => { if (!argv.includes('--background')) void showWindow(); });
// With browser access on, the app keeps serving it from the tray.
app.on('window-all-closed', () => { if (!web.on) app.quit(); });
app.on('activate', () => { if (!windows.size) void createWindow(); });
let quitting = false;
app.on('before-quit', e => {
  if (quitting) return;
  e.preventDefault(); quitting = true;
  // Pending writes finish before leaving.
  web.stop(false);
  void lock().catch(() => {}).finally(() => app.quit());
});

void app.whenReady().then(async () => {
  const root = path.join(import.meta.dirname, '../renderer');
  protocol.handle('app', async req => {
    const u = new URL(req.url);
    const f = path.normalize(path.join(root, decodeURIComponent(u.pathname)));
    if (u.host !== 'main' || !f.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
    const r = await enet.fetch(pathToFileURL(f).toString()).catch(() => null);
    if (!r?.ok) return new Response('Not found', { status: 404 });
    const h = new Headers(r.headers);
    if (f.endsWith('.html')) h.set('Content-Security-Policy', CSP);
    if (f.endsWith('.wasm')) h.set('Content-Type', 'application/wasm');
    return new Response(r.body, { headers: h });
  });
  for (const s of [session.defaultSession, session.fromPartition('persist:web')]) { s.setPermissionRequestHandler((_w, perm, cb) => cb(s === session.defaultSession && perm === 'fullscreen')); s.setPermissionCheckHandler(() => false); }
  // macOS needs an Edit menu for copy and paste; elsewhere a menu would steal Alt and Ctrl keys from sessions.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  wire();
  await gateway.listen();
  if (web.wanted) await web.start().catch(() => {});
  const hidden = process.argv.includes('--background') || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin);
  if (!hidden || !web.on) await createWindow();
});
