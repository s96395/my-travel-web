// 封閉測試：用邀請碼取得試用資格
// POST /api/beta，帶 Authorization: Bearer <Firebase 登入權杖>，內容 { code: "邀請碼" }
// 資料（都只能由伺服器寫，網頁讀不到邀請碼）：
//   access/{uid}          試用資格：status active／suspended、source invite／legacy、codeId、joinedAt
//   inviteCodes/{雜湊}    邀請碼：只存雜湊不存原文；status active／off、maxUses、uses、expiresAt（毫秒，0＝不過期）、note
//   settings/beta         cap：邀請制人數上限（沒設定時 30）；只算 source=invite、status=active 的人
//   betaAttempts/{uid}    兌換嘗試次數：每個帳號 1 小時內最多試 5 次（成功就清掉），防止亂猜
// 檢查邀請碼、人數上限、寫入資格和次數放在同一個交易裡：兩個人同時兌換最後一個名額，只會有一個成功
// 環境變數：GEO_SA 服務帳戶 JSON（Cloud Datastore 使用者），跟後台、座標清理共用
const crypto = require('node:crypto');
const { checkIdToken } = require('./admin-stats.js');

const CERTS = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const HOUR = 3600000;
const MAX_FAILS = 5;
const DEFAULT_CAP = 30;

// 邀請碼不分大小寫，忽略空白和連字號；只收英數 6～16 碼
function normCode(raw) {
  const c = String(raw || '').toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z0-9]{6,16}$/.test(c) ? c : '';
}
// 資料庫只存雜湊，看到資料庫的人也拿不到邀請碼原文
const codeId = code => crypto.createHash('sha256').update(`beta:${code}`).digest('hex');

// 1 小時內錯了幾次（超過 1 小時重新算）
function failsNow(att, now) {
  if (!att || !(now - att.since < HOUR)) return 0;
  return att.n || 0;
}

// 決定這次兌換的結果；只看資料，不碰資料庫，方便測試
// access：這個人目前的資格；code：邀請碼文件；used：已用掉的邀請制名額；cap：人數上限
function decide({ access, code, used, cap, now }) {
  if (access?.status === 'active') return { ok: true, already: true };
  if (access?.status === 'suspended') return { error: 'suspended' };
  if (!code || code.status !== 'active') return { error: 'bad-code' };
  if (code.expiresAt && now > code.expiresAt) return { error: 'bad-code' };
  if (code.maxUses && (code.uses || 0) >= code.maxUses) return { error: 'bad-code' };
  if (used >= (Number.isFinite(cap) && cap > 0 ? cap : DEFAULT_CAP)) return { error: 'full' };
  return { ok: true };
}

/* ---------- Firestore REST ---------- */
async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`;
  const sig = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  if (!r.ok) throw new Error(`token ${r.status}`);
  return (await r.json()).access_token;
}

// Firestore 的欄位格式和一般物件互轉（只用到字串、數字、布林）
const num = v => (v && 'integerValue' in v ? Number(v.integerValue) : v && 'doubleValue' in v ? Number(v.doubleValue) : 0);
function plain(fields = {}) {
  const o = {};
  for (const [k, v] of Object.entries(fields)) o[k] = 'stringValue' in v ? v.stringValue : 'booleanValue' in v ? v.booleanValue : num(v);
  return o;
}
function toFields(o) {
  const f = {};
  for (const [k, v] of Object.entries(o)) f[k] = typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v } : { integerValue: String(Math.round(v)) };
  return f;
}

// host：測試時換成本機模擬器
function api(projectId, token, host = 'https://firestore.googleapis.com') {
  const root = `projects/${projectId}/databases/(default)/documents`;
  const base = `${host}/v1/${root}`;
  const call = async (path, body) => {
    const r = await fetch(`${base}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(`${path} ${r.status}`); e.status = j.error?.status || ''; throw e; }
    return j;
  };
  const name = p => `${root}/${p}`;
  return {
    name,
    begin: async () => (await call(':beginTransaction', { options: { readWrite: {} } })).transaction,
    // 一次讀幾份文件；沒有的回傳 null
    read: async (paths, transaction) => {
      const rows = await call(':batchGet', { documents: paths.map(name), ...(transaction ? { transaction } : {}) });
      const map = Object.fromEntries(rows.filter(x => x.found).map(x => [x.found.name, plain(x.found.fields)]));
      return paths.map(p => map[name(p)] || null);
    },
    // 已用掉的邀請制名額：source=invite、status=active 的資格數
    used: async transaction => {
      const eq = (field, value) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } });
      const rows = await call(':runAggregationQuery', {
        structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: 'access' }], where: { compositeFilter: { op: 'AND', filters: [eq('source', 'invite'), eq('status', 'active')] } } }, aggregations: [{ alias: 'n', count: {} }] },
        ...(transaction ? { transaction } : {}),
      });
      return num(rows[0]?.result?.aggregateFields?.n);
    },
    commit: (writes, transaction) => call(':commit', { writes, ...(transaction ? { transaction } : {}) }),
    rollback: transaction => call(':rollback', { transaction }).catch(() => {}),
  };
}

async function redeem(db, uid, id, now) {
  // 兩個人同時寫到同一份文件時交易會失敗，最多重試 3 次
  for (let i = 0; ; i++) {
    const tx = await db.begin();
    try {
      const [access, code, beta] = await db.read([`access/${uid}`, `inviteCodes/${id}`, 'settings/beta'], tx);
      const used = await db.used(tx);
      const r = decide({ access, code, used, cap: beta?.cap, now });
      if (!r.ok || r.already) { await db.rollback(tx); return r; }
      await db.commit([
        { update: { name: db.name(`access/${uid}`), fields: toFields({ status: 'active', source: 'invite', codeId: id, joinedAt: now }) }, currentDocument: { exists: false } },
        { update: { name: db.name(`inviteCodes/${id}`), fields: toFields({ uses: (code.uses || 0) + 1, lastUsedAt: now }) }, updateMask: { fieldPaths: ['uses', 'lastUsedAt'] }, currentDocument: { exists: true } },
      ], tx);
      return r;
    } catch (err) {
      await db.rollback(tx);
      if (i < 2 && /ABORTED|FAILED_PRECONDITION/.test(err.status || '')) continue;
      throw err;
    }
  }
}

// 先在交易裡記一次嘗試再兌換：同一個帳號同時送很多次，也只有前 5 次能進來（不會大家都讀到舊的次數）
// 兌換成功就把次數清掉；名額滿、資格暫停也算一次，避免一直重試
async function reserve(db, uid, now) {
  for (let i = 0; ; i++) {
    const tx = await db.begin();
    try {
      const [att] = await db.read([`betaAttempts/${uid}`], tx);
      const fails = failsNow(att, now);
      if (fails >= MAX_FAILS) { await db.rollback(tx); return false; }
      await db.commit([{ update: { name: db.name(`betaAttempts/${uid}`), fields: toFields(fails ? { n: fails + 1, since: att.since } : { n: 1, since: now }) } }], tx);
      return true;
    } catch (err) {
      await db.rollback(tx);
      if (i < 8 && /ABORTED/.test(err.status || '')) { await new Promise(ok => setTimeout(ok, 50 + Math.random() * 150)); continue; }
      throw err;
    }
  }
}

const MSG = {
  'bad-code': '邀請碼不正確，或已經用完、過期。',
  full: '這一輪試用的名額已經滿了。',
  suspended: '你的試用資格已暫停，請聯絡管理者。',
  'too-many': '嘗試太多次，請 1 小時後再試。',
};

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  let sa;
  try { sa = JSON.parse(process.env.GEO_SA || ''); } catch { return res.status(500).json({ error: 'GEO_SA not set' }); }
  const idToken = String(req.headers.authorization || '').replace(/^Bearer /, '');
  try {
    const certs = await (await fetch(CERTS)).json();
    const uid = checkIdToken(idToken, certs, sa.project_id);
    if (!uid) return res.status(401).json({ error: 'unauthorized' });
    const db = api(sa.project_id, await accessToken(sa));
    const now = Date.now();
    if (!(await reserve(db, uid, now))) return res.status(429).json({ error: 'too-many', message: MSG['too-many'] });
    const code = normCode(typeof req.body === 'string' ? JSON.parse(req.body || '{}').code : req.body?.code);
    const r = code ? await redeem(db, uid, codeId(code), now) : { error: 'bad-code' };
    if (r.ok) {
      await db.commit([{ delete: db.name(`betaAttempts/${uid}`) }]).catch(() => {});
      return res.status(200).json({ ok: true, already: !!r.already });
    }
    return res.status(r.error === 'full' ? 409 : r.error === 'suspended' ? 403 : 400).json({ error: r.error, message: MSG[r.error] });
  } catch (err) {
    console.error('beta failed', err.message);
    return res.status(500).json({ error: 'beta failed' });
  }
};
module.exports.normCode = normCode;
module.exports.codeId = codeId;
module.exports.failsNow = failsNow;
module.exports.decide = decide;
module.exports.api = api;
module.exports.redeem = redeem;
module.exports.reserve = reserve;
