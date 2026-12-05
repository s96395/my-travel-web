// 後台數字：使用人數、旅程數、Google 地圖與 Firebase 用量（只有管理者能看）
// GET /api/admin-stats，帶 Authorization: Bearer <Firebase 登入權杖>
// 1. 用 Google 公開憑證檢查登入權杖，取出使用者 uid
// 2. 查 Firestore roles/{uid}.role 是不是 admin（跟 app/firestore.rules 的 isAdmin 同一份名單）
// 3. 用服務帳戶查 Firebase 登入系統的帳號清單，算總人數和最近有開網站的人數
// 4. 用 Cloud Monitoring 查本月地圖 API 次數、今天 Firestore 讀寫次數（Google 的額度都以美國太平洋時間換日、換月）
// 環境變數：
//   GEO_SA        服務帳戶 JSON（跟座標清理共用）。要有 Firebase Authentication 檢視者、Cloud Datastore 使用者、監控檢視者
//   MAPS_PROJECT  地圖金鑰所在的 Google Cloud 專案 ID（My First Project）；服務帳戶在那個專案也要有監控檢視者。沒設就不查地圖
// 只回傳人數，不回傳任何人的名字或 Email
const crypto = require('node:crypto');

const DAY = 86400000;
const PT = 'America/Los_Angeles';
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

// 台灣時間今天 0 點（UTC+8，沒有夏令時間）
const twMidnight = now => Math.floor((now + 8 * 3600000) / DAY) * DAY - 8 * 3600000;

function countUsers(users, now = Date.now()) {
  const within = days => users.filter(u => now - lastSeen(u) < days * DAY).length;
  const born = u => Number(u.createdAt) || 0;
  return {
    total: users.length,
    truncated: Boolean(users.truncated), // 超過 5 萬個帳號只算前 5 萬個
    active1: within(1),
    active7: within(7),
    active30: within(30),
    newToday: users.filter(u => born(u) >= twMidnight(now)).length,
    new7: users.filter(u => now - born(u) < 7 * DAY).length,
    new30: users.filter(u => now - born(u) < 30 * DAY).length,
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
  all.truncated = Boolean(page);
  return all;
}

// 太平洋時間某天 0 點的 UTC 毫秒（夏令 7 小時、冬令 8 小時）
function ptMidnight(y, m, d) {
  for (const h of [7, 8]) {
    const t = Date.UTC(y, m - 1, d, h);
    if (Number(new Intl.DateTimeFormat('en-US', { timeZone: PT, hour: 'numeric', hourCycle: 'h23' }).format(t)) === 0) return t;
  }
  return Date.UTC(y, m - 1, d, 8);
}
// 太平洋時間今天 0 點、本月 1 日 0 點
function ptStarts(now = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: PT, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(now).map(x => [x.type, Number(x.value)]));
  return { day: ptMidnight(p.year, p.month, p.day), month: ptMidnight(p.year, p.month, 1) };
}

// 查一段時間內某個指標的總數，依 groupBy 欄位分開加總，回傳 { 欄位值: 次數 }
async function sumMetric(project, token, filter, from, to, groupBy) {
  const sec = Math.max(60, Math.ceil((to - from) / 1000));
  const q = new URLSearchParams({
    filter,
    'interval.startTime': new Date(from).toISOString(),
    'interval.endTime': new Date(to).toISOString(),
    'aggregation.alignmentPeriod': `${sec}s`,
    'aggregation.perSeriesAligner': 'ALIGN_SUM',
    'aggregation.crossSeriesReducer': 'REDUCE_SUM',
  });
  if (groupBy) q.append('aggregation.groupByFields', groupBy);
  const out = {};
  let page = '';
  do {
    if (page) q.set('pageToken', page);
    const r = await fetch(`https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${q}`, { headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) throw new Error(`monitoring ${r.status}`);
    const j = await r.json();
    for (const ts of j.timeSeries || []) {
      const key = groupBy ? groupBy.split('.').reduce((o, k) => o?.[k], ts) || '' : 'all';
      out[key] = (out[key] || 0) + (ts.points || []).reduce((n, pt) => n + (Number(pt.value?.int64Value) || 0), 0);
    }
    page = j.nextPageToken || '';
  } while (page);
  return out;
}

// 地圖 API 名稱對照、每月免費次數（2025 年 3 月起 Google 每個項目各自有免費次數；地點詳細資料有拿評分、營業時間，算 Enterprise 級）
const MAPS_ITEMS = [
  { key: 'map', label: '地圖載入', free: 10000, match: (svc, m) => svc === 'maps-backend.googleapis.com' },
  { key: 'details', label: '地點詳細資料', free: 1000, match: (svc, m) => /GetPlace$/.test(m) },
  { key: 'photo', label: '地點照片', free: 1000, match: (svc, m) => /GetPhotoMedia$/.test(m) },
  // 文字搜尋有時會拿營業時間（Enterprise 級），監控分不出級別，用最低的 1,000 次來比
  { key: 'search', label: '文字搜尋地點', free: 1000, match: (svc, m) => /SearchText$/.test(m) },
  { key: 'autocomplete', label: '輸入時跳出候選地點', free: 10000, match: (svc, m) => /AutocompletePlaces$/.test(m) },
];

// 把 { '服務|方法': 次數 } 整理成後台要顯示的清單，對不到的放「其他」
function mapsUsage(raw) {
  const rows = MAPS_ITEMS.map(x => ({ key: x.key, label: x.label, free: x.free, count: 0 }));
  const other = { key: 'other', label: '其他', free: 0, count: 0 };
  for (const [k, n] of Object.entries(raw)) {
    const [svc, m = ''] = k.split('|');
    const i = MAPS_ITEMS.findIndex(x => x.match(svc, m));
    (i >= 0 ? rows[i] : other).count += n;
  }
  return other.count ? [...rows, other] : rows;
}

async function mapsMonth(project, token, from, to) {
  const raw = {};
  for (const svc of ['maps-backend.googleapis.com', 'places.googleapis.com']) {
    const byMethod = await sumMetric(project, token, `metric.type="serviceruntime.googleapis.com/api/request_count" AND resource.type="consumed_api" AND resource.labels.service="${svc}"`, from, to, 'resource.labels.method');
    for (const [m, n] of Object.entries(byMethod)) raw[`${svc}|${m}`] = n;
  }
  return mapsUsage(raw);
}

// Firestore 今天讀、寫、刪的次數，跟每天免費量比
async function firestoreToday(project, token, from, to) {
  const get = async t => (await sumMetric(project, token, `metric.type="firestore.googleapis.com/document/${t}_count"`, from, to)).all || 0;
  const [read, write, del] = await Promise.all([get('read'), get('write'), get('delete')]);
  return [
    { key: 'read', label: '讀取', free: 50000, count: read },
    { key: 'write', label: '寫入', free: 20000, count: write },
    { key: 'delete', label: '刪除', free: 20000, count: del },
  ];
}

// 用量查不到（沒給權限、API 沒開）不影響人數，只在那一塊回傳錯誤
const settle = p => p.then(rows => ({ rows }), err => ({ error: err.message }));

async function isAdmin(base, token, uid) {
  const r = await fetch(`${base}/documents/roles/${encodeURIComponent(uid)}`, { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) return false;
  return (await r.json()).fields?.role?.stringValue === 'admin';
}

// 讀每一趟旅程的建立者、成員、是不是示範旅程三個欄位（不讀內容），每趟算 1 次讀取
async function listTrips(base, token) {
  const all = [];
  let last = '';
  for (;;) {
    const q = { from: [{ collectionId: 'trips' }], select: { fields: [{ fieldPath: 'ownerId' }, { fieldPath: 'memberIds' }, { fieldPath: 'sample' }] }, orderBy: [{ field: { fieldPath: '__name__' } }], limit: 1000 };
    if (last) q.startAt = { values: [{ referenceValue: last }], before: false };
    const r = await fetch(`${base}/documents:runQuery`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ structuredQuery: q }),
    });
    if (!r.ok) throw new Error(`trips ${r.status}`);
    const docs = (await r.json()).map(x => x.document).filter(Boolean);
    for (const d of docs) {
      const f = d.fields || {};
      all.push({ ownerId: f.ownerId?.stringValue || '', memberIds: (f.memberIds?.arrayValue?.values || []).map(v => v.stringValue).filter(Boolean), sample: f.sample?.booleanValue === true });
    }
    if (docs.length < 1000) return all;
    last = docs[docs.length - 1].name;
  }
}

// 旅程數與「建立一趟以上／兩趟以上／目前是別人旅程成員」的人數；示範旅程不算
// 成員包含用邀請連結加入和被建立者從同行者加進來的，分不出來
function tripStats(trips) {
  const real = trips.filter(t => !t.sample);
  const own = new Map();
  const joined = new Set();
  for (const t of real) {
    if (t.ownerId) own.set(t.ownerId, (own.get(t.ownerId) || 0) + 1);
    for (const m of t.memberIds) if (m !== t.ownerId) joined.add(m);
  }
  const owners = [...own.values()];
  return {
    total: real.length,
    sample: trips.length - real.length,
    owners1: owners.length,
    owners2: owners.filter(n => n >= 2).length,
    joined: joined.size,
  };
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
    const now = Date.now();
    const { day, month } = ptStarts(now);
    const mapsProject = process.env.MAPS_PROJECT || '';
    const [users, trips, maps, firestore] = await Promise.all([
      listUsers(sa.project_id, token),
      listTrips(base, token),
      mapsProject ? settle(mapsMonth(mapsProject, token, month, now)) : { error: 'MAPS_PROJECT not set' },
      settle(firestoreToday(sa.project_id, token, day, now)),
    ]);
    return res.status(200).json({
      at: new Date(now).toISOString(),
      users: countUsers(users),
      trips: tripStats(trips),
      maps: { since: new Date(month).toISOString(), ...maps },
      firestore: { since: new Date(day).toISOString(), ...firestore },
    });
  } catch (err) {
    console.error('admin-stats failed', err.message);
    return res.status(500).json({ error: 'stats failed' });
  }
};
module.exports.checkIdToken = checkIdToken;
module.exports.countUsers = countUsers;
module.exports.tripStats = tripStats;
module.exports.ptStarts = ptStarts;
module.exports.mapsUsage = mapsUsage;
