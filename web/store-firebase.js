// Firebase backend (Spark free plan): Auth (email/password + anonymous) and Firestore.
import { initializeApp, deleteApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signInAnonymously, signOut as fbSignOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, updateDoc, addDoc, collection, onSnapshot, query, orderBy, limit as qlimit, where as qwhere, runTransaction } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './config.js';

const app = initializeApp(firebaseConfig);
const fa = getAuth(app);
const fs = getFirestore(app);
const email = (u) => `${u.toLowerCase()}@pocel.game`;
const ref = (p) => doc(fs, ...p.split('/'));

export const db = {
  async get(p) { const s = await getDoc(ref(p)); return s.exists() ? s.data() : null; },
  set(p, d) { return setDoc(ref(p), d); },
  update(p, d) { return updateDoc(ref(p), d); },
  async add(col, d) { return (await addDoc(collection(fs, col), d)).id; },
  watchDoc(p, cb) { return onSnapshot(ref(p), (s) => cb(s.exists() ? s.data() : null)); },
  watchCol(col, { order = 'at', dir = 'desc', limit = 200, where } = {}, cb) {
    const parts = [collection(fs, col)];
    if (where) parts.push(qwhere(where[0], '==', where[1]));
    parts.push(orderBy(order, dir), qlimit(limit));
    return onSnapshot(query(...parts), (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))));
  },
  tx(fn) {
    return runTransaction(fs, async (tr) => {
      const t = {
        async get(p) { const s = await tr.get(ref(p)); return s.exists() ? s.data() : null; },
        set(p, v) { tr.set(ref(p), v); },
        update(p, v) { tr.set(ref(p), v, { merge: true }); },
        add(col, v) { tr.set(doc(collection(fs, col)), v); },
      };
      return fn(t);
    });
  },
};

export const auth = {
  demo: false,
  onChange(cb) { onAuthStateChanged(fa, (u) => cb(u ? { uid: u.uid, anonymous: u.isAnonymous } : null)); },
  async signIn(username, pw) {
    try { await signInWithEmailAndPassword(fa, email(username), pw); }
    catch { throw new Error('Sai tên đăng nhập hoặc mật khẩu'); }
  },
  // Admin creates someone else's account without being signed out: use a second app instance.
  async createAccount(username, pw) {
    const tmp = initializeApp(firebaseConfig, 'tmp' + Date.now());
    try {
      const c = await createUserWithEmailAndPassword(getAuth(tmp), email(username), pw);
      return c.user.uid;
    } catch (e) {
      throw new Error(e.code === 'auth/email-already-in-use' ? 'Tên đăng nhập đã có' : 'Không tạo được tài khoản: ' + e.code);
    } finally { await deleteApp(tmp); }
  },
  async signUpSelf(username, pw) { const c = await createUserWithEmailAndPassword(fa, email(username), pw); return c.user.uid; },
  async signInSpectator() { await signInAnonymously(fa); },
  signOut() { return fbSignOut(fa); },
};
