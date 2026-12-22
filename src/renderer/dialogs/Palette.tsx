import { useMemo, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import { parseQuick } from '../../shared/types.ts';
import { L } from '../bridge.ts';
import { closeModal, connect, get, localTerminal, open, quickConnect, set, setLayout, show, useStore, type Modal } from '../store.ts';
import { ProtoIcon } from '../ui/kit.tsx';
import { editNew, matches } from '../Sidebar.tsx';
import { runSnippet } from './Managers.tsx';

export function Palette() {
  const doc = useStore(s => s.doc!), tabs = useStore(s => s.tabs);
  const [q, setQ] = useState(''), [at, setAt] = useState(0);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase(), has = (s: string) => s.toLowerCase().includes(t);
    const go = (m: Modal) => () => open(m);
    const out: { key: string; icon?: React.ReactNode; text: string; sub: string; run: () => void }[] = [];
    if (t) for (const x of tabs.filter(x => has(x.item.name))) out.push({ key: x.id, icon: <ProtoIcon p={x.as} />, text: x.item.name, sub: L('Pestaña abierta', 'Open tab'), run: () => show(x.id) });
    const conns = doc.items.filter(i => i.kind === 'connection' && (!t || matches(i, q))).sort((a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0)).slice(0, t ? 40 : 8);
    for (const i of conns) out.push({ key: i.id, icon: <ProtoIcon p={i.protocol} />, text: i.name, sub: i.host, run: () => connect(i) });
    const p = parseQuick(q);
    if (p && /[.:@\s]/.test(q.trim())) out.push({ key: 'quick', icon: <ProtoIcon p={p.protocol} />, text: `${L('Conectar a', 'Connect to')} ${p.name}`, sub: `${p.protocol.toUpperCase()} ${p.port}`, run: () => void quickConnect(q) });
    for (const s of doc.snippets) if (!t || has(s.name)) out.push({ key: s.id, text: s.name, sub: L('Ejecutar comando', 'Run command'), run: () => void runSnippet(s) });
    const cmds: [string, () => void][] = [[L('Conexión nueva', 'New connection'), () => editNew()], [L('Terminal local', 'Local terminal'), localTerminal], [L('Vista: una sesión', 'View: one session'), () => setLayout('one')], [L('Vista: dos columnas', 'View: two columns'), () => setLayout('cols')], [L('Vista: dos filas', 'View: two rows'), () => setLayout('rows')], [L('Vista: cuatro sesiones', 'View: four sessions'), () => setLayout('grid')], [L('Escribir en todas las terminales', 'Type in all terminals'), () => set({ broadcast: !get().broadcast })], [L('Credenciales', 'Credentials'), go({ type: 'credentials' })], [L('Túneles SSH', 'SSH tunnels'), go({ type: 'tunnels' })], [L('Comandos guardados', 'Saved commands'), go({ type: 'snippets' })], [L('Importar y exportar', 'Import and export'), go({ type: 'import' })], [L('Ajustes', 'Settings'), go({ type: 'settings' })]];
    for (const [text, run] of cmds) if (!t || has(text)) out.push({ key: text, text, sub: '', run });
    return out;
  }, [q, doc, tabs]);
  const sel = Math.min(at, rows.length - 1);
  const run = (i: number) => { const r = rows[i]; if (r) { closeModal(); r.run(); } };
  return <div className="veil top" onMouseDown={e => { if (e.target === e.currentTarget) closeModal(); }}><div className="palette" role="dialog" aria-modal="true" aria-label={L('Ir a', 'Go to')}>
    <div className="search"><Search size={16} /><input autoFocus value={q} placeholder={L('Buscar, o escribir ssh usuario@servidor', 'Search, or type ssh user@server')} spellCheck={false} role="combobox" aria-expanded aria-controls="pal" onChange={e => { setQ(e.target.value); setAt(0); }}
      onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = (sel + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(rows.length, 1); setAt(n); document.getElementById(`p-${n}`)?.scrollIntoView({ block: 'nearest' }); } if (e.key === 'Enter') { e.preventDefault(); run(sel); } if (e.key === 'Escape') { e.stopPropagation(); closeModal(); } }} /></div>
    <div id="pal" role="listbox">{rows.map((r, i) => <button type="button" id={`p-${i}`} key={r.key} role="option" aria-selected={i === sel} className={i === sel ? 'on' : ''} onMouseMove={() => setAt(i)} onClick={() => run(i)}>{r.icon ?? <ArrowRight size={14} />}<span>{r.text}</span><small>{r.sub}</small></button>)}{!rows.length && <p className="none">{L('Sin resultados', 'No results')}</p>}</div>
  </div></div>;
}
