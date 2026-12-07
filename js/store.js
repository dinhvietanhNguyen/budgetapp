// Local-first data store. Everything lives in localStorage so the app works offline.
// Each record: { id, kind: 'tx' | 'cat' | 'goal', data, updated_at, deleted, dirty }
// `dirty` = changed locally and not yet pushed to the server.

const DATA_KEY = 'budget.items.v1';
const META_KEY = 'budget.meta.v1';

const DEFAULT_CATEGORIES = [
  { id: 'cat-salary', name: 'Salary', emoji: '💼', type: 'income', budget: 0 },
  { id: 'cat-other-income', name: 'Other income', emoji: '💵', type: 'income', budget: 0 },
  { id: 'cat-food', name: 'Food & Dining', emoji: '🍔', type: 'expense', budget: 0 },
  { id: 'cat-groceries', name: 'Groceries', emoji: '🛒', type: 'expense', budget: 0 },
  { id: 'cat-housing', name: 'Rent & Bills', emoji: '🏠', type: 'expense', budget: 0 },
  { id: 'cat-transport', name: 'Transport', emoji: '🚗', type: 'expense', budget: 0 },
  { id: 'cat-shopping', name: 'Shopping', emoji: '🛍️', type: 'expense', budget: 0 },
  { id: 'cat-fun', name: 'Entertainment', emoji: '🎬', type: 'expense', budget: 0 },
  { id: 'cat-health', name: 'Health', emoji: '💊', type: 'expense', budget: 0 },
  { id: 'cat-other', name: 'Other', emoji: '📦', type: 'expense', budget: 0 },
];

let items = {};
let meta = {};
const listeners = new Set();

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function persist() {
  localStorage.setItem(DATA_KEY, JSON.stringify(items));
  localStorage.setItem(META_KEY, JSON.stringify(meta));
}

function emit(source) {
  for (const fn of listeners) fn(source);
}

export function init() {
  items = read(DATA_KEY, {});
  meta = read(META_KEY, {});
  if (!meta.seeded) {
    // Fixed ids + an old timestamp: identical on every device, so syncing never duplicates them
    // and any edit you make (newer timestamp) wins.
    const seedTime = new Date(0).toISOString();
    for (const c of DEFAULT_CATEGORIES) {
      const { id, ...data } = c;
      if (!items[id]) items[id] = { id, kind: 'cat', data, updated_at: seedTime, deleted: false, dirty: false };
    }
    meta.seeded = true;
    persist();
  }
}

export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function uid() {
  return crypto.randomUUID ? crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// ---- Queries ----
export function list(kind) {
  return Object.values(items).filter(i => i.kind === kind && !i.deleted).map(i => ({ id: i.id, ...i.data }));
}
export function get(id) {
  const i = items[id];
  return i && !i.deleted ? { id: i.id, ...i.data } : null;
}

// ---- Mutations (local) ----
export function save(kind, record) {
  const { id = uid(), ...data } = record;
  items[id] = { id, kind, data, updated_at: new Date().toISOString(), deleted: false, dirty: true };
  persist();
  emit('local');
  return id;
}
export function remove(id) {
  const i = items[id];
  if (!i) return;
  items[id] = { ...i, deleted: true, updated_at: new Date().toISOString(), dirty: true };
  persist();
  emit('local');
}

// ---- Sync helpers ----
export function dirtyItems() { return Object.values(items).filter(i => i.dirty); }

export function markClean(pushed) {
  for (const p of pushed) {
    const cur = items[p.id];
    if (cur && cur.updated_at === p.updated_at) cur.dirty = false; // unchanged since push
  }
  persist();
}

// Last-write-wins merge of rows coming from the server.
export function mergeRemote(rows) {
  let changed = false;
  for (const r of rows) {
    const local = items[r.id];
    const remoteTime = Date.parse(r.updated_at);
    if (!local || remoteTime > Date.parse(local.updated_at)) {
      items[r.id] = {
        id: r.id, kind: r.kind, data: r.data || {}, deleted: !!r.deleted,
        updated_at: new Date(remoteTime).toISOString(), dirty: false,
      };
      changed = true;
    }
  }
  if (changed) { persist(); emit('remote'); }
  return changed;
}

export function markAllDirty() {
  for (const i of Object.values(items)) i.dirty = true;
  persist();
}

export function getMeta(key) { return meta[key]; }
export function setMeta(key, value) { meta[key] = value; persist(); }

export function exportAll() {
  return { exported_at: new Date().toISOString(), currency: 'CAD', items: Object.values(items) };
}

export function importAll(json) {
  const incoming = Array.isArray(json?.items) ? json.items : [];
  for (const i of incoming) {
    if (!i?.id || !i?.kind) continue;
    items[i.id] = { id: i.id, kind: i.kind, data: i.data || {}, deleted: !!i.deleted, updated_at: new Date().toISOString(), dirty: true };
  }
  persist();
  emit('local');
  return incoming.length;
}

// Wipe local data (used on sign-out).
export function resetLocal() {
  items = {};
  meta = {};
  persist();
  init();
  emit('local');
}
