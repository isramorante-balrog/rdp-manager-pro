import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { newItem, PROTOCOLS, type ImportResult, type Item, type Protocol } from '../shared/types.ts';

const xml = (t: string) => new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseAttributeValue: false, parseTagValue: false, processEntities: true }).parse(t.replace(/^\uFEFF/, '')) as Record<string, unknown>;
type Node = Record<string, unknown>;
const list = (v: unknown): Node[] => v === undefined || v === '' ? [] : (Array.isArray(v) ? v : [v]) as Node[];
const str = (v: unknown): string => typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
const yes = (v: unknown): boolean => str(v).toLowerCase() === 'true';

/** mRemoteNG AES-256-GCM: salt(16) + nonce(16) + ciphertext + tag(16), PBKDF2-SHA1, salt as AAD. */
export function mremoteDecrypt(b64: string, password: string, iterations: number): string {
  if (!b64) return '';
  const b = Buffer.from(b64, 'base64');
  if (b.length < 48) throw new Error('Bad ciphertext');
  const salt = b.subarray(0, 16);
  const key = pbkdf2Sync(Buffer.from(password, 'latin1'), salt, Math.min(Math.max(iterations, 1000), 5_000_000), 32, 'sha1');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(16, 32), { authTagLength: 16 });
  d.setAAD(salt);
  d.setAuthTag(b.subarray(b.length - 16));
  return Buffer.concat([d.update(b.subarray(32, b.length - 16)), d.final()]).toString('utf8');
}

const MR_PROTO: Record<string, Protocol> = { RDP: 'rdp', VNC: 'vnc', ARD: 'vnc', SSH1: 'ssh', SSH2: 'ssh', TELNET: 'telnet', HTTP: 'web', HTTPS: 'web' };

export function fromMremoteng(text: string, password?: string): ImportResult {
  const root = Object.entries(xml(text)).find(([k]) => k.replace(/^.*:/, '') === 'Connections')?.[1] as Node | undefined;
  if (!root) throw new Error('This is not an mRemoteNG file');
  if (yes(root['@FullFileEncryption'])) throw new Error('This file is fully encrypted. In mRemoteNG turn off "Encrypt complete connection file" and save it again.');
  const iter = Number(root['@KdfIterations']) || 1000;
  const gcm = str(root['@BlockCipherMode']) === 'GCM' && str(root['@EncryptionEngine']) === 'AES';
  const pass = password || 'mR3m';
  const warnings: string[] = [];
  if (gcm && root['@Protected']) {
    try { mremoteDecrypt(str(root['@Protected']), pass, iter); } catch { return { items: [], warnings: [], needsPassword: true }; }
  } else if (!gcm) warnings.push('Passwords use an older encryption and were not imported.');
  // One key per salt makes this slow for big files, so repeated values are cached.
  const cache = new Map<string, string>();
  let bad = 0, skipped = 0;
  const secret = (v: unknown): string => {
    const s = str(v);
    if (!s || !gcm) return '';
    if (!cache.has(s)) { try { cache.set(s, mremoteDecrypt(s, pass, iter)); } catch { bad++; cache.set(s, ''); } }
    return cache.get(s)!;
  };
  const items: Item[] = [];
  const walk = (n: Node, parentId: string | null, i: number) => {
    const folder = str(n['@Type']) === 'Container';
    const pr = MR_PROTO[str(n['@Protocol']).toUpperCase()];
    if (!folder && !pr) { skipped++; return; }
    const protocol = pr ?? 'rdp';
    const inherits = yes(n['@InheritPassword']) && yes(n['@InheritUsername']);
    const username = str(n['@Username']), host = str(n['@Hostname']);
    const it = newItem({
      kind: folder ? 'folder' : 'connection', parentId, name: str(n['@Name']) || host, order: i, protocol, host,
      port: Number(n['@Port']) || PROTOCOLS[protocol].port, username, domain: str(n['@Domain']),
      credMode: inherits ? 'inherit' : folder && !username && !n['@Password'] ? 'inherit' : 'own',
      notes: str(n['@Descr']), mac: str(n['@MacAddress']) || undefined,
      options: protocol === 'web' ? { url: /^https?:/i.test(host) ? host : `${str(n['@Protocol']).toLowerCase()}://${host}` } : protocol === 'rdp' && !folder ? { rdpNla: n['@UseCredSsp'] === undefined || yes(n['@UseCredSsp']) } : {},
    });
    if (it.credMode === 'own') it.password = secret(n['@Password']);
    items.push(it);
    list(n['Node']).forEach((c, k) => walk(c, it.id, k));
  };
  list(root['Node']).forEach((c, k) => walk(c, null, k));
  if (bad) warnings.push(`${bad} passwords could not be decrypted.`);
  if (skipped) warnings.push(`${skipped} connections use protocols that are not supported and were skipped.`);
  return { items, warnings };
}

export function fromRdcman(text: string): ImportResult {
  const root = xml(text)['RDCMan'] as Node | undefined;
  if (!root) throw new Error('This is not an RDCMan file');
  const items: Item[] = [];
  let enc = 0;
  const creds = (n: Node): Partial<Item> => {
    const c = list(n['logonCredentials'])[0];
    if (!c || str(c['@inherit']) === 'FromParent') return { credMode: 'inherit' };
    if (c['password']) enc++;
    return { credMode: 'own', username: str(c['userName']), domain: str(c['domain']) };
  };
  const walk = (n: Node, parentId: string | null) => {
    const props = list(n['properties'])[0] ?? {};
    const g = newItem({ kind: 'folder', parentId, name: str(props['name']) || 'RDCMan', order: items.length, ...creds(n) });
    items.push(g);
    list(n['group']).forEach(c => walk(c, g.id));
    list(n['server']).forEach(s => {
      const p = list(s['properties'])[0] ?? s;
      const host = str(p['name']);
      items.push(newItem({ parentId: g.id, name: str(p['displayName']) || host, host, order: items.length, notes: str(p['comment']), port: Number(list(s['connectionSettings'])[0]?.['port']) || 3389, ...creds(s) }));
    });
  };
  list(root['file']).forEach(f => walk(f, null));
  return { items, warnings: enc ? [`${enc} passwords are tied to the Windows user that saved them and cannot be imported.`] : [] };
}

export function fromRdpFile(text: string, name: string): ImportResult {
  const v = new Map<string, string>();
  for (const l of text.split(/\r?\n/)) { const m = /^([^:]+):[isb]:(.*)$/.exec(l.trim()); if (m) v.set(m[1]!.toLowerCase(), m[2]!); }
  let host = v.get('full address') ?? '', port = Number(v.get('server port')) || 3389;
  if (!host) throw new Error('The .rdp file has no address');
  const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(host);
  if (m) { host = m[1]!; port = Number(m[2]); }
  host = host.replace(/^\[|\]$/g, '');
  let username = v.get('username') ?? '', domain = v.get('domain') ?? '';
  const bs = username.indexOf('\\');
  if (bs > 0) { domain = username.slice(0, bs); username = username.slice(bs + 1); }
  return {
    items: [newItem({ name, host, port, username, domain, credMode: 'ask', options: { rdpNla: v.get('enablecredsspsupport') !== '0' } })],
    warnings: v.get('gatewayhostname') ? ['This connection uses an RD Gateway: open it with the native client, or reach it through an SSH jump host.'] : [],
  };
}

export function fromSshConfig(text: string): ImportResult {
  const blocks: { hosts: string[]; o: Record<string, string> }[] = [];
  let cur: { hosts: string[]; o: Record<string, string> } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.+?)\s*$/.exec(raw);
    if (!m || raw.trim().startsWith('#')) continue;
    const k = m[1]!.toLowerCase(), v = m[2]!.replace(/^"(.*)"$/, '$1');
    if (k === 'host') { cur = { hosts: v.split(/\s+/), o: {} }; blocks.push(cur); }
    else if (k === 'match') cur = null;
    else if (cur) cur.o[k] ??= v; // the first value wins, as in OpenSSH
  }
  const named = new Map<string, Record<string, string>>();
  for (const b of blocks) for (const h of b.hosts) if (!/[*?!]/.test(h)) named.set(h, { ...b.o, ...named.get(h) });
  const glob = (p: string, h: string) => new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$').test(h);
  for (const [h, o] of named) for (const b of blocks) {
    if (b.hosts.includes(h) || b.hosts.some(p => p.startsWith('!') && glob(p.slice(1), h))) continue;
    if (b.hosts.some(p => /[*?]/.test(p) && !p.startsWith('!') && glob(p, h))) for (const [k, v] of Object.entries(b.o)) o[k] ??= v;
  }
  const byName = new Map<string, Item>();
  const warnings: string[] = [];
  let i = 0;
  for (const [h, o] of named) byName.set(h, newItem({ protocol: 'ssh', name: h, host: (o.hostname ?? h).replace(/%h/g, h), port: Number(o.port) || 22, username: o.user ?? '', credMode: 'own', order: i++, notes: o.identityfile ? `IdentityFile ${o.identityfile}` : '', options: { useAgent: true, agentForward: o.forwardagent === 'yes' } }));
  for (const [h, o] of named) {
    const j = o.proxyjump?.split(',').pop()?.replace(/^.*@/, '').replace(/:\d+$/, '');
    if (!j || j === 'none') continue;
    const hop = byName.get(j);
    if (hop) byName.get(h)!.jumpId = hop.id; else warnings.push(`${h}: jump host ${j} is not defined as a Host.`);
  }
  if ([...named.values()].some(o => o.identityfile)) warnings.push('Key files are not copied. They work through the SSH agent, or you can load them as a saved credential.');
  return { items: [...byName.values()], warnings };
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], f = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  const first = s.slice(0, s.search(/[\r\n]|$/));
  const sep = first.includes(';') && !first.includes(',') ? ';' : ',';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === sep) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x)) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some(x => x)) rows.push(row);
  return rows;
}

export function fromCsv(text: string): ImportResult {
  const [head, ...rows] = parseCsv(text);
  if (!head) throw new Error('The CSV file is empty');
  const h = head.map(x => x.trim().toLowerCase());
  const col = (...n: string[]) => h.findIndex(x => n.includes(x));
  const c = { name: col('name', 'nombre'), host: col('host', 'hostname', 'address', 'ip', 'servidor'), proto: col('protocol', 'protocolo'), port: col('port', 'puerto'), user: col('username', 'user', 'usuario'), pass: col('password', 'contraseña'), dom: col('domain', 'dominio'), folder: col('folder', 'group', 'carpeta', 'grupo'), notes: col('notes', 'notas', 'description'), tags: col('tags', 'etiquetas') };
  if (c.host < 0) throw new Error('The CSV needs a "host" column');
  const items: Item[] = [], folders = new Map<string, string>(), warnings: string[] = [];
  rows.forEach((r, i) => {
    const g = (k: keyof typeof c) => c[k] < 0 ? '' : (r[c[k]] ?? '').trim();
    const pr = (g('proto') || 'rdp').toLowerCase().replace(/^ssh2$/, 'ssh') as Protocol;
    if (!(pr in PROTOCOLS) || (!g('host') && pr !== 'local')) { warnings.push(`Row ${i + 2} was skipped.`); return; }
    let parentId: string | null = null, acc = '';
    for (const part of g('folder').split('/').map(x => x.trim()).filter(Boolean)) {
      acc += '/' + part;
      if (!folders.has(acc)) { const f = newItem({ kind: 'folder', name: part, parentId, credMode: 'inherit', order: i }); items.push(f); folders.set(acc, f.id); }
      parentId = folders.get(acc)!;
    }
    items.push(newItem({ parentId, protocol: pr, name: g('name') || g('host'), host: g('host'), port: Number(g('port')) || PROTOCOLS[pr].port, username: g('user'), domain: g('dom'), password: c.pass < 0 ? '' : r[c.pass] ?? '', credMode: g('user') || g('pass') ? 'own' : parentId ? 'inherit' : 'ask', notes: g('notes'), tags: g('tags').split(/[,;|]/).map(t => t.trim()).filter(Boolean), order: i }));
  });
  return { items, warnings };
}

export function toCsv(items: Item[]): string {
  // A leading = + - @ would run as a formula when the file is opened in a spreadsheet.
  const q = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t]/.test(s)) s = `'${s}`; return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const byId = new Map(items.map(i => [i.id, i]));
  const folder = (i: Item) => { const p: string[] = []; const seen = new Set<string>(); for (let f = i.parentId ? byId.get(i.parentId) : undefined; f && !seen.has(f.id); f = f.parentId ? byId.get(f.parentId) : undefined) { seen.add(f.id); p.unshift(f.name.replace(/\//g, '-')); } return p.join('/'); };
  return ['name,protocol,host,port,username,domain,folder,tags,notes', ...items.filter(i => i.kind === 'connection').map(i => [i.name, i.protocol, i.host, i.port, i.username, i.domain, folder(i), i.tags.join('|'), i.notes].map(q).join(','))].join('\r\n') + '\r\n';
}

export function fromPuttyReg(text: string): ImportResult {
  const items: Item[] = [];
  for (const sec of text.replace(/^\uFEFF/, '').split(/\r?\n(?=\[)/)) {
    const m = /^\[.*\\PuTTY\\Sessions\\([^\]\\]+)\]/i.exec(sec);
    if (!m) continue;
    const s = (k: string) => new RegExp(`^"${k}"="(.*)"\\s*$`, 'm').exec(sec)?.[1]?.replace(/\\(.)/g, '$1') ?? '';
    const n = (k: string) => { const d = new RegExp(`^"${k}"=dword:([0-9a-f]+)`, 'mi').exec(sec); return d ? parseInt(d[1]!, 16) : 0; };
    const pr = s('Protocol'); let host = s('HostName'), user = s('UserName');
    if (!host || (pr !== 'ssh' && pr !== 'telnet')) continue;
    const at = host.lastIndexOf('@');
    if (at > 0) { user ||= host.slice(0, at); host = host.slice(at + 1); }
    let name = m[1]!; try { name = decodeURIComponent(name); } catch { /* keep the raw name */ }
    items.push(newItem({ protocol: pr, name, host, port: n('PortNumber') || PROTOCOLS[pr].port, username: user, credMode: 'own', order: items.length }));
  }
  if (!items.length) throw new Error('No PuTTY sessions were found in the file');
  return { items, warnings: [] };
}

const MOBA: Record<string, Protocol> = { 0: 'ssh', 1: 'telnet', 4: 'rdp', 5: 'vnc', 6: 'ftp', 7: 'sftp' };
export function fromMoba(text: string): ImportResult {
  const items: Item[] = [], folders = new Map<string, string>();
  let parentId: string | null = null, skipped = 0;
  for (const l of text.split(/\r?\n/)) {
    const sub = /^SubRep=(.*)$/.exec(l);
    if (sub) {
      parentId = null; let acc = '';
      for (const p of sub[1]!.split('\\').filter(Boolean)) {
        acc += '\\' + p;
        if (!folders.has(acc)) { const f = newItem({ kind: 'folder', name: p, parentId, credMode: 'inherit', order: items.length }); items.push(f); folders.set(acc, f.id); }
        parentId = folders.get(acc)!;
      }
      continue;
    }
    const m = /^([^=]+)=\s*#\d+#(\d+)%([^%]*)%([^%]*)%([^%]*)/.exec(l);
    if (!m) continue;
    const pr = MOBA[m[2]!];
    if (!pr || !m[3]) { skipped++; continue; }
    // VNC sessions have no user in that position.
    items.push(newItem({ parentId, protocol: pr, name: m[1]!.trim(), host: m[3], port: Number(m[4]) || PROTOCOLS[pr].port, username: pr === 'vnc' || /^(<|\[|-?\d+$)/.test(m[5]!) ? '' : m[5]!, credMode: 'ask', order: items.length }));
  }
  if (!items.length) throw new Error('No MobaXterm sessions were found in the file');
  return { items, warnings: ['MobaXterm does not export passwords, so they will be asked for on first use.', ...(skipped ? [`${skipped} sessions of unsupported types were skipped.`] : [])] };
}

export function detect(name: string, text: string, password?: string): ImportResult {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const base = name.replace(/\.[^.]+$/, '');
  if (ext === 'rdp') return fromRdpFile(text, base);
  if (ext === 'rdg' || /<RDCMan\b/.test(text)) return fromRdcman(text);
  if (ext === 'xml') return fromMremoteng(text, password);
  if (ext === 'reg') return fromPuttyReg(text);
  if (ext === 'mxtsessions' || /^SubRep=/m.test(text)) return fromMoba(text);
  if (ext === 'csv') return fromCsv(text);
  if (/^\s*Host\s+/m.test(text)) return fromSshConfig(text);
  throw new Error('The format of this file was not recognised');
}

/** The .rdp file for the system client. Passwords are never written to it. */
export function toRdpFile(i: Item, username: string, domain: string): string {
  const clean = (s: string) => s.replace(/[\r\n]/g, '');
  const host = i.host.includes(':') ? `[${i.host}]` : i.host;
  return [`full address:s:${clean(host)}:${i.port}`, `username:s:${clean(domain ? `${domain}\\${username}` : username)}`, 'screen mode id:i:2', 'use multimon:i:0', 'audiomode:i:0', 'redirectclipboard:i:1', 'redirectprinters:i:1', 'drivestoredirect:s:', `enablecredsspsupport:i:${i.options.rdpNla === false ? 0 : 1}`, 'authentication level:i:2', 'prompt for credentials:i:0', 'smart sizing:i:1', 'dynamic resolution:i:1', ''].join('\r\n');
}
