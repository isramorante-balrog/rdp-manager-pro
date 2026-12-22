import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import '@xterm/xterm/css/xterm.css';
import { ChevronDown, ChevronUp, FileText, FolderOpen, Search, X } from 'lucide-react';
import type { HostStats } from '../../shared/types.ts';
import { bytes, call, explain, isMac, L, on } from '../bridge.ts';
import { confirm, connect, fail, get, inputs, markActivity, patchTab, reconnect, set, toast, useStore, type Tab } from '../store.ts';
import { IconBtn } from '../ui/kit.tsx';
import { THEMES } from './themes.ts';

export function TerminalView({ tab, visible, focused }: { tab: Tab; visible: boolean; focused: boolean }) {
  const host = useRef<HTMLDivElement>(null), term = useRef<Terminal>(null), fit = useRef<FitAddon>(null), search = useRef<SearchAddon>(null);
  const alive = useRef(false), tries = useRef(0), box = useRef<HTMLInputElement>(null);
  const [finding, setFinding] = useState(false), [q, setQ] = useState(''), [log, setLog] = useState<string | null>(null), [stats, setStats] = useState<HostStats | null>(null);
  const st = useStore(s => s.doc?.settings), broadcast = useStore(s => s.broadcast);
  const sid = `${tab.id}#${tab.nonce}`, sidRef = useRef(sid), item = tab.item;
  sidRef.current = sid;

  const refit = () => { if (host.current?.offsetParent && host.current.clientWidth > 20) { try { fit.current?.fit(); } catch { /* not laid out yet */ } } };

  useEffect(() => {
    const s = get().doc!.settings;
    const t = new Terminal({ allowProposedApi: true, fontFamily: '"JetBrains Mono", Menlo, Consolas, monospace', fontSize: s.fontSize, scrollback: s.scrollback, cursorBlink: true, theme: THEMES[s.termTheme] ?? THEMES.ember, macOptionIsMeta: true, rightClickSelectsWord: false });
    const f = new FitAddon(), se = new SearchAddon(), u = new Unicode11Addon();
    t.loadAddon(f); t.loadAddon(se); t.loadAddon(u); t.unicode.activeVersion = '11';
    t.loadAddon(new WebLinksAddon((e, uri) => { if (e.ctrlKey || e.metaKey) call('app:external', uri).catch(fail); }));
    t.open(host.current!);
    term.current = t; fit.current = f; search.current = se;
    const send = (d: string) => { if (alive.current) call('term:write', sidRef.current, d).catch(() => {}); };
    inputs.set(tab.id, send);
    t.onData(d => {
      if (!alive.current) { if (d === '\r') reconnect(tab.id); return; }
      if (get().broadcast) for (const w of inputs.values()) w(d); else send(d);
    });
    t.onBinary(d => send(d));
    t.onResize(({ cols, rows }) => { if (alive.current) call('term:resize', sidRef.current, cols, rows).catch(() => {}); });
    t.onSelectionChange(() => { if (get().doc?.settings.copyOnSelect && t.hasSelection()) void call('clip:write', t.getSelection()); });
    t.attachCustomKeyEventHandler(e => {
      if (e.type !== 'keydown') return true;
      const mod = isMac ? e.metaKey : e.ctrlKey && e.shiftKey;
      if (mod && e.code === 'KeyC') { if (t.hasSelection()) void call('clip:write', t.getSelection()); e.preventDefault(); return false; }
      if (mod && e.code === 'KeyV') { e.preventDefault(); void paste(); return false; }
      if (mod && e.code === 'KeyF') { e.preventDefault(); setFinding(true); setTimeout(() => box.current?.select()); return false; }
      // These belong to the app, not to the shell.
      if ((isMac ? e.metaKey : e.ctrlKey) && (e.code === 'Tab' || (e.shiftKey && ['KeyK', 'KeyW', 'KeyT', 'KeyB'].includes(e.code)) || ['Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract'].includes(e.code))) return false;
      return true;
    });
    const ro = new ResizeObserver(() => requestAnimationFrame(refit));
    ro.observe(host.current!);
    // The font may arrive after the first measurement.
    void document.fonts.load(`${s.fontSize}px "JetBrains Mono"`).then(() => { t.options.fontFamily = '"JetBrains Mono", Menlo, Consolas, monospace, ui-monospace'; refit(); });
    refit();
    return () => { ro.disconnect(); inputs.delete(tab.id); t.dispose(); };
  }, [tab.id]);

  async function paste(): Promise<void> {
    const text = await call('clip:read');
    if (!text) return;
    const lines = text.replace(/\r?\n$/, '').split('\n').length;
    if (lines > 1 && get().doc?.settings.confirmMultilinePaste && !term.current?.modes.bracketedPasteMode && !await confirm(L('¿Pegar varias líneas?', 'Paste several lines?'), L(`Son ${lines} líneas y cada una se ejecutará como un comando.`, `There are ${lines} lines and each will run as a command.`), L('Pegar', 'Paste'))) return;
    term.current?.paste(text); term.current?.focus();
  }

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, off = false;
    const me = sid, t = term.current!;
    const note = (s: string, c = 33) => t.write(`\r\n\x1b[${c}m${s}\x1b[0m\r\n`);
    const ended = (state: 'closed' | 'error', d?: string) => {
      if (off) return;
      const was = alive.current;
      alive.current = false; setStats(null); setLog(null);
      patchTab(tab.id, { state, detail: d });
      if (d !== 'CANCELLED' && item.options.autoReconnect && (was ? d : tries.current > 0) && tries.current < 8) {
        const wait = Math.min(30, 2 ** ++tries.current);
        note(L(`Se perdió la conexión. Reintento en ${wait} s`, `Connection lost. Retrying in ${wait} s`));
        timer = setTimeout(() => reconnect(tab.id), wait * 1000);
      } else note(`${d ? explain(new Error(d)) : L('Sesión terminada.', 'Session ended.')} ${L('Pulsa Enter para reconectar.', 'Press Enter to reconnect.')}`, d ? 31 : 33);
    };
    const offs = [
      on('term:data', (s, d) => { if (s !== me) return; t.write(d, () => { call('term:ack', me, d.length).catch(() => {}); }); markActivity(tab.id); }),
      on('term:state', (s, state, d) => { if (s !== me || off) return; if (state === 'open') { alive.current = true; tries.current = 0; patchTab(tab.id, { state: 'open' }); if (item.options.autoLog) setLog('…'); call('term:resize', me, t.cols, t.rows).catch(() => {}); } else if (state === 'closed' || state === 'error') ended(state, d); }),
      on('term:stats', (s, v) => { if (s === me) setStats(v); }),
    ];
    // The event already reports failures; this only avoids an unhandled rejection.
    const kick = setTimeout(() => { refit(); call('term:open', me, item.id, t.cols, t.rows).catch(() => {}); }, 30);
    return () => { off = true; alive.current = false; clearTimeout(timer); clearTimeout(kick); offs.forEach(f => f()); call('term:close', me).catch(() => {}); };
  }, [sid]);

  useEffect(() => { const t = term.current; if (t && st) { t.options.fontSize = st.fontSize; t.options.theme = THEMES[st.termTheme] ?? THEMES.ember; t.options.scrollback = st.scrollback; refit(); } }, [st?.fontSize, st?.termTheme, st?.scrollback]);
  useEffect(() => { if (visible) requestAnimationFrame(refit); }, [visible]);
  useEffect(() => { if (focused && !get().modals.length) term.current?.focus(); }, [focused]);

  const find = (dir: 1 | -1) => { if (q) search.current?.[dir > 0 ? 'findNext' : 'findPrevious'](q, { decorations: { matchOverviewRuler: '#e8843c', activeMatchColorOverviewRuler: '#fff', matchBackground: '#6b4a1e', activeMatchBackground: '#e8843c' } }); };
  return <div className="term" style={{ background: (THEMES[st?.termTheme ?? 'ember'] ?? THEMES.ember)!.background }}>
    <div className="term-host" ref={host} onContextMenu={e => { e.preventDefault(); if (st?.rightClickPaste) void paste(); }} />
    {finding && <div className="find">
      <input ref={box} value={q} autoFocus placeholder={L('Buscar en la terminal', 'Search the terminal')} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') find(e.shiftKey ? -1 : 1); if (e.key === 'Escape') { setFinding(false); search.current?.clearDecorations(); term.current?.focus(); } }} />
      <IconBtn label={L('Anterior', 'Previous')} onClick={() => find(-1)}><ChevronUp size={14} /></IconBtn><IconBtn label={L('Siguiente', 'Next')} onClick={() => find(1)}><ChevronDown size={14} /></IconBtn>
      <IconBtn label={L('Cerrar', 'Close')} onClick={() => { setFinding(false); search.current?.clearDecorations(); term.current?.focus(); }}><X size={14} /></IconBtn>
    </div>}
    <div className="strip">
      {stats && <div className="stats"><Meter k="CPU" v={stats.cpu} /><Meter k="RAM" v={stats.mem} title={bytes(stats.memTotal)} /><Meter k={L('Disco', 'Disk')} v={stats.disk} /><span>{L('Carga', 'Load')} {stats.load.toFixed(2)}</span><span>{L('Activo', 'Up')} {Math.floor(stats.uptime / 86400)}d {Math.floor(stats.uptime % 86400 / 3600)}h</span></div>}
      <i />
      {broadcast && <button type="button" className="live" onClick={() => set({ broadcast: false })}>{L('Escribiendo en todas', 'Typing in all')}</button>}
      <IconBtn label={L('Buscar', 'Search')} onClick={() => setFinding(true)}><Search size={14} /></IconBtn>
      {item.protocol === 'ssh' && <IconBtn label={L('Abrir archivos (SFTP)', 'Open files (SFTP)')} onClick={() => connect(item, 'sftp')}><FolderOpen size={14} /></IconBtn>}
      <IconBtn label={log ? L('Detener el registro', 'Stop logging') : L('Guardar registro de la sesión', 'Log this session')} on={!!log} disabled={tab.state !== 'open'} onClick={() => { term.current?.focus(); call('term:log', sid, !log).then(f => { setLog(f); toast(f ? L(`Registrando en ${f}`, `Logging to ${f}`) : L('Registro detenido', 'Logging stopped')); }, fail); }}><FileText size={14} /></IconBtn>
    </div>
  </div>;
}
const Meter = ({ k, v, title }: { k: string; v: number; title?: string }) => <span className="meter" title={title}>{k}<b><em style={{ width: `${v}%` }} className={v > 90 ? 'hot' : ''} /></b>{v}%</span>;
