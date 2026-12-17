// 一天的時間軸：行程照原本順序，班機、其他交通、入住退房依時間插進去；
// 沒填時間的站，用前一站的時間加停留多久推算大約幾點到
import { distanceKm } from './places.js';

export const toMin = hm => { const m = /^(\d{1,2}):(\d{2})/.exec(hm || ''); return m ? +m[1] * 60 + +m[2] : null; };
export const hmOf = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const has = (text, s) => !!s && text.includes(String(s).toLowerCase());

// 沒填停留多久時，依類型抓一個時間來推算下一站幾點到（交通、住宿不停留）
export const DEFAULT_STAY = { attraction: 90, restaurant: 60, cafe: 60, shopping: 60, other: 60, transport: 0, stay: 0 };
// 班機落地後抓多久出關、拿行李、到市區
export const LAND_MIN = 90;
// 退房日搭機：建議起飛前多久到機場、從飯店到機場路上抓多久
export const AIRPORT_BEFORE = 150;
export const AIRPORT_TRAVEL = 60;

// 住宿的位置：行程裡排過的同名住宿（自己加的、或從 Google 加的）；只有一間住宿時，行程裡唯一的住宿就是它
const bare = s => String(s || '').toLowerCase().replace(/[\s・·\-–—()（）]/g, '');
function stayPlace(s, spots, one) {
  const n = bare(s.name);
  const hit = n && spots.find(p => { const t = bare(p.title); return t && (t.includes(n) || n.includes(t)); });
  return hit || (one && spots.length === 1 ? spots[0] : null);
}

// 交通住宿分頁的資料 → 這一天的事件；行程裡已經自己記過的（備註寫了班次、或已有住宿行程）就不重複
// 住在同一間的日子，頭尾自動加「從飯店出發」「回到飯店」；那天第一站或最後一站已經是住宿就不加
// spots：整趟行程裡有位置的住宿站，用來推算幾點回到飯店
export function dayEvents(date, { flights = [], transits = [], stays = [] }, items = [], spots = []) {
  if (!date) return [];
  const text = items.map(it => `${it.title} ${it.note}`).join(' ').toLowerCase();
  const ev = [];
  // 使用者拖曳過的位置：值是排在哪一列後面（某一站的 id，或另一列可拖的班機、住宿列 ev:…），'' 是最前面；
  // 那一列不在這天就照預設（dflt）
  const spot = (a, dflt) => (a === '' ? { pos: 'start' } : a && (items.some(it => it.id === a) || a.startsWith('ev:')) ? { pos: 'after', after: a, dflt } : null);
  const move = (kind, r, title, no) => {
    const dep = r.dep?.slice(0, 10) === date, arr = r.arr?.slice(0, 10) === date;
    if ((!dep && !arr) || has(text, no)) return;
    const at = s => toMin(s.slice(11));
    // 班機落地當天，下一站從出關後開始算
    const land = kind === 'flight' && arr && at(r.arr) !== null;
    // 班機也能拖：位置記在班機的 flyAfter（以日期分，跨夜的班機兩天各自記）
    const fly = kind === 'flight' && !r.legacy ? { drag: `ev:fly:${r.id}:${date}`, ...(spot(r.flyAfter?.[date], {}) || {}) } : {};
    ev.push({ kind, id: r.id, ...fly, t: dep ? at(r.dep) : at(r.arr), end: arr ? at(r.arr) : null, departs: dep, ...(land ? { ready: at(r.arr) + LAND_MIN } : {}), title, sub: [no, dep ? `${r.dep.slice(11)} 出發` : '', arr ? `${r.arr.slice(11)} 抵達` : ''].filter(Boolean).join('・') });
  };
  // 機場、地點沒填寫「未填」（點了可以直接去補）
  flights.forEach(f => move('flight', f, `${f.from || '未填'} → ${f.to || '未填'}`, f.flightNo));
  transits.forEach(t => move('transit', t, `${t.from || '未填'} → ${t.to || '未填'}`, t.number || ''));
  const checked = items.some(it => /入住|check.?in/i.test(it.title || ''));
  const real = items.filter(it => it.kind !== 'area' && !it.backupOf);
  const firstStay = real[0]?.type === 'stay', lastStay = real.length > 0 && real[real.length - 1].type === 'stay';
  // 退房日當天起飛的班機：退房、出發去機場、班機都排在最後，出發時間＝起飛前 2 小時 30 分再往前抓路上 1 小時
  const fly = ev.find(e => e.kind === 'flight' && e.departs && e.t !== null);
  const leave = stays.some(s => s.checkOutDate === date) && fly && fly.t - AIRPORT_BEFORE - AIRPORT_TRAVEL >= 0 ? fly.t - AIRPORT_BEFORE - AIRPORT_TRAVEL : null;
  if (leave !== null && !fly.pos) fly.pos = 'end';
  if (leave !== null && fly.after) fly.dflt = { pos: 'end' };
  // 退房、入住記在住宿的 outAfter、inAfter；從飯店出發、回到飯店每天不同，記在 fromAfter、backAfter（以日期分）
  stays.forEach(s => {
    const place = stayPlace(s, spots, stays.length === 1);
    const drag = k => (s.legacy ? {} : { drag: `ev:${k}:${s.id}${k === 'from' || k === 'back' ? ':' + date : ''}` });
    const from = () => ({ kind: 'home', id: s.id, ...(spot(s.fromAfter?.[date], { pos: 'start' }) || { pos: 'start' }), ...drag('from'), title: `從 ${s.name} 出發`, place });
    const back = () => ({ kind: 'home', id: s.id, ...(spot(s.backAfter?.[date], { pos: 'end' }) || { pos: 'end' }), ...drag('back'), title: `回到 ${s.name}`, place });
    if (s.checkOutDate === date) {
      // 退房日：退房排在當天最前面（第一站從飯店算起）；當天要搭機時改成第一站前面「從飯店出發」，退房和出發去機場一起排最後
      const out = !has(text, '退房');
      const def = leave !== null ? { pos: 'end', t: leave, est: true } : { pos: 'start' };
      const at = spot(s.outAfter, def) || def;
      if (real.length && !firstStay && s.checkInDate < date && (!out || at.pos !== 'start')) ev.push(from());
      if (out) ev.push({ kind: 'out', id: s.id, ...at, ...drag('out'), title: `退房・${s.name}`, place });
    }
    // 抵達日：下飛機後先「入住」（放行李），晚上最後「回到飯店」；沒搭飛機（例如換飯店）入住排最後
    // 行程裡已經有寫「入住」的站就不再加入住
    if (s.checkInDate === date) {
      const land = ev.find(e => e.kind === 'flight' && e.end !== null);
      // 抵達班機預設排當天最前面（不照起降時間排，免得下午落地的班機被排到景點後面）；拖過就照使用者排的
      if (land?.after) land.dflt = { pos: 'start' };
      else if (land && !land.pos) land.pos = 'start';
      const def = land ? { pos: 'land', land: land.id } : { pos: 'end' };
      if (!checked && (land || !lastStay)) ev.push({ kind: 'in', id: s.id, ...(spot(s.inAfter, def) || def), ...drag('in'), title: `入住・${s.name}`, place });
      if (real.length && !lastStay && (checked || land)) ev.push(back());
    }
    if (real.length && s.checkInDate < date && date < s.checkOutDate) { // 還沒排行程的日子不加
      if (!firstStay) ev.push(from());
      if (!lastStay) ev.push(back());
    }
  });
  if (leave !== null) ev.push({ kind: 'airport', id: 'airport:' + fly.id, pos: 'end', t: leave, title: '出發去機場', est: true });
  // 排在另一列後面、但那一列這天沒有（例如班機刪了）：回到預設位置
  const ids = new Set(ev.map(e => e.drag).filter(Boolean));
  ev.forEach(e => {
    if (e.pos === 'after' && e.after.startsWith('ev:') && !ids.has(e.after)) { delete e.pos; delete e.after; Object.assign(e, e.dflt); }
    delete e.dflt;
  });
  return ev;
}

// 站與站的交通：兩站都有座標才算；1 公里內走路，其他搭大眾運輸
const hasXY = p => Number.isFinite(p?.lat) && Number.isFinite(p?.lng);
export function legOf(a, b) {
  if (!hasXY(a) || !hasXY(b)) return null;
  const mode = distanceKm(a, b) < 1 ? 'WALKING' : 'TRANSIT';
  return { mode, key: [a.lat, a.lng, b.lat, b.lng].map(v => v.toFixed(5)).join(',') + ',' + mode };
}

// 沒查到交通時間時的粗估：1 公里內走路（每公里 15 分），其他搭車（等車 15 分＋每公里 3 分），以 5 分為單位
export function roughMin(a, b) {
  const km = distanceKm(a, b);
  const m = km < 1 ? km * 15 : 15 + km * 3;
  return Math.max(5, Math.ceil(m / 5) * 5);
}

// 合併行程與事件，算出每一列的時間 at（est＝推算的）、late＝前面排太滿趕不上這站填的時間
// legs：交通時間（分鐘）的快取，key 見 legOf；有的話推算時間會加上路上的時間，r.leg 是這站和上一站之間的交通
export function buildDay(items, events, legs = new Map()) {
  const rows = items.map(it => ({ kind: 'item', it, fixed: toMin(it.time) }));
  const anyTime = rows.some(r => r.fixed !== null);
  const timeOf = r => (r.kind === 'item' ? r.fixed : r.t);
  events.filter(e => !e.pos && e.t !== null).sort((a, b) => a.t - b.t).forEach(e => {
    // 放在最後一個時間比它早的列後面；行程都沒填時間時，中午前出發的放最前面、之後的放最後
    let i = 0;
    rows.forEach((r, k) => { if (timeOf(r) !== null && timeOf(r) <= e.t) i = k + 1; });
    if (!anyTime && e.t >= 720) i = rows.length;
    rows.splice(i, 0, { ...e });
  });
  // 班機保留起降時間，其他排進來的列（退房、入住、從飯店出發）不顯示時間
  const keep = e => (e.kind === 'flight' ? { ...e } : { ...e, t: null });
  rows.unshift(...events.filter(e => e.pos === 'start').map(keep));
  // 排在最後的：有時間的（退房、出發去機場、班機）照時間排，沒時間的照原本順序
  const last = events.filter(e => e.pos === 'end').map(e => ({ ...e, t: e.t ?? null }));
  rows.push(...last.map((e, i) => [e, i]).sort((a, b) => (a[0].t ?? Infinity) - (b[0].t ?? Infinity) || a[1] - b[1]).map(x => x[0]));
  // 抵達日的入住（緊接在落地的班機後面）、拖曳過的列（緊接在那一列後面）：
  // 前面那一列可能也是排進來的，一輪一輪放，直到放不下為止；剩下找不到的放最前面
  const key = r => (r.kind === 'item' ? r.it.id : r.drag);
  let wait = events.filter(e => e.pos === 'land' || e.pos === 'after');
  while (wait.length) {
    const rest = wait.filter(e => {
      const k = rows.findIndex(r => (e.pos === 'land' ? r.kind === 'flight' && r.id === e.land : key(r) === e.after));
      if (k < 0) return true;
      let i = k + 1;
      while (rows[i] && rows[i].pos === e.pos && (e.pos === 'land' ? rows[i].land === e.land : rows[i].after === e.after)) i++;
      rows.splice(i, 0, keep(e));
      return false;
    });
    if (rest.length === wait.length) { rows.unshift(...rest.map(keep)); break; }
    wait = rest;
  }
  // 預估出關時間：land＝剛落地、還沒排下一站時；landed＝這天最近一班落地的
  // 接駁（其他交通）或落地後第一站填的時間比它早，就標 early（可以保留，只是提醒）
  let clock = null, prev = null, land = null, landed = null;
  for (const r of rows) {
    if (r.kind === 'item' && r.it.kind === 'area') {
      // 區域卡片不是實際的一站：顯示到這裡的推算時間，但不打斷前後兩站的交通與推算
      r.at = r.fixed ?? clock;
      r.est = r.fixed === null && r.at !== null;
    } else if (r.kind === 'item') {
      const leg = prev && legOf(prev, r.it);
      if (leg) r.leg = { ...leg, min: legs.get(leg.key) ?? null, from: prev };
      // 「有空再去」又沒填時間：顯示大約幾點到，但不算進後面的推算（去不去還不一定）
      if (r.it.priority === 'optional' && r.fixed === null) {
        r.at = clock !== null ? clock + (r.leg?.min ?? 0) : null;
        r.est = r.at !== null;
        r.skip = true;
        continue;
      }
      if (clock !== null && r.leg?.min != null) clock += r.leg.min;
      prev = r.it;
      r.at = r.fixed ?? clock;
      r.est = r.fixed === null && r.at !== null;
      r.late = r.fixed !== null && clock !== null && clock > r.fixed;
      if (r.late && land !== null) { r.late = false; r.early = land; }
      land = null;
      // 沒填停留多久就依類型抓時間；住宿、交通不停留，時間接著往下算
      const st = r.it.stay || DEFAULT_STAY[r.it.type] || 0;
      clock = r.at !== null ? r.at + st : null;
    } else if ((r.pos === 'after' || r.pos === 'land') && r.kind !== 'flight') {
      // 排在兩站中間的退房、入住：不推算時間；下一站的交通從飯店算起（飯店有位置時）
      r.at = null;
      if (hasXY(r.place)) prev = r.place;
    } else if (r.pos === 'end' && (r.kind === 'home' || r.kind === 'in')) {
      // 回到飯店、入住：不推算幾點到（自由行用不到），只排在最後
      r.at = null;
    } else {
      r.at = r.t ?? null;
      if (r.kind === 'transit' && landed !== null && r.at !== null && r.at < landed) r.early = landed;
      land = r.ready ?? null;
      if (r.ready != null) landed = r.ready;
      clock = r.ready ?? r.end ?? null;
      // 從飯店出發：第一站的交通從飯店算起
      prev = r.pos === 'start' && hasXY(r.place) ? r.place : null;
    }
  }
  return rows;
}

// 「現在」要畫在第幾列之前：最後一個時間已過的列的下一列；這天沒有任何時間時回傳 -1
export function nowIndex(rows, now) {
  if (!rows.some(r => r.at !== null)) return -1;
  let i = 0;
  rows.forEach((r, k) => { if (r.at !== null && r.at <= now) i = k + 1; });
  return i;
}
