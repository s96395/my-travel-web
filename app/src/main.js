// 進入點：讀取設定、登入狀態、監看資料、畫面切換與事件
import './styles/app.css';
import { registerSW } from 'virtual:pwa-register';
import { initFirebase, mapsKey } from './firebase.js';
import { watchUser, signIn, logOut, nicknameOf, exposeTestSignIn, confirmIdentity, removeAccount } from './auth.js';
import { watchMyTrips, watchExpenses, createTrip, upgradeShareKeys, newShareKey } from './data/trips.js';
import { addSampleTrips } from './data/sample.js';
import { viewTrip, countdown } from './lib/trips.js';
import { $, esc, store, toast, closeSheet, sheetOpen, ICON } from './ui/dom.js';
import { renderHome } from './views/home.js';
import { todayString } from './lib/dates.js';
import { renderLogin, loginErrorText, inAppName } from './views/login.js';
import { renderTrip, tabButtons, cropSheet, dlSheet, coverSheet } from './views/trip.js';
import { sceneUrl } from './ui/scene.js';
import { quickTimeSheet, readQuickTime, itemMenuSheet, itemFormSheet, localLang, readItemForm, importSheet, mapData, areaSheet, areaMoveSheet, areaDistSheet, daySheet, driverData, driverSheet, driverText, addDay, hotelOf } from './views/plan.js';
import { parseSavedList, findCoords, coordsFromUrl, clusterNear, farOff, stayCached, pruneStayCache, distanceKm } from './lib/places.js';
import { watchItinerary, addItem, updateItem, deleteItem, restoreItem, saveMoves } from './data/itinerary.js';
import { normalizeItem, planMove, stepTarget, planAreaMove, nextOrder, itemsOfDay, isMapLink, onMap, geoKey, sameName, afterArea, bestSpot, centerOf, placeUrl } from './lib/itinerary.js';
import { legOf } from './lib/timeline.js';
import { maskTime, normTime, joinDateTime } from './lib/time24.js';
import { initDrag } from './ui/drag.js';
import { watchRecords, addRecord, updateRecord, deleteRecord, restoreRecord } from './data/records.js';
import { ticketFormSheet, readTicketForm, ticketSheet } from './views/move.js';
import { allFlights, allStays, flightFormSheet, stayFormSheet, transitFormSheet, readTransitForm, readFlightForm, readStayForm, updateDuration, updateNights, fillAirport, legDefaultDate } from './views/move.js';
import { missingTemplate, missingPack } from './lib/todos.js';
import { renderExpSheet, expDraft, draftFields, draftCheck, shareList, depositSheet, ctxOf, canEdit as canEditRecord, mateCheckSheet, mateShares } from './views/expense.js';
import { saveExpense, updateTrip, setRepaid } from './data/expenses.js';
import { TWD, getRate } from './lib/fx.js';
import { equalSplit, amountOf } from './lib/expenses.js';
import { diveFormSheet, readDiveForm, totalTanks, tanksByPerson } from './views/dive.js';
import { renderMore, personSheet, confirmSheet, delTripSheet, inviteUrl, shareUrl, companionsOf, quickSheet, copyTripSheet, copyEndText, tripTextSheet } from './views/more.js';
import { readCopySource, copyTrip } from './data/copy.js';
import { renderJoin } from './views/join.js';
import { addParticipant, patchParticipants, removeMember, kickMember, updateTripInfo, userName, readJoinTrip, joinAsMember, sharesNow, bindParticipant, deleteTripAll, deleteAccountData, addCompanion, bindCompanion } from './data/people.js';
import { moveUp, boundTo, isMember, memberUids, cleanName } from './lib/people.js';
import { perPerson } from './lib/expenses.js';
import { participantsOf } from './lib/trips.js';
import { buildIcs } from './lib/ics.js';
import { buildTripText } from './lib/tripText.js';
import { UPDATES } from './data/updates.js';
import { accountSheet, updatesSheet, installSheet, privacySheet, delAccountSheet, newTripSheet, readTripForm, isAdminOf, loadAdminStats, adminSheet } from './views/sheets.js';
import { downloadTrip, listOffline, removeOffline, saveAccount, readAccount, clearOffline } from './data/offline.js';
import { shrinkImage, loadCover, saveCover } from './data/cover.js';
import { buildShare, publishShare, closeShare, loadShare } from './data/share.js';
import { renderShare } from './views/share.js';

const WIDE = window.matchMedia('(min-width: 1000px)');
const STANDALONE = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// 手機或平板（iPad 新版會假裝成 Mac，用觸控點數分辨）；只有手機瀏覽器才自動提示加到主畫面
const UA = navigator.userAgent;
const IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const MOBILE = IOS || /Android/.test(UA);
// 按「不用了」記下時間，30 天內不再提示；舊版記的是 '1'（永久不提示），改成從現在起算 30 天
if (store.get('hideInstall') === '1') store.set('hideInstall', String(Date.now()));
const INSTALL_QUIET = 30 * 864e5;

// 外觀：跟著系統、淺色或深色，記在這台裝置上
const applyTheme = v => { if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; };
applyTheme(store.get('theme') || '');
function setTheme(v) {
  S.theme = v; store.set('theme', v); applyTheme(v);
  document.querySelectorAll('[data-act="theme"]').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v));
}

const S = {
  env: '', user: null, nickname: '', ready: false,
  trips: [], expenses: new Map(), loadingTrips: true,
  view: 'home', tripId: null,
  tab: 'plan', days: {}, pday: 1, items: [], loadingItems: false, openIt: '', live: null,
  flightDocs: [], stayDocs: [], transitDocs: [], ticketDocs: [], tkImg: '', loadingMove: false, reveal: {},
  todoDocs: [], packDocs: [], packOpen: {}, todoSeg: 'todo', loadingTodo: false,
  diveDocs: [], loadingDive: false,
  depositDocs: [], expSeg: 'list', expFilter: 'all', draft: null,
  q: '', filter: '全部', years: {}, stats: {},
  wide: WIDE.matches, offline: !navigator.onLine, standalone: STANDALONE,
  hideInstall: Date.now() - (Number(store.get('hideInstall')) || 0) < INSTALL_QUIET,
  canInstall: false, // Android Chrome 送來可以一鍵安裝的通知後才是 true
  visits: (Number(store.get('visits')) || 0) + 1, // 第幾次打開，第二次起才提示加到主畫面
  wishDocs: [], stayGeo: {}, mside: 'plan', // 收藏（匯入的 Google 地圖收藏）；手機版看行程還是收藏
  wishOpen: false, // 電腦版收藏蓋在地圖上，平常收著
  wq: '', wstat: '', wlist: '', wopen: new Set(), // 收藏的搜尋、未安排／已安排、匯入清單篩選，與展開中的區域
  wbox: null, wboxList: '', // 搜尋此區域：按下時的地圖範圍；收藏只列範圍內（'in'）或沒有位置的（'noxy'）
  side: store.get('side') === 'list' ? 'list' : 'map', mapFocus: '', mapArea: '', areaOpen: {}, // 電腦版右半邊在看地圖或清單、地圖正在看哪個地點、只看哪個區域、哪些區域卡片展開
  here: null, hours: new Map(), hoursAt: {}, hoursBusy: '', // 附近模式：目前位置、地點 id → 現在有沒有營業
  signingIn: false, loginError: '', busy: false,
  userNames: {}, join: null,
  theme: store.get('theme') || '', // 外觀：''＝跟著系統
  mealHint: store.get('mealHint') !== 'off', // 某天還沒排早餐、午餐、晚餐時提醒，可以在快速選單關掉
  covers: {}, crop: null, // covers：旅程 id → 封面照；crop：正在調整的封面
  dl: {}, dlBusy: null, localOnly: false, // dl：下載過的旅程 id → 下載時間；localOnly：沒網路開啟，只讀手機上下載的資料
};
store.set('visits', String(S.visits));
// Android Chrome：先把安裝通知留著，等使用者按「安裝」再跳出系統的安裝視窗
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; S.canInstall = true; if (S.ready) render(); });
addEventListener('appinstalled', () => { installEvt = null; S.canInstall = false; S.standalone = true; if (S.ready) render(); });
let local = new Map(); // 沒網路開啟時，下載的旅程 id → 整份資料

let stopTrips = null;
const expenseWatch = new Map(); // tripId → 取消監看函式
const retries = new Map();
let itin = { tripId: null, stops: [], tries: 0 }; // 目前開著的旅程資料監看

/* ---------- 畫面 ---------- */
// 電腦版資訊卡（views/plan.js infoCard）：開卡前記下左欄捲到哪裡，關卡時捲回去；地圖範圍由 ui/map.js 還原
let cardBack = null;
function openCard(c) {
  if (S.offline) return;
  // 晚到的 Google 詳細資料：卡片已關或換成別的地點，就不用了
  if (c.p?.more && (S.card?.kind !== 'place' || S.card.p?.pid !== c.p.pid || S.card.p?.title !== c.p.title)) return;
  if (!S.card) cardBack = { top: $('.two > .day, .msheet .mbody')?.scrollTop || 0 };
  const t = curTrip(), it = c.kind === 'day' ? findItem(c.id) : null;
  S.card = { ...c, tid: S.tripId, canDel: !!(t && it && canDelRecord(t, it)) };
  render();
}
function closeCard() {
  if (!S.card) return;
  S.card = null; S.mapFocus = '';
  render();
  const el = $('.two > .day, .msheet .mbody');
  if (el && cardBack) el.scrollTop = cardBack.top;
  cardBack = null;
  import('./ui/map.js').then(m => m.closeCard()).catch(console.error);
}
// 卡片上的地點被刪掉、換了旅程或分頁、改成手機版時，卡片直接收掉
function cardGone() {
  const c = S.card;
  if (!c) return false;
  return c.tid !== S.tripId || S.view !== 'trip' || S.tab !== 'plan' || S.offline
    || (c.kind === 'day' && !findItem(c.id)) || (c.kind === 'wish' && !S.wishDocs.some(p => p.id === c.id));
}

function render() {
  if (cardGone()) { S.card = null; cardBack = null; import('./ui/map.js').then(m => m.closeCard()).catch(console.error); }
  const device = $('#device');
  device.classList.toggle('wide', S.wide);
  const active = document.activeElement;
  const keepQ = ['q', 'wq'].includes(active?.id) ? [active.id, active.selectionStart, active.selectionEnd] : null;
  let html;
  if (!S.ready) html = '<div class="boot"><div class="brand">沈迷旅行</div><div class="spin" aria-hidden="true"></div><p>載入中…</p></div>';
  else if (S.view === 'join') { maybeLoadJoin(); html = renderJoin(S); }
  // 唯讀分享頁不用登入
  else if (S.view === 'share') { maybeLoadShare(); html = renderShare(S); }
  else if (!S.user) html = renderLogin(S);
  else html = S.view === 'trip' ? renderTrip(S) : renderHome(S);
  if (S.view === 'trip' && S.tab === 'more' && !S.localOnly) loadNames();
  syncItineraryWatch();
  // 電腦版三欄的行程欄、收藏欄各自捲動，重畫後要停在原位（換天才回到最上面）
  const keep = ['.two > .day', '.wishover .wishpane', '.msheet .mbody'].map(s => { const el = $(s); return el && { s, top: el.scrollTop, day: el.id }; }).filter(Boolean);
  $('#scroller').innerHTML = html + envTag();
  for (const k of keep) { const el = $(k.s); if (el && el.id === k.day) el.scrollTop = k.top; }
  syncUndo();
  const trip = curTrip();
  $('#tabSlot').innerHTML = S.user && S.view === 'trip' && trip && !S.wide
    ? `<nav class="tabbar" aria-label="旅程分頁">${tabButtons(trip, S.tab)}</nav>` : '';
  $('#fabSlot').innerHTML = S.user && S.view === 'home' && !S.wide
    ? `<button type="button" class="fab" data-act="newTrip" ${S.offline ? 'disabled' : ''}>${ICON.plus}新增旅程</button>${installBar()}` : '';
  if (keepQ) { const q = document.getElementById(keepQ[0]); if (q) { q.focus(); q.setSelectionRange(keepQ[1], keepQ[2]); } }
  // 日期列重畫後會回到最左邊；天數多時把選到的那天捲到中間
  const pill = $('.dpill[aria-current="true"]');
  if (pill) { const row = pill.parentNode; row.scrollLeft += pill.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - pill.offsetWidth) / 2; }
  syncDayArrows();
  syncShareJump();
  // 地圖只在用到時才載入
  tourCheck();
  updateCheck();
  fetchLegs();
  fillAreas();
  if ($('#mapslot')) import('./ui/map.js').then(async m => { const t = curTrip(); if (!t) return; await m.syncMap(mapData(S, t), el => actions[el.dataset.act]?.(el), placeAct, openCard); exactCoords(m); }).catch(err => { console.error(err); toast('Google 地圖載入失敗，請稍後再試'); });
}

// 天數列兩邊的箭頭：左邊還有天數才出現 ‹，右邊還有才出現 ›
function syncDayArrows() {
  document.querySelectorAll('.dpwrap').forEach(w => {
    const row = w.querySelector('.dpills');
    if (!row) return;
    const [l, r] = w.querySelectorAll('.dparrow');
    l.hidden = row.scrollLeft <= 2;
    r.hidden = row.scrollLeft + row.clientWidth >= row.scrollWidth - 2;
  });
}
document.addEventListener('scroll', ev => { if (ev.target.classList?.contains('dpills')) syncDayArrows(); }, true);
window.addEventListener('resize', syncDayArrows);

// 分享頁：捲到哪一天，上方對應的按鈕就亮起來；按鈕多時把亮起的那顆捲到看得到的地方
function syncShareJump() {
  const bar = $('.shjump');
  if (!bar) return;
  const btns = [...bar.querySelectorAll('button')];
  // 某一天的開頭捲到畫面上方約四分之一處，就算看到那一天
  const top = bar.getBoundingClientRect().bottom, line = top + Math.max(24, (window.innerHeight - top) / 4);
  const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
  let cur = null;
  btns.forEach(b => { const sec = document.getElementById(`sh-${b.dataset.v}`); if (sec && sec.getBoundingClientRect().top <= line) cur = b; });
  if (atEnd) cur = btns[btns.length - 1];
  if (!cur || cur.getAttribute('aria-current') === 'true') return;
  btns.forEach(b => b.setAttribute('aria-current', String(b === cur)));
  bar.scrollTo({ left: cur.offsetLeft - (bar.clientWidth - cur.offsetWidth) / 2, behavior: 'smooth' });
}
window.addEventListener('scroll', syncShareJump, { passive: true });

// 收藏連結算出的座標只到大約哪一區，地圖載入後逐一查精確位置，查到就存起來（每個地點只查一次）
const tried = new Set();
let locating = false, placesOff = false;
// 住宿沒有存座標：打開旅程時請 Google 查位置，住宿的導航（韓國開 Naver）和給司機看（自動查韓文）才能和行程一樣
// 自己選過 Google 地點（gid）的用地點代碼查，來源記 'gid'；沒選的用名稱＋地址找，來源記 'auto'（不寫回資料庫，不動使用者的資料）
// 查到的結果暫存在這台裝置 25 天（Google 規定座標最多存 30 天），不再每次開網站都查；
// 用「旅程、住宿、名稱、地址、選的 Google 地點」當索引：名稱、地址或選的地點改了就是新的一筆，會重新查
const stayMemo = new Map();
const staySig = (tid, s) => `${tid}|${s.id}|${s.name}|${s.address}|${s.gid || ''}`;
const STAY_KEY = 'stayGeo';
const stayDisk = () => { try { return JSON.parse(store.get(STAY_KEY) || '{}') || {}; } catch { return {}; } };
function stayKeep(k, xy) {
  const all = stayDisk();
  all[k] = { xy, at: Date.now() };
  store.set(STAY_KEY, JSON.stringify(pruneStayCache(all)));
}
async function locateStays() {
  const t = curTrip();
  if (!t) return;
  const stays = allStays(S, t), disk = stayDisk();
  let hit = false;
  for (const s of stays) {
    const k = staySig(t.id, s);
    if (!stayMemo.has(k)) { const c = stayCached(disk[k]); if (c !== undefined) stayMemo.set(k, c); }
    const v = stayMemo.get(k);
    const want = v && v !== 'busy' ? v : undefined;
    if (S.stayGeo[s.id] !== want) { if (want) S.stayGeo[s.id] = want; else delete S.stayGeo[s.id]; hit = true; }
  }
  if (hit) render();
  if (!mapsKey || placesOff || S.offline) return;
  const todo = stays.filter(s => s.name && !stayMemo.has(staySig(t.id, s)));
  if (!todo.length) return;
  todo.forEach(s => stayMemo.set(staySig(t.id, s), 'busy'));
  // 用名稱找到的位置，離這趟任何一站都超過 300 公里（別的國家、同名分店）就不用，避免綁到錯的住宿；
  // 比的是最近的一站而不是整趟的中心，跨城市的旅程（例如東京＋沖繩）才不會被誤擋。還沒有任何一站有位置時不擋
  const pts = S.items.filter(it => it.exact && Number.isFinite(it.lat) && Number.isFinite(it.lng));
  const nearTrip = r => !pts.length || pts.some(it => distanceKm(it, r) < 300);
  const m = await import('./ui/map.js');
  for (const s of todo) {
    const addr = s.address && !isMapLink(s.address) ? s.address : '';
    const k = staySig(t.id, s);
    const r = await (s.gid ? m.locateById(s.gid) : m.locate({ title: [s.name, addr || t.city].filter(Boolean).join(' ') })).catch(() => null);
    if (r === 'off') { placesOff = true; todo.forEach(x => stayMemo.delete(staySig(t.id, x))); break; }
    const v = r && (s.gid || nearTrip(r)) ? { ...r, geoSrc: s.gid ? 'gid' : 'auto' } : null;
    stayMemo.set(k, v);
    stayKeep(k, v);
  }
  // 查完再對一次：期間換了旅程或改了住宿，只套用名稱地址還一樣的
  if (S.tripId === t.id) locateStays();
}
const RENEW_MS = 25 * 86400000;
async function exactCoords(m) {
  if (locating || placesOff || S.offline || !S.tripId) return;
  // 已經結束的旅程不自動查（使用者 11/13 決定）：每天清理掉座標後地圖上沒有針，清單和時間軸照常，地點代碼保留
  const end = curTrip()?.end;
  if (end && end < new Date().toLocaleDateString('sv')) return;
  // 離整趟旅程其他地點太遠的（連結換算錯），用旅程中心＋名稱＋城市重查一次
  const far = farOff([...S.wishDocs, ...S.items]);
  // 有地點代碼的交給下面的到期重查，用代碼查比較準
  const rough = x => !x.exact && !x.placeId && Number.isFinite(x.lat) && !tried.has(x.id) && !far.has(x.id);
  // 自己打的行程（沒從收藏加、沒貼連結）沒有座標，地圖上就沒有針、對不起來：用名稱或地址、城市請 Google 查，
  // 靠近這趟旅程其他地點的才用；先查正在看的那天
  const mid = list => { const xy = list.filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng) && !far.has(x.id)); return xy.length ? { lat: xy.reduce((a, x) => a + x.lat, 0) / xy.length, lng: xy.reduce((a, x) => a + x.lng, 0) / xy.length } : null; };
  const near = d => mid(itemsOfDay(S.items, d)) || mid([...S.items, ...S.wishDocs]) || {};
  const city = curTrip()?.city || '';
  const bare = S.items.filter(it => it.day && !it.placeId && !Number.isFinite(it.lat) && geoKey(it) && !tried.has(it.id + '|' + geoKey(it))).sort((a, b) => (b.day === S.pday) - (a.day === S.pday));
  // 沒填地址、收藏裡有同名地點的，直接用它的座標（不必再查）；其餘才請 Google 查，類型是交通、其他又沒填地址的不查
  const same = it => !it.address && S.wishDocs.find(p => p.exact && !far.has(p.id) && sameName(p.title, it.title)); // 自己填了地址的照地址查，不拿同名地點的座標
  for (const it of bare.filter(same)) {
    tried.add(it.id + '|' + geoKey(it));
    const p = same(it);
    // 借用的座標沿用原本的地點代碼和查詢時間，到期時一起重查
    updateItem(S.tripId, it.id, { lat: p.lat, lng: p.lng, exact: true, placeId: p.placeId || '', geoAt: p.geoAt || 0, geoq: geoKey(it) }, S.user, S.nickname).catch(console.error);
  }
  const again = x => far.has(x.id) && !tried.has('far:' + x.id);
  const fix = (x, save) => ({ id: 'far:' + x.id, title: [x.title, city].filter(Boolean).join(' '), ...far.center, maxKm: 500, own: { lat: x.lat, lng: x.lng }, save });
  // 要重查的：精確座標超過 25 天（或舊資料沒有查詢時間）；或有地點代碼但精確座標已被每天清理清掉
  const old = x => !far.has(x.id) && !tried.has('old:' + x.id) && (x.exact && Number.isFinite(x.lat) ? !(Date.now() - (x.geoAt || 0) < RENEW_MS) : !!x.placeId && !x.exact);
  // 排隊等重查時有人改了地點（座標或代碼變了），就不寫回，免得舊地點蓋掉新選的
  const same0 = (x, now) => now && now.lat === x.lat && now.lng === x.lng && (now.placeId || '') === (x.placeId || '');
  const renew = (x, save) => ({ id: 'old:' + x.id, pid: x.placeId || '', title: x.title, lat: x.lat, lng: x.lng, maxKm: 2, save: c => (same0(x, [...S.items, ...S.wishDocs].find(y => y.id === x.id)) ? save(c) : Promise.resolve()) });
  const todo = [
    ...S.wishDocs.filter(again).map(p => fix(p, c => updateRecord(S.tripId, 'wishlist', p.id, c, S.user, S.nickname))),
    ...S.items.filter(again).map(it => fix(it, c => updateItem(S.tripId, it.id, c, S.user, S.nickname))),
    ...S.wishDocs.filter(rough).map(p => ({ ...p, save: c => updateRecord(S.tripId, 'wishlist', p.id, c, S.user, S.nickname) })),
    ...S.items.filter(it => rough(it) && coordsFromUrl(it.address)).map(it => ({ ...it, save: c => updateItem(S.tripId, it.id, c, S.user, S.nickname) })),
    // 查到超過 25 天（或舊資料沒有查詢時間）的精確座標：有地點代碼就用代碼重查，沒有就用名稱在原本位置附近查，順便補代碼
    // （Google 規定座標最多存 30 天，提早幾天重查，避免被每天的清理先清掉）
    ...[...S.wishDocs.filter(old).map(p => renew(p, c => updateRecord(S.tripId, 'wishlist', p.id, c, S.user, S.nickname))),
      ...S.items.filter(old).map(it => renew(it, c => updateItem(S.tripId, it.id, c, S.user, S.nickname)))],
    ...bare.filter(it => onMap(it) && !same(it)).map(it => ({ id: it.id + '|' + geoKey(it), title: [geoKey(it), city].filter(Boolean).join(' '), ...near(it.day), save: c => updateItem(S.tripId, it.id, { ...c, geoq: geoKey(it) }, S.user, S.nickname) })),
  ];
  if (!todo.length) return;
  locating = true;
  try {
    for (const p of todo) {
      tried.add(p.id);
      // 有地點代碼先用代碼查；代碼失效時改用名稱查
      const byId = p.pid ? await m.locateById(p.pid) : null;
      // 代碼查不到又沒有原本位置可以對照時不改用名稱查，免得查到別處的同名地點
      const xy = byId === 'off' ? 'off' : byId || (p.pid && !Number.isFinite(p.lat) ? null : await m.locate(p));
      if (xy === 'off') { placesOff = true; toast('要在 Google Cloud 啟用 Places API (New)，地圖上的位置才會準'); break; }
      if (xy) await p.save({ ...xy, exact: true, geoAt: Date.now() }).catch(console.error);
    }
  } finally { locating = false; }
}

// 站與站的交通時間：看行程時查這天還沒查過的，記在這台裝置（同樣兩點、同樣方式只查一次）
// 行程裡沒有區域、但有座標的點（例如從地圖直接加的），照地址補上所在的區；每個點只補一次
const areaTried = new Set();
function fillAreas() {
  if (S.offline || !S.tripId || S.view !== 'trip') return;
  for (const it of S.items) {
    if (it.area || !it.day || it.kind === 'area' || ['transport', 'stay'].includes(it.type) || !Number.isFinite(it.lat) || areaTried.has(it.id)) continue;
    areaTried.add(it.id);
    const tid = S.tripId;
    // 查區名期間有人自己填了區域，就不蓋掉
    districtArea(it).then(area => { if (area && tid === S.tripId && !findItem(it.id)?.area) return updateItem(tid, it.id, { area }, S.user, S.nickname); }).catch(console.error);
  }
}

// Google 回額度用完時（map.js 發 gquota）提示一次，1 分鐘內不重複
let quotaAt = 0, quotaHit = 0;
window.addEventListener('gquota', () => {
  quotaHit = Date.now();
  if (Date.now() - quotaAt < 60000) return;
  quotaAt = Date.now();
  toast('Google 地點查詢暫時達到使用上限，請稍後再試。行程、記帳和自己輸入地點都照常可以用。');
});

// 附近模式：按「查營業中」時，才查這個區域裡還沒逛過、有座標的地點現在有沒有營業；不會自動定時重查
// 同一區 2 分鐘內不重查；查詢時間記在 S.hoursAt（「旅程|區域」→ 時間，不同旅程的同名區域分開算），畫面上顯示最近一次查詢時間；S.hoursBusy 是正在查的「旅程|區域」
let hoursOff = false;
async function fetchHours(area) {
  if (S.hoursBusy || !area || !S.here || !mapsKey || S.offline) return;
  if (hoursOff) { toast('Google 地點服務目前無法使用，查不到營業狀態'); return; }
  const k = `${S.tripId}|${area}`;
  if (Date.now() - (S.hoursAt[k] || 0) < 120000) { toast('剛查過，2 分鐘後再更新'); return; }
  const todo = S.wishDocs.filter(p => p.area === area && !p.visited && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!todo.length) return;
  S.hoursBusy = k; render();
  const t0 = Date.now();
  try {
    const m = await import('./ui/map.js');
    for (const p of todo) {
      const v = await m.openNow(p);
      if (quotaHit >= t0) break; // 額度用完：後面的也查不到，先停；不記查詢時間，之後可以再按
      if (v === 'off') { hoursOff = true; toast('Google 地點服務目前無法使用，查不到營業狀態'); break; }
      S.hours.set(p.id, v);
    }
    if (!hoursOff && quotaHit < t0) S.hoursAt[k] = Date.now();
  } catch (err) { console.error(err); } finally { S.hoursBusy = ''; }
  render();
}

const legTried = new Set();
let legsBusy = false, legsOff = false;
// 站與站的交通時間：使用者目前不需要（2026-11-11），先關掉，也不再跳 Routes API 提示
const LEGS_ON = false;
S.legs = !LEGS_ON ? new Map() : (() => { try { return new Map(Object.entries(JSON.parse(store.get('legs') || '{}'))); } catch { return new Map(); } })();
async function fetchLegs() {
  if (!LEGS_ON || legsBusy || legsOff || !mapsKey || S.offline || S.view !== 'trip' || S.tab !== 'plan') return;
  const its = itemsOfDay(S.items, S.pday).filter(it => it.kind !== 'area'); // 區域卡片不是實際的一站，交通算前後兩站
  const todo = its.slice(1).map((b, i) => ({ a: its[i], b, leg: legOf(its[i], b) })).filter(x => x.leg && !S.legs.has(x.leg.key) && !legTried.has(x.leg.key));
  if (!todo.length) return;
  legsBusy = true;
  try {
    const m = await import('./ui/map.js');
    for (const { a, b, leg } of todo) {
      legTried.add(leg.key);
      const min = await m.travelMin(a, b, leg.mode);
      if (min === 'off') { legsOff = true; toast('要在 Google Cloud 啟用 Routes API，才看得到站與站的交通時間'); break; }
      if (min) S.legs.set(leg.key, min);
    }
    store.set('legs', JSON.stringify(Object.fromEntries([...S.legs].slice(-300))));
  } catch (err) { console.error(err); } finally { legsBusy = false; }
  render();
}

// 操作導覽：只給新使用者，正式環境第一次看到首頁、第一次打開旅程時各出現一次；之後可以在帳號選單或「更多」重看
// 「看過了」記在這台裝置，換瀏覽器、從主畫面開或清掉資料就記不得，所以另外用旅程數判斷：
// 首頁要還沒有旅程才自動出現，旅程頁要只有一趟（剛建立第一趟）
let tour = null; // 用到時才載入 ui/tour.js
let tourNext = false; // 從首頁導覽按「看旅程頁說明」：旅程打開、資料載好後接著播旅程頁導覽
function tourCheck() {
  if (tour?.touring()) { tour.refreshTour(); return; }
  if (tourNext) {
    if (S.view !== 'trip') { if (S.view !== 'home') tourNext = false; return; }
    if (!curTrip() || S.loadingItems || sheetOpen()) return;
    tourNext = false; store.set('tourTrip', '1'); actions.tourTrip(); return; // 先切回行程分頁再播
  }
  // 測試環境每個預覽網址都記不到看過了，不自動跳出，要看從帳號選單重看
  if (S.env !== 'production' || !S.user || S.localOnly || S.offline || sheetOpen() || S.loadingTrips) return;
  const which = S.view === 'home' && !S.trips.length ? 'Home'
    : S.view === 'trip' && S.trips.length === 1 && curTrip() && S.tab === 'plan' && !S.loadingItems ? 'Trip' : '';
  if (!which || store.get('tour' + which) === '1') return;
  store.set('tour' + which, '1');
  startTour(which);
}
// 更新說明：有新的一筆時，舊使用者（已經有旅程）打開網站跳出一次；新使用者直接記成看過，先看操作導覽
function updateCheck() {
  const id = UPDATES[0]?.id;
  if (!id || store.get('seenUpdate') === id) return;
  if (!S.user || S.localOnly || S.loadingTrips || sheetOpen() || tour?.touring() || tourNext) return;
  // 只有一趟旅程時，打開旅程可能正要播旅程頁導覽，等回到首頁再跳
  if (S.view !== 'home' && !(S.view === 'trip' && S.trips.length > 1)) return;
  store.set('seenUpdate', id);
  if (S.trips.length) updatesSheet(true);
}
// 首頁導覽接旅程頁時打開哪一趟：旅行中 → 最近要出發 → 最近回國，已封存的不選
function tourTripPick() {
  const today = todayString();
  const list = S.trips.filter(t => t.status !== '已封存');
  const pool = list.length ? list : S.trips;
  return pool.find(t => t.start && t.start <= today && today <= (t.end || t.start))
    || pool.filter(t => t.start > today).sort((a, b) => a.start.localeCompare(b.start))[0]
    || [...pool].sort((a, b) => (b.end || b.start || '').localeCompare(a.end || a.start || ''))[0];
}
function startTour(which) {
  import('./ui/tour.js').then(m => {
    tour = m;
    // 等畫面排好再框按鈕
    setTimeout(() => (which === 'Home' ? m.homeTour(S.wide, !S.trips.length) : m.tripTour(S.wide)), 300);
  }).catch(err => console.error(err));
}

// 首頁底部的加到主畫面提示：手機瀏覽器、還沒加過、建好第一趟旅程或第二次來才出現
function installBar() {
  if (!MOBILE || S.standalone || S.hideInstall || S.offline || (S.visits < 2 && !S.trips.length)) return '';
  const side = 'max(16px,calc(50% - var(--appw)/2 + 16px))';
  return `<div class="install" role="note" style="position:fixed;left:${side};right:${side};bottom:calc(80px + env(safe-area-inset-bottom,0px));z-index:6;box-shadow:var(--sh-pop)">${ICON.phone}<span class="grow">加到手機主畫面，像 App 一樣開啟</span>${S.canInstall && !inAppName()
    ? '<button type="button" class="linkbtn" data-act="installNow">安裝</button>'
    : '<button type="button" class="linkbtn" data-act="install">怎麼加</button>'}<button type="button" class="x" data-act="hideInstall" aria-label="不用了">×</button></div>`;
}

function envTag() {
  if (!S.env || S.env === 'production') return '';
  return `<div class="envtag">${S.env === 'emulator' ? '本機模擬環境' : '測試環境'}</div>`;
}

function fatal(msg) {
  $('#scroller').innerHTML = `<div class="boot"><div class="brand">沈迷旅行</div><p>${msg}</p><button type="button" class="btn" onclick="location.reload()">重新整理</button></div>`;
}

/* ---------- 路徑：#/trip/<id> 開旅程，#/join/<id>/<key> 加入旅程，其他回首頁 ---------- */
function readRoute() {
  // 舊版邀請連結 join.html?id=…&key=…（離線快取直接給首頁時也要認得）
  const q = new URLSearchParams(location.search);
  if (/\/join\.html$/.test(location.pathname) && q.get('id')) history.replaceState(null, '', `/#/join/${q.get('id')}/${q.get('key') || ''}`);
  const m = location.hash.match(/^#\/trip\/([\w-]+)$/), j = location.hash.match(/^#\/join\/([\w-]+)\/([\w-]*)$/), sh = location.hash.match(/^#\/s\/([\w-]+)$/);
  const was = S.view;
  S.view = m ? 'trip' : j ? 'join' : sh ? 'share' : 'home';
  // 唯讀分享 #/s/<代碼>：換了代碼才重讀
  if (sh && S.share?.id !== sh[1]) Object.assign(S, { share: { id: sh[1], state: 'load' } });
  S.tripId = m ? m[1] : null;
  // 從別的頁面回到加入頁時重新讀一次，避免停在上次的步驟
  if (j && (was !== 'join' || S.join?.tripId !== j[1] || S.join?.key !== j[2])) S.join = { tripId: j[1], key: j[2], step: 'load', pick: null, newName: '', amount: 0 };
}
function go(hash) {
  if (location.hash === hash) return;
  location.hash = hash;
}

/* ---------- 資料監看 ---------- */
const curTrip = () => S.trips.find(t => t.id === S.tripId);
// 編輯畫面：用綁定的地點代碼查原本的名稱和地址（當地語言），只顯示不保存，看得出綁到哪一間
async function showBound(it) {
  const slot = $('#n-bound');
  if (!slot || !it.placeId || S.offline || !mapsKey) { if (slot && it.placeId) slot.textContent = '已綁定地點'; return; }
  let r = null, err = false;
  try { r = await (await import('./ui/map.js')).localPlace({ pid: it.placeId }, localLang(it, curTrip()?.country)?.[1] || 'zh-TW'); } catch (e) { console.error(e); err = true; }
  if (!slot.isConnected || slot.dataset.changed) return; // 查詢中已經關掉、換了別的畫面，或已經選了別的地點
  slot.textContent = r ? [r.name, r.addr].filter(Boolean).join('・') : err ? '已綁定地點（暫時查不到名稱，請稍後再開一次）' : 'Google 查不到這個綁定地點，請在「更多設定」換地點重新選一次';
}
// 給司機看畫面：重畫時把小地圖放回去
function showDriver(d) {
  driverSheet(d, S.offline);
  if ($('#drvmap')) import('./ui/map.js').then(m => m.driverMap($('#drvmap'), d)).catch(console.error);
}
const findItem = id => S.items.find(it => it.id === id);

// 進入旅程時開始監看行程、班機、住宿、待辦、公費放入紀錄，離開時停止（支出在首頁就已經在監看）；換旅程時分頁與展開狀態歸零
function syncItineraryWatch() {
  const want = S.user && S.view === 'trip' ? S.tripId : null;
  if (want === itin.tripId) return;
  itin.stops.forEach(off => off());
  itin = { tripId: want, stops: [], tries: 0 };
  undoList.length = 0; // 換旅程就不留上一趟的復原
  Object.assign(S, { items: [], openIt: '', live: null, flightDocs: [], stayDocs: [], transitDocs: [], ticketDocs: [], todoDocs: [], packDocs: [], packOpen: {}, todoSeg: 'todo', diveDocs: [], depositDocs: [], wishDocs: [], stayGeo: {}, mside: 'plan', mapFull: false, mapArea: '', wq: '', wstat: '', wlist: '', wopen: new Set(), wbox: null, wboxList: '', expSeg: 'list', expFilter: 'all', reveal: {}, days: {}, pday: 1, tab: 'plan', loadingItems: !!want, loadingMove: !!want, loadingTodo: !!want, loadingDive: !!want });
  if (!want) return;
  // 旅途中打開旅程，直接看今天
  const t = S.trips.find(x => x.id === want), c = t?.start && t.end ? countdown(t) : null;
  if (c?.ongoing) S.pday = c.day;
  // 這裡在畫完畫面之後才執行，填好資料要再畫一次
  if (S.localOnly) { fillFromLocal(local.get(want)); queueMicrotask(render); return; }
  startTripWatch(want);
  // 連線中途斷網、這趟還沒讀到時，先顯示下載的資料
  if (S.offline && S.dl[want]) listOffline(S.user.uid).then(list => { if (itin.tripId === want && S.loadingItems) { fillFromLocal(list.find(r => r.id === want)); render(); } }).catch(() => {});
}

function fillFromLocal(rec) {
  const x = rec?.subs || {};
  Object.assign(S, { items: (x.itinerary || []).map(normalizeItem), flightDocs: x.flights || [], stayDocs: x.stays || [], transitDocs: x.transits || [], ticketDocs: x.tickets || [], todoDocs: x.todos || [], packDocs: x.packing || [], diveDocs: x.diveLogs || [], wishDocs: (x.wishlist || []).map(p => (p.exact ? p : { ...p, ...coordsFromUrl(p.url) })).sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0)), depositDocs: x.fundDeposits || [], loadingItems: false, loadingMove: false, loadingTodo: false, loadingDive: false });
  // 沒網路開啟下載的旅程：住宿位置用這台裝置暫存的（不會查 Google）
  locateStays();
}

/* ---------- 下載供離線使用 ---------- */
// 開啟時：換了帳號就清掉前一個帳號的資料（P07），記下這次的帳號，讀出下載過哪些旅程
async function loadOffline(user) {
  try {
    const acc = await readAccount();
    if (acc && acc.uid !== user.uid) await clearOffline();
    await saveAccount({ uid: user.uid, name: user.displayName || '', email: user.email || '', nickname: S.nickname });
    const list = await listOffline(user.uid);
    if (S.user?.uid === user.uid) { S.dl = Object.fromEntries(list.map(r => [r.id, r.savedAt])); dlReady = true; refreshOffline(); render(); }
  } catch (err) { console.warn('讀取離線資料失敗', err); }
}
// 每次讀到旅程清單：已被移出或刪除的旅程刪掉離線資料（P08）；開啟後第一次讀到時，其他下載過的旅程重新下載一次
let dlChecked = false, dlReady = false; // dlReady：已讀出這台裝置下載過哪些旅程
async function refreshOffline() {
  if (S.offline || !dlReady || S.loadingTrips) return;
  const uid = S.user.uid, mine = new Set(S.trips.map(t => t.id));
  const gone = Object.keys(S.dl).filter(id => !mine.has(id));
  for (const id of gone) {
    try { await removeOffline(id); delete S.dl[id]; } catch (err) { console.warn('刪除離線資料失敗', id, err); }
  }
  if (!dlChecked) {
    dlChecked = true;
    for (const id of Object.keys(S.dl)) {
      try { S.dl[id] = await downloadTrip(id, uid); } catch (err) { console.warn('更新離線資料失敗', id, err); }
    }
  }
  render();
}
// 沒有網路、讀不到連線設定時，改顯示上次登入的帳號下載的旅程
async function enterLocal() {
  try {
    const acc = await readAccount();
    if (!acc) return false;
    const list = await listOffline(acc.uid);
    local = new Map(list.map(r => [r.id, r]));
    Object.assign(S, {
      localOnly: true, offline: true, ready: true, loadingTrips: false,
      user: { uid: acc.uid, displayName: acc.name, email: acc.email }, nickname: acc.nickname,
      trips: list.map(r => viewTrip(r.raw)).sort((a, b) => (b.raw.startDate || '').localeCompare(a.raw.startDate || '')),
      expenses: new Map(list.map(r => [r.id, r.subs.expenses || []])),
      dl: Object.fromEntries(list.map(r => [r.id, r.savedAt])),
      covers: Object.fromEntries(list.map(r => [r.id, r.subs.cover?.find(d => d.id === 'main')]).filter(x => x[1])),
    });
    render();
    return true;
  } catch (err) { console.warn('讀取離線資料失敗', err); return false; }
}

function startTripWatch(tripId) {
  const ok = fn => list => { if (itin.tripId === tripId) { fn(list); render(); } };
  const fail = err => {
    // 剛建立的旅程還沒寫到伺服器時會被安全規則擋下，稍後全部重來
    if (itin.tripId !== tripId) return;
    itin.stops.forEach(off => off()); itin.stops = [];
    if (++itin.tries <= 3) { setTimeout(() => itin.tripId === tripId && !itin.stops.length && startTripWatch(tripId), 1500 * itin.tries); return; }
    console.error(err);
    S.loadingItems = false; S.loadingMove = false; S.loadingTodo = false; S.loadingDive = false;
    toast('讀取旅程資料失敗，請重新整理再試');
    render();
  };
  let got = 0;
  const moveLoaded = () => { if (++got >= 3) S.loadingMove = false; };
  itin.stops = [
    watchItinerary(tripId, ok(list => { raw = new Map(list.map(d => [d.id, d])); S.items = list.map(normalizeItem); S.loadingItems = false; }), fail),
    watchRecords(tripId, 'flights', ok(list => { S.flightDocs = list; moveLoaded(); }), fail),
    watchRecords(tripId, 'stays', ok(list => { S.stayDocs = list; moveLoaded(); locateStays(); }), fail),
    watchRecords(tripId, 'transits', ok(list => { S.transitDocs = list; moveLoaded(); }), fail),
    watchRecords(tripId, 'tickets', ok(list => { S.ticketDocs = list; }), fail),
    watchRecords(tripId, 'todos', ok(list => { S.todoDocs = list; S.loadingTodo = false; }), fail),
    watchRecords(tripId, 'packing', ok(list => { S.packDocs = list; }), fail),
    watchRecords(tripId, 'fundDeposits', ok(list => { S.depositDocs = list; }), fail),
    watchRecords(tripId, 'wishlist', ok(list => { S.wishDocs = list.map(p => (p.exact ? p : { ...p, ...coordsFromUrl(p.url) })).sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0)); }), fail),
    watchRecords(tripId, 'diveLogs', ok(list => { S.diveDocs = list; S.loadingDive = false; syncTanks(); }), fail),
  ];
}

/* ---------- 復原上一步：加入、刪除、移動行程後只跳一句提示，要復原時按標題列的「復原」 ---------- */
let raw = new Map(); // 行程 id → 讀進來時的原始資料，復原刪除時寫回去
// 最近做過的動作（新的在後面），每筆記旅程 id；最多留 10 步，換旅程或重新整理就清掉
const UNDO_MAX = 10;
const undoList = [];
// 這趟旅程目前可以復原的最後一步
const undoTop = () => { for (let i = undoList.length - 1; i >= 0; i--) if (undoList[i].tid === S.tripId) return undoList[i]; return null; };
function pushUndo(tid, msg, fn) {
  undoList.push({ tid, msg, fn: async () => { if (S.tripId === tid) await fn(tid); } });
  if (undoList.length > UNDO_MAX) undoList.shift();
  syncUndo();
}
// 標題列「復原」按鈕：有可以復原的動作才出現，提示寫出會復原哪一步（直接改按鈕，不整頁重畫）
function syncUndo() {
  const top = undoTop();
  S.undoMsg = top ? top.msg : '';
  const b = $('#undoBtn');
  if (!b) return;
  b.hidden = !top;
  b.title = top ? `復原：${top.msg}` : '';
  b.setAttribute('aria-label', top ? `復原：${top.msg}` : '復原');
}
// tid：開始寫入前記下的旅程 id（寫入途中換到別趟旅程，復原也只寫回原本那趟）
function undoable(tid, msg, fn) {
  pushUndo(tid, msg, fn);
  toast(msg);
}
// 移動行程的提示：只寫「已移動」，直接帶「復原」按鈕（使用者 12/17 要的）；詳細的步驟寫在標題列復原鈕的說明
function undoToast(msg, fn) {
  pushUndo(S.tripId, msg, fn);
  toast('已移動', ['復原', 'undo']);
}
// 自動加到某天後的提示：按「改到別天」可以換天，換天的選單裡也能「不加了」復原
function addedToast(tid, id, msg) {
  pushUndo(tid, msg, t => deleteItem(t, id));
  S.added = { tid, id };
  toast(msg, ['改\u2060到\u2060別\u2060天', 'addedMove']); // 字中間放不斷行字元，按鈕不會被擠成兩行
}
// 這趟已有的區域名稱（行程與收藏），編輯時區域欄可以直接選，避免「青沙浦」「靑沙浦」各一個
// 這趟用過的票券標記，編輯行程時可以直接點選
const ticketNames = () => [...new Set(S.items.flatMap(x => x.tickets || []))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
const areaNames = () => [...new Set([...S.items, ...S.wishDocs].map(x => x.area).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'));
const nowDay = () => { const t = curTrip(); return t ? addDay(S, t) : 1; };

// 移動前的天數與順序，復原時寫回去
const posOf = ids => S.items.filter(x => ids.includes(x.id)).map(x => ({ id: x.id, day: x.day, order: x.order }));
const undoMoves = before => tid => saveMoves(tid, before, S.user, S.nickname);

// 地點的區域一律用地址的「區」（使用者 11/17 決定，例如海雲臺區）；沒有地圖金鑰、查不到或沒開 Places API 時是空字串
async function districtArea(p) {
  if (!mapsKey || S.offline || !(p.placeId || p.pid || (Number.isFinite(p.lat) && Number.isFinite(p.lng)))) return '';
  try { const d = await (await import('./ui/map.js')).districtOf({ placeId: p.placeId || p.pid || '', lat: p.lat, lng: p.lng }); return d === 'off' ? '' : d; } catch (err) { console.error(err); return ''; }
}
// 收藏的地點排進某一天（放最後，或拖曳時放在 beforeId 前面）
async function wishToDay(wid, day, beforeId, extra = {}) {
  const p = S.wishDocs.find(x => x.id === wid);
  if (!p || !day || S.busy || S.offline) return false;
  // 可以下拉選別天，選到的那天已經有這個地點就不重複加
  if (p.url && S.items.some(it => it.day === day && it.address === p.url)) { toast(`「${p.title}」已經在第 ${day} 天了`); return false; }
  S.busy = true;
  const xy = Number.isFinite(p.lat) && Number.isFinite(p.lng) ? { lat: p.lat, lng: p.lng, exact: !!p.exact, placeId: p.placeId || '', geoAt: p.geoAt || 0 } : {};
  const tid = S.tripId;
  try {
    // 沒指定位置（不是拖曳、也不是區域卡片的加入）：放在那天最順路的位置
    // 從「要加在哪一天」選了位置：照選的放，提示寫出排在哪
    const spot = beforeId === undefined ? bestSpot(itemsOfDay(S.items, day), { ...p, ...xy }) : null;
    const at = spot ? null : spotAt(day, beforeId);
    // 從區域卡片加入的沿用卡片的區域，其他照地址的區（查不到才用收藏原本的區域）
    const area = extra.area ?? ((await districtArea({ ...p, ...xy })) || p.area || '');
    const ref = await addItem(tid, { title: p.title, type: 'attraction', priority: '', reservationTime: '', area, address: p.url, note: p.note || '', ...xy, ...extra, day, order: nextOrder(S.items, day) }, S.user, S.nickname);
    S.busy = false;
    const to = spot ? spot.beforeId : beforeId;
    if (to) await moveItem(ref.id, { day, beforeId: to }, true);
    if (spot) addedToast(tid, ref.id, spotMsg(day, spot));
    else undoable(tid, spotMsg(day, at), t => deleteItem(t, ref.id));
    return true;
  } catch (err) { console.error(err); S.busy = false; toast('沒有加成功，請稍後再試'); return false; }
}

// 地圖上搜尋到、或點到的 Google 地點：直接加到某一天，或先放收藏；成功回傳 true
async function placeAct(kind, p, day, beforeId) {
  if (S.busy || S.offline || !S.tripId) return false;
  // 搜尋找不到：開自己輸入的表單，名稱先帶進去
  if (kind === 'placeSelf') {
    itemFormSheet(S.pday || 1, null, tripNear(), areaNames(), ticketNames());
    const t = $('#n-title');
    if (t) t.value = p.title || '';
    return false;
  }
  // 搜尋到的地點就是這趟登記的住宿：用飯店圖示加入，同一天可以加好幾次（例如中午回飯店休息）
  const stay = !p.stay && allStays(S, curTrip()).find(s => (p.pid && (s.gid === p.pid || s.placeId === p.pid)) || (s.name && sameName(s.name, p.title)));
  if (stay) { p = { ...p, type: 'stay', stay: true }; if (kind !== 'placeWish') toast('這是你這趟的住宿，會用飯店圖示加入'); }
  // 存地點代碼和查到座標的時間（Google 規定座標最多存 30 天）；回飯店有時查不到座標，只存地點代碼
  const xy = Number.isFinite(p.lat) ? { lat: p.lat, lng: p.lng, exact: true, placeId: p.pid || '', geoAt: Date.now() } : { placeId: p.pid || '' };
  if (kind === 'placeWish') {
    if (S.wishDocs.some(w => (p.url && w.url === p.url) || (p.pid && w.placeId === p.pid))) { toast(`「${p.title}」已經在收藏了`); return false; }
    S.busy = true;
    const tid = S.tripId; // 查區名期間換到別趟旅程，仍寫回原本那趟
    const area = await districtArea(p);
    try { const ref = await addRecord(tid, 'wishlist', { title: p.title, note: '', url: p.url, list: '', area, ...xy }, S.user, S.nickname); undoable(tid, area ? `已加入收藏「${area}」` : '已加入收藏', t => deleteRecord(t, 'wishlist', ref.id)); return true; } catch (err) { console.error(err); toast('沒有加成功，請稍後再試'); return false; } finally { S.busy = false; }
  }
  // 「加入第 N 天 ▾」或還沒選天數：先跳出要加在哪一天（預設 day），看過會排在哪裡再加入
  if (kind === 'placePick' || !day) { pickSheet({ kind: 'place', p, day }, p, 'place'); return false; }
  if (!p.stay && S.items.some(it => it.day === day && ((p.url && it.address === p.url) || (p.pid && it.placeId === p.pid)))) { toast(`「${p.title}」已經在第 ${day} 天了`); return false; }
  S.busy = true;
  const tid = S.tripId;
  try {
    const spot = beforeId === undefined ? bestSpot(itemsOfDay(S.items, day), p) : spotAt(day, beforeId);
    const area = await districtArea(p);
    const ref = await addItem(tid, { title: p.title, type: p.type || 'attraction', priority: '', reservationTime: '', area, address: p.url || '', note: '', ...xy, day, order: nextOrder(S.items, day) }, S.user, S.nickname);
    S.busy = false;
    if (spot.beforeId) await moveItem(ref.id, { day, beforeId: spot.beforeId }, true);
    if (beforeId === undefined) addedToast(tid, ref.id, spotMsg(day, spot));
    else undoable(tid, spotMsg(day, spot), t => deleteItem(t, ref.id));
    return true;
  } catch (err) { console.error(err); toast('沒有加成功，請稍後再試'); return false; } finally { S.busy = false; }
}
// 行程和收藏有位置的地點取中心，自己輸入時 Google 候選地點優先找這附近
function tripNear() {
  const pts = [...S.items, ...S.wishDocs].filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!pts.length) return null;
  return { center: { lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng: pts.reduce((a, p) => a + p.lng, 0) / pts.length }, radius: 30000 };
}

// 收藏、地圖彈出框：旁邊的下拉選單選了第幾天
// 加入後的提示：排在哪兩站中間
function spotMsg(day, spot) {
  const prev = findItem(spot.prevId)?.title, next = spot.beforeId ? findItem(spot.beforeId)?.title : '';
  if (prev && next) return `已加到第 ${day} 天，排在「${prev}」和「${next}」中間`;
  if (prev) return `已加到第 ${day} 天，排在「${prev}」後面`;
  if (next) return `已加到第 ${day} 天，排在「${next}」前面`;
  return `已加到第 ${day} 天`;
}
// 選好的位置（排在 beforeId 前面，空的是最後面）前一站是誰，給提示用；self 是正在移動的那一站
function spotAt(day, beforeId, self = '') {
  const list = itemsOfDay(S.items, day).filter(x => x.id !== self);
  const i = beforeId ? list.findIndex(x => x.id === beforeId) : list.length;
  return { beforeId: beforeId || '', prevId: i > 0 ? list[i - 1].id : '' };
}
// 打開「要加在哪一天」：記下是哪個地點、預設選哪天，換天時用同樣的資料重開
function pickSheet(pick, p, kind) {
  const t = curTrip();
  if (!t) return;
  S.pick = { ...pick, pp: p, sk: kind };
  daySheet(S, t, p, kind);
}

// 整個區域排進某一天：當天只多一張區域卡片，地點留在收藏，到當地再展開挑；要去的按「加入」才排進時間軸
async function areaToDay(area, day) {
  if (!area || !day || S.busy || S.offline) return;
  if (S.items.some(it => it.kind === 'area' && it.day === day && it.area === area)) { toast(`「${area}」已經在第 ${day} 天了`); return; }
  S.busy = true;
  const tid = S.tripId;
  try {
    const spot = bestSpot(itemsOfDay(S.items, day), centerOf(S.wishDocs.filter(p => p.area === area)));
    const ref = await addItem(tid, { kind: 'area', title: area, type: 'other', priority: '', reservationTime: '', area, address: '', note: '', day, order: nextOrder(S.items, day) }, S.user, S.nickname);
    S.areaOpen = { ...S.areaOpen, [ref.id]: true };
    S.busy = false;
    if (spot.beforeId) await moveItem(ref.id, { day, beforeId: spot.beforeId }, true);
    undoable(tid, `「${area}」已加到第 ${day} 天，展開卡片可以挑要去的點`, t => deleteItem(t, ref.id));
  } catch (err) { console.error(err); toast('沒有加成功，請稍後再試'); }
  S.busy = false;
}

// 依距離分組前先查好精確位置（收藏連結算出的位置誤差有好幾公里，分組會不準）；回傳 id → 座標
async function exactNow(ids, extra = new Map()) {
  const xy = new Map();
  if (!mapsKey || placesOff) return xy;
  const m = await import('./ui/map.js'), tid = S.tripId;
  for (const id of ids) {
    const d = S.wishDocs.find(x => x.id === id), p = d && { ...d, ...(extra.get(id) || {}) };
    if (!p || p.exact || !Number.isFinite(p.lat)) continue;
    tried.add(id);
    const c = await m.locate(p).catch(() => null);
    if (c === 'off') { placesOff = true; break; }
    if (c) { xy.set(id, c); updateRecord(tid, 'wishlist', id, { ...c, exact: true, geoAt: Date.now() }, S.user, S.nickname).catch(console.error); }
  }
  return xy;
}

// 還沒分區域的地點依距離自動分組，區域名稱用附近的中文地名（例如「海雲台」），查不到先叫「新區域」，之後可以改
async function groupNear(xy = new Map()) {
  const tid = S.tripId, free = S.wishDocs.filter(p => !p.area).map(p => ({ ...p, ...(xy.get(p.id) || {}) }));
  const groups = clusterNear(free);
  if (!groups.length) { toast('沒有距離 1 公里內的地點可以分在一起'); return; }
  const names = new Set(S.wishDocs.map(p => p.area).filter(Boolean));
  const writes = [];
  for (const g of groups) {
    const geo = await geoName(g);
    const base = geo || '新區域';
    let name = base;
    for (let i = 2; names.has(name); i++) name = `${base} ${i}`;
    names.add(name);
    g.forEach(p => writes.push(updateRecord(tid, 'wishlist', p.id, { area: name }, S.user, S.nickname)));
  }
  try { await Promise.all(writes); toast(`分成 ${groups.length} 個區域，按區域旁的 ⋯ 可以改名`); } catch (err) { console.error(err); toast('沒有分組完成，請稍後再試'); }
}

// 匯入後依 Google 行政區分組：先查準位置，再查每個地點在哪一區，直接寫進區域；查不準或查不到的先不分
async function groupDist(ids, found = new Map()) {
  const tid = S.tripId;
  const exact = await exactNow(ids, found);
  if (tid !== S.tripId) return;
  if (placesOff) { toast('要在 Google Cloud 啟用 Places API (New) 才能查行政區'); return; }
  const pts = ids.map(id => { const p = S.wishDocs.find(x => x.id === id); return p && { ...p, ...(found.get(id) || {}), ...(exact.has(id) ? { ...exact.get(id), exact: true } : {}) }; })
    .filter(p => p && (p.placeId || (p.exact && Number.isFinite(p.lat) && Number.isFinite(p.lng))));
  if (!pts.length) { toast('這批地點查不到準確位置，沒有分區，之後可以按「依行政區分區」再試'); return; }
  toast(`正在查 ${pts.length} 個地點在哪一區…`);
  const m = await import('./ui/map.js'), memo = new Map(), writes = [], areas = new Set();
  let off = false;
  const look = async p => {
    const k = p.placeId || `${p.lat},${p.lng}`;
    if (!memo.has(k)) memo.set(k, m.districtOf(p));
    const d = await memo.get(k);
    if (d === 'off') { off = true; return; }
    if (!d) return;
    areas.add(d);
    writes.push(updateRecord(tid, 'wishlist', p.id, { area: d }, S.user, S.nickname));
  };
  try { for (let i = 0; i < pts.length && !off; i += 4) await Promise.all(pts.slice(i, i + 4).map(look)); await Promise.all(writes); }
  catch (err) { console.error(err); toast('沒有分區完成，請稍後再試'); return; }
  if (off) { toast('要在 Google Cloud 啟用 Places API (New) 才能查行政區'); return; }
  const left = ids.length - writes.length;
  toast(writes.length ? `分成 ${areas.size} 個區域${left ? `，${left} 個地點查不到在哪一區，先放「還沒分區域」` : ''}` : '查不到這批地點在哪一區，先放「還沒分區域」');
}

// 一群地點的中文地名（Google 查中心附近的景點、車站）；沒有地圖金鑰或查不到時是空字串
let geoOff = false;
async function geoName(list) {
  const xy = list.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!mapsKey || geoOff || !xy.length) return '';
  const center = { lat: xy.reduce((a, p) => a + p.lat, 0) / xy.length, lng: xy.reduce((a, p) => a + p.lng, 0) / xy.length };
  const m = await import('./ui/map.js');
  const n = await m.areaName(center).catch(() => '');
  if (n === 'off') { geoOff = true; return ''; }
  return n;
}

// 整個區域移到別天
async function moveArea(area, from, to) {
  const updates = planAreaMove(S.items, from, area, to);
  if (!updates.length || S.offline) return;
  const before = posOf(updates.map(u => u.id));
  const byId = new Map(updates.map(u => [u.id, u]));
  S.items = S.items.map(x => (byId.has(x.id) ? { ...x, ...byId.get(x.id) } : x));
  S.pday = to; render();
  undoable(S.tripId, `「${area}」已從第 ${from} 天移到第 ${to} 天`, undoMoves(before));
  try { await saveMoves(S.tripId, updates, S.user, S.nickname); } catch (err) { console.error(err); toast('移動沒有儲存成功，請再試一次'); }
}

// 兩天的行程整天對調（長按日期拖到另一天）：每站只換天數，當天順序不變
async function swapDays(a, b) {
  if (S.offline || a === b) return;
  const updates = S.items.filter(x => x.day === a || x.day === b).map(x => ({ id: x.id, day: x.day === a ? b : a, order: x.order }));
  if (!updates.length) { toast(`第 ${a} 天和第 ${b} 天都還沒有行程`); return; }
  const before = posOf(updates.map(u => u.id));
  const byId = new Map(updates.map(u => [u.id, u]));
  S.items = S.items.map(x => (byId.has(x.id) ? { ...x, ...byId.get(x.id) } : x));
  S.pday = b; render();
  undoable(S.tripId, `第 ${a} 天和第 ${b} 天的行程已對調`, undoMoves(before));
  try { await saveMoves(S.tripId, updates, S.user, S.nickname); } catch (err) { console.error(err); toast('對調沒有儲存成功，請再試一次'); }
}

// 移動行程：先更新畫面，再寫回資料庫
// back：同一次拖曳也改了班機、住宿列的位置時，復原要一起改回去
async function moveItem(id, target, quiet = false, back = null) {
  const it = findItem(id);
  if (!it || S.offline) return;
  const updates = planMove(S.items, id, target);
  if (!updates.length) { if (back && !quiet) undoToast(`「${it.title}」的前後順序已調整`, back); return; }
  const from = it.day, before = posOf(updates.map(u => u.id));
  const byId = new Map(updates.map(u => [u.id, u]));
  S.items = S.items.map(x => (byId.has(x.id) ? { ...x, ...byId.get(x.id) } : x));
  S.days[target.day] = true;
  render();
  // 提示寫出站名和移到哪裡，放錯了馬上看得出來，可以按「復原」
  const name = `「${it.title}」`, at = itemsOfDay(S.items, target.day).findIndex(x => x.id === id) + 1;
  const undo = back ? async t => { await undoMoves(before)(t); await back(t); } : undoMoves(before);
  if (!quiet) undoToast(from === target.day ? `${name}已移到第 ${at} 站` : from ? `${name}已從第 ${from} 天移到第 ${target.day} 天第 ${at} 站` : `${name}已排到第 ${target.day} 天`, undo);
  try { await saveMoves(S.tripId, updates, S.user, S.nickname); } catch (err) { console.error(err); toast('移動沒有儲存成功，請再試一次'); }
}

// 行程、班機、住宿等：同行的共編成員都可以刪除
const canDelRecord = (trip, r) => !!r && isMember(trip.raw, S.user.uid);

// 儲存班機或住宿；舊版資料第一次儲存時新增一筆，並記下是從哪個舊欄位轉來的
async function saveRecord(el, name, form, all, [addedMsg, updatedMsg]) {
  if (form.error) { toast(form.error); return; }
  if (S.busy) return;
  const trip = curTrip(), old = all(S, trip).find(r => r.id === el.dataset.id);
  S.busy = true; el.disabled = true;
  try {
    if (old && !old.legacy) await updateRecord(S.tripId, name, old.id, form.data, S.user, S.nickname);
    else await addRecord(S.tripId, name, old?.legacy ? { ...form.data, fromLegacy: old.legacy } : form.data, S.user, S.nickname);
    closeSheet();
    toast(old ? updatedMsg : addedMsg);
  } catch (err) { console.error(err); el.disabled = false; toast('儲存失敗，請稍後再試'); }
  S.busy = false;
}

async function removeRecord(el, name, msg) {
  // 第一次按只換成確認文字，再按一次才真的刪除
  if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = '再按一次確定刪除'; return; }
  if (S.busy) return;
  S.busy = true;
  try { await deleteRecord(S.tripId, name, el.dataset.id); closeSheet(); toast(msg); } catch (err) { console.error(err); toast('刪除失敗，請稍後再試'); }
  S.busy = false;
}

// 待辦：新增一筆或套用範本；order 用加入時間，和舊版相同
async function addTodos(texts, msg) {
  if (S.busy || S.offline || !texts.length) return false;
  S.busy = true;
  const now = Date.now();
  try {
    await Promise.all(texts.map((text, i) => addRecord(S.tripId, 'todos', { text, done: false, order: now + i }, S.user, S.nickname)));
    toast(msg);
    return true;
  } catch (err) { console.error(err); toast('待辦新增失敗，請稍後再試'); return false; } finally { S.busy = false; }
}

async function toggleTodo(box) {
  if (S.offline) { box.checked = !box.checked; return; }
  try { await updateRecord(S.tripId, 'todos', box.dataset.todo, { done: box.checked }, S.user, S.nickname); } catch (err) { console.error(err); box.checked = !box.checked; toast('待辦更新失敗，請稍後再試'); }
}

// 行李清單：每個人各自一份，用 uid 分開；group 是放在哪一區
async function addPack(items, msg) {
  if (S.busy || S.offline || !items.length) return false;
  S.busy = true;
  const now = Date.now();
  try {
    await Promise.all(items.map((x, i) => addRecord(S.tripId, 'packing', { uid: S.user.uid, group: x.group, text: x.text, done: false, order: now + i }, S.user, S.nickname)));
    toast(msg);
    return true;
  } catch (err) { console.error(err); toast('行李新增失敗，請稍後再試'); return false; } finally { S.busy = false; }
}

async function togglePack(box) {
  if (S.offline) { box.checked = !box.checked; return; }
  try { await updateRecord(S.tripId, 'packing', box.dataset.pack, { done: box.checked }, S.user, S.nickname); } catch (err) { console.error(err); box.checked = !box.checked; toast('行李更新失敗，請稍後再試'); }
}

/* ---------- 共編成員名字：沒綁定同行者的成員讀帳號暱稱 ---------- */
const nameLoading = new Set();
function loadNames() {
  const trip = curTrip();
  if (!trip) return;
  memberUids(trip.raw).filter(u => !boundTo(trip.raw, u) && !(u in S.userNames) && !nameLoading.has(u)).forEach(u => {
    nameLoading.add(u);
    userName(u).then(n => { S.userNames[u] = n || '未知旅伴'; nameLoading.delete(u); render(); });
  });
}

/* ---------- 加入旅程 ---------- */
// 唯讀分享：讀一次分享內容（不用登入）；讀不到就顯示連結打不開
async function maybeLoadShare() {
  const sh = S.share;
  if (!sh || sh.state !== 'load' || sh.loading) return;
  sh.loading = true;
  try { const data = await loadShare(sh.id); sh.data = data; sh.state = data ? 'ok' : 'none'; } catch (err) { console.error(err); sh.state = /permission/i.test(String(err?.code || err?.message)) ? 'none' : 'err'; }
  if (S.share === sh) render();
}

async function maybeLoadJoin() {
  const J = S.join;
  if (!J || !S.user || J.step !== 'load' || J.loading) return;
  J.loading = true;
  const fail = msg => { Object.assign(J, { step: 'error', error: msg }); render(); };
  if (S.localOnly) return fail('目前沒有網路，連上網路後再打開邀請連結。');
  // 安全規則不讓非成員讀旅程（N04）：讀不到時先停在「要不要加入」，按了「加入旅程」才用連結裡的邀請碼加入
  let trip = null;
  try { trip = await readJoinTrip(J.tripId); } catch (err) { if (err?.code !== 'permission-denied') { console.error(err); return fail('沒有成功讀到旅程，請稍後再試。'); } }
  if (!trip) { J.step = 'ask'; render(); return; }
  joinReady(J, trip);
}
const JOIN_BAD = '這個邀請連結已經失效，或旅程已經被刪除。請向建立者要最新的連結。';
// 讀到旅程後：已經綁定過的直接進入，其他人選自己是名單上的哪一位
function joinReady(J, trip) {
  const member = isMember(trip, S.user.uid);
  const mine = boundTo(trip, S.user.uid);
  Object.assign(J, { trip, member, step: mine ? 'already' : 'pick', boundName: mine?.name || '', newName: S.nickname });
  render();
}
async function companionAct(el, write, done) {
  const trip = curTrip(), c = trip && companionsOf(S, trip).find(x => x.uid === el.dataset.uid);
  if (!c || S.busy || S.offline) return;
  S.busy = true; el.disabled = true;
  try { await write(trip, c); closeSheet(); toast(done(c)); } catch (err) { console.error(err); el.disabled = false; toast(joinErr(err)); }
  S.busy = false;
}
const joinErr = err => (err?.friendly ? err.message : '沒有成功，請稍後再試');

/* ---------- 支出 ---------- */
const expSheet = () => { const trip = curTrip(); if (trip && S.draft) renderExpSheet(S, trip, S.draft); };
const dropDraft = () => { S.draft = null; closeSheet(); };
// 外幣支出：查這個幣別的最新匯率填進表單；自己改過匯率就不蓋掉
async function loadRate(d) {
  const cur = d.cur;
  if (!cur || cur === TWD) return;
  d.rateState = 'loading'; expSheet();
  try {
    const r = await getRate(cur);
    if (S.draft !== d || d.cur !== cur || d.rateState !== 'loading') return;
    Object.assign(d, { rate: String(r.rate), rateDate: r.date, rateState: r.stale ? 'stale' : 'ok' });
  } catch (err) {
    console.error(err);
    if (S.draft !== d || d.cur !== cur || d.rateState !== 'loading') return;
    d.rateState = 'fail';
  }
  expSheet();
}
// 關閉表單：支出表單有沒儲存的修改時先問一次
function tryClose() {
  if (S.draft?.dirty && S.draft.edit && !S.draft.askClose && $('#x-name')) { S.draft.askClose = true; expSheet(); return; }
  dropDraft();
}
// 寫完支出後，把總支出寫回旅程主檔（舊版首頁與歷史頁會讀這個欄位）
function syncTotal(change) {
  const list = (S.expenses.get(S.tripId) || []).filter(e => e.id !== change.id);
  const total = [...list, ...(change.amount === undefined ? [] : [change])].reduce((a, e) => a + amountOf(e), 0);
  updateTrip(S.tripId, { totalExpense: total }).catch(err => console.warn('總支出沒有更新', err));
}

// 潛水紀錄變動後，把整趟瓶數與每個人的瓶數寫回旅程主檔（首頁卡片與統計讀這兩個欄位）
function syncTanks() {
  const trip = curTrip();
  if (!trip || trip.type !== '潛旅' || S.offline) return;
  const total = totalTanks(S.diveDocs), by = tanksByPerson(S.diveDocs, trip);
  if (trip.tanks === total && JSON.stringify(trip.raw.tanksBy || {}) === JSON.stringify(by)) return;
  updateTrip(S.tripId, { totalTanks: total, tanksBy: by }).catch(err => console.warn('累計瓶數沒有更新', err));
}

// 拖曳後這天的新順序：只看可拖的列（每一站、班機、退房入住、從飯店出發、回到飯店），把拖的那列放到放開的位置
// 放開的那一列不在畫面上回傳 null
function dayOrder(id, t) {
  const box = t.kind === 'item' && document.querySelector(`.item[data-iid="${CSS.escape(t.id)}"]`)?.closest('.items');
  if (!box) return null;
  const was = [...box.children].filter(el => el.matches('.item[data-iid]')).map(el => el.dataset.iid).filter(x => !x.startsWith('w:'));
  const ids = was.filter(x => x !== id);
  const j = ids.indexOf(t.id);
  if (j < 0) return null;
  ids.splice(t.before ? j : j + 1, 0, id);
  return { was, ids };
}

// 班機、住宿排進來的列：不管時間，照使用者拖的位置排；記下「排在哪一列後面」（'' 是最前面），日期不變（要改日期到交通住宿）
// 從飯店出發、回到飯店、班機每天位置不同，記在那一天（id 最後一段是日期）
// 只寫前一列有變的；前一列是這次也要寫的班機住宿列時一起寫（原本跟著預設位置，前一列搬走就會跑掉）
const EV_DROP = { fly: ['flights', 'flyAfter'], out: ['stays', 'outAfter'], in: ['stays', 'inAfter'], from: ['stays', 'fromAfter'], back: ['stays', 'backAfter'] };
// 回傳復原用的函式（改回原本的值；原本沒記過的寫 null＝回預設位置）；沒有要寫的回傳 null
function saveEvSpots({ was, ids }) {
  const prevOf = (list, x) => { const k = list.indexOf(x); return k > 0 ? list[k - 1] : ''; };
  const moved = new Set(), olds = [];
  ids.filter(x => x.startsWith('ev:')).forEach(x => {
    const after = prevOf(ids, x);
    if (was.includes(x) && prevOf(was, x) === after && !moved.has(after)) return;
    moved.add(x);
    const [, kind, rid, date] = x.split(':');
    const [col, field] = EV_DROP[kind] || [];
    if (!col) return;
    const key = date ? `${field}.${date}` : field;
    const doc = (col === 'flights' ? S.flightDocs : S.stayDocs).find(r => r.id === rid) || {};
    const old = date ? doc[field]?.[date] : doc[field];
    olds.push([col, rid, key, typeof old === 'string' ? old : null]);
    updateRecord(S.tripId, col, rid, { [key]: after }, S.user, S.nickname)
      .catch(err => { console.error(err); toast('儲存失敗，請稍後再試'); });
  });
  return olds.length ? (tid = S.tripId) => Promise.all(olds.map(([col, rid, key, v]) => updateRecord(tid, col, rid, { [key]: v }, S.user, S.nickname))) : null;
}

function onDrop(id, t) {
  if (!t) { toast('沒有放在行程裡，順序沒有改變'); return; }
  // 拖班機、住宿列：只能在當天移動
  if (id.startsWith('ev:')) {
    const src = document.querySelector(`.item[data-iid="${CSS.escape(id)}"]`);
    const o = src && dayOrder(id, t);
    if (!o || !o.was.includes(id)) { toast('這一列只能在當天移動，日期請到交通住宿修改'); return; }
    // 班機、住宿列拖錯了也能按標題列的「復原」
    const back = saveEvSpots(o);
    if (back) undoToast('位置已調整', back);
    return;
  }
  // 從收藏拖過來、放在班機住宿列旁邊：改成放在它前後最近的一站旁邊
  if (id.startsWith('w:') && t.kind === 'item' && t.id.startsWith('ev:')) {
    const o = dayOrder(id, t), k = o ? o.ids.indexOf(id) : -1;
    const near = o && [...o.ids.slice(0, k).reverse().map(x => [x, false]), ...o.ids.slice(k + 1).map(x => [x, true])].find(([x]) => !x.startsWith('ev:') && x !== id);
    if (!near) { toast('沒有放在行程裡，順序沒有改變'); return; }
    t = { kind: 'item', id: near[0], before: near[1] };
  }
  // 從收藏拖過來的地點：拖到日期或某天就排在最後，拖到行程上就插在那個位置
  if (id.startsWith('w:')) {
    const ref = t.kind === 'item' ? findItem(t.id) : null;
    const day = t.kind === 'day' ? t.d : ref?.day;
    if (!day) return;
    // 拖到區域卡片上：加進那一區，放在區域卡片和它後面已排的同區地點之後（和卡片裡按「加入」一樣）
    if (ref?.kind === 'area') { wishToDay(id.slice(2), day, afterArea(S.items, ref.id), { area: ref.area }); return; }
    const list = itemsOfDay(S.items, day);
    const beforeId = ref ? (t.before ? ref.id : list[list.findIndex(x => x.id === ref.id) + 1]?.id) : undefined;
    wishToDay(id.slice(2), day, beforeId);
    return;
  }
  if (t.kind === 'day') { if (t.d) moveItem(id, { day: t.d }); return; }
  // 一般行程：可以放在班機、住宿列的前後，排進來的列也跟著記下新位置
  const o = dayOrder(id, t);
  if (!o) return;
  const stops = o.ids.filter(x => !x.startsWith('ev:')), k = stops.indexOf(id);
  const day = stops.map(findItem).find(x => x && x.id !== id)?.day ?? (o.was.includes(id) ? findItem(id)?.day : null);
  if (!day) { toast('沒有放在行程裡，順序沒有改變'); return; }
  moveItem(id, { day, beforeId: stops[k + 1] }, false, saveEvSpots(o));
}

function stopAll() {
  stopTrips?.(); stopTrips = null;
  expenseWatch.forEach(off => off()); expenseWatch.clear(); retries.clear();
  S.trips = []; S.expenses = new Map(); S.loadingTrips = true; S.covers = {};
}

function syncExpenseWatch() {
  const ids = new Set(S.trips.map(t => t.id));
  expenseWatch.forEach((off, id) => { if (!ids.has(id)) { off(); expenseWatch.delete(id); S.expenses.delete(id); } });
  ids.forEach(id => {
    if (expenseWatch.has(id)) return;
    // 剛建立的旅程還沒寫到伺服器時，讀支出會被安全規則擋下，稍後再試
    expenseWatch.set(id, watchExpenses(id, list => { S.expenses.set(id, list); render(); }, err => {
      expenseWatch.delete(id);
      const n = (retries.get(id) || 0) + 1;
      retries.set(id, n);
      if (n <= 3) setTimeout(syncExpenseWatch, 1500 * n);
      else console.warn('讀取支出失敗', id, err);
    }));
  });
}

// 有封面照的旅程（主檔有 coverAt）才去讀照片；別人換了封面 coverAt 會變，再讀一次
const coverLoading = new Set();
function syncCovers() {
  S.trips.forEach(t => {
    const at = t.raw.coverAt;
    if (!at || S.covers[t.id]?.at === at || coverLoading.has(t.id)) return;
    coverLoading.add(t.id);
    loadCover(t.id).then(c => { if (c) { S.covers[t.id] = c; render(); } }, err => console.warn('讀取封面失敗', t.id, err))
      .finally(() => coverLoading.delete(t.id));
  });
}

function startWatching(user) {
  stopTrips = watchMyTrips(user.uid, raw => {
    S.trips = raw.map(viewTrip);
    S.loadingTrips = false;
    upgradeShareKeys(raw, user.uid);
    syncExpenseWatch();
    syncCovers();
    render();
    refreshOffline();
  }, err => {
    console.error(err);
    S.loadingTrips = false;
    toast('讀取旅程失敗，請重新整理再試');
    render();
  });
}

/* ---------- 動作 ---------- */
const actions = {
  async signIn() {
    S.signingIn = true; S.loginError = ''; render();
    try { await signIn(); } catch (err) { S.loginError = loginErrorText(err); console.error(err); }
    S.signingIn = false; render();
  },
  async copyPageUrl() {
    try { await navigator.clipboard.writeText(location.href); toast('已複製網址，請貼到 Safari 或 Chrome 開啟'); } catch { toast('沒辦法自動複製，請用「⋯」改用瀏覽器開啟'); }
  },
  async signOut() {
    closeSheet();
    // 登出時清掉手機上的旅程資料（P07）
    await clearOffline().catch(err => console.warn('清除離線資料失敗', err));
    // 沒網路開啟時還沒連上 Firebase，記下來等下次連線時再真的登出
    if (S.localOnly) { store.set('pendingLogout', '1'); location.reload(); return; }
    await logOut();
    go('#/');
    toast('已登出');
  },
  account: () => accountSheet(S),
  updates: () => updatesSheet(),
  // 後台：只有管理者看得到按鈕，資料由伺服器再檢查一次
  async admin() {
    adminSheet(null);
    let st;
    try { st = await loadAdminStats(); } catch (err) { st = { error: err.message }; }
    if (sheetOpen() && document.querySelector('#layer h2')?.textContent === '後台') adminSheet(st);
  },
  // 帳號選單在旅程裡打開時，直接重看旅程頁導覽；在首頁就從首頁開始
  tourHome() { if (S.view === 'trip' && curTrip()) actions.tourTrip(); else { closeSheet(); startTour('Home'); } },
  tourTripFromHome() {
    const t = tourTripPick();
    if (!t) return;
    tourNext = true;
    go(`#/trip/${t.id}`);
  },
  tourTrip() { closeSheet(); if (S.tab !== 'plan') { S.tab = 'plan'; render(); window.scrollTo(0, 0); } startTour('Trip'); },
  theme(el) { setTheme(el.dataset.v); },
  // 還沒排的餐提醒：開或關（記在這台裝置）；從快速選單切換時重開選單讓按鈕狀態更新
  mealHint(el) { S.mealHint = el.dataset.v === 'on'; store.set('mealHint', S.mealHint ? 'on' : 'off'); render(); if (el.closest('#layer')) quickSheet(S); else toast('已關掉提醒，可以在快速選單重新打開'); },
  // 標題列的切換鈕：照目前看到的外觀換成另一種
  toggleTheme() { setTheme((S.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark' ? 'light' : 'dark'); },
  quick: () => quickSheet(S),
  install: () => installSheet({ ios: IOS, android: MOBILE && !IOS, inApp: inAppName(), canInstall: S.canInstall, standalone: S.standalone }),
  async installNow() {
    if (!installEvt) { actions.install(); return; }
    closeSheet();
    const e = installEvt; installEvt = null; S.canInstall = false;
    e.prompt();
    const { outcome } = await e.userChoice;
    if (outcome === 'accepted') S.standalone = true; else toast('之後可以在帳號選單找到「加到手機主畫面」');
    render();
  },
  privacy: () => privacySheet(),
  async exportText() {
    const trip = curTrip();
    if (!trip) return;
    if (S.loadingItems || S.loadingMove) { toast('行程還在讀取，請稍等一下再複製'); return; }
    const text = buildTripText(trip, { items: S.items, flights: allFlights(S, trip), stays: allStays(S, trip), transits: S.transitDocs, wishes: S.wishDocs });
    try { await navigator.clipboard.writeText(text); closeSheet(); toast('已複製行程文字，可以直接貼上'); }
    catch { tripTextSheet(text); }
  },
  exportIcs() {
    const trip = curTrip();
    if (!trip) return;
    if (S.loadingItems || S.loadingMove) { toast('行程還在讀取，請稍等一下再下載'); return; }
    const ics = buildIcs(trip, { items: S.items, flights: allFlights(S, trip), stays: allStays(S, trip) });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    a.download = `${trip.name.replace(/[\\/:*?"<>|]/g, '')}.ics`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast('已下載行事曆檔，打開就能加進行事曆');
  },
  delAccount() { if (!S.offline) delAccountSheet(); },
  async yesDelAccount(el) {
    const input = $('#delacc'), box = $('#del-err');
    if (input.value.trim() !== '刪除') { input.classList.add('err'); input.focus(); return; }
    if (S.busy) return;
    S.busy = true; el.disabled = true; el.textContent = '刪除中…';
    try {
      await confirmIdentity();
      const failed = await deleteAccountData(S.user.uid);
      if (failed.length) {
        box.textContent = `這些旅程沒有處理完，帳號先保留：${failed.join('、')}。請稍後再試。`; box.hidden = false;
        el.disabled = false; el.textContent = '再試一次';
        return;
      }
      await clearOffline().catch(err => console.warn('清除離線資料失敗', err));
      await removeAccount();
      closeSheet(); go('#/'); toast('帳號已刪除');
    } catch (err) {
      console.error(err);
      el.disabled = false; el.textContent = '刪除帳號';
      box.textContent = err.code === 'auth/requires-recent-login'
        ? '旅程資料已處理完，但 Google 要求重新登入才能刪除帳號。請登出再登入後，再按一次刪除帳號。'
        : err.code === 'auth/popup-closed-by-user' ? '沒有完成身分確認，帳號沒有刪除。' : '刪除失敗，請稍後再試。';
      box.hidden = false;
    } finally { S.busy = false; }
  },
  hideInstall() { S.hideInstall = true; store.set('hideInstall', String(Date.now())); render(); toast('30 天內不再提示，想加的時候可以在帳號選單找到「加到手機主畫面」'); },
  newTrip() { if (!S.offline) newTripSheet(); },
  ntType(el) { el.parentNode.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b === el)); },
  async saveTrip(el) {
    const form = readTripForm();
    if (!form || S.busy) return;
    S.busy = true; el.disabled = true;
    try {
      const id = await createTrip(form, S.user, S.nickname);
      S.years[form.startDate.slice(0, 4)] = true;
      closeSheet();
      go(`#/trip/${id}`);
      toast('已建立旅程，一起去的人可以在「更多」新增');
    } catch (err) {
      console.error(err); el.disabled = false; toast('建立失敗，請稍後再試');
    }
    S.busy = false;
  },
  async sample(el) {
    if (S.env === 'production' || S.busy) return;
    S.busy = true; el.disabled = true;
    try { await addSampleTrips(S.user, S.nickname); closeSheet(); toast('已加入 6 趟範例旅程'); } catch (err) { console.error(err); el.disabled = false; toast('載入失敗'); }
    S.busy = false;
  },
  open(el) { go(`#/trip/${el.dataset.id}`); },
  home() { go('#/'); },
  dlInfo() { const trip = curTrip(); if (trip && S.dl[trip.id]) dlSheet(S, trip); },
  async download() {
    const trip = curTrip();
    if (!trip || S.offline || S.dlBusy) return;
    closeSheet();
    S.dlBusy = trip.id; render();
    try {
      S.dl[trip.id] = await downloadTrip(trip.id, S.user.uid);
      toast('已下載，沒有網路也能查看這趟旅程');
    } catch (err) { console.error(err); toast('下載失敗，請稍後再試'); }
    S.dlBusy = null; render();
  },
  reloadPage: () => location.reload(),
  stat(el) { S.stats[el.dataset.k] = el.getAttribute('aria-expanded') !== 'true'; render(); },
  filter(el) { S.filter = el.dataset.v; render(); },
  year(el) {
    const y = el.dataset.y;
    const open = el.getAttribute('aria-expanded') === 'true';
    S.years[y] = !open; render();
  },
  tab(el) { S.tab = el.dataset.v; render(); window.scrollTo(0, 0); },
  day(el) { S.days[+el.dataset.d] = el.getAttribute('aria-expanded') !== 'true'; render(); },
  // 電腦版：收藏蓋在地圖右邊，按「收藏」打開或收起
  // 「全部」同時清掉清單篩選；清單再按一次取消
  wstat(el) { S.wstat = el.dataset.v; if (!el.dataset.v) S.wlist = ''; render(); },
  wlist(el) { S.wlist = S.wlist === el.dataset.v ? '' : el.dataset.v; render(); },
  wgToggle(el) { const a = el.dataset.area; if (S.wopen.has(a)) S.wopen.delete(a); else S.wopen.add(a); render(); },
  wishOpen() { S.wishOpen = !S.wishOpen; if (!S.wishOpen) S.wboxList = ''; render(); },
  // 搜尋此區域：只篩已載入的收藏，不查 Google；行程欄和面板維持原樣，按「看清單」才打開收藏
  wboxRun(el) { const [s, w, n, e, z] = el.dataset.box.split(',').map(Number); S.wbox = { s, w, n, e, z }; S.wboxList = ''; render(); },
  wboxList(el) {
    S.wboxList = el.dataset.v || '';
    if (S.wboxList) { if (S.wide) S.wishOpen = true; else { S.mside = 'wish'; if ($('.mplan') && (S.sheet === 'peek' || S.card)) { S.sheet = 'half'; S.card = null; } } }
    render();
  },
  wboxClear() { S.wbox = null; S.wboxList = ''; render(); },
  pday(el) { S.pday = +el.dataset.d; S.mapFocus = ''; render(); },
  // 天數列的 ‹ ›：一次捲大約七成寬
  dpScroll(el) { const row = el.parentNode.querySelector('.dpills'); row?.scrollBy({ left: +el.dataset.v * row.clientWidth * 0.7, behavior: 'smooth' }); },
  // 資訊卡：關閉；Google 地點的「加入行程」先問哪一天，「加入收藏」直接加
  cardClose() { closeCard(); },
  // 給司機看：蓋在資訊卡上的視窗，關掉後資訊卡、日期、清單捲動位置都不變
  // 有當地語言（韓、日、泰、越）的地點有綁定 Google 地點，就一打開自動查當地語言（只顯示不保存）
  driver(el) {
    const t = curTrip(), d = t && driverData(S, t, el.dataset.k, el.dataset.id);
    if (!d) return;
    S.drv = d;
    showDriver(d);
    if (d.lang && d.pid && !S.offline && mapsKey) actions.drvLocal();
  },
  // 給司機看查當地語言：打開時自動查，查不到時可按「顯示韓文」等重試，查到的名稱、地址只放在 S.drv（不存）
  async drvLocal() {
    const d = S.drv;
    if (!d?.lang || d.busy || d.local) return;
    const tok = {};
    showDriver(S.drv = { ...d, busy: true, miss: false, tok });
    let local = null, err = false;
    try { local = await (await import('./ui/map.js')).localPlace(d, d.lang); } catch (e) { console.error(e); err = true; }
    // 查詢中關掉、換了別的地點，或開了別的視窗（例如編輯表單）就不重畫，免得蓋掉別的視窗
    if (S.drv?.tok !== tok || !$('#layer .drvname')) return;
    showDriver(S.drv = { ...d, busy: false, tok: null, local, miss: !local });
    if (err) toast('查詢失敗，請稍後再試');
  },
  async drvCopy() {
    const text = S.drv && driverText(S.drv);
    if (!text) return;
    try { await navigator.clipboard.writeText(text); toast('已複製'); } catch { toast('沒辦法自動複製，請長按名稱或地址選取'); }
  },
  async cardPlace(el) {
    const c = S.card;
    if (c?.kind !== 'place' || !c.p) return;
    // 「加入第 N 天 ▾」先跳出要加在哪一天（預設目前看的那天）
    if (el.dataset.k === 'placePick') { await placeAct('placePick', c.p, nowDay()); return; }
    if (await placeAct(el.dataset.k, c.p, el.dataset.k === 'placeAdd' ? nowDay() : 0)) closeCard();
  },
  timeWord(el) { const t = $('#n-time'); if (t) { t.value = el.dataset.v; t.classList.remove('err'); } },
  // 設成某一站的備案，或修改什麼時候改去
  async backupSet(el) {
    const id = el.dataset.id, of = el.dataset.of || $('#bk-of')?.value;
    if (!of || S.busy || S.offline) return;
    S.busy = true;
    try {
      await updateItem(S.tripId, id, { backupOf: of, backupWhen: $('#bk-when')?.value.trim() || '' }, S.user, S.nickname);
      closeSheet(); toast(el.dataset.of ? '已儲存' : '已設成備案');
    } catch (err) { console.error(err); toast('儲存失敗，請稍後再試'); }
    S.busy = false;
  },
  // 備案改回正式行程：排回時間軸，放在原本那一站的後面
  async backupOff(el) {
    const it = findItem(el.dataset.id);
    if (!it || S.busy || S.offline) return;
    const main = findItem(it.backupOf), day = main ? main.day : it.day;
    const items = S.items.map(x => (x.id === it.id ? { ...x, backupOf: '', day } : x));
    const list = itemsOfDay(items, day).filter(x => x.id !== it.id), at = list.findIndex(x => x.id === main?.id);
    S.busy = true;
    try {
      await updateItem(S.tripId, it.id, { backupOf: '', backupWhen: '', day }, S.user, S.nickname);
      await saveMoves(S.tripId, planMove(items, it.id, { day, beforeId: list[at + 1]?.id }), S.user, S.nickname);
      closeSheet(); toast('已排回時間軸');
    } catch (err) { console.error(err); toast('儲存失敗，請稍後再試'); }
    S.busy = false;
  },
  // 點一站：在卡片下方展開備註、編輯、刪除；Google 即時資訊要按「查看即時景點資訊」才查（最貴的一級，不自動查）。再點一次收起
  itemOpen(el) {
    const id = el.dataset.id, it = findItem(id), t = curTrip();
    if (S.offline || !it) return;
    if (S.openIt === id) { S.openIt = ''; S.live = null; render(); return; }
    const canDel = !!(t && canDelRecord(t, it)), xy = Number.isFinite(it.lat) && Number.isFinite(it.lng);
    S.openIt = id; S.live = { id, st: mapsKey && xy ? 'idle' : 'none', canDel }; render();
  },
  // 查看即時景點資訊：查到的只放在畫面上、不存資料庫；同一站 30 分鐘內再查用剛剛的結果（ui/map.js liveMemo）；查詢中再按不會重查
  async itemLive(el) {
    const id = el.dataset.id, it = findItem(id), L = S.live;
    if (S.offline || !it || L?.id !== id || L.st !== 'idle') return;
    S.live = { ...L, st: 'load' }; render();
    let d = null;
    try { d = await (await import('./ui/map.js')).placeLive(it); } catch (err) { console.error(err); }
    if (S.live?.id !== id) return;
    S.live = { ...S.live, st: d ? 'ok' : 'miss', d }; render();
    // 沒有地點代碼的站，這次用名稱找到（離座標 500 公尺內）就補存代碼，下次直接用代碼查；只補空的，不覆蓋
    // 查詢期間這一站可能被改過（自己或旅伴改了名稱、位置、選了別的地點）：用最新的資料再對一次，一樣才補
    const now = findItem(id);
    const same = now && !now.placeId && now.title === it.title && now.lat === it.lat && now.lng === it.lng;
    if (d?.placeId && same) updateItem(S.tripId, id, { placeId: d.placeId }, S.user, S.nickname).catch(console.error);
  },
  // 照片：按了才放圖片（圖片載入時 Google 才算照片費用）
  livePhoto() { if (S.live?.d?.photo) { S.live = { ...S.live, photo: true }; render(); } },
  // 電腦版資訊卡（搜尋或點地圖上的店家）：按了才查評分、營業時間、電話、網站
  cardLive() {
    const c = S.card, p = c?.kind === 'place' ? c.p : null;
    if (S.offline || !p?.pid || p.more || p.loading) return;
    import('./ui/map.js').then(m => m.cardMore(p)).catch(console.error);
  },
  cardPhoto() { const c = S.card; if (c?.kind === 'place' && c.p?.photo) { S.card = { ...c, p: { ...c.p, showPhoto: true } }; render(); } },
  mapFocus(el) {
    // 再按同一個地點：先清掉再設回去，地圖才會重新打開它的說明
    if (S.mapFocus && S.mapFocus === el.dataset.id) { S.mapFocus = ''; render(); }
    S.mapFocus = el.dataset.id || '';
    // 只看某區時點了別區的地點，改回看全部，地圖上才有那根針
    if (S.mapArea && S.wishDocs.find(p => 'w:' + p.id === S.mapFocus && p.area !== S.mapArea)) S.mapArea = '';
    if (S.mapFocus) S.side = 'map'; render(); if (!S.wide) $('#mapslot')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); },
  // 地圖只看某個區域的收藏地點；再按一次看全部
  mapArea(el) {
    const a = el.dataset.area || '';
    S.mapArea = S.mapArea === a ? '' : a; S.mapFocus = '';
    if (S.mapArea) S.side = 'map';
    render(); if (!S.wide && S.mapArea) $('#mapslot')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
  areaSheet(el) { if (!S.offline) areaSheet(S, el.dataset.area || '', el.dataset.wid || ''); },
  // 存區域：勾的地點放進這區，沒勾的移出；改名時，已排進行程的同區域行程也一起改
  async areaSave(el) {
    const old = el.dataset.area || '', drop = !!el.dataset.drop;
    const inp = $('#a-name'), name = drop ? '' : inp.value.trim();
    if (!drop && !name) { inp.classList.add('err'); inp.focus(); return; }
    if (S.busy || S.offline) return;
    const on = new Set(drop ? [] : [...document.querySelectorAll('[data-apick]:checked')].map(c => c.dataset.apick));
    const wish = S.wishDocs.filter(p => (on.has(p.id) ? p.area !== name : old && p.area === old)).map(p => [p.id, on.has(p.id) ? name : '']);
    const its = old && name !== old ? S.items.filter(it => it.area === old) : [];
    S.busy = true; el.disabled = true;
    try {
      await Promise.all([
        ...wish.map(([id, area]) => updateRecord(S.tripId, 'wishlist', id, { area }, S.user, S.nickname)),
        // 取消區域時，排在各天的區域卡片一起拿掉；已排進時間軸的地點留著
        ...its.map(it => (it.kind === 'area' ? (drop ? deleteItem(S.tripId, it.id) : updateItem(S.tripId, it.id, { area: name, title: name }, S.user, S.nickname)) : updateItem(S.tripId, it.id, { area: name }, S.user, S.nickname))),
      ]);
      if (S.mapArea === old) S.mapArea = '';
      closeSheet();
      toast(drop ? `已取消「${old}」，地點留在收藏` : `已儲存「${name}」`);
    } catch (err) { console.error(err); el.disabled = false; toast('沒有儲存成功，請稍後再試'); }
    S.busy = false;
  },
  async areaNear(el) {
    if (S.busy || S.offline) return;
    S.busy = true; el.disabled = true;
    try { await groupNear(await exactNow(S.wishDocs.filter(p => !p.area).map(p => p.id))); } finally { S.busy = false; el.disabled = false; }
  },
  // 依行政區重新分區：每個有位置的地點查所在的區（例如「海雲臺區」），先列出改前改後，按套用才寫入
  async areaDist(el) {
    if (S.busy || S.offline || !mapsKey) return;
    S.busy = true; el.disabled = true;
    const tid = S.tripId;
    const memo = new Map(), list = [];
    let off = false;
    try {
      // 匯入時從網址抓的大約位置不準，先查準再判斷在哪一區；查不準的地點不改
      const xy = await exactNow(S.wishDocs.filter(p => !p.exact && !p.placeId).map(p => p.id));
      const sure = p => !!p.placeId || (!!p.exact && Number.isFinite(p.lat) && Number.isFinite(p.lng));
      const pts = [
        ...S.wishDocs.map(p => ({ src: 'wish', p: xy.has(p.id) ? { ...p, ...xy.get(p.id), exact: true } : p })),
        ...S.items.filter(it => it.kind !== 'area' && it.type !== 'transport').map(it => ({ src: 'item', p: it })),
      ].filter(x => sure(x.p));
      const m = await import('./ui/map.js');
      const look = async x => {
        const k = x.p.placeId || `${x.p.lat},${x.p.lng}`;
        if (!memo.has(k)) memo.set(k, m.districtOf(x.p));
        const d = await memo.get(k);
        if (d === 'off') { off = true; return; }
        if (d && d !== x.p.area) list.push({ src: x.src, id: x.p.id, title: x.p.title, from: x.p.area || '', to: d });
      };
      toast(`正在查 ${pts.length} 個地點在哪一區…`);
      for (let i = 0; i < pts.length && !off; i += 4) await Promise.all(pts.slice(i, i + 4).map(look));
    } catch (err) { console.error(err); }
    S.busy = false; el.disabled = false;
    if (tid !== S.tripId) return;
    if (off) { toast('要在 Google Cloud 啟用 Places API (New) 才能查行政區'); return; }
    if (!list.length) { toast('區域都和行政區一樣，不用改'); return; }
    S.distPlan = list;
    areaDistSheet(list);
  },
  async areaDistApply(el) {
    const list = S.distPlan || [];
    if (S.busy || S.offline || !list.length) return;
    const pick = list.filter((_, i) => $(`[data-dpick="${i}"]`)?.checked);
    if (!pick.length) { closeSheet(); return; }
    S.busy = true; el.disabled = true;
    // 區域卡片：原本那區的地點全部換到新區時，卡片跟著改成換最多的那個區名
    const left = new Set([...S.wishDocs.map(p => ['wish', p.id, p.area]), ...S.items.filter(it => it.kind !== 'area').map(it => ['item', it.id, it.area])]
      .filter(([src, id, a]) => a && !pick.some(x => x.src === src && x.id === id)).map(x => x[2]));
    const cardTo = new Map();
    for (const x of pick) {
      if (!x.from || left.has(x.from)) continue;
      const c = cardTo.get(x.from) || new Map();
      c.set(x.to, (c.get(x.to) || 0) + 1);
      cardTo.set(x.from, c);
    }
    const top = c => [...c].sort((a, b) => b[1] - a[1])[0][0];
    try {
      await Promise.all([
        ...pick.map(x => (x.src === 'wish' ? updateRecord(S.tripId, 'wishlist', x.id, { area: x.to }, S.user, S.nickname) : updateItem(S.tripId, x.id, { area: x.to }, S.user, S.nickname))),
        ...S.items.filter(it => it.kind === 'area' && cardTo.has(it.area)).map(it => { const to = top(cardTo.get(it.area)); return updateItem(S.tripId, it.id, { area: to, title: to }, S.user, S.nickname); }),
      ]);
      if (cardTo.has(S.mapArea)) S.mapArea = '';
      S.distPlan = null;
      closeSheet();
      toast(`${pick.length} 個地點換好區域了，不滿意可以按區域旁的 ⋯ 自己改`);
    } catch (err) { console.error(err); el.disabled = false; toast('沒有改完，請稍後再試'); }
    S.busy = false;
  },
  areaAdd(el) {
    const t = curTrip(), area = el.dataset.area;
    if (!t || !area || S.offline) return;
    S.pick = { kind: 'area', area };
    daySheet(S, t, { kind: 'area', area, title: `「${area}」`, ...centerOf(S.wishDocs.filter(p => p.area === area)) }, 'area');
  },
  // 「要加在哪一天」點了某一天：先選起來，下面改顯示那天會排在哪裡，按「加入」才寫入
  dayChoose(el) {
    const t = curTrip(), d = +el.dataset.d;
    if (!t || !S.pick?.pp || !d) return;
    S.pick.day = d;
    daySheet(S, t, S.pick.pp, S.pick.sk);
  },
  // 「要加在哪一天」選好了：照剛才按的是收藏、區域還是地圖上的點來加
  // 單一地點的「會排在」下拉選單選了哪個位置（沒有選單時照最順路）
  async dayPick(el) {
    const k = S.pick, day = +el.dataset.d, pos = $('#dp-pos'), before = pos ? pos.value : undefined;
    if (!k || !day) return;
    S.pick = null; closeSheet();
    if (k.kind === 'moveNew') {
      const it = findItem(k.id);
      if (it) moveItem(k.id, { day, beforeId: before ?? bestSpot(itemsOfDay(S.items, day).filter(x => x.id !== k.id), it).beforeId });
      return;
    }
    if (k.kind === 'wish') { if (await wishToDay(k.id, day, before ?? '') && S.card?.kind === 'wish') closeCard(); }
    else if (k.kind === 'area') await areaToDay(k.area, day);
    else if (k.kind === 'place' && await placeAct('placeAdd', k.p, day, before ?? '')) { if (S.card?.kind === 'place') closeCard(); else import('./ui/map.js').then(m => m.clearPlace()).catch(console.error); }
  },
  // 加一站「回飯店」：帶入這天住的那間，先選排在哪裡再加入（同一天可以加好幾筆）
  backHotel(el) {
    const t = curTrip(), d = +el.dataset.d, s = t && hotelOf(S, t, d);
    if (!s || S.offline) return;
    const p = { title: s.name, pid: s.gid || s.placeId || '', url: '', type: 'stay', stay: true, ...(Number.isFinite(s.lat) ? { lat: s.lat, lng: s.lng } : {}) };
    pickSheet({ kind: 'place', p, day: d }, p, 'place');
  },
  async pickWish() {
    const k = S.pick;
    S.pick = null; closeSheet();
    if (k?.kind === 'place' && await placeAct('placeWish', k.p)) { if (S.card?.kind === 'place') closeCard(); else import('./ui/map.js').then(m => m.clearPlace()).catch(console.error); }
  },
  // 附近模式：查這個區域的地點現在有沒有營業
  hoursCheck(el) { fetchHours(el.dataset.area); },
  // 我在附近：用手機定位，區域卡片裡的地點照離我多遠排；再按一次關閉
  nearMe(el) {
    if (S.here && !el.dataset.again) { S.here = null; render(); return; }
    if (!navigator.geolocation) { toast('這台裝置沒辦法定位'); return; }
    el.disabled = true;
    navigator.geolocation.getCurrentPosition(pos => {
      S.here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      render();
    }, err => {
      el.disabled = false;
      toast(err.code === 1 ? '要允許網站使用位置，才能照距離排（可到瀏覽器的網站設定打開）' : '暫時定位不到，請稍後再試');
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  },
  // 逛過打勾：存在收藏，回來寫遊記也看得到
  async wishSeen(el) {
    const p = S.wishDocs.find(x => x.id === el.dataset.id);
    if (!p || S.offline) return;
    el.disabled = true;
    try { await updateRecord(S.tripId, 'wishlist', p.id, { visited: !p.visited }, S.user, S.nickname); } catch (err) { console.error(err); el.disabled = false; toast('沒有儲存成功，請稍後再試'); }
  },
  async undo() {
    const top = undoTop();
    $('#toastSlot').innerHTML = '';
    if (!top || S.offline || S.busy) return;
    undoList.splice(undoList.indexOf(top), 1);
    syncUndo();
    S.busy = true;
    try { await top.fn(); toast('已復原'); } catch (err) { console.error(err); toast('沒有復原成功，請稍後再試'); } finally { S.busy = false; }
  },
  // 把這天某個區域的行程一次拿掉（例如不小心整區加到同一天）；地點還在收藏，可以復原
  async areaDrop(el) {
    if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = '再按一次確定移除'; return; }
    if (S.busy || S.offline) return;
    const area = el.dataset.area, d = +el.dataset.d;
    const list = S.items.filter(x => x.day === d && x.area === area).map(x => [x.id, raw.get(x.id)]).filter(([, v]) => v);
    const tid = S.tripId;
    S.busy = true;
    try {
      await Promise.all(list.map(([id]) => deleteItem(tid, id)));
      closeSheet();
      undoable(tid, `已從第 ${d} 天移除「${area}」的 ${list.length} 個行程`, t => Promise.all(list.map(([id, v]) => restoreItem(t, id, v))));
    } catch (err) { console.error(err); toast('沒有移除完，請稍後再試'); }
    S.busy = false;
  },
  areaOpen(el) { S.areaOpen = { ...S.areaOpen, [el.dataset.id]: !S.areaOpen?.[el.dataset.id] }; render(); },
  // 區域卡片的「地圖看這區」：電腦切到右邊地圖，手機換到有地圖的收藏
  areaMap(el) {
    const a = el.dataset.area || '';
    S.mapArea = S.mapArea === a ? '' : a; S.mapFocus = '';
    if (S.mapArea) { S.side = 'map'; if (!S.wide) { S.mside = 'wish'; window.scrollTo(0, 0); } }
    render();
  },
  // 區域卡片裡按「加入」：排進時間軸，接在這張卡片（和先前加入的）後面
  areaMust(el) {
    const card = findItem(el.dataset.id);
    if (!card) return;
    el.disabled = true;
    wishToDay(el.dataset.wid, card.day, afterArea(S.items, card.id), { area: card.area }).then(ok => { if (!ok) el.disabled = false; });
  },
  areaMove(el) { const t = curTrip(); if (t && !S.offline) areaMoveSheet(S, t, el.dataset.area, +el.dataset.d); },
  moveArea(el) { closeSheet(); moveArea(el.dataset.area, +el.dataset.from, +el.dataset.d); },
  side(el) { S.side = el.dataset.v; store.set('side', S.side); render(); },
  // 手機版地圖下面切換行程或收藏：捲到地圖剛好貼在上方，下面就是清單
  mside(el) {
    S.mside = el.dataset.v;
    if (S.mside !== 'wish') S.wboxList = '';
    // 手機底部面板收合時，切換後打開到半展開才看得到清單
    if ($('.mplan') && (S.sheet === 'peek' || S.card)) { S.sheet = 'half'; S.card = null; }
    render();
    if ($('.mplan')) return;
    const d = $('.dpills'); window.scrollTo(0, d ? d.getBoundingClientRect().bottom + scrollY - 58 : 0);
  },
  jump(el) {
    const d = +el.dataset.d;
    S.days[d] = true; render();
    document.getElementById('day' + d)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  itemMenu(el) {
    const it = findItem(el.dataset.id), trip = curTrip();
    if (it && trip && !S.offline) itemMenuSheet(S, trip, it, canDelRecord(trip, it));
  },
  moveTo(el) { closeSheet(); moveItem(el.dataset.id, { day: +el.dataset.d }); },
  // 新增同行者後，把勾選的平均分攤支出加上這個人重新平均；可以復原
  async mateApply(el) {
    const trip = curTrip(), pid = el.dataset.id, tid = S.tripId;
    const ids = [...document.querySelectorAll('[data-mate]:checked')].map(x => x.dataset.mate);
    if (!trip || S.busy) return;
    if (!ids.length) { closeSheet(); return; }
    const list = mateShares(S, trip, pid, ids);
    S.busy = true; el.disabled = true;
    try {
      await Promise.all(list.map(([id, now]) => updateRecord(tid, 'expenses', id, { personalShares: now, splitMode: 'equal' }, S.user, S.nickname)));
      closeSheet();
      undoable(tid, `已加進 ${list.length} 筆支出`, t => Promise.all(list.map(([id, , old]) => updateRecord(t, 'expenses', id, { personalShares: old }, S.user, S.nickname))));
    } catch (err) { console.error(err); el.disabled = false; toast('沒有更新成功，請稍後再試'); }
    S.busy = false;
  },
  // 時間軸上直接點時間：只改時間與停留多久，改完可以復原
  quickTime(el) { const it = findItem(el.dataset.id); if (it && !S.offline) quickTimeSheet(it); },
  async saveQuickTime(el) {
    const v = readQuickTime(), it = findItem(el.dataset.id), tid = S.tripId;
    if (!v || !it || S.busy) return;
    const old = { reservationTime: it.time || '', timeText: it.timeText || '' };
    S.busy = true; el.disabled = true;
    try {
      await updateItem(tid, it.id, v, S.user, S.nickname);
      closeSheet();
      undoable(tid, '已改時間', t => updateItem(t, it.id, old, S.user, S.nickname));
    } catch (err) { console.error(err); el.disabled = false; toast('儲存失敗，請稍後再試'); }
    S.busy = false;
  },
  // ⋯ 選單調整順序；上移、下移後選單留著（更新目前第幾站），可以連按
  stepMove(el) {
    const id = el.dataset.id, how = el.dataset.how;
    const t = stepTarget(S.items, id, how, how === 'after' ? $('#mv-after')?.value : '');
    if (!t) { toast('已經在這個位置了'); return; }
    moveItem(id, t);
    const it = findItem(id), trip = curTrip();
    if ((how === 'up' || how === 'down') && it && trip) itemMenuSheet(S, trip, it, canDelRecord(trip, it)); else closeSheet();
  },
  editItem(el) { const it = findItem(el.dataset.id); if (it) { itemFormSheet(it.day || 1, it, tripNear(), areaNames(), ticketNames()); showBound(it); } },
  addItem(el) { if (!S.offline) itemFormSheet(+el.dataset.d, null, tripNear(), areaNames(), ticketNames()); },
  // 右下角「＋」：電腦切到右邊的地圖並捲過去，手機打開全螢幕地圖
  mapSearch() {
    if (S.offline) return;
    if (S.wide) { S.side = 'map'; store.set('side', S.side); } else S.mapFull = true;
    render();
    if (S.wide) import('./ui/map.js').then(m => m.showSearch()).catch(console.error);
  },
  mapClose() { S.mapFull = false; render(); },
  importSheet() { S.imp = null; importSheet(); },
  // 勾選的地點加進收藏，再到 /api/place 查座標；查不到座標也照樣留在清單
  async doImport(el) {
    if (!S.imp || S.busy || S.offline) return;
    const picked = [...document.querySelectorAll('[data-imp]:checked')].map(c => S.imp[+c.dataset.imp]);
    if (!picked.length) { toast('請先勾選要匯入的地點'); return; }
    const mode = $('input[name="imp-area"]:checked')?.value || '';
    S.busy = true; el.disabled = true; el.textContent = '匯入中…';
    try {
      const todo = [], ids = [];
      for (const p of picked) {
        const old = p.moveId && findItem(p.moveId);
        const xy = coordsFromUrl(p.url) || (old && old.lat !== null ? { lat: old.lat, lng: old.lng } : {});
        const ref = await addRecord(S.tripId, 'wishlist', { title: p.title.slice(0, 60), note: p.note.slice(0, 200), url: p.url, list: p.list || '', area: mode === 'list' ? (p.list || '').slice(0, 20) : '', ...xy }, S.user, S.nickname);
        if (old) await deleteItem(S.tripId, old.id);
        ids.push(ref.id);
        if (!xy.lat) todo.push({ ...p, id: ref.id });
      }
      S.imp = null; S.busy = false; // 查位置要一段時間，不擋其他操作
      closeSheet();
      if (!todo.length && mode !== 'dist') { toast(`已加入收藏 ${picked.length} 個`); return; }
      toast(`已加入收藏 ${picked.length} 個，正在查位置…`);
      const found = await findCoords(todo, fetch, (i, c) => { if (c) updateRecord(S.tripId, 'wishlist', todo[i].id, c, S.user, S.nickname).catch(console.error); });
      const n = found.filter(Boolean).length;
      if (mode === 'dist') {
        const xy = new Map(todo.map((p, i) => [p.id, found[i]]).filter(x => x[1]));
        await groupDist(ids, xy); return;
      }
      toast(n === todo.length ? `${picked.length} 個地點都找到位置了` : `有 ${todo.length - n} 個地點找不到位置，不會出現在地圖上`);
    } catch (err) { console.error(err); if (S.imp) S.busy = false; toast('匯入失敗，請稍後再試'); }
  },
  // 地圖上想去地點的彈出框：直接加到目前看的那天
  async wishDay(el) { const d = +el.dataset.d; if (d && !S.offline) await wishToDay(el.dataset.id, d); },
  // 「加入第 N 天」：直接加到目前看的那天，加完收掉資訊卡；提示列可以「改到別天」
  async wishAdd(el) {
    if (S.offline || !S.wishDocs.some(x => x.id === el.dataset.id)) return;
    el.disabled = true;
    const ok = await wishToDay(el.dataset.id, nowDay());
    if (ok && S.card) closeCard(); else el.disabled = false;
  },
  // 「加入第 N 天 ▾」：先跳出要加在哪一天（預設 data-d 那天），看過會排在哪裡再加入
  wishPick(el) {
    const t = curTrip(), p = S.wishDocs.find(x => x.id === el.dataset.id);
    if (!t || !p || S.offline) return;
    pickSheet({ kind: 'wish', id: p.id, day: +el.dataset.d || 0 }, p, 'wish');
  },
  // 剛自動加好的地點：換到別天
  addedMove() {
    const t = curTrip(), it = S.added && S.added.tid === S.tripId ? findItem(S.added.id) : null;
    $('#toastSlot').innerHTML = '';
    if (!t || !it || S.offline) return;
    pickSheet({ kind: 'moveNew', id: it.id }, it, 'moved');
  },
  addedUndo() { closeSheet(); S.pick = null; actions.undo(); },
  async wishDel(el) {
    if (!el.dataset.sure) { el.dataset.sure = '1'; el.classList.add('sure'); el.textContent = '確定移除'; return; }
    if (S.busy) return;
    S.busy = true;
    try { await deleteRecord(S.tripId, 'wishlist', el.dataset.id); toast('已從收藏移除'); } catch (err) { console.error(err); toast('移除失敗，請稍後再試'); }
    S.busy = false;
  },
  // 先前匯入在「還沒排天數」的 Google 地圖地點搬到收藏
  async wishMove(el) {
    if (S.busy || S.offline) return;
    const have = new Set(S.wishDocs.map(p => p.url));
    const its = S.items.filter(it => it.day === 0 && isMapLink(it.address));
    S.busy = true; el.disabled = true;
    try {
      for (const it of its) {
        if (!have.has(it.address)) {
          const xy = it.lat !== null && it.lng !== null ? { lat: it.lat, lng: it.lng } : {};
          await addRecord(S.tripId, 'wishlist', { title: it.title, note: it.note, url: it.address, list: '', ...xy }, S.user, S.nickname);
          have.add(it.address);
        }
        await deleteItem(S.tripId, it.id);
      }
      S.pday = 1;
      toast(`已把 ${its.length} 個地點搬到收藏`);
    } catch (err) { console.error(err); el.disabled = false; toast('沒有搬完，請稍後再試'); }
    S.busy = false;
  },
  async saveItem(el) {
    const form = readItemForm();
    if (!form || S.busy) return;
    const day = +el.dataset.d, id = el.dataset.id, tid = S.tripId;
    S.busy = true; el.disabled = true;
    try {
      // 從候選地點選了新地點：區域改用新地址的區
      if ('lat' in form) { const d = await districtArea(form); if (d) form.area = d; }
      // 改了地址，舊的座標就不準了
      const old = id && findItem(id);
      if (id) await updateItem(S.tripId, id, old && old.address !== form.address && old.lat !== null && !('lat' in form) ? { ...form, lat: null, lng: null, exact: false, placeId: '', geoAt: 0 } : form, S.user, S.nickname);
      const ref = id ? null : await addItem(tid, { ...form, day, order: nextOrder(S.items, day) }, S.user, S.nickname);
      S.days[day] = true; S.pday = day;
      closeSheet();
      if (ref) undoable(tid, '已加入行程', t => deleteItem(t, ref.id)); else toast('已儲存');
    } catch (err) { console.error(err); el.disabled = false; toast('儲存失敗，請稍後再試'); }
    S.busy = false;
  },
  // 自己輸入的地點先放收藏（還沒決定哪一天）：一句提示併進備註，其他設定留到排進行程時再填
  async saveItemWish(el) {
    const form = readItemForm();
    if (!form || S.busy) return;
    const tid = S.tripId, { lat, lng, exact, placeId, geoAt } = form;
    // 收藏靠連結對應行程（判斷已排第幾天、加入時帶地址），手打地址或只有名稱就換成 Google 地圖搜尋連結
    const url = isMapLink(form.address) ? form.address : placeUrl(form.address || form.title);
    S.busy = true; el.disabled = true;
    try {
      if (exact) { const d = await districtArea(form); if (d) form.area = d; }
      const ref = await addRecord(tid, 'wishlist', { title: form.title, note: [form.tip, form.note].filter(Boolean).join('\n'), url, list: '', area: form.area, ...(exact ? { lat, lng, exact, placeId, geoAt } : {}) }, S.user, S.nickname);
      closeSheet();
      undoable(tid, '已放進收藏', t => deleteRecord(t, 'wishlist', ref.id));
    } catch (err) { console.error(err); el.disabled = false; toast('沒有加成功，請稍後再試'); }
    S.busy = false;
  },
  // 永久刪除：行程拿掉，收藏裡同一個地點也一起刪（別天還排著就留著）
  async delItem(el) {
    // 第一次按只換成確認文字，再按一次才真的刪除
    if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = '再按一次確定刪除'; return; }
    if (S.busy) return;
    S.busy = true;
    const id = el.dataset.id, data = raw.get(id), tid = S.tripId, it = findItem(id);
    const url = it && it.kind !== 'area' && isMapLink(it.address) ? it.address : '';
    const wish = url && !S.items.some(x => x.id !== id && x.address === url) ? S.wishDocs.filter(w => w.url === url) : [];
    try {
      await deleteItem(tid, id);
      await Promise.all(wish.map(w => deleteRecord(tid, 'wishlist', w.id)));
      closeSheet(); if (S.card?.id === id) closeCard();
      const msg = wish.length ? '已刪除，收藏裡的也一起刪了' : '已刪除';
      if (data) undoable(tid, msg, async t => { await restoreItem(t, id, data); await Promise.all(wish.map(w => restoreRecord(t, 'wishlist', w.id, w))); });
      else toast(msg);
    } catch (err) { console.error(err); toast('刪除失敗，請稍後再試'); }
    S.busy = false;
  },
  // 移回收藏：從行程拿掉，地點留在收藏；原本不在清單的先加進去
  async backToWish(el) {
    const id = el.dataset.id, it = findItem(id), data = raw.get(id), tid = S.tripId;
    if (S.busy || S.offline || !it) return;
    S.busy = true;
    const url = isMapLink(it.address) ? it.address : '';
    try {
      let wid = '';
      if (!url || !S.wishDocs.some(w => w.url === url)) {
        // 座標照原本查到的時間存，30 天到期一樣會重查
        const xy = Number.isFinite(it.lat) && Number.isFinite(it.lng) ? { lat: it.lat, lng: it.lng, ...(it.exact ? { exact: true, placeId: it.placeId || '', geoAt: it.geoAt || Date.now() } : {}) } : {};
        wid = (await addRecord(tid, 'wishlist', { title: it.title, note: it.note || '', url, list: '', area: it.area || '', ...xy }, S.user, S.nickname)).id;
      }
      await deleteItem(tid, id);
      closeSheet(); if (S.card?.id === id) closeCard();
      undoable(tid, `「${it.title}」已移回收藏`, async t => { if (data) await restoreItem(t, id, data); if (wid) await deleteRecord(t, 'wishlist', wid); });
    } catch (err) { console.error(err); toast('沒有移成功，請稍後再試'); }
    S.busy = false;
  },
  reveal(el) { S.reveal[el.dataset.k] = !S.reveal[el.dataset.k]; render(); },
  pickSeg(el) { el.parentNode.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b === el)); legDefaultDate(el); },
  flightForm(el) {
    const trip = curTrip();
    if (!trip || S.offline) return;
    const f = allFlights(S, trip).find(x => x.id === el.dataset.id);
    flightFormSheet(trip, f, canDelRecord(trip, f));
  },
  stayForm(el) {
    const trip = curTrip();
    if (!trip || S.offline) return;
    const s = allStays(S, trip).find(x => x.id === el.dataset.id);
    stayFormSheet(trip, s, canDelRecord(trip, s));
  },
  saveFlight: el => saveRecord(el, 'flights', readFlightForm(), allFlights, ['已新增航段，會依起飛時間排序', '已更新航段']),
  saveStay: el => saveRecord(el, 'stays', readStayForm(), allStays, ['已新增住宿，會依入住日排序', '已更新住宿']),
  delFlight: el => removeRecord(el, 'flights', '已刪除航段'),
  delStay: el => removeRecord(el, 'stays', '已刪除住宿'),
  // 票券：截圖壓小後存在資料裡；S.tkImg 是表單上目前選的圖
  ticketForm(el) {
    const trip = curTrip();
    if (!trip || S.offline) return;
    const t = S.ticketDocs.find(x => x.id === el.dataset.id);
    S.tkImg = t?.img || '';
    ticketFormSheet(trip, t, canDelRecord(trip, t));
  },
  pickTicket() {
    const trip = curTrip();
    if (!trip || S.offline) return;
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      if (!f.type.startsWith('image/')) { toast('請選擇圖片檔，PDF 請先截圖'); return; }
      // 重畫表單前先記下已經填的字
      const id = $('#layer [data-act="saveTicket"]')?.dataset.id || '';
      const typed = ['tk-title', 'tk-date', 'tk-note'].map(k => [k, $(`#${k}`)?.value || '']);
      try {
        S.tkImg = await shrinkImage(f);
        if (!$('#tk-title')) return; // 選圖時表單已經關掉
        const t = S.ticketDocs.find(x => x.id === id);
        ticketFormSheet(trip, t, canDelRecord(trip, t), S.tkImg);
        typed.forEach(([k, v]) => { if ($(`#${k}`)) $(`#${k}`).value = v; });
      } catch { toast('這張圖讀不出來，請換一張'); }
    };
    inp.click();
  },
  saveTicket: el => saveRecord(el, 'tickets', readTicketForm(S.tkImg), () => S.ticketDocs, ['已新增票券', '已更新票券']),
  delTicket: el => removeRecord(el, 'tickets', '已刪除票券'),
  showTicket(el) { ticketSheet(S, el.dataset.id); },
  transitForm(el) {
    const trip = curTrip();
    if (!trip || S.offline) return;
    const t = S.transitDocs.find(x => x.id === el.dataset.id);
    transitFormSheet(trip, t, canDelRecord(trip, t));
  },
  saveTransit: el => saveRecord(el, 'transits', readTransitForm(), () => S.transitDocs, ['已新增交通，會依出發時間排序', '已更新交通']),
  delTransit: el => removeRecord(el, 'transits', '已刪除交通'),
  diveForm(el) {
    const trip = curTrip();
    if (!trip || S.offline) return;
    const d = S.diveDocs.find(x => x.id === el.dataset.id);
    diveFormSheet(trip, d, canDelRecord(trip, d));
  },
  saveDive: el => saveRecord(el, 'diveLogs', readDiveForm(curTrip(), !el.dataset.id), () => S.diveDocs, ['已記下這支', '已更新潛水紀錄']),
  delDive: el => removeRecord(el, 'diveLogs', '已刪除潛水紀錄'),
  pickDiver(el) { el.setAttribute('aria-pressed', el.getAttribute('aria-pressed') !== 'true'); },
  async delTodo(el, ev) {
    ev.preventDefault(); // 按鈕在勾選框的 label 裡，不要順便勾選
    if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = '確定刪除？'; el.classList.add('sure'); return; }
    if (S.busy) return;
    S.busy = true;
    try { await deleteRecord(S.tripId, 'todos', el.dataset.id); toast('已刪除待辦'); } catch (err) { console.error(err); toast('刪除失敗，請稍後再試'); }
    S.busy = false;
  },
  todoTpl() {
    const trip = curTrip();
    if (!trip) return;
    const miss = missingTemplate(S.todoDocs, trip.type);
    addTodos(miss, `已加入 ${miss.length} 項`);
  },
  todoSeg(el) { S.todoSeg = el.dataset.v; render(); },
  packFold(el) { S.packOpen[el.dataset.v] = el.getAttribute('aria-expanded') !== 'true'; render(); },
  packTpl(el) {
    const trip = curTrip();
    if (!trip) return;
    const miss = missingPack(S.packDocs.filter(t => t.uid === S.user.uid), el.dataset.v, trip.type);
    addPack(miss, `已加入 ${miss.length} 項`);
  },
  async delPack(el, ev) {
    ev.preventDefault(); // 按鈕在勾選框的 label 裡，不要順便勾選
    if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = '確定刪除？'; el.classList.add('sure'); return; }
    if (S.busy) return;
    S.busy = true;
    try { await deleteRecord(S.tripId, 'packing', el.dataset.id); toast('已刪除'); } catch (err) { console.error(err); toast('刪除失敗，請稍後再試'); }
    S.busy = false;
  },
  expSeg(el) { S.expSeg = el.dataset.v; render(); },
  // 手機從分攤頁點類別會跳回明細並篩選；電腦版明細一直在左邊，右邊維持原本的分攤或結算
  expFilter(el) { S.expFilter = el.dataset.v; if (!S.wide && S.expSeg !== 'list') { S.expSeg = 'list'; window.scrollTo(0, 0); } render(); },
  newExp() {
    const trip = curTrip();
    if (!trip || S.offline) return;
    S.draft = expDraft(S, trip, null); expSheet();
    loadRate(S.draft);
  },
  editExp(el) {
    const trip = curTrip(), e = (S.expenses.get(S.tripId) || []).find(x => x.id === el.dataset.id);
    if (!trip || !e) return;
    S.draft = expDraft(S, trip, e); expSheet();
    if (S.offline) toast('離線中只能查看，連上網路後才能修改');
  },
  expMode(el) {
    const d = S.draft;
    if (!d) return;
    d.mode = el.dataset.v; d.dirty = true;
    if (d.mode === 'custom' && !Object.keys(d.custom).length) {
      const c = ctxOf(S, curTrip());
      const eq = equalSplit(Number(d.amt) || 0, c.active.map(p => p.id).filter(id => d.sel.has(id)));
      for (const k in eq) d.custom[k] = String(eq[k]);
    }
    expSheet();
  },
  payWay(el) {
    const d = S.draft;
    if (!d) return;
    d.payWay = el.dataset.v; d.dirty = true;
    // 改回填金額時，都沒填就把全額先帶給自己
    if (d.payWay === 'people' && !d.autoPay && !Object.values(d.paid).some(v => Number(v) > 0)) d.autoPay = ctxOf(S, curTrip()).me || '';
    expSheet();
  },
  // 誰付的錢 ⇅：全額改給這個人（清掉其他人的金額，由他當「其餘自動算」）
  payTo(el) { const d = S.draft; if (d) { d.paid = {}; d.autoPay = el.dataset.id; d.dirty = true; expSheet(); } },
  payAll() { if (S.draft) { S.draft.payAll = true; expSheet(); } },
  expMore() { if (S.draft) { S.draft.more = true; expSheet(); } },
  async saveExp(el) {
    const d = S.draft, trip = curTrip();
    if (!d || !trip || S.busy || S.offline || el.disabled) return;
    const fields = draftFields(S, trip, d);
    S.busy = true; d.saving = true; expSheet();
    try {
      const ref = await saveExpense(S.tripId, d.id, fields, S.user, S.nickname);
      if (!d.id) store.set(`fxCur:${trip.id}`, d.cur); // 下一筆預設用同一種幣別
      // 新增時畫面可能已經先收到這筆，用新編號排除，避免重複加總
      syncTotal({ id: d.id || ref?.id, amount: fields.amount });
      dropDraft();
      toast(d.id ? '已儲存' : '已記下這筆支出');
    } catch (err) {
      console.error(err); d.saving = false; expSheet(); toast('儲存失敗，請稍後再試');
    }
    S.busy = false;
  },
  askDelExp() { if (S.draft) { S.draft.confirmDel = true; expSheet(); } },
  noDelExp() { if (S.draft) { S.draft.confirmDel = false; expSheet(); } },
  async yesDelExp() {
    const d = S.draft;
    if (!d?.id || S.busy) return;
    S.busy = true;
    try { await deleteRecord(S.tripId, 'expenses', d.id); syncTotal({ id: d.id }); dropDraft(); toast('已刪除支出'); } catch (err) { console.error(err); toast('刪除失敗，請稍後再試'); }
    S.busy = false;
  },
  stayExp() { if (S.draft) { S.draft.askClose = false; expSheet(); } },
  discardExp: () => dropDraft(),
  async repaid(el) {
    if (S.offline) return;
    const trip = curTrip(), on = !trip?.raw.repaid?.[el.dataset.k];
    try { await setRepaid(S.tripId, el.dataset.k, on); toast(on ? '已標記還款' : '已取消標記'); } catch (err) { console.error(err); toast('沒有更新成功，請稍後再試'); }
  },
  async fundOn() {
    const trip = curTrip();
    if (!trip || S.offline) return;
    const c = ctxOf(S, trip);
    const keeper = c.active.some(p => p.id === c.fund.keeper) ? c.fund.keeper : c.me || c.active[0]?.id || '';
    try { await updateTrip(S.tripId, { fund: { on: true, keeper } }); toast('已開啟公費'); } catch (err) { console.error(err); toast('開啟失敗，請稍後再試'); }
  },
  async fundOff(el) {
    if (S.offline) return;
    if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = '再按一次確定關閉'; return; }
    try { await updateTrip(S.tripId, { 'fund.on': false }); toast('已關閉公費，公費支付的支出暫不算進結算'); } catch (err) { console.error(err); toast('關閉失敗，請稍後再試'); }
  },
  addDeposit() { const trip = curTrip(); if (trip && !S.offline) depositSheet(S, trip); },
  async saveDeposit(el) {
    const amt = $('#dp-amt'), n = Number(amt.value);
    if (!(n > 0)) { amt.classList.add('err'); amt.focus(); toast('請填大於 0 的金額'); return; }
    if (S.busy) return;
    S.busy = true; el.disabled = true;
    try { await addRecord(S.tripId, 'fundDeposits', { pid: $('#dp-who').value, amount: n, spentOn: $('#dp-day').value }, S.user, S.nickname); closeSheet(); toast('已加進公費'); } catch (err) { console.error(err); el.disabled = false; toast('儲存失敗，請稍後再試'); }
    S.busy = false;
  },
  async delDeposit(el) {
    const trip = curTrip(), dp = S.depositDocs.find(x => x.id === el.dataset.id);
    if (!trip || !dp || !canEditRecord(S, trip, dp) || S.offline) return;
    if (!el.dataset.sure) { el.dataset.sure = '1'; el.textContent = '確定刪除？'; el.classList.add('sure'); return; }
    try { await deleteRecord(S.tripId, 'fundDeposits', dp.id); toast('已刪除這筆加錢紀錄'); } catch (err) { console.error(err); toast('刪除失敗，請稍後再試'); }
  },
  // 更多：同行者
  addPerson() { if (!S.offline) personSheet(null, companionsOf(S, curTrip())); },
  renameP(el) { const p = participantsOf(curTrip().raw).find(x => x.id === el.dataset.id); if (p && !S.offline) personSheet(p, companionsOf(S, curTrip()), curTrip().raw); },
  // 常用旅伴：直接新增，或綁到名單上沒有帳號的那一位
  addCompanion(el) { return companionAct(el, (trip, c) => addCompanion(trip.raw, c), c => `已加入「${c.name}」`); },
  bindCompanion(el) { return companionAct(el, (trip, c) => bindCompanion(trip.id, el.dataset.id, c), c => `已綁定為「${c.name}」`); },
  async savePerson(el) {
    const name = cleanName($('#pp-name').value), trip = curTrip();
    if (!name) { $('#pp-name').classList.add('err'); $('#pp-name').focus(); toast('請填名字'); return; }
    if (!trip || S.busy) return;
    S.busy = true; el.disabled = true;
    try {
      const pid = el.dataset.id ? '' : await addParticipant(trip.raw, name);
      if (el.dataset.id) await patchParticipants(trip.id, { [`${el.dataset.id}.name`]: name });
      closeSheet();
      // 新增後：已經有平均分攤的支出，問要不要把新的人加進去，免得漏算
      if (!pid || !mateCheckSheet(S, { ...trip, raw: { ...trip.raw, participants: { ...trip.raw.participants, [pid]: { name, uid: '', order: 999, status: 'active' } } } }, pid, name)) toast(el.dataset.id ? '已改名' : `已新增「${name}」`);
    } catch (err) { console.error(err); el.disabled = false; toast('儲存失敗，請稍後再試'); }
    S.busy = false;
  },
  async moveP(el) {
    const trip = curTrip(), changes = moveUp(trip.raw, el.dataset.id), fields = {};
    for (const k in changes) fields[`${k}.order`] = changes[k];
    if (!Object.keys(fields).length) { closeSheet(); return; }
    try { await patchParticipants(trip.id, fields); closeSheet(); } catch (err) { console.error(err); toast('沒有更新成功，請稍後再試'); }
  },
  async toggleP(el) {
    const trip = curTrip(), p = participantsOf(trip.raw).find(x => x.id === el.dataset.id);
    if (!p || (p.uid && p.uid === trip.raw.ownerId)) return;
    const next = p.status === 'inactive' ? 'active' : 'inactive';
    try { await patchParticipants(trip.id, { [`${p.id}.status`]: next }); closeSheet(); toast(next === 'active' ? `${p.name} 已啟用` : `${p.name} 已停用，不會出現在新支出`); } catch (err) { console.error(err); toast('沒有更新成功，請稍後再試'); }
  },
  async createOwnerP() {
    const trip = curTrip();
    if (!trip || boundTo(trip.raw, S.user.uid)) return;
    try { await addParticipant(trip.raw, S.nickname, S.user.uid); toast('已建立你的同行者'); } catch (err) { console.error(err); toast('沒有成功，請稍後再試'); }
  },
  // 更多：共編成員
  rmMember(el) {
    const trip = curTrip(), u = el.dataset.id, n = boundTo(trip.raw, u)?.name || S.userNames[u] || '這位成員';
    confirmSheet(`移除 ${esc(n)}？`, '移除後對方馬上看不到這趟旅程，邀請連結也會換成新的。同行者名單和分攤金額都會保留。', 'yesRm', '移除', u);
  },
  async yesRm(el) {
    try { await kickMember(S.tripId, el.dataset.id); closeSheet(); toast('已移除共編成員，邀請連結已更換'); } catch (err) { console.error(err); toast('移除失敗，請稍後再試'); }
  },
  // 重新產生邀請連結：換一組新的邀請碼，舊連結馬上不能再加入；已經加入的人不受影響
  renewInvite() { confirmSheet('重新產生邀請連結？', '舊的連結會馬上失效，拿到舊連結的人就不能再加入。已經加入的共編成員不受影響。', 'yesRenew', '重新產生'); },
  async yesRenew() {
    if (S.offline) return;
    try { await updateTripInfo(S.tripId, { shareKey: newShareKey() }); closeSheet(); toast('已換成新的邀請連結，舊連結不能再用'); } catch (err) { console.error(err); toast('沒有成功，請稍後再試'); }
  },
  leaveTrip() { confirmSheet('退出這趟旅程？', '退出後你就看不到這趟旅程，之後要再加入，請建立者重新給你邀請連結。你的同行者名字和分攤金額會保留。', 'yesLeave', '退出'); },
  async yesLeave() {
    const id = S.tripId;
    try { await removeMember(id, S.user.uid); closeSheet(); go('#/'); toast('已退出旅程'); } catch (err) { console.error(err); toast('退出失敗，請稍後再試'); }
  },
  async copyInvite() {
    const trip = curTrip(), url = inviteUrl(trip);
    try { await navigator.clipboard.writeText(url); toast('已複製邀請連結'); } catch { $('#invite')?.select(); toast('請長按連結自行複製'); }
  },
  // 唯讀分享頁：切換天數、切換行程／交通住宿
  // 唯讀分享頁：跳到某一天或交通住宿（整趟在同一頁）
  sjump(el) { document.getElementById(`sh-${el.dataset.v}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  // 唯讀分享：每次按都把內容更新成最新的（備註照「顯示備註」勾選），再複製連結
  async shareTrip(el) {
    const trip = curTrip();
    if (!trip || S.offline) return;
    // 行程、班機、住宿還在讀取時先不分享，避免把不完整的內容蓋掉
    if (S.loadingItems || S.loadingMove) { toast('行程還在讀取，請稍等一下再按'); return; }
    el.disabled = true;
    try {
      // 讀封面要等一下，先把這趟的資料抓好，途中切到別趟旅程也不會混進去
      const src = { trip: trip.raw, items: S.items, flights: allFlights(S, trip), stays: allStays(S, trip), showNotes: trip.raw.shareNotes !== false };
      const cover = S.covers[trip.id] || await loadCover(trip.id).catch(() => null);
      const data = buildShare({ ...src, cover });
      const id = await publishShare(trip.id, S.user.uid, data, trip.raw.shareId || '');
      try { await navigator.clipboard.writeText(shareUrl(id)); toast('已更新分享內容，連結已複製'); } catch { toast('已更新分享內容，請長按連結自行複製'); }
    } catch (err) { console.error(err); toast('分享失敗，請稍後再試'); }
    el.disabled = false;
  },
  closeShare() { confirmSheet('關閉分享？', '關閉後，之前給出去的連結就打不開了。之後再分享會換一個新連結。', 'yesCloseShare', '關閉分享'); },
  async yesCloseShare() {
    const trip = curTrip();
    if (!trip?.raw.shareId) { closeSheet(); return; }
    try { await closeShare(trip.id, trip.raw.shareId); closeSheet(); toast('已關閉分享'); } catch (err) { console.error(err); toast('關閉失敗，請稍後再試'); }
  },
  // 封面照：選照片後先壓小，再調整位置，按儲存才寫入
  coverMenu() { const t = curTrip(); if (t && !S.offline) coverSheet(t, S.covers[t.id]); },
  async pickStyle(el) {
    const style = el.dataset.v, cur = S.covers[S.tripId];
    if (S.busy || S.offline || (!cur?.src && (cur?.style || 'auto') === style)) { closeSheet(); return; }
    S.busy = true;
    try {
      const c = { src: '', style };
      const at = await saveCover(S.tripId, c, S.user);
      S.covers[S.tripId] = { ...c, at };
      closeSheet(); render(); toast(cur?.src ? '已拿掉照片，改用預設圖案' : '已換封面');
    } catch (err) { console.error(err); toast('封面沒有儲存成功，請稍後再試'); }
    S.busy = false;
  },
  pickCover() {
    if (S.offline || !curTrip()) return;
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      if (!f.type.startsWith('image/')) { toast('請選擇照片檔'); return; }
      try {
        const src = await shrinkImage(f);
        S.crop = { src, x: 50, y: 50, z: 1 };
        cropSheet(S.crop, `照片壓縮後約 ${Math.round(src.length * 0.75 / 1024)} KB。`);
      } catch { toast('這張照片讀不出來，請換一張'); }
    };
    inp.click();
  },
  adjustCover() {
    const c = S.covers[S.tripId] || {}, t = curTrip();
    if (!t || S.offline) return;
    S.crop = { src: c.src || '', style: c.style || 'auto', x: c.x ?? 50, y: c.y ?? 50, z: c.z ?? 1 };
    if (!c.src) S.crop.view = sceneUrl(t, S.crop.style);
    cropSheet(S.crop);
  },
  async saveCover(el) {
    const c = S.crop;
    if (!c || S.busy || S.offline) return;
    S.busy = true; el.disabled = true;
    try {
      const at = await saveCover(S.tripId, c, S.user);
      const { view, ...saved } = c;
      S.covers[S.tripId] = { ...saved, at };
      S.crop = null; closeSheet(); render(); toast('已儲存封面');
    } catch (err) { console.error(err); el.disabled = false; toast('封面沒有儲存成功，請稍後再試'); }
    S.busy = false;
  },
  // 更多：旅程設定
  editTrip() { const trip = curTrip(); if (trip && !S.offline) newTripSheet(trip); },
  async saveTripEdit(el) {
    const form = readTripForm();
    if (!form || S.busy) return;
    S.busy = true; el.disabled = true;
    try { await updateTripInfo(S.tripId, form); closeSheet(); toast('已儲存'); } catch (err) { console.error(err); el.disabled = false; toast('儲存失敗，請稍後再試'); }
    S.busy = false;
  },
  delTrip() { const trip = curTrip(); if (trip && !S.offline) delTripSheet(trip); },
  // 複製旅程：數量用目前畫面上的資料，真正複製時重讀一次原始資料
  copyTrip() {
    const trip = curTrip();
    if (!trip || S.offline) return;
    const counts = { itinerary: S.items.length, wishlist: S.wishDocs.length, flights: allFlights(S, trip).length, stays: allStays(S, trip).length, transits: S.transitDocs.length, todos: S.todoDocs.length, packing: S.packDocs.filter(p => p.uid === S.user.uid).length };
    const c = S.covers[trip.id];
    copyTripSheet(trip, counts, !!(c && (c.src || (c.style && c.style !== 'auto'))));
  },
  async yesCopyTrip(el) {
    const trip = curTrip();
    if (!trip || S.busy) return;
    const title = ($('#cp-title').value || '').trim(), startDate = $('#cp-start').value;
    const fail = (id, msg) => { $(`#${id}`).classList.add('err'); $(`#${id}`).focus(); const box = $('#cp-err'); box.textContent = msg; box.hidden = false; };
    if (!title) return fail('cp-title', '請填旅程名稱');
    if (!startDate) return fail('cp-start', '請選出發日');
    const on = k => !!$(`#layer [data-cp="${k}"]`)?.checked;
    const parts = new Set(['itinerary', 'wishlist', 'flights', 'stays', 'transits', 'todos', 'packing'].filter(on));
    S.busy = true; el.disabled = true; el.textContent = '複製中…';
    try {
      const subs = await readCopySource(trip.id);
      const id = await copyTrip({ id: trip.id, ...trip.raw }, subs, { title, startDate, parts, people: on('people'), cover: on('cover') }, S.user, S.nickname);
      S.years[startDate.slice(0, 4)] = true;
      closeSheet(); go(`#/trip/${id}`);
      toast('已複製成新的旅程');
    } catch (err) {
      console.error(err);
      if (err.tripId) { closeSheet(); go(`#/trip/${err.tripId}`); toast('旅程已建立，但有部分資料沒有複製成功，請檢查'); }
      else { el.disabled = false; el.textContent = '建立新的旅程'; toast('複製失敗，請稍後再試'); }
    }
    S.busy = false;
  },
  async yesDelTrip(el) {
    const trip = curTrip(), input = $('#delname');
    if (!trip || input.value.trim() !== trip.name) { input.classList.add('err'); input.focus(); return; }
    if (S.busy) return;
    S.busy = true; el.disabled = true; el.textContent = '刪除中…';
    try {
      const failed = await deleteTripAll(trip.id);
      if (failed.length) {
        const box = $('#del-err'); box.textContent = `這些資料沒有刪掉，旅程先保留：${failed.join('、')}。請稍後再試。`; box.hidden = false;
        el.disabled = false; el.textContent = '再試一次';
      } else { closeSheet(); go('#/'); toast('已刪除旅程'); }
    } catch (err) { console.error(err); el.disabled = false; el.textContent = '刪除旅程'; toast('刪除失敗，請稍後再試'); }
    S.busy = false;
  },
  // 加入旅程
  joinPick(el) {
    if (el.disabled) return;
    const J = S.join, id = el.dataset.id;
    // 選名單上的人時帶入原本的名字，選「我不在名單上」時帶入帳號暱稱；都可以再改
    J.pick = id; J.newName = id === 'new' ? S.nickname : participantsOf(J.trip).find(p => p.id === id)?.name || '';
    render(); if (id === 'new') $('#joinName')?.focus();
  },
  async joinNext() {
    const J = S.join;
    if (!J?.pick || J.busy) return;
    if (!cleanName(J.newName)) { $('#joinName')?.classList.add('err'); $('#joinName')?.focus(); toast('請填你的名字'); return; }
    J.busy = true; render();
    try {
      if (!J.member) { await joinAsMember(J.tripId, S.user.uid, J.key); J.member = true; }
      J.amount = J.pick === 'new' ? 0 : perPerson(await sharesNow(J.tripId), participantsOf(J.trip))[J.pick] || 0;
      J.step = 'confirm';
    } catch (err) { console.error(err); toast(joinErr(err)); }
    J.busy = false; render();
  },
  joinBack() { S.join.step = 'pick'; render(); },
  async joinConfirm() {
    const J = S.join;
    if (J.busy) return;
    J.busy = true; render();
    try {
      await bindParticipant(J.tripId, S.user.uid, J.pick, J.newName);
      J.step = 'done';
    } catch (err) {
      console.error(err); toast(joinErr(err));
      // 被別人先選走時回到名單，重新讀一次
      if (err?.friendly) Object.assign(J, { step: 'load', loading: false, pick: null });
    }
    J.busy = false; render();
  },
  // 打開邀請連結後先確認，按「加入旅程」才加入；連結重新產生過的舊連結會加入失敗
  async joinAsk() {
    const J = S.join;
    if (!J || J.step !== 'ask' || J.busy) return;
    J.busy = true; render();
    let trip = null;
    try { await joinAsMember(J.tripId, S.user.uid, J.key); trip = await readJoinTrip(J.tripId); } catch (err) { console.warn(err); }
    J.busy = false;
    if (S.join !== J) return;
    if (!trip) { Object.assign(J, { step: 'error', error: JOIN_BAD }); render(); return; }
    joinReady(J, trip);
  },
  // 之前綁定過、後來退出或被移除的人，重新打開邀請連結時先加回共編成員
  async joinEnter() {
    const J = S.join;
    if (J.busy) return;
    if (!J.member) {
      J.busy = true; render();
      try { await joinAsMember(J.tripId, S.user.uid, J.key); J.member = true; } catch (err) { console.error(err); toast(joinErr(err)); }
      J.busy = false;
      if (!J.member) return render();
    }
    go(`#/trip/${J.tripId}`);
  },
  close: () => tryClose(),
  // 按下和放開都在視窗外面才關閉：拖曳選字、點輸入法的選字框時，放開的位置可能落在外面
  bg(el, ev) { if (ev.target === el && downOn === el && upOn === el) tryClose(); },
  reload: () => updateSW?.(true),
};

let downOn = null, upOn = null; // 最後一次按下、放開的位置，用來判斷是不是在視窗外面按的
document.addEventListener('pointerdown', ev => { downOn = ev.target; }, true);
document.addEventListener('pointerup', ev => { upOn = ev.target; }, true);
// 記下按下時間，用來分辨一般點擊和長按拖曳
let pressAt = 0;
document.addEventListener('pointerdown', () => { pressAt = Date.now(); }, true);
document.addEventListener('click', ev => {
  // 行程頁右下角「＋」選單：點了選項或點外面就收起
  const fab = document.querySelector('.addfab[open]');
  if (fab && (!fab.contains(ev.target) || ev.target.closest('[data-act]'))) fab.open = false;
  const el = ev.target.closest('[data-act]');
  // 時間軸整塊都可以點：沒點到按鈕、連結、備註、拖曳把手時，等於點地點名稱（開資訊卡、地圖跳過去）；長按拖曳放開不算
  if (!el) {
    // 區域卡片裡有很多地點：只認點到的那一個地點（.aplace），點到區域卡片其他地方不動作
    const row = ev.target.closest('.item[data-iid]');
    const box = row && (row.classList.contains('areacard') ? ev.target.closest('.aplace') : row);
    const name = box && !ev.target.closest('a, button, summary, details, input, label, .grip, .ilive') && Date.now() - pressAt < 400 && box.querySelector('.wname[data-act="mapFocus"], .wname[data-act="itemOpen"]');
    if (name) actions[name.dataset.act](name, ev);
    return;
  }
  if (el.disabled) return;
  const fn = actions[el.dataset.act];
  if (fn) fn(el, ev);
});
// 中文輸入法組字時不重畫，否則會打斷組字；組完字再更新列表
// 支出表單：金額只留數字與小數點；名稱、備註打字時不重畫，以免打斷輸入法
const cleanAmt = v => { const [a, ...b] = v.replace(/[^\d.]/g, '').split('.'); return b.length ? `${a}.${b.join('').slice(0, 2)}` : a; };
const cleanRate = v => { const [a, ...b] = v.replace(/[^\d.]/g, '').split('.'); return b.length ? `${a}.${b.join('').slice(0, 6)}` : a; };
function onDraftInput(t) {
  const d = S.draft;
  if (!d || !$('#x-name')) return;
  if (t.dataset.f) {
    const f = t.dataset.f, v = f === 'amt' ? cleanAmt(t.value) : f === 'rate' ? cleanRate(t.value) : t.value;
    d[f] = v; d.dirty = true;
    if (['amt', 'rate'].includes(f) && t.value !== v) t.value = v;
    if (f === 'rate') d.rateState = 'manual';
    if (f === 'cur') { d.rate = ''; d.rateDate = ''; d.rateState = ''; loadRate(d); }
    if (['amt', 'rate', 'cur', 'cat', 'pay'].includes(f)) expSheet();
    else if (t.dataset.f === 'name') { const b = $('[data-act="saveExp"]'); if (b) b.disabled = S.offline || !draftCheck(d, shareList(ctxOf(S, curTrip()), d)).ok; }
  }
  if (t.dataset.cust) { d.custom[t.dataset.cust] = cleanAmt(t.value); d.dirty = true; expSheet(); }
  if (t.dataset.paid) {
    // 自己動了「其餘自動算」那格，就不再自動算
    const id = t.dataset.paid, v = cleanAmt(t.value);
    if (id === d.autoPay) d.autoPay = '';
    d.paid[id] = v; d.dirty = true; expSheet();
  }
}
// 24 小時制時間欄：打字時補冒號；日期＋時間兩格合成到同名隱藏欄位，下面照舊用隱藏欄位的 id 判斷
function onTimeInput(ev) {
  const t = ev.target;
  // 行程的時間欄也能寫「午餐」：打的是數字才補冒號
  if ((t.classList?.contains('t24') || (t.classList?.contains('tany') && /^[\d:：.\s]+$/.test(t.value))) && !String(ev.inputType || '').startsWith('delete')) {
    const v = maskTime(t.value);
    if (v !== t.value) t.value = v;
  }
  if (!t.dataset?.dt) return t;
  const id = t.dataset.dt, hidden = $(`#${id}`);
  hidden.value = joinDateTime($(`#${id}-d`).value, $(`#${id}-t`).value);
  return hidden;
}
document.addEventListener('focusout', ev => {
  const t = ev.target;
  if (!t.classList?.contains('t24') && !(t.classList?.contains('tany') && /^[\d:：.\s]+$/.test(t.value.trim()))) return;
  const v = normTime(t.value);
  t.classList.toggle('err', v === null);
  if (v && v !== t.value) { t.value = v; t.dispatchEvent(new Event('change', { bubbles: true })); }
});
document.addEventListener('input', ev => {
  const t = onTimeInput(ev);
  if (!ev.isComposing) onDraftInput(t);
  if (t.id === 'joinName' && S.join) S.join.newName = t.value;
  if (t.id === 'q' && !ev.isComposing) { S.q = t.value; render(); }
  if (t.id === 'wq' && !ev.isComposing) { S.wq = t.value; render(); }
  if (t.dataset?.ap) fillAirport(t);
  if (['ff-fromCity', 'ff-toCity'].includes(t.id)) delete t.dataset.auto;
  // 日期改了，有夏令時間的機場要重算時區
  if (t.id === 'ff-dep') fillAirport($('#ff-from'));
  if (t.id === 'ff-arr') fillAirport($('#ff-to'));
  if (['ff-dep', 'ff-arr'].includes(t.id)) updateDuration();
  if (['sf-in', 'sf-out'].includes(t.id)) updateNights();
  if (t.id === 'cp-start' && curTrip()) $('#cp-end').textContent = copyEndText(curTrip().raw, t.value);
});
document.addEventListener('change', ev => {
  const t = ev.target, key = t.dataset?.dt || t.id;
  if (t.dataset?.todo) toggleTodo(t);
  if (t.dataset?.pack) togglePack(t);
  // 唯讀分享的「顯示備註」：記在旅程主檔，下次按分享時照這個設定
  if (t.id === 'share-notes') updateTrip(S.tripId, { shareNotes: t.checked }).catch(err => { console.error(err); t.checked = !t.checked; toast('沒有更新成功，請稍後再試'); });
  if (t.id === 'imp-file' && t.files?.length) {
    const files = [...t.files];
    Promise.all(files.map(f => f.text())).then(texts => {
      const lists = texts.map((text, i) => (parseSavedList(text) || null)?.map(p => ({ ...p, list: files[i].name.replace(/\.csv$/i, '').replace(/#U([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) })));
      if (lists.every(l => !l)) { toast('這不是 Google 地圖收藏清單的 CSV 檔'); return; }
      S.imp = lists.filter(Boolean).flat();
      // 已經有的地點標出在哪裡；放在「還沒排天數」的（先前版本匯入的）勾了就搬到收藏
      const have = new Map();
      S.items.filter(it => it.address).forEach(it => have.set(it.address, it.day ? { label: `已排在第 ${it.day} 天` } : { label: '在「還沒排天數」，會搬到收藏', moveId: it.id }));
      S.wishDocs.forEach(p => have.set(p.url, { label: '已收藏' }));
      S.imp = S.imp.map(p => ({ ...p, moveId: have.get(p.url)?.moveId }));
      importSheet(S.imp, have);
    }, () => toast('讀不到這個檔案'));
  }
  if (t.dataset?.sel && S.draft) { t.checked ? S.draft.sel.add(t.dataset.sel) : S.draft.sel.delete(t.dataset.sel); S.draft.dirty = true; expSheet(); }
  if (t.id === 'keeper' && !S.offline) {
    const name = t.selectedOptions[0]?.textContent || '';
    updateTrip(S.tripId, { 'fund.keeper': t.value }).then(() => toast(`保管人改為 ${name}`), err => { console.error(err); toast('沒有更新成功，請稍後再試'); });
  }
  if (t.dataset?.dt) onTimeInput(ev);
  if (['ff-fromTz', 'ff-toTz', 'ff-dep', 'ff-arr'].includes(key)) updateDuration();
  if (['sf-in', 'sf-out'].includes(ev.target.id)) updateNights();
});
document.addEventListener('compositionend', ev => {
  if (ev.target.id === 'q') { S.q = ev.target.value; render(); }
  if (ev.target.id === 'wq') { S.wq = ev.target.value; render(); }
  if (ev.target.dataset?.f) onDraftInput(ev.target);
});
document.addEventListener('submit', async ev => {
  if (ev.target.dataset.form === 'pack') {
    ev.preventDefault();
    const input = $('#packNew'), text = input.value.trim(), group = $('#packGroup').value;
    if (!text) { input.focus(); return; }
    if (await addPack([{ group, text }], `已新增「${text}」`)) { const i = $('#packNew'); if (i) { i.value = ''; i.focus(); } const g = $('#packGroup'); if (g) g.value = group; }
    return;
  }
  if (ev.target.dataset.form !== 'todo') return;
  ev.preventDefault();
  const input = $('#todoNew'), text = input.value.trim();
  if (!text) { input.focus(); return; }
  if (await addTodos([text], `已新增「${text}」`)) { const i = $('#todoNew'); if (i) { i.value = ''; i.focus(); } }
});
// 手機底部面板（views/plan.js planSheet）：只有頂端把手可以拖；放開時停在最近的一段，點一下在收合與半展開間切換。
// 資訊卡只有一層，開卡不改面板高度；把手照常拖，收合時再往下拖或在卡片頂端往下拉就關閉
const SHEET_H = ['peek', 'half', 'full'];
let grip = null, pull = null;
document.addEventListener('pointerdown', e => {
  const g = e.target.closest('[data-grip]');
  if (!g) return;
  const sh = g.closest('.msheet');
  grip = { y: e.clientY, h: sh.getBoundingClientRect().height, sh, moved: false };
  sh.classList.add('moving');
  try { g.setPointerCapture(e.pointerId); } catch { /* 有些瀏覽器不支援 */ }
});
document.addEventListener('pointermove', e => {
  if (!grip) return;
  const dy = e.clientY - grip.y;
  if (Math.abs(dy) > 6) grip.moved = true;
  if (grip.moved) grip.sh.style.height = `${Math.max(80, grip.h - dy)}px`;
});
function gripEnd() {
  if (!grip) return;
  const { sh, moved, h: from } = grip;
  grip = null;
  const now = sh.getBoundingClientRect().height;
  sh.classList.remove('moving'); sh.style.height = '';
  const cur = sh.closest('.mplan')?.dataset.h || 'half';
  let to;
  if (!moved) to = cur === 'peek' ? 'half' : 'peek';
  else {
    // 完整展開的高度和 CSS 一樣：畫面高扣掉標題列、底部分頁列，上方留 64px 地圖（地圖高度會跟著面板變，不能拿來算）
    const top = $('.mmap')?.getBoundingClientRect().top ?? 62, tab = $('.tabbar')?.getBoundingClientRect().height ?? 63;
    const full = innerHeight - top - tab - 64;
    const hs = { peek: 120, half: innerHeight * 0.45, full };
    // 開著資訊卡時，從收合再往下拖就關掉資訊卡
    if (S.card && cur === 'peek' && now < from - 30) { closeCard(); return; }
    to = SHEET_H.reduce((a, b) => (Math.abs(hs[b] - now) < Math.abs(hs[a] - now) ? b : a));
  }
  if (to !== cur) { S.sheet = to; render(); }
}
document.addEventListener('pointerup', gripEnd);
document.addEventListener('pointercancel', gripEnd);
// 列表已經捲到最上面還往下拉：面板往下收一段（拿起行程排序時不算）
document.addEventListener('touchstart', e => {
  const b = e.target.closest('.msheet .mbody');
  pull = b && b.scrollTop <= 0 ? { y: e.touches[0].clientY } : null;
}, { passive: true });
document.addEventListener('touchmove', e => {
  if (!pull || document.querySelector('.lifted')) return;
  if (e.touches[0].clientY - pull.y < 70) return;
  pull = null;
  if (S.card) { closeCard(); return; }
  const i = SHEET_H.indexOf(S.sheet || 'half');
  if (i > 0) { S.sheet = SHEET_H[i - 1]; render(); }
}, { passive: true });
// 中文輸入法組字時按 Esc 是取消選字，不關閉視窗
document.addEventListener('keydown', ev => {
  if (ev.key !== 'Escape' || ev.isComposing || ev.keyCode === 229) return;
  if (sheetOpen()) tryClose();
  else if (S.card && !ev.target.closest?.('input,textarea,select')) closeCard();
});
window.addEventListener('scroll', () => $('#appbar')?.classList.toggle('scrolled', window.scrollY > 4), { passive: true });
window.addEventListener('hashchange', () => { tour?.stopTour(); readRoute(); render(); window.scrollTo(0, 0); });
initDrag({
  canEdit: () => !S.offline,
  onLocked: () => toast('離線中只能查看，連上網路後才能修改'),
  onDrop,
  onSwapDays: swapDays,
});
WIDE.addEventListener('change', e => { S.wide = e.matches; render(); });
window.addEventListener('online', () => {
  // 沒網路開啟的要重新整理才會連線
  if (S.localOnly) { toast('已連上網路，重新整理後就能修改', ['重新整理', 'reloadPage']); return; }
  S.offline = false; render();
});
window.addEventListener('offline', () => { S.offline = true; render(); });

/* ---------- 新版提示（規格書 P03）：有新版時問使用者要不要重新整理 ---------- */
const updateSW = registerSW({
  onNeedRefresh() { toast('有新版本可以使用', ['重新整理', 'reload']); },
});

/* ---------- 從 LINE 開啟：網址加上 openExternalBrowser=1，LINE 會改用手機預設瀏覽器開（LINE 內建瀏覽器無法完成 Google 登入） ---------- */
function leaveLine() {
  const u = new URL(location.href);
  if (u.searchParams.has('openExternalBrowser')) {
    // 已經換過一次就不再轉，避免 LINE 不理這個參數時一直重新整理；離開 LINE 後把參數拿掉
    if (!inAppName()) { u.searchParams.delete('openExternalBrowser'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
    return false;
  }
  if (inAppName() !== 'LINE') return false;
  u.searchParams.set('openExternalBrowser', '1');
  location.replace(u.href);
  return true;
}

/* ---------- 啟動 ---------- */
async function boot() {
  if (leaveLine()) return;
  readRoute();
  render();
  try {
    S.env = await initFirebase();
  } catch (err) {
    console.error(err);
    if (err.message !== 'config-missing' && await enterLocal()) return;
    fatal(navigator.onLine ? '無法讀取連線設定，已停止連線。請稍後再試，或通知管理者。' : '目前沒有網路，連上網路後再開啟。');
    return;
  }
  exposeTestSignIn();
  if (store.get('pendingLogout') === '1') {
    try { await logOut(); store.set('pendingLogout', ''); } catch (err) { console.warn('登出失敗', err); }
  }
  watchUser(async user => {
    stopAll();
    S.user = user;
    S.nickname = user ? await nicknameOf(user) : '';
    S.isAdmin = false;
    if (user && !S.localOnly) isAdminOf(user.uid).then(v => { if (S.user === user) S.isAdmin = v; });
    S.ready = true;
    S.dl = {}; dlChecked = false; dlReady = false;
    if (user) { startWatching(user); loadOffline(user); }
    render();
  });
}
boot();
