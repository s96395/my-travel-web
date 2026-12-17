// 唯讀分享頁（#/s/<分享代碼>）：不用登入，看別人分享的每天行程、班機和住宿，不能修改
// 內容來自 shares/{代碼}（data/share.js 整理過，沒有支出、同行者名字、訂位代號）
// 不放地圖：每次有人打開都會用到建立者的 Google 額度；導航按鈕打開對方自己的地圖 App
import { esc, ICON } from '../ui/dom.js';
import { art } from '../ui/scene.js';
import { viewTrip } from '../lib/trips.js';
import { parseDate, toDateString, daysBetween, monthDay } from '../lib/dates.js';
import { navHref, MEAL_LABEL } from '../lib/itinerary.js';
import { sortFlights, sortStays, nights, flightMinutes, durationText } from '../lib/flights.js';
import { dayEvents, buildDay, hmOf } from '../lib/timeline.js';

// 名稱前的小符號：類別優先，沒有類別就看地點類型（取代原本右側的大圖示）
const MEAL_EMO = { food: '🍴', sight: '📷', shop: '🛍️', station: '🚉' };
const TYPE_EMO = { restaurant: '🍴', cafe: '☕', shopping: '🛍️', transport: '🚉', stay: '🛏️' };

const dayCount = t => (t.startDate && t.endDate ? daysBetween(t.startDate, t.endDate) + 1 : 0);
const dateOf = (t, d) => { if (!t.startDate) return ''; const x = parseDate(t.startDate); x.setDate(x.getDate() + d - 1); return toDateString(x); };
const md = s => (s ? `${+s.slice(5, 7)}/${+s.slice(8, 10)}` : '');

// 這一天的站：照順序，區域卡片不編號
export function dayStops(data, d) {
  let n = 0;
  return (data.items || []).filter(it => it.day === d)
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity))
    .map(it => (it.kind === 'area' ? { ...it } : { ...it, n: ++n }));
}
const daysOf = data => {
  const max = Math.max(dayCount(data.trip || {}), ...(data.items || []).map(it => it.day || 0), 1);
  return Array.from({ length: max }, (_, i) => i + 1);
};

// 封面：照片放大，旅程名稱壓在照片上，下面一行日期、天數、地點
function hero(data) {
  const t = data.trip || {}, v = viewTrip(t), n = dayCount(t);
  const facts = [
    t.startDate && t.endDate ? `<b>${md(t.startDate)}–${md(t.endDate)}</b>` : '',
    n ? `${n} 天${n > 1 ? ` ${n - 1} 夜` : ''}` : '',
    esc([t.country, t.city].filter(Boolean).join(' ')),
  ].filter(Boolean).join('・');
  return `<div class="shhero">${art(v, data.cover)}<span class="shtag">唯讀分享・沈迷旅行</span>
    <div class="shtitle"><span class="shkick">Travel Itinerary</span><h1>${esc(t.title || '未命名旅程')}</h1></div></div>
  ${facts ? `<p class="shfacts">${facts}</p>` : ''}`;
}

const stopNav = (it, t) => navHref({ title: it.title, area: it.area, address: it.mapUrl || '', placeId: it.placeId || '' }, t.city, t.country);
const navBtn = href => `<a class="shnav" href="${esc(href)}" target="_blank" rel="noopener" aria-label="導航">${ICON.map}</a>`;

// 一站一行：左邊有預約的放時間，沒有就放順序號碼
function row(it, t) {
  if (it.kind === 'area') return `<li class="area"><span class="k"></span><span class="t">${ICON.pin}整區：<b>${esc(it.title)}</b>，到當地再挑</span></li>`;
  const emo = MEAL_EMO[it.meal] || TYPE_EMO[it.type] || '';
  const sub = [it.time ? '已預約' : '', it.timeText || ''].filter(Boolean).join('・');
  const note = [sub, it.tip, it.note].filter(Boolean).join('\n');
  return `<li><span class="k${it.time ? ' tm' : ''}">${it.time ? esc(it.time) : String(it.n).padStart(2, '0')}</span>
    <span class="t">${it.must ? '<span title="重點">⭐</span> ' : ''}${emo ? `<span title="${MEAL_LABEL[it.meal] || ''}">${emo}</span> ` : ''}${esc(it.title)}${note ? `<small>${esc(note)}</small>` : ''}</span>
    ${navBtn(stopNav(it, t))}</li>`;
}

// 班機、入住退房、出發去機場：和行程頁一樣依時間排進當天（不放「從飯店出發」「回到飯店」，撕線下已寫住哪）
const EV_EMO = { flight: '✈️', transit: '🚉', in: '🛏️', out: '🛏️', airport: '✈️' };
const evRow = r => `<li class="ev"><span class="k${r.at !== null && !r.est ? ' tm' : ''}">${r.at !== null && !r.est ? hmOf(r.at) : ''}</span>
  <span class="t">${EV_EMO[r.kind]} ${esc(r.title)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span></li>`;

// 每天一張票根：左邊直排 DAY，中間是各站，撕線下面寫當晚住哪
function ticket(data, d) {
  const t = data.trip || {}, date = dateOf(t, d), its = dayStops(data, d);
  const areas = [...new Set(its.map(it => it.area).filter(Boolean))];
  const stay = (data.stays || []).find(s => date && s.checkInDate <= date && date < s.checkOutDate);
  const wd = date ? `（${'日一二三四五六'[parseDate(date).getDay()]}）` : '';
  // 從飯店出發、回到飯店不顯示，但先排進去再拿掉：班機、入住可能排在它們後面
  const evs = dayEvents(date, { flights: data.flights || [], stays: data.stays || [] }, its);
  const rows = buildDay(its, evs).filter(r => r.kind !== 'home').map(r => (r.kind === 'item' ? row(r.it, t) : evRow(r)));
  return `<section class="shtk" id="sh-d${d}">
    <div class="main"><div class="band">DAY ${d}</div><div class="body">
      ${date ? `<span class="hd">${md(date)}${wd}</span>` : ''}${areas.length ? `<h2>${esc(areas.join('・\u200b'))}</h2>` : ''}
      ${rows.length ? `<ol class="rows">${rows.join('')}</ol>` : '<p class="shnone">這天還沒有安排行程</p>'}
    </div></div>
    ${stay ? `<div class="shstub" title="當晚住宿">${ICON.bed}<b>${esc(stay.name)}</b></div>` : ''}
  </section>`;
}

function moveView(data) {
  const t = data.trip || {};
  const flights = sortFlights(data.flights || []), stays = sortStays(data.stays || []);
  const fl = f => { const m = flightMinutes(f); return `<div class="shbp">
    <div class="top"><span><b>${esc(f.leg || '航班')}</b>${f.airline || f.flightNo ? `・${esc([f.airline, f.flightNo].filter(Boolean).join(' '))}` : ''}</span><span>${f.dep ? esc(monthDay(f.dep.slice(0, 10))) : ''}</span></div>
    <div class="body"><div><b class="c">${esc(f.from || '')}</b><span class="t">${esc((f.dep || '').slice(11, 16))}</span><small>${esc(f.fromCity || '')}</small></div>
      <div class="mid">${m ? esc(durationText(m)) : ''}<i></i></div>
      <div class="r"><b class="c">${esc(f.to || '')}</b><span class="t">${esc((f.arr || '').slice(11, 16))}</span><small>${esc(f.toCity || '')}</small></div></div></div>`; };
  const st = s => { const n = nights(s); const nav = navHref({ title: s.name, placeId: s.gid || '' }, t.city, t.country); return `<div class="shstay">
    <div class="t"><small>${esc(md(s.checkInDate))}${s.checkOutDate ? ` → ${esc(md(s.checkOutDate))}` : ''}${n ? `・${n} 晚` : ''}</small><b>${esc(s.name)}</b></div>${navBtn(nav)}</div>`; };
  if (!flights.length && !stays.length) return '';
  return `<section class="shmove" id="sh-move"><h2>交通住宿</h2>
    ${flights.map(fl).join('')}${stays.map(st).join('')}</section>`;
}

// 分享頁不要被搜尋引擎收錄：打開分享頁時在 head 加 noindex（只影響有照標記走的搜尋引擎，不是存取控管）
function noIndex() {
  if (document.querySelector('meta[name="robots"]')) return;
  const m = document.createElement('meta');
  m.name = 'robots'; m.content = 'noindex, nofollow';
  document.head.appendChild(m);
}

// 整趟排在同一頁往下捲，上方按鈕跳到那一天
export function renderShare(S) {
  noIndex();
  const sh = S.share;
  if (!sh || sh.state === 'load') return '<div class="boot"><div class="brand">沈迷旅行</div><div class="spin" aria-hidden="true"></div><p>載入中…</p></div>';
  if (sh.state !== 'ok') return `<div class="shempty"><h2>這個分享連結打不開</h2><p class="muted">${sh.state === 'err' ? '讀取失敗，請確認網路後重新整理。' : '可能已經關閉分享，或連結不完整，請跟分享給你的人確認。'}</p><a class="btn" href="#/">回到沈迷旅行</a></div>`;
  const data = sh.data, days = daysOf(data), move = moveView(data);
  const at = data.updatedAt?.toDate ? data.updatedAt.toDate() : null;
  const upd = at ? `${at.getFullYear()}/${at.getMonth() + 1}/${at.getDate()} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : '';
  const jump = days.map(d => `<button type="button" data-act="sjump" data-v="d${d}">DAY ${d}</button>`).join('') + (move ? '<button type="button" data-act="sjump" data-v="move">交通住宿</button>' : '');
  return `<div class="shpage"><div class="shwrap">${hero(data)}
  <nav class="shjump" aria-label="跳到">${jump}</nav>
  ${days.map(d => ticket(data, d)).join('')}
  ${move}
  <p class="shfoot">${upd ? `最後更新 ${upd}<br>` : ''}用「沈迷旅行」規劃</p></div></div>`;
}
