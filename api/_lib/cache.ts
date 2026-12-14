/**
 * Tiny per-instance TTL cache with in-flight de-duplication. Concurrent identical calls share ONE upstream request; successes are kept for `ttlMs`.
 * Failures are never cached. Best effort: a serverless instance keeps it only while warm, which is enough to absorb repeat clicks and double renders.
 */
export class TtlCache<V> {
  private store = new Map<string, { at: number; v: V }>(); private flying = new Map<string, Promise<V>>();
  constructor(private ttlMs: number, private max = 100) {}
  clear() { this.store.clear(); this.flying.clear(); }
  async get(key: string, make: () => Promise<V>): Promise<V> {
    const hit = this.store.get(key); if (hit && Date.now() - hit.at < this.ttlMs) return hit.v;
    const live = this.flying.get(key); if (live) return live;
    const p = make().then((v) => { this.store.set(key, { at: Date.now(), v }); while (this.store.size > this.max) this.store.delete(this.store.keys().next().value as string); return v; }).finally(() => { this.flying.delete(key); });
    this.flying.set(key, p); return p;
  }
}
/** Stable short key for any JSON-able input. */
export const hashKey = (x: unknown): string => { const t = JSON.stringify(x); let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return `${t.length}:${(h >>> 0).toString(36)}`; };
