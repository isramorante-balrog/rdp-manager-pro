import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { FolderTree, Globe, MonitorSmartphone, Monitor, SquareTerminal, Terminal, Files, HardDriveUpload, ShieldCheck, X, type LucideIcon } from 'lucide-react';
import type { Protocol } from '../../shared/types.ts';
import { PROTOCOLS } from '../../shared/types.ts';
import { L } from '../bridge.ts';
import { closeModal } from '../store.ts';

const ICONS: Record<Protocol, LucideIcon> = { rdp: Monitor, vnc: MonitorSmartphone, ssh: SquareTerminal, telnet: Terminal, local: Terminal, sftp: Files, ftp: HardDriveUpload, ftps: ShieldCheck, web: Globe };
export const ProtoIcon = ({ p, size = 15, color }: { p: Protocol; size?: number; color?: string }) => { const I = ICONS[p]; return <I size={size} strokeWidth={1.9} color={color ?? PROTOCOLS[p].color} aria-label={PROTOCOLS[p].label} />; };
export { FolderTree };

export const IconBtn = ({ label, on, children, ...p }: { label: string; on?: boolean; children: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) =>
  <button type="button" title={label} aria-label={label} aria-pressed={on} {...p} className={`ib ${on ? 'on' : ''} ${p.className ?? ''}`}>{children}</button>;

export const Field = ({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) =>
  <label className={`field ${wide ? 'wide' : ''}`}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;

export const Check = ({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) =>
  <label className="check"><input type="checkbox" checked={value} onChange={e => onChange(e.target.checked)} /><span>{label}{hint && <small>{hint}</small>}</span></label>;

export function Dialog({ title, children, foot, size = '', onSubmit, onClose = closeModal }: { title: string; children: ReactNode; foot?: ReactNode; size?: string; onSubmit?: () => void; onClose?: () => void }) {
  const ref = useRef<HTMLFormElement>(null), close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = ref.current!;
    if (!el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[autofocus],.body input:not([type=checkbox]),.body textarea,.body select') ?? el.querySelector<HTMLElement>('footer .primary') ?? el).focus();
    // A control that disables itself drops the focus on the page: Escape must still work from there.
    const lost = (e: KeyboardEvent) => { if (e.key === 'Escape' && document.activeElement === document.body && el === [...document.querySelectorAll('form.dialog')].at(-1)) close.current(); };
    addEventListener('keydown', lost);
    return () => { removeEventListener('keydown', lost); before?.focus?.(); };
  }, []);
  return <div className="veil" onMouseDown={e => { if (e.target === e.currentTarget && !onSubmit) onClose(); }}>
    <form ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`dialog ${size}`} onSubmit={e => { e.preventDefault(); onSubmit?.(); }}
      onKeyDown={e => {
        if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
        if (e.key === 'Tab') {
          const f = [...ref.current!.querySelectorAll<HTMLElement>('button,input,select,textarea,[tabindex="0"]')].filter(x => !(x as HTMLButtonElement).disabled && x.offsetParent);
          const a = f[0], z = f.at(-1);
          if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z?.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); }
        }
      }}>
      <header><h2>{title}</h2><IconBtn label={L('Cerrar', 'Close')} onClick={onClose}><X size={16} /></IconBtn></header>
      <div className="body">{children}</div>
      {foot && <footer>{foot}</footer>}
    </form>
  </div>;
}

export interface MenuItem { label: string; run?: () => void; danger?: boolean; disabled?: boolean; sep?: boolean }
let openMenu: ((m: { x: number; y: number; items: MenuItem[] } | null) => void) | null = null;
export const menu = (e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, items: MenuItem[]): void => { e.preventDefault(); e.stopPropagation(); openMenu?.({ x: e.clientX, y: e.clientY, items }); };
export function MenuHost() {
  const [m, setM] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { openMenu = setM; return () => { openMenu = null; }; }, []);
  useEffect(() => {
    if (!m) return;
    const el = ref.current!;
    el.style.left = Math.min(m.x, innerWidth - el.offsetWidth - 6) + 'px';
    el.style.top = Math.max(6, Math.min(m.y, innerHeight - el.offsetHeight - 6)) + 'px';
    el.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    const off = (e: Event) => { if (!el.contains(e.target as Node)) setM(null); };
    addEventListener('mousedown', off, true); addEventListener('blur', off); addEventListener('resize', off);
    return () => { removeEventListener('mousedown', off, true); removeEventListener('blur', off); removeEventListener('resize', off); };
  }, [m]);
  if (!m) return null;
  return <div ref={ref} className="menu" role="menu" onKeyDown={e => {
    if (e.key === 'Escape') { e.stopPropagation(); setM(null); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const b = [...ref.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')]; const i = b.indexOf(document.activeElement as HTMLElement); b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length]?.focus(); }
  }}>{m.items.map((i, k) => i.sep ? <hr key={k} /> : <button key={k} role="menuitem" type="button" className={i.danger ? 'danger' : ''} disabled={i.disabled} onClick={() => { setM(null); i.run?.(); }}>{i.label}</button>)}</div>;
}
