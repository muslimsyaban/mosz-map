// Chooses the server api, or the in-memory demo api when no key is configured or ?api=memory.
import { makeMemoryApi, demoSeed } from './memory-api.js';
import { makeSupabaseApi } from './supabase-api.js';

const ls = (s) => ({ get: (k) => s.getItem(k), set: (k, v) => s.setItem(k, v) });

export function makeApi(config) {
  const demo = !config.SUPABASE_URL || !config.SUPABASE_ANON_KEY || new URLSearchParams(location.search).get('api') === 'memory';
  if (!demo) return Object.assign(makeSupabaseApi(config.SUPABASE_URL, config.SUPABASE_ANON_KEY), { demo: false });
  const store = ls(localStorage);
  if (!store.get('mem')) demoSeed(store);
  const api = Object.assign(makeMemoryApi({ store, session: ls(sessionStorage) }), { demo: true });
  window.__memoryApi = api;
  return api;
}
