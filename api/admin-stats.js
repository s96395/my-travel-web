// 後台數字：使用人數、旅程數（只有管理者能看）
// GET /api/admin-stats，帶 Authorization: Bearer <Firebase 登入權杖>
// 1. 用 Google 公開憑證檢查登入權杖，取出使用者 uid
// 2. 查 Firestore roles/{uid}.role 是不是 admin（跟 app/firestore.rules 的 isAdmin 同一份名單）
// 3. 用服務帳戶查 Firebase 登入系統的帳號清單，算總人數和最近有開網站的人數
// 環境變數：GEO_SA 服務帳戶 JSON（跟座標清理共用）。這支要多兩個只能看的權限：
//   Firebase Authentication 檢視者（roles/firebaseauth.viewer）、Cloud Datastore 檢視者以上（讀 roles 和算旅程數）
// 只回傳人數，不回傳任何人的名字或 Email
const crypto = require('node:crypto');

const DAY = 86400000;
const CERTS = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  if (!r.ok) throw new Error(`token ${r.status}`);
  return (await r.json()).access_token;
}

// 檢查 Firebase 登入權杖，通過回傳 uid，不通過回傳空字串
function checkIdToken(idToken, certs, projectId, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) return '';
  let head, body;
  try {
    head = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    body = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  } catch { return ''; }
  const cert = certs[head.kid];
  if (head.alg !== 'RS256' || !cert) return '';
  const okSig = crypto.createVerify('RSA-SHA256').update(`${parts[0]}.${parts[1]}`).verify(cert, parts[2], 'base64url');
  if (!okSig) return '';
  if (body.aud !== projectId || body.iss !== `https://securetoken.google.com/${projectId}`) return '';
  if (!(body.exp > nowSec) || !(body.iat <= nowSec + 300) || typeof body.sub !== 'string' || !body.sub) return '';
  return body.sub;
}

// 帳號最後一次有動作的時間：登入或網站自動更新登入狀態（開著網站大約每小時一次），取比較晚的
const lastSeen = u => Math.max(Number(u.lastLoginAt) || 0, Date.parse(u.lastRefreshAt || '') || 0);

function countUsers(users, now = Date.now()) {
  const within = days => users.filter(u => now - lastSeen(u) < days * DAY).length;
  return {
    total: users.length,
    active1: within(1),
    active7: within(7),
    active30: within(30),
    new30: users.filter(u => now - (Number(u.createdAt) || 0) < 30 * DAY).length,
  };
}

async function listUsers(projectId, token) {
  const all = [];
  let page = '';
  do {
    const q = new URLSearchParams({ maxResults: '1000' });
    if (page) q.set('nextPageToken', page);
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:batchGet?${q}`, { headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`users ${r.status}`);
    const j = await r.json();
    all.push(...(j.users || []).map(u => ({ createdAt: u.createdAt, lastLoginAt: u.lastLoginAt, lastRefreshAt: u.lastRefreshAt })));
    page = j.nextPageToken || '';
  } while (page && all.length < 50000);
  return all;
}

async function isAdmin(base, token, uid) {
  const r = await fetch(`${base}/documents/roles/${encodeURIComponent(uid)}`, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) return false;
  return (await r.json()).fields?.role?.stringValue === 'admin';
}

// 用計數查詢算旅程數，不把每一趟讀出來
async function countTrips(base, token) {
  const r = await fetch(`${base}/documents:runAggregationQuery`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: 'trips' }] }, aggregations: [{ alias: 'n', count: {} }] } }),
  });
  if (!r.ok) throw new Error(`trips ${r.status}`);
  const j = await r.json();
  return Number(j[0]?.result?.aggregateFields?.n?.integerValue) || 0;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  let sa;
  try { sa = JSON.parse(process.env.GEO_SA || ''); } catch { return res.status(500).json({ error: 'GEO_SA not set' }); }
  const idToken = String(req.headers.authorization || '').replace(/^Bearer /, '');
  try {
    const certs = await (await fetch(CERTS)).json();
    const uid = checkIdToken(idToken, certs, sa.project_id);
    if (!uid) return res.status(401).json({ error: 'unauthorized' });
    const token = await accessToken(sa);
    const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)`;
    if (!(await isAdmin(base, token, uid))) return res.status(403).json({ error: 'not admin' });
    const [users, trips] = await Promise.all([listUsers(sa.project_id, token), countTrips(base, token)]);
    return res.status(200).json({ at: new Date().toISOString(), users: countUsers(users), trips: { total: trips } });
  } catch (err) {
    console.error('admin-stats failed', err.message);
    return res.status(500).json({ error: 'stats failed' });
  }
};
module.exports.checkIdToken = checkIdToken;
module.exports.countUsers = countUsers;
