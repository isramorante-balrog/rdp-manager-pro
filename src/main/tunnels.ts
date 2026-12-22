import net from 'node:net';
import type { Duplex } from 'node:stream';
import type { Tunnel, TunnelState } from '../shared/types.ts';
import { emit, errText, type Ctx, type Peer } from './context.ts';
import { connectSsh, tcpConnect, type SshLink } from './ssh.ts';

const pipe = (a: Duplex, b: Duplex, done: () => void): void => {
  let ended = false;
  const end = () => { if (ended) return; ended = true; a.destroy(); b.destroy(); done(); };
  a.on('error', end); b.on('error', end); a.on('close', end); b.on('close', end);
  a.pipe(b); b.pipe(a);
};

/** Reads exact byte counts from a socket, for the SOCKS5 greeting. */
function reader(s: net.Socket): (n: number) => Promise<Buffer> {
  return n => new Promise((ok, no) => {
    const t = setTimeout(() => { off(); no(new Error('SOCKS timeout')); }, 15000);
    const attempt = () => { const b = s.read(n) as Buffer | null; if (b) { off(); if (b.length === n) ok(b); else no(new Error('SOCKS closed')); } };
    const bad = () => { off(); no(new Error('SOCKS closed')); };
    const off = () => { clearTimeout(t); s.off('readable', attempt); s.off('close', bad); s.off('error', bad); };
    s.on('readable', attempt); s.on('close', bad); s.on('error', bad);
    attempt();
  });
}

export async function socksTarget(s: net.Socket): Promise<{ host: string; port: number }> {
  const read = reader(s);
  const [ver, n] = await read(2);
  if (ver !== 5) throw new Error('Only SOCKS5 is supported');
  if (n) await read(n);
  s.write(Buffer.from([5, 0]));
  const [v, cmd, , type] = await read(4);
  if (v !== 5 || cmd !== 1) { s.end(Buffer.from([5, 7, 0, 1, 0, 0, 0, 0, 0, 0])); throw new Error('Unsupported SOCKS command'); }
  let host: string;
  if (type === 1) host = [...await read(4)].join('.');
  else if (type === 3) host = (await read((await read(1))[0]!)).toString('utf8');
  else if (type === 4) host = ((await read(16)).toString('hex').match(/.{4}/g) ?? []).join(':');
  else throw new Error('Unsupported SOCKS address');
  return { host, port: (await read(2)).readUInt16BE(0) };
}

interface Live { state: TunnelState; link?: SshLink; server?: net.Server; socks: Set<Duplex>; stopped: boolean }

export class Tunnels {
  private map = new Map<string, Live>();
  constructor(private ctx: Ctx, private peers: () => Peer[]) {}

  states(): TunnelState[] { return [...this.map.values()].map(l => l.state); }
  private push(l: Live, p: Partial<TunnelState>): void { Object.assign(l.state, p); for (const w of this.peers()) emit(w, 'tunnel', { ...l.state }); }

  async start(peer: Peer, t: Tunnel): Promise<void> {
    const old = this.map.get(t.id);
    if (old && (old.state.status === 'running' || old.state.status === 'starting')) return;
    const item = this.ctx.doc().items.find(i => i.id === t.connectionId);
    const l: Live = { state: { id: t.id, status: 'starting', conns: 0 }, socks: new Set(), stopped: false };
    this.map.set(t.id, l);
    this.push(l, {});
    try {
      if (!item) throw new Error('The SSH connection of this tunnel no longer exists');
      const link = await connectSsh(this.ctx, peer, item);
      l.link = link;
      if (l.stopped) { link.end(); return; }
      link.client.on('error', () => {});
      link.client.on('close', () => { if (!l.stopped) this.finish(l, 'error', 'The SSH connection was closed'); });
      const join = (a: Duplex, b: Duplex) => {
        l.socks.add(a); l.socks.add(b);
        this.push(l, { conns: l.state.conns + 1 });
        pipe(a, b, () => { l.socks.delete(a); l.socks.delete(b); this.push(l, { conns: Math.max(0, l.state.conns - 1) }); });
      };
      if (t.type === 'R') {
        await new Promise<void>((ok, no) => link.client.forwardIn(t.bindHost, t.bindPort, e => e ? no(e) : ok()));
        link.client.on('tcp connection', (_i, accept) => {
          const ch = accept();
          ch.on('error', () => {});
          tcpConnect(t.destHost, t.destPort).then(s => join(ch, s), () => ch.end());
        });
      } else {
        const out = (s: net.Socket, host: string, port: number, ready?: (ok: boolean) => void) =>
          link.client.forwardOut(s.remoteAddress ?? '127.0.0.1', s.remotePort ?? 0, host, port, (e, ch) => {
            ready?.(!e);
            if (e) { if (!ready) s.destroy(); return; }
            if (s.destroyed) { ch.end(); return; }
            join(s, ch);
          });
        l.server = net.createServer(s => {
          s.on('error', () => {});
          if (t.type === 'L') return void out(s, t.destHost, t.destPort);
          socksTarget(s).then(d => out(s, d.host, d.port, ok => {
            const r = Buffer.from([5, ok ? 0 : 5, 0, 1, 0, 0, 0, 0, 0, 0]);
            if (ok) s.write(r); else s.end(r);
          }), () => s.destroySoon());
        });
        await new Promise<void>((ok, no) => { l.server!.once('error', no); l.server!.listen(t.bindPort, t.bindHost, ok); });
        l.server.on('error', () => {});
      }
      if (l.stopped) this.cleanup(l);
      else this.push(l, { status: 'running', error: undefined });
    } catch (e) {
      const msg = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${t.bindPort} is already in use` : errText(e);
      this.finish(l, 'error', msg);
      throw new Error(msg, { cause: e });
    }
  }

  private cleanup(l: Live): void { l.stopped = true; l.server?.close(); for (const s of [...l.socks]) s.destroy(); l.link?.end(); }
  private finish(l: Live, status: 'stopped' | 'error', error?: string): void { this.cleanup(l); this.push(l, { status, error, conns: 0 }); }
  stop(id: string): void { const l = this.map.get(id); if (l) this.finish(l, 'stopped'); }
  stopAll(): void { for (const id of this.map.keys()) this.stop(id); this.map.clear(); }
}
