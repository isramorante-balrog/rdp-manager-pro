import { promises as fs, createReadStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { TLSSocket } from 'node:tls';
import { Readable, Writable } from 'node:stream';
import { Client as Ftp } from 'basic-ftp';
import type { FileEntryWithStats, SFTPWrapper } from 'ssh2';
import { uid, type FileEntry, type Item, type TransferState } from '../shared/types.ts';
import { checkTrust, emit, errText, type Ctx, type Peer } from './context.ts';
import { resolveCreds, type Creds } from './resolve.ts';
import { askCreds, Cancelled, connectSsh, type SshLink } from './ssh.ts';

const MAX_EDIT = 5 << 20;

/** Names come from the server: never let one escape the chosen folder. */
export function safeName(name: string): string {
  if (!name || name === '.' || name === '..' || /[/\0]/.test(name) || (process.platform === 'win32' && /[\\:]/.test(name))) throw new Error(`Unsafe file name from the server: ${JSON.stringify(name)}`);
  return name;
}

export interface Job { signal: AbortSignal; progress(bytes: number): void }

export interface Remote {
  home(): Promise<string>;
  list(p: string): Promise<{ path: string; entries: FileEntry[] }>;
  mkdir(p: string): Promise<void>;
  rename(a: string, b: string): Promise<void>;
  unlink(p: string): Promise<void>;
  rmdir(p: string): Promise<void>;
  chmod(p: string, mode: number): Promise<void>;
  read(p: string): Promise<Buffer>;
  write(p: string, b: Buffer): Promise<void>;
  get(remote: string, local: string, size: number, j: Job): Promise<void>;
  put(local: string, remote: string, size: number, j: Job): Promise<void>;
  close(): void;
  parallel: number;
}

const cb = <T>(f: (done: (e: Error | null | undefined, v: T) => void) => void): Promise<T> => new Promise((ok, no) => f((e, v) => e ? no(e) : ok(v)));

export class Sftp implements Remote {
  parallel = 3;
  private constructor(private link: SshLink, private s: SFTPWrapper) {}

  static async open(ctx: Ctx, peer: Peer, item: Item, onClose: (d?: string) => void): Promise<Sftp> {
    const link = await connectSsh(ctx, peer, item);
    try {
      const s = await cb<SFTPWrapper>(d => link.client.sftp(d));
      link.client.on('error', e => onClose(errText(e)));
      link.client.on('close', () => onClose());
      s.on('close', () => onClose());
      return new Sftp(link, s);
    } catch (e) { link.end(); throw e; }
  }
  home(): Promise<string> { return cb(d => this.s.realpath('.', d)); }
  async list(p: string) {
    const real = await cb<string>(d => this.s.realpath(p || '.', d));
    const raw = await cb<FileEntryWithStats[]>(d => this.s.readdir(real, d));
    const entries = await Promise.all(raw.filter(f => f.filename !== '.' && f.filename !== '..').map(async f => {
      const type = f.attrs.mode & 0o170000, link = type === 0o120000;
      let dir = type === 0o040000;
      if (link) dir = await cb<{ isDirectory(): boolean }>(d => this.s.stat(path.posix.join(real, f.filename), d)).then(a => a.isDirectory(), () => false);
      const o = f.longname?.split(/\s+/);
      return { name: f.filename, dir, link, size: f.attrs.size, mtime: f.attrs.mtime * 1000, mode: f.attrs.mode & 0o7777, owner: o && o.length > 4 ? `${o[2]}:${o[3]}` : undefined } satisfies FileEntry;
    }));
    return { path: real, entries };
  }
  mkdir(p: string) { return cb<void>(d => this.s.mkdir(p, e => d(e, undefined))); }
  rename(a: string, b: string) { return cb<void>(d => this.s.rename(a, b, e => d(e, undefined))); }
  unlink(p: string) { return cb<void>(d => this.s.unlink(p, e => d(e, undefined))); }
  rmdir(p: string) { return cb<void>(d => this.s.rmdir(p, e => d(e, undefined))); }
  chmod(p: string, m: number) { return cb<void>(d => this.s.chmod(p, m, e => d(e, undefined))); }
  async read(p: string) {
    const st = await cb<{ size: number }>(d => this.s.stat(p, d));
    if (st.size > MAX_EDIT) throw new Error('The file is too large to edit here (5 MB limit). Download it instead.');
    return cb<Buffer>(d => this.s.readFile(p, d));
  }
  write(p: string, b: Buffer) { return cb<void>(d => this.s.writeFile(p, b, e => d(e, undefined))); }

  /** Each transfer has its own channel, so cancelling one leaves the rest alone. */
  private async channel(j: Job, run: (s: SFTPWrapper, done: (e?: Error | null) => void) => void): Promise<void> {
    j.signal.throwIfAborted();
    const s = await cb<SFTPWrapper>(d => this.link.client.sftp(d));
    s.on('error', () => {});
    try {
      await new Promise<void>((ok, no) => {
        const stop = () => no(new Cancelled());
        j.signal.addEventListener('abort', stop, { once: true });
        s.once('close', () => no(new Error('The connection was lost during the transfer')));
        run(s, e => { j.signal.removeEventListener('abort', stop); if (e) no(e); else ok(); });
      });
    } finally { s.end(); }
  }
  get(remote: string, local: string, size: number, j: Job) {
    if (!size) return fs.writeFile(local, '').then(() => cb<Buffer>(d => this.s.readFile(remote, d))).then(b => fs.writeFile(local, b));
    return this.channel(j, (s, done) => s.fastGet(remote, local, { concurrency: 64, chunkSize: 32768, step: (_t, n) => j.progress(n) }, done));
  }
  put(local: string, remote: string, size: number, j: Job) {
    if (!size) return this.write(remote, Buffer.alloc(0));
    return this.channel(j, (s, done) => s.fastPut(local, remote, { concurrency: 64, chunkSize: 32768, step: (_t, n) => j.progress(n) }, done));
  }
  close() { this.link.end(); }
}

/** An empty upload that ends a moment later: closing at once cuts the TLS handshake of the data channel. */
const nothing = (): Readable => Readable.from((async function* () { await new Promise(r => setTimeout(r, 200)); })());

/** FTP allows one operation per connection: one for browsing, another for transfers. */
export class FtpRemote implements Remote {
  parallel = 1;
  private nav: Ftp | null = null;
  private data: Ftp | null = null;
  private q: Record<'nav' | 'data', Promise<unknown>> = { nav: Promise.resolve(), data: Promise.resolve() };
  private closed = false;
  private constructor(private ctx: Ctx, private peer: Peer, private item: Item, private creds: Creds) {}

  static async open(ctx: Ctx, peer: Peer, item: Item): Promise<FtpRemote> {
    if (item.jumpId) throw new Error('FTP opens extra data ports and cannot cross an SSH jump host. Use SFTP for this server.');
    const creds = await askCreds(ctx, peer, item, resolveCreds(ctx.doc(), item));
    if (!creds) throw new Cancelled();
    const r = new FtpRemote(ctx, peer, item, creds);
    r.nav = await r.dial();
    return r;
  }

  private async dial(): Promise<Ftp> {
    const { host, port, protocol, options } = this.item;
    const c = new Ftp(30000);
    try {
      if (protocol === 'ftps') {
        const opts = { rejectUnauthorized: false, servername: /^[\d.]+$|:/.test(host) ? undefined : host };
        if (options.ftpsImplicit) await c.connectImplicitTLS(host, port, opts);
        else { await c.connect(host, port); await c.useTLS(opts); }
        // The certificate is checked before the password is sent.
        const s = c.ftp.socket as TLSSocket;
        if (!s.authorized) {
          const cert = s.getPeerCertificate();
          const fp = 'SHA256:' + createHash('sha256').update(cert.raw).digest('hex').toUpperCase().match(/../g)!.join(':');
          if (!await checkTrust(this.ctx, this.peer, 'tls', host, port, fp, String(cert.subject?.CN ?? ''))) throw new Cancelled();
        }
      } else await c.connect(host, port);
      await c.login(this.creds.username || 'anonymous', this.creds.password || (this.creds.username ? '' : 'guest'));
      await c.useDefaultSettings();
      return c;
    } catch (e) { c.close(); throw (e as { code?: number }).code === 530 ? new Error(`AUTH_FAILED: ${this.creds.username}@${host}`) : e; }
  }

  /** Runs one operation at a time, reconnecting if the server dropped an idle session. */
  private use<T>(which: 'nav' | 'data', f: (c: Ftp) => Promise<T>): Promise<T> {
    const run = async () => {
      if (this.closed) throw new Error('The session is closed');
      let c = this[which];
      if (!c || c.closed) c = this[which] = await this.dial();
      try { return await f(c); }
      catch (e) {
        if (!c.closed || (e as { code?: number }).code || e instanceof Cancelled || which === 'data') throw e;
        c = this[which] = await this.dial();
        return f(c);
      }
    };
    const p = this.q[which].then(run, run);
    this.q[which] = p.catch(() => {});
    return p;
  }
  home() { return this.use('nav', c => c.pwd()); }
  list(p: string) {
    return this.use('nav', async c => {
      if (p) await c.cd(p);
      const at = await c.pwd();
      const entries = (await c.list()).filter(f => f.name !== '.' && f.name !== '..').map(f => {
        const u = f.permissions;
        return { name: f.name, dir: f.isDirectory, link: f.isSymbolicLink, size: f.size, mtime: f.modifiedAt?.getTime() ?? (Date.parse(f.rawModifiedAt) || 0), mode: u ? u.user * 64 + u.group * 8 + u.world : undefined, owner: f.user ? `${f.user}:${f.group ?? ''}` : undefined } satisfies FileEntry;
      });
      return { path: at, entries };
    });
  }
  mkdir(p: string) { return this.use('nav', async c => { await c.send(`MKD ${this.arg(p)}`); }); }
  rename(a: string, b: string) { return this.use('nav', async c => { await c.rename(this.arg(a), this.arg(b)); }); }
  unlink(p: string) { return this.use('nav', async c => { await c.remove(this.arg(p)); }); }
  rmdir(p: string) { return this.use('nav', async c => { await c.send(`RMD ${this.arg(p)}`); }); }
  chmod(p: string, m: number) { return this.use('nav', async c => { await c.send(`SITE CHMOD ${m.toString(8).padStart(3, '0')} ${this.arg(p)}`); }); }
  /** A line break in a name would inject another FTP command. */
  private arg(p: string): string { if (/[\r\n\0]/.test(p)) throw new Error('Invalid character in the name'); return p; }
  read(p: string) {
    return this.use('nav', async c => {
      const parts: Buffer[] = []; let n = 0;
      await c.downloadTo(new Writable({ write(b: Buffer, _e, d) { n += b.length; if (n > MAX_EDIT) d(new Error('The file is too large to edit here (5 MB limit). Download it instead.')); else { parts.push(b); d(); } } }), this.arg(p));
      return Buffer.concat(parts);
    });
  }
  write(p: string, b: Buffer) { return this.use('nav', async c => { await c.uploadFrom(b.length ? Readable.from([b]) : nothing(), this.arg(p)); }); }

  private moving(j: Job, f: (c: Ftp) => Promise<unknown>): Promise<void> {
    return this.use('data', async c => {
      j.signal.throwIfAborted();
      const stop = () => c.close();
      j.signal.addEventListener('abort', stop, { once: true });
      let last = 0;
      c.trackProgress(i => { j.progress(i.bytes - last); last = i.bytes; });
      try { await f(c); }
      catch (e) { throw j.signal.aborted ? new Cancelled() : e; }
      finally { c.trackProgress(); j.signal.removeEventListener('abort', stop); }
    });
  }
  get(remote: string, local: string, _s: number, j: Job) { return this.moving(j, c => c.downloadTo(local, this.arg(remote))); }
  put(local: string, remote: string, size: number, j: Job) { return this.moving(j, c => c.uploadFrom(size ? createReadStream(local) : nothing(), this.arg(remote))); }
  close() { this.closed = true; this.nav?.close(); this.data?.close(); }
}

export async function listLocal(p: string): Promise<{ path: string; entries: FileEntry[] }> {
  if (p === '' && process.platform === 'win32') {
    const found = await Promise.all([...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(l => fs.access(`${l}:\\`).then(() => l, () => null)));
    return { path: '', entries: found.filter(l => l !== null).map(l => ({ name: `${l}:\\`, dir: true, link: false, size: 0, mtime: 0 })) };
  }
  const real = path.resolve(p || os.homedir());
  const names = await fs.readdir(real, { withFileTypes: true });
  const entries = await Promise.all(names.map(async d => {
    const st = await fs.stat(path.join(real, d.name)).catch(() => null);
    return { name: d.name, dir: st?.isDirectory() ?? d.isDirectory(), link: d.isSymbolicLink(), size: st?.size ?? 0, mtime: st?.mtimeMs ?? 0, mode: st ? st.mode & 0o7777 : undefined } satisfies FileEntry;
  }));
  return { path: real, entries };
}

interface Sess { peer: Peer; remote: Remote; item: Item; running: number; queue: (() => Promise<void>)[] }

export class Files {
  private map = new Map<string, Sess>();
  private jobs = new Map<string, { ac: AbortController; sid: string }>();
  constructor(private ctx: Ctx) {}

  private get(sid: string): Sess { const s = this.map.get(sid); if (!s) throw new Error('The session is closed'); return s; }

  async open(peer: Peer, sid: string, item: Item): Promise<{ cwd: string; local: string }> {
    this.close(sid);
    const gone = (d?: string) => { const s = this.map.get(sid); if (s && s.remote === remote) { this.close(sid); emit(peer, 'fs:state', sid, 'closed', d); } };
    const remote: Remote = item.protocol === 'ftp' || item.protocol === 'ftps' ? await FtpRemote.open(this.ctx, peer, item) : await Sftp.open(this.ctx, peer, item, gone);
    this.map.set(sid, { peer, remote, item, running: 0, queue: [] });
    const local = await fs.access(item.options.localPath || '\0').then(() => item.options.localPath!, () => os.homedir());
    return { cwd: item.options.remotePath || await remote.home(), local };
  }
  close(sid: string): void {
    for (const j of this.jobs.values()) if (j.sid === sid) j.ac.abort();
    const s = this.map.get(sid);
    this.map.delete(sid);
    s?.remote.close();
  }
  closeFor(peer: Peer): void { for (const [k, s] of [...this.map]) if (s.peer === peer) this.close(k); }
  closeAll(): void { for (const k of [...this.map.keys()]) this.close(k); }

  list(sid: string, side: 'local' | 'remote', p: string) { return side === 'local' ? listLocal(p) : this.get(sid).remote.list(p); }
  async mkdir(sid: string, side: 'local' | 'remote', p: string) { if (side === 'local') await fs.mkdir(p); else await this.get(sid).remote.mkdir(p); }
  async rename(sid: string, side: 'local' | 'remote', a: string, b: string) {
    if (side === 'remote') return this.get(sid).remote.rename(a, b);
    if (await fs.lstat(b).then(() => true, () => false)) throw new Error('An item with that name already exists');
    await fs.rename(a, b);
  }
  chmod(sid: string, p: string, m: number) { return this.get(sid).remote.chmod(p, m & 0o7777); }
  async read(sid: string, side: 'local' | 'remote', p: string): Promise<string> {
    if (side === 'local' && (await fs.stat(p)).size > MAX_EDIT) throw new Error('The file is too large to edit here (5 MB limit).');
    const b = side === 'local' ? await fs.readFile(p) : await this.get(sid).remote.read(p);
    // Saving a file that is not valid UTF-8 as text would corrupt it.
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); } catch { throw new Error('This is not a text file (UTF-8), so it cannot be edited here.'); }
  }
  async write(sid: string, side: 'local' | 'remote', p: string, text: string) { const b = Buffer.from(text, 'utf8'); if (side === 'local') await fs.writeFile(p, b); else await this.get(sid).remote.write(p, b); }

  async delete(sid: string, side: 'local' | 'remote', p: string, dir: boolean): Promise<void> {
    if (side === 'local') { const { shell } = await import('electron'); await shell.trashItem(p); return; }
    const r = this.get(sid).remote;
    const walk = async (d: string): Promise<void> => {
      for (const e of (await r.list(d)).entries) {
        const q = path.posix.join(d, safeName(e.name));
        // A link is removed itself; following it would delete files elsewhere.
        if (e.dir && !e.link) await walk(q); else await r.unlink(q);
      }
      await r.rmdir(d);
    };
    if (dir) await walk(p); else await r.unlink(p);
  }

  async transfer(sid: string, dir: 'up' | 'down', sources: { path: string; dir: boolean }[], dest: string): Promise<void> {
    const s = this.get(sid);
    for (const src of sources) {
      const base = dir === 'up' ? path.basename(src.path) : safeName(path.posix.basename(src.path));
      const st: TransferState = { id: uid(), name: base, dir, total: 0, done: 0, files: 0, filesDone: 0, status: 'queued', speed: 0, sessionId: sid };
      const ac = new AbortController();
      this.jobs.set(st.id, { ac, sid });
      emit(s.peer, 'transfer', { ...st });
      s.queue.push(() => this.run(s, st, src, dest, base, ac));
    }
    this.pump(s);
  }
  private pump(s: Sess): void {
    while (s.running < s.remote.parallel && s.queue.length) {
      s.running++;
      void s.queue.shift()!().finally(() => { s.running--; this.pump(s); });
    }
  }

  private async run(s: Sess, st: TransferState, src: { path: string; dir: boolean }, dest: string, base: string, ac: AbortController): Promise<void> {
    let sent = 0, t0 = Date.now(), b0 = 0;
    const push = () => emit(s.peer, 'transfer', { ...st });
    const job: Job = {
      signal: ac.signal,
      progress: n => {
        st.done += n;
        const now = Date.now();
        if (now - sent > 200) { sent = now; if (now - t0 > 900) { st.speed = Math.round((st.done - b0) * 1000 / (now - t0)); t0 = now; b0 = st.done; } push(); }
      },
    };
    const r = s.remote;
    try {
      ac.signal.throwIfAborted();
      st.status = 'running'; push();
      const files: { from: string; to: string; size: number }[] = [], dirs: string[] = [];
      if (st.dir === 'down') {
        const walk = async (from: string, to: string) => {
          ac.signal.throwIfAborted();
          dirs.push(to);
          for (const e of (await r.list(from)).entries) {
            const f = path.posix.join(from, e.name), l = path.join(to, safeName(e.name));
            if (!e.dir) files.push({ from: f, to: l, size: e.size }); else if (!e.link) await walk(f, l);
          }
        };
        const target = path.join(dest, base);
        if (src.dir) await walk(src.path, target);
        else {
          const e = (await r.list(path.posix.dirname(src.path))).entries.find(x => x.name === base);
          files.push({ from: src.path, to: target, size: e?.size ?? 0 });
        }
        for (const d of dirs) await fs.mkdir(d, { recursive: true });
      } else {
        const walk = async (from: string, to: string) => {
          ac.signal.throwIfAborted();
          dirs.push(to);
          for (const e of await fs.readdir(from, { withFileTypes: true })) {
            const f = path.join(from, e.name), q = path.posix.join(to, e.name);
            if (e.isDirectory()) await walk(f, q);
            else { const i = await fs.stat(f).catch(() => null); if (i?.isFile()) files.push({ from: f, to: q, size: i.size }); }
          }
        };
        const i = await fs.stat(src.path), target = path.posix.join(dest, base);
        if (i.isDirectory()) await walk(src.path, target); else files.push({ from: src.path, to: target, size: i.size });
        for (const d of dirs) await r.mkdir(d).catch(async e => { await r.list(d).catch(() => { throw e; }); });
      }
      st.files = files.length; st.total = files.reduce((a, f) => a + f.size, 0); push();
      for (const f of files) {
        ac.signal.throwIfAborted();
        if (st.dir === 'down') {
          // An interrupted download never replaces a good file.
          const part = `${f.to}.${st.id.slice(0, 8)}.part`;
          try { await r.get(f.from, part, f.size, job); await fs.rename(part, f.to); }
          catch (e) { await fs.rm(part, { force: true }).catch(() => {}); throw e; }
        } else await r.put(f.from, f.to, f.size, job);
        st.filesDone++;
      }
      st.status = 'done'; st.done = st.total;
    } catch (e) {
      st.status = ac.signal.aborted ? 'cancelled' : 'error';
      if (st.status === 'error') st.error = errText(e);
    } finally { this.jobs.delete(st.id); st.speed = 0; push(); }
  }
  cancel(id: string): void { this.jobs.get(id)?.ac.abort(); }
}
