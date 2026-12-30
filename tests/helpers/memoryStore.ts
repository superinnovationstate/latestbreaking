/** The newsroom's bucket in memory. Like R2 it creates an object only once, and lists keys in order. */
import type { ObjectStore } from "../../packages/newsroom/src/ledger.ts";

export interface MemoryStore extends ObjectStore {
  readonly objects: Map<string, Uint8Array>;
  readonly json: (key: string) => unknown;
  /** Throws from the nth create on, the way a run stops when its machine does. */
  crashAfter: number;
}

export function createMemoryStore(): MemoryStore {
  const objects = new Map<string, Uint8Array>();
  const store: MemoryStore = {
    objects,
    crashAfter: Infinity,
    json: (key) => JSON.parse(new TextDecoder().decode(objects.get(key))) as unknown,
    get: async (key) => objects.get(key) ?? null,
    createOnly: async (key, bytes) => {
      if (store.crashAfter-- <= 0) throw new Error("the run was stopped");
      if (objects.has(key)) return false;
      objects.set(key, bytes);
      return true;
    },
    list: async (prefix) => [...objects.keys()].filter((k) => k.startsWith(prefix)).sort(),
  };
  return store;
}
