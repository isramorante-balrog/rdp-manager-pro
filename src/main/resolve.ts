import type { Doc, Item } from '../shared/types.ts';

export interface Creds { username: string; domain: string; password: string; privateKey?: string; passphrase?: string; ask: boolean }

/** Applies credential inheritance: walks up the folders until one defines how to sign in. */
export function resolveCreds(doc: Doc, item: Item): Creds {
  const seen = new Set<string>();
  let cur: Item | undefined = item;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.credMode === 'saved') {
      const id = cur.credentialId;
      const c = doc.credentials.find(x => x.id === id);
      if (c) return { username: c.username, domain: c.domain, password: c.password ?? '', privateKey: c.privateKey || undefined, passphrase: c.passphrase || undefined, ask: false };
      return { username: '', domain: '', password: '', ask: true };
    }
    if (cur.credMode === 'own') return { username: cur.username, domain: cur.domain, password: cur.password ?? '', ask: false };
    if (cur.credMode === 'ask') return { username: cur.username, domain: cur.domain, password: '', ask: true };
    const pid: string | null = cur.parentId;
    cur = pid ? doc.items.find(x => x.id === pid) : undefined;
  }
  return { username: item.username, domain: item.domain, password: '', ask: true };
}

/** SSH hops to cross before reaching the item, outermost first. */
export function jumpChain(doc: Doc, item: Item): Item[] {
  const chain: Item[] = [];
  const seen = new Set([item.id]);
  let id = item.jumpId;
  while (id) {
    if (seen.has(id)) throw new Error('The SSH jump hosts form a loop');
    seen.add(id);
    const hop = doc.items.find(x => x.id === id);
    if (!hop) throw new Error('The configured SSH jump host no longer exists');
    chain.unshift(hop);
    id = hop.jumpId;
  }
  return chain;
}

/** Copy of the document that is safe to hand to the UI: no secrets, only flags. */
export function redact(doc: Doc): Doc {
  return {
    ...doc,
    deleted: {},
    items: doc.items.map(({ password, ...i }) => ({ ...i, hasPassword: !!password })),
    credentials: doc.credentials.map(({ password, privateKey, passphrase: _p, ...c }) => ({ ...c, hasPassword: !!password, hasKey: !!privateKey })),
  };
}
