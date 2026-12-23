import { contextBridge, ipcRenderer, webUtils } from 'electron';

const EVENTS = ['term:data', 'term:state', 'term:stats', 'fs:state', 'transfer', 'tunnel', 'prompt', 'doc', 'locked', 'handoff', 'web', 'update'];
const CALL = /^(vault|doc|secret|term|desk|fs|tunnel|net|io|prompt|app|clip|web|update):[A-Za-z]+$/;

contextBridge.exposeInMainWorld('bridge', {
  platform: process.platform,
  call: async (ch: string, ...a: unknown[]) => {
    if (!CALL.test(ch)) throw new Error('Unknown call');
    return ipcRenderer.invoke(ch, ...a);
  },
  quick: (text: string) => ipcRenderer.invoke('quick', text),
  on: (ch: string, f: (...a: unknown[]) => void) => {
    if (!EVENTS.includes(ch)) throw new Error('Unknown event');
    const h = (_e: unknown, ...a: unknown[]) => f(...a);
    ipcRenderer.on(ch, h);
    return () => { ipcRenderer.off(ch, h); };
  },
  pathOf: async (f: File) => webUtils.getPathForFile(f),
});
