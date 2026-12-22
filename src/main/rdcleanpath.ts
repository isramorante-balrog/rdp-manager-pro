/** Minimal DER codec for the RDCleanPath handshake used by the IronRDP web client. */
const VERSION = 3390;

const len = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n]);
  const b: number[] = [];
  for (let t = n; t > 0; t = Math.floor(t / 256)) b.unshift(t & 0xff);
  return Buffer.from([0x80 | b.length, ...b]);
};
const tlv = (tag: number, body: Buffer): Buffer => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const ctx = (n: number, body: Buffer): Buffer => tlv(0xa0 + n, body);
const int = (v: number): Buffer => {
  const b: number[] = [];
  for (let t = v; t > 0; t = Math.floor(t / 256)) b.unshift(t & 0xff);
  if (!b.length || b[0]! & 0x80) b.unshift(0);
  return tlv(2, Buffer.from(b));
};
const oct = (b: Buffer): Buffer => tlv(4, b);

function read(buf: Buffer, at: number): { tag: number; body: Buffer; next: number } {
  if (at + 2 > buf.length) throw new Error('Truncated RDCleanPath message');
  const tag = buf[at]!;
  let l = buf[at + 1]!, p = at + 2;
  if (l & 0x80) {
    const n = l & 0x7f;
    if (n < 1 || n > 4 || p + n > buf.length) throw new Error('Bad RDCleanPath length');
    l = buf.readUIntBE(p, n); p += n;
  }
  if (p + l > buf.length) throw new Error('Truncated RDCleanPath message');
  return { tag, body: buf.subarray(p, p + l), next: p + l };
}

export interface CleanPathRequest { destination: string; token: string; x224: Buffer; pcb?: string }

export function parseRequest(buf: Buffer): CleanPathRequest {
  const outer = read(buf, 0);
  if (outer.tag !== 0x30) throw new Error('Not an RDCleanPath message');
  let version = 0, destination = '', token = '', pcb: string | undefined, x224: Buffer | undefined;
  for (let p = 0; p < outer.body.length;) {
    const f = read(outer.body, p);
    p = f.next;
    const v = read(f.body, 0).body;
    switch (f.tag & 0x1f) {
      case 0: version = v.length <= 6 && v.length ? v.readUIntBE(0, v.length) : 0; break;
      case 2: destination = v.toString('utf8'); break;
      case 3: token = v.toString('utf8'); break;
      case 5: pcb = v.toString('utf8'); break;
      case 6: x224 = Buffer.from(v); break;
    }
  }
  if (version !== VERSION || !x224) throw new Error('Unsupported RDCleanPath message');
  return { destination, token, x224, pcb };
}

export const buildResponse = (addr: string, x224: Buffer, certs: Buffer[]): Buffer => tlv(0x30, Buffer.concat([
  ctx(0, int(VERSION)), ctx(6, oct(x224)), ctx(7, tlv(0x30, Buffer.concat(certs.map(oct)))), ctx(9, tlv(0x0c, Buffer.from(addr))),
]));

export const buildError = (code = 1): Buffer => tlv(0x30, Buffer.concat([ctx(0, int(VERSION)), ctx(1, tlv(0x30, ctx(0, int(code))))]));

/** The X.224 confirm says which security protocol the server picked, or why it refused. */
export function negotiation(x224: Buffer): { selected: number } | { failure: number } | null {
  if (x224.length < 19) return null;
  if (x224[11] === 2) return { selected: x224.readUInt32LE(15) };
  if (x224[11] === 3) return { failure: x224.readUInt32LE(15) };
  return null;
}

/**
 * Without NLA the user and password travel in the Client Info packet, and the server
 * only signs in by itself when INFO_AUTOLOGON is set. The RDP engine never sets it.
 * Returns true when this message was that packet, so the caller can stop looking.
 */
export function setAutologon(m: Buffer): boolean {
  // TPKT, X.224 data, MCS SendDataRequest, PER length, then the security header.
  if (m.length < 26 || m[0] !== 3 || m[4] !== 2 || m[5] !== 0xf0 || m[7] !== 0x64) return false;
  const p = m[13]! & 0x80 ? 15 : 14;
  if (m.readUInt16LE(p) !== 0x0040) return false;
  const at = p + 8;
  m.writeUInt32LE((m.readUInt32LE(at) | 0x8) >>> 0, at);
  return true;
}
