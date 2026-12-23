// Messages between the app and a browser: JSON for the structure, raw bytes for the rest.
export function encode(v: unknown): Uint8Array<ArrayBuffer> {
  const bins: Uint8Array[] = [];
  const walk = (x: unknown): unknown => {
    if (x instanceof Uint8Array) return { $bin: bins.push(x) - 1, n: x.byteLength };
    if (Array.isArray(x)) return x.map(y => y === undefined ? { $undef: 1 } : walk(y));
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
    return x;
  };
  const head = new TextEncoder().encode(JSON.stringify(walk(v)));
  const out = new Uint8Array(4 + head.length + bins.reduce((a, b) => a + b.byteLength, 0));
  new DataView(out.buffer).setUint32(0, head.length);
  out.set(head, 4);
  let at = 4 + head.length;
  for (const b of bins) { out.set(b, at); at += b.byteLength; }
  return out;
}
export function decode(d: Uint8Array): unknown {
  const n = new DataView(d.buffer, d.byteOffset, d.byteLength).getUint32(0);
  if (n > d.byteLength - 4) throw new Error('Broken message');
  let at = 4 + n;
  // Binary parts are numbered in the order they appear, so one pass in the same order finds them all.
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (!x || typeof x !== 'object') return x;
    const o = x as Record<string, unknown>;
    if (typeof o['$bin'] === 'number' && typeof o['n'] === 'number') { const b = d.slice(at, at + o['n']); at += o['n']; return b; }
    if (o['$undef'] === 1) return undefined;
    return Object.fromEntries(Object.entries(o).map(([k, y]) => [k, walk(y)]));
  };
  return walk(JSON.parse(new TextDecoder().decode(d.subarray(4, 4 + n))));
}
