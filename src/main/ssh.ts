import { createHash } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import type { Duplex } from 'node:stream';
import ssh2, { type Client, type ConnectConfig } from 'ssh2';
import type { Item } from '../shared/types.ts';
import { checkTrust, errText, type Ctx, type Peer } from './context.ts';
import { jumpChain, resolveCreds, type Creds } from './resolve.ts';

export interface SshLink { client: Client; end(): void }

export const sshFingerprint = (key: Buffer): string => 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');

function keyType(key: Buffer): string {
  try { const n = key.readUInt32BE(0); return n > 0 && n < 64 ? key.subarray(4, 4 + n).toString('ascii') : ''; } catch { return ''; }
}

export function tcpConnect(host: string, port: number, timeout = 15000): Promise<net.Socket> {
  return new Promise((ok, no) => {
    const s = net.connect({ host, port });
    const fail = (e: Error) => { s.destroy(); no(e); };
    s.setTimeout(timeout, () => fail(new Error(`Timed out connecting to ${host}:${port}`)));
    s.once('error', fail);
    s.once('connect', () => { s.setTimeout(0); s.off('error', fail); s.setNoDelay(true); s.setKeepAlive(true, 30000); ok(s); });
  });
}

/** Fills in whatever is missing by asking the person. Null when they cancel. */
export async function askCreds(ctx: Ctx, peer: Peer, item: Item, c: Creds): Promise<Creds | null> {
  if (!c.ask) return c;
  const r = await ctx.prompt(peer, { type: 'credentials', host: `${item.host}:${item.port}`, username: c.username, needUser: item.protocol !== 'vnc' });
  if (!r) return null;
  let username = r.username ?? c.username, domain = c.domain;
  const bs = username.indexOf('\\');
  if (bs > 0) { domain = username.slice(0, bs); username = username.slice(bs + 1); }
  return { ...c, username, domain, password: r.password ?? '', ask: false };
}

const agentPath = (): string | undefined => process.platform === 'win32' ? (process.env.SSH_AUTH_SOCK || '\\\\.\\pipe\\openssh-ssh-agent') : process.env.SSH_AUTH_SOCK;

export class Cancelled extends Error { constructor() { super('CANCELLED'); } }

async function hop(ctx: Ctx, peer: Peer, item: Item, sock: Duplex | undefined): Promise<Client> {
  const creds = await askCreds(ctx, peer, item, resolveCreds(ctx.doc(), item));
  if (!creds) throw new Cancelled();
  const o = item.options;
  const username = creds.username || os.userInfo().username;
  const client = new ssh2.Client();
  let rejected = false;
  const cfg: ConnectConfig = {
    sock: (sock ?? await tcpConnect(item.host, item.port)) as ConnectConfig['sock'],
    username,
    password: creds.password || undefined,
    privateKey: creds.privateKey,
    passphrase: creds.passphrase,
    tryKeyboard: true,
    // Questions such as the host key wait for a person, so the limit is generous.
    readyTimeout: 180000,
    keepaliveInterval: (o.keepAlive ?? 30) * 1000,
    keepaliveCountMax: 4,
    hostVerifier: (key: Buffer, cb: (ok: boolean) => void) => {
      checkTrust(ctx, peer, 'ssh', item.host, item.port, sshFingerprint(key), keyType(key))
        .then(ok => { rejected = !ok; cb(ok); }, () => cb(false));
    },
  };
  if (o.useAgent && agentPath()) { cfg.agent = agentPath(); cfg.agentForward = !!o.agentForward; }
  if (o.legacyAlgorithms) {
    cfg.algorithms = {
      kex: { append: ['diffie-hellman-group14-sha1', 'diffie-hellman-group-exchange-sha1', 'diffie-hellman-group1-sha1'], prepend: [], remove: [] },
      cipher: { append: ['aes256-cbc', 'aes192-cbc', 'aes128-cbc', '3des-cbc'], prepend: [], remove: [] },
      serverHostKey: { append: ['ssh-rsa', 'ssh-dss'], prepend: [], remove: [] },
      hmac: { append: ['hmac-sha1', 'hmac-md5'], prepend: [], remove: [] },
    };
  }
  await new Promise<void>((ok, no) => {
    let usedPassword = false;
    client.on('keyboard-interactive', (title, instructions, _l, prompts, finish) => {
      if (!prompts.length) return finish([]);
      // Most servers use this method just to ask for the password we already have.
      if (!usedPassword && creds.password && prompts.length === 1 && /passw|contrase/i.test(prompts[0]!.prompt)) { usedPassword = true; return finish([creds.password]); }
      ctx.prompt(peer, { type: 'interactive', host: item.host, title: [title, instructions].filter(Boolean).join(' '), prompts: prompts.map(p => ({ prompt: p.prompt, echo: !!p.echo })) })
        .then(r => { if (r?.answers) finish(r.answers); else { no(new Cancelled()); client.destroy(); } }, no);
    });
    client.once('ready', () => ok());
    client.once('close', () => no(new Error('The server closed the connection')));
    client.on('error', (e: Error & { level?: string }) => no(rejected ? new Cancelled() : e.level === 'client-authentication' ? new Error(`AUTH_FAILED: ${username}@${item.host}`) : e));
    try { client.connect(cfg); } catch (e) { no(e as Error); }
  }).catch(e => { client.destroy(); throw e; });
  return client;
}

const forward = (c: Client, host: string, port: number): Promise<Duplex> =>
  new Promise((ok, no) => c.forwardOut('127.0.0.1', 0, host, port, (e, ch) => e ? no(new Error(`The jump host could not reach ${host}:${port}: ${errText(e)}`)) : ok(ch)));

async function through(ctx: Ctx, peer: Peer, item: Item): Promise<{ sock?: Duplex; hops: Client[] }> {
  const hops: Client[] = [];
  let sock: Duplex | undefined;
  try {
    const chain = jumpChain(ctx.doc(), item);
    for (let i = 0; i < chain.length; i++) {
      const c = await hop(ctx, peer, chain[i]!, sock);
      hops.push(c);
      const next = chain[i + 1] ?? item;
      sock = await forward(c, next.host, next.port);
    }
    return { sock, hops };
  } catch (e) { for (const c of hops.reverse()) c.end(); throw e; }
}

export async function connectSsh(ctx: Ctx, peer: Peer, item: Item): Promise<SshLink> {
  const { sock, hops } = await through(ctx, peer, item);
  const end = () => { for (const h of [...hops].reverse()) h.end(); };
  try {
    const client = await hop(ctx, peer, item, sock);
    client.once('close', end);
    return { client, end: () => { client.end(); end(); } };
  } catch (e) { end(); throw e; }
}

/** Raw TCP to the item, direct or across its jump hosts. */
export async function openSocket(ctx: Ctx, peer: Peer, item: Item): Promise<Duplex> {
  const { sock, hops } = await through(ctx, peer, item);
  if (!sock) return tcpConnect(item.host, item.port);
  sock.once('close', () => { for (const h of [...hops].reverse()) h.end(); });
  return sock;
}
