// Sync between the local store and Supabase (one `items` table, last-write-wins).
import * as store from './store.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const SDK_URL = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const PAGE = 1000;

let client = null;
let session = null;
let status = 'local'; // local | syncing | synced | offline | error
let lastError = '';
let running = null;
let again = false;
let pushTimer = null;
const listeners = new Set();

export function onStatus(fn) { listeners.add(fn); fn(getState()); return () => listeners.delete(fn); }
function setStatus(s, err = '') {
  status = s; lastError = err;
  for (const fn of listeners) fn(getState());
}
export function getState() {
  return { status, error: lastError, email: session?.user?.email || null, configured: !!getConfig(), lastSync: store.getMeta('lastSyncAt') };
}

export function getConfig() {
  const url = SUPABASE_URL || store.getMeta('sbUrl');
  const key = SUPABASE_ANON_KEY || store.getMeta('sbKey');
  return url && key ? { url, key, fromFile: !!SUPABASE_URL } : null;
}

export function setConfig(url, key) {
  store.setMeta('sbUrl', url.trim());
  store.setMeta('sbKey', key.trim());
  client = null;
  session = null;
  return connect();
}

async function getClient() {
  if (client) return client;
  const cfg = getConfig();
  if (!cfg) return null;
  const { createClient } = await import(SDK_URL);
  client = createClient(cfg.url, cfg.key, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'budget.auth' },
  });
  client.auth.onAuthStateChange((_event, s) => {
    session = s;
    if (!s) setStatus('local');
  });
  return client;
}

let started = false;
export async function init() {
  if (!started) {
    started = true;
    // Push local edits shortly after they happen; also sync on reconnect, app focus, and every minute.
    store.onChange(src => { if (src === 'local') schedulePush(); });
    window.addEventListener('online', () => syncNow());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) syncNow(); });
    setInterval(() => syncNow(), 60_000);
  }
  return connect();
}

async function connect() {
  if (!getConfig()) { setStatus('local'); return; }
  try {
    const sb = await getClient();
    const { data } = await sb.auth.getSession();
    session = data.session;
    if (session) await syncNow(); else setStatus('local');
  } catch (e) {
    setStatus(navigator.onLine ? 'error' : 'offline', e.message);
  }
}

function schedulePush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => syncNow(), 800);
}

export async function signIn(email, password) {
  const sb = await getClient();
  if (!sb) throw new Error('Add your Supabase URL and key first.');
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  session = data.session;
  await afterLogin();
}

export async function signUp(email, password) {
  const sb = await getClient();
  if (!sb) throw new Error('Add your Supabase URL and key first.');
  // Send the confirmation link back to this exact app address (e.g. https://user.github.io/budgetapp/),
  // not Supabase's default Site URL. The address must also be listed in Supabase → Authentication → URL Configuration.
  const emailRedirectTo = location.origin + location.pathname.replace(/index\.html$/, '');
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo } });
  if (error) throw error;
  session = data.session;
  if (!session) return 'confirm'; // email confirmation required
  await afterLogin();
  return 'ok';
}

async function afterLogin() {
  // Upload whatever is on this device, then pull everything from the account.
  store.markAllDirty();
  store.setMeta('pullCursor', null);
  await syncNow();
}

export async function signOut() {
  await syncNow(); // try to push pending changes first
  const pending = store.dirtyItems().length;
  if (pending && !confirm(`${pending} change(s) haven't synced yet and will be lost. Sign out anyway?`)) return false;
  await client?.auth.signOut();
  session = null;
  store.resetLocal();
  setStatus('local');
  return true;
}

export function syncNow() {
  if (!session) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false;
      await runSync();
    } while (again);
  })().finally(() => { running = null; });
  return running;
}

async function runSync() {
  if (!navigator.onLine) { setStatus('offline'); return; }
  setStatus('syncing');
  try {
    const sb = await getClient();
    const userId = session.user.id;

    // 1) Push local changes.
    const dirty = store.dirtyItems();
    for (let i = 0; i < dirty.length; i += 500) {
      const chunk = dirty.slice(i, i + 500);
      const rows = chunk.map(it => ({
        user_id: userId, id: it.id, kind: it.kind, data: it.data, deleted: it.deleted, updated_at: it.updated_at,
      }));
      const { error } = await sb.from('items').upsert(rows, { onConflict: 'user_id,id' });
      if (error) throw error;
      store.markClean(chunk);
    }

    // 2) Pull server changes since the last cursor (with a small overlap for safety).
    let cursor = store.getMeta('pullCursor');
    let from = cursor ? new Date(Date.parse(cursor) - 5000).toISOString() : null;
    let newest = cursor;
    for (;;) {
      let q = sb.from('items').select('id,kind,data,deleted,updated_at,server_updated_at')
        .order('server_updated_at', { ascending: true }).limit(PAGE);
      if (from) q = q.gt('server_updated_at', from);
      const { data, error } = await q;
      if (error) throw error;
      store.mergeRemote(data);
      if (data.length) newest = data[data.length - 1].server_updated_at;
      if (data.length < PAGE) break;
      from = newest;
    }
    if (newest) store.setMeta('pullCursor', newest);
    store.setMeta('lastSyncAt', new Date().toISOString());
    setStatus(store.dirtyItems().length ? 'syncing' : 'synced');
    if (store.dirtyItems().length) again = true;
  } catch (e) {
    console.error('Sync failed', e);
    setStatus(navigator.onLine ? 'error' : 'offline', e.message || String(e));
  }
}
