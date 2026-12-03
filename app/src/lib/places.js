// Google 地圖「已儲存」清單匯入：解析 Google 匯出（Takeout）的清單 CSV；座標從連結算出，算不出來（例如短網址）才到 /api/place 查

// 簡易 CSV 解析（支援雙引號裡的逗號、換行與 "" 跳脫）
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// 欄位名稱依匯出時的語言不同：中文「標題、筆記、網址」，英文「Title、Note、URL」
const COLS = { title: ['標題', 'title'], note: ['筆記', 'note'], url: ['網址', 'url'] };

// 回傳 [{ title, note, url }]；不是清單格式時回傳 null
export function parseSavedList(text) {
  // 清單有說明時，Google 會把說明放在第一行，欄位名稱在後面幾行
  const all = parseCsv(text);
  const col = (row, names) => row.findIndex(h => names.includes(h.trim().toLowerCase()));
  const at = all.slice(0, 5).findIndex(r => col(r, COLS.title) >= 0 && col(r, COLS.url) >= 0);
  if (at < 0) return null;
  const head = all[at], rows = all.slice(at + 1);
  const idx = {};
  for (const [k, names] of Object.entries(COLS)) idx[k] = col(head, names);
  return rows
    .map(r => ({ title: (r[idx.title] || '').trim(), note: idx.note < 0 ? '' : (r[idx.note] || '').trim(), url: (r[idx.url] || '').trim() }))
    .filter(p => p.title && /^https:\/\//.test(p.url));
}

// Google 地圖地點連結裡的 !1s0x…:0x… 是地點代碼，前半段是 S2 格子編號，可以直接換算成經緯度，不用連到 Google
const POS_TO_IJ = [[0, 1, 3, 2], [0, 2, 3, 1], [3, 2, 0, 1], [3, 1, 0, 2]];
const POS_TO_ORI = [1, 0, 0, 3];
export function s2ToLatLng(hex) {
  const id = BigInt(hex);
  const face = Number(id >> 61n);
  let ori = face & 1, i = 0, j = 0;
  for (let k = 0; k < 30; k++) {
    const pos = Number((id >> BigInt(59 - 2 * k)) & 3n);
    const ij = POS_TO_IJ[ori][pos];
    i = i * 2 + (ij >> 1); j = j * 2 + (ij & 1);
    ori ^= POS_TO_ORI[pos];
  }
  const uv = s => (s >= 0.5 ? (4 * s * s - 1) / 3 : (1 - 4 * (1 - s) * (1 - s)) / 3);
  const u = uv((i + 0.5) / 2 ** 30), v = uv((j + 0.5) / 2 ** 30);
  const [x, y, z] = [[1, u, v], [-u, 1, v], [-u, -v, 1], [-1, -v, -u], [v, -1, -u], [v, u, -1]][face];
  const r = n => Math.round(n * 1e6) / 1e6;
  return { lat: r(Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI), lng: r(Math.atan2(y, x) * 180 / Math.PI) };
}

// 從 Google 地圖連結取座標：先看地點標記 !3d!4d，再看地點代碼；網址上的 @緯度,經度 是畫面中心，不一定是地點，不採用
export function coordsFromUrl(url) {
  const s = decodeURIComponent(String(url || ''));
  const m = s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
  if (m) return { lat: +m[1], lng: +m[2] };
  const f = s.match(/(?:!1s|ftid=)(0x[0-9a-f]{6,16}):0x[0-9a-f]+/i);
  return f ? s2ToLatLng(f[1]) : null;
}

// 同時最多查 3 個，避免一次打太多次
export async function findCoords(places, fetcher = fetch, onEach = () => {}) {
  let next = 0;
  const out = new Array(places.length).fill(null);
  async function worker() {
    while (next < places.length) {
      const i = next++;
      try {
        const res = await fetcher(`/api/place?url=${encodeURIComponent(places[i].url)}`);
        const d = res.ok ? await res.json() : null;
        const c = d?.url ? coordsFromUrl(d.url) : null; // 短網址展開後的完整網址
        if (c) out[i] = c;
        else if (d && Number.isFinite(d.lat) && Number.isFinite(d.lng)) out[i] = { lat: d.lat, lng: d.lng };
      } catch { /* 查不到就留空 */ }
      onEach(i, out[i]);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return out;
}

// 用名稱＋地點代碼組 Google 地圖連結（Google 官方的 Maps URLs 格式），不必為了連結多拿 Pro 級欄位
export const placeUrl = (title, id) => `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: String(title || '').trim() || id, query_place_id: id })}`;

// 住宿位置暫存在這台裝置（不存資料庫）：Google 規定座標最多存 30 天，這裡 25 天就重查；查不到的隔 1 天再試
// rec：{ xy: { lat, lng, placeId, geoSrc } 或 null（查不到）, at: 查詢時間 }；回傳可用的 xy、null（最近查過查不到），或 undefined（要重查）
export const STAY_KEEP_MS = 25 * 86400000, STAY_MISS_MS = 86400000;
export function stayCached(rec, now = Date.now()) {
  if (!rec || !Number.isFinite(rec.at) || rec.at > now) return undefined;
  const age = now - rec.at;
  if (rec.xy === null) return age < STAY_MISS_MS ? null : undefined;
  return rec.xy && Number.isFinite(rec.xy.lat) && Number.isFinite(rec.xy.lng) && age < STAY_KEEP_MS ? rec.xy : undefined;
}
// 存回裝置前清掉過期的，最多留最新的 200 筆
export function pruneStayCache(all, now = Date.now()) {
  return Object.fromEntries(Object.entries(all || {}).filter(([, r]) => stayCached(r, now) !== undefined).sort((a, b) => b[1].at - a[1].at).slice(0, 200));
}

// 兩點直線距離（公里）
export function distanceKm(a, b) {
  const rad = d => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const hasXY = p => Number.isFinite(p?.lat) && Number.isFinite(p?.lng);

// 收藏依「離這天行程多近」排序：每個地點算到這天最近一個行程的距離；這天沒有座標就維持原順序
export function nearDay(places, dayItems) {
  const anchors = dayItems.filter(hasXY);
  const list = places.map((p, i) => ({ ...p, km: anchors.length && hasXY(p) ? Math.min(...anchors.map(a => distanceKm(a, p))) : null, i }));
  if (!anchors.length) return list;
  return list.sort((a, b) => (a.km ?? Infinity) - (b.km ?? Infinity) || a.i - b.i);
}

// 距離顯示：1 公里內用公尺
export const kmText = km => (km < 1 ? `${Math.max(50, Math.round(km * 20) * 50)} 公尺` : `${km < 10 ? km.toFixed(1) : Math.round(km)} 公里`);

// 整趟旅程的地點取中位數當中心，離中心超過 km 公里的當成位置有誤（例如連結換算錯，韓國的店跑到中東）
// 回傳有誤的 id 集合，center 是中心；地點少於 3 個時無法判斷，回傳空的
// 同一個地點排進好幾天會有好幾份，取中心前先去掉重複；查過 Google 的精確位置（exact）不會被當成有誤，只拿來算中心
export function farOff(points, km = 2000) {
  const xy = points.filter(hasXY), out = new Set();
  const uniq = [...new Map(xy.map(p => [`${p.lat.toFixed(3)},${p.lng.toFixed(3)}`, p])).values()];
  if (uniq.length < 3) return out;
  const mid = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  out.center = { lat: mid(uniq.map(p => p.lat)), lng: mid(uniq.map(p => p.lng)) };
  xy.forEach(p => { if (!p.exact && distanceKm(out.center, p) > km) out.add(p.id); });
  return out;
}

// 依距離自動分組：先找附近地點最多的那個當中心，把離它 km 公里內、還沒分組的地點放一起，重複到剩下的都湊不成兩個
// 回傳 [[中心, ...附近地點], ...]；沒有座標的不分組
export function clusterNear(places, km = 1) {
  let left = places.filter(hasXY);
  const groups = [];
  for (;;) {
    const near = left.map(p => left.filter(q => q !== p && distanceKm(p, q) <= km));
    const best = near.reduce((b, n, i) => (n.length > near[b].length ? i : b), 0);
    if (!left.length || !near[best].length) return groups;
    const g = [left[best], ...near[best]];
    groups.push(g);
    left = left.filter(p => !g.includes(p));
  }
}

// 照 Google 的營業時間（periods：{ open: { day, hour, minute }, close }，day 0＝週日）和當地時差（分鐘），算現在有沒有營業
// 沒有時段資料回傳 null；只有開始、沒有結束的時段表示 24 小時營業
export function openAt(periods, offsetMin, now = new Date()) {
  if (!Array.isArray(periods) || !periods.length || !Number.isFinite(offsetMin)) return null;
  const local = new Date(now.getTime() + offsetMin * 60000);
  const WEEK = 7 * 1440, t = local.getUTCDay() * 1440 + local.getUTCHours() * 60 + local.getUTCMinutes();
  const at = x => x.day * 1440 + (x.hour || 0) * 60 + (x.minute || 0);
  return periods.some(p => {
    if (!p.open) return false;
    if (!p.close) return true;
    const a = at(p.open), b = at(p.close) <= a ? at(p.close) + WEEK : at(p.close);
    return (t >= a && t < b) || (t + WEEK >= a && t + WEEK < b);
  });
}

// 這個行程點屬於哪個區域：1 公里內最近、已分區域的收藏地點的區域；沒有就是空字串
export function nearArea(p, wish, km = 1) {
  if (!hasXY(p)) return '';
  let best = null;
  for (const w of wish) if (w.area && hasXY(w)) { const d = distanceKm(p, w); if (d <= km && (!best || d < best.d)) best = { d, area: w.area }; }
  return best ? best.area : '';
}

// 從 Google 附近地名挑一個當區域名稱：只用全中文（不含韓文、英文、空白）的 2～6 個字，挑最短的；結尾的「站」拿掉
export function pickAreaName(names) {
  const ok = names.map(n => String(n || '').trim()).filter(n => /^[\p{Script=Han}・]{2,6}$/u.test(n));
  if (!ok.length) return '';
  const n = ok.reduce((a, b) => (b.length < a.length ? b : a));
  return n.length > 2 ? n.replace(/站$/, '') : n;
}
