import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { UpdateState } from '../shared/types.ts';
import { errText } from './context.ts';

export const REPO = 'isramorante-balrog/rdp-manager-pro';
const HOURS = 3600_000;

/** Compares 1.10.0 and 1.9.3 as numbers. True if a is newer. */
export function newer(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
/** How this copy was installed, which decides the file it needs. */
export type Kind = 'nsis' | 'mac' | 'appimage' | 'deb' | 'manual';
export function kindOf(platform: string, exe: string, env: NodeJS.ProcessEnv, has: (f: string) => boolean = existsSync): Kind {
  if (platform === 'win32') return has(path.join(path.dirname(exe), 'Uninstall RDP Manager Pro.exe')) ? 'nsis' : 'manual';
  if (platform === 'darwin') return /\.app\/Contents\/MacOS\//.test(exe) ? 'mac' : 'manual';
  if (env.APPIMAGE) return 'appimage';
  return exe.startsWith('/opt/') && has('/usr/bin/dpkg') ? 'deb' : 'manual';
}
export function assetName(kind: Kind, arch: string, version: string): string | null {
  const p = `RDP-Manager-Pro-${version}-`;
  if (kind === 'nsis' && (arch === 'x64' || arch === 'arm64')) return `${p}win-${arch}.exe`;
  if (kind === 'mac' && (arch === 'x64' || arch === 'arm64')) return `${p}mac-${arch}.dmg`;
  if (arch === 'x64' && kind === 'appimage') return `${p}linux-x86_64.AppImage`;
  if (arch === 'x64' && kind === 'deb') return `${p}linux-amd64.deb`;
  return null;
}
export const sumOf = (list: string, name: string): string | undefined => list.split('\n').map(l => /^([0-9a-f]{64}) [ *](.+)$/.exec(l.trim())).find(m => m?.[2] === name)?.[1];

const run = (cmd: string, args: string[]) => new Promise<void>((ok, no) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-600); });
  p.once('error', no);
  p.once('close', c => { if (c === 0) ok(); else no(new Error(err.trim() || `${path.basename(cmd)} ended with ${c}`)); });
});

interface Deps {
  version: string; exe: string; packaged: boolean;
  fetch(url: string): Promise<Response>;
  wanted(): boolean; changed(s: UpdateState): void;
  /** Closes the app, and opens it again from `exe` when given. */
  restart(exe?: string): void;
}

/** Looks for a newer release and, when the person asks, checks and installs it. */
export class Updates {
  state: UpdateState = { status: 'idle' };
  private timer?: NodeJS.Timeout;
  private kind: Kind;
  // Only a server on this computer can take the place of GitHub, and only for tests.
  private test = /^http:\/\/127\.0\.0\.1:\d+$/.exec(process.env.RMP_UPDATE_URL ?? '')?.[0];
  private api: string; private files: string;
  constructor(private d: Deps) {
    this.kind = kindOf(process.platform, d.exe, process.env);
    this.api = this.test ? `${this.test}/latest` : `https://api.github.com/repos/${REPO}/releases/latest`;
    this.files = this.test ? `${this.test}/download` : `https://github.com/${REPO}/releases/download`;
  }
  private set(s: UpdateState): UpdateState { this.state = s; this.d.changed(s); return s; }

  /** Called when the vault opens, because the choice to check or not is kept there. Then it looks twice a day. */
  start(): void {
    if (this.timer || !this.d.packaged) return;
    // Being offline is not an error worth showing.
    const tick = () => { if (this.d.wanted() && this.state.status !== 'working' && Date.now() - (this.state.at ?? 0) > 12 * HOURS) void this.check().catch(() => {}); };
    setTimeout(tick, 3000).unref();
    this.timer = setInterval(tick, HOURS);
    this.timer.unref();
  }

  async check(): Promise<UpdateState> {
    if (this.state.status === 'working') return this.state;
    const r = await this.d.fetch(this.api);
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const j = await r.json() as { tag_name?: string; body?: string; assets?: { name: string }[] };
    const version = /^v(\d+\.\d+\.\d+)$/.exec(j.tag_name ?? '')?.[1];
    if (!version || !newer(version, this.d.version)) return this.set({ status: 'current', at: Date.now() });
    const names = new Set(j.assets?.map(a => a.name)), mine = assetName(this.kind, process.arch, version);
    // A release exists a few minutes before its installers do. Leave it for the next round.
    if (!names.has('SHA256SUMS.txt') || (mine && !names.has(mine))) return this.set({ status: 'current', at: Date.now() - 11 * HOURS });
    return this.set({ status: 'available', at: Date.now(), version, notes: (j.body ?? '').slice(0, 20000), manual: !mine, url: `https://github.com/${REPO}/releases/tag/v${version}` });
  }

  async install(): Promise<void> {
    const s = this.state, name = s.version && assetName(this.kind, process.arch, s.version);
    if (s.status !== 'available' || !name) throw new Error('There is no update to install');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rmp-update-')), file = path.join(dir, name);
    this.set({ ...s, status: 'working', progress: 0, error: undefined });
    try {
      const base = `${this.files}/v${s.version}/`;
      const list = await this.d.fetch(`${base}SHA256SUMS.txt`), want = list.ok ? sumOf(await list.text(), name) : undefined;
      if (!want) throw new Error('The list of fingerprints could not be read');
      const r = await this.d.fetch(base + name);
      if (!r.ok || !r.body) throw new Error(`The download failed (${r.status})`);
      const total = Number(r.headers.get('content-length')) || 0, h = createHash('sha256');
      let got = 0, shown = 0;
      const meter = new Transform({ transform: (b: Buffer, _e, cb) => {
        h.update(b); got += b.length;
        const p = total ? Math.floor(got / total * 100) : 0;
        if (p > shown) { shown = p; this.set({ ...this.state, progress: p }); }
        cb(null, b);
      } });
      await pipeline(Readable.fromWeb(r.body as never), meter, createWriteStream(file, { mode: 0o700 }));
      if (h.digest('hex') !== want) throw new Error('The downloaded file does not match its fingerprint, so it was not installed');
      await this.apply(file, dir);
    } catch (e) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      this.set({ ...s, status: 'available', error: errText(e) });
      throw e;
    }
  }

  private async apply(file: string, dir: string): Promise<void> {
    if (this.kind === 'nsis') {
      // The installer waits for this program to close, replaces it where it was and opens it again.
      await new Promise<void>((ok, no) => { const p = spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }); p.once('error', no); p.once('spawn', () => { p.unref(); ok(); }); });
      this.d.restart();
      return;
    }
    if (this.kind === 'mac') {
      const bundle = this.d.exe.slice(0, this.d.exe.indexOf('.app/') + 4), mnt = path.join(dir, 'mnt'), next = `${bundle}.new`, old = path.join(dir, 'old.app');
      await fs.mkdir(mnt);
      await run('/usr/bin/hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mnt, file]);
      try { await fs.rm(next, { recursive: true, force: true }); await run('/usr/bin/ditto', [path.join(mnt, 'RDP Manager Pro.app'), next]); }
      finally { await run('/usr/bin/hdiutil', ['detach', '-force', mnt]).catch(() => {}); }
      await run('/usr/bin/codesign', ['--verify', '--deep', next]);
      await run('/bin/mv', [bundle, old]);
      try { await fs.rename(next, bundle); } catch (e) { await run('/bin/mv', [old, bundle]); throw e; }
      this.d.restart(this.d.exe);
      return;
    }
    if (this.kind === 'appimage') {
      const at = process.env.APPIMAGE!, next = `${at}.new`;
      await fs.copyFile(file, next); await fs.chmod(next, 0o755); await fs.rename(next, at);
      await fs.rm(dir, { recursive: true, force: true });
      this.d.restart(at);
      return;
    }
    // The system asks for the administrator password in its own window.
    if (process.getuid?.() === 0) await run('/usr/bin/dpkg', ['-i', file]);
    else await run('pkexec', ['/usr/bin/dpkg', '-i', file]);
    await fs.rm(dir, { recursive: true, force: true });
    this.d.restart(this.d.exe);
  }
}
