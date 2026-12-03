// Data layer. Views read synchronously from an in-memory cache; writes go to the cache
// immediately (optimistic) and then to the adapter (localStorage in demo, Firestore in production).

import { CONFIG } from './config.js';
import { withDefaults } from './shared/defaults.js';

export const COLLECTIONS = ['settings', 'users', 'obligations', 'templates', 'instances', 'tasks', 'comments', 'files', 'audit', 'notifications', 'reminderLog', 'outbox'];

const cache = Object.fromEntries(COLLECTIONS.map(c => [c, new Map()]));
const listeners = new Set();
let adapter = null;
let emitTimer = null;
const dirty = new Set();

function emit(col) {
  dirty.add(col);
  clearTimeout(emitTimer);
  emitTimer = setTimeout(() => {
    const cols = new Set(dirty); dirty.clear();
    listeners.forEach(fn => { try { fn(cols); } catch (e) { console.error(e); } });
  }, 30);
}

const clone = o => JSON.parse(JSON.stringify(o));

export const db = {
  all: col => [...cache[col].values()],
  get: (col, id) => cache[col].get(id) || null,
  where: (col, fn) => db.all(col).filter(fn),
  settings: () => withDefaults(cache.settings.get('global')),
  newId: (prefix = '') => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  async put(col, obj) {
    if (!obj.id) obj.id = db.newId();
    const doc = clone(obj);
    cache[col].set(doc.id, doc); emit(col);
    await adapter.write([{ col, id: doc.id, doc }]);
    return doc;
  },
  async patch(col, id, p) {
    const cur = cache[col].get(id);
    if (!cur) throw new Error(`${col}/${id} not found`);
    const doc = clone({ ...cur, ...p, updatedAt: new Date().toISOString() });
    cache[col].set(id, doc); emit(col);
    await adapter.write([{ col, id, doc }]);
    return doc;
  },
  async del(col, id) {
    cache[col].delete(id); emit(col);
    await adapter.write([{ col, id, doc: null }]);
  },
  /** ops: [{col, doc}] (put) or [{col, id, del:true}] */
  async batch(ops) {
    const writes = ops.map(o => {
      if (o.del) { cache[o.col].delete(o.id); emit(o.col); return { col: o.col, id: o.id, doc: null }; }
      if (!o.doc.id) o.doc.id = db.newId();
      const doc = clone(o.doc); cache[o.col].set(doc.id, doc); emit(o.col);
      return { col: o.col, id: doc.id, doc };
    });
    if (writes.length) await adapter.write(writes);
  },
  /** Used by adapters when data changes remotely (another tab / user). */
  _remote(col, id, doc) {
    if (!cache[col]) return;
    if (doc) cache[col].set(id, doc); else cache[col].delete(id);
    emit(col);
  },
  _replace(col, docs) {
    cache[col] = new Map(docs.map(d => [d.id, d]));
    emit(col);
  },
  isEmpty: () => cache.settings.size === 0 && cache.obligations.size === 0,
};

// ------------------------------------------------------------------ demo adapter
const LS = 'cdesk:v3:'; // v3: Seema made Member + Team Lead (bumped so browsers reseed)
function localAdapter() {
  // Persist synchronously (once per collection per write batch) so nothing is lost on reload/close.
  const persist = col => {
    try { localStorage.setItem(LS + col, JSON.stringify(db.all(col))); }
    catch (e) { console.error('Storage full?', e); alert('Browser storage is full. Reset demo data from Admin → Data.'); }
  };
  return {
    async init() {
      for (const c of COLLECTIONS) {
        try { const raw = localStorage.getItem(LS + c); if (raw) db._replace(c, JSON.parse(raw)); } catch { /* ignore */ }
      }
      window.addEventListener('storage', e => {
        if (!e.key?.startsWith(LS)) return;
        const c = e.key.slice(LS.length);
        if (COLLECTIONS.includes(c)) { try { db._replace(c, JSON.parse(e.newValue || '[]')); } catch { /* ignore */ } }
      });
    },
    async write(writes) { new Set(writes.map(w => w.col)).forEach(persist); },
    async reset() { COLLECTIONS.forEach(c => { try { localStorage.removeItem(LS + c); } catch { /* ignore */ } }); },
  };
}

// ------------------------------------------------------------------ init
export async function initData(userCtx) {
  if (CONFIG.mode === 'firebase') {
    const { firebaseAdapter } = await import('./firebase.js');
    adapter = firebaseAdapter;
    await adapter.init(userCtx);
  } else {
    adapter = localAdapter();
    await adapter.init();
    if (db.isEmpty()) {
      const { seedDemo } = await import('./demo-seed.js');
      await seedDemo();
    }
  }
}

/** Demo only: wipe everything and reseed. */
export async function resetDemo() {
  if (CONFIG.mode !== 'demo') return;
  await adapter.reset();
  COLLECTIONS.forEach(c => db._replace(c, []));
  const { seedDemo } = await import('./demo-seed.js');
  await seedDemo();
}

/** Load the local adapter early (before login) so the demo login can list users. */
export async function initDemoEarly() {
  if (CONFIG.mode !== 'demo' || adapter) return;
  await initData();
}
