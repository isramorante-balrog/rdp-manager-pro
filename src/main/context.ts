import type { WebContents } from 'electron';
import type { Doc, Events, PromptReq, PromptRes, Settings } from '../shared/types.ts';

/** What the session engines need from the app. Kept small so tests can provide their own. */
export interface Ctx {
  doc(): Doc;
  settings(): Settings;
  prompt(to: Peer, req: PromptReq): Promise<PromptRes>;
  remember(key: string, fingerprint: string, kind: 'ssh' | 'tls'): Promise<void>;
  logDir(): string;
}
export type Peer = Pick<WebContents, 'send' | 'isDestroyed'>;

export function emit<K extends keyof Events>(to: Peer, ch: K, ...args: Events[K]): void {
  if (!to.isDestroyed()) to.send(ch, ...args);
}

/** Trust on first use, and a loud question when a known identity changes. */
export async function checkTrust(ctx: Ctx, peer: Peer, kind: 'ssh' | 'tls', host: string, port: number, fingerprint: string, detail?: string): Promise<boolean> {
  const key = `${kind}:${host}:${port}`;
  const known = ctx.doc().knownHosts[key];
  if (known?.fingerprint === fingerprint) return true;
  if (!known && ctx.settings().hostKeyPolicy === 'accept-new') { await ctx.remember(key, fingerprint, kind); return true; }
  const r = await ctx.prompt(peer, { type: 'trust', kind, host: `${host}:${port}`, fingerprint, previous: known?.fingerprint, detail });
  if (!r?.trust) return false;
  if (r.trust === 'always') await ctx.remember(key, fingerprint, kind);
  return true;
}

export const errText = (e: unknown): string => e instanceof Error ? e.message || e.name : String(e);
