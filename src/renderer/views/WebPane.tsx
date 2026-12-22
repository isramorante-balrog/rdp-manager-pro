import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ExternalLink, RotateCw } from 'lucide-react';
import { call, L } from '../bridge.ts';
import { fail, patchTab, type Tab } from '../store.ts';
import { IconBtn } from '../ui/kit.tsx';

interface WebviewEl extends HTMLElement { src: string; goBack(): void; goForward(): void; reload(): void; loadURL(u: string): Promise<void>; getURL(): string }
export function WebPane({ tab }: { tab: Tab }) {
  const host = useRef<HTMLDivElement>(null), view = useRef<WebviewEl>(null);
  const { item } = tab, first = item.options.url || `${item.port === 443 || item.port === 8443 ? 'https' : 'http'}://${item.host}${[80, 443].includes(item.port) ? '' : `:${item.port}`}`;
  const [url, setUrl] = useState(first), [err, setErr] = useState('');
  useEffect(() => {
    const w = document.createElement('webview') as WebviewEl;
    w.setAttribute('partition', 'persist:web'); w.setAttribute('src', first);
    w.addEventListener('dom-ready', () => patchTab(tab.id, { state: 'open' }));
    w.addEventListener('did-navigate', e => { setUrl((e as unknown as { url: string }).url); setErr(''); });
    w.addEventListener('did-navigate-in-page', e => { const n = e as unknown as { url: string; isMainFrame: boolean }; if (n.isMainFrame) setUrl(n.url); });
    w.addEventListener('did-fail-load', e => { const f = e as unknown as { errorCode: number; errorDescription: string; isMainFrame: boolean }; if (f.isMainFrame && f.errorCode !== -3) { setErr(/CERT/.test(f.errorDescription) ? L(`El certificado de este sitio no es válido (${f.errorDescription}). Ábrelo en tu navegador si confías en él.`, `This site's certificate is not valid (${f.errorDescription}). Open it in your browser if you trust it.`) : f.errorDescription); patchTab(tab.id, { state: 'error' }); } });
    host.current!.append(w); view.current = w;
    return () => { w.remove(); };
  }, [tab.id, tab.nonce]);
  return <div className="web"><form onSubmit={e => { e.preventDefault(); const u = /^https?:\/\//i.test(url) ? url : `https://${url}`; view.current?.loadURL(u).catch(() => {}); }}>
    <IconBtn label={L('Atrás', 'Back')} onClick={() => view.current?.goBack()}><ArrowLeft size={15} /></IconBtn><IconBtn label={L('Adelante', 'Forward')} onClick={() => view.current?.goForward()}><ArrowRight size={15} /></IconBtn><IconBtn label={L('Recargar', 'Reload')} onClick={() => view.current?.reload()}><RotateCw size={14} /></IconBtn>
    <input value={url} onChange={e => setUrl(e.target.value)} spellCheck={false} aria-label="URL" /><IconBtn label={L('Abrir en el navegador', 'Open in the browser')} onClick={() => { call('app:external', url).catch(fail); }}><ExternalLink size={14} /></IconBtn></form>
    {err && <p className="paneerr" role="alert">{err}</p>}<div className="web-host" ref={host} /></div>;
}
