import { X509Certificate, createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import tls from 'node:tls';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Item } from '../shared/types.ts';
import { checkTrust, errText, type Ctx, type Peer } from './context.ts';
import { buildError, buildResponse, negotiation, parseRequest, setAutologon } from './rdcleanpath.ts';
import { Cancelled, openSocket } from './ssh.ts';

const RDP_FAILURES: Record<number, string> = {
  1: 'The server requires TLS', 2: 'The server does not allow TLS', 3: 'The server has no TLS certificate',
  4: 'Inconsistent security flags', 5: 'The server requires network level authentication (NLA)', 6: 'The server requires TLS with user authentication',
};

interface Ticket { item: Item; peer: Peer; until: number }

/** One TPKT frame: the X.224 answer may arrive split or with more bytes behind it. */
export function readTpkt(s: Duplex, timeout = 15000): Promise<Buffer> {
  return new Promise((ok, no) => {
    let buf = Buffer.alloc(0);
    const off = () => { clearTimeout(t); s.off('data', on); s.off('close', bad); s.off('error', bad); s.pause(); };
    const bad = (e?: unknown) => { off(); no(e instanceof Error ? e : new Error('The RDP server closed the connection')); };
    const on = (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (buf.length < 4) return;
      if (buf[0] !== 3) return bad(new Error('The server did not answer with RDP'));
      const n = buf.readUInt16BE(2);
      if (buf.length < n) return;
      off();
      if (buf.length > n) s.unshift(buf.subarray(n));
      ok(buf.subarray(0, n));
    };
    const t = setTimeout(() => bad(new Error('The RDP server did not answer in time')), timeout);
    s.on('data', on); s.on('close', bad); s.on('error', bad);
  });
}

/**
 * WebSocket bridge for the RDP and VNC engines, which run in the window.
 * It listens on loopback only and every connection needs a single-use ticket.
 */
export class Gateway {
  private server = http.createServer((_q, r) => { r.writeHead(404); r.end(); });
  private wss = new WebSocketServer({ noServer: true, maxPayload: 64 << 20, perMessageDeflate: false });
  private tickets = new Map<string, Ticket>();
  private live = new Set<WebSocket>();
  /** Last failure per ticket, because the RDP engine only reports a generic code. */
  private errors = new Map<string, string>();
  constructor(private ctx: Ctx) {}

  async listen(): Promise<void> {
    this.server.on('upgrade', (req, sock, head) => {
      const id = (req.url ?? '').slice(1);
      const t = this.tickets.get(id);
      this.tickets.delete(id);
      if (!t || t.until < Date.now()) { sock.destroy(); return; }
      this.wss.handleUpgrade(req, sock, head, ws => {
        this.live.add(ws);
        ws.on('close', () => this.live.delete(ws));
        const run = t.item.protocol === 'rdp' ? this.rdp(ws, t) : this.raw(ws, t);
        run.catch(e => {
          this.errors.set(id, e instanceof Cancelled ? 'CANCELLED' : errText(e));
          if (ws.readyState === ws.OPEN) { if (t.item.protocol === 'rdp') ws.send(buildError()); ws.close(1011, errText(e).slice(0, 100)); }
        });
      });
    });
    await new Promise<void>((ok, no) => { this.server.once('error', no); this.server.listen(0, '127.0.0.1', ok); });
  }

  ticket(peer: Peer, item: Item): string {
    const id = randomBytes(24).toString('hex');
    for (const [k, t] of this.tickets) if (t.until < Date.now()) this.tickets.delete(k);
    this.tickets.set(id, { item, peer, until: Date.now() + 60000 });
    return `ws://127.0.0.1:${(this.server.address() as AddressInfo).port}/${id}`;
  }

  takeError(url: string): string | undefined { const id = url.slice(url.lastIndexOf('/') + 1); const e = this.errors.get(id); this.errors.delete(id); return e; }

  private relay(ws: WebSocket, s: Duplex, outgoing?: (d: Buffer) => boolean): void {
    s.on('data', (d: Buffer) => {
      if (ws.readyState !== ws.OPEN) return;
      ws.send(d, () => { if (ws.bufferedAmount < 1 << 20 && s.isPaused()) s.resume(); });
      if (ws.bufferedAmount > 8 << 20) s.pause();
    });
    let watch = outgoing;
    ws.on('message', (d: Buffer) => { if (watch?.(d)) watch = undefined; if (!s.destroyed) s.write(d); });
    s.on('close', () => ws.close()); s.on('error', () => ws.close());
    ws.on('close', () => s.destroy()); ws.on('error', () => s.destroy());
    s.resume();
  }

  private async raw(ws: WebSocket, t: Ticket): Promise<void> {
    // The server speaks first in VNC, but keep anything the client sends early.
    const early: Buffer[] = [];
    const hold = (d: Buffer) => { early.push(d); };
    ws.on('message', hold);
    const s = await openSocket(this.ctx, t.peer, t.item);
    ws.off('message', hold);
    if (ws.readyState !== ws.OPEN) { s.destroy(); return; }
    this.relay(ws, s);
    for (const d of early) s.write(d);
  }

  private async rdp(ws: WebSocket, t: Ticket): Promise<void> {
    const first = await new Promise<Buffer>((ok, no) => { ws.once('message', d => ok(d as Buffer)); ws.once('close', () => no(new Error('Closed'))); });
    const req = parseRequest(first);
    // The destination is the one stored in the ticket, never the one in the message.
    const { host, port, options } = t.item;
    const sock = await openSocket(this.ctx, t.peer, t.item);
    ws.once('close', () => sock.destroy());
    try {
      if (req.pcb) sock.write(req.pcb);
      sock.write(req.x224);
      const x224 = await readTpkt(sock);
      const neg = negotiation(x224);
      if (neg && 'failure' in neg) throw new Error(RDP_FAILURES[neg.failure] ?? `RDP negotiation failed (${neg.failure})`);
      if (!neg || neg.selected === 0) throw new Error('This server only offers the old RDP security without TLS, which is not safe. Use the native client if you must connect.');
      const secure = await new Promise<tls.TLSSocket>((ok, no) => {
        const s = tls.connect({
          socket: sock, servername: /^[\d.]+$|:/.test(host) ? undefined : host,
          rejectUnauthorized: false, // identity is checked right below, before any credential is sent
          minVersion: options.rdpLegacyTls ? 'TLSv1' : 'TLSv1.2',
        }, () => { s.off('error', no); ok(s); });
        s.once('error', no);
      });
      const cert = secure.getPeerCertificate(true);
      if (!cert.raw) throw new Error('The server did not present a certificate');
      if (!secure.authorized) {
        const fp = 'SHA256:' + createHash('sha256').update(cert.raw).digest('hex').toUpperCase().match(/../g)!.join(':');
        const x = new X509Certificate(cert.raw);
        secure.pause();
        if (!await checkTrust(this.ctx, t.peer, 'tls', host, port, fp, `${x.subject.replace(/\n/g, ', ')} · ${x.validTo}`)) throw new Cancelled();
      }
      const chain: Buffer[] = [];
      for (let c: tls.DetailedPeerCertificate | undefined = cert; c?.raw && !chain.some(b => b.equals(c!.raw)); c = c.issuerCertificate) chain.push(c.raw);
      if (ws.readyState !== ws.OPEN) { secure.destroy(); return; }
      ws.send(buildResponse(`${host}:${port}`, x224, chain));
      this.relay(ws, secure, neg.selected === 1 ? setAutologon : undefined);
    } catch (e) { sock.destroy(); throw e; }
  }

  closeAll(): void { this.tickets.clear(); for (const w of this.live) w.terminate(); }
}
