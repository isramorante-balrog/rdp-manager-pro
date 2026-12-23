import { useSyncExternalStore } from 'react';
import type { Doc, Handoff, Item, PromptReq, Protocol, TransferState, TunnelState, UpdateState, VaultStatus } from '../shared/types.ts';
import { PROTOCOLS, uid } from '../shared/types.ts';
import { call, explain, inBrowser, L, on, quick, setLang } from './bridge.ts';

export type TabState = 'connecting' | 'open' | 'closed' | 'error';
export interface Tab { id: string; item: Item; as: Protocol; state: TabState; detail?: string; nonce: number; activity: boolean }
export type Layout = 'one' | 'cols' | 'rows' | 'grid';
export const SLOTS: Record<Layout, number> = { one: 1, cols: 2, rows: 2, grid: 4 };

export type Modal =
  | { type: 'edit'; item: Item; isNew: boolean }
  | { type: 'credentials' } | { type: 'snippets' } | { type: 'tunnels' } | { type: 'settings' } | { type: 'import' } | { type: 'palette' } | { type: 'browser' } | { type: 'update' }
  | { type: 'confirm'; title: string; body: string; ok: string; danger?: boolean; done: (y: boolean) => void }
  | { type: 'input'; title: string; label: string; value: string; password?: boolean; done: (v: string | null) => void };

export interface State {
  vault: VaultStatus | null; doc: Doc | null; tabs: Tab[]; layout: Layout; slots: (string | null)[]; focus: number;
  modals: Modal[]; prompts: { id: string; req: PromptReq }[]; toasts: { id: string; text: string; kind: 'ok' | 'error' }[];
  transfers: TransferState[]; tunnels: Record<string, TunnelState>; probe: Record<string, number>;
  update: UpdateState; broadcast: boolean; sidebar: boolean; zen: boolean;
}
let state: State = {
  vault: null, doc: null, tabs: [], layout: 'one', slots: [null], focus: 0, modals: [], prompts: [], toasts: [], transfers: [], tunnels: {}, probe: {},
  update: { status: 'idle' }, broadcast: false, sidebar: true, zen: false,
};
const subs = new Set<() => void>();
export const get = (): State => state;
export const set = (p: Partial<State>): void => { state = { ...state, ...p }; subs.forEach(f => f()); };
export const useStore = <T,>(f: (s: State) => T): T => useSyncExternalStore(cb => { subs.add(cb); return () => { subs.delete(cb); }; }, () => f(state));

export function toast(text: string, kind: 'ok' | 'error' = 'ok'): void {
  const id = uid();
  set({ toasts: [...state.toasts.slice(-3), { id, text, kind }] });
  setTimeout(() => set({ toasts: state.toasts.filter(t => t.id !== id) }), kind === 'error' ? 8000 : 3500);
}
export const fail = (e: unknown): void => { if (!(e instanceof Error && e.message === 'CANCELLED')) toast(explain(e), 'error'); };
/** For buttons: runs the action and shows any error. */
export const act = (f: () => Promise<unknown>) => (): void => { f().catch(fail); };

export const open = (m: Modal): void => set({ modals: [...state.modals, m] });
export const closeModal = (): void => {
  const m = state.modals.at(-1);
  set({ modals: state.modals.slice(0, -1) });
  if (m?.type === 'confirm') m.done(false);
  if (m?.type === 'input') m.done(null);
};
export const confirm = (title: string, body: string, ok: string, danger = false): Promise<boolean> =>
  new Promise(r => open({ type: 'confirm', title, body, ok, danger, done: once(r) }));
export const ask = (title: string, label: string, value = '', password = false): Promise<string | null> =>
  new Promise(r => open({ type: 'input', title, label, value, password, done: once(r) }));
const once = <T,>(f: (v: T) => void) => { let d = false; return (v: T) => { if (!d) { d = true; f(v); } }; };

export function setDoc(doc: Doc): void {
  setLang(doc.settings.lang);
  document.documentElement.dataset.theme = doc.settings.theme;
  // Open tabs follow edits made to their connection.
  set({ doc, tabs: state.tabs.map(t => { const i = doc.items.find(x => x.id === t.item.id); return i ? { ...t, item: i } : t; }) });
}

/* ---------- tabs ---------- */
const place = (id: string | null, tabs = state.tabs): Partial<State> => {
  const at = id ? state.slots.indexOf(id) : -1;
  const slots = [...state.slots];
  let focus = state.focus;
  if (at >= 0) focus = at; else slots[focus] = id;
  return { slots, focus, tabs: tabs.map(t => t.id === id ? { ...t, activity: false } : t) };
};
export const show = (id: string | null): void => set(place(id));
export function connect(item: Item, as: Protocol = item.protocol): void {
  if (item.kind === 'folder') return;
  const tab: Tab = { id: uid(), item, as, state: 'connecting', nonce: 0, activity: false };
  // In split view a new session goes to an empty pane if there is one.
  const free = state.slots.indexOf(null);
  if (state.slots[state.focus] && free >= 0) state = { ...state, focus: free };
  set(place(tab.id, [...state.tabs, tab]));
}
export const connectFolder = (folderId: string): void => { for (const i of (state.doc?.items ?? []).filter(x => x.parentId === folderId && x.kind === 'connection').sort((a, b) => a.order - b.order)) connect(i); };
export const localTerminal = (): void => connect({ id: 'local', kind: 'connection', parentId: null, name: L('Terminal local', 'Local terminal'), order: 0, updatedAt: 0, protocol: 'local', host: '', port: 0, credMode: 'ask', username: '', domain: '', tags: [], notes: '', favorite: false, options: {} });
export async function quickConnect(text: string): Promise<boolean> {
  const i = await quick(text);
  if (!i) { toast(L('No entendí esa dirección. Prueba con ssh usuario@servidor:22', 'That address was not understood. Try ssh user@server:22'), 'error'); return false; }
  connect(i); return true;
}
export const patchTab = (id: string, p: Partial<Tab>): void => { if (state.tabs.some(t => t.id === id)) set({ tabs: state.tabs.map(t => t.id === id ? { ...t, ...p } : t) }); };
export const markActivity = (id: string): void => { const t = state.tabs.find(x => x.id === id); if (t && !t.activity && !state.slots.includes(id)) patchTab(id, { activity: true }); };
export const reconnect = (id: string): void => { const t = state.tabs.find(x => x.id === id); if (t) patchTab(id, { nonce: t.nonce + 1, state: 'connecting', detail: undefined }); };
export async function closeTab(id: string, force = false): Promise<void> {
  const t = state.tabs.find(x => x.id === id);
  if (!t) return;
  if (!force && t.state === 'open' && state.doc?.settings.confirmClose && !await confirm(L('¿Cerrar la sesión?', 'Close the session?'), L(`"${t.item.name}" sigue conectada.`, `"${t.item.name}" is still connected.`), L('Cerrar sesión', 'Close session'))) return;
  const at = state.tabs.findIndex(x => x.id === id);
  const tabs = state.tabs.filter(x => x.id !== id);
  const slots = state.slots.map(s => s === id ? null : s);
  const hidden = tabs.filter(x => !slots.includes(x.id));
  if (state.slots.includes(id)) { const next = hidden.length ? (hidden.find(x => tabs.indexOf(x) >= at) ?? hidden.at(-1)!) : null; slots[state.slots.indexOf(id)] = next?.id ?? null; }
  set({ tabs, slots });
}
export async function closeOthers(id: string | null): Promise<void> {
  const n = state.tabs.filter(t => t.id !== id);
  if (n.some(t => t.state === 'open') && state.doc?.settings.confirmClose && !await confirm(L('¿Cerrar varias sesiones?', 'Close several sessions?'), L(`Se cerrarán ${n.length} sesiones.`, `${n.length} sessions will close.`), L('Cerrar', 'Close'))) return;
  for (const t of n) await closeTab(t.id, true);
}
export function setLayout(layout: Layout): void {
  const n = SLOTS[layout];
  const cur = state.slots[state.focus] ?? null;
  const used = state.slots.filter((s): s is string => !!s);
  const rest = state.tabs.map(t => t.id).filter(i => !used.includes(i));
  const pool = n === 1 ? [cur] : [...used, ...rest];
  const slots = Array.from({ length: n }, (_x, i) => pool[i] ?? null);
  set({ layout, slots, focus: Math.max(0, slots.indexOf(cur)) });
}
export const moveTab = (id: string, before: string): void => {
  const t = state.tabs.find(x => x.id === id);
  if (!t || id === before) return;
  const tabs = state.tabs.filter(x => x.id !== id);
  tabs.splice(tabs.findIndex(x => x.id === before), 0, t);
  set({ tabs });
};
export const cycle = (d: number): void => { const { tabs, slots, focus } = state; if (!tabs.length) return; const i = tabs.findIndex(t => t.id === slots[focus]); show(tabs[(i + d + tabs.length) % tabs.length]!.id); };

export const kindOf = (t: Tab) => PROTOCOLS[t.as].kind;

export async function probeAll(): Promise<void> {
  const ids = (state.doc?.items ?? []).filter(i => i.kind === 'connection').map(i => i.id);
  if (ids.length) set({ probe: await call('net:probe', ids) });
}

/** Terminals register here to receive broadcast input and snippets. */
export const inputs = new Map<string, (d: string) => void>();

/* ---------- moving between the app window and the browser ---------- */
const packed = (): Handoff => ({ tabs: state.tabs.map(t => ({ item: t.item, as: t.as })), layout: state.layout });
function unpack(h: Handoff | null): void {
  if (!h?.tabs.length) return;
  if (h.layout in SLOTS) setLayout(h.layout as Layout);
  for (const t of h.tabs) connect(state.doc?.items.find(i => i.id === t.item.id) ?? t.item, t.as);
}
/** Reopens every session on the other side and closes it here. */
export async function moveOver(): Promise<void> {
  await call(inBrowser ? 'web:leave' : 'web:open', packed());
  set({ tabs: [], slots: Array.from({ length: SLOTS[state.layout] }, () => null), focus: 0, modals: [] });
}
if (inBrowser) {
  const KEY = 'rmp-tabs';
  // Closing or reloading a browser tab is easy to do by accident: ask first, and bring the sessions back after a reload.
  addEventListener('beforeunload', e => { if (state.doc?.settings.confirmClose && state.tabs.some(t => t.state === 'open')) e.preventDefault(); });
  addEventListener('pagehide', () => { if (state.tabs.length) sessionStorage.setItem(KEY, JSON.stringify(packed())); });
}
const reloaded = (): Handoff | null => { if (!inBrowser) return null; const v = sessionStorage.getItem('rmp-tabs'); sessionStorage.removeItem('rmp-tabs'); return v ? JSON.parse(v) as Handoff : null; };

export function start(): void {
  on('update', update => set({ update }));
  void call('update:state').then(update => set({ update }));
  on('handoff', () => { if (state.doc) void call('app:handoff').then(unpack); });
  on('doc', d => { if (state.doc) setDoc(d); else void boot(); });
  on('prompt', (id, req) => set({ prompts: [...state.prompts, { id, req }] }));
  on('tunnel', t => set({ tunnels: { ...state.tunnels, [t.id]: t } }));
  on('transfer', t => { const i = state.transfers.findIndex(x => x.id === t.id); set({ transfers: i < 0 ? [t, ...state.transfers].slice(0, 300) : state.transfers.map(x => x.id === t.id ? t : x) }); });
  on('locked', () => { set({ doc: null, tabs: [], slots: Array.from({ length: SLOTS[state.layout] }, () => null), focus: 0, modals: [], prompts: [], transfers: [], tunnels: {}, probe: {}, broadcast: false }); void call('vault:status').then(vault => set({ vault })); });
  void boot();
}
export async function boot(): Promise<void> {
  const vault = await call('vault:status');
  set({ vault });
  if (vault.state === 'open') { enter(await call('doc:get')); return; }
  if (vault.state === 'locked' && vault.mode === 'os') await call('vault:unlock', '').then(enter, fail);
}
export function enter(doc: Doc): void {
  setDoc(doc);
  void call('tunnel:states').then(l => set({ tunnels: Object.fromEntries(l.map(t => [t.id, t])) }));
  void call('app:handoff').then(h => unpack(h ?? reloaded()));
  const solo = decodeURIComponent(location.hash.slice(1));
  if (solo) { history.replaceState(null, '', location.pathname); const i = doc.items.find(x => x.id === solo); if (i) { set({ sidebar: false }); connect(i); } }
}
