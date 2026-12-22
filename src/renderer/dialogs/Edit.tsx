import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { PROTOCOLS, type ConnOptions, type Item, type Protocol } from '../../shared/types.ts';
import { call, L } from '../bridge.ts';
import { closeModal, connect, fail, open, setDoc, useStore } from '../store.ts';
import { Check, Dialog, Field, IconBtn, ProtoIcon } from '../ui/kit.tsx';

const COLORS = ['', '#e5604d', '#e8843c', '#e0b344', '#3ecf8e', '#2bb8c4', '#4f9cf9', '#b18cff', '#e5708a'];

export function Secret({ value, saved, onChange, reveal, placeholder }: { value: string | undefined; saved?: boolean; onChange: (v: string) => void; reveal?: () => Promise<string>; placeholder?: string }) {
  const [see, setSee] = useState(false);
  return <div className="secret"><input type={see ? 'text' : 'password'} value={value ?? ''} placeholder={saved && value === undefined ? L('Guardada, sin cambios', 'Saved, unchanged') : placeholder} autoComplete="off" spellCheck={false} onChange={e => onChange(e.target.value)} />
    <IconBtn label={see ? L('Ocultar', 'Hide') : L('Mostrar', 'Show')} onClick={() => { if (!see && value === undefined && saved && reveal) reveal().then(v => { onChange(v); setSee(true); }, fail); else setSee(!see); }}>{see ? <EyeOff size={15} /> : <Eye size={15} />}</IconBtn></div>;
}

export function EditDialog({ item, isNew }: { item: Item; isNew: boolean }) {
  const doc = useStore(s => s.doc!);
  const [v, setV] = useState<Item>(item), [page, setPage] = useState<'main' | 'opts' | 'more'>('main'), [err, setErr] = useState(''), [tags, setTags] = useState(item.tags.join(', '));
  const up = (p: Partial<Item>) => setV(x => ({ ...x, ...p })), opt = (p: ConnOptions) => setV(x => ({ ...x, options: { ...x.options, ...p } }));
  const o = v.options, folder = v.kind === 'folder', p = v.protocol, kind = PROTOCOLS[p].kind, local = p === 'local', web = p === 'web';
  const auth = !local && !web, ssh = p === 'ssh' || p === 'sftp', jumps = doc.items.filter(i => i.protocol === 'ssh' && i.kind === 'connection' && i.id !== v.id);
  const pick = (n: Protocol) => up({ protocol: n, port: v.port === PROTOCOLS[p].port || !v.port ? PROTOCOLS[n].port : v.port });
  const below = new Set([v.id]);
  for (let n = 0; n !== below.size;) { n = below.size; doc.items.forEach(i => { if (i.parentId && below.has(i.parentId)) below.add(i.id); }); }

  const save = async (go: boolean) => {
    const host = v.host.trim(), name = v.name.trim() || host || (web ? o.url ?? '' : '');
    const url = web ? (/^https?:\/\//i.test(o.url ?? '') ? o.url! : `https://${o.url ?? ''}`) : undefined;
    let bad = !name ? L('Ponle un nombre.', 'Give it a name.') : '';
    if (!folder && !local && !web && !host) bad = L('Escribe la dirección del servidor.', 'Enter the server address.');
    if (web && !URL.canParse(url!)) bad = L('Escribe una dirección web válida.', 'Enter a valid web address.');
    if (!folder && !local && !web && !(Number.isInteger(v.port) && v.port > 0 && v.port < 65536)) bad = L('El puerto debe estar entre 1 y 65535.', 'The port must be between 1 and 65535.');
    if (v.credMode === 'saved' && !v.credentialId) bad = L('Elige una credencial guardada.', 'Choose a saved credential.');
    if (bad) { setErr(bad); setPage('main'); return; }
    const u = web ? new URL(url!) : null;
    const next: Item = { ...v, name, host: u ? u.hostname.replace(/^\[|\]$/g, '') : host, port: u ? Number(u.port) || (u.protocol === 'http:' ? 80 : 443) : v.port, options: u ? { ...o, url } : o, tags: [...new Set(tags.split(',').map(t => t.trim()).filter(Boolean))] };
    try { const d = await call('doc:saveItems', [next]); setDoc(d); closeModal(); const s = d.items.find(i => i.id === v.id); if (go && s) connect(s); } catch (e) { fail(e); }
  };
  return <Dialog title={folder ? L('Carpeta', 'Folder') : isNew ? L('Conexión nueva', 'New connection') : L('Editar conexión', 'Edit connection')} size="wide" onSubmit={() => void save(false)} foot={<>{err && <span className="err" role="alert">{err}</span>}<i /><button type="button" onClick={closeModal}>{L('Cancelar', 'Cancel')}</button>{!folder && <button type="button" onClick={() => void save(true)}>{L('Guardar y conectar', 'Save and connect')}</button>}<button className="primary">{L('Guardar', 'Save')}</button></>}>
    {!folder && <div className="protos" role="radiogroup" aria-label={L('Protocolo', 'Protocol')}>{(Object.keys(PROTOCOLS) as Protocol[]).map(k => <button type="button" key={k} role="radio" aria-checked={p === k} className={p === k ? 'on' : ''} onClick={() => pick(k)}><ProtoIcon p={k} />{PROTOCOLS[k].label}</button>)}</div>}
    <div className="tabsrow">{([['main', L('General', 'General')], ...(!folder && !web ? [['opts', L('Opciones', 'Options')]] : []), ['more', L('Detalles', 'Details')]] as [typeof page, string][]).map(([k, t]) => <button type="button" key={k} className={page === k ? 'on' : ''} onClick={() => setPage(k)}>{t}</button>)}</div>
    {page === 'main' && <div className="grid">
      <Field label={L('Nombre', 'Name')} wide={folder || local}><input autoFocus value={v.name} onChange={e => up({ name: e.target.value })} /></Field>
      <Field label={L('Carpeta', 'Folder')} wide={folder || local}><select value={v.parentId ?? ''} onChange={e => up({ parentId: e.target.value || null })}><option value="">{L('Raíz', 'Root')}</option>{doc.items.filter(i => i.kind === 'folder' && !below.has(i.id)).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
      {!folder && !local && !web && <><Field label={L('Servidor', 'Server')}><input value={v.host} spellCheck={false} placeholder="192.168.1.10" onChange={e => up({ host: e.target.value })} /></Field><Field label={L('Puerto', 'Port')}><input type="number" min={1} max={65535} value={v.port || ''} onChange={e => up({ port: Number(e.target.value) })} /></Field></>}
      {web && <Field label={L('Dirección web', 'Web address')} wide><input value={o.url ?? ''} spellCheck={false} placeholder="https://" onChange={e => opt({ url: e.target.value })} /></Field>}
      {(auth || folder) && <><Field label={L('Acceso', 'Sign in')} wide hint={folder ? L('Las conexiones de esta carpeta pueden heredar este acceso.', 'Connections in this folder can inherit this sign in.') : undefined}><select value={v.credMode} onChange={e => up({ credMode: e.target.value as Item['credMode'] })}>
        <option value="own">{L('Usuario y contraseña propios', 'Its own username and password')}</option><option value="saved">{L('Una credencial guardada', 'A saved credential')}</option><option value="inherit">{L('Heredar de la carpeta', 'Inherit from the folder')}</option><option value="ask">{L('Preguntar siempre', 'Always ask')}</option></select></Field>
        {v.credMode === 'saved' && <Field label={L('Credencial', 'Credential')} wide><div className="secret"><select value={v.credentialId ?? ''} onChange={e => up({ credentialId: e.target.value || undefined })}><option value="">{L('Elegir', 'Choose')}</option>{doc.credentials.map(c => <option key={c.id} value={c.id}>{c.name} ({c.username})</option>)}</select><button type="button" onClick={() => open({ type: 'credentials' })}>{L('Administrar', 'Manage')}</button></div></Field>}
        {(v.credMode === 'own' || v.credMode === 'ask') && <Field label={L('Usuario', 'Username')}><input value={v.username} autoComplete="off" spellCheck={false} onChange={e => up({ username: e.target.value })} /></Field>}
        {(v.credMode === 'own' || v.credMode === 'ask') && (p === 'rdp' || folder) && <Field label={L('Dominio', 'Domain')}><input value={v.domain} placeholder={L('Opcional', 'Optional')} spellCheck={false} onChange={e => up({ domain: e.target.value })} /></Field>}
        {v.credMode === 'own' && <Field label={L('Contraseña', 'Password')} hint={ssh ? L('Para usar una llave privada, crea una credencial guardada.', 'To use a private key, create a saved credential.') : undefined}><Secret value={v.password} saved={v.hasPassword} onChange={x => up({ password: x })} reveal={() => call('secret:reveal', 'item', v.id)} /></Field>}</>}
      {local && <Field label={L('Programa', 'Program')} wide hint={L('Vacío usa tu terminal predeterminada (PowerShell 7 si está instalado).', 'Leave empty for your default shell (PowerShell 7 if installed).')}><input value={o.shell ?? ''} spellCheck={false} onChange={e => opt({ shell: e.target.value })} /></Field>}
    </div>}
    {page === 'opts' && <div className="grid">
      {auth && p !== 'ftp' && p !== 'ftps' && <Field label={L('Salto SSH', 'SSH jump host')} wide hint={L('Llega a este servidor a través de otro. Se pueden encadenar varios.', 'Reach this server through another one. Several can be chained.')}><select value={v.jumpId ?? ''} onChange={e => up({ jumpId: e.target.value || undefined })}><option value="">{L('Conexión directa', 'Direct connection')}</option>{jumps.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>}
      {kind === 'desktop' && <><Field label={L('Pantalla', 'Display')} wide><select value={o.scale ?? (p === 'vnc' ? 'fit' : 'dynamic')} onChange={e => opt({ scale: e.target.value as ConnOptions['scale'] })}><option value="dynamic">{L('Resolución dinámica: sigue a la ventana', 'Dynamic resolution: follows the window')}</option><option value="fit">{L('Ajustar la imagen a la ventana', 'Fit the image to the window')}</option><option value="actual">{L('Tamaño real', 'Actual size')}</option></select></Field>
        <Check label={L('Compartir el portapapeles', 'Share the clipboard')} value={o.clipboard !== false} onChange={x => opt({ clipboard: x })} /><Check label={L('Solo ver, sin controlar', 'View only, no control')} value={!!o.viewOnly} onChange={x => opt({ viewOnly: x })} /></>}
      {p === 'rdp' && <><Field label={L('Ancho fijo', 'Fixed width')}><input type="number" placeholder="Auto" min={640} max={8192} value={o.width ?? ''} onChange={e => opt({ width: Number(e.target.value) || undefined })} /></Field><Field label={L('Alto fijo', 'Fixed height')}><input type="number" placeholder="Auto" min={480} max={8192} value={o.height ?? ''} onChange={e => opt({ height: Number(e.target.value) || undefined })} /></Field>
        <Field label={L('Teclado', 'Keyboard')} wide><select value={o.keyboard ?? 'scancode'} onChange={e => opt({ keyboard: e.target.value as ConnOptions['keyboard'] })}><option value="scancode">{L('Posición de las teclas (mismo idioma en ambos equipos)', 'Key positions (same layout on both computers)')}</option><option value="unicode">{L('Caracteres (idiomas de teclado distintos)', 'Characters (different keyboard layouts)')}</option></select></Field>
        <Check label={L('Autenticación a nivel de red (NLA)', 'Network level authentication (NLA)')} value={o.rdpNla !== false} onChange={x => opt({ rdpNla: x })} /><Check label={L('Permitir TLS antiguo', 'Allow old TLS')} hint={L('Para Windows 7 y Server 2008', 'For Windows 7 and Server 2008')} value={!!o.rdpLegacyTls} onChange={x => opt({ rdpLegacyTls: x })} /><Check label={L('Gráficos de compatibilidad', 'Compatibility graphics')} hint={L('Si la imagen se ve mal', 'If the picture looks wrong')} value={!!o.rdpLegacyGraphics} onChange={x => opt({ rdpLegacyGraphics: x })} /></>}
      {p === 'vnc' && <><Field label={L('Calidad de imagen', 'Image quality')} wide><input type="range" min={0} max={9} value={o.vncQuality ?? 7} onChange={e => opt({ vncQuality: Number(e.target.value) })} /></Field><Check label={L('Compartir con otros visores', 'Share with other viewers')} value={o.vncShared !== false} onChange={x => opt({ vncShared: x })} /></>}
      {p === 'ssh' && <Field label={L('Comando al iniciar', 'Startup command')} wide><input value={o.startupCommand ?? ''} spellCheck={false} placeholder="tmux attach || tmux" onChange={e => opt({ startupCommand: e.target.value })} /></Field>}
      {ssh && <><Field label={L('Mantener activa cada (segundos)', 'Keep alive every (seconds)')} wide><input type="number" min={0} max={3600} value={o.keepAlive ?? 30} onChange={e => opt({ keepAlive: Math.max(0, Number(e.target.value)) })} /></Field>
        <Check label={L('Usar el agente SSH', 'Use the SSH agent')} hint={L('Toma las llaves que ya tienes cargadas', 'Uses the keys you already have loaded')} value={!!o.useAgent} onChange={x => opt({ useAgent: x })} /><Check label={L('Reenviar el agente', 'Forward the agent')} hint={L('Solo con servidores de confianza', 'Only with servers you trust')} value={!!o.agentForward} onChange={x => opt({ agentForward: x, ...(x ? { useAgent: true } : {}) })} /><Check label={L('Algoritmos antiguos', 'Old algorithms')} hint={L('Para equipos de red viejos', 'For old network gear')} value={!!o.legacyAlgorithms} onChange={x => opt({ legacyAlgorithms: x })} /></>}
      {kind === 'terminal' && !local && <Check label={L('Reconectar si se cae', 'Reconnect if it drops')} value={!!o.autoReconnect} onChange={x => opt({ autoReconnect: x })} />}
      {kind === 'terminal' && <Check label={L('Guardar registro siempre', 'Always log the session')} value={!!o.autoLog} onChange={x => opt({ autoLog: x })} />}
      {p === 'telnet' && <Check label={L('Iniciar sesión automáticamente', 'Sign in automatically')} hint={L('Telnet no cifra: la contraseña viaja a la vista', 'Telnet is not encrypted: the password travels in the clear')} value={!!o.autoLogin} onChange={x => opt({ autoLogin: x })} />}
      {(kind === 'files' || p === 'ssh') && <><Field label={L('Carpeta remota inicial', 'Initial remote folder')}><input value={o.remotePath ?? ''} spellCheck={false} onChange={e => opt({ remotePath: e.target.value })} /></Field><Field label={L('Carpeta local inicial', 'Initial local folder')}><input value={o.localPath ?? ''} spellCheck={false} onChange={e => opt({ localPath: e.target.value })} /></Field></>}
      {p === 'ftps' && <Check label={L('TLS implícito', 'Implicit TLS')} hint={L('Suele usar el puerto 990', 'Usually on port 990')} value={!!o.ftpsImplicit} onChange={x => { opt({ ftpsImplicit: x }); if (v.port === (x ? 21 : 990)) up({ port: x ? 990 : 21 }); }} />}
      {p === 'ftp' && <p className="warn">{L('FTP no cifra nada: la contraseña y los archivos viajan a la vista. Usa SFTP o FTPS si el servidor lo permite.', 'FTP encrypts nothing: the password and files travel in the clear. Use SFTP or FTPS if the server allows it.')}</p>}
    </div>}
    {page === 'more' && <div className="grid">
      {!folder && <><Field label={L('Etiquetas', 'Tags')} hint={L('Separadas por comas', 'Separated by commas')}><input value={tags} onChange={e => setTags(e.target.value)} /></Field><Field label={L('Dirección MAC', 'MAC address')} hint={L('Para encender el equipo por red', 'To wake the computer over the network')}><input value={v.mac ?? ''} placeholder="AA:BB:CC:DD:EE:FF" spellCheck={false} onChange={e => up({ mac: e.target.value || undefined })} /></Field></>}
      <div className="field wide"><span>{L('Color', 'Colour')}</span><div className="colors">{COLORS.map(c => <button type="button" key={c} aria-label={c || L('Sin color', 'No colour')} aria-pressed={(v.color ?? '') === c} className={(v.color ?? '') === c ? 'on' : ''} style={{ background: c || 'transparent' }} onClick={() => up({ color: c || undefined })} />)}</div></div>
      <Field label={L('Notas', 'Notes')} wide><textarea rows={5} value={v.notes} onChange={e => up({ notes: e.target.value })} /></Field>
      {!folder && <Check label={L('Favorita', 'Favourite')} value={v.favorite} onChange={x => up({ favorite: x })} />}
    </div>}
  </Dialog>;
}
