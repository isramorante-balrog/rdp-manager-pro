import { PassThrough } from 'node:stream';
import { expect, test } from 'vitest';
import { newItem, parseQuick } from '../../src/shared/types.ts';
import { safeName } from '../../src/main/files.ts';
import { readTpkt } from '../../src/main/gateway.ts';
import { buildResponse, negotiation, parseRequest, setAutologon } from '../../src/main/rdcleanpath.ts';
import { jumpChain, redact, resolveCreds } from '../../src/main/resolve.ts';
import { Telnet } from '../../src/main/telnet.ts';
import { parseStats } from '../../src/main/terminals.ts';
import { emptyDoc } from '../../src/main/vault.ts';

test('quick connect parsing', () => {
  expect(parseQuick('ssh ana@srv:2222')).toMatchObject({ protocol: 'ssh', username: 'ana', host: 'srv', port: 2222 });
  expect(parseQuick('rdp://CORP\\ana@10.0.0.1')).toMatchObject({ protocol: 'rdp', domain: 'CORP', username: 'ana', port: 3389 });
  expect(parseQuick('10.0.0.1:5900')!.protocol).toBe('vnc');
  expect(parseQuick('[fe80::1]:22')).toMatchObject({ protocol: 'ssh', host: 'fe80::1' });
  expect(parseQuick('ana@srv')!.protocol).toBe('ssh');
  expect(parseQuick('srv')!.protocol).toBe('rdp');
  expect(parseQuick('ssh ana@srv -p 2200')!.port).toBe(2200);
  expect(parseQuick('https://a.b:8443/x')).toMatchObject({ protocol: 'web', port: 8443 });
  for (const bad of ['', '  ', 'a b c', 'h:99999', 'h:abc']) expect(parseQuick(bad)).toBeNull();
});

test('credentials are inherited through nested folders and loops end', () => {
  const d = emptyDoc();
  d.credentials.push({ id: 'c', updatedAt: 1, name: 'n', username: 'ana', domain: 'D', password: 'p' });
  d.items = [newItem({ id: 'a', kind: 'folder', credMode: 'saved', credentialId: 'c' }), newItem({ id: 'b', kind: 'folder', parentId: 'a', credMode: 'inherit' }), newItem({ id: 'x', parentId: 'b', credMode: 'inherit' })];
  expect(resolveCreds(d, d.items[2]!)).toMatchObject({ username: 'ana', password: 'p', ask: false });
  d.items[0]!.credMode = 'inherit'; d.items[0]!.parentId = 'b';
  expect(resolveCreds(d, d.items[2]!).ask).toBe(true);
});

test('jump hosts chain in order and loops are refused', () => {
  const d = emptyDoc();
  d.items = [newItem({ id: '1', protocol: 'ssh' }), newItem({ id: '2', protocol: 'ssh', jumpId: '1' }), newItem({ id: '3', jumpId: '2' })];
  expect(jumpChain(d, d.items[2]!).map(i => i.id)).toEqual(['1', '2']);
  d.items[0]!.jumpId = '2';
  expect(() => jumpChain(d, d.items[2]!)).toThrow('loop');
});

test('the interface never receives secrets', () => {
  const d = emptyDoc();
  d.items.push(newItem({ password: 'SECRETO' }));
  d.credentials.push({ id: 'c', updatedAt: 1, name: '', username: '', domain: '', password: 'SECRETO', privateKey: 'SECRETO', passphrase: 'SECRETO' });
  const r = redact(d);
  expect(JSON.stringify(r)).not.toContain('SECRETO');
  expect([r.items[0]!.hasPassword, r.credentials[0]!.hasKey]).toEqual([true, true]);
});

test('server file names cannot escape the destination folder', () => {
  for (const n of ['..', '.', '', '../x', 'a/b', 'a\0']) expect(() => safeName(n)).toThrow();
  expect(safeName('..notes é.txt')).toBe('..notes é.txt');
});

test('RDCleanPath messages', () => {
  const x = Buffer.from('030000130ed000001234000209080002000000', 'hex');
  expect(negotiation(x)).toEqual({ selected: 2 });
  expect(negotiation(Buffer.from('030000130ed000001234000300080005000000', 'hex'))).toEqual({ failure: 5 });
  // The response shares its layout with the request, so it doubles as input for the parser.
  const r = parseRequest(buildResponse('h:3389', x, [Buffer.alloc(300, 7)]));
  expect(r.x224.equals(x)).toBe(true);
  for (const bad of ['', '30', '3082', '30ff00', '020101']) expect(() => parseRequest(Buffer.from(bad, 'hex'))).toThrow();
});

test('autologon is set only on the client info packet', () => {
  const m = Buffer.from('0300003002f08064000003eb708120' + '40000000' + '00000000' + '33010000' + '00'.repeat(20), 'hex');
  expect(setAutologon(m)).toBe(true);
  expect(m.readUInt32LE(23)).toBe(0x13b);
  expect(setAutologon(Buffer.from('0300000802f08028', 'hex'))).toBe(false);
  expect(setAutologon(Buffer.alloc(64))).toBe(false);
});

test('TPKT frames split across packets keep the remainder', async () => {
  const s = new PassThrough(), p = readTpkt(s);
  s.write(Buffer.from([3, 0, 0])); s.write(Buffer.from([6, 1, 2, 9, 9]));
  expect([...await p]).toEqual([3, 0, 0, 6, 1, 2]);
  expect([...(s.read() as Buffer)]).toEqual([9, 9]);
});

test('telnet: negotiation split across chunks, escaping, no reply loops', () => {
  const sent: number[] = [], t = new Telnet({ write: (b: Buffer) => { sent.push(...b); return true; } } as never, 80, 24);
  expect(t.feed(Buffer.from([65, 255, 253])).toString()).toBe('A');
  expect(t.feed(Buffer.from([31, 66, 255, 255])).equals(Buffer.from([66, 255]))).toBe(true);
  expect(sent).toEqual([255, 251, 31, 255, 250, 31, 0, 80, 0, 24, 255, 240]);
  sent.length = 0; t.feed(Buffer.from([255, 253, 31, 255, 251, 1, 255, 251, 1])); expect(sent.slice(-3)).toEqual([255, 253, 1]);
  sent.length = 0; t.write('a\r'); expect(sent).toEqual([97, 13, 0]);
});

test('server statistics', () => {
  const out = (idle: number) => `cpu  100 0 100 ${idle} 0 0 0 0 0 0\nMemTotal: 1000 kB\nMemAvailable: 250 kB\n/dev/sda1 100 40 60 40% /\n0.50 0.40 0.30 1/200 999\n90061.5 100.0\n`;
  const a = parseStats(out(800), null)!, b = parseStats(out(850), { idle: a.cpu.idle, total: a.cpu.total - 50 })!;
  expect(b.stats).toMatchObject({ mem: 75, disk: 40, load: 0.5, uptime: 90061.5 });
  expect(parseStats('command not found', null)).toBeNull();
});
