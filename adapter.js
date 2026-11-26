/* RO Complaint Tracker – login + data adapter for GitHub Pages.
   Login: users.xlsx in this site (User ID, Name, Role, Vendor Code, Token Hash, Active).
   Data:  Google Apps Script web app (config.js API_URL), or this browser only (demo mode). */
(function () {
  const cfg = window.APP_CONFIG || {};
  const API = (cfg.API_URL || '').trim(), LOCAL = !API;
  const KEY = 'rct-session', LKEY = 'rct-local-db';
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  async function sha(s) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  }
  const hashFor = (uid, tok) => sha(String(uid).trim().toLowerCase() + ':' + String(tok).trim());
  async function loadUsers() {
    const r = await fetch('users.xlsx?v=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('users.xlsx was not found on this site');
    const wb = XLSX.read(await r.arrayBuffer());
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    return rows.map(r => ({
      uid: String(r['User ID'] || '').trim(), name: String(r['Name'] || '').trim(),
      role: String(r['Role'] || '').trim().toLowerCase(), ven: String(r['Vendor Code'] || '').trim(),
      hash: String(r['Token Hash'] || '').trim().toLowerCase(),
      active: !/^no$/i.test(String(r['Active'] || 'Yes').trim())
    })).filter(u => u.uid && /^[0-9a-f]{64}$/.test(u.hash) && ['admin', 'engineer', 'viewer', 'vendor'].includes(u.role));
  }
  async function call(body) {
    const s = store.get(KEY) || {};
    const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ uid: s.uid, tok: s.tok, ...body }) });
    const j = await r.json();
    if (!j.ok) throw { code: j.error || 'error', message: j.error || 'Server error' };
    return j;
  }
  const AUTH = {
    mode: LOCAL ? 'demo' : 'server',
    session: store.get(KEY),
    hashFor, loadUsers,
    async login(uid, tok) {
      const users = await loadUsers();
      const u = users.find(x => x.uid.toLowerCase() === String(uid).trim().toLowerCase());
      if (!u || !u.active) throw new Error('User ID not found or inactive');
      if (await hashFor(uid, tok) !== u.hash) throw new Error('Wrong token');
      if (u.role === 'vendor' && !u.ven) throw new Error('Vendor Code missing for this user in users.xlsx');
      store.set(KEY, { uid: u.uid, tok: String(tok).trim(), name: u.name || u.uid, role: u.role, ven: u.ven, at: Date.now() });
      if (!LOCAL && u.role !== 'admin') { try { await call({ action: 'whoami' }); } catch (e) { store.set(KEY, null); throw new Error(e.message); } }
      return true;
    },
    logout() { store.set(KEY, null); location.hash = ''; location.reload(); },
    async syncUsers(setupKey) {
      if (LOCAL) throw new Error('Demo mode: no server to sync (set API_URL in config.js)');
      const users = await loadUsers();
      const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'syncUsers', setupKey, users }) });
      const j = await r.json(); if (!j.ok) throw new Error(j.error);
      await refresh(); startPolling();
      return j.n;
    }
  };
  window.AUTH = AUTH;

  /* ---- minimal document store with the same calls the app uses ---- */
  const cache = { complaints: new Map(), vendors: new Map() }, subs = { complaints: [], vendors: [] };
  let last = '', timer = null;
  const snap = c => { const docs = [...cache[c].entries()].map(([id, d]) => ({ id, exists: true, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } })); return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [] }; };
  const emit = c => subs[c].forEach(s => { try { s.next(snap(c)); } catch (e) { console.error(e); } });
  const fill = (j) => { for (const c of ['complaints', 'vendors']) { cache[c] = new Map(Object.entries(j[c] || {})); emit(c); } };
  const saveLocal = () => store.set(LKEY, { complaints: Object.fromEntries(cache.complaints), vendors: Object.fromEntries(cache.vendors) });
  async function refresh() {
    if (LOCAL) { fill(store.get(LKEY) || {}); return; }
    try { const j = await call({ action: 'list' }); const sig = JSON.stringify([j.complaints, j.vendors]); if (sig !== last) { last = sig; fill(j); } }
    catch (e) { for (const c of ['complaints', 'vendors']) subs[c].forEach(s => s.error && s.error(e)); if (/wrong token|unknown or inactive user/i.test(e.message || '')) { store.set(KEY, null); } }
  }
  function startPolling() {
    if (timer || LOCAL) return;
    timer = setInterval(() => { if (!document.hidden) refresh(); }, Math.max(10, cfg.REFRESH_SECONDS || 30) * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }
  const mergeDeep = (a, b) => { const o = { ...a }; for (const k in b) { const x = b[k]; o[k] = x && typeof x === 'object' && !Array.isArray(x) && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? mergeDeep(o[k], x) : x; } return o; };
  async function write(ops) {
    for (const o of ops) { const cur = cache[o.coll].get(o.id); cache[o.coll].set(o.id, o.merge && cur ? mergeDeep(cur, o.data) : o.data); }
    const touched = [...new Set(ops.map(o => o.coll))];
    touched.forEach(emit);
    if (LOCAL) { saveLocal(); return; }
    try { await call({ action: 'write', ops }); last = ''; }
    catch (e) { last = ''; refresh(); throw e; }
  }
  const coll = name => {
    const q = {
      limit() { return q; }, where() { return q; }, orderBy() { return q; },
      onSnapshot(next, error) { const s = { next, error }; subs[name].push(s); if (subs[name].length === 1 && name === 'complaints') { refresh(); startPolling(); } else if (cache[name].size || LOCAL) setTimeout(() => next(snap(name)), 0); return () => { subs[name] = subs[name].filter(x => x !== s); }; },
      doc(id) { return docRef(name + '/' + id); }
    };
    return q;
  };
  const docRef = path => { const [c, id] = path.split('/'); return {
    id, path,
    async get() { const d = cache[c].get(id); return { id, exists: !!d, data: () => d, metadata: {} }; },
    set: data => write([{ coll: c, id, data, merge: false }]),
    update: data => write([{ coll: c, id, data, merge: true }]),
    async delete() { throw { code: 'invalid_argument', message: 'Delete is not supported' }; }
  }; };
  const DB = { collection: coll, doc: docRef, bulk: ops => write(ops) };
  window.claude = window.claude || { use: async n => (n === 'db' && AUTH.session ? DB : null) };
})();
