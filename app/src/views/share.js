// 唯讀分享頁（#/s/<分享代碼>）：不用登入，看別人分享的每天行程、班機和住宿，不能修改
// 內容來自 shares/{代碼}（data/share.js 整理過，沒有支出、同行者名字、訂位代號）
// 不放地圖：每次有人打開都會用到建立者的 Google 額度；導航按鈕打開對方自己的地圖 App
import { esc, ICON } from '../ui/dom.js';
import { art } from '../ui/scene.js';
import { viewTrip } from '../lib/trips.js';
import { parseDate, toDateString, daysBetween, monthDay } from '../lib/dates.js';
import { navHref, MEAL_LABEL } from '../lib/itinerary.js';
import { sortFlights, sortStays, nights, flightMinutes, durationText } from '../lib/flights.js';

const MEAL_EMO = { food: '🍴', sight: '📷', shop: '🛍️', station: '🚉' };
const TYPE_ICON = { attraction: 'pin', restaurant: 'food', cafe: 'cafe', shopping: 'shop', transport: 'train', stay: 'bed', other: 'note' };
const MEAL_ICON = { food: 'food', sight: 'camera', shop: 'shop', station: 'train' };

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

function hero(data) {
  const t = data.trip || {}, v = viewTrip(t), n = dayCount(t);
  const when = [t.startDate && t.endDate ? `${t.startDate.replaceAll('-', '.')}–${t.endDate.slice(5).replace('-', '.')}` : '', n ? `${n} 天` : ''].filter(Boolean).join('・');
  return `<div class="shhero">${art(v, data.cover)}<span class="shtag">唯讀分享</span></div>
  <div class="shtitle"><h1>${esc(t.title || '未命名旅程')}</h1><span class="small muted">${esc(when)}</span></div>`;
}

function card(it, data) {
  const t = data.trip || {};
  if (it.kind === 'area') return `<div class="sharea small muted">${ICON.pin}整區：<b>${esc(it.title)}</b>，到當地再挑</div>`;
  const icon = ICON[MEAL_ICON[it.meal] || TYPE_ICON[it.type] || 'pin'];
  const when = it.time ? `<span class="data">${esc(it.time)}</span><span class="tag good">已預約</span>` : it.timeText ? `<span class="small muted">${esc(it.timeText)}</span>` : '';
  const note = [it.tip, it.note].filter(Boolean).join('\n');
  return `<div class="shcard">
    <div class="shmeta"><span class="shno">${it.n}</span>${when}</div>
    <h3>${it.must ? '<span title="重點">⭐</span> ' : ''}${MEAL_EMO[it.meal] ? `<span title="${MEAL_LABEL[it.meal]}">${MEAL_EMO[it.meal]}</span> ` : ''}${esc(it.title)}</h3>
    ${note ? `<p class="shnote">${esc(note)}</p>` : ''}
    <span class="shico" aria-hidden="true">${icon}</span>
    <div class="shacts"><a class="btn sm" href="${esc(stopNav(it, t))}" target="_blank" rel="noopener">${ICON.map}導航</a></div>
  </div>`;
}
const stopNav = (it, t) => navHref({ title: it.title, area: it.area, address: it.mapUrl || '', placeId: it.placeId || '' }, t.city, t.country);

// 今日路線示意：照順序把站用號碼和虛線連起來，最後接當晚住宿；只看順序，不是實際位置（不用 Google，不花額度）
function route(its, stay) {
  const stops = its.filter(it => it.n);
  if (stops.length < 2) return '';
  const li = stops.map(it => `<li><span class="shno">${it.n}</span>${esc(it.title)}</li>`);
  if (stay) li.push(`<li class="end">${ICON.bed}${esc(stay.name)}</li>`);
  return `<ol class="shroute" aria-label="今日路線">${li.join('')}</ol>`;
}

function planView(S, data) {
  const t = data.trip || {}, days = daysOf(data), d = days.includes(S.sday) ? S.sday : 1;
  const date = dateOf(t, d), its = dayStops(data, d);
  const areas = [...new Set(its.map(it => it.area).filter(Boolean))];
  const stay = (data.stays || []).find(s => date && s.checkInDate <= date && date < s.checkOutDate);
  const pills = days.map(x => { const ds = dateOf(t, x); return `<button type="button" class="shpill" data-act="sday" data-v="${x}" aria-pressed="${x === d}"><b>${ds ? md(ds) : `第 ${x} 天`}</b><small>${ds ? '週' + '日一二三四五六'[parseDate(ds).getDay()] : ''}</small></button>`; }).join('');
  return `<div class="shpills" role="group" aria-label="選擇天數">${pills}</div>
  <div class="shbody">
    <div class="shday"><span class="small muted">第 ${d} 天${date ? `・${esc(monthDay(date))}` : ''}</span><h2>${esc(areas.join('、') || `第 ${d} 天`)}</h2></div>
    ${route(its, stay) || (stay ? `<p class="shstay small muted">${ICON.bed}住 <b>${esc(stay.name)}</b></p>` : '')}
    ${its.length ? its.map(it => card(it, data)).join('') : '<p class="muted" style="text-align:center">這天還沒有安排行程</p>'}
  </div>`;
}

function moveView(data) {
  const t = data.trip || {};
  const flights = sortFlights(data.flights || []), stays = sortStays(data.stays || []);
  const fl = f => { const m = flightMinutes(f); return `<div class="shbp">
    <div class="top"><span><b>${esc(f.leg || '航班')}</b>${f.airline || f.flightNo ? `・${esc([f.airline, f.flightNo].filter(Boolean).join(' '))}` : ''}</span><span>${f.dep ? esc(monthDay(f.dep.slice(0, 10))) : ''}</span></div>
    <div class="body"><div><b class="c">${esc(f.from || '')}</b><span class="t">${esc((f.dep || '').slice(11, 16))}</span><small>${esc(f.fromCity || '')}</small></div>
      <div class="mid">${m ? esc(durationText(m)) : ''}<i></i></div>
      <div class="r"><b class="c">${esc(f.to || '')}</b><span class="t">${esc((f.arr || '').slice(11, 16))}</span><small>${esc(f.toCity || '')}</small></div></div></div>`; };
  const st = s => { const n = nights(s); const nav = navHref({ title: s.name, placeId: s.gid || '' }, t.city, t.country); return `<div class="shcard stay">
    <span class="small muted">${esc(md(s.checkInDate))}${s.checkOutDate ? ` → ${esc(md(s.checkOutDate))}` : ''}${n ? `<span class="tag">${n} 晚</span>` : ''}</span>
    <h3>${esc(s.name)}</h3><div class="shacts"><a class="btn sm" href="${esc(nav)}" target="_blank" rel="noopener">${ICON.map}導航</a></div></div>`; };
  return `<div class="shbody">
    ${flights.length ? `<h2 class="shsec">班機</h2>${flights.map(fl).join('')}` : ''}
    ${stays.length ? `<h2 class="shsec">住宿</h2>${stays.map(st).join('')}` : ''}
    ${!flights.length && !stays.length ? '<p class="muted" style="text-align:center">沒有分享班機和住宿</p>' : ''}
  </div>`;
}

export function renderShare(S) {
  const sh = S.share;
  if (!sh || sh.state === 'load') return '<div class="boot"><div class="brand">沈迷旅行</div><div class="spin" aria-hidden="true"></div><p>載入中…</p></div>';
  if (sh.state !== 'ok') return `<div class="shempty"><h2>這個分享連結打不開</h2><p class="muted">${sh.state === 'err' ? '讀取失敗，請確認網路後重新整理。' : '可能已經關閉分享，或連結不完整，請跟分享給你的人確認。'}</p><a class="btn" href="#/">回到沈迷旅行</a></div>`;
  const data = sh.data, tab = S.stab === 'move' ? 'move' : 'plan';
  const at = data.updatedAt?.toDate ? data.updatedAt.toDate() : null;
  const upd = at ? `${at.getFullYear()}/${at.getMonth() + 1}/${at.getDate()} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : '';
  return `<div class="shpage">${hero(data)}
  ${tab === 'plan' ? planView(S, data) : moveView(data)}
  <p class="shfoot small muted">${upd ? `最後更新 ${upd}<br>` : ''}用「沈迷旅行」規劃・<a href="#/">我也要規劃旅程</a></p>
  <nav class="shtabs"><button type="button" data-act="stab" data-v="plan" aria-pressed="${tab === 'plan'}">${ICON.cal}行程</button><button type="button" data-act="stab" data-v="move" aria-pressed="${tab === 'move'}">${ICON.plane}交通住宿</button></nav></div>`;
}
