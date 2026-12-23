import { useEffect, useState } from 'react';
import { AppWindow, Copy, Globe, Trash2 } from 'lucide-react';
import type { WebAccess } from '../../shared/types.ts';
import { call, inBrowser, L, on, when } from '../bridge.ts';
import { act, confirm, fail, moveOver, toast, useStore } from '../store.ts';
import { Check, Dialog, IconBtn } from '../ui/kit.tsx';

export function BrowserDialog() {
  const n = useStore(s => s.tabs.length), [w, setW] = useState<WebAccess | null>(null);
  useEffect(() => { void call('web:state').then(setW, fail); return on('web', setW); }, []);
  const off = async () => {
    if (await confirm(L('¿Desactivar el acceso desde el navegador?', 'Turn off browser access?'), L('La dirección dejará de funcionar y se cerrarán las sesiones abiertas en navegadores.', 'The address will stop working and sessions open in browsers will close.'), L('Desactivar', 'Turn off'), true)) setW(await call('web:off'));
  };
  const carry = n === 0 ? '' : n === 1 ? L(' La sesión abierta se cierra aquí y se vuelve a conectar allá.', ' The open session closes here and connects again there.') : L(` Las ${n} sesiones abiertas se cierran aquí y se vuelven a conectar allá.`, ` The ${n} open sessions close here and connect again there.`);
  return <Dialog title={inBrowser ? L('Volver a la aplicación', 'Back to the app') : L('Usar desde el navegador', 'Use from the browser')} onSubmit={act(moveOver)}
    foot={<>{w?.on && <button type="button" onClick={act(off)}>{L('Desactivar acceso', 'Turn off access')}</button>}<i /><button className="primary">{inBrowser ? <AppWindow size={14} /> : <Globe size={14} />}{inBrowser ? L('Ir a la aplicación', 'Go to the app') : L('Ir al navegador', 'Go to the browser')}</button></>}>
    <p className="lead">{(inBrowser ? L('Sigue trabajando en la ventana de la aplicación.', 'Keep working in the app window.') : L('Trabaja con todas tus conexiones en tu navegador, en este mismo equipo.', 'Work with all your connections in your browser, on this same computer.')) + carry}</p>
    {w?.on && <><h3>{L('Tu dirección', 'Your address')}</h3><div className="address"><code>{w.url}</code><IconBtn label={L('Copiar', 'Copy')} onClick={() => { call('clip:write', w.url).then(() => toast(L('Copiada', 'Copied')), fail); }}><Copy size={14} /></IconBtn></div></>}
    <Check label={L('Iniciar con el equipo, en segundo plano', 'Start with the computer, in the background')} hint={L('Así la dirección siempre responde y puedes entrar directo desde el navegador.', 'This way the address always answers and you can go straight in from the browser.')} value={!!w?.background} onChange={v => { call('web:background', v).then(setW, fail); }} />
    {!!w?.browsers.length && <><h3>{L('Navegadores con acceso', 'Browsers with access')}</h3><ul className="list">{w.browsers.map(b => <li key={b.id}><div><b>{b.name}</b><small>{b.connected ? L('Conectado ahora', 'Connected now') : `${L('Última vez', 'Last used')}: ${when(b.lastUsed)}`}</small></div><IconBtn label={L('Quitar acceso', 'Remove access')} onClick={() => { call('web:revoke', b.id).then(setW, fail); }}><Trash2 size={14} /></IconBtn></li>)}</ul></>}
  </Dialog>;
}
