import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { DEFAULT_SETTINGS, type Doc } from '../shared/types.ts';

/** scrypt cost: about 128 MB of memory per guess. */
const KDF = { N: 131072, r: 8, p: 1 };
const AAD = Buffer.from('rdp-manager-pro/v1');

export interface OsKeystore { available(): boolean; protect(b: Buffer): Buffer; unprotect(b: Buffer): Buffer }

interface VaultFile {
  format: 'rdp-manager-pro'; version: 1; mode: 'password' | 'os';
  kdf?: { salt: string; N: number; r: number; p: number };
  key: string; rev: string; data: string;
}

export function seal(key: Buffer, plain: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(AAD);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function unseal(key: Buffer, text: string): Buffer {
  const b = Buffer.from(text, 'base64');
  if (b.length < 28) throw new Error('Corrupt vault');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
  d.setAAD(AAD);
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

export function deriveKey(password: string, salt: Buffer, k = KDF): Promise<Buffer> {
  // The parameters come from a file: refuse values that could exhaust memory or be uselessly weak.
  if (!(k.N >= 16384 && k.N <= 1048576 && k.r === 8 && k.p >= 1 && k.p <= 4)) return Promise.reject(new Error('Unsupported key parameters'));
  return new Promise((ok, no) => scrypt(password.normalize('NFKC'), salt, 32, { ...k, maxmem: 256 * k.N * k.r }, (e, r) => e ? no(e) : ok(r)));
}

export const emptyDoc = (): Doc => ({
  items: [], credentials: [], snippets: [], tunnels: [], knownHosts: {}, history: [],
  settings: { ...DEFAULT_SETTINGS }, settingsAt: 0, deleted: {},
});

const newest = <T extends { id: string; updatedAt: number }>(a: T[], b: T[], dead: Record<string, number>): T[] => {
  const m = new Map(a.map(x => [x.id, x]));
  for (const x of b) { const y = m.get(x.id); if (!y || x.updatedAt > y.updatedAt) m.set(x.id, x); }
  return [...m.values()].filter(x => !((dead[x.id] ?? 0) >= x.updatedAt));
};

/** Combines two copies of the vault edited on different machines: newest edit wins, deletions persist. */
export function mergeDocs(a: Doc, b: Doc): Doc {
  const deleted = { ...a.deleted };
  for (const [k, t] of Object.entries(b.deleted)) deleted[k] = Math.max(t, deleted[k] ?? 0);
  const hist = new Map([...a.history, ...b.history].map(h => [`${h.at}/${h.itemId}`, h]));
  const items = newest(a.items, b.items, deleted);
  const ids = new Set(items.map(i => i.id));
  return {
    items: items.map(i => i.parentId && !ids.has(i.parentId) ? { ...i, parentId: null } : i),
    credentials: newest(a.credentials, b.credentials, deleted),
    snippets: newest(a.snippets, b.snippets, deleted),
    tunnels: newest(a.tunnels, b.tunnels, deleted),
    knownHosts: { ...b.knownHosts, ...a.knownHosts },
    history: [...hist.values()].sort((x, y) => y.at - x.at).slice(0, 500),
    settings: b.settingsAt > a.settingsAt ? b.settings : a.settings,
    settingsAt: Math.max(a.settingsAt, b.settingsAt),
    deleted,
  };
}

export class Vault {
  doc: Doc | null = null;
  mode: 'password' | 'os' = 'password';
  private key: Buffer | null = null;
  private head: Pick<VaultFile, 'kdf' | 'key'> | null = null;
  private headDirty = false;
  private rev = '';
  private queue: Promise<unknown> = Promise.resolve();

  constructor(public file: string, private os: OsKeystore) {}

  private async readFile(): Promise<VaultFile | null> {
    let raw: string;
    try { raw = await fs.readFile(this.file, 'utf8'); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
    const f = JSON.parse(raw) as VaultFile;
    if (f.format !== 'rdp-manager-pro' || f.version !== 1) throw new Error('Not an RDP Manager Pro vault');
    return f;
  }

  async peek(): Promise<{ exists: boolean; mode?: 'password' | 'os' }> {
    const f = await this.readFile();
    return f ? { exists: true, mode: f.mode } : { exists: false };
  }

  private async wrap(mode: 'password' | 'os', password: string): Promise<void> {
    if (mode === 'os') {
      if (!this.os.available()) throw new Error('The system keystore is not available');
      this.head = { key: this.os.protect(this.key!).toString('base64') };
    } else {
      if (password.length < 8) throw new Error('The master password needs at least 8 characters');
      const salt = randomBytes(16);
      this.head = { kdf: { salt: salt.toString('base64'), ...KDF }, key: seal(await deriveKey(password, salt), this.key!) };
    }
    this.mode = mode;
    this.headDirty = true;
  }

  private async unwrap(f: VaultFile, password: string): Promise<Buffer> {
    if (f.mode === 'os') return this.os.unprotect(Buffer.from(f.key, 'base64'));
    if (!f.kdf) throw new Error('Corrupt vault');
    const { salt, N, r, p } = f.kdf;
    const kek = await deriveKey(password, Buffer.from(salt, 'base64'), { N, r, p });
    try { return unseal(kek, f.key); } catch { throw new Error('WRONG_PASSWORD'); }
  }

  async create(mode: 'password' | 'os', password: string): Promise<void> {
    if (await this.readFile()) throw new Error('A vault already exists in this location');
    this.key = randomBytes(32);
    try { await this.wrap(mode, password); } catch (e) { this.key = null; throw e; }
    this.doc = emptyDoc();
    await this.save();
  }

  async unlock(password: string): Promise<void> {
    const f = await this.readFile();
    if (!f) throw new Error('Vault not found');
    const key = await this.unwrap(f, password);
    const doc = this.decode(key, f.data);
    this.key = key; this.doc = doc; this.mode = f.mode; this.rev = f.rev;
    this.head = { kdf: f.kdf, key: f.key };
  }

  private decode(key: Buffer, data: string): Doc {
    const d = JSON.parse(unseal(key, data).toString('utf8')) as Partial<Doc>;
    const base = emptyDoc();
    return { ...base, ...d, settings: { ...base.settings, ...d.settings } };
  }

  /** True when the password opens the vault on disk. */
  async verify(password: string): Promise<boolean> {
    const f = await this.readFile();
    if (!f) return false;
    try { await this.unwrap(f, password); return true; } catch { return false; }
  }

  async rewrap(mode: 'password' | 'os', password: string): Promise<void> {
    if (!this.key) throw new Error('Vault is locked');
    await this.wrap(mode, password);
    await this.save();
  }

  /** Picks up edits another machine synced into the same file. Returns true when something changed. */
  async refresh(): Promise<boolean> {
    if (!this.key || !this.doc) return false;
    const f = await this.readFile();
    if (!f || f.rev === this.rev || !this.key || !this.doc) return false;
    this.doc = mergeDocs(this.doc, this.decode(this.key, f.data));
    this.rev = f.rev; this.head = { kdf: f.kdf, key: f.key }; this.mode = f.mode;
    return true;
  }

  /** Saves are serialised, written to a temporary file and renamed, and keep one backup. */
  save(): Promise<void> {
    const run = async () => {
      if (!this.key || !this.doc || !this.head) return;
      const key = this.key;
      const onDisk = await this.readFile().catch(() => null);
      if (onDisk && this.rev && onDisk.rev !== this.rev) {
        try { this.doc = mergeDocs(this.doc, this.decode(key, onDisk.data)); }
        catch { throw new Error('Another vault was saved in the same file; nothing was overwritten'); }
        // The password may have been changed on the other machine: keep that change.
        if (!this.headDirty) { this.head = { kdf: onDisk.kdf, key: onDisk.key }; this.mode = onDisk.mode; }
      }
      const rev = randomBytes(8).toString('hex');
      const out: VaultFile = { format: 'rdp-manager-pro', version: 1, mode: this.mode, ...this.head, rev, data: seal(key, Buffer.from(JSON.stringify(this.doc))) };
      await fs.mkdir(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      const h = await fs.open(tmp, 'w', 0o600);
      try { await h.writeFile(JSON.stringify(out)); await h.sync(); } finally { await h.close(); }
      if (onDisk) await fs.copyFile(this.file, this.file + '.bak').catch(() => {});
      await fs.rename(tmp, this.file);
      this.rev = rev;
      this.headDirty = false;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async lock(): Promise<void> {
    await this.queue;
    this.key?.fill(0);
    this.key = null; this.doc = null; this.head = null; this.rev = '';
  }
}

/** Portable backup: the whole document under its own password. */
export async function exportBackup(doc: Doc, password: string): Promise<string> {
  if (password.length < 8) throw new Error('The backup password needs at least 8 characters');
  const salt = randomBytes(16);
  return JSON.stringify({ format: 'rdp-manager-pro-backup', version: 1, kdf: { salt: salt.toString('base64'), ...KDF }, data: seal(await deriveKey(password, salt), Buffer.from(JSON.stringify(doc))) });
}

export async function importBackup(text: string, password: string): Promise<Doc> {
  const f = JSON.parse(text) as { kdf: { salt: string; N: number; r: number; p: number }; data: string };
  const key = await deriveKey(password, Buffer.from(f.kdf.salt, 'base64'), { N: f.kdf.N, r: f.kdf.r, p: f.kdf.p });
  let plain: Buffer;
  try { plain = unseal(key, f.data); } catch { throw new Error('WRONG_PASSWORD'); }
  return { ...emptyDoc(), ...JSON.parse(plain.toString('utf8')) as Doc };
}
