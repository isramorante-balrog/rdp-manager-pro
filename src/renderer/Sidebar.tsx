import { useMemo, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { ChevronRight, Folder, FolderOpen, FolderPlus, Plus, Radar, Search, Star } from 'lucide-react';
import { newItem, uid, type Item } from '../shared/types.ts';
import { call, L } from './bridge.ts';
import { act, ask, confirm, connect, connectFolder, fail, get, open, probeAll, setDoc, toast, useStore } from './store.ts';
import { IconBtn, menu, ProtoIcon, type MenuItem } from './ui/kit.tsx';

export const editNew = (parentId: string | null = null): void => open({ type: 'edit', isNew: true, item: newItem({ parentId, credMode: parentId ? 'inherit' : 'own' }) });
const newFolder = async (parentId: string | null) => { const n = await ask(L('Carpeta nueva', 'New folder'), L('Nombre', 'Name')); if (n) setDoc(await call('doc:saveItems', [newItem({ kind: 'folder', name: n, parentId, credMode: 'inherit' })])); };
const save = (l: Item[]) => call('doc:saveItems', l).then(setDoc, fail);

async function duplicate(i: Item): Promise<void> {
  // The copy needs its own secret, which the interface never holds by itself.
  const password = i.hasPassword ? await call('secret:reveal', 'item', i.id) : undefined;
  await save([{ ...i, id: uid(), name: `${i.name} (${L('copia', 'copy')})`, favorite: false, lastUsed: undefined, order: i.order + 0.5, password }]);
}
async function removeItems(ids: string[]): Promise<void> {
  const all = get().doc!.items, first = all.find(i => i.id === ids[0]);
  const inside = all.filter(i => i.parentId && ids.includes(i.parentId)).length;
  if (await confirm(ids.length > 1 ? L(`¿Eliminar ${ids.length} elementos?`, `Delete ${ids.length} items?`) : L(`¿Eliminar "${first?.name}"?`, `Delete "${first?.name}"?`), inside ? L('También se elimina todo lo que contiene.', 'Everything inside is deleted too.') : L('Se borra de la bóveda junto con su contraseña guardada.', 'It is removed from the vault together with its saved password.'), L('Eliminar', 'Delete'), true)) await call('doc:deleteItems', ids).then(setDoc, fail);
}

export function itemMenu(e: MouseEvent, i: Item, ids: string[] = [i.id]): void {
  const edit = { label: L('Editar', 'Edit'), run: () => open({ type: 'edit', item: i, isNew: false }) }, del = { label: L('Eliminar', 'Delete'), danger: true, run: () => void removeItems(ids) }, sep = { label: '', sep: true };
  const conns = ids.map(x => get().doc!.items.find(y => y.id === x)).filter((x): x is Item => x?.kind === 'connection');
  if (ids.length > 1) { menu(e, [{ label: L(`Conectar ${conns.length}`, `Connect ${conns.length}`), disabled: !conns.length, run: () => conns.forEach(c => connect(c)) }, sep, del]); return; }
  if (i.kind === 'folder') { menu(e, [{ label: L('Conectar todo', 'Connect all'), run: () => connectFolder(i.id) }, sep, { label: L('Conexión nueva aquí', 'New connection here'), run: () => editNew(i.id) }, { label: L('Carpeta nueva aquí', 'New folder here'), run: () => void newFolder(i.id).catch(fail) }, sep, edit, del]); return; }
  const l: MenuItem[] = [{ label: L('Conectar', 'Connect'), run: () => connect(i) }];
  if (i.protocol === 'ssh') l.push({ label: L('Abrir archivos (SFTP)', 'Open files (SFTP)'), run: () => connect(i, 'sftp') });
  if (i.protocol === 'rdp') l.push({ label: L('Abrir con el cliente nativo', 'Open in the native client'), run: act(() => call('desk:native', i.id)) });
  l.push({ label: L('Abrir en otra ventana', 'Open in another window'), run: act(() => call('app:openWindow', i.id)) });
  if (i.mac) l.push({ label: L('Encender el equipo (Wake on LAN)', 'Wake the computer (Wake on LAN)'), run: act(async () => { await call('net:wake', i.id); toast(L('Señal de encendido enviada', 'Wake signal sent')); }) });
  menu(e, [...l, sep, { label: L('Copiar dirección', 'Copy address'), run: () => void call('clip:write', i.host) }, { label: i.favorite ? L('Quitar de favoritos', 'Remove from favourites') : L('Agregar a favoritos', 'Add to favourites'), run: () => void save([{ ...i, favorite: !i.favorite }]) }, { label: L('Duplicar', 'Duplicate'), run: act(() => duplicate(i)) }, edit, sep, del]);
}

export const matches = (i: Item, q: string): boolean => { const h = `${i.name} ${i.host} ${i.protocol} ${i.username} ${i.tags.join(' ')} ${i.notes}`.toLowerCase(); return q.toLowerCase().split(/\s+/).every(w => h.includes(w)); };

export function Sidebar() {
  const items = useStore(s => s.doc!.items), tabs = useStore(s => s.tabs), probe = useStore(s => s.probe);
  const [q, setQ] = useState(''), [sel, setSel] = useState<string[]>([]), [scan, setScan] = useState(false), [over, setOver] = useState<string | null>(null);
  const [shut, setShut] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem('shut') ?? '[]') as string[]));
  const toggle = (id: string) => { const s = new Set(shut); if (!s.delete(id)) s.add(id); setShut(s); localStorage.setItem('shut', JSON.stringify([...s])); };
  const live = new Set(tabs.filter(t => t.state === 'open').map(t => t.item.id));

  const rows = useMemo(() => {
    const kids = new Map<string | null, Item[]>();
    for (const i of items) { const l = kids.get(i.parentId) ?? []; l.push(i); kids.set(i.parentId, l); }
    const out: { i: Item; d: number }[] = [];
    if (q.trim()) return items.filter(i => i.kind === 'connection' && matches(i, q)).sort((a, b) => a.name.localeCompare(b.name)).map(i => ({ i, d: 0 }));
    const walk = (p: string | null, d: number) => { for (const i of (kids.get(p) ?? []).sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.order - b.order)) { out.push({ i, d }); if (i.kind === 'folder' && !shut.has(i.id)) walk(i.id, d + 1); } };
    walk(null, 0);
    return out;
  }, [items, q, shut]);

  const click = (e: MouseEvent, i: Item) => {
    if (e.shiftKey && sel.length) { const a = rows.findIndex(r => r.i.id === sel[0]), b = rows.findIndex(r => r.i.id === i.id); if (a >= 0) { const s = rows.slice(Math.min(a, b), Math.max(a, b) + 1).map(r => r.i.id); setSel([sel[0]!, ...s.filter(x => x !== sel[0])]); return; } }
    if (e.ctrlKey || e.metaKey) { setSel(sel.includes(i.id) ? sel.filter(x => x !== i.id) : [...sel, i.id]); return; }
    setSel([i.id]);
    if (i.kind === 'folder') toggle(i.id);
  };
  const drop = (e: DragEvent, target: Item | null) => {
    e.preventDefault(); e.stopPropagation(); setOver(null);
    const ids = e.dataTransfer.getData('application/x-rmp-items').split(',').filter(Boolean);
    if (!ids.length || (target && ids.includes(target.id))) return;
    const folder = target ? (target.kind === 'folder' ? target.id : target.parentId) : null;
    for (let p = folder; p; p = items.find(x => x.id === p)?.parentId ?? null) if (ids.includes(p)) return;
    const moved = ids.map(x => items.find(y => y.id === x)).filter((x): x is Item => !!x);
    if (target?.kind === 'connection') {
      // Dropping on a connection inserts above it and renumbers that folder.
      const sib = items.filter(i => i.parentId === folder && !ids.includes(i.id)).sort((a, b) => a.order - b.order);
      sib.splice(sib.findIndex(i => i.id === target.id), 0, ...moved);
      void save(sib.map((i, n) => ({ ...i, parentId: folder, order: n })));
    } else void save(moved.map((i, n) => ({ ...i, parentId: folder, order: Date.now() + n })));
  };
  const keys = (e: KeyboardEvent) => {
    const at = rows.findIndex(r => r.i.id === sel[0]), cur = rows[at]?.i;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]; if (n) { setSel([n.i.id]); document.getElementById(`n-${n.i.id}`)?.scrollIntoView({ block: 'nearest' }); } }
    else if (!cur) return;
    else if (e.key === 'Enter') { if (cur.kind === 'folder') toggle(cur.id); else connect(cur); }
    else if (e.key === 'ArrowRight' && cur.kind === 'folder' && shut.has(cur.id)) toggle(cur.id);
    else if (e.key === 'ArrowLeft' && cur.kind === 'folder' && !shut.has(cur.id)) toggle(cur.id);
    else if (e.key === 'F2') open({ type: 'edit', item: cur, isNew: false });
    else if (e.key === 'Delete') void removeItems(sel);
  };
  return <aside className="side" aria-label={L('Conexiones', 'Connections')}>
    <div className="search"><Search size={14} /><input id="search" value={q} onChange={e => setQ(e.target.value)} placeholder={L('Buscar conexiones', 'Search connections')} onKeyDown={e => { if (e.key === 'Enter' && rows[0]) connect(rows[0].i); if (e.key === 'Escape') setQ(''); }} />
      <IconBtn label={L('Comprobar qué servidores responden', 'Check which servers respond')} disabled={scan} onClick={() => { setScan(true); probeAll().catch(fail).finally(() => setScan(false)); }}><Radar size={15} className={scan ? 'spin' : ''} /></IconBtn>
      <IconBtn label={L('Carpeta nueva', 'New folder')} onClick={() => void newFolder(null).catch(fail)}><FolderPlus size={15} /></IconBtn><IconBtn label={L('Conexión nueva', 'New connection')} onClick={() => editNew()}><Plus size={16} /></IconBtn></div>
    <div className="tree" role="tree" tabIndex={0} aria-label={L('Conexiones', 'Connections')} onKeyDown={keys} onDragOver={e => { e.preventDefault(); setOver('root'); }} onDrop={e => drop(e, null)} onClick={e => { if (e.target === e.currentTarget) setSel([]); }}
      onContextMenu={e => menu(e, [{ label: L('Conexión nueva', 'New connection'), run: () => editNew() }, { label: L('Carpeta nueva', 'New folder'), run: () => void newFolder(null).catch(fail) }, { label: L('Importar', 'Import'), run: () => open({ type: 'import' }) }])}>
      {rows.map(({ i, d }) => { const ms = probe[i.id]; const F = shut.has(i.id) ? Folder : FolderOpen; return <div key={i.id} id={`n-${i.id}`} role="treeitem" aria-level={d + 1} aria-selected={sel.includes(i.id)} aria-expanded={i.kind === 'folder' ? !shut.has(i.id) : undefined} title={i.kind === 'folder' ? i.name : `${i.name}\n${i.host}:${i.port}${i.notes ? `\n${i.notes}` : ''}`}
        className={`node ${sel.includes(i.id) ? 'sel' : ''} ${over === i.id ? 'over' : ''}`} style={{ paddingLeft: 8 + d * 15 }} draggable onClick={e => click(e, i)} onDoubleClick={() => { if (i.kind === 'connection') connect(i); }} onContextMenu={e => { const s = sel.includes(i.id) ? sel : [i.id]; setSel(s); itemMenu(e, i, s); }}
        onDragStart={e => e.dataTransfer.setData('application/x-rmp-items', (sel.includes(i.id) ? sel : [i.id]).join(','))} onDragOver={e => { e.preventDefault(); e.stopPropagation(); setOver(i.id); }} onDragLeave={() => setOver(null)} onDrop={e => drop(e, i)}>
        {i.kind === 'folder' ? <><ChevronRight size={13} className={`chev ${shut.has(i.id) ? '' : 'down'}`} /><F size={15} className="dir" style={{ color: i.color }} /></> : <><i className="gap" /><ProtoIcon p={i.protocol} color={i.color} /></>}
        <span>{i.name}</span>{i.favorite && <Star size={11} className="star" />}
        {live.has(i.id) ? <b className="dot live" title={L('Conectada', 'Connected')} /> : ms !== undefined && ms !== -2 ? <small className={ms < 0 ? 'down' : 'up'}>{ms < 0 ? L('sin respuesta', 'no answer') : `${ms} ms`}</small> : null}</div>; })}
      {!rows.length && <p className="none">{q ? L('Ninguna conexión coincide.', 'No connection matches.') : L('Crea tu primera conexión con el botón +', 'Create your first connection with the + button')}</p>}
    </div>
  </aside>;
}
