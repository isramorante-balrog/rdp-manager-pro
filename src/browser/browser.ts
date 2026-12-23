// Gives a normal browser the same bridge that the preload script gives to the app window.
import { decode, encode } from '../shared/wire.ts';

type Res = { ok: true; value: unknown } | { ok: false; error: string };
const KEY = 'rmp-access';
const es = navigator.language.startsWith('es'), T = (a: string, b: string) => es ? a : b;
const waiting = new Map<number, (r: Res) => void>(), queue: { id: number; ch: string; args: unknown[] }[] = [], listeners = new Map<string, Set<(...a: unknown[]) => void>>();
let ws: WebSocket, inside = false, was = false, n = 0;

const send = (v: unknown) => ws.send(encode(v));
const invoke = (ch: string, ...args: unknown[]): Promise<Res> => new Promise(ok => {
  const m = { id: ++n, ch, args };
  waiting.set(m.id, ok);
  if (inside) send(m); else queue.push(m);
});

/* ---------- the screen shown while there is no access ---------- */
let cover: HTMLElement | null = null;
function screen(title: string, text: string, pin?: string, button?: { label: string; run: () => void }): void {
  const draw = () => {
    cover?.remove();
    cover = document.createElement('div'); cover.className = 'access'; cover.setAttribute('role', 'alertdialog');
    const h = document.createElement('h1'), p = document.createElement('p');
    h.textContent = title; p.textContent = text; cover.append(h, p);
    if (pin) { const b = document.createElement('b'); b.textContent = pin; cover.append(b); }
    if (button) { const b = document.createElement('button'); b.className = 'primary'; b.textContent = button.label; b.onclick = button.run; cover.append(b); }
    document.body.append(cover);
  };
  if (document.body) draw(); else addEventListener('DOMContentLoaded', draw, { once: true });
}
const askFor = { label: T('Pedir acceso', 'Ask for access'), run: () => send({ ask: true }) };

function open(): void {
  ws = new WebSocket(`ws://${location.host}/ws`); ws.binaryType = 'arraybuffer';
  ws.onopen = () => {
    const code = new URLSearchParams(location.hash.slice(1)).get('code');
    if (code) history.replaceState(null, '', location.pathname);
    send({ code: code ?? undefined, token: localStorage.getItem(KEY) ?? undefined });
  };
  ws.onmessage = e => {
    const m = decode(new Uint8Array(e.data as ArrayBuffer)) as Record<string, unknown>;
    if ('in' in m) {
      if (m['in']) {
        if (m['token']) localStorage.setItem(KEY, m['token'] as string);
        inside = was = true; cover?.remove(); cover = null;
        for (const q of queue.splice(0)) send(q);
      } else if (m['pin']) screen(T('Confirma en la aplicación', 'Confirm in the app'), T('RDP Manager Pro te está preguntando si dejas entrar a este navegador. Comprueba que muestre este número:', 'RDP Manager Pro is asking whether to let this browser in. Check that it shows this number:'), m['pin'] as string);
      else screen(T('Este navegador aún no tiene acceso', 'This browser has no access yet'), m['denied'] ? T('La solicitud no se aprobó.', 'The request was not approved.') : m['busy'] ? T('Ya hay otra solicitud esperando respuesta en la aplicación.', 'Another request is already waiting in the app.') : T('Pide acceso y apruébalo en la aplicación. Solo hace falta una vez por navegador.', 'Ask for access and approve it in the app. This is needed once per browser.'), undefined, askFor);
    } else if ('ev' in m) for (const f of listeners.get(m['ev'] as string) ?? []) f(...m['args'] as unknown[]);
    else { const id = m['id'] as number; waiting.get(id)?.(m as unknown as Res); waiting.delete(id); }
  };
  ws.onclose = e => {
    inside = false;
    for (const f of waiting.values()) if (was) f({ ok: false, error: 'The app is not running' });
    if (was) waiting.clear();
    if (e.code === 4001) screen(T('El acceso de este navegador se cerró', 'Access from this browser was turned off'), T('Vuelve a abrirlo desde la aplicación si lo necesitas.', 'Open it again from the app if you need it.'));
    else screen(T('RDP Manager Pro no está abierto', 'RDP Manager Pro is not running'), T('Ábrelo en este equipo. Esta página se conectará sola.', 'Open it on this computer. This page will connect by itself.'));
    const again = () => fetch('./index.html', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error(); if (was) location.reload(); else open(); }).catch(() => setTimeout(again, 2000));
    setTimeout(again, 1500);
  };
}
open();

/* ---------- things a browser does by itself ---------- */
function download(name: string, data: Uint8Array): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>])); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const pick = (): Promise<{ name: string; data: Uint8Array } | null> => new Promise(ok => {
  const i = document.createElement('input'); i.type = 'file';
  i.onchange = () => { const f = i.files?.[0]; if (f) void f.arrayBuffer().then(b => ok({ name: f.name, data: new Uint8Array(b) })); else ok(null); };
  i.oncancel = () => ok(null); i.click();
});
async function call(ch: string, ...a: unknown[]): Promise<Res> {
  if (ch === 'app:saveFile') { download(a[0] as string, a[1] as Uint8Array); return { ok: true, value: a[0] }; }
  if (ch === 'app:openWindow') { window.open(`${location.origin}/#${encodeURIComponent(a[0] as string)}`, '_blank', 'noopener'); return { ok: true, value: undefined }; }
  if (ch === 'io:import' && !a[0]) { const f = await pick(); return f ? invoke(ch, undefined, f) : { ok: true, value: null }; }
  return invoke(ch, ...a);
}
listeners.set('download', new Set([(name, data) => download(name as string, data as Uint8Array)]));

(window as unknown as { bridge: unknown }).bridge = {
  browser: true, platform: document.documentElement.dataset['platform'] ?? '', call,
  quick: async (t: string) => { const r = await invoke('quick', t); return r.ok ? r.value : null; },
  on: (ch: string, f: (...a: unknown[]) => void) => { const s = listeners.get(ch) ?? new Set(); s.add(f); listeners.set(ch, s); return () => { s.delete(f); }; },
  // A browser never tells where a file is, so its content is sent to the app instead.
  pathOf: async (f: File) => {
    let at: string | undefined;
    for (let p = 0; p === 0 || p < f.size; p += 4 << 20) {
      const r = await invoke('fs:stage', at, f.name, new Uint8Array(await f.slice(p, p + (4 << 20)).arrayBuffer()));
      if (!r.ok) throw new Error(r.error);
      at = r.value as string;
    }
    return at!;
  },
};
