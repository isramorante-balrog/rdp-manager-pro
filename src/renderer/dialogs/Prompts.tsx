import { useState } from 'react';
import { ShieldAlert, ShieldQuestion } from 'lucide-react';
import type { PromptReq, PromptRes } from '../../shared/types.ts';
import { call, L } from '../bridge.ts';
import { closeModal, get, set, type Modal } from '../store.ts';
import { Check, Dialog, Field } from '../ui/kit.tsx';

export function PromptDialog({ id, req }: { id: string; req: PromptReq }) {
  const [user, setUser] = useState(req.type === 'credentials' ? req.username : ''), [pw, setPw] = useState(''), [ans, setAns] = useState<string[]>(req.type === 'interactive' ? req.prompts.map(() => '') : []), [keep, setKeep] = useState(true);
  const done = (r: PromptRes) => { set({ prompts: get().prompts.filter(p => p.id !== id) }); void call('prompt:answer', id, r); };
  const cancel = <button type="button" onClick={() => done(null)}>{L('Cancelar', 'Cancel')}</button>;
  if (req.type === 'trust') {
    const changed = !!req.previous;
    return <Dialog title={changed ? L('La identidad del servidor cambió', 'The server identity changed') : L('¿Confías en este servidor?', 'Do you trust this server?')} onClose={() => done(null)} onSubmit={() => done({ trust: keep ? 'always' : 'once' })} foot={<><i />{cancel}<button className={changed ? 'danger' : 'primary'}>{changed ? L('Confiar en la nueva', 'Trust the new one') : L('Confiar y conectar', 'Trust and connect')}</button></>}>
      <div className={`trust ${changed ? 'alarm' : ''}`}>{changed ? <ShieldAlert size={30} /> : <ShieldQuestion size={30} />}<p>{changed ? L('No es la misma identidad que la última vez. Puede ser una reinstalación, o alguien interceptando la conexión. Si no lo esperabas, cancela.', 'It is not the same identity as last time. It may have been reinstalled, or someone may be intercepting the connection. If you did not expect this, cancel.') : L('Es la primera vez que te conectas. Compara la huella con la del servidor si puedes.', 'This is your first connection. Compare the fingerprint with the one on the server if you can.')}</p></div>
      <dl><dt>{L('Servidor', 'Server')}</dt><dd>{req.host}</dd>{req.detail && <><dt>{req.kind === 'tls' ? L('Certificado', 'Certificate') : L('Tipo', 'Type')}</dt><dd>{req.detail}</dd></>}<dt>{L('Huella', 'Fingerprint')}</dt><dd className="mono">{req.fingerprint}</dd>{changed && <><dt>{L('Anterior', 'Previous')}</dt><dd className="mono">{req.previous}</dd></>}</dl>
      <Check label={L('Recordar esta identidad', 'Remember this identity')} value={keep} onChange={setKeep} /></Dialog>;
  }
  if (req.type === 'credentials') return <Dialog title={L('Iniciar sesión', 'Sign in')} onClose={() => done(null)} onSubmit={() => done({ username: user, password: pw })} foot={<><i />{cancel}<button className="primary">{L('Conectar', 'Connect')}</button></>}><p className="lead">{req.host}</p>
    {req.needUser && <Field label={L('Usuario', 'Username')}><input autoFocus={!user} value={user} spellCheck={false} autoComplete="off" onChange={e => setUser(e.target.value)} /></Field>}<Field label={L('Contraseña', 'Password')}><input type="password" autoFocus={!!user || !req.needUser} value={pw} autoComplete="off" onChange={e => setPw(e.target.value)} /></Field></Dialog>;
  return <Dialog title={L('El servidor pregunta', 'The server asks')} onClose={() => done(null)} onSubmit={() => done({ answers: ans })} foot={<><i />{cancel}<button className="primary">{L('Enviar', 'Send')}</button></>}><p className="lead">{req.host} {req.title}</p>
    {req.prompts.map((p, i) => <Field key={i} label={p.prompt}><input type={p.echo ? 'text' : 'password'} autoFocus={i === 0} autoComplete="off" value={ans[i]} onChange={e => setAns(ans.map((x, k) => k === i ? e.target.value : x))} /></Field>)}</Dialog>;
}

export function ConfirmDialog({ m }: { m: Extract<Modal, { type: 'confirm' }> }) {
  return <Dialog title={m.title} size="narrow" onSubmit={() => { m.done(true); closeModal(); }} foot={<><i /><button type="button" onClick={closeModal}>{L('Cancelar', 'Cancel')}</button><button className={m.danger ? 'danger' : 'primary'}>{m.ok}</button></>}><p>{m.body}</p></Dialog>;
}
export function InputDialog({ m }: { m: Extract<Modal, { type: 'input' }> }) {
  const [v, setV] = useState(m.value);
  return <Dialog title={m.title} size="narrow" onSubmit={() => { m.done(v); closeModal(); }} foot={<><i /><button type="button" onClick={closeModal}>{L('Cancelar', 'Cancel')}</button><button className="primary" disabled={!v && !m.password}>{L('Aceptar', 'OK')}</button></>}><Field label={m.label}><input autoFocus type={m.password ? 'password' : 'text'} value={v} spellCheck={false} onFocus={e => e.target.select()} onChange={e => setV(e.target.value)} /></Field></Dialog>;
}
