import { useEffect, useRef, useState } from 'react';
import init, { ClipboardData, DesktopSize, DeviceEvent, Extension, InputTransaction, SessionBuilder, setup, type Session } from 'ironrdp-wasm';
import wasmUrl from '../../../node_modules/ironrdp-wasm/pkg/rdp_client_bg.wasm?url';
import { Download } from 'lucide-react';
import { bytes, call, L } from '../bridge.ts';
import { fail, patchTab, toast, type Tab } from '../store.ts';
import { DesktopBar, SessionCover } from './DesktopBar.tsx';
import { SCAN } from './keys.ts';

let ready: Promise<unknown> | null = null;
const load = () => ready ??= init({ module_or_path: wasmUrl }).then(() => setup('warn'), e => { ready = null; throw e; });

interface RemoteFile { name: string; size: number; index: number; lock?: number }
const CHUNK = 1 << 20, MAX_FILE = 2 ** 31 - 1;
const KIND: Record<number, () => string> = {
  1: () => L('El usuario o la contraseña no son correctos.', 'The username or password is not correct.'),
  2: () => L('El servidor no permitió iniciar sesión con esta cuenta.', 'The server did not let this account sign in.'),
  3: () => L('Esta cuenta no tiene permiso de Escritorio remoto en el servidor.', 'This account has no Remote Desktop permission on the server.'),
  6: () => L('No hubo acuerdo sobre la seguridad con el servidor. Prueba cambiando la opción NLA.', 'Security could not be agreed with the server. Try changing the NLA option.'),
};
const reason = (e: unknown): string => {
  if (e && typeof e === 'object' && 'kind' in e && typeof e.kind === 'function') {
    const x = e as { kind(): number; backtrace(): string };
    return KIND[x.kind()]?.() ?? x.backtrace().split('\n')[0] ?? 'RDP error';
  }
  return e instanceof Error ? e.message : String(e);
};

export function RdpView({ tab, visible, focused }: { tab: Tab; visible: boolean; focused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), ses = useRef<Session>(null);
  const [remote, setRemote] = useState<RemoteFile[]>([]), [busy, setBusy] = useState<string | null>(null), [scale, setScale] = useState(tab.item.options.scale ?? 'dynamic');
  const o = tab.item.options, sid = `${tab.id}#${tab.nonce}`;
  const waiting = useRef(new Map<number, { ok(d: Uint8Array): void; no(e: Error): void }>()), stream = useRef(1), lastClip = useRef(''), pushClip = useRef(() => {}), upload = useRef<(f: File[]) => void>(() => {});
  const scaleRef = useRef(scale); scaleRef.current = scale;

  const send = (...ev: DeviceEvent[]) => {
    const s = ses.current;
    if (!s || o.viewOnly) { ev.forEach(e => e.free()); return; }
    const tx = new InputTransaction();
    ev.forEach(e => tx.addEvent(e));
    try { s.applyInputs(tx); } catch { /* the session is closing */ }
  };
  const chord = (...codes: string[]) => { send(...codes.map(c => DeviceEvent.keyPressed(SCAN[c]!)), ...[...codes].reverse().map(c => DeviceEvent.keyReleased(SCAN[c]!))); canvas.current?.focus(); };
  const room = () => { const b = box.current!; const even = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(n / 2) * 2)); return { w: even(o.width || b.clientWidth, 480, 8192), h: even(o.height || b.clientHeight, 360, 8192) }; };

  useEffect(() => {
    let off = false, timer: ReturnType<typeof setTimeout> | undefined;
    const c = canvas.current!, files = new Map<number, File>(), held = new Map<string, () => DeviceEvent>();
    let ended = false;
    const end = (state: 'closed' | 'error', detail?: string) => {
      if (off || ended) return;
      ended = true; ses.current = null; setRemote([]);
      waiting.current.forEach(w => w.no(new Error('CANCELLED'))); waiting.current.clear();
      patchTab(tab.id, { state, detail });
    };
    const run = async () => {
      await load();
      const t = await call('desk:open', sid, tab.item.id);
      if (off) return;
      const { w, h } = room();
      c.width = w; c.height = h;
      const b = new SessionBuilder();
      b.username(t.username); b.password(t.password); if (t.domain) b.serverDomain(t.domain);
      b.destination(`${t.host.includes(':') ? `[${t.host}]` : t.host}:${t.port}`); b.proxyAddress(t.url); b.authToken('ticket');
      b.desktopSize(new DesktopSize(w, h)); b.renderCanvas(c);
      const ext = (k: string, v: unknown) => b.extension(new Extension(k, v));
      ext('enable_credssp', o.rdpNla !== false);
      ext('display_control', true);
      if (o.rdpLegacyGraphics) ext('legacy_graphics', true);
      b.canvasResizedCallback(() => { const d = ses.current?.desktopSize(); if (d) { c.width = d.width; c.height = d.height; } });
      b.setCursorStyleCallbackContext(c);
      b.setCursorStyleCallback((style: string, data?: string, x?: number, y?: number) => { c.style.cursor = style === 'hidden' ? 'none' : style === 'url' && data ? `url(${data}) ${x ?? 0} ${y ?? 0}, default` : 'default'; });
      const clip = o.clipboard !== false;
      const give = async (force = false) => {
        const s = ses.current;
        if (!s || !clip) return;
        const text = await call('clip:read');
        if (!force && text === lastClip.current) return;
        lastClip.current = text;
        const d = new ClipboardData();
        if (text) d.addText('text/plain', text);
        await s.onClipboardPaste(d);
      };
      pushClip.current = () => { if (!files.size) give().catch(() => {}); };
      b.remoteClipboardChangedCallback((d: ClipboardData) => {
        if (!clip) return;
        for (const i of d.items()) if (i.mimeType() === 'text/plain') { const v = String(i.value()); lastClip.current = v; files.clear(); void call('clip:write', v); }
      });
      b.forceClipboardUpdateCallback(() => { setTimeout(() => { give(true).catch(() => {}); }); });
      ext('files_available_callback', (l: { name: string; path?: string; fileSize?: number; size?: number }[], lock?: number) => { if (clip && !off) setRemote(l.map((f, index) => ({ name: f.name, size: Number(f.fileSize ?? f.size ?? 0), index, lock }))); });
      ext('file_contents_response_callback', (r: { streamId: number; isError: boolean; data: Uint8Array }) => { const p = waiting.current.get(r.streamId); waiting.current.delete(r.streamId); if (r.isError) p?.no(new Error(L('El equipo remoto no pudo leer el archivo.', 'The remote computer could not read the file.'))); else p?.ok(new Uint8Array(r.data)); });
      ext('file_contents_request_callback', (r: { streamId: number; index: number; flags: number; position: number; size: number }) => {
        const f = files.get(r.index);
        const reply = (data: Uint8Array, is_error = false) => { try { ses.current?.invokeExtension(new Extension('submit_file_contents', { stream_id: r.streamId, is_error, data })); } catch { /* closing */ } };
        if (!f) return reply(new Uint8Array(), true);
        if (r.flags & 1) { const n = new Uint8Array(8); new DataView(n.buffer).setBigUint64(0, BigInt(f.size), true); return reply(n); }
        const p = Number(r.position);
        f.slice(p, p + r.size).arrayBuffer().then(a => reply(new Uint8Array(a)), () => reply(new Uint8Array(), true));
      });
      upload.current = list => {
        if (!ses.current || !clip) return;
        files.clear(); list.forEach((f, i) => files.set(i, f));
        try { ses.current.invokeExtension(new Extension('initiate_file_copy', list.map(f => ({ name: f.name, size: f.size, lastModified: f.lastModified })))); toast(L(`${list.length} archivo(s) listos: pulsa Ctrl+V dentro del equipo remoto`, `${list.length} file(s) ready: press Ctrl+V on the remote computer`)); } catch (e) { fail(new Error(reason(e))); }
      };
      let s: Session;
      try { s = await b.connect(); }
      catch (e) {
        // The bridge knows the real cause; the engine only sees that the socket closed.
        await call('desk:result', tab.item.id, false, t.url).catch((real: Error) => { throw real; });
        const why = reason(e);
        await call('desk:result', tab.item.id, false, why).catch(() => {});
        throw new Error(why, { cause: e });
      }
      if (off) { try { s.shutdown(); } catch { /* gone */ } return; }
      ses.current = s;
      const d = s.desktopSize(); c.width = d.width; c.height = d.height;
      patchTab(tab.id, { state: 'open' });
      call('desk:result', tab.item.id, true).catch(() => {});
      s.run().then(i => end('closed', i.reason()), e => end('error', reason(e)));
    };
    run().catch(e => end(e instanceof Error && e.message === 'CANCELLED' ? 'closed' : 'error', reason(e)));

    const at = (e: MouseEvent) => { const r = c.getBoundingClientRect(); const lim = (n: number, m: number) => Math.max(0, Math.min(m - 1, Math.round(n))); return DeviceEvent.mouseMove(lim((e.clientX - r.left) * c.width / r.width, c.width), lim((e.clientY - r.top) * c.height / r.height, c.height)); };
    const release = () => { held.forEach(f => send(f())); held.clear(); try { ses.current?.releaseAllInputs(); } catch { /* closing */ } };
    const key = (e: KeyboardEvent) => {
      // Ctrl+Tab and Ctrl+Shift+K/W/B stay in the app so a session can never trap the user.
      if (e.ctrlKey && (e.code === 'Tab' || (e.shiftKey && ['KeyK', 'KeyW', 'KeyB', 'KeyT'].includes(e.code)))) return;
      e.preventDefault(); e.stopPropagation();
      const down = e.type === 'keydown';
      if (!down) { const up = held.get(e.code); held.delete(e.code); if (up) send(up()); return; }
      const altGr = e.getModifierState('AltGraph');
      if (o.keyboard === 'unicode' && [...e.key].length === 1 && (altGr || !(e.ctrlKey || e.altKey || e.metaKey))) { const k = e.key; send(DeviceEvent.unicodePressed(k)); held.set(e.code, () => DeviceEvent.unicodeReleased(k)); return; }
      if (e.key === 'Dead' && o.keyboard === 'unicode') return;
      const sc = SCAN[e.code];
      if (sc) { send(DeviceEvent.keyPressed(sc)); held.set(e.code, () => DeviceEvent.keyReleased(sc)); }
    };
    let queued: DeviceEvent | null = null;
    const move = (e: MouseEvent) => { const first = !queued; queued?.free(); queued = at(e); if (first) requestAnimationFrame(() => { if (queued) { const q = queued; queued = null; send(q); } }); };
    const flush = () => { queued?.free(); queued = null; };
    const down = (e: PointerEvent) => { e.preventDefault(); c.focus(); c.setPointerCapture(e.pointerId); flush(); send(at(e), DeviceEvent.mouseButtonPressed(e.button)); };
    const up = (e: PointerEvent) => { e.preventDefault(); flush(); send(at(e), DeviceEvent.mouseButtonReleased(e.button)); };
    let acc = 0;
    const wheel = (e: WheelEvent) => { e.preventDefault(); const v = Math.abs(e.deltaY) >= Math.abs(e.deltaX); acc += (v ? -e.deltaY : e.deltaX) * (e.deltaMode ? 40 : 1); const n = Math.trunc(acc / 40); if (n) { acc -= n * 40; send(DeviceEvent.wheelRotations(v, Math.max(-6, Math.min(6, n)) * 40, 0)); } };
    const focus = () => { pushClip.current(); try { ses.current?.synchronizeLockKeys(false, true, false, false); } catch { /* closing */ } };
    c.addEventListener('keydown', key); c.addEventListener('keyup', key); c.addEventListener('pointermove', move); c.addEventListener('pointerdown', down); c.addEventListener('pointerup', up);
    c.addEventListener('wheel', wheel, { passive: false }); c.addEventListener('blur', release); c.addEventListener('focus', focus);
    const winFocus = () => { if (document.activeElement === c) focus(); };
    addEventListener('focus', winFocus); addEventListener('blur', release);
    let size = '';
    const ro = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const s = ses.current;
        if (!s || scaleRef.current !== 'dynamic' || o.width || !box.current?.offsetParent) return;
        const { w, h } = room(), k = `${w}x${h}`;
        if (k === size) return;
        size = k;
        try { s.resize(w, h, 100); } catch { /* the server has no dynamic resolution; the image is scaled instead */ }
      }, 350);
    });
    ro.observe(box.current!);
    return () => {
      off = true; clearTimeout(timer); ro.disconnect(); removeEventListener('focus', winFocus); removeEventListener('blur', release);
      for (const [n, f] of [['keydown', key], ['keyup', key], ['pointermove', move], ['pointerdown', down], ['pointerup', up], ['wheel', wheel], ['blur', release], ['focus', focus]] as [string, EventListener][]) c.removeEventListener(n, f);
      try { ses.current?.shutdown(); } catch { /* gone */ } ses.current = null;
    };
  }, [sid]);

  useEffect(() => { if (focused && tab.state === 'open') canvas.current?.focus(); }, [focused, tab.state, visible]);

  const request = (f: RemoteFile, flags: number, position: number, size: number) => new Promise<Uint8Array>((ok, no) => {
    const id = stream.current++;
    const t = setTimeout(() => { waiting.current.delete(id); no(new Error(L('El equipo remoto dejó de enviar el archivo.', 'The remote computer stopped sending the file.'))); }, 30000);
    waiting.current.set(id, { ok: d => { clearTimeout(t); ok(d); }, no: e => { clearTimeout(t); no(e); } });
    try { ses.current!.invokeExtension(new Extension('request_file_contents', { stream_id: id, file_index: f.index, flags, position, size, clip_data_id: f.lock })); } catch (e) { clearTimeout(t); waiting.current.delete(id); no(new Error(reason(e))); }
  });
  const download = async (f: RemoteFile) => {
    if (busy) return;
    setBusy('0%');
    try {
      const h = await request(f, 1, 0, 8);
      const size = Number(new DataView(h.buffer, h.byteOffset).getBigUint64(0, true));
      if (size > MAX_FILE) throw new Error(L('Los archivos de más de 2 GB se copian mejor por SFTP o una unidad compartida.', 'Files over 2 GB are better copied over SFTP or a shared drive.'));
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (let p = 0; p < size;) { const d = await request(f, 2, p, Math.min(CHUNK, size - p)); if (!d.length) throw new Error(L('La copia se cortó antes de terminar.', 'The copy ended early.')); parts.push(new Uint8Array(d)); p += d.length; setBusy(`${Math.round(100 * p / size)}%`); }
      const saved = await call('app:saveFile', f.name.split(/[\\/]/).pop() || 'file', new Uint8Array(await new Blob(parts).arrayBuffer()));
      if (saved) toast(L(`Guardado en ${saved}`, `Saved to ${saved}`));
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  return <div className={`desk ${scale}`} ref={box} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const l = [...e.dataTransfer.files]; if (l.length) upload.current(l); }}>
    <canvas ref={canvas} tabIndex={0} onContextMenu={e => e.preventDefault()} aria-label={tab.item.name} />
    <SessionCover tab={tab} native />
    {tab.state === 'open' && <DesktopBar tab={tab} scale={scale} setScale={setScale} shot={canvas} keys={[
      { label: 'Ctrl+Alt+Supr', run: () => chord('ControlLeft', 'AltLeft', 'Delete') }, { label: L('Tecla Windows', 'Windows key'), run: () => chord('MetaLeft') },
      { label: 'Alt+Tab', run: () => chord('AltLeft', 'Tab') }, { label: L('Administrador de tareas', 'Task Manager'), run: () => chord('ControlLeft', 'ShiftLeft', 'Escape') }, { label: 'Win+R', run: () => chord('MetaLeft', 'KeyR') }]} />}
    {remote.length > 0 && <div className="rfiles"><b>{L('Archivos copiados en el equipo remoto', 'Files copied on the remote computer')}</b>
      {remote.slice(0, 50).map(f => <button type="button" key={f.index} disabled={!!busy} onClick={() => void download(f)}><Download size={13} />{f.name}<small>{f.size ? bytes(f.size) : ''}</small></button>)}
      <footer>{busy}<button type="button" onClick={() => setRemote([])}>{L('Ocultar', 'Hide')}</button></footer></div>}
  </div>;
}
