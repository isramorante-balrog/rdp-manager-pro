import { call, explain, L } from '../bridge.ts';
import { act, useStore } from '../store.ts';
import { Dialog } from '../ui/kit.tsx';

/** The notes come in both languages; shows the one in use, as plain text. */
function plain(notes: string): string {
  const parts = notes.replace(/\r/g, '').split(/^\*\*(Español|English)\*\*$/m);
  const at = parts.indexOf(L('Español', 'English'));
  return (at < 0 ? notes : parts[at + 1]!).replace(/^- /gm, '• ').replace(/\*\*|`|(?<!\w)\*|\*(?!\w)/g, '').trim();
}
export function UpdateDialog() {
  const u = useStore(s => s.update), n = useStore(s => s.tabs.filter(t => t.state === 'open').length), busy = u.status === 'working';
  return <Dialog title={L(`Versión ${u.version ?? ''} disponible`, `Version ${u.version ?? ''} available`)} onSubmit={act(() => u.manual ? call('app:external', u.url!) : call('update:install'))}
    foot={<><button type="button" onClick={act(() => call('app:external', u.url!))}>{L('Ver en GitHub', 'See on GitHub')}</button><i /><button className="primary" disabled={busy}>{busy ? L('Descargando', 'Downloading') : u.manual ? L('Descargar', 'Download') : L('Actualizar y reiniciar', 'Update and restart')}</button></>}>
    {u.notes && <div className="notes" tabIndex={0}>{plain(u.notes)}</div>}
    <p className="lead">{u.manual ? L('Esta copia no está instalada, así que descarga la nueva y reemplázala.', 'This copy is not installed, so download the new one and replace it.') : n ? L(`Se cerrarán las sesiones abiertas (${n}). Tus conexiones y ajustes se conservan.`, `Open sessions will close (${n}). Your connections and settings are kept.`) : L('Tus conexiones y ajustes se conservan.', 'Your connections and settings are kept.')}</p>
    {busy && <div className="meter" role="progressbar" aria-valuenow={u.progress}><i style={{ width: `${u.progress ?? 0}%` }} /></div>}
    {u.error && <p className="paneerr" role="alert">{explain(new Error(u.error))}</p>}
  </Dialog>;
}
