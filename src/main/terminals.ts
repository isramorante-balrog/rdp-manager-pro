import { createWriteStream, existsSync, mkdirSync, type WriteStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClientChannel } from 'ssh2';
import type { IPty } from 'node-pty';
import { newItem, type HostStats, type Item } from '../shared/types.ts';
import { emit, errText, type Ctx, type Peer } from './context.ts';
import { resolveCreds } from './resolve.ts';
import { askCreds, connectSsh, openSocket, Cancelled } from './ssh.ts';
import { Telnet } from './telnet.ts';

interface Term {
  peer: Peer; item: Item; cols: number; rows: number;
  write(d: string): void; resize(c: number, r: number): void; pause(): void; resume(): void; end(): void;
  unacked: number; paused: boolean; log?: WriteStream; closed: boolean; timers: NodeJS.Timeout[];
}

const HIGH = 2 << 20, LOW = 256 << 10;
const STATS = 'export LC_ALL=C; head -1 /proc/stat; grep -E "^(MemTotal|MemAvailable):" /proc/meminfo; df -P / | tail -1; cat /proc/loadavg /proc/uptime';

export function parseStats(out: string, prev: { idle: number; total: number } | null): { stats: HostStats; cpu: { idle: number; total: number } } | null {
  const cpu = /^cpu\s+(.+)$/m.exec(out), mt = /MemTotal:\s+(\d+)/.exec(out), ma = /MemAvailable:\s+(\d+)/.exec(out);
  const df = /\s(\d+)%\s/.exec(out), load = /^(\d+\.\d+) \d+\.\d+ \d+\.\d+ \d+\/\d+/m.exec(out), up = /^(\d+\.\d+) \d+\.\d+\s*$/m.exec(out);
  if (!cpu || !mt || !ma) return null;
  const v = cpu[1]!.trim().split(/\s+/).map(Number).slice(0, 8);
  const total = v.reduce((a, b) => a + b, 0), idle = (v[3] ?? 0) + (v[4] ?? 0);
  const dt = prev ? total - prev.total : 0;
  return {
    cpu: { idle, total },
    stats: {
      cpu: dt > 0 ? Math.round(100 * (1 - (idle - prev!.idle) / dt)) : 0,
      memTotal: Number(mt[1]) * 1024, mem: Math.round(100 * (1 - Number(ma[1]) / Number(mt[1]))),
      disk: Number(df?.[1] ?? 0), load: Number(load?.[1] ?? 0), uptime: Number(up?.[1] ?? 0),
    },
  };
}

export class Terminals {
  private map = new Map<string, Term>();
  constructor(private ctx: Ctx) {}

  async open(peer: Peer, sid: string, item: Item, cols: number, rows: number): Promise<void> {
    if (this.map.has(sid)) this.close(sid);
    const t: Term = { peer, item, cols, rows, write() {}, resize() {}, pause() {}, resume() {}, end() {}, unacked: 0, paused: false, closed: false, timers: [] };
    this.map.set(sid, t);
    emit(peer, 'term:state', sid, 'connecting');
    try {
      if (item.protocol === 'local') await this.local(sid, t);
      else if (item.protocol === 'telnet') await this.telnet(sid, t);
      else await this.ssh(sid, t);
    } catch (e) {
      if (this.map.get(sid) === t) this.map.delete(sid);
      if (!t.closed) emit(peer, 'term:state', sid, e instanceof Cancelled ? 'closed' : 'error', errText(e));
      throw e;
    }
    if (t.closed) { t.end(); return; }
    if (item.options.autoLog) this.log(sid, true);
    emit(peer, 'term:state', sid, 'open');
  }

  private data(sid: string, t: Term, d: Buffer): void {
    if (t.closed || !d.length) return;
    t.log?.write(d);
    t.unacked += d.length;
    if (!t.paused && t.unacked > HIGH) { t.paused = true; t.pause(); }
    emit(t.peer, 'term:data', sid, d);
  }

  private done(sid: string, t: Term, detail?: string): void {
    if (t.closed) return;
    t.closed = true;
    t.timers.forEach(clearInterval);
    t.log?.end();
    if (this.map.get(sid) === t) this.map.delete(sid);
    emit(t.peer, 'term:state', sid, 'closed', detail);
  }

  private async ssh(sid: string, t: Term): Promise<void> {
    const link = await connectSsh(this.ctx, t.peer, t.item);
    t.end = () => link.end();
    let ch: ClientChannel;
    try {
      ch = await new Promise<ClientChannel>((ok, no) => link.client.shell({ term: 'xterm-256color', cols: t.cols, rows: t.rows }, (e, c) => e ? no(e) : ok(c)));
    } catch (e) { link.end(); throw e; }
    link.client.on('error', e => this.done(sid, t, errText(e)));
    link.client.on('close', () => this.done(sid, t));
    ch.on('data', (d: Buffer) => this.data(sid, t, d));
    ch.stderr.on('data', (d: Buffer) => this.data(sid, t, d));
    ch.on('close', () => { this.done(sid, t); link.end(); });
    t.write = d => { ch.write(d); };
    t.resize = (c, r) => ch.setWindow(r, c, 0, 0);
    t.pause = () => { ch.pause(); }; t.resume = () => { ch.resume(); };
    if (t.item.options.startupCommand) ch.write(t.item.options.startupCommand + '\r');
    if (this.ctx.settings().sshMonitor) this.monitor(sid, t, link.client);
  }

  /** Reads CPU, memory and disk over a second channel. Stops by itself on systems that are not Linux. */
  private monitor(sid: string, t: Term, client: Awaited<ReturnType<typeof connectSsh>>['client']): void {
    let prev: { idle: number; total: number } | null = null, busy = false;
    const timer = setInterval(() => tick(), 5000);
    const tick = () => {
      if (busy || t.closed) return;
      busy = true;
      try {
        client.exec(STATS, (e, ch) => {
          if (e) { clearInterval(timer); return; }
          let out = '';
          ch.on('data', (d: Buffer) => { if (out.length < 65536) out += d.toString(); });
          ch.stderr.resume();
          ch.on('close', () => {
            busy = false;
            const r = parseStats(out, prev);
            if (!r) { clearInterval(timer); return; }
            if (prev) emit(t.peer, 'term:stats', sid, r.stats);
            else setTimeout(tick, 1000);
            prev = r.cpu;
          });
        });
      } catch { clearInterval(timer); }
    };
    t.timers.push(timer);
    tick();
  }

  private async telnet(sid: string, t: Term): Promise<void> {
    let creds = resolveCreds(this.ctx.doc(), t.item);
    const auto = !!t.item.options.autoLogin;
    if (auto && creds.ask) { const c = await askCreds(this.ctx, t.peer, t.item, creds); if (!c) throw new Cancelled(); creds = c; }
    const sock = await openSocket(this.ctx, t.peer, t.item);
    const tn = new Telnet(sock, t.cols, t.rows);
    let step = auto ? 0 : 2, tail = '';
    sock.on('data', (d: Buffer) => {
      const out = tn.feed(d);
      this.data(sid, t, out);
      if (step < 2) {
        tail = (tail + out.toString('latin1')).slice(-200);
        if (step === 0 && /(login|user ?name|usuario)\s*:\s*$/i.test(tail)) { step = 1; tail = ''; tn.write(creds.username + '\r'); }
        else if (/(password|contrase.{1,2}a)\s*:\s*$/i.test(tail)) { step = 2; tn.write(creds.password + '\r'); }
      }
    });
    sock.on('error', e => this.done(sid, t, errText(e)));
    sock.on('close', () => this.done(sid, t));
    t.write = d => tn.write(d); t.resize = (c, r) => tn.resize(c, r);
    t.pause = () => { sock.pause(); }; t.resume = () => { sock.resume(); }; t.end = () => { sock.destroy(); };
  }

  private async local(sid: string, t: Term): Promise<void> {
    const pty = await import('node-pty');
    const win = process.platform === 'win32';
    const shell = t.item.options.shell || (win ? defaultWinShell() : process.env.SHELL || '/bin/sh');
    const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>;
    delete env.ELECTRON_RUN_AS_NODE;
    const p: IPty = pty.spawn(shell, win ? [] : ['-l'], { name: 'xterm-256color', cols: t.cols, rows: t.rows, cwd: os.homedir(), env });
    p.onData(d => this.data(sid, t, Buffer.from(d, 'utf8')));
    p.onExit(({ exitCode }) => this.done(sid, t, exitCode ? `exit ${exitCode}` : undefined));
    t.write = d => p.write(d); t.resize = (c, r) => p.resize(c, r);
    t.pause = () => p.pause(); t.resume = () => p.resume();
    t.end = () => { try { p.kill(); } catch { /* already gone */ } };
  }

  write(sid: string, d: string): void { const t = this.map.get(sid); if (t && !t.closed) t.write(d); }
  resize(sid: string, c: number, r: number): void {
    const t = this.map.get(sid);
    if (!t || t.closed || c < 2 || r < 1) return;
    t.cols = c; t.rows = r;
    try { t.resize(c, r); } catch { /* the channel closed in the meantime */ }
  }
  ack(sid: string, n: number): void {
    const t = this.map.get(sid);
    if (!t) return;
    t.unacked = Math.max(0, t.unacked - n);
    if (t.paused && t.unacked < LOW) { t.paused = false; t.resume(); }
  }
  log(sid: string, on: boolean): string | null {
    const t = this.map.get(sid);
    if (!t) return null;
    t.log?.end(); t.log = undefined;
    if (!on) return null;
    const dir = this.ctx.logDir();
    mkdirSync(dir, { recursive: true });
    const safe = t.item.name.replace(/[^\p{L}\p{N}._-]+/gu, '_').slice(0, 60) || 'session';
    const file = path.join(dir, `${safe}_${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
    t.log = createWriteStream(file, { mode: 0o600 });
    t.log.on('error', () => { t.log = undefined; });
    return file;
  }
  close(sid: string): void {
    const t = this.map.get(sid);
    if (!t) return;
    t.closed = true; t.timers.forEach(clearInterval); t.log?.end(); this.map.delete(sid);
    t.end();
  }
  closeFor(peer: Peer): void { for (const [k, t] of [...this.map]) if (t.peer === peer) this.close(k); }
  closeAll(): void { for (const k of [...this.map.keys()]) this.close(k); }
}

function defaultWinShell(): string {
  const pf = process.env.ProgramFiles ?? 'C:\\Program Files';
  const ps7 = path.join(pf, 'PowerShell', '7', 'pwsh.exe');
  return existsSync(ps7) ? ps7 : 'powershell.exe';
}

export const localItem = (): Item => newItem({ protocol: 'local', name: 'Terminal', credMode: 'ask' });
