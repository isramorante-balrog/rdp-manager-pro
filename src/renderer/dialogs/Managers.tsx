import { useEffect, useState } from 'react';
import { KeyRound, Pencil, Play, Plus, Square, Trash2, Waypoints } from 'lucide-react';
import { uid, type Credential, type Snippet, type Tunnel } from '../../shared/types.ts';
import { call, explain, L } from '../bridge.ts';
import { act, ask, closeModal, confirm, fail, get, inputs, setDoc, toast, useStore } from '../store.ts';
import { Check, Dialog, Field, IconBtn } from '../ui/kit.tsx';
import { Secret } from './Edit.tsx';

const remove = (kind: 'credentials' | 'snippets' | 'tunnels', id: string, name: string, body: string) => async () => { if (await confirm(L(`¿Eliminar "${name}"?`, `Delete "${name}"?`), body, L('Eliminar', 'Delete'), true)) setDoc(await call('doc:remove', kind, id)); };
const Empty = ({ children }: { children: string }) => <p className="none">{children}</p>;

export function CredentialsDialog() {
  const list = useStore(s => s.doc!.credentials), items = useStore(s => s.doc!.items);
  const [e, setE] = useState<Credential | null>(null);
  if (e) return <Dialog title={L('Credencial', 'Credential')} onClose={() => setE(null)} onSubmit={() => { if (!e.name.trim()) { toast(L('Ponle un nombre.', 'Give it a name.'), 'error'); return; } call('doc:saveCredential', { ...e, name: e.name.trim() }).then(d => { setDoc(d); setE(null); }, fail); }}
    foot={<><i /><button type="button" onClick={() => setE(null)}>{L('Volver', 'Back')}</button><button className="primary">{L('Guardar', 'Save')}</button></>}><div className="grid">
      <Field label={L('Nombre', 'Name')} wide><input autoFocus value={e.name} onChange={x => setE({ ...e, name: x.target.value })} /></Field>
      <Field label={L('Usuario', 'Username')}><input value={e.username} spellCheck={false} onChange={x => setE({ ...e, username: x.target.value })} /></Field><Field label={L('Dominio', 'Domain')}><input value={e.domain} placeholder={L('Opcional', 'Optional')} spellCheck={false} onChange={x => setE({ ...e, domain: x.target.value })} /></Field>
      <Field label={L('Contraseña', 'Password')} wide><Secret value={e.password} saved={e.hasPassword} onChange={v => setE({ ...e, password: v })} reveal={() => call('secret:reveal', 'credential', e.id)} /></Field>
      <Field label={L('Llave privada SSH', 'SSH private key')} wide hint={L('Pega la llave o carga el archivo. Formatos OpenSSH, PEM y PuTTY (.ppk).', 'Paste the key or load the file. OpenSSH, PEM and PuTTY (.ppk) formats.')}><textarea className="code" rows={4} spellCheck={false} value={e.privateKey ?? ''} placeholder={e.hasKey && e.privateKey === undefined ? L('Guardada, sin cambios', 'Saved, unchanged') : '-----BEGIN OPENSSH PRIVATE KEY-----'} onChange={x => setE({ ...e, privateKey: x.target.value })} /></Field>
      <Field label={L('Cargar llave', 'Load key')}><input type="file" onChange={x => { const f = x.target.files?.[0]; if (f) { if (f.size > 65536) toast(L('Ese archivo no parece una llave.', 'That file does not look like a key.'), 'error'); else void f.text().then(t => setE(c => c && ({ ...c, privateKey: t }))); } }} /></Field>
      <Field label={L('Frase de la llave', 'Key passphrase')}><Secret value={e.passphrase} onChange={v => setE({ ...e, passphrase: v })} placeholder={e.hasKey ? L('Sin cambios si queda vacía', 'Unchanged if left empty') : L('Opcional', 'Optional')} /></Field>
    </div></Dialog>;
  return <Dialog title={L('Credenciales', 'Credentials')} foot={<><i /><button type="button" className="primary" onClick={() => setE({ id: uid(), updatedAt: 0, name: '', username: '', domain: '' })}><Plus size={14} />{L('Credencial nueva', 'New credential')}</button></>}>
    <p className="lead">{L('Guarda un acceso una sola vez y úsalo en todas las conexiones o carpetas que quieras.', 'Save a sign in once and use it in as many connections or folders as you want.')}</p>
    <ul className="list">{list.map(c => { const n = items.filter(i => i.credMode === 'saved' && i.credentialId === c.id).length; return <li key={c.id}><KeyRound size={16} /><div><b>{c.name}</b><small>{c.domain ? `${c.domain}\\` : ''}{c.username}{c.hasKey ? ` · ${L('llave SSH', 'SSH key')}` : ''} · {n} {L('en uso', 'in use')}</small></div><IconBtn label={L('Editar', 'Edit')} onClick={() => setE(c)}><Pencil size={14} /></IconBtn><IconBtn label={L('Eliminar', 'Delete')} onClick={act(remove('credentials', c.id, c.name, n ? L(`${n} conexiones la usan y volverán a pedir la contraseña.`, `${n} connections use it and will ask for the password again.`) : L('No la usa ninguna conexión.', 'No connection uses it.')))}><Trash2 size={14} /></IconBtn></li>; })}</ul>
    {!list.length && <Empty>{L('Todavía no hay credenciales.', 'There are no credentials yet.')}</Empty>}
  </Dialog>;
}

/** Sends a snippet to the focused terminal, asking for any {{variable}} first. */
export async function runSnippet(s: Snippet): Promise<void> {
  const st = get(), id = st.slots[st.focus];
  const targets = st.broadcast ? [...inputs.values()] : id && inputs.has(id) ? [inputs.get(id)!] : [];
  if (!targets.length) { toast(L('Abre una terminal y selecciónala primero.', 'Open a terminal and select it first.'), 'error'); return; }
  let body = s.body;
  for (const v of new Set([...body.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(m => m[1]!))) {
    const x = await ask(s.name, v);
    if (x === null) return;
    body = body.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (m, k: string) => k === v ? x : m);
  }
  const text = body.replace(/\r?\n/g, '\r');
  for (const f of targets) f(text.endsWith('\r') ? text : text + '\r');
}

export function SnippetsDialog() {
  const list = useStore(s => s.doc!.snippets);
  const [e, setE] = useState<Snippet | null>(null);
  if (e) return <Dialog title={L('Comando guardado', 'Saved command')} onClose={() => setE(null)} onSubmit={() => { if (!e.name.trim() || !e.body.trim()) { toast(L('Escribe un nombre y un comando.', 'Enter a name and a command.'), 'error'); return; } call('doc:saveSnippet', e).then(d => { setDoc(d); setE(null); }, fail); }} foot={<><i /><button type="button" onClick={() => setE(null)}>{L('Volver', 'Back')}</button><button className="primary">{L('Guardar', 'Save')}</button></>}><div className="grid">
    <Field label={L('Nombre', 'Name')} wide><input autoFocus value={e.name} onChange={x => setE({ ...e, name: x.target.value })} /></Field><Field label={L('Comando', 'Command')} wide hint={L('Usa {{nombre}} para que pregunte un valor antes de ejecutar.', 'Use {{name}} to be asked for a value before it runs.')}><textarea className="code" rows={7} spellCheck={false} value={e.body} onChange={x => setE({ ...e, body: x.target.value })} /></Field></div></Dialog>;
  return <Dialog title={L('Comandos guardados', 'Saved commands')} foot={<><i /><button type="button" className="primary" onClick={() => setE({ id: uid(), updatedAt: 0, name: '', body: '' })}><Plus size={14} />{L('Comando nuevo', 'New command')}</button></>}>
    <p className="lead">{L('Se ejecutan en la terminal seleccionada, o en todas si la escritura múltiple está activa.', 'They run in the selected terminal, or in all of them when typing in all is on.')}</p>
    <ul className="list">{list.map(s => <li key={s.id}><IconBtn label={L('Ejecutar', 'Run')} onClick={() => { closeModal(); void runSnippet(s); }}><Play size={14} /></IconBtn><div><b>{s.name}</b><small className="mono">{s.body.split('\n')[0]}</small></div><IconBtn label={L('Editar', 'Edit')} onClick={() => setE(s)}><Pencil size={14} /></IconBtn><IconBtn label={L('Eliminar', 'Delete')} onClick={act(remove('snippets', s.id, s.name, s.body.slice(0, 120)))}><Trash2 size={14} /></IconBtn></li>)}</ul>
    {!list.length && <Empty>{L('Todavía no hay comandos.', 'There are no commands yet.')}</Empty>}
  </Dialog>;
}

export function TunnelsDialog() {
  const list = useStore(s => s.doc!.tunnels), states = useStore(s => s.tunnels), items = useStore(s => s.doc!.items);
  const ssh = items.filter(i => i.kind === 'connection' && i.protocol === 'ssh');
  const [e, setE] = useState<Tunnel | null>(null);
  const kinds = { L: L('Local: un puerto de este equipo llega a un servicio remoto', 'Local: a port here reaches a remote service'), R: L('Remoto: un puerto del servidor llega a este equipo', 'Remote: a port on the server reaches this computer'), D: L('SOCKS: navegar a través del servidor', 'SOCKS: browse through the server') };
  if (e) {
    const save = () => {
      const port = (n: number) => Number.isInteger(n) && n > 0 && n < 65536;
      if (!e.connectionId || !port(e.bindPort) || (e.type !== 'D' && (!e.destHost.trim() || !port(e.destPort)))) { toast(L('Completa la conexión, los puertos y el destino.', 'Fill in the connection, ports and destination.'), 'error'); return; }
      call('doc:saveTunnel', { ...e, name: e.name.trim() || `${e.bindPort} → ${e.type === 'D' ? 'SOCKS' : `${e.destHost}:${e.destPort}`}` }).then(d => { setDoc(d); setE(null); }, fail);
    };
    return <Dialog title={L('Túnel SSH', 'SSH tunnel')} onClose={() => setE(null)} onSubmit={save} foot={<><i /><button type="button" onClick={() => setE(null)}>{L('Volver', 'Back')}</button><button className="primary">{L('Guardar', 'Save')}</button></>}><div className="grid">
      <Field label={L('Nombre', 'Name')}><input autoFocus value={e.name} placeholder={L('Opcional', 'Optional')} onChange={x => setE({ ...e, name: x.target.value })} /></Field><Field label={L('A través de', 'Through')}><select value={e.connectionId} onChange={x => setE({ ...e, connectionId: x.target.value })}><option value="">{L('Elegir', 'Choose')}</option>{ssh.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
      <Field label={L('Tipo', 'Type')} wide><select value={e.type} onChange={x => setE({ ...e, type: x.target.value as Tunnel['type'] })}>{(['L', 'R', 'D'] as const).map(k => <option key={k} value={k}>{kinds[k]}</option>)}</select></Field>
      <Field label={L('Escuchar en', 'Listen on')} hint={L('127.0.0.1 lo deja solo para este equipo', '127.0.0.1 keeps it on this computer only')}><input value={e.bindHost} spellCheck={false} onChange={x => setE({ ...e, bindHost: x.target.value.trim() })} /></Field><Field label={L('Puerto', 'Port')}><input type="number" value={e.bindPort || ''} onChange={x => setE({ ...e, bindPort: Number(x.target.value) })} /></Field>
      {e.type !== 'D' && <><Field label={L('Destino', 'Destination')}><input value={e.destHost} spellCheck={false} onChange={x => setE({ ...e, destHost: x.target.value.trim() })} /></Field><Field label={L('Puerto de destino', 'Destination port')}><input type="number" value={e.destPort || ''} onChange={x => setE({ ...e, destPort: Number(x.target.value) })} /></Field></>}
      <Check label={L('Iniciar al abrir la bóveda', 'Start when the vault opens')} value={e.autoStart} onChange={x => setE({ ...e, autoStart: x })} /></div></Dialog>;
  }
  return <Dialog title={L('Túneles SSH', 'SSH tunnels')} size="wide" foot={<><i /><button type="button" className="primary" disabled={!ssh.length} onClick={() => setE({ id: uid(), updatedAt: 0, name: '', connectionId: ssh[0]?.id ?? '', type: 'L', bindHost: '127.0.0.1', bindPort: 0, destHost: 'localhost', destPort: 0, autoStart: false })}><Plus size={14} />{L('Túnel nuevo', 'New tunnel')}</button></>}>
    <ul className="list">{list.map(t => { const s = states[t.id], up = s?.status === 'running', busy = s?.status === 'starting'; return <li key={t.id}><Waypoints size={16} className={up ? 'ok' : s?.status === 'error' ? 'bad' : ''} /><div><b>{t.name}</b><small>{t.type === 'R' ? L('Servidor', 'Server') : L('Local', 'Local')} {t.bindHost}:{t.bindPort} → {t.type === 'D' ? 'SOCKS5' : `${t.destHost}:${t.destPort}`} · {items.find(i => i.id === t.connectionId)?.name}{up ? ` · ${s.conns} ${s.conns === 1 ? L('conexión', 'connection') : L('conexiones', 'connections')}` : ''}</small>{s?.error && <small className="bad">{explain(new Error(s.error))}</small>}</div>
      <button type="button" className="small" disabled={busy} onClick={act(() => up ? call('tunnel:stop', t.id) : call('tunnel:start', t.id))}>{up ? <><Square size={12} />{L('Detener', 'Stop')}</> : <><Play size={12} />{busy ? L('Iniciando', 'Starting') : L('Iniciar', 'Start')}</>}</button><IconBtn label={L('Editar', 'Edit')} onClick={() => setE(t)}><Pencil size={14} /></IconBtn><IconBtn label={L('Eliminar', 'Delete')} onClick={act(remove('tunnels', t.id, t.name, L('El túnel se detiene y se borra.', 'The tunnel stops and is deleted.')))}><Trash2 size={14} /></IconBtn></li>; })}</ul>
    {!list.length && <Empty>{ssh.length ? L('Todavía no hay túneles.', 'There are no tunnels yet.') : L('Crea primero una conexión SSH: los túneles pasan por ella.', 'Create an SSH connection first: tunnels go through it.')}</Empty>}
  </Dialog>;
}

export function ImportDialog() {
  const [need, setNeed] = useState(false), [pw, setPw] = useState(''), [res, setRes] = useState<{ n: number; w: string[] } | null>(null), [busy, setBusy] = useState(false), [out, setOut] = useState('');
  const run = async (f: () => ReturnType<typeof imp>) => { setBusy(true); try { const r = await f(); if (!r) return; if (r.needsPassword) { if (need) toast(explain(new Error('WRONG_PASSWORD')), 'error'); setNeed(true); return; } setNeed(false); setPw(''); setRes({ n: r.items.filter(i => i.kind === 'connection').length, w: r.warnings }); setDoc(await call('doc:get')); } catch (e) { fail(e); } finally { setBusy(false); } };
  const imp = (p?: string) => call('io:import', p);
  return <Dialog title={L('Importar y exportar', 'Import and export')} onSubmit={() => { if (need && pw) void run(() => imp(pw)); }}>
    <h3>{L('Traer conexiones', 'Bring connections in')}</h3><p className="lead">mRemoteNG (.xml), RDCMan (.rdg), .rdp, PuTTY (.reg), MobaXterm (.mxtsessions), OpenSSH config, CSV {L('y respaldos de esta app', 'and backups from this app')}.</p>
    <div className="row"><button type="button" className="primary" disabled={busy} onClick={() => { setRes(null); setNeed(false); void run(() => imp()); }}>{L('Elegir archivo', 'Choose file')}</button><button type="button" disabled={busy} onClick={() => { setRes(null); void run(() => call('io:sshConfig')); }}>{L('Leer mi ~/.ssh/config', 'Read my ~/.ssh/config')}</button></div>
    {need && <Field label={L('Contraseña del archivo', 'File password')}><div className="secret"><input type="password" autoFocus value={pw} onChange={e => setPw(e.target.value)} /><button className="primary" disabled={!pw || busy}>{L('Abrir', 'Open')}</button></div></Field>}
    {res && <div className="result" role="status"><b>{L(`${res.n} conexiones importadas`, `${res.n} connections imported`)}</b>{res.w.slice(0, 8).map(w => <small key={w}>{explain(new Error(w))}</small>)}</div>}
    <hr /><h3>{L('Llevar conexiones', 'Take connections out')}</h3><p className="lead">{L('El respaldo incluye todo y va cifrado. El CSV no incluye contraseñas.', 'The backup includes everything and is encrypted. The CSV has no passwords.')}</p>
    <Field label={L('Contraseña para el respaldo (8 caracteres o más)', 'Backup password (8 characters or more)')}><input type="password" autoComplete="new-password" value={out} onChange={e => setOut(e.target.value)} /></Field>
    <div className="row"><button type="button" disabled={out.length < 8} onClick={act(async () => { const f = await call('io:export', 'backup', out); if (f) { setOut(''); toast(L(`Respaldo guardado en ${f}`, `Backup saved to ${f}`)); } })}>{L('Guardar respaldo cifrado', 'Save encrypted backup')}</button><button type="button" onClick={act(async () => { const f = await call('io:export', 'csv'); if (f) toast(L(`Guardado en ${f}`, `Saved to ${f}`)); })}>{L('Exportar CSV', 'Export CSV')}</button></div>
  </Dialog>;
}

export const useVersion = (): string => { const [v, set] = useState(''); useEffect(() => { void call('app:version').then(set); }, []); return v; };
