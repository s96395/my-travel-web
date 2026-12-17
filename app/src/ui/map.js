// Google 地圖（Maps JavaScript API，要金鑰）：收藏與當天行程插針
// 畫面每次重畫都會換掉 HTML，所以地圖放在一個固定的區塊，重畫後搬回 #mapslot，縮放位置不會跑掉
import { esc } from './dom.js';
import { mapsKey } from '../firebase.js';
import { distanceKm, kmText, openAt, pickAreaName, placeUrl } from '../lib/places.js';
import { inKorea, naverHref } from '../lib/itinerary.js';

let ready, map, box, info, line, temp, search, act, dayOptsHtml = '', lastKey = '', lastFit = '', lastFocus = '', lastOpts = '';
const markers = new Map();
let wishPts = [], wishMarks = [], clusterZoom = -1, onActRef;
// 目前看的那天行程的中心點（{ lat, lng, d }），搜尋時優先找這附近、標出離這天多遠；這天沒有有位置的站時是 null
let dayHere = null;
// 電腦版資訊卡：點標記不開地圖上的小視窗，改請畫面在左欄開資訊卡；開卡前記下地圖範圍，關卡時放回去
let cardFn = null, cardOn = false, view0 = null, selId = '';
let nearCat = '', nearAt = null, nearBtn, nearBar, nearOpen = false, nearSeq = 0;
const nearMarks = [];
// 搜尋此區域：只篩自己的收藏，不查 Google；wBox 是按下時的地圖範圍
let wBtn, wBar, wLegend, wBox = null, wHtml = '';

// Google 回「額度用完」（每日或每分鐘的配額、超過使用上限）時，發 gquota 事件，由畫面顯示提示；其他錯誤只記在主控台
const QUOTA_RE = /RESOURCE_EXHAUSTED|OVER_QUERY_LIMIT|quota|rate limit|Too Many Requests|\b429\b/i;
function seen(err) {
  console.error(err);
  if (QUOTA_RE.test(`${err?.code || ''} ${err?.message || err}`)) window.dispatchEvent(new CustomEvent('gquota'));
}

export function loadApi() {
  ready ??= new Promise((ok, fail) => {
    window.__gmapsReady = ok;
    // 金鑰錯誤或沒開啟 Maps JavaScript API 時，Google 會呼叫這個
    window.gm_authFailure = () => { if (box) box.innerHTML = '<div class="mapempty">Google 地圖金鑰無法使用，請確認已開啟 Maps JavaScript API，並允許這個網址使用</div>'; };
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?${new URLSearchParams({ key: mapsKey, callback: '__gmapsReady', language: 'zh-TW', loading: 'async' })}`;
    s.async = true;
    s.onerror = () => { ready = null; fail(new Error('Google 地圖載入失敗')); };
    document.head.appendChild(s);
  });
  return ready;
}

// 針的顏色不跟著網站主題走：行程橘色號碼、收藏粉紅愛心（WISH_PINK）、搜尋到的地點紅色大頭針，在街道、綠地和海上都看得清楚
const DAY = '#e8792b', WISH = '#e03131';
// 導航：用 Google 地圖從目前位置導航到這個座標
// 韓國的地點（看座標）導航改開 Naver 地圖，不放「在地圖開啟」
const navLink = p => (p.lat != null && p.lng != null ? `<a href="${esc(inKorea(p) ? naverHref(p, p.title, true) : `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`)}" target="_blank" rel="noopener">導航</a>` : '');
const gmapLink = p => (inKorea(p) ? '' : p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">在 Google 地圖開啟</a>` : '');

function popup(p, onAct) {
  const el = document.createElement('div');
  el.className = 'mpop';
  // 一行放「第幾天＋加入」，其他動作放下面一行小字連結
  el.innerHTML = `${p.sub ? `<span class="mpopsub">${esc(p.sub)}</span>` : ''}
    ${p.kind === 'wish' ? `<div class="mpoprow"><button type="button" class="btn sm primary" data-act="wishPick" data-id="${esc(p.id.slice(2))}" data-d="${p.d || 0}">${p.d ? `加入第 ${p.d} 天 ▾` : '加入行程'}</button></div>` : ''}
    <div class="mpoplinks">${navLink(p)}${gmapLink(p)}</div>`;
  el.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => { if (!b.disabled) { info.close(); onAct(b); } }));
  return el;
}

// 搜尋到或在地圖上點到的地點：先插一根紅色大頭針，彈出框可以直接加入行程，或加入收藏
// 目前看的那天（天數選單裡選中的那個）
const curDay = () => +(/value="(\d+)" selected/.exec(dayOptsHtml)?.[1] || 1);
function placePopup(p) {
  const el = document.createElement('div');
  el.className = 'mpop';
  el.innerHTML = `${p.where || p.addr ? `<span class="mpopsub">${esc(p.where || p.addr)}</span>` : ''}
    ${dayOptsHtml ? `<div class="mpoprow"><button type="button" class="btn sm primary" data-pact="placePick" data-d="${curDay()}">加入第 ${curDay()} 天 ▾</button></div>` : ''}
    <div class="mpoplinks"><button type="button" data-pact="placeWish">加入收藏</button>${navLink(p)}${gmapLink(p)}</div>`;
  // 擋掉往上傳，免得畫面共用的點擊處理再執行一次
  el.querySelectorAll('[data-pact]').forEach(b => b.addEventListener('click', ev => {
    ev.stopPropagation();
    if (b.disabled) return;
    b.disabled = true;
    // 「加入第 N 天 ▾」先跳出要加在哪一天（預設目前看的那天），選好位置加入後再收掉這根針
    Promise.resolve(act?.(b.dataset.pact, p, +(b.dataset.d || 0))).then(ok => { if (ok) clearPlace(); else b.disabled = false; });
  }));
  return el;
}
function showPlace(p, stay) {
  const g = window.google.maps;
  if (cardOn) keepView();
  temp ??= new g.Marker({ zIndex: 3 });
  temp.setOptions({ map, position: { lat: p.lat, lng: p.lng }, title: p.title });
  if (!stay) { if (map.getZoom() < 15) map.setZoom(15); centerOn(temp.getPosition(), true); }
  // 評分、營業時間、照片是最貴的一級，等使用者在資訊卡按「查看即時景點資訊」才查（cardMore）
  if (cardOn) { info.close(); pick(''); cardFn({ kind: 'place', p }); return; }
  const head = document.createElement('b');
  head.className = 'mpophead';
  head.textContent = p.title;
  info.setOptions({ headerContent: head, content: placePopup(p) });
  info.open({ map, anchor: temp });
}
export function clearPlace() { temp?.setMap(null); info?.close(); if (search) search.value = ''; }

function keepView() { if (!view0 && map?.getCenter()) view0 = { c: map.getCenter(), z: map.getZoom() }; }
// 資訊卡上的標記放大、加粗外框；換一個或關卡時改回原樣
function pick(id) {
  if (selId === id) return;
  const old = markers.get(selId);
  if (old?.__icon) old.setIcon(old.__icon);
  selId = id;
  const m = markers.get(id);
  if (!m) return;
  const ic = m.getIcon();
  m.__icon = ic;
  m.setIcon(ic.url ? { ...ic, scaledSize: new window.google.maps.Size(36, 36), anchor: new window.google.maps.Point(18, 18) } : { ...ic, scale: ic.scale + 4, strokeWeight: 4 });
}
// 關閉資訊卡：標記改回原樣、拿掉搜尋的大頭針、地圖回到開卡前的範圍
export function closeCard() {
  pick('');
  clearPlace();
  if (view0 && map) { map.setCenter(view0.c); map.setZoom(view0.z); }
  view0 = null;
}
// 手機行程頁的地圖鋪到下方行程抽屜後面：算出被抽屜蓋住的高度，置中時往上讓開，點才不會被擋住
function coveredPx() {
  if (!map || !box?.closest('.mmap')) return 0;
  const sheet = document.querySelector('.msheet');
  if (!sheet) return 0;
  const r = box.getBoundingClientRect(), s = sheet.getBoundingClientRect();
  if (!s.height || !r.height) return 0;
  return Math.max(0, Math.min(r.bottom - s.top, r.height * 0.7));
}
// 要讓 pos 出現在沒被蓋住的那一塊正中間，地圖中心要往南移被蓋住高度的一半（依目前縮放換算成緯度）
function centerOn(pos, pan) {
  const ll = typeof pos.lat === 'function' ? { lat: pos.lat(), lng: pos.lng() } : pos;
  const h = coveredPx();
  const perPx = 360 / (256 * 2 ** map.getZoom()) * Math.cos(ll.lat * Math.PI / 180);
  const at = h ? { lat: ll.lat - (h / 2) * perPx, lng: ll.lng } : ll;
  if (pan) map.panTo(at); else map.setCenter(at);
}
// 把這些點都放進畫面；只有一點時放大到街道
function fitTo(pts) {
  if (!map || !pts.length) return;
  if (pts.length === 1) { map.setZoom(15); centerOn({ lat: pts[0].lat, lng: pts[0].lng }); return; }
  const b = new window.google.maps.LatLngBounds();
  pts.forEach(p => b.extend({ lat: p.lat, lng: p.lng }));
  map.fitBounds(b, { top: 40, right: 40, left: 40, bottom: 40 + coveredPx() });
}
let lastDayPts = [], lastDest = '', fitTrip = '', curTid = '';
// 還沒有任何地點時，地圖移到旅程的目的地（城市＋國家）；查過的記在這台裝置，下次不再查
async function goDest(tid, text, city) {
  const key = 'dest:' + text, mark = `dest:${tid}|${text}`;
  let v = null;
  try { v = JSON.parse(localStorage.getItem(key) || 'null'); } catch { /* 不能用 localStorage 就每次查 */ }
  if (!v) {
    // 先用「只拿地點代碼」的文字搜尋（不收費），再用代碼查位置和範圍（地點詳細資料 Essentials）
    const p = await placeById(await firstId({ textQuery: text }), ['location', 'viewport']);
    if (!p?.location) return;
    v = { lat: p.location.lat(), lng: p.location.lng(), ...(p.viewport ? { b: p.viewport.toJSON() } : {}) };
    try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* 存不了就算了 */ }
  }
  if (lastDest !== mark || curTid !== tid || fitTrip === tid) return; // 查的時候已經換了旅程或加了地點
  // 有城市就放在市中心、看得到街區；只有國家就框整個國家
  if (city || !v.b) { map.setCenter({ lat: v.lat, lng: v.lng }); map.setZoom(city ? 12 : 7); } else map.fitBounds(v.b, 0);
}

// Google 地點的評分、營業時間、照片、電話、網站：在資訊卡按「查看即時景點資訊」才查（地點詳細資料 Enterprise）
// 照片欄位只拿到照片代碼，不另外收費；照片要等使用者按「看照片」、圖片真的載入時才算一次照片費用
export function cardMore(p) { return placeMore(p); }
// 同一次打開網站內，同一個地點 30 分鐘內再查就用剛剛的結果（只放記憶體、不存資料庫；營業中與否每次照現在時間重算）
const LIVE_KEEP = 30 * 60000, liveMemo = new Map();
const memoGet = k => { const m = liveMemo.get(k); return m && Date.now() - m.at < LIVE_KEEP ? m.pl : null; };
const memoSet = (k, pl) => liveMemo.set(k, { pl, at: Date.now() });
const MORE_FIELDS = ['rating', 'userRatingCount', 'regularOpeningHours', 'utcOffsetMinutes', 'photos', 'nationalPhoneNumber', 'websiteURI'];
async function placeMore(p) {
  if (!p.pid) { cardFn?.({ kind: 'place', p: { ...p, more: true } }); return; }
  cardFn?.({ kind: 'place', p: { ...p, loading: true } });
  try {
    let pl = memoGet('more|' + p.pid);
    if (!pl) {
      const { Place } = await window.google.maps.importLibrary('places');
      pl = new Place({ id: p.pid, requestedLanguage: 'zh-TW' });
      await pl.fetchFields({ fields: MORE_FIELDS });
      memoSet('more|' + p.pid, pl);
    }
    const h = pl.regularOpeningHours;
    cardFn?.({ kind: 'place', p: { ...p, more: true, rating: pl.rating ?? null, ratingN: pl.userRatingCount || 0, hours: h?.weekdayDescriptions || null, off: pl.utcOffsetMinutes ?? null, open: h ? openAt(h.periods, pl.utcOffsetMinutes) : null, photo: pl.photos?.[0]?.getURI({ maxWidth: 640 }) || '', phone: pl.nationalPhoneNumber || '', web: pl.websiteURI || '' } });
  } catch (err) { seen(err); cardFn?.({ kind: 'place', p: { ...p, more: true } }); }
}

// 右下角「＋」：地圖出來後捲到地圖（不先放游標，免得手機鍵盤蓋住地圖）
export async function showSearch() {
  await loadApi();
  for (let i = 0; i < 20 && !search?.isConnected; i++) await new Promise(r => setTimeout(r, 100));
  if (!search) return;
  search.closest('.mapwrap')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); // 封面照占掉上半，捲到地圖讓彈出框放得下
}

// Google 地點類型對到行程類型
const TYPE_OF = [[/restaurant|food|meal|bakery|bar\b/, 'restaurant'], [/cafe|coffee|tea/, 'cafe'], [/store|shop|mall|market/, 'shopping'], [/lodging|hotel|hostel/, 'stay'], [/station|airport|transit|bus_stop/, 'transport']];
const typeOf = types => (TYPE_OF.find(([re]) => (types || []).some(t => re.test(t))) || [0, 'attraction'])[1];

// 地點代碼查名稱、座標、Google 地圖連結；回傳 { title, lat, lng, url, addr, type }
// 名稱、Google 地圖連結是 Pro 級欄位；點地圖上的店家、找附近、列出分店時只有地點代碼，要靠它們拿名稱
const INFO_FIELDS = ['displayName', 'location', 'googleMapsURI', 'formattedAddress', 'types', 'addressComponents'];
// 從候選清單選定時，名稱用候選清單上的，只拿 Essentials 欄位：Google 把整段輸入算成「前 12 次候選＋一次 Essentials」；
// 多拿一個 Pro 欄位，整段就會算成最貴的 Enterprise + Atmosphere（Google 官方 session pricing）
const PICK_FIELDS = ['location', 'formattedAddress', 'types', 'addressComponents'];
async function placeInfo(place, fields = INFO_FIELDS, name = '') {
  await place.fetchFields({ fields });
  return toInfo(place, name);
}
function toInfo(place, name = '') {
  const loc = place.location;
  if (!loc) return null;
  const title = (place.displayName || name || '').slice(0, 60);
  // Google 給的連結後面帶一長串追蹤參數，只留地點代碼 cid；沒拿連結時用名稱＋地點代碼組 Google 地圖的搜尋連結
  const cid = (place.googleMapsURI || '').match(/[?&]cid=(\d+)/)?.[1];
  const url = cid ? `https://maps.google.com/?cid=${cid}` : place.googleMapsURI || (place.id ? placeUrl(title, place.id) : '');
  const p = { pid: place.id || '', title, lat: +loc.lat().toFixed(6), lng: +loc.lng().toFixed(6), url, addr: place.formattedAddress || '', type: typeOf(place.types) };
  return { ...p, where: whereOf(place.addressComponents, p) };
}
// 連鎖店分得出是哪一家：地址的「區＋洞」（例如「海雲臺區 佑洞」），加上離目前看的那天行程多遠
function whereOf(comps, p) {
  const get = t => (comps || []).find(c => c.types?.includes(t))?.longText || '';
  // 韓國的地址 Google 常只給英文或韓文，有些整串放在一格裡：抓不到區時從韓文地址找「○○구」「○○동」
  const ko = [/(\S+[구군])(?=\s|$)/.exec(p.addr)?.[1], /(\S+[동읍면])(?=\s|$)/.exec(p.addr)?.[1]].filter(Boolean).join(' ');
  const dist = [get('sublocality_level_1') || get('locality'), get('sublocality_level_2')].filter(Boolean).join(' ') || ko;
  return [dist, farText(p)].filter(Boolean).join('・');
}
const farText = p => (dayHere && Number.isFinite(p.lat) ? `離第 ${dayHere.d} 天行程約 ${kmText(distanceKm(dayHere, p))}` : '');

// 找附近店家：點地圖左上角的搜尋框（還沒打字）時，候選清單列出分類（景點、美食…），點了就把目前畫面附近的 Google 店家標出來；
// 找了以後搜尋框下面才出現分類鈕可切換、「收起店家」可清掉；移動地圖後按「在這一帶重找」。這是找 Google 上的店家，和只篩選自己收藏的「搜尋此區域」不同
const NEAR_CATS = [
  ['sight', '景點', '#2f6fdb', ['tourist_attraction', 'museum', 'park', 'amusement_park', 'art_gallery', 'zoo', 'aquarium', 'historical_landmark']],
  ['food', '美食', '#c2255c', ['restaurant']],
  ['cafe', '咖啡甜點', '#9c6b3f', ['cafe', 'bakery']],
  ['shop', '購物', '#8e44ad', ['shopping_mall', 'department_store', 'market', 'store']],
];
function clearNear() { nearMarks.forEach(m => m.setMap(null)); nearMarks.length = 0; }
function nearView() {
  const b = map.getBounds(), c = map.getCenter();
  if (!b || !c) return null;
  const ne = b.getNorthEast();
  // 畫面中心到角落的距離當半徑，Google 最多只收 50 公里
  const r = Math.min(50000, Math.max(300, distanceKm({ lat: c.lat(), lng: c.lng() }, { lat: ne.lat(), lng: ne.lng() }) * 1000));
  return { lat: c.lat(), lng: c.lng(), r, z: map.getZoom() };
}
const NEAR_AGAIN = '在這一帶重找店家';
function syncNearUi() {
  nearBar?.querySelectorAll('[data-cat]').forEach(b => { b.setAttribute('aria-pressed', b.dataset.cat === nearCat); b.hidden = !nearOpen; });
  const nb = nearBar?.querySelector('[data-near]');
  if (nb) { nb.hidden = !nearOpen; nb.setAttribute('aria-expanded', nearOpen); }
  if (!nearBtn) return;
  const v = nearCat && nearView();
  // 移動超過畫面寬度的三分之一，或縮放過，才出現「在這一帶重找」
  const moved = v && nearAt && (v.z !== nearAt.z || distanceKm(v, nearAt) * 1000 > nearAt.r / 3);
  nearBtn.hidden = !moved;
}
async function runNear() {
  const cat = NEAR_CATS.find(c => c[0] === nearCat), v = nearView();
  if (!cat || !v) return;
  const g = window.google.maps, my = ++nearSeq;
  nearAt = v; syncNearUi();
  nearBtn.hidden = false; nearBtn.disabled = true; nearBtn.textContent = '搜尋中…';
  try {
    const { Place } = await g.importLibrary('places');
    const { places } = await Place.searchNearby({ locationRestriction: { center: { lat: v.lat, lng: v.lng }, radius: v.r }, includedTypes: cat[3], fields: INFO_FIELDS, maxResultCount: 20, rankPreference: 'POPULARITY', language: 'zh-TW' });
    if (my !== nearSeq) return;
    clearNear();
    for (const pl of places || []) {
      const p = toInfo(pl);
      if (!p) continue;
      const m = new g.Marker({ map, position: { lat: p.lat, lng: p.lng }, title: p.title, zIndex: 2, icon: { path: g.SymbolPath.CIRCLE, scale: 6, fillColor: cat[2], fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2, labelOrigin: new g.Point(0, 3.2) }, label: { text: p.title.length > 10 ? p.title.slice(0, 10) + '…' : p.title, color: cat[2], fontSize: '12px', fontWeight: '700', className: 'mnearlab' } });
      m.addListener('click', () => showPlace(p, true));
      nearMarks.push(m);
    }
    nearBtn.textContent = places?.length ? NEAR_AGAIN : '這一帶沒找到店家，移動地圖再試';
  } catch (err) { seen(err); if (my === nearSeq) nearBtn.textContent = '找店家失敗，再試一次'; }
  if (my !== nearSeq) return;
  nearBtn.disabled = false;
  nearBtn.hidden = nearBtn.textContent === NEAR_AGAIN;
}
// 從搜尋框的候選清單選了分類：打開分類鈕並開始找
function startNear(cat) {
  if (!map || !NEAR_CATS.some(c => c[0] === cat)) return;
  nearOpen = true; nearCat = cat;
  nearSeq++; clearNear(); nearAt = null;
  runNear();
}
function nearControls(g, bar) {
  nearBar = document.createElement('div');
  nearBar.className = 'mcats';
  nearBar.innerHTML = `<button type="button" class="mnearopen mwish" data-act="wishOpen" aria-pressed="false" hidden>收藏 <span class="num"></span></button><button type="button" class="wbtn" data-wbox aria-pressed="false" hidden><span class="h">♥</span> 搜尋此區域</button><button type="button" class="mnearopen" data-near aria-expanded="false" hidden>收起店家</button><button type="button" class="mnearopen" data-fitday hidden>看當天全部景點</button>` + NEAR_CATS.map(([k, label, color]) => `<button type="button" data-cat="${k}" aria-pressed="false" style="--c:${color}" hidden>${label}</button>`).join('');
  wBtn = nearBar.querySelector('[data-wbox]');
  nearBar.addEventListener('click', ev => {
    // 「搜尋此區域」：只看地圖範圍內有哪些收藏
    // 已按下時再按一次就關掉（和結果條的 ✕ 一樣）
    if (ev.target.closest('[data-wbox]')) { ev.stopPropagation(); if (wBox) onActRef?.({ dataset: { act: 'wboxClear' } }); else runBox(); return; }
    // 電腦版「收藏」：打開或收起收藏清單
    const wb = ev.target.closest('[data-act="wishOpen"]');
    if (wb) { ev.stopPropagation(); onActRef?.(wb); return; }
    // 看當天全部景點：把當天行程的針都放進畫面
    if (ev.target.closest('[data-fitday]')) { ev.stopPropagation(); view0 = null; fitTo(lastDayPts); return; }
    // 「收起店家」：收起分類鈕，同時清掉找到的店家
    if (ev.target.closest('[data-near]')) {
      ev.stopPropagation();
      nearOpen = false; nearCat = ''; nearSeq++; clearNear(); nearAt = null;
      syncNearUi();
      return;
    }
    const b = ev.target.closest('[data-cat]');
    if (!b) return;
    ev.stopPropagation();
    nearCat = nearCat === b.dataset.cat ? '' : b.dataset.cat;
    nearSeq++; clearNear(); nearAt = null;
    if (nearCat) runNear(); else syncNearUi();
  });
  bar.appendChild(nearBar);
  nearBtn = document.createElement('button');
  nearBtn.type = 'button';
  nearBtn.className = 'mnear';
  nearBtn.hidden = true;
  nearBtn.textContent = NEAR_AGAIN;
  nearBtn.addEventListener('click', ev => { ev.stopPropagation(); runNear(); });
  // 下方中間：「搜尋此區域」的結果條在上、找附近店家的重找鈕在下，兩個可以同時出現
  // 外框固定寬度，Google 才會一直把它放在正中間（內容出現或消失時不會重新置中）
  const bottom = document.createElement('div');
  bottom.className = 'mbottom';
  wBar = document.createElement('div');
  wBar.className = 'wbar';
  wBar.setAttribute('role', 'status');
  wBar.hidden = true;
  wBar.addEventListener('click', ev => {
    const b = ev.target.closest('button');
    if (!b) return;
    ev.stopPropagation();
    if (b.hasAttribute('data-wre')) runBox(); else onActRef?.(b);
  });
  bottom.append(wBar, nearBtn);
  map.controls[g.ControlPosition.BOTTOM_CENTER].push(bottom);
  map.addListener('idle', syncNearUi);
  map.addListener('idle', syncBoxMoved);
}

// 搜尋此區域：記下目前地圖範圍交給畫面去篩收藏；地圖移動後不自動重算，結果條提示重新搜尋
function boxStyle() {
  if (document.getElementById('wboxcss')) return;
  const st = document.createElement('style');
  st.id = 'wboxcss';
  st.textContent = `.mcats .wbtn::before{display:none}.mcats .wbtn .h{color:${WISH_PINK}}.mcats .wbtn[aria-pressed="true"]{background:${WISH_PINK};color:#fff}.mcats .wbtn[aria-pressed="true"] .h{color:#fff}
.mbottom{display:flex;flex-direction:column;align-items:center;gap:8px;width:min(480px,calc(100vw - 40px));pointer-events:none}.mbottom>*{pointer-events:auto}
.wbar{margin-bottom:8px;display:flex;align-items:center;flex-wrap:wrap;justify-content:center;gap:4px 10px;background:#fff;color:#1f2937;border-radius:20px;padding:7px 8px 7px 16px;box-shadow:var(--sh-pop);font-size:14px;font-weight:600}
.wbar[hidden]{display:none}.mbottom:has(.mnear:not([hidden])) .wbar{margin-bottom:0}
.wbar .h{color:${WISH_PINK}}.wbar button{border:0;font:inherit;cursor:pointer;border-radius:999px}
.wbar .go{background:#1f2937;color:#fff;padding:5px 12px;font-size:13px}.wbar .lk{background:none;color:#c2410c;padding:4px 2px;font-size:13px;text-decoration:underline}
.wbar .re{background:#fff4e6;color:#c2410c;padding:5px 12px;font-size:13px}.wbar .x{background:none;color:#6b7280;width:30px;height:30px;font-size:16px}
.wlegend{margin:0 0 72px 10px;background:#fff;color:#1f2937;border-radius:12px;padding:8px 12px;box-shadow:var(--sh-pop);font-size:12px;line-height:1.9}
.wlegend[hidden]{display:none}.wlegend i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;vertical-align:-1px}
.wlegend button{border:0;background:none;font:inherit;color:#6b7280;text-decoration:underline;cursor:pointer;padding:0;float:right;margin-left:12px}
@media (max-width:700px){.wlegend{margin:0 0 60px 8px;padding:6px 10px;line-height:1.7}.wlegend div{white-space:nowrap}.wlegend div:nth-of-type(n+4){display:none}}`; /* 手機地圖小，圖例只留和收藏有關的三行，才不會蓋住上面的按鈕 */
  document.head.appendChild(st);
}
const LEGEND_KEY = 'wboxLegend';
function showLegend(g) {
  try { if (localStorage.getItem(LEGEND_KEY)) return; } catch { return; }
  if (!wLegend) {
    wLegend = document.createElement('div');
    wLegend.className = 'wlegend';
    wLegend.innerHTML = `<button type="button">收起</button><div><i style="background:${DAY}"></i>當天行程（號碼）</div><div><i style="background:${WISH_PINK}"></i>收藏，還沒排進這天</div><div><i style="background:${WISH_PINK};opacity:.3"></i>收藏，但不在這一帶</div><div><i style="background:${WISH}"></i>搜尋到的地點（還沒收藏）</div><div><i style="background:#2f6fdb"></i>找附近店家（分類色）</div>`;
    wLegend.querySelector('button').addEventListener('click', ev => { ev.stopPropagation(); wLegend.hidden = true; try { localStorage.setItem(LEGEND_KEY, '1'); } catch { /* 無痕模式存不了，下次再顯示 */ } });
    map.controls[g.ControlPosition.LEFT_BOTTOM].push(wLegend);
  }
  wLegend.hidden = false;
}
function runBox() {
  const b = map?.getBounds();
  if (!b) return;
  const ne = b.getNorthEast(), sw = b.getSouthWest();
  const r = n => +n.toFixed(6);
  // 交給畫面的處理：和點按鈕一樣用 data-act
  onActRef?.({ dataset: { act: 'wboxRun', box: [r(sw.lat()), r(sw.lng()), r(ne.lat()), r(ne.lng()), map.getZoom()].join(',') } });
  showLegend(window.google.maps);
}
// 移動超過範圍的四分之一或縮放過，才算「地圖已移動」
function syncBoxMoved() {
  const re = wBar?.querySelector('[data-wre]'), c = map?.getCenter();
  if (!re || !wBox || !c) return;
  const dy = Math.abs(c.lat() - (wBox.s + wBox.n) / 2), dx = Math.abs(c.lng() - (wBox.w + wBox.e) / 2);
  re.hidden = !(map.getZoom() !== wBox.z || dy > (wBox.n - wBox.s) / 4 || dx > Math.abs(wBox.e - wBox.w) / 4);
}
function syncBox(data) {
  boxStyle();
  if (wBtn) { wBtn.hidden = !data.wishN; wBtn.setAttribute('aria-pressed', !!data.box); }
  const b = data.box || null;
  wBox = b;
  const where = b?.area ? `「${esc(b.area)}」` : '';
  const html = !b ? '' : `${b.cnt ? `<span><span class="h">♥</span> 這一帶${where}有 <b class="num">${b.cnt}</b> 個收藏</span><button type="button" class="go" data-act="wboxList" data-v="in">看清單</button>` : `<span>這一帶${where}沒有收藏</span>`}${b.noxy ? `<button type="button" class="lk" data-act="wboxList" data-v="noxy">另有 ${b.noxy} 個沒有位置</button>` : ''}<button type="button" class="re" data-wre hidden>地圖已移動，重新搜尋</button><button type="button" class="x" data-act="wboxClear" aria-label="清除搜尋此區域">✕</button>`;
  if (html !== wHtml) { wHtml = html; wBar.innerHTML = html; }
  wBar.hidden = !b;
  syncBoxMoved();
}

// 候選清單上的地址拿掉開頭的國名，留下城市、區（例如「釜山廣域市海雲臺區」）
const shortAddr = t => t.replace(/^(大韓民國|南韓|韓國|日本|台灣|臺灣|中華民國)\s*/, '');
// 輸入框打字時跳出 Google 候選地點（Places API (New) 自動完成）
// near()：回傳要優先找的範圍（地圖目前看到的範圍，或行程大約位置），沒有就回傳 null；onPick(地點)
// onSelf(名稱)：有給的話，清單最後一列是「自己輸入」，找不到地點時用
export async function attachSuggest(input, near, onPick, onSelf) {
  await loadApi();
  const { AutocompleteSuggestion, AutocompleteSessionToken } = await window.google.maps.importLibrary('places');
  const list = document.createElement('div');
  list.className = 'sugg';
  list.setAttribute('role', 'listbox');
  list.hidden = true;
  input.after(list);
  input.setAttribute('autocomplete', 'off');
  let token = new AutocompleteSessionToken(), timer, seq = 0, rows = [], at = -1, shops = null;
  const close = () => { list.hidden = true; at = -1; };
  const mark = () => list.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-selected', i === at));
  // 地圖上的搜尋框：優先找目前看的那天行程附近，候選地點標出離這天多遠，最後可以「列出所有分店」
  const onMap = !!input.closest('.msearch');
  const here = () => (onMap && dayHere ? { lat: dayHere.lat, lng: dayHere.lng } : null);
  // 地圖搜尋框還沒打字：候選清單先列出找附近店家的分類，是搜尋的次要選項
  function nearMenu() {
    rows = []; shops = null; at = -1;
    list.innerHTML = NEAR_CATS.map(([k, label, color], i) => `<button type="button" role="option" data-i="${i}" data-cat="${k}" class="suggnear" style="--c:${color}"><b>附近的${label}</b>${i ? '' : '<span>標出目前地圖這一帶的 Google 店家</span>'}</button>`).join('');
    list.hidden = false;
  }
  async function pick(i) {
    const nb = list.children[i];
    if (nb?.dataset.cat) { close(); input.blur(); startNear(nb.dataset.cat); return; }
    if (shops) { const p = shops[i]; close(); if (p) onPick(p); return; }
    const pred = rows[i];
    if (!pred) {
      if (onMap && i === rows.length) { await branches(); return; }
      close();
      if (onSelf && i === rows.length + (onMap ? 1 : 0)) onSelf(input.value.trim());
      return;
    }
    close();
    try {
      // toPlace() 帶著這段輸入的代碼，fetchFields 查完這段就結束；下一次打字換新代碼
      const p = await placeInfo(pred.toPlace(), PICK_FIELDS, pred.mainText?.text || pred.text?.text || '');
      token = new AutocompleteSessionToken();
      // 候選清單上的地址是中文，詳細資料的地址有時是英文：詳細地址沒有中文字時才用候選清單的
      if (p) onPick({ ...p, addr: /[\u4e00-\u9fff]/.test(p.addr) ? p.addr : pred.secondaryText?.text || p.addr });
    } catch (err) { seen(err); }
  }
  // 列出所有分店：用關鍵字查最多 8 家，每家寫出在哪一區、離這天行程多遠，近的排前面
  async function branches() {
    const q = input.value.trim(), my = ++seq;
    if (!q) return;
    list.innerHTML = '<button type="button" disabled><span>正在找所有分店…</span></button>';
    try {
      const { Place } = await window.google.maps.importLibrary('places');
      const c = here();
      const { places } = await Place.searchByText({ textQuery: q, fields: INFO_FIELDS, ...(c ? { locationBias: { center: c, radius: 20000 } } : {}), maxResultCount: 8, language: 'zh-TW' });
      if (my !== seq) return;
      shops = (places || []).map(toInfo).filter(Boolean);
      if (c) shops.sort((a, b) => distanceKm(c, a) - distanceKm(c, b));
      at = -1;
      list.innerHTML = shops.length ? shops.map((p, i) => `<button type="button" role="option" data-i="${i}"><b>${esc(p.title)}</b><span>${esc(p.where || p.addr)}</span></button>`).join('')
        : '<button type="button" disabled><span>沒有找到其他分店</span></button>';
      list.hidden = false;
      input.focus();
    } catch (err) { seen(err); list.innerHTML = '<button type="button" disabled><span>查詢失敗，請稍後再試</span></button>'; }
  }
  async function run() {
    const q = input.value.trim(), my = ++seq;
    shops = null;
    if (q.length < 2) { if (onMap && document.activeElement === input) nearMenu(); else close(); return; }
    try {
      const c = here();
      const bias = c ? { center: c, radius: 8000 } : near();
      const { suggestions } = await AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: q, sessionToken: token, language: 'zh-TW', ...(bias ? { locationBias: bias } : {}), ...(c ? { origin: c } : {}) });
      if (my !== seq || document.activeElement !== input) return;
      rows = suggestions.map(s => s.placePrediction).filter(Boolean).slice(0, 5);
      // 同名的店（連鎖店）離這天近的排前面，其他照 Google 的順序
      const first = new Map();
      rows.forEach((r, i) => { const k = r.mainText?.text || r.text.text; if (!first.has(k)) first.set(k, i); });
      const key = r => first.get(r.mainText?.text || r.text.text);
      rows = rows.map((r, i) => ({ r, i })).sort((a, b) => key(a.r) - key(b.r) || (a.r.distanceMeters ?? 1e9) - (b.r.distanceMeters ?? 1e9) || a.i - b.i).map(x => x.r);
      const far = r => (c && Number.isFinite(r.distanceMeters) ? `離第 ${dayHere.d} 天行程約 ${kmText(r.distanceMeters / 1000)}` : '');
      at = -1;
      list.innerHTML = rows.map((r, i) => `<button type="button" role="option" data-i="${i}"><b>${esc(r.mainText?.text || r.text.text)}</b><span>${esc([shortAddr(r.secondaryText?.text || ''), far(r)].filter(Boolean).join('・'))}</span></button>`).join('')
        + (onMap ? `<button type="button" role="option" data-i="${rows.length}" class="suggself"><span>列出所有「${esc(q)}」，看是哪一家分店</span></button>` : '')
        + (onSelf ? `<button type="button" role="option" data-i="${rows.length + (onMap ? 1 : 0)}" class="suggself"><span>找不到？自己輸入「${esc(q)}」</span></button>` : '');
      list.hidden = !list.children.length;
    } catch (err) { seen(err); close(); }
  }
  input.addEventListener('input', ev => { if (ev.isComposing) return; clearTimeout(timer); timer = setTimeout(run, 400); });
  input.addEventListener('compositionend', () => { clearTimeout(timer); timer = setTimeout(run, 400); });
  input.addEventListener('blur', () => setTimeout(close, 150));
  if (onMap) input.addEventListener('focus', () => { if (input.value.trim().length < 2) nearMenu(); });
  input.addEventListener('keydown', ev => {
    if (input.closest('.msearch')) ev.stopPropagation(); // 不讓地圖拿方向鍵去移動畫面
    if (list.hidden) return;
    ev.stopPropagation(); // 候選清單開著時，Enter、Esc 只管清單
    const n = list.children.length;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); at = (at + (ev.key === 'ArrowDown' ? 1 : n - 1)) % n; mark(); }
    // 還沒打字只列出店家分類時，Enter 不要直接開始找店家
    else if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); if (at >= 0 || !list.children[0]?.dataset.cat) pick(Math.max(at, 0)); }
    else if (ev.key === 'Escape') close();
  });
  list.addEventListener('pointerdown', ev => ev.preventDefault()); // 點選項時輸入框不要先失去焦點
  list.addEventListener('click', ev => { ev.stopPropagation(); const b = ev.target.closest('button'); if (b) pick(+b.dataset.i); });
}

// 名稱放在彈出框的標題列（和關閉鈕同一行），上方才不會空一大塊
function openPop(p, m) {
  if (cardOn) {
    keepView(); info.close(); temp?.setMap(null); pick(p.id);
    if (map.getZoom() < 15) map.setZoom(15); centerOn(m.getPosition(), true);
    cardFn({ kind: p.kind, id: p.kind === 'wish' ? p.id.slice(2) : p.id });
    return;
  }
  const head = document.createElement('b');
  head.className = 'mpophead';
  head.textContent = p.title;
  info.setOptions({ headerContent: head, content: popup(p, onActRef) });
  info.open({ map, anchor: m });
}
// 點地圖上的號碼針，左邊行程捲到那一站並閃一下
function showInList(id) {
  const el = document.querySelector(`section.day [data-iid="${CSS.escape(id)}"]`);
  if (!el) return;
  // 電腦版只捲左邊行程欄；手機版捲整頁，讓那一站出現在地圖下面
  const box = el.closest('.day');
  if (box && box.scrollHeight > box.clientHeight + 4) box.scrollTo({ top: el.offsetTop - box.offsetTop - box.clientHeight / 3, behavior: 'smooth' });
  else { const top = document.querySelector('.mtop'); window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - (top ? top.getBoundingClientRect().bottom : 80) - 12, behavior: 'smooth' }); }
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}
// 收藏的點：粉紅色愛心圓點；縮小地圖時相近的點合併成一個數字圓圈，放大再散開
// 收藏照 Google 地圖收藏「最愛」的樣子：粉紅色圓形、白邊、白色愛心，使用者一看就知道是自己收藏的
const WISH_PINK = '#e8577a', CELL = 44;
const WISH_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><circle cx="14" cy="14" r="12" fill="${WISH_PINK}" stroke="#fff" stroke-width="2.5"/><path d="M14 20.2s-5.8-3.6-5.8-7.6a3.1 3.1 0 0 1 5.8-1.6 3.1 3.1 0 0 1 5.8 1.6c0 4-5.8 7.6-5.8 7.6z" fill="#fff"/></svg>`;
const WISH_ICON = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(WISH_SVG);
function drawWish() {
  const g = window.google?.maps, z = map?.getZoom(), proj = map?.getProjection();
  if (!g || z === undefined || !proj || z === clusterZoom) return;
  clusterZoom = z;
  wishMarks.forEach(m => m.setMap(null)); wishMarks = [];
  const scale = 2 ** z, cells = new Map();
  for (const p of wishPts) {
    const w = proj.fromLatLngToPoint(new g.LatLng(p.lat, p.lng));
    const k = `${p.dim ? 'd' : ''}${Math.floor(w.x * scale / CELL)}:${Math.floor(w.y * scale / CELL)}`; // 範圍內外分開合併，亮的數字才會和結果條一樣
    (cells.get(k) || cells.set(k, []).get(k)).push(p);
  }
  for (const list of cells.values()) {
    if (list.length === 1 || z >= 17) {
      for (const p of list) {
        const m = new g.Marker({ map, position: { lat: p.lat, lng: p.lng }, title: p.title, zIndex: p.dim ? 0 : 1, opacity: p.dim ? 0.3 : 1, icon: { url: WISH_ICON, scaledSize: new g.Size(26, 26), anchor: new g.Point(13, 13) } });
        m.addListener('click', () => openPop(p, m));
        markers.set(p.id, m); wishMarks.push(m);
        if (p.id === selId) { selId = ''; pick(p.id); }
      }
      continue;
    }
    const b = new g.LatLngBounds();
    list.forEach(p => b.extend({ lat: p.lat, lng: p.lng }));
    const m = new g.Marker({ map, position: b.getCenter(), zIndex: 0, opacity: list[0].dim ? 0.3 : 1, title: `${list.length} 個收藏的地點，點一下放大`,
      icon: { path: g.SymbolPath.CIRCLE, scale: 11 + Math.min(6, list.length / 3), fillColor: WISH_PINK, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 },
      label: { text: String(list.length), color: '#fff', fontSize: '12px', fontWeight: '700' } });
    m.addListener('click', () => { map.fitBounds(b, 60); if (map.getZoom() <= z) map.setZoom(z + 2); });
    wishMarks.push(m);
  }
}

// data：{ points: [{ id, kind: 'day'|'wish', n, lat, lng, title, sub, url, opts（天數下拉選項）, color }], fit, fitAll（只看某區域時連收藏一起框）, focus, opts }
// onPlace(動作 'placeAdd'|'placeWish', 地點, 第幾天)：搜尋或點地圖上的地點後按加入，成功回傳 true
// 深色模式的底圖：顏色接近頁面深藍底，路名、地名維持看得清楚
const DARK = [
  { elementType: 'geometry', stylers: [{ color: '#1b2638' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9aa9bd' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0f1622' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#3a4a63' }] },
  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#1f2b3e' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#223047' }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#b7c4d6' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#1d3a36' }] },
  { featureType: 'poi.park', elementType: 'labels.text.fill', stylers: [{ color: '#7fb3a6' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#2c3a52' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#1b2638' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#a9b6c8' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#3d4f6d' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#1b2638' }] },
  { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#2a374b' }] },
  { featureType: 'transit.station', elementType: 'labels.text.fill', stylers: [{ color: '#c3cfdf' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0c1a2b' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#5f7899' }] }
];
const DARK_MQ = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => { const t = document.documentElement.dataset.theme; return t ? t === 'dark' : DARK_MQ.matches; };
// 切換深淺色（按鈕或跟著系統）時，地圖跟著換
function followTheme() {
  const set = () => map?.setOptions({ styles: isDark() ? DARK : null });
  set();
  DARK_MQ.addEventListener('change', set);
  new MutationObserver(set).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

let syncSeq = 0;
// 給司機看的小地圖：整個網站只建立一張（每建立一張地圖算一次地圖載入），之後換地點只移動大頭針
// 給司機看「顯示當地語言」：按了才查，結果只放在這次開著的網頁（不存資料庫）
// 只用綁定的地點代碼查（不用名稱在附近找，避免找到別間店），沒有代碼就回傳 null
// 用當地語言查名稱和地址（Pro，一次）；韓文地址拿掉開頭的「대한민국」
const localMemo = new Map();
export async function localPlace(p, lang) {
  const id = p.pid || '';
  if (!id) return null;
  const k = [id, lang].join('|');
  if (localMemo.has(k)) return localMemo.get(k);
  await loadApi();
  const { Place } = await window.google.maps.importLibrary('places');
  const pl = new Place({ id, requestedLanguage: lang });
  await pl.fetchFields({ fields: ['displayName', 'formattedAddress'] });
  const r = pl.displayName ? { name: pl.displayName, addr: (pl.formattedAddress || '').replace(/^대한민국\s*/, '') } : null;
  localMemo.set(k, r);
  return r;
}

let dMap, dBox, dPin;
export async function driverMap(slot, p) {
  if (!slot) return;
  await loadApi();
  if (!slot.isConnected) return; // 載入期間視窗已經關了
  const g = window.google.maps, at = { lat: p.lat, lng: p.lng };
  if (!dMap) {
    dBox = document.createElement('div');
    dBox.style.cssText = 'width:100%;height:100%';
    dMap = new g.Map(dBox, { center: at, zoom: 16, disableDefaultUI: true, zoomControl: true, clickableIcons: false, gestureHandling: 'cooperative' });
    dPin = new g.Marker({ map: dMap });
  }
  dMap.setOptions({ styles: isDark() ? DARK : null });
  slot.appendChild(dBox);
  dPin.setOptions({ position: at, title: p.name || '' });
  dMap.setCenter(at);
  dMap.setZoom(16);
}

export async function syncMap(data, onAct, onPlace, onCard) {
  const my = ++syncSeq;
  await loadApi();
  const slot = document.getElementById('mapslot'); // 載入期間畫面可能重畫過，重新找一次
  if (!slot) return;
  const g = window.google.maps;
  if (!map) {
    box = document.createElement('div');
    box.className = 'lmap';
    map = new g.Map(box, { center: { lat: 23.7, lng: 121 }, zoom: 7, mapTypeControl: false, streetViewControl: false, clickableIcons: true, gestureHandling: 'greedy' });
    followTheme();
    info = new g.InfoWindow();
    // 左上角搜尋框：打字跳出候選地點，選了就插針
    const bar = document.createElement('div');
    bar.className = 'msearch';
    bar.innerHTML = `<div class="suggwrap"><input type="search" class="input" placeholder="搜尋地點，或找附近店家" aria-label="搜尋地點"></div>`;
    search = bar.querySelector('input');
    map.controls[g.ControlPosition.TOP_LEFT].push(bar);
    nearControls(g, bar);
    map.addListener('idle', drawWish);
    attachSuggest(search, () => map.getBounds() || null, showPlace, title => act?.('placeSelf', { title }, 0)).catch(seen);
    // 點地圖上的店家、景點圖示：不開 Google 原本的小視窗，改開可以加入行程的彈出框
    const { Place } = await g.importLibrary('places');
    map.addListener('click', async ev => {
      if (!ev.placeId) return;
      ev.stop();
      try { const p = await placeInfo(new Place({ id: ev.placeId, requestedLanguage: 'zh-TW' })); if (p) showPlace(p); } catch (err) { seen(err); }
    });
  }
  if (my !== syncSeq) return; // 第一次建地圖要等一下，這段期間畫面又更新過，就用新的資料，不要拿舊的蓋回去
  act = onPlace;
  cardFn = onCard || null; cardOn = !!(data.card && onCard);
  if (!cardOn) { view0 = null; pick(''); }
  // 換了旅程或天數選項，先前搜到的地點彈出框裡的天數已經不對，收掉
  const opts = `${String(data.fit).split(':')[0]}|${data.opts || ''}`;
  if (opts !== lastOpts) { lastOpts = opts; clearPlace(); }
  dayOptsHtml = data.opts || '';
  const here = data.points.filter(q => q.kind === 'day');
  dayHere = here.length && dayOptsHtml ? { lat: here.reduce((t, q) => t + q.lat, 0) / here.length, lng: here.reduce((t, q) => t + q.lng, 0) / here.length, d: curDay() } : null;
  if (box.parentNode !== slot) slot.appendChild(box);
  const key = JSON.stringify(data.points);
  if (key !== lastKey) {
    lastKey = key;
    markers.forEach(m => m.setMap(null)); markers.clear();
    const was = selId; selId = '';
    // 當天行程照 1、2、3 的順序用虛線連起來，看得出怎麼走
    const route = data.points.filter(p => p.kind === 'day').sort((a, b) => a.n - b.n).map(p => ({ lat: p.lat, lng: p.lng }));
    line?.setMap(null);
    line = route.length > 1 ? new g.Polyline({ map, path: route, strokeOpacity: 0, zIndex: 0, icons: [{ icon: { path: 'M 0,-1 0,1', strokeColor: DAY, strokeOpacity: 0.9, strokeWeight: 3, scale: 3 }, offset: '0', repeat: '14px' }] }) : null;
    wishPts = data.points.filter(p => p.kind === 'wish'); clusterZoom = -1;
    for (const p of data.points.filter(q => q.kind === 'day')) {
      const day = true;
      const m = new g.Marker({
        map, position: { lat: p.lat, lng: p.lng }, title: day ? `${p.n}. ${p.title}` : p.title, zIndex: day ? 1000 - p.n : 1,
        icon: { path: g.SymbolPath.CIRCLE, scale: day ? 13 : 7, fillColor: day ? DAY : p.color || WISH, fillOpacity: day ? 1 : 0.85, strokeColor: '#fff', strokeWeight: day ? 3 : 2 },
        label: day ? { text: String(p.n), color: '#fff', fontSize: '12px', fontWeight: '700' } : null,
      });
      m.addListener('click', () => { openPop(p, m); if (!cardOn) showInList(p.id); });
      markers.set(p.id, m);
    }
    if (was) pick(was);
  }
  onActRef = onAct;
  drawWish();
  syncBox(data);
  // 換天或地點數量變了，把所有針放進畫面
  // 當天有行程針時只框住行程針，收藏的點在附近才會看到，不會把畫面拉到整座城市
  const dayPts = data.points.filter(p => p.kind === 'day'), fitPts = dayPts.length && !data.fitAll ? dayPts : data.points;
  // 「搜尋此區域」進行中不自動框範圍，地圖停在搜尋的那一帶（打開清單、多放上收藏都不會跳走）
  if (data.box) lastFit = data.fit;
  lastDayPts = dayPts;
  const wishBtn = nearBar?.querySelector('[data-act="wishOpen"]');
  if (wishBtn) { wishBtn.hidden = !data.wishBtn; if (data.wishBtn) { wishBtn.setAttribute('aria-pressed', data.wishBtn.on); wishBtn.querySelector('.num').textContent = data.wishBtn.n; } }
  const fitBtn = nearBar?.querySelector('[data-fitday]');
  if (fitBtn) fitBtn.hidden = dayPts.length < 2;
  if (data.fit !== lastFit && fitPts.length) {
    lastFit = data.fit; fitTrip = String(data.fit).split(':')[0]; lastDest = '';
    // 地圖已經框到新加的點，關掉資訊卡時不要再跳回開卡前的範圍
    view0 = null;
    fitTo(fitPts);
  }
  // 這趟旅程還沒有任何地點（地圖從沒框過）：移到目的地，不停在台灣；每趟只移一次
  const tid = String(data.fit).split(':')[0];
  curTid = tid; // 換到別趟（就算那趟沒有目的地），前一趟還沒查完的目的地就不套用
  if (!data.points.length && data.dest && fitTrip !== tid && lastDest !== `dest:${tid}|${data.dest}` && !data.box) {
    lastDest = `dest:${tid}|${data.dest}`;
    goDest(tid, data.dest, data.destCity).catch(seen);
  }
  if (data.focus !== lastFocus) {
    lastFocus = data.focus;
    if (cardOn && data.focus) keepView();
    const wp = wishPts.find(p => p.id === data.focus);
    if (wp && !wishMarks.some(m => m === markers.get(wp.id) && m.getMap())) { map.setZoom(Math.max(map.getZoom(), 17)); centerOn({ lat: wp.lat, lng: wp.lng }); drawWish(); }
    const m = markers.get(data.focus);
    if (m) { if (map.getZoom() < 15) map.setZoom(15); centerOn(m.getPosition(), true); g.event.trigger(m, 'click'); }
  }
}

// 收藏連結只記到大約哪一區（誤差數公里），用名稱加大約位置請 Google 查精確座標
// 要在 Google Cloud 啟用 Places API (New)；沒啟用時回傳 'off'；查到時回傳 { lat, lng, placeId }
export async function locate(p) {
  await loadApi();
  // 沒有大約位置（整趟旅程都還沒有座標）時只靠名稱加城市查
  const near = Number.isFinite(p.lat) && Number.isFinite(p.lng) ? { lat: p.lat, lng: p.lng } : null;
  try {
    // maxKm：查到的地點離大約位置多遠以內才算數（預設 30 公里；位置有誤重查時用旅程中心，放寬）
    const max = p.maxKm || 30;
    // 拆成兩步比較省：只拿地點代碼的文字搜尋不收費，再用代碼查位置（地點詳細資料 Essentials）；原本一次拿位置是文字搜尋 Pro
    const pl = await placeById(await firstId({ textQuery: p.title, ...(near ? { locationBias: { center: near, radius: Math.min(max, 50) * 1000 } } : {}) }), ['location']);
    const loc = pl?.location;
    const xy = loc && { lat: +loc.lat().toFixed(6), lng: +loc.lng().toFixed(6), placeId: pl.id || '' };
    if (xy && (!near || distanceKm(near, xy) < max)) return xy; // 查到太遠的同名地點就不用
    // 用旅程中心查不到時，可能本來就在別的城市（例如兩國的旅程），改在它原本的位置附近查
    return p.own ? locate({ ...p.own, title: p.title }) : null;
  } catch (err) {
    seen(err);
    return /not been used|disabled|not authorized|PERMISSION_DENIED|REQUEST_DENIED/i.test(String(err?.message || err)) ? 'off' : null;
  }
}

// 文字搜尋只拿第一筆的地點代碼（Text Search Essentials IDs Only，不收費）；找不到回傳空字串
async function firstId(q) {
  const { Place } = await window.google.maps.importLibrary('places');
  const { places } = await Place.searchByText({ ...q, fields: ['id'], maxResultCount: 1, language: 'zh-TW' });
  return places?.[0]?.id || '';
}
// 用地點代碼查指定欄位，沒有代碼回傳 null
async function placeById(id, fields) {
  if (!id) return null;
  const { Place } = await window.google.maps.importLibrary('places');
  const pl = new Place({ id });
  await pl.fetchFields({ fields });
  return pl;
}

// 用地點代碼重查座標（Google 規定座標最多存 30 天）；代碼失效或查不到回傳 null，沒啟用 Places API 回傳 'off'
export async function locateById(placeId) {
  await loadApi();
  const { Place } = await window.google.maps.importLibrary('places');
  try {
    const pl = new Place({ id: placeId });
    await pl.fetchFields({ fields: ['location'] });
    const loc = pl.location;
    return loc ? { lat: +loc.lat().toFixed(6), lng: +loc.lng().toFixed(6), placeId } : null;
  } catch (err) {
    seen(err);
    return /not been used|disabled|not authorized|PERMISSION_DENIED|REQUEST_DENIED/i.test(String(err?.message || err)) ? 'off' : null;
  }
}

// 兩站之間要花幾分鐘（Routes API）；要在 Google Cloud 啟用 Routes API，沒啟用時回傳 'off'
export async function travelMin(a, b, mode) {
  await loadApi();
  const { Route } = await window.google.maps.importLibrary('routes');
  try {
    const { routes } = await Route.computeRoutes({ origin: { lat: a.lat, lng: a.lng }, destination: { lat: b.lat, lng: b.lng }, travelMode: mode, fields: ['durationMillis'] });
    const ms = routes?.[0]?.durationMillis;
    return Number.isFinite(ms) ? Math.max(1, Math.round(ms / 60000)) : null;
  } catch (err) {
    seen(err);
    return /not been used|disabled|not authorized|PERMISSION_DENIED|REQUEST_DENIED/i.test(String(err?.message || err)) ? 'off' : null;
  }
}

// 現在有沒有營業：附近模式按「查營業中」時才查。回傳 true／false；查不到或沒有營業時間是 null；
// 永久歇業回傳 'gone'；沒啟用 Places API 回傳 'off'
// 有地點代碼就用代碼查（地點詳細資料）；沒有就先用名稱在附近找代碼（只拿代碼的文字搜尋，不收費），再用代碼查，
// 找到的離地點超過 500 公尺就不算（別處的同名店家）
const HOURS_FIELDS = ['regularOpeningHours', 'currentOpeningHours', 'utcOffsetMinutes', 'businessStatus'];
export async function openNow(p) {
  await loadApi();
  try {
    let pl = null;
    if (p.placeId) pl = await placeById(p.placeId, HOURS_FIELDS);
    else {
      const x = await placeById(await firstId({ textQuery: p.title, locationBias: { center: { lat: p.lat, lng: p.lng }, radius: 300 } }), [...HOURS_FIELDS, 'location']);
      const loc = x?.location;
      if (loc && distanceKm(p, { lat: loc.lat(), lng: loc.lng() }) <= 0.5) pl = x;
    }
    if (!pl) return null;
    if (pl.businessStatus === 'CLOSED_PERMANENTLY') return 'gone';
    // 國定假日、臨時公休等特殊時段在 currentOpeningHours，有的話優先用；Place.isOpen() 只有測試版地圖才有，自己照營業時段算
    const hours = pl.currentOpeningHours?.periods?.length ? pl.currentOpeningHours : pl.regularOpeningHours;
    return hours ? openAt(hours.periods, pl.utcOffsetMinutes) : null;
  } catch (err) {
    seen(err);
    return /not been used|disabled|not authorized|PERMISSION_DENIED|REQUEST_DENIED/i.test(String(err?.message || err)) ? 'off' : null;
  }
}

// 時間軸點開一站、按「查看即時景點資訊」時，查 Google 的照片、地址、評分、電話、網站、今天營業時間；只在畫面上顯示，不存
// 有地點代碼就用代碼查（地點詳細資料 Enterprise）；沒有就先用名稱在座標附近找代碼（只拿代碼的文字搜尋，不收費），
// 再用代碼查，找到的離座標超過 500 公尺就不算。查不到回傳 null；回傳的 placeId 讓畫面補存沒有代碼的站
const LIVE_FIELDS = ['formattedAddress', 'rating', 'userRatingCount', 'regularOpeningHours', 'currentOpeningHours', 'utcOffsetMinutes', 'photos', 'nationalPhoneNumber', 'websiteURI', 'businessStatus'];
export async function placeLive(p) {
  try { return await liveOf(p); } catch (err) { seen(err); return null; }
}
async function liveOf(p) {
  const key = p.placeId ? 'live|' + p.placeId : `live|${p.title}|${p.lat}|${p.lng}`;
  let pl = memoGet(key);
  if (pl) return liveOut(pl);
  await loadApi();
  const { Place } = await window.google.maps.importLibrary('places');
  if (p.placeId) {
    pl = new Place({ id: p.placeId, requestedLanguage: 'zh-TW' });
    await pl.fetchFields({ fields: LIVE_FIELDS });
  } else {
    const id = await firstId({ textQuery: p.title, locationBias: { center: { lat: p.lat, lng: p.lng }, radius: 300 } });
    if (id) {
      const x = new Place({ id, requestedLanguage: 'zh-TW' });
      await x.fetchFields({ fields: [...LIVE_FIELDS, 'location'] });
      const loc = x.location;
      if (loc && distanceKm(p, { lat: loc.lat(), lng: loc.lng() }) <= 0.5) pl = x;
    }
  }
  if (!pl) return null;
  memoSet(key, pl);
  if (pl.id) memoSet('live|' + pl.id, pl); // 沒代碼的站查到後會補存代碼，下次用代碼的鍵也能直接用
  return liveOut(pl);
}
function liveOut(pl) {
  const hours = pl.currentOpeningHours?.periods?.length ? pl.currentOpeningHours : pl.regularOpeningHours;
  const ph = pl.photos?.[0];
  return {
    placeId: pl.id || '',
    addr: pl.formattedAddress || '',
    rating: pl.rating ?? null, ratingN: pl.userRatingCount || 0,
    phone: pl.nationalPhoneNumber || '', web: pl.websiteURI || '',
    photo: ph ? ph.getURI({ maxWidth: 240, maxHeight: 240 }) : '',
    photoBy: ph?.authorAttributions?.[0]?.displayName || '',
    open: pl.businessStatus === 'CLOSED_PERMANENTLY' ? { on: false, text: '已歇業' } : hours ? hoursNow(hours.periods, pl.utcOffsetMinutes) : null,
  };
}
// 今天營業時間：營業中寫幾點打烊，沒營業寫幾點開門（24 小時內）；一整天沒開寫「今天休息」
function hoursNow(periods, off) {
  if (!Array.isArray(periods) || !periods.length || !Number.isFinite(off)) return null;
  if (periods.some(p => p.open && !p.close)) return { on: true, text: '24 小時營業' };
  const WEEK = 7 * 1440, local = new Date(Date.now() + off * 60000);
  const t = local.getUTCDay() * 1440 + local.getUTCHours() * 60 + local.getUTCMinutes();
  const at = x => x.day * 1440 + (x.hour || 0) * 60 + (x.minute || 0);
  const hm = m => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const spans = periods.filter(p => p.open && p.close).flatMap(p => { const a = at(p.open), b = at(p.close) <= a ? at(p.close) + WEEK : at(p.close); return [[a, b], [a - WEEK, b - WEEK], [a + WEEK, b + WEEK]]; });
  const now = spans.find(([a, b]) => t >= a && t < b);
  if (now) return { on: true, text: `${hm(now[1])} 打烊` };
  const next = spans.filter(([a]) => a > t).sort((x, y) => x[0] - y[0])[0];
  return { on: false, text: next && next[0] - t < 1440 ? `${hm(next[0])} 開門` : '今天休息' };
}

// 地點所在的行政區（例如「海雲臺區」「東山區」）：有地點代碼就查代碼，沒有就查座標旁邊最近的地點；查不到回傳空字串
// 只拿區名來當區域名稱，不存 Google 的地點資料
const DIST_TYPES = ['sublocality_level_1', 'ward', 'locality', 'administrative_area_level_2'];
const pickDistrict = comps => { for (const t of DIST_TYPES) { const c = (comps || []).find(x => x.types?.includes(t)); if (c?.longText) return c.longText; } return ''; };
export async function districtOf(p) {
  await loadApi();
  const { Place } = await window.google.maps.importLibrary('places');
  try {
    let comps = null;
    if (p.placeId) {
      const pl = new Place({ id: p.placeId, requestedLanguage: 'zh-TW' });
      await pl.fetchFields({ fields: ['addressComponents'] });
      comps = pl.addressComponents;
    }
    if (!pickDistrict(comps)) {
      if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return '';
      const { places } = await Place.searchNearby({ locationRestriction: { center: { lat: p.lat, lng: p.lng }, radius: 50 }, fields: ['addressComponents'], maxResultCount: 1, rankPreference: 'DISTANCE', language: 'zh-TW' });
      comps = places?.[0]?.addressComponents;
    }
    return await zhDistrict(comps, Place);
  } catch (err) {
    seen(err);
    return /not been used|disabled|not authorized|PERMISSION_DENIED|REQUEST_DENIED/i.test(String(err?.message || err)) ? 'off' : '';
  }
}
// 韓國等地 Google 給的區名常是英文（Haeundae、Busanjin District）：改用韓文的區名（含城市）查一次中文名稱（海雲臺區）
// 同一個區只查一次；查不到中文時用原本的名稱
const HAN = /^[\u4e00-\u9fff]+$/, zhMemo = new Map();
async function zhDistrict(comps, Place) {
  const d = pickDistrict(comps);
  if (!d || HAN.test(d)) return d;
  const city = (comps || []).find(x => x.types?.includes('administrative_area_level_1'))?.longText || '';
  const k = `${city}|${d}`;
  if (!zhMemo.has(k)) {
    zhMemo.set(k, (async () => {
      const { places } = await Place.searchByText({ textQuery: `${d} ${city}`.trim(), fields: ['displayName', 'types'], maxResultCount: 1, language: 'zh-TW' });
      const pl = places?.[0], name = pl?.displayName || '';
      return pl?.types?.some(t => DIST_TYPES.includes(t)) && HAN.test(name) ? name : d;
    })().catch(err => { seen(err); zhMemo.delete(k); return d; }));
  }
  return zhMemo.get(k);
}

// 區域名稱：查這區中心 800 公尺內熱門的景點、車站、市場，挑一個中文地名（例如「青沙浦」「廣安」）；查不到回傳空字串
export async function areaName(center) {
  await loadApi();
  const { Place } = await window.google.maps.importLibrary('places');
  try {
    const { places } = await Place.searchNearby({ locationRestriction: { center, radius: 800 }, includedPrimaryTypes: ['tourist_attraction', 'beach', 'park', 'subway_station', 'train_station', 'shopping_mall', 'market'], fields: ['displayName'], maxResultCount: 10, rankPreference: 'POPULARITY', language: 'zh-TW' });
    return pickAreaName((places || []).map(p => p.displayName));
  } catch (err) {
    seen(err);
    return /not been used|disabled|not authorized|PERMISSION_DENIED|REQUEST_DENIED/i.test(String(err?.message || err)) ? 'off' : '';
  }
}
