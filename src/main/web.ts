import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { promises as fs, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { WebAccess } from '../shared/types.ts';
import { decode, encode } from '../shared/wire.ts';
import { errText, type Peer } from './context.ts';

interface Saved { on: boolean; port: number; background: boolean; browsers: { id: string; hash: string; name: string; addedAt: number; lastUsed: number }[] }
interface Deps {
  /** Where the settings live. It is outside the vault because it is needed before unlocking. */
  file: string; root: string; csp: string; platform: string; version: string;
  call(peer: BrowserPeer, ch: string, args: unknown[]): Promise<unknown>;
  /** Asks the person, in a window of the app, if a browser may come in. */
  approve(name: string, code: string): Promise<boolean>;
  gone(peer: BrowserPeer): void; changed(): void;
}
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff' };
export const FIRST_PORT = 7345;

/** A browser tab. It receives the same events as a window of the app. */
export class BrowserPeer implements Peer {
  readonly browser = true;
  constructor(readonly id: string, private ws: WebSocket) {}
  isDestroyed(): boolean { return this.ws.readyState !== this.ws.OPEN; }
  send(ch: string, ...args: unknown[]): void { if (!this.isDestroyed()) this.ws.send(encode({ ev: ch, args })); }
  close(revoked: boolean): void { this.ws.close(revoked ? 4001 : 1001); }
}

export function browserName(ua = ''): string {
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return os ? `${b} · ${os}` : b;
}

/**
 * Serves the interface to browsers of this computer.
 * Loopback only. The files are public; every action needs a browser that was let in from the app.
 */
export class Web {
  private saved: Saved;
  private server?: http.Server;
  private wss = new WebSocketServer({ noServer: true, maxPayload: 16 << 20, perMessageDeflate: false });
  private codes = new Map<string, number>();
  private asking = false;
  readonly peers = new Set<BrowserPeer>();
  constructor(private d: Deps) {
    const base: Saved = { on: false, port: FIRST_PORT, background: false, browsers: [] };
    try { this.saved = { ...base, ...JSON.parse(readFileSync(d.file, 'utf8')) as Partial<Saved> }; } catch { this.saved = base; }
  }
  private save(): void { writeFileSync(this.d.file, JSON.stringify(this.saved), { mode: 0o600 }); this.d.changed(); }
  get on(): boolean { return !!this.server; }
  get wanted(): boolean { return this.saved.on; }
  get url(): string { return `http://127.0.0.1:${this.saved.port}/`; }
  state(): WebAccess { return { on: this.on, url: this.url, background: this.saved.background, browsers: this.saved.browsers.map(({ hash: _h, ...b }) => ({ ...b, connected: [...this.peers].some(p => p.id === b.id) })) }; }

  async start(): Promise<void> {
    if (this.server) return;
    let last: unknown;
    // The saved port first, so a bookmark keeps working; others only if something else took it.
    for (const port of new Set([this.saved.port, ...Array.from({ length: 10 }, (_x, i) => FIRST_PORT + i)])) {
      const s = http.createServer((q, r) => { this.file(q, r).catch(() => { if (!r.headersSent) r.writeHead(500); r.end(); }); });
      try {
        await new Promise<void>((ok, no) => { s.once('error', no); s.listen(port, '127.0.0.1', ok); });
        s.on('upgrade', (q, sock, head) => {
          if (q.url !== '/ws' || !this.host(q) || q.headers.origin !== `http://127.0.0.1:${port}`) { sock.destroy(); return; }
          this.wss.handleUpgrade(q, sock, head, ws => this.welcome(ws, browserName(q.headers['user-agent'])));
        });
        this.server = s; this.saved.port = port; this.saved.on = true; this.save();
        return;
      } catch (e) { last = e; s.close(); }
    }
    throw last instanceof Error ? last : new Error('No free port');
  }
  stop(forget = true): void {
    for (const p of this.peers) p.close(forget);
    for (const c of this.wss.clients) c.close(1001);
    this.server?.close(); this.server?.closeAllConnections(); this.server = undefined;
    if (forget) { this.saved.on = false; this.saved.background = false; this.save(); }
  }
  setBackground(v: boolean): void { this.saved.background = v; this.save(); }
  revoke(id: string): void { this.saved.browsers = this.saved.browsers.filter(b => b.id !== id); this.save(); for (const p of this.peers) if (p.id === id) p.close(true); }

  /** An address that lets in the browser that opens it, once and within a minute. */
  invite(): string {
    const code = randomBytes(24).toString('hex');
    for (const [k, t] of this.codes) if (t < Date.now()) this.codes.delete(k);
    this.codes.set(code, Date.now() + 60000);
    return `${this.url}#code=${code}`;
  }

  /** Other names pointing at this computer are refused, which stops DNS rebinding. */
  private host(q: http.IncomingMessage): boolean { return q.headers.host === `127.0.0.1:${this.saved.port}`; }

  private async file(q: http.IncomingMessage, r: http.ServerResponse): Promise<void> {
    if (q.headers.host === `localhost:${this.saved.port}`) { r.writeHead(302, { Location: this.url }); r.end(); return; }
    if (!this.host(q) || (q.method !== 'GET' && q.method !== 'HEAD')) { r.writeHead(403); r.end(); return; }
    let name: string;
    try { name = decodeURIComponent(new URL(q.url ?? '/', this.url).pathname); } catch { r.writeHead(400); r.end(); return; }
    const f = path.normalize(path.join(this.d.root, name === '/' ? 'index.html' : name));
    let body = f.startsWith(this.d.root + path.sep) ? await fs.readFile(f).catch(() => null) : null;
    if (!body) { r.writeHead(404); r.end('Not found'); return; }
    if (f.endsWith('index.html')) body = Buffer.from(body.toString('utf8').replace('<html ', `<html data-platform="${this.d.platform}" data-version="${this.d.version}" `).replace('<script ', '<link rel="icon" href="./icon.png"><script src="./browser.js"></script><script '));
    r.writeHead(200, {
      'Content-Type': TYPES[path.extname(f)] ?? 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'no-cache',
      'Content-Security-Policy': `${this.d.csp}; frame-ancestors 'none'`, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin',
    });
    r.end(q.method === 'HEAD' ? undefined : body);
  }

  private welcome(ws: WebSocket, name: string): void {
    let peer: BrowserPeer | undefined;
    const say = (v: unknown) => { if (ws.readyState === ws.OPEN) ws.send(encode(v)); };
    const enter = (id: string, token?: string) => {
      const b = this.saved.browsers.find(x => x.id === id)!;
      b.lastUsed = Date.now();
      peer = new BrowserPeer(id, ws); this.peers.add(peer); this.save();
      say({ in: true, token });
    };
    const admit = () => {
      const token = randomBytes(32).toString('hex'), id = randomBytes(8).toString('hex');
      this.saved.browsers.push({ id, hash: hash(token), name, addedAt: Date.now(), lastUsed: Date.now() });
      enter(id, token);
    };
    const first = (m: { token?: unknown; code?: unknown; ask?: unknown }) => {
      const code = String(m.code ?? ''), until = this.codes.get(code);
      this.codes.delete(code);
      const known = typeof m.token === 'string' ? this.saved.browsers.find(b => same(b.hash, hash(m.token as string))) : undefined;
      if (known) return enter(known.id);
      if (until && until > Date.now()) return admit();
      if (!m.ask) return say({ in: false });
      if (this.asking) return say({ in: false, busy: true });
      this.asking = true;
      const pin = String(randomInt(1000, 10000));
      say({ in: false, pin });
      this.d.approve(name, pin).then(ok => { if (ws.readyState !== ws.OPEN) return; if (ok) admit(); else say({ in: false, denied: true }); }, () => {}).finally(() => { this.asking = false; });
    };
    ws.on('error', () => {});
    ws.on('close', () => { if (peer) { this.peers.delete(peer); this.d.gone(peer); this.d.changed(); } });
    ws.on('message', (raw: Buffer) => {
      let m: Record<string, unknown>;
      try { m = decode(raw) as Record<string, unknown>; } catch { ws.close(); return; }
      if (!peer) { first(m); return; }
      const { id, ch, args } = m;
      if (typeof ch !== 'string' || !Array.isArray(args)) return;
      this.d.call(peer, ch, args).then(value => say({ id, ok: true, value }), (e: unknown) => say({ id, ok: false, error: errText(e) }));
    });
  }
}
