/**
 * RO Complaint Tracker – Google Sheets backend (Apps Script)
 * ---------------------------------------------------------
 * 1. Change SETUP_KEY below to your own secret (used only by the admin to sync users).
 * 2. Deploy > New deployment > Web app: Execute as "Me", Who has access "Anyone".
 * 3. Paste the Web app URL (ends in /exec) into config.js -> API_URL on the website.
 * 4. Log in to the website as admin > Users > "Sync users to server" (enter SETUP_KEY).
 * Sheets "complaints", "vendors" and "users" are created automatically.
 *
 * Every request carries the user's ID + token. The token is checked against the
 * SHA-256 hash synced from users.xlsx. Roles:
 *   admin    – everything, incl. user sync
 *   engineer – read all, update all complaints and vendor numbers, import
 *   viewer   – read only
 *   vendor   – read all, update ONLY tracking fields of complaints allotted to their vendor code
 */
const SETUP_KEY = 'CHANGE-ME-SETUP-2026';

const HEAD = ['id', 'json', 'updatedAt', 'tracking', 'vendor', 'outlet', 'salesStopped'];
const UHEAD = ['uid', 'name', 'role', 'vendorCode', 'tokenHash', 'active'];
const VENDOR_FIELDS = ['ts', 'nAt', 'aAt', 'dAt', 'log'];

function ss_() { return SpreadsheetApp.getActive(); }
function sheet_(name, head) {
  let sh = ss_().getSheetByName(name);
  if (!sh) { sh = ss_().insertSheet(name); sh.appendRow(head || HEAD); sh.setFrozenRows(1); }
  return sh;
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function sha_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
function users_() {
  const v = sheet_('users', UHEAD).getDataRange().getValues(), u = {};
  for (let i = 1; i < v.length; i++) if (v[i][0]) u[String(v[i][0]).toLowerCase()] = { uid: String(v[i][0]), name: v[i][1], role: String(v[i][2]).toLowerCase(), ven: String(v[i][3]), hash: String(v[i][4]).toLowerCase(), active: v[i][5] !== false && String(v[i][5]).toLowerCase() !== 'no' };
  return u;
}
function auth_(b) {
  const all = users_();
  if (!Object.keys(all).length) return { error: 'Users not synced yet – admin must open Users > Sync users to server' };
  const u = all[String(b.uid || '').trim().toLowerCase()];
  if (!u || !u.active) return { error: 'Unknown or inactive user' };
  if (sha_(String(b.uid).trim().toLowerCase() + ':' + String(b.tok || '').trim()) !== u.hash) return { error: 'Wrong token' };
  return { user: u };
}
function readAll_(name) {
  const v = sheet_(name).getDataRange().getValues(), res = {};
  for (let i = 1; i < v.length; i++) {
    if (v[i][0] === '' || v[i][1] === '') continue;
    try { res[String(v[i][0])] = JSON.parse(v[i][1]); } catch (e) {}
  }
  return res;
}
function merge_(a, b) {
  const o = Object.assign({}, a);
  Object.keys(b).forEach(k => {
    const x = b[k];
    if (x && typeof x === 'object' && !Array.isArray(x) && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) o[k] = merge_(o[k], x);
    else o[k] = x;
  });
  return o;
}
function rowOf_(id, d) {
  return [id, JSON.stringify(d), new Date(), d.closed ? 'closed' : (d.ts || ''), d.ven || d.name || '', d.ro || d.phone || '', d.stop === true ? 'YES' : ''];
}

function doGet() { return out_({ ok: true, service: 'RO Complaint Tracker API' }); }

/** Body (text/plain JSON): {action:'list'|'write'|'syncUsers'|'whoami', uid, tok, ops, setupKey, users} */
function doPost(e) {
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'Bad request' }); }

  if (b.action === 'syncUsers') {
    if (b.setupKey !== SETUP_KEY) return out_({ ok: false, error: 'Wrong setup key' });
    const list = (b.users || []).filter(u => u.uid && /^[0-9a-f]{64}$/.test(String(u.hash)));
    if (!list.some(u => u.role === 'admin' && u.active !== false)) return out_({ ok: false, error: 'users.xlsx must contain at least one active admin' });
    const sh = sheet_('users', UHEAD);
    sh.clearContents(); sh.appendRow(UHEAD);
    sh.getRange(2, 1, list.length, UHEAD.length).setValues(list.map(u => [u.uid, u.name || '', u.role, u.ven || '', u.hash, u.active === false ? 'No' : 'Yes']));
    return out_({ ok: true, n: list.length });
  }

  const a = auth_(b);
  if (a.error) return out_({ ok: false, error: a.error });
  const me = a.user;

  if (b.action === 'whoami') return out_({ ok: true, user: { uid: me.uid, name: me.name, role: me.role, ven: me.ven } });
  if (b.action === 'list') return out_({ ok: true, complaints: readAll_('complaints'), vendors: readAll_('vendors'), at: new Date().toISOString() });

  if (b.action === 'write') {
    if (me.role === 'viewer') return out_({ ok: false, error: 'View-only user' });
    const lock = LockService.getScriptLock();
    lock.waitLock(25000);
    try {
      const byColl = {};
      (b.ops || []).forEach(op => {
        if (['complaints', 'vendors'].indexOf(op.coll) < 0 || !op.id) return;
        (byColl[op.coll] = byColl[op.coll] || []).push(op);
      });
      if (me.role === 'vendor' && byColl.vendors) return out_({ ok: false, error: 'Vendors cannot change vendor details' });
      let n = 0;
      Object.keys(byColl).forEach(coll => {
        const sh = sheet_(coll), last = sh.getLastRow();
        const vals = last > 1 ? sh.getRange(2, 1, last - 1, 2).getValues() : [];
        const index = {}; vals.forEach((r, i) => { index[String(r[0])] = i; });
        const appends = [];
        byColl[coll].forEach(op => {
          const id = String(op.id), i = index[id];
          let cur = null;
          if (i !== undefined && i >= 0) { try { cur = JSON.parse(vals[i][1]); } catch (e) { cur = {}; } }
          if (me.role === 'vendor') {
            // vendor: only merge tracking fields into an existing complaint allotted to them
            if (!cur || !op.merge || String(cur.ven || '').split('-')[0] !== String(me.ven)) return;
            if (Object.keys(op.data).some(k => VENDOR_FIELDS.indexOf(k) < 0)) return;
          }
          const next = cur && op.merge ? merge_(cur, op.data) : op.data;
          if (cur) { vals[i][1] = JSON.stringify(next); sh.getRange(i + 2, 1, 1, HEAD.length).setValues([rowOf_(id, next)]); }
          else { appends.push(rowOf_(id, next)); index[id] = -1; }
          n++;
        });
        if (appends.length) sh.getRange(sh.getLastRow() + 1, 1, appends.length, HEAD.length).setValues(appends);
      });
      if (!n) return out_({ ok: false, error: 'Not allowed for your login' });
      return out_({ ok: true, n: n });
    } finally { lock.releaseLock(); }
  }
  return out_({ ok: false, error: 'Unknown action' });
}
