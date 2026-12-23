// A small SSH and SFTP server, plus a web page to reach through tunnels. User demo, password Secreta-1.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { generateKeyPairSync } from 'node:crypto';

const { Server, utils: { sftp: S } } = createRequire(import.meta.url)('ssh2');
const key = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }).privateKey;
export const web = createServer((_q, r) => r.end('tunnel-ok'));
await new Promise(r => web.listen(0, '127.0.0.1', r));
export const FILE = Buffer.from('contenido remoto ñ\n');
export const ssh = new Server({ hostKeys: [key] }, c => {
  c.on('error', () => {});
  c.on('authentication', a => a.method === 'password' && a.username === 'demo' && a.password === 'Secreta-1' ? a.accept() : a.reject(['password']));
  c.on('session', acc => {
    const s = acc();
    s.on('pty', a => a?.()); s.on('window-change', a => a?.()); s.on('exec', (_a, rej) => rej());
    s.on('shell', a => { const ch = a(); ch.write('listo$ '); ch.on('data', d => { const t = d.toString().replace(/\r/g, '\r\n'); ch.write(t); if (/exit/.test(t)) ch.end(); }); });
    s.on('sftp', a => {
      const f = a(); let done = false; const attrs = { mode: 0o100644, uid: 0, gid: 0, size: FILE.length, atime: 1, mtime: 1 };
      f.on('REALPATH', (id, p) => f.name(id, [{ filename: p === '.' ? '/' : p, longname: '', attrs: {} }]));
      f.on('OPENDIR', id => { done = false; f.handle(id, Buffer.from('d')); });
      f.on('READDIR', id => { if (done) return f.status(id, S.STATUS_CODE.EOF); done = true; f.name(id, [{ filename: 'remoto.txt', longname: '-rw-r--r-- 1 demo demo', attrs }]); });
      f.on('OPEN', id => f.handle(id, Buffer.from('f'))); f.on('CLOSE', id => f.status(id, S.STATUS_CODE.OK));
      for (const e of ['STAT', 'LSTAT', 'FSTAT']) f.on(e, id => f.attrs(id, attrs));
      f.on('READ', (id, _h, at, n) => at >= FILE.length ? f.status(id, S.STATUS_CODE.EOF) : f.data(id, FILE.subarray(at, at + n)));
    });
  });
  c.on('tcpip', async (acc, _r, i) => { const ch = acc(); const n = (await import('node:net')).connect(i.destPort, i.destIP); n.on('error', () => ch.end()); ch.pipe(n).pipe(ch); });
});
await new Promise(r => ssh.listen(0, '127.0.0.1', r));
