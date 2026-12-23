export type Protocol = 'rdp' | 'vnc' | 'ssh' | 'telnet' | 'sftp' | 'ftp' | 'ftps' | 'local' | 'web';
export type Lang = 'es' | 'en';

export interface ProtoInfo { label: string; port: number; kind: 'desktop' | 'terminal' | 'files' | 'web'; color: string }
export const PROTOCOLS: Record<Protocol, ProtoInfo> = {
  rdp: { label: 'RDP', port: 3389, kind: 'desktop', color: '#4f9cf9' },
  vnc: { label: 'VNC', port: 5900, kind: 'desktop', color: '#b18cff' },
  ssh: { label: 'SSH', port: 22, kind: 'terminal', color: '#3ecf8e' },
  telnet: { label: 'Telnet', port: 23, kind: 'terminal', color: '#c9b458' },
  local: { label: 'Local', port: 0, kind: 'terminal', color: '#9aa4b2' },
  sftp: { label: 'SFTP', port: 22, kind: 'files', color: '#2bb8c4' },
  ftp: { label: 'FTP', port: 21, kind: 'files', color: '#e58f4e' },
  ftps: { label: 'FTPS', port: 21, kind: 'files', color: '#e5708a' },
  web: { label: 'Web', port: 443, kind: 'web', color: '#7f9cf5' },
};

export type CredMode = 'inherit' | 'own' | 'saved' | 'ask';

export interface ConnOptions {
  // RDP
  rdpNla?: boolean;
  rdpLegacyTls?: boolean;
  rdpLegacyGraphics?: boolean;
  keyboard?: 'scancode' | 'unicode';
  scale?: 'dynamic' | 'fit' | 'actual';
  width?: number;
  height?: number;
  // desktop
  clipboard?: boolean;
  viewOnly?: boolean;
  vncShared?: boolean;
  vncQuality?: number;
  // SSH
  startupCommand?: string;
  agentForward?: boolean;
  useAgent?: boolean;
  legacyAlgorithms?: boolean;
  keepAlive?: number;
  autoReconnect?: boolean;
  autoLog?: boolean;
  // telnet
  autoLogin?: boolean;
  // files
  remotePath?: string;
  localPath?: string;
  ftpsImplicit?: boolean;
  // local
  shell?: string;
  // web
  url?: string;
}

export interface Item {
  id: string;
  kind: 'folder' | 'connection';
  parentId: string | null;
  name: string;
  order: number;
  updatedAt: number;
  protocol: Protocol;
  host: string;
  port: number;
  credMode: CredMode;
  credentialId?: string;
  username: string;
  domain: string;
  /** Write only when it travels from the UI; the UI receives hasPassword instead. */
  password?: string;
  hasPassword?: boolean;
  jumpId?: string;
  mac?: string;
  tags: string[];
  notes: string;
  favorite: boolean;
  color?: string;
  lastUsed?: number;
  options: ConnOptions;
}

export interface Credential {
  id: string;
  updatedAt: number;
  name: string;
  username: string;
  domain: string;
  password?: string;
  hasPassword?: boolean;
  privateKey?: string;
  hasKey?: boolean;
  passphrase?: string;
}

export interface Snippet { id: string; updatedAt: number; name: string; body: string }

export interface Tunnel {
  id: string; updatedAt: number; name: string; connectionId: string;
  type: 'L' | 'R' | 'D';
  bindHost: string; bindPort: number; destHost: string; destPort: number; autoStart: boolean;
}

export interface KnownHost { fingerprint: string; kind: 'ssh' | 'tls'; addedAt: number }

export interface HistoryEntry { at: number; itemId: string; name: string; protocol: Protocol; host: string; ok: boolean; detail?: string }

export interface Settings {
  lang: Lang;
  theme: 'dark' | 'light';
  fontSize: number;
  termTheme: string;
  copyOnSelect: boolean;
  rightClickPaste: boolean;
  confirmMultilinePaste: boolean;
  scrollback: number;
  autoLockMinutes: number;
  hostKeyPolicy: 'ask' | 'accept-new';
  confirmClose: boolean;
  sshMonitor: boolean;
  checkUpdates: boolean;
}
export const DEFAULT_SETTINGS: Settings = {
  lang: 'es', theme: 'dark', fontSize: 14, termTheme: 'ember', copyOnSelect: true, rightClickPaste: true,
  confirmMultilinePaste: true, scrollback: 10000, autoLockMinutes: 0, hostKeyPolicy: 'ask', confirmClose: true, sshMonitor: true, checkUpdates: true,
};

export interface Doc {
  items: Item[];
  credentials: Credential[];
  snippets: Snippet[];
  tunnels: Tunnel[];
  knownHosts: Record<string, KnownHost>;
  history: HistoryEntry[];
  settings: Settings;
  settingsAt: number;
  /** Tombstones, so a synced copy does not bring deleted entries back. */
  deleted: Record<string, number>;
}

export type VaultStatus = {
  state: 'new' | 'locked' | 'open';
  mode?: 'password' | 'os';
  osAvailable: boolean;
  path: string;
};

export interface FileEntry { name: string; dir: boolean; link: boolean; size: number; mtime: number; mode?: number; owner?: string }

export interface TransferState {
  id: string; name: string; dir: 'up' | 'down'; total: number; done: number; files: number; filesDone: number;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'; error?: string; speed: number; sessionId: string;
}

export interface TunnelState { id: string; status: 'stopped' | 'starting' | 'running' | 'error'; error?: string; conns: number }

export interface DesktopTicket { url: string; username: string; domain: string; password: string; host: string; port: number }

export interface HostStats { cpu: number; mem: number; memTotal: number; disk: number; load: number; uptime: number }

export type PromptReq =
  | { type: 'trust'; kind: 'ssh' | 'tls'; host: string; fingerprint: string; previous?: string; detail?: string }
  | { type: 'credentials'; host: string; username: string; needUser: boolean }
  | { type: 'interactive'; host: string; title: string; prompts: { prompt: string; echo: boolean }[] };
export type PromptRes = null | { trust?: 'once' | 'always'; username?: string; password?: string; answers?: string[] };

/** Open sessions on their way from the app window to the browser or back. */
export interface Handoff { tabs: { item: Item; as: Protocol }[]; layout: string }
export interface UpdateState { status: 'idle' | 'current' | 'available' | 'working'; at?: number; version?: string; notes?: string; url?: string; progress?: number; error?: string; /** This copy cannot replace itself: the person downloads the new one. */ manual?: boolean }
export interface WebAccess { on: boolean; url: string; background: boolean; browsers: { id: string; name: string; addedAt: number; lastUsed: number; connected: boolean }[] }

export interface ImportResult { items: Item[]; warnings: string[]; needsPassword?: boolean }

export interface Rpc {
  'vault:status': () => VaultStatus;
  'vault:create': (mode: 'password' | 'os', password: string) => Doc;
  'vault:unlock': (password: string) => Doc;
  'vault:lock': () => void;
  'vault:changePassword': (mode: 'password' | 'os', current: string, next: string) => void;
  'vault:move': (how: 'open' | 'save' | 'default') => VaultStatus | null;
  'doc:get': () => Doc;
  'doc:saveItems': (items: Item[]) => Doc;
  'doc:deleteItems': (ids: string[]) => Doc;
  'doc:saveCredential': (c: Credential) => Doc;
  'doc:saveSnippet': (s: Snippet) => Doc;
  'doc:saveTunnel': (t: Tunnel) => Doc;
  'doc:remove': (kind: 'credentials' | 'snippets' | 'tunnels', id: string) => Doc;
  'doc:settings': (s: Partial<Settings>) => Doc;
  'doc:forgetHost': (key: string) => Doc;
  'doc:clearHistory': () => Doc;
  'secret:reveal': (kind: 'item' | 'credential', id: string) => string;
  'term:open': (sid: string, itemId: string, cols: number, rows: number) => void;
  'term:write': (sid: string, data: string) => void;
  'term:resize': (sid: string, cols: number, rows: number) => void;
  'term:ack': (sid: string, bytes: number) => void;
  'term:close': (sid: string) => void;
  'term:log': (sid: string, on: boolean) => string | null;
  'desk:open': (sid: string, itemId: string) => DesktopTicket;
  'desk:result': (itemId: string, ok: boolean, detail?: string) => void;
  'desk:native': (itemId: string) => string;
  'fs:open': (sid: string, itemId: string) => { cwd: string; local: string };
  'fs:close': (sid: string) => void;
  'fs:list': (sid: string, side: 'local' | 'remote', path: string) => { path: string; entries: FileEntry[] };
  'fs:mkdir': (sid: string, side: 'local' | 'remote', path: string) => void;
  'fs:rename': (sid: string, side: 'local' | 'remote', from: string, to: string) => void;
  'fs:delete': (sid: string, side: 'local' | 'remote', path: string, dir: boolean) => void;
  'fs:chmod': (sid: string, path: string, mode: number) => void;
  'fs:read': (sid: string, side: 'local' | 'remote', path: string) => string;
  'fs:write': (sid: string, side: 'local' | 'remote', path: string, text: string) => void;
  'fs:transfer': (sid: string, dir: 'up' | 'down', sources: { path: string; dir: boolean }[], destDir: string) => void;
  'fs:cancel': (transferId: string) => void;
  'tunnel:start': (id: string) => void;
  'tunnel:stop': (id: string) => void;
  'tunnel:states': () => TunnelState[];
  'net:probe': (ids: string[]) => Record<string, number>;
  'net:wake': (id: string) => void;
  'io:import': (password?: string, file?: { name: string; data: Uint8Array }) => ImportResult | null;
  'io:export': (kind: 'backup' | 'csv', password?: string) => string | null;
  'io:sshConfig': () => ImportResult;
  'prompt:answer': (id: string, res: PromptRes) => void;
  'app:openWindow': (itemId: string) => void;
  'app:handoff': () => Handoff | null;
  'update:state': () => UpdateState;
  'update:check': () => UpdateState;
  'update:install': () => void;
  'web:state': () => WebAccess;
  'web:open': (h: Handoff) => void;
  'web:leave': (h: Handoff) => void;
  'web:background': (on: boolean) => WebAccess;
  'web:off': () => WebAccess;
  'web:revoke': (id: string) => WebAccess;
  'fs:stage': (path: string | undefined, name: string, data: Uint8Array) => string;
  'app:external': (url: string) => void;
  'app:version': () => string;
  'app:saveFile': (name: string, data: Uint8Array) => string | null;
  'clip:read': () => string;
  'clip:write': (text: string) => void;
}

export interface Events {
  'term:data': [sid: string, data: Uint8Array];
  'term:state': [sid: string, state: 'connecting' | 'open' | 'closed' | 'error', detail?: string];
  'term:stats': [sid: string, stats: HostStats];
  'fs:state': [sid: string, state: 'closed', detail?: string];
  'transfer': [t: TransferState];
  'tunnel': [t: TunnelState];
  'prompt': [id: string, req: PromptReq];
  'doc': [doc: Doc];
  'locked': [];
  'handoff': [];
  'web': [s: WebAccess];
  'update': [s: UpdateState];
}

export const uid = (): string => globalThis.crypto.randomUUID();

export function newItem(p: Partial<Item> = {}): Item {
  const protocol = p.protocol ?? 'rdp';
  return {
    id: uid(), kind: 'connection', parentId: null, name: '', order: Date.now(), updatedAt: 0, protocol, host: '',
    port: PROTOCOLS[protocol].port, credMode: 'own', username: '', domain: '', tags: [], notes: '', favorite: false,
    options: {}, ...p,
  };
}

/** Parses "ssh user@host:22", "rdp://dom\\user@host", "host:3389" or "[::1]:22". */
export function parseQuick(text: string): Item | null {
  let s = text.trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) {
    try { const u = new URL(s); return newItem({ protocol: 'web', name: u.host, host: u.hostname, port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80), options: { url: s }, credMode: 'ask' }); } catch { return null; }
  }
  let protocol: Protocol | undefined;
  const m = /^(rdp|vnc|ssh|telnet|sftp|ftps|ftp)(?::\/\/|\s+)/i.exec(s);
  if (m) { protocol = m[1]!.toLowerCase() as Protocol; s = s.slice(m[0].length).trim().replace(/\/+$/, ''); }
  let username = '', domain = '', port = 0;
  const pm = /\s+-p\s*(\d+)/.exec(s);
  if (pm) { port = Number(pm[1]); s = s.replace(pm[0], ''); }
  const at = s.lastIndexOf('@');
  if (at >= 0) {
    username = s.slice(0, at); s = s.slice(at + 1);
    const bs = username.indexOf('\\');
    if (bs >= 0) { domain = username.slice(0, bs); username = username.slice(bs + 1); }
  }
  let host = s;
  const v6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(s);
  if (v6) { host = v6[1]!; if (v6[2]) port = Number(v6[2]); }
  else if ((s.match(/:/g) ?? []).length === 1) { const [h, p] = s.split(':'); if (!/^\d+$/.test(p!)) return null; host = h!; port = Number(p); }
  if (!host || /[\s/]/.test(host) || port > 65535) return null;
  if (!protocol) protocol = (Object.entries(PROTOCOLS).find(([k, v]) => port > 0 && v.port === port && k !== 'sftp' && k !== 'ftps')?.[0] as Protocol | undefined) ?? (username && !domain ? 'ssh' : 'rdp');
  if (protocol === 'local') return null;
  return newItem({ protocol, host, port: port || PROTOCOLS[protocol].port, username, domain, name: (username ? username + '@' : '') + host, credMode: 'ask' });
}
