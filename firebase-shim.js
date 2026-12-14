// Connects CP Chain to Firebase (Google sign-in + Firestore). Free on the Spark plan.
import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {getAuth, onAuthStateChanged, signInWithPopup, signInWithRedirect, GoogleAuthProvider, signOut}
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {getFirestore, doc as fsDoc, collection as fsCol, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  onSnapshot as fsSnap, query, where as fsWhere, limit as fsLimit}
  from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import {firebaseConfig} from './firebase-config.js';

const gate = document.getElementById('gate');
const gateMsg = document.getElementById('gateMsg');
const gateBtn = document.getElementById('gateBtn');
const gateErr = document.getElementById('gateErr');

function showGate(msg, button) {
  gate.hidden = false;
  if (msg) gateMsg.textContent = msg;
  gateBtn.hidden = !button;
}

const configured = firebaseConfig && firebaseConfig.apiKey && !/^PASTE/i.test(firebaseConfig.apiKey);

function colorFor(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return 'hsl(' + (h % 360) + ' 52% 40%)';
}

function main() {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  const fs = getFirestore(app);

  const mapErr = (e) => ({code: e && e.code, message: e && e.message});
  const wrapDoc = (d) => ({
    id: d.id,
    exists: d.exists(),
    data: () => (d.exists() ? d.data() : undefined),
    metadata: {fromCache: d.metadata.fromCache, hasPendingWrites: d.metadata.hasPendingWrites},
  });
  const wrapQuery = (s) => ({
    docs: s.docs.map(wrapDoc), size: s.size, empty: s.empty,
    metadata: {fromCache: s.metadata.fromCache, hasPendingWrites: s.metadata.hasPendingWrites},
  });

  function mkDoc(path) {
    return {
      id: path.split('/').pop(), path,
      get: async () => wrapDoc(await getDoc(fsDoc(fs, path))),
      set: (d) => setDoc(fsDoc(fs, path), d),
      update: (d) => updateDoc(fsDoc(fs, path), d),
      delete: () => deleteDoc(fsDoc(fs, path)),
      onSnapshot: (next, err) => fsSnap(fsDoc(fs, path), (s) => next(wrapDoc(s)), (e) => err && err(mapErr(e))),
      collection: (c) => mkCol(path + '/' + c),
    };
  }
  function mkCol(path, cons) {
    cons = cons || [];
    const ref = () => (cons.length ? query(fsCol(fs, path), ...cons) : fsCol(fs, path));
    return {
      path,
      doc: (id) => mkDoc(path + '/' + (id || fsDoc(fsCol(fs, path)).id)),
      where: (f, o, v) => mkCol(path, cons.concat([fsWhere(f, o, v)])),
      limit: (n) => mkCol(path, cons.concat([fsLimit(n)])),
      get: async () => wrapQuery(await getDocs(ref())),
      onSnapshot: (next, err) => fsSnap(ref(), (s) => next(wrapQuery(s)), (e) => err && err(mapErr(e))),
      add: async (d) => { const r = mkCol(path).doc(); await r.set(d); return r; },
    };
  }
  const db = {doc: mkDoc, collection: (p) => mkCol(p)};

  function makeUser(u) {
    const cache = {};
    const me = {
      id: u.uid,
      name: u.displayName || (u.email || 'Member').split('@')[0],
      avatarUrl: u.photoURL || '',
      color: colorFor(u.uid),
      email: null, isOwner: false, canEdit: false,
    };
    cache[u.uid] = {id: u.uid, name: me.name, avatarUrl: me.avatarUrl, color: me.color, isMe: true};
    return {
      me: async () => me,
      id: async () => u.uid,
      can: async () => true,
      isOwner: async () => false,
      canEdit: async () => false,
      profiles: async (ids) => {
        const list = [].concat(ids);
        await Promise.all(list.map(async (id) => {
          if (cache[id]) return;
          let d = null;
          try { const s = await getDoc(fsDoc(fs, 'users/' + id)); d = s.exists() ? s.data() : null; } catch (e) { d = null; }
          cache[id] = {id, name: (d && d.name) || '', avatarUrl: (d && d.photo) || '', color: colorFor(id), isMe: id === u.uid};
        }));
        const out = {};
        list.forEach((id) => { out[id] = cache[id]; });
        return out;
      },
    };
  }

  let started = false;
  onAuthStateChanged(auth, async (u) => {
    if (!u) { started = false; showGate('Sign in to join your team’s problem chain.', true); return; }
    if (started) return;
    started = true;
    gate.hidden = true;
    try {
      await setDoc(fsDoc(fs, 'users/' + u.uid),
        {name: u.displayName || (u.email || 'Member').split('@')[0], photo: u.photoURL || ''}, {merge: true});
    } catch (e) { console.warn('profile write failed', e); }
    const user = makeUser(u);
    window.claude = {use: async (n) => (n === 'db' ? db : n === 'user' ? user : null)};
    window.__cpResolve();
    const row = document.querySelector('.top-r');
    if (row && !document.getElementById('signOutBtn')) {
      const b = document.createElement('button');
      b.id = 'signOutBtn'; b.type = 'button'; b.className = 'btn sm'; b.textContent = 'Sign out';
      b.addEventListener('click', () => signOut(auth).then(() => location.reload()));
      row.appendChild(b);
    }
  });

  gateBtn.addEventListener('click', async () => {
    gateErr.textContent = '';
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (e) {
      if (e && (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment')) {
        try { await signInWithRedirect(auth, provider); return; } catch (e2) { e = e2; }
      }
      if (e && e.code === 'auth/popup-closed-by-user') return;
      gateErr.textContent = e && e.code === 'auth/unauthorized-domain'
        ? 'This website address is not on your Firebase "Authorized domains" list yet. Add it under Authentication > Settings.'
        : ((e && e.message) || 'Sign-in failed. Try again.');
    }
  });
}

if (!configured) {
  showGate('Setup needed: open firebase-config.js and paste your Firebase web app settings, then reload.', false);
} else {
  try {
    main();
  } catch (e) {
    showGate('Firebase could not start: ' + ((e && e.message) || e) + '. Check the values in firebase-config.js.', false);
  }
}
