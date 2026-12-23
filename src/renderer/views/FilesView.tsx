import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { ArrowDownToLine, ArrowUp, ArrowUpFromLine, File, FilePlus, Folder, FolderPlus, House, Link2, RefreshCw, X } from 'lucide-react';
import type { FileEntry } from '../../shared/types.ts';
import { bytes, call, explain, L, on, pathOf, platform, when } from '../bridge.ts';
import { ask, confirm, fail, patchTab, toast, useStore, type Tab } from '../store.ts';
import { Dialog, IconBtn, menu, type MenuItem } from '../ui/kit.tsx';
import { SessionCover } from './DesktopBar.tsx';

type Side = 'local' | 'remote';
const WIN = platform === 'win32';
const join = (side: Side, dir: string, name: string): string => { if (side === 'local' && WIN) return !dir ? name : dir.replace(/\\$/, '') + '\\' + name; return (dir === '/' ? '' : dir.replace(/\/$/, '')) + '/' + name; };
const parent = (side: Side, p: string): string => { if (side === 'local' && WIN) { const t = p.replace(/\\$/, ''); const i = t.lastIndexOf('\\'); return i < 0 ? '' : i === 2 ? t.slice(0, 3) : t.slice(0, i); } const i = p.replace(/\/$/, '').lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };
const perm = (m?: number): string => m === undefined ? '' : [6, 3, 0].map(s => 'rwx'.split('').map((c, i) => (m >> s) & (4 >> i) ? c : '-').join('')).join('');
const DRAG = 'application/x-rmp-files';
type Sort = { k: 'name' | 'size' | 'mtime'; d: 1 | -1 };

export function FilesView({ tab }: { tab: Tab }) {
  const sid = `${tab.id}#${tab.nonce}`;
  const [start, setStart] = useState<{ cwd: string; local: string } | null>(null), [edit, setEdit] = useState<{ side: Side; path: string; text: string } | null>(null);
  const reload = useRef<Record<Side, () => void>>({ local() {}, remote() {} }), at = useRef<Record<Side, { path: string; entries: FileEntry[] }>>({ local: { path: '', entries: [] }, remote: { path: '', entries: [] } });

  useEffect(() => {
    let off = false; setStart(null);
    call('fs:open', sid, tab.item.id).then(r => { if (off) { call('fs:close', sid).catch(() => {}); return; } setStart(r); patchTab(tab.id, { state: 'open' }); }, (e: Error) => { if (!off) patchTab(tab.id, { state: e.message === 'CANCELLED' ? 'closed' : 'error', detail: e.message }); });
    const a = on('fs:state', (s, _st, d) => { if (s === sid && !off) patchTab(tab.id, { state: d ? 'error' : 'closed', detail: d }); });
    const b = on('transfer', t => { if (t.sessionId === sid && t.status === 'done') reload.current[t.dir === 'up' ? 'remote' : 'local'](); });
    return () => { off = true; a(); b(); call('fs:close', sid).catch(() => {}); };
  }, [sid]);

  const transfer = async (dir: 'up' | 'down', src: { path: string; dir: boolean }[], dest: string) => {
    if (!src.length) return;
    try {
      const side: Side = dir === 'up' ? 'remote' : 'local';
      // Always a fresh listing: the one on screen may be old.
      const there = (await call('fs:list', sid, side, dest)).entries;
      const names = new Set(there.map(e => e.name)), hit = src.map(s => s.path.split(WIN && dir === 'up' ? /[\\/]/ : '/').pop()!).filter(n => names.has(n));
      if (hit.length && !await confirm(L('¿Reemplazar lo que ya existe?', 'Replace what is already there?'), `${hit.slice(0, 5).join(', ')}${hit.length > 5 ? ` +${hit.length - 5}` : ''}. ${L('Las carpetas se combinan y los archivos con el mismo nombre se reemplazan.', 'Folders are merged and files with the same name are replaced.')}`, L('Reemplazar', 'Replace'), true)) return;
      await call('fs:transfer', sid, dir, src, dest);
    } catch (e) { fail(e); }
  };
  if (tab.state !== 'open' || !start) return <div className="files"><SessionCover tab={tab} /></div>;
  const pane = (side: Side) => <Pane key={side} side={side} sid={sid} first={side === 'local' ? start.local : start.cwd} report={(v, r) => { at.current[side] = v; reload.current[side] = r; }}
    send={l => void transfer(side === 'local' ? 'up' : 'down', l, at.current[side === 'local' ? 'remote' : 'local'].path)}
    receive={(l, d) => void transfer(side === 'local' ? 'down' : 'up', l, d)} edit={async p => { try { setEdit({ side, path: p, text: await call('fs:read', sid, side, p) }); } catch (e) { fail(e); } }} />;
  return <div className="files"><div className="panes">{pane('local')}{pane('remote')}</div><Queue sid={sid} />{edit && <Editor {...edit} sid={sid} close={() => setEdit(null)} saved={() => reload.current[edit.side]()} />}</div>;
}

function Pane({ side, sid, first, report, send, receive, edit }: { side: Side; sid: string; first: string; report: (v: { path: string; entries: FileEntry[] }, reload: () => void) => void; send: (l: { path: string; dir: boolean }[]) => void; receive: (l: { path: string; dir: boolean }[], dest: string) => void; edit: (p: string) => Promise<void> }) {
  const [v, setV] = useState<{ path: string; entries: FileEntry[] }>({ path: first, entries: [] }), [typed, setTyped] = useState(first), [sel, setSel] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<Sort>({ k: 'name', d: 1 }), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [hidden, setHidden] = useState(false), [over, setOver] = useState(false), [filter, setFilter] = useState('');
  const last = useRef<string | null>(null), seq = useRef(0), path = useRef(first), body = useRef<HTMLDivElement>(null);
  const go = useCallback(async (p: string) => {
    const n = ++seq.current; setBusy(true);
    try { const r = await call('fs:list', sid, side, p); if (n !== seq.current) return; const same = r.path === path.current; path.current = r.path; setV(r); setTyped(r.path); setErr(null); if (!same) { setSel(new Set()); setFilter(''); body.current?.scrollTo(0, 0); } report(r, () => void go(path.current)); }
    catch (e) { if (n === seq.current) { setErr(explain(e)); setTyped(path.current); } }
    finally { if (n === seq.current) setBusy(false); }
  }, [sid, side]);
  useEffect(() => { void go(first); }, []);
  const rows = useMemo(() => v.entries.filter(e => (hidden || !e.name.startsWith('.')) && e.name.toLowerCase().includes(filter.toLowerCase())).sort((a, b) => Number(b.dir) - Number(a.dir) || sort.d * (sort.k === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a[sort.k] - b[sort.k])), [v, sort, hidden, filter]);
  const full = (e: { name: string }) => join(side, v.path, e.name);
  const picked = () => rows.filter(r => sel.has(r.name));
  const pack = (l: FileEntry[]) => l.map(e => ({ path: full(e), dir: e.dir }));
  const work = (f: () => Promise<unknown>) => { f().then(() => go(path.current), e => { fail(e); void go(path.current); }); };
  const enter = (e: FileEntry) => { if (e.dir) void go(full(e)); else send(pack([e])); };
  const click = (e: MouseEvent, r: FileEntry) => {
    if (e.shiftKey && last.current) { const a = rows.findIndex(x => x.name === last.current), b = rows.indexOf(r); setSel(new Set(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map(x => x.name))); return; }
    last.current = r.name;
    if (e.ctrlKey || e.metaKey) { const s = new Set(sel); if (!s.delete(r.name)) s.add(r.name); setSel(s); } else setSel(new Set([r.name]));
  };
  const rename = async (r: FileEntry) => { const n = await ask(L('Renombrar', 'Rename'), L('Nombre nuevo', 'New name'), r.name); if (n && n !== r.name) work(() => call('fs:rename', sid, side, full(r), join(side, v.path, n))); };
  const remove = async (l: FileEntry[]) => {
    if (!l.length || !await confirm(L(`¿Eliminar ${l.length} elemento(s)?`, `Delete ${l.length} item(s)?`), `${l.slice(0, 5).map(x => x.name).join(', ')}${l.length > 5 ? '…' : ''}. ${side === 'local' ? L('Irán a la papelera.', 'They will go to the trash.') : L('En el servidor no hay papelera: esto no se puede deshacer.', 'The server has no trash: this cannot be undone.')}`, L('Eliminar', 'Delete'), true)) return;
    work(async () => { for (const e of l) await call('fs:delete', sid, side, full(e), e.dir && !e.link); });
  };
  const create = async (dir: boolean) => { const n = await ask(dir ? L('Carpeta nueva', 'New folder') : L('Archivo nuevo', 'New file'), L('Nombre', 'Name')); if (!n) return; if (v.entries.some(e => e.name === n)) { toast(L('Ya existe un elemento con ese nombre.', 'An item with that name already exists.'), 'error'); return; } work(() => dir ? call('fs:mkdir', sid, side, join(side, v.path, n)) : call('fs:write', sid, side, join(side, v.path, n), '')); };
  const chmod = async (l: FileEntry[]) => { const n = await ask(L('Permisos', 'Permissions'), L('En octal, por ejemplo 644 o 755', 'In octal, for example 644 or 755'), (l[0]!.mode ?? 0o644).toString(8)); if (n === null) return; if (!/^[0-7]{3,4}$/.test(n)) { toast(L('Escribe de 3 a 4 dígitos entre 0 y 7.', 'Enter 3 or 4 digits between 0 and 7.'), 'error'); return; } work(async () => { for (const e of l) await call('fs:chmod', sid, full(e), parseInt(n, 8)); }); };
  const ctx = (e: MouseEvent, r?: FileEntry) => {
    let l = picked();
    if (r && !sel.has(r.name)) { setSel(new Set([r.name])); l = [r]; }
    const items: MenuItem[] = r ? [
      { label: side === 'local' ? L('Subir', 'Upload') : L('Descargar', 'Download'), run: () => send(pack(l)) },
      { label: L('Editar', 'Edit'), disabled: l.length !== 1 || r.dir, run: () => void edit(full(r)) },
      { label: L('Renombrar', 'Rename'), disabled: l.length !== 1, run: () => void rename(r) },
      ...(side === 'remote' ? [{ label: L('Permisos', 'Permissions'), run: () => void chmod(l) }] : []),
      { label: L('Copiar ruta', 'Copy path'), run: () => void call('clip:write', l.map(full).join('\n')) }, { label: '', sep: true },
      { label: L('Eliminar', 'Delete'), danger: true, run: () => void remove(l) }] : [];
    menu(e, [...items, ...(r ? [{ label: '', sep: true }] : []), { label: L('Carpeta nueva', 'New folder'), run: () => void create(true) }, { label: L('Archivo nuevo', 'New file'), run: () => void create(false) }, { label: hidden ? L('Ocultar archivos ocultos', 'Hide hidden files') : L('Mostrar archivos ocultos', 'Show hidden files'), run: () => setHidden(!hidden) }]);
  };
  const drop = (e: DragEvent, dest: string) => {
    e.preventDefault(); e.stopPropagation(); setOver(false);
    const own = e.dataTransfer.getData(DRAG);
    if (own) { const d = JSON.parse(own) as { sid: string; side: Side; items: { path: string; dir: boolean }[] }; if (d.sid === sid && d.side !== side) receive(d.items, dest); return; }
    const f = [...e.dataTransfer.files];
    if (f.length && side === 'remote') Promise.all(f.map(pathOf)).then(l => { const ok = l.filter(Boolean); if (ok.length) receive(ok.map(p => ({ path: p, dir: false })), dest); }, () => toast(L('No se pudo leer lo que soltaste. Desde el navegador suelta archivos, no carpetas.', 'What you dropped could not be read. From the browser drop files, not folders.'), 'error'));
  };
  const keys = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    const i = rows.findIndex(r => r.name === last.current), one = picked();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const r = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]; if (r) { last.current = r.name; setSel(new Set([r.name])); body.current?.querySelector(`[data-n="${CSS.escape(r.name)}"]`)?.scrollIntoView({ block: 'nearest' }); } }
    else if (e.key === 'Enter' && one[0]) enter(one[0]);
    else if (e.key === 'Backspace') void go(parent(side, v.path));
    else if (e.key === 'Delete') void remove(one);
    else if (e.key === 'F2' && one.length === 1) void rename(one[0]!);
    else if (e.key === 'F5') void go(path.current);
    else if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); setSel(new Set(rows.map(r => r.name))); }
  };
  const th = (k: Sort['k'], t: string) => <button type="button" onClick={() => setSort({ k, d: sort.k === k ? (sort.d * -1) as 1 | -1 : 1 })}>{t}{sort.k === k ? (sort.d > 0 ? ' ↑' : ' ↓') : ''}</button>;
  const size = picked().reduce((a, r) => a + (r.dir ? 0 : r.size), 0);
  return <section className={`pane ${over ? 'over' : ''}`} aria-label={side === 'local' ? L('Este equipo', 'This computer') : L('Servidor', 'Server')} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={e => drop(e, v.path)}>
    <header><b>{side === 'local' ? L('Este equipo', 'This computer') : L('Servidor', 'Server')}</b><i />
      <input className="mini" value={filter} onChange={e => setFilter(e.target.value)} placeholder={L('Filtrar', 'Filter')} aria-label={L('Filtrar', 'Filter')} />
      <IconBtn label={L('Carpeta nueva', 'New folder')} onClick={() => void create(true)}><FolderPlus size={15} /></IconBtn><IconBtn label={L('Archivo nuevo', 'New file')} onClick={() => void create(false)}><FilePlus size={15} /></IconBtn>
      <button type="button" className="small" disabled={!sel.size} onClick={() => send(pack(picked()))}>{side === 'local' ? <><ArrowUpFromLine size={13} />{L('Subir', 'Upload')}</> : <><ArrowDownToLine size={13} />{L('Descargar', 'Download')}</>}</button></header>
    <form className="path" onSubmit={e => { e.preventDefault(); void go(typed); }}>
      <IconBtn label={L('Carpeta superior', 'Parent folder')} onClick={() => void go(parent(side, v.path))}><ArrowUp size={15} /></IconBtn><IconBtn label={L('Inicio', 'Home')} onClick={() => void go(first)}><House size={15} /></IconBtn>
      <input value={typed} onChange={e => setTyped(e.target.value)} spellCheck={false} aria-label={L('Ruta', 'Path')} /><IconBtn label={L('Actualizar', 'Refresh')} onClick={() => void go(path.current)}><RefreshCw size={14} className={busy ? 'spin' : ''} /></IconBtn></form>
    {err && <p className="paneerr" role="alert">{err}</p>}
    <div className="frow head">{th('name', L('Nombre', 'Name'))}{th('size', L('Tamaño', 'Size'))}{th('mtime', L('Modificado', 'Modified'))}<span>{side === 'remote' || !WIN ? L('Permisos', 'Mode') : ''}</span></div>
    <div className="fbody" ref={body} tabIndex={0} onKeyDown={keys} onContextMenu={e => ctx(e)} onClick={e => { if (e.target === e.currentTarget) setSel(new Set()); }}>
      {rows.map(r => <div key={r.name} data-n={r.name} className={`frow ${sel.has(r.name) ? 'sel' : ''}`} draggable onClick={e => click(e, r)} onDoubleClick={() => enter(r)} onContextMenu={e => ctx(e, r)}
        onDragStart={e => { const l = sel.has(r.name) ? picked() : [r]; e.dataTransfer.setData(DRAG, JSON.stringify({ sid, side, items: pack(l) })); e.dataTransfer.effectAllowed = 'copy'; }} onDrop={r.dir ? e => drop(e, full(r)) : undefined}>
        <span title={r.name}>{r.dir ? <Folder size={15} className="dir" /> : <File size={15} />}<i>{r.name}</i>{r.link && <Link2 size={12} />}</span><span>{r.dir ? '' : bytes(r.size)}</span><span>{when(r.mtime)}</span><span title={r.owner}>{perm(r.mode)}</span></div>)}
      {!rows.length && !busy && !err && <p className="none">{filter ? L('Nada coincide con el filtro.', 'Nothing matches the filter.') : L('Carpeta vacía', 'Empty folder')}</p>}
    </div>
    <footer>{rows.length} {rows.length === 1 ? L('elemento', 'item') : L('elementos', 'items')}{sel.size > 0 && ` · ${sel.size} ${sel.size === 1 ? L('seleccionado', 'selected') : L('seleccionados', 'selected')} (${bytes(size)})`}</footer>
  </section>;
}

function Queue({ sid }: { sid: string }) {
  const all = useStore(s => s.transfers), l = all.filter(t => t.sessionId === sid);
  if (!l.length) return null;
  const live = l.filter(t => t.status === 'running' || t.status === 'queued').length;
  const text = { queued: L('En espera', 'Queued'), running: '', done: L('Listo', 'Done'), error: L('Error', 'Error'), cancelled: L('Cancelado', 'Cancelled') };
  return <section className="queue" aria-label={L('Transferencias', 'Transfers')}><header><b>{L('Transferencias', 'Transfers')}</b> {live > 0 && `${live} ${L('activas', 'active')}`}</header><div>
    {l.map(t => <div key={t.id} className={`tr ${t.status}`}>{t.dir === 'up' ? <ArrowUpFromLine size={13} /> : <ArrowDownToLine size={13} />}<span title={t.name}>{t.name}</span>
      <progress max={Math.max(t.total, 1)} value={t.status === 'done' ? Math.max(t.total, 1) : Math.min(t.done, t.total)} />
      <span title={t.error}>{t.status === 'running' ? `${bytes(Math.min(t.done, t.total))} / ${bytes(t.total)} · ${bytes(t.speed)}/s${t.files > 1 ? ` · ${t.filesDone}/${t.files}` : ''}` : t.status === 'error' ? explain(new Error(t.error ?? '')) : text[t.status]}</span>
      {(t.status === 'running' || t.status === 'queued') && <IconBtn label={L('Cancelar', 'Cancel')} onClick={() => { call('fs:cancel', t.id).catch(fail); }}><X size={13} /></IconBtn>}</div>)}
  </div></section>;
}

function Editor({ side, path, text, sid, close, saved }: { side: Side; path: string; text: string; sid: string; close: () => void; saved: () => void }) {
  // The text box turns CRLF into LF; the original line endings are restored on save.
  const crlf = /\r\n/.test(text), base = text.replace(/\r\n/g, '\n');
  const [v, setV] = useState(base), [ref, setRef] = useState(base), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); try { await call('fs:write', sid, side, path, crlf ? v.replace(/\n/g, '\r\n') : v); setRef(v); saved(); toast(L('Archivo guardado', 'File saved')); } catch (e) { fail(e); } finally { setBusy(false); } };
  const leave = async () => { if (v === ref || await confirm(L('¿Descartar los cambios?', 'Discard changes?'), path, L('Descartar', 'Discard'), true)) close(); };
  return <Dialog title={path} size="full" onClose={() => void leave()} onSubmit={() => void save()} foot={<><small>{v !== ref ? L('Cambios sin guardar', 'Unsaved changes') : ''}</small><i /><button type="button" onClick={() => void leave()}>{L('Cerrar', 'Close')}</button><button className="primary" disabled={busy || v === ref}>{L('Guardar', 'Save')}</button></>}>
    <textarea className="code" autoFocus spellCheck={false} value={v} onChange={e => setV(e.target.value)} onKeyDown={e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); if (v !== ref) void save(); } }} /></Dialog>;
}
