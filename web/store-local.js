// Local demo backend: same interface as store-firebase.js, data in localStorage,
// tabs kept in sync with BroadcastChannel. One tab = one signed-in person (sessionStorage).
const KEY = 'pocel.db';
const AKEY = 'pocel.accounts';
const ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('pocel') : null;
const subs = new Set();

const load = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
function changed() { for (const f of subs) f(); ch && ch.postMessage(1); }
if (ch) ch.onmessage = () => { for (const f of subs) f(); };
window.addEventListener('storage', (e) => { if (e.key === KEY) for (const f of subs) f(); });
let seq = 0;
const newId = () => Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 6);

export const db = {
  async get(path) { return clone(load(KEY)[path]) ?? null; },
  async set(path, data) { const d = load(KEY); d[path] = clone(data); save(KEY, d); changed(); },
  async update(path, part) { const d = load(KEY); d[path] = { ...(d[path] || {}), ...clone(part) }; save(KEY, d); changed(); },
  async add(col, data) { const id = newId(); await this.set(`${col}/${id}`, data); return id; },
  watchDoc(path, cb) { const f = () => cb(clone(load(KEY)[path]) ?? null); subs.add(f); f(); return () => subs.delete(f); },
  watchCol(col, { order = 'at', dir = 'desc', limit = 200, where } = {}, cb) {
    const f = () => {
      const d = load(KEY);
      let rows = Object.entries(d).filter(([p]) => p.startsWith(col + '/') && p.split('/').length === 2)
        .map(([p, v]) => ({ id: p.split('/')[1], ...v }));
      if (where) rows = rows.filter((r) => r[where[0]] === where[1]);
      rows.sort((a, b) => (dir === 'desc' ? b[order] - a[order] : a[order] - b[order]));
      cb(rows.slice(0, limit));
    };
    subs.add(f); f(); return () => subs.delete(f);
  },
  // fn(t) with t.get/set/update/add; applied atomically (single-threaded per tab).
  async tx(fn) {
    const d = load(KEY);
    const t = {
      async get(p) { return clone(d[p]) ?? null; },
      set(p, v) { d[p] = clone(v); },
      update(p, v) { d[p] = { ...(d[p] || {}), ...clone(v) }; },
      add(col, v) { d[`${col}/${newId()}`] = clone(v); },
    };
    const out = await fn(t);
    save(KEY, d); changed();
    return out;
  },
};

let current = null;
const authSubs = new Set();
function setCurrent(u) { current = u; sessionStorage.setItem('pocel.me', JSON.stringify(u)); for (const f of authSubs) f(u); }
try { current = JSON.parse(sessionStorage.getItem('pocel.me')); } catch { current = null; }

export const auth = {
  demo: true,
  onChange(cb) { authSubs.add(cb); setTimeout(() => cb(current), 0); },
  async signIn(username, pw) {
    const a = load(AKEY)[username.toLowerCase()];
    if (!a || a.pw !== pw) throw new Error('Sai tên đăng nhập hoặc mật khẩu');
    setCurrent({ uid: a.uid, anonymous: false });
  },
  async createAccount(username, pw) {
    const all = load(AKEY); const k = username.toLowerCase();
    if (all[k]) throw new Error('Tên đăng nhập đã có');
    const uid = 'u_' + newId(); all[k] = { pw, uid }; save(AKEY, all); return uid;
  },
  async signUpSelf(username, pw) { const uid = await this.createAccount(username, pw); setCurrent({ uid, anonymous: false }); return uid; },
  async signInSpectator() { setCurrent({ uid: 'w_' + newId(), anonymous: true }); },
  async signOut() { sessionStorage.removeItem('pocel.me'); current = null; for (const f of authSubs) f(null); },
};
