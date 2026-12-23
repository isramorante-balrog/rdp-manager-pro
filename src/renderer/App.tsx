import { useEffect, useState } from 'react';
import { AppWindow, ArrowUpCircle, Columns2, FolderInput, Globe, Grid2x2, KeyRound, Lock, PanelLeft, Plus, Rows2, Search, Settings, Square, SquareTerminal, TextCursorInput, Waypoints, X } from 'lucide-react';
import type { Item } from '../shared/types.ts';
import { call, explain, inBrowser, isMac, L } from './bridge.ts';
import { act, boot, closeModal, closeOthers, closeTab, confirm, connect, cycle, enter, fail, get, kindOf, localTerminal, moveTab, open, quickConnect, reconnect, set, setDoc, setLayout, show, useStore, type Layout, type Tab } from './store.ts';
import { IconBtn, menu, MenuHost, ProtoIcon } from './ui/kit.tsx';
import { editNew, itemMenu, Sidebar } from './Sidebar.tsx';
import { BrowserDialog } from './dialogs/Browser.tsx';
import { UpdateDialog } from './dialogs/Update.tsx';
import { EditDialog } from './dialogs/Edit.tsx';
import { CredentialsDialog, ImportDialog, SnippetsDialog, TunnelsDialog } from './dialogs/Managers.tsx';
import { Palette } from './dialogs/Palette.tsx';
import { ConfirmDialog, InputDialog, PromptDialog } from './dialogs/Prompts.tsx';
import { SettingsDialog } from './dialogs/Settings.tsx';
import { FilesView } from './views/FilesView.tsx';
import { RdpView } from './views/RdpView.tsx';
import { TerminalView } from './views/TerminalView.tsx';
import { VncView } from './views/VncView.tsx';
import { WebPane } from './views/WebPane.tsx';

export const Mark = ({ size = 22 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="4" width="28" height="19" rx="4" fill="#e8843c" /><path d="M8.5 10.5l5 4-5 4" fill="none" stroke="#17110c" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /><path d="M16.5 18.5h7" stroke="#17110c" strokeWidth="2.8" strokeLinecap="round" /><path d="M10 28h12" stroke="#e8843c" strokeWidth="2.6" strokeLinecap="round" /></svg>;

export function App() {
  const vault = useStore(s => s.vault), doc = useStore(s => s.doc), modals = useStore(s => s.modals), prompts = useStore(s => s.prompts), toasts = useStore(s => s.toasts), sidebar = useStore(s => s.sidebar), zen = useStore(s => s.zen);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!get().doc) return;
      const mod = isMac ? e.metaKey : e.ctrlKey;
      const typing = (e.target as HTMLElement).closest?.('.term,.desk');
      if (e.ctrlKey && e.key === 'Tab') { e.preventDefault(); cycle(e.shiftKey ? -1 : 1); return; }
      if (!mod) return;
      // Inside a session the app only takes the Ctrl+Shift combinations.
      const app = e.shiftKey || (!typing && !isMac) || isMac;
      if (app && e.code === 'KeyK') { e.preventDefault(); if (get().modals.at(-1)?.type === 'palette') closeModal(); else if (!get().modals.length) open({ type: 'palette' }); }
      else if (app && e.code === 'KeyB') { e.preventDefault(); set({ sidebar: !get().sidebar }); }
      else if (app && e.code === 'KeyW') { e.preventDefault(); const id = get().slots[get().focus]; if (id) void closeTab(id); }
      else if (app && e.code === 'KeyT') { e.preventDefault(); localTerminal(); }
      else if (!typing && !get().modals.length && e.code === 'KeyN') { e.preventDefault(); editNew(); }
      else if (typing?.classList.contains('term') && ['Equal', 'NumpadAdd', 'Minus', 'NumpadSubtract', 'Digit0'].includes(e.code)) { e.preventDefault(); const f = get().doc!.settings.fontSize; const n = e.code === 'Digit0' ? 14 : Math.max(8, Math.min(40, f + (/Equal|Add/.test(e.code) ? 1 : -1))); call('doc:settings', { fontSize: n }).then(setDoc, fail); }
    };
    const full = () => { if (!document.fullscreenElement) set({ zen: false }); };
    const stop = (e: DragEvent) => e.preventDefault();
    addEventListener('keydown', key); document.addEventListener('fullscreenchange', full); addEventListener('dragover', stop); addEventListener('drop', stop);
    return () => { removeEventListener('keydown', key); document.removeEventListener('fullscreenchange', full); removeEventListener('dragover', stop); removeEventListener('drop', stop); };
  }, []);
  if (!vault) return <div className="drag" />;
  return <div className={`app ${isMac && !inBrowser ? 'mac' : ''} ${inBrowser ? 'inbrowser' : ''} ${zen ? 'zen' : ''}`}>
    {!doc ? <Gate /> : <><Titlebar /><div className="main">{sidebar && <Sidebar />}<Workspace /></div>
      {modals.map((m, i) => { switch (m.type) { case 'edit': return <EditDialog key={m.item.id} item={m.item} isNew={m.isNew} />; case 'credentials': return <CredentialsDialog key={i} />; case 'snippets': return <SnippetsDialog key={i} />; case 'tunnels': return <TunnelsDialog key={i} />; case 'settings': return <SettingsDialog key={i} />; case 'import': return <ImportDialog key={i} />; case 'browser': return <BrowserDialog key={i} />; case 'update': return <UpdateDialog key={i} />; case 'palette': return <Palette key={i} />; case 'confirm': return <ConfirmDialog key={i} m={m} />; case 'input': return <InputDialog key={`${i}${m.label}`} m={m} />; } })}
      {prompts[0] && <PromptDialog key={prompts[0].id} {...prompts[0]} />}</>}
    <MenuHost /><div className="toasts" role="status">{toasts.map(t => <div key={t.id} className={t.kind}>{t.text}<IconBtn label={L('Cerrar', 'Close')} onClick={() => set({ toasts: get().toasts.filter(x => x.id !== t.id) })}><X size={13} /></IconBtn></div>)}</div>
  </div>;
}

function Gate() {
  const v = useStore(s => s.vault!), fresh = v.state === 'new';
  const [pw, setPw] = useState(''), [again, setAgain] = useState(''), [mode, setMode] = useState<'password' | 'os'>(v.osAvailable ? 'os' : 'password'), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async () => {
    if (fresh && mode === 'password' && pw !== again) { setErr(L('Las contraseñas no coinciden.', 'The passwords do not match.')); return; }
    setBusy(true); setErr('');
    try { const d = fresh ? await call('vault:create', mode, mode === 'password' ? pw : '') : await call('vault:unlock', pw); set({ vault: await call('vault:status') }); enter(d); }
    catch (e) { setErr(explain(e)); setPw(''); setAgain(''); setBusy(false); }
  };
  return <div className="gate"><div className="drag" /><form onSubmit={e => { e.preventDefault(); void go(); }}><Mark size={52} /><h1>RDP Manager Pro</h1>
    {fresh ? <><p>{L('Tus conexiones se guardan cifradas en este equipo. ¿Cómo quieres protegerlas?', 'Your connections are kept encrypted on this computer. How do you want to protect them?')}</p>
      <label className={`opt ${mode === 'os' ? 'on' : ''} ${v.osAvailable ? '' : 'off'}`}><input type="radio" name="m" disabled={!v.osAvailable} checked={mode === 'os'} onChange={() => setMode('os')} /><span><b>{L('Con mi sesión de este equipo', 'With my session on this computer')}</b><small>{v.osAvailable ? L('Se abre sola. No se puede copiar a otro equipo.', 'Opens by itself. Cannot be copied to another computer.') : L('Este equipo no tiene un llavero del sistema disponible.', 'This computer has no system keystore available.')}</small></span></label>
      <label className={`opt ${mode === 'password' ? 'on' : ''}`}><input type="radio" name="m" checked={mode === 'password'} onChange={() => setMode('password')} /><span><b>{L('Con una contraseña maestra', 'With a master password')}</b><small>{L('Se puede usar en varios equipos. Si la olvidas, nadie puede recuperarla.', 'Works on several computers. If you forget it, nobody can recover it.')}</small></span></label></> : <p>{L('La bóveda está bloqueada.', 'The vault is locked.')}</p>}
    {((fresh && mode === 'password') || (!fresh && v.mode === 'password')) && <input type="password" key={mode} autoFocus aria-label={L('Contraseña maestra', 'Master password')} placeholder={L('Contraseña maestra', 'Master password')} value={pw} onChange={e => setPw(e.target.value)} />}
    {fresh && mode === 'password' && <input type="password" aria-label={L('Repite la contraseña', 'Repeat the password')} placeholder={L('Repite la contraseña', 'Repeat the password')} value={again} onChange={e => setAgain(e.target.value)} />}
    {err && <span className="err" role="alert">{err}</span>}
    <button className="primary big" disabled={busy || (mode === 'password' && (fresh || v.mode === 'password') && pw.length < (fresh ? 8 : 1))}>{busy ? L('Abriendo', 'Opening') : fresh ? L('Crear bóveda', 'Create vault') : L('Abrir', 'Open')}</button>
    {fresh && mode === 'password' && <small>{L('8 caracteres o más', '8 characters or more')}</small>}
    {v.state === 'locked' && <button type="button" className="link" onClick={act(async () => { await call('vault:move', 'default'); await boot(); })}>{L('Usar la bóveda predeterminada', 'Use the default vault')}</button>}
  </form></div>;
}

function Titlebar() {
  const update = useStore(s => s.update);
  const layout = useStore(s => s.layout), broadcast = useStore(s => s.broadcast), mode = useStore(s => s.vault?.mode), tunnels = useStore(s => Object.values(s.tunnels).filter(t => t.status === 'running').length);
  const views: [Layout, string, typeof Square][] = [['one', L('Una sesión', 'One session'), Square], ['cols', L('Dos columnas', 'Two columns'), Columns2], ['rows', L('Dos filas', 'Two rows'), Rows2], ['grid', L('Cuatro sesiones', 'Four sessions'), Grid2x2]];
  return <header className="bar"><IconBtn label={L('Mostrar u ocultar conexiones', 'Show or hide connections')} onClick={() => set({ sidebar: !get().sidebar })}><PanelLeft size={16} /></IconBtn><div className="brand"><Mark size={19} /><b>RDP Manager Pro</b></div>
    <button type="button" className="goto" onClick={() => open({ type: 'palette' })}><Search size={13} /><span>{L('Buscar o conectar', 'Search or connect')}</span><kbd>{isMac ? '⌘K' : 'Ctrl+Shift+K'}</kbd></button><i />
    <div className="group">{views.map(([k, t, I]) => <IconBtn key={k} label={t} on={layout === k} onClick={() => setLayout(k)}><I size={15} /></IconBtn>)}</div>
    <IconBtn label={L('Escribir en todas las terminales', 'Type in all terminals')} on={broadcast} onClick={() => set({ broadcast: !broadcast })}><TextCursorInput size={16} /></IconBtn><IconBtn label={L('Terminal local', 'Local terminal')} onClick={localTerminal}><SquareTerminal size={16} /></IconBtn>
    <IconBtn label={L('Túneles SSH', 'SSH tunnels')} className={tunnels ? 'lit' : ''} onClick={() => open({ type: 'tunnels' })}><Waypoints size={16} /></IconBtn><IconBtn label={L('Credenciales', 'Credentials')} onClick={() => open({ type: 'credentials' })}><KeyRound size={16} /></IconBtn><IconBtn label={L('Importar y exportar', 'Import and export')} onClick={() => open({ type: 'import' })}><FolderInput size={16} /></IconBtn><IconBtn label={L('Ajustes', 'Settings')} onClick={() => open({ type: 'settings' })}><Settings size={16} /></IconBtn>
    {(update.status === 'available' || update.status === 'working') && <button type="button" className="swap primary" title={L('Hay una versión nueva', 'There is a new version')} onClick={() => open({ type: 'update' })}><ArrowUpCircle size={15} />{update.status === 'working' ? `${update.progress ?? 0}%` : L('Actualizar', 'Update')}</button>}
    <button type="button" className="swap" onClick={() => open({ type: 'browser' })}>{inBrowser ? <AppWindow size={15} /> : <Globe size={15} />}{inBrowser ? L('Ir a la aplicación', 'Go to the app') : L('Ir al navegador', 'Go to the browser')}</button>
    {mode === 'password' && <IconBtn label={L('Bloquear', 'Lock')} onClick={act(async () => { if (!get().tabs.some(t => t.state === 'open') || await confirm(L('¿Bloquear la bóveda?', 'Lock the vault?'), L('Se cerrarán todas las sesiones abiertas.', 'All open sessions will close.'), L('Bloquear', 'Lock'))) await call('vault:lock'); })}><Lock size={15} /></IconBtn>}
  </header>;
}

function Workspace() {
  const tabs = useStore(s => s.tabs), slots = useStore(s => s.slots), focus = useStore(s => s.focus), layout = useStore(s => s.layout);
  const cur = slots[focus];
  return <main className="work">{tabs.length > 0 && <div className="tabs" role="tablist" onDoubleClick={e => { if (e.target === e.currentTarget) show(null); }}>
    {tabs.map(t => <div key={t.id} role="tab" tabIndex={0} aria-selected={t.id === cur} className={`tab ${t.id === cur ? 'on' : slots.includes(t.id) ? 'vis' : ''}`} title={`${t.item.name}\n${t.item.host}`} style={t.item.color ? { boxShadow: `inset 0 2px ${t.item.color}` } : undefined} draggable onDragStart={e => e.dataTransfer.setData('application/x-rmp-tab', t.id)} onDragOver={e => { if (e.dataTransfer.types.includes('application/x-rmp-tab')) e.preventDefault(); }} onDrop={e => { const id = e.dataTransfer.getData('application/x-rmp-tab'); if (id) moveTab(id, t.id); }}
      onMouseDown={e => { if (e.button === 0) show(t.id); if (e.button === 1) { e.preventDefault(); void closeTab(t.id); } }} onKeyDown={e => { if (e.key === 'Enter') show(t.id); }} onContextMenu={e => menu(e, [{ label: L('Reconectar', 'Reconnect'), run: () => reconnect(t.id) }, { label: L('Duplicar sesión', 'Duplicate session'), run: () => connect(t.item, t.as) }, ...(t.item.updatedAt === 0 && t.item.id !== 'local' ? [{ label: L('Guardar conexión', 'Save connection'), run: () => open({ type: 'edit', item: t.item, isNew: true }) }] : []), { label: '', sep: true }, { label: L('Cerrar', 'Close'), run: () => void closeTab(t.id) }, { label: L('Cerrar las demás', 'Close the others'), disabled: tabs.length < 2, run: () => void closeOthers(t.id) }, { label: L('Cerrar todas', 'Close all'), run: () => void closeOthers(null) }])}>
      <ProtoIcon p={t.as} size={14} /><span>{t.item.name}</span><b className={`dot ${t.state} ${t.activity ? 'act' : ''}`} /><IconBtn label={L('Cerrar', 'Close')} onMouseDown={e => e.stopPropagation()} onClick={() => void closeTab(t.id)}><X size={12} /></IconBtn></div>)}
    <IconBtn label={L('Inicio', 'Home')} onClick={() => show(null)}><Plus size={15} /></IconBtn></div>}
    <div className={`slots l-${layout}`}>
      {tabs.map(t => { const i = slots.indexOf(t.id); return <div key={t.id} className={`slot s${i} ${layout !== 'one' && i === focus ? 'focus' : ''}`} hidden={i < 0} onPointerDownCapture={() => { if (i >= 0 && get().focus !== i) set({ focus: i }); }}><View t={t} visible={i >= 0} focused={i >= 0 && i === focus} /></div>; })}
      {slots.map((id, i) => id ? null : <div key={`h${i}`} className={`slot s${i} ${layout !== 'one' && i === focus ? 'focus' : ''}`} onPointerDownCapture={() => { if (get().focus !== i) set({ focus: i }); }}>{layout === 'one' || i === focus ? <Home /> : <p className="none">{L('Panel libre: elige una conexión', 'Free pane: pick a connection')}</p>}</div>)}
    </div></main>;
}
function View({ t, visible, focused }: { t: Tab; visible: boolean; focused: boolean }) {
  const k = kindOf(t);
  if (t.as === 'rdp') return <RdpView tab={t} visible={visible} focused={focused} />;
  if (t.as === 'vnc') return <VncView tab={t} focused={focused} />;
  if (k === 'files') return <FilesView tab={t} />;
  if (k === 'web') return <WebPane tab={t} />;
  return <TerminalView tab={t} visible={visible} focused={focused} />;
}

function Home() {
  const items = useStore(s => s.doc!.items), [q, setQ] = useState('');
  const conns = items.filter(i => i.kind === 'connection'), fav = conns.filter(i => i.favorite), recent = conns.filter(i => i.lastUsed).sort((a, b) => b.lastUsed! - a.lastUsed!).slice(0, 8);
  const card = (i: Item) => <button type="button" key={i.id} className="card" onClick={() => connect(i)} onContextMenu={e => itemMenu(e, i)}><ProtoIcon p={i.protocol} size={18} color={i.color} /><span><b>{i.name}</b><small>{i.protocol === 'local' ? i.options.shell ?? '' : i.host}</small></span></button>;
  return <div className="home"><form className="quick" onSubmit={e => { e.preventDefault(); void quickConnect(q).then(ok => { if (ok) setQ(''); }, fail); }}><label htmlFor="quick">{L('Conexión rápida', 'Quick connection')}</label><div><input id="quick" value={q} onChange={e => setQ(e.target.value)} spellCheck={false} placeholder={L('ssh usuario@servidor, rdp://servidor, 192.168.1.5:5900', 'ssh user@server, rdp://server, 192.168.1.5:5900')} /><button className="primary" disabled={!q.trim()}>{L('Conectar', 'Connect')}</button></div></form>
    {fav.length > 0 && <section><h2>{L('Favoritas', 'Favourites')}</h2><div className="cards">{fav.map(card)}</div></section>}{recent.length > 0 && <section><h2>{L('Recientes', 'Recent')}</h2><div className="cards">{recent.map(card)}</div></section>}
    {!conns.length && <section><h2>{L('Empieza aquí', 'Start here')}</h2><div className="cards"><button type="button" className="card" onClick={() => editNew()}><Plus size={18} /><span><b>{L('Crear una conexión', 'Create a connection')}</b><small>RDP, VNC, SSH, Telnet, SFTP, FTP, Web</small></span></button><button type="button" className="card" onClick={() => open({ type: 'import' })}><FolderInput size={18} /><span><b>{L('Importar las que ya tienes', 'Import the ones you have')}</b><small>mRemoteNG, RDCMan, PuTTY, MobaXterm, CSV</small></span></button></div></section>}</div>;
}
