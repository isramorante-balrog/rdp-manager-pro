import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { detect, fromSshConfig, mremoteDecrypt, parseCsv, toCsv, toRdpFile } from '../../src/main/importers.ts';
import { newItem } from '../../src/shared/types.ts';

// Published by mRemoteNG in its own test resources.
const PROTECTED = '8LmIO3+MWBY0zTmfjfOEdCGxhTAwnlohb1veTGNZFt6lAYvY2UOzWyjVzkx6V93smpbP0ZOuexN15u7rvwJEjawC';
const enc = (s: string, pw: string) => { const salt = randomBytes(16), iv = randomBytes(16), c = createCipheriv('aes-256-gcm', pbkdf2Sync(pw, salt, 1000, 32, 'sha1'), iv, { authTagLength: 16 }); c.setAAD(salt); return Buffer.concat([salt, iv, c.update(s), c.final(), c.getAuthTag()]).toString('base64'); };
const mr = (prot: string, pw: string) => `<?xml version="1.0" encoding="utf-8"?><mrng:Connections xmlns:mrng="http://mremoteng.org" Name="Connections" EncryptionEngine="AES" BlockCipherMode="GCM" KdfIterations="1000" FullFileEncryption="false" Protected="${prot}" ConfVersion="2.6"><Node Name="Prod &amp; más" Type="Container" Username="adm" Domain="CORP" Password="${enc('clave', pw)}"><Node Name="dc1" Type="Connection" Hostname="10.0.0.1" Protocol="RDP" Port="3390" InheritUsername="true" InheritPassword="true"/><Node Name="ssh" Type="Connection" Hostname="h" Protocol="SSH2" Port="22" Username="root" Password="${enc('pä$$', pw)}"/><Node Name="x" Type="Connection" Hostname="h" Protocol="ICA"/></Node></mrng:Connections>`;

test('mRemoteNG: official vector, tree, inheritance and passwords', () => {
  expect(mremoteDecrypt(PROTECTED, 'mR3m', 1000)).toBe('ThisIsNotProtected');
  const r = detect('confCons.xml', mr(PROTECTED, 'mR3m'));
  expect(r.items.map(i => i.name)).toEqual(['Prod & más', 'dc1', 'ssh']);
  expect(r.items[0]).toMatchObject({ kind: 'folder', domain: 'CORP', password: 'clave' });
  expect(r.items[1]).toMatchObject({ port: 3390, credMode: 'inherit', parentId: r.items[0]!.id });
  expect(r.items[2]).toMatchObject({ protocol: 'ssh', password: 'pä$$' });
  expect(r.warnings).toHaveLength(1);
});
test('mRemoteNG with a custom password asks for it', () => {
  const t = mr(enc('ThisIsProtected', 'propia'), 'propia');
  expect(detect('c.xml', t).needsPassword).toBe(true);
  expect(detect('c.xml', t, 'propia').items[2]!.password).toBe('pä$$');
});
test('RDCMan groups and servers', () => {
  const r = detect('a.rdg', '<RDCMan programVersion="2.90"><file><properties><name>Lab</name></properties><group><properties><name>G</name></properties><logonCredentials inherit="None"><userName>u</userName><domain>d</domain><password>AQAA</password></logonCredentials><server><properties><displayName>S1</displayName><name>10.1.1.1</name></properties></server></group></file></RDCMan>');
  expect(r.items.map(i => i.name)).toEqual(['Lab', 'G', 'S1']);
  expect(r.items[2]).toMatchObject({ host: '10.1.1.1', credMode: 'inherit' });
  expect(r.warnings).toHaveLength(1);
});
test('.rdp in and out', () => {
  const i = detect('Oficina.rdp', 'full address:s:srv.local:3390\r\nusername:s:CORP\\ana\r\n').items[0]!;
  expect(i).toMatchObject({ name: 'Oficina', host: 'srv.local', port: 3390, username: 'ana', domain: 'CORP' });
  const out = toRdpFile(newItem({ host: 'h\r\nalternate shell:s:evil', port: 3389 }), 'u', '');
  expect(out).not.toMatch(/^alternate shell/m);
});
test('ssh config: wildcards, first value wins, jump hosts', () => {
  const r = fromSshConfig('Host bastion\n  HostName b.example\n  User ops\nHost app-*\n  ProxyJump ops@bastion:22\n  User deploy\nHost app-1\n  HostName 10.0.0.5\n  Port 2200\nHost *\n  User nobody\n');
  const by = Object.fromEntries(r.items.map(i => [i.name, i]));
  expect(Object.keys(by)).toEqual(['bastion', 'app-1']);
  expect(by['app-1']).toMatchObject({ host: '10.0.0.5', port: 2200, username: 'deploy', jumpId: by['bastion']!.id });
  expect(by['bastion']!.username).toBe('ops');
});
test('CSV: quotes, semicolons, folders and formula protection', () => {
  expect(parseCsv('a,b\n"x, ""y""","l1\nl2"\n')).toEqual([['a', 'b'], ['x, "y"', 'l1\nl2']]);
  const r = detect('x.csv', 'nombre;servidor;protocolo;carpeta\nUno;10.0.0.1;ssh;A/B\nDos;10.0.0.2;rdp;A\n');
  expect(r.items.filter(i => i.kind === 'folder').map(i => i.name)).toEqual(['A', 'B']);
  const csv = toCsv([newItem({ name: '=cmd()', host: 'h', password: 'secreta' })]);
  expect(csv).toContain("'=cmd()"); expect(csv).not.toContain('secreta');
});
test('PuTTY and MobaXterm', () => {
  const p = detect('p.reg', 'Windows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Mi%20server]\r\n"HostName"="root@10.0.0.9"\r\n"PortNumber"=dword:000008ae\r\n"Protocol"="ssh"\r\n');
  expect(p.items[0]).toMatchObject({ name: 'Mi server', host: '10.0.0.9', username: 'root', port: 2222 });
  const m = detect('m.mxtsessions', '[Bookmarks]\nSubRep=\nImgNum=42\n[Bookmarks_1]\nSubRep=Prod\\Web\nImgNum=41\nweb1=#109#0%10.0.0.1%22%admin%%-1\nwin=#91#4%10.0.0.2%3389%adm%0\n');
  expect(m.items.map(i => [i.name, i.kind])).toEqual([['Prod', 'folder'], ['Web', 'folder'], ['web1', 'connection'], ['win', 'connection']]);
  expect(m.items[3]).toMatchObject({ protocol: 'rdp', username: 'adm' });
});
test('unknown files are refused', () => { expect(() => detect('x.bin', 'nada')).toThrow('not recognised'); });
