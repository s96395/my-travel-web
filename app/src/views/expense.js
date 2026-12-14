// 支出分頁：明細、分攤、結算、公費（規格書 F50–F56、S06、S07）
// 手機用分段切換；電腦左邊明細、右邊切換分攤或結算，公費另一頁
import { esc, ICON, TYPE_ICO, money, openSheet, store, $ } from '../ui/dom.js';
import { TWD, CURRENCIES, curInfo, tripCurrencies, fxMoney, toTwd, allocate } from '../lib/fx.js';
import { participantsOf, myParticipantId } from '../lib/trips.js';
import { isMember } from '../lib/people.js';
import { todayString, monthDay } from '../lib/dates.js';
import {
  CATS, PAYS, FUND, MULTI, paidOf, amountOf, payMethodOf, equalSplit, sharesOf, isSplit, modeOf, perPerson, byCategory,
  fundOf, fundIn, fundOut, settlement, repaidKey,
} from '../lib/expenses.js';

const head = title => `<div class="head"><h2>${title}</h2><button type="button" class="iconbtn" data-act="close" aria-label="關閉">×</button></div>`;
const avatar = (p, i) => `<span class="avatar${p?.uid ? '' : ' unbound'}" data-c="${i % 3}">${esc((p?.name || '?').slice(0, 1))}</span>`;
const ms = t => (t && typeof t.toMillis === 'function' ? t.toMillis() : Infinity); // 剛新增還沒寫進伺服器的排最前面
const off = S => (S.offline ? 'disabled' : '');
// 支出歸在哪一天：記帳時選的日期（預設今天）；沒存日期的舊資料用新增那天；剛新增還沒寫進伺服器的算今天
export const spentDay = e => (typeof e.spentOn === 'string' && e.spentOn ? e.spentOn : e.createdAt?.toDate ? todayString(e.createdAt.toDate()) : todayString());
// 列表排序：日期新的在前；同一天再依新增時間
const byDay = (a, b) => {
  const x = spentDay(a), y = spentDay(b);
  if (x !== y) return !x ? 1 : !y ? -1 : y.localeCompare(x);
  return ms(b.createdAt) - ms(a.createdAt);
};

// 這趟旅程的同行者、名字與顏色
export function ctxOf(S, trip) {
  const people = participantsOf(trip.raw);
  const idx = new Map(people.map((p, i) => [p.id, i]));
  return {
    trip, people, idx,
    active: people.filter(p => p.status !== 'inactive'),
    me: myParticipantId(trip.raw, S.user.uid),
    fund: fundOf(trip.raw),
    expenses: S.expenses.get(trip.id),
    deposits: S.depositDocs,
    name: id => (id === FUND ? '公費' : id === MULTI ? '多人' :people.find(p => p.id === id)?.name || '已離開的成員'),
    av: id => avatar(people.find(p => p.id === id), idx.get(id) ?? 0),
  };
}
// 共編成員都可以修改、刪除
export const canEdit = (S, trip) => isMember(trip.raw, S.user.uid);

export function renderExp(S, trip) {
  const c = ctxOf(S, trip);
  if (!c.expenses) return '<div class="empty">正在讀取支出…</div>';
  // 電腦：左邊固定是明細，右邊一次只看「分攤」或「結算」，和手機的分頁一致
  if (S.wide) {
    const seg = ['settle', 'fund'].includes(S.expSeg) ? S.expSeg : 'share';
    return `${segs(S, [['share', '分攤'], ['settle', '結算']], seg)}
    ${seg === 'fund' ? `<div class="narrowcol">${FUND_BACK}${expFund(S, c)}</div>`
      : `<div class="split2"><div class="col">${expList(S, c)}</div><div class="col side">${seg === 'settle' ? expSettle(S, c) : expShare(S, c)}</div></div>`}`;
  }
  const seg = ['list', 'share', 'settle', 'fund'].includes(S.expSeg) ? S.expSeg : 'list';
  return `${segs(S, [['list', '明細'], ['share', '分攤'], ['settle', '結算']], seg)}
  ${seg === 'fund' ? FUND_BACK : ''}${{ list: expList, share: expShare, settle: expSettle, fund: expFund }[seg](S, c)}`;
}
// 公費不放在上方分頁，從「明細」記一筆下面那一行進去；公費頁上方可以回明細
const FUND_BACK = '<button type="button" class="linkbtn" data-act="expSeg" data-v="list" style="justify-self:start;font-size:14px">‹ 回到明細</button>';

const segs = (S, list, cur) => `<div class="seg" style="justify-self:start;max-width:100%;overflow-x:auto">${list.map(s => `<button type="button" data-act="expSeg" data-v="${s[0]}" aria-pressed="${cur === s[0]}">${s[1]}</button>`).join('')}</div>`;

function expList(S, c) {
  const all = [...c.expenses].sort(byDay);
  const total = all.reduce((a, e) => a + amountOf(e), 0);
  const notSplit = all.filter(e => !isSplit(e, c.people)).length;
  // 篩選：全部、尚未分攤、或某個類別（cat:餐飲）
  const cats = byCategory(all);
  const fcat = S.expFilter.startsWith('cat:') ? S.expFilter.slice(4) : '';
  const list = S.expFilter === 'none' ? all.filter(e => !isSplit(e, c.people))
    : fcat ? all.filter(e => (e.category || '其他') === fcat) : all;
  const fsum = list.reduce((a, e) => a + amountOf(e), 0);
  const mine = c.me ? perPerson(all, c.people)[c.me] : null;
  const noPayer = all.filter(e => !e.payerId).length;
  // 旅程結束後（回國整理）把還沒處理好的帳目拉到上面；旅行中只在篩選鈕上顯示數字，不打擾記帳
  const back = c.trip.end && todayString() > c.trip.end;
  const todo = [notSplit && `${notSplit} 筆尚未分攤`, noPayer && `${noPayer} 筆沒填誰付的`].filter(Boolean);
  // 記一筆放最上面；總額縮成一行，每人負擔與分類比例放在「分攤」
  return `
  <div class="expbar">
    <button type="button" class="btn primary expadd" data-act="newExp" ${off(S)}>${ICON.plus}記一筆</button>
    ${S.wide && !['settle', 'fund'].includes(S.expSeg) ? '' /* 電腦版右邊「分攤」已經有總支出和我的負擔 */ : `<p class="exptot small"><span>這趟 <b class="num">${money(total)}</b>・${all.length} 筆</span><span>我負擔 <b class="num">${mine === null ? '—' : money(mine)}</b></span></p>`}
  </div>
  ${c.fund.on ? `<button type="button" class="card row" data-act="expSeg" data-v="fund" style="gap:10px;align-items:center;padding:12px 14px;width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer"><span class="grow"><b>公費</b> <span class="small muted">保管人 ${esc(c.name(c.fund.keeper))}</span></span><span class="small muted">還剩</span><b class="num">${money(fundIn(c.deposits) - fundOut(c.expenses))}</b><span class="muted" aria-hidden="true">›</span></button>`
    : c.active.length > 1 ? '<p class="small muted" style="margin:0">大家想先湊一筆錢付共同花費？<button type="button" class="linkbtn" data-act="expSeg" data-v="fund">設定公費</button></p>' : ''}
  ${back && todo.length ? `<div class="check exptodo">回國整理：還有 ${todo.join('、')}<span class="row">${notSplit ? '<button type="button" class="btn sm" data-act="expFilter" data-v="none">只看尚未分攤</button>' : ''}<button type="button" class="btn sm" data-act="expSeg" data-v="settle">看結算</button></span></div>` : ''}
  <div class="chips">
    <button type="button" class="chip" data-act="expFilter" data-v="all" aria-pressed="${S.expFilter === 'all' || (fcat && !cats.some(x => x[0] === fcat))}">全部</button>
    <button type="button" class="chip" data-act="expFilter" data-v="none" aria-pressed="${S.expFilter === 'none'}">尚未分攤 ${notSplit}</button>
    ${cats.map(([k]) => `<button type="button" class="chip" data-act="expFilter" data-v="cat:${esc(k)}" aria-pressed="${fcat === k}">${esc(k)}</button>`).join('')}
  </div>
  ${fcat && list.length ? `<p class="small" style="margin:0">${esc(fcat)}：${list.length} 筆，共 <b class="num">${money(fsum)}</b>${total ? `，占這趟 ${Math.round(fsum / total * 100)}%` : ''}</p>` : ''}
  ${c.active.length < 2 && c.trip.raw.ownerId === S.user.uid ? `<div class="card row" role="note" style="gap:10px;align-items:center;padding:12px 14px"><span class="grow small">${c.active.length ? '目前只有你一人' : '還沒有同行者'}。要分攤費用，先把一起去的人加進來（沒有帳號也可以）。</span><button type="button" class="btn sm" data-act="addPerson" ${off(S)}>${ICON.plus}新增同行者</button></div>` : ''}
  <div class="list exprows">${groups(list).map(g => `<div class="dgroup"><span>${esc(monthDay(g.day))}</span><span class="num">${money(g.sum)}</span></div>${g.list.map(e => expRow(c, e)).join('')}`).join('') || `<div class="empty">${S.expFilter === 'none' ? '沒有尚未分攤的支出' : fcat ? `沒有${esc(fcat)}的支出` : '還沒有支出，按「記一筆」開始記帳'}</div>`}</div>`;
}

// 依日期分組（列表已經照日期排好）
function groups(list) {
  const out = [];
  for (const e of list) {
    const day = spentDay(e), g = out[out.length - 1];
    if (g && g.day === day) { g.list.push(e); g.sum += amountOf(e); } else out.push({ day, list: [e], sum: amountOf(e) });
  }
  return out;
}

function expRow(c, e) {
  const s = sharesOf(e, c.people), split = isSplit(e, c.people), mode = modeOf(e, c.people);
  const cat = e.category || '其他';
  const payIds = e.payerId === MULTI ? Object.keys(paidOf(e)) : e.payerId ? [e.payerId] : [];
  const payAv = id => (id === FUND ? '<span class="avatar sym">公</span>' : c.av(id));
  const shareIds = split ? Object.keys(s).filter(id => !payIds.includes(id)) : [];
  const note = !e.payerId ? '<span class="flag">還沒填誰付的</span>' : !split ? '<span class="flag bad">還沒分攤</span>'
    : [e.payerId === FUND ? '公費付' : '', mode === 'equal' ? '平均' : '自訂金額', payMethodOf(e)].filter(Boolean).map(esc).join('・');
  return `<button type="button" class="exprow" data-act="editExp" data-id="${esc(e.id)}" style="--k:${CAT_COLOR[cat] || CAT_COLOR.其他}">
    <span class="cat" role="img" aria-label="${esc(cat)}">${CAT_ICON[cat] || ICON.box}</span>
    <span class="grow"><b>${esc(e.name)}</b><span class="small muted">${note}</span></span>
    <span class="right"><b class="amt num">${money(amountOf(e))}</b>${e.fx?.cur ? `<span class="small muted num">${esc(fxMoney(e.fx.amount, e.fx.cur))}</span>` : ''}
      ${payIds.length || shareIds.length ? `<span class="people" aria-label="${esc(payIds.map(c.name).join('、'))}付款${shareIds.length ? `，${esc(shareIds.map(c.name).join('、'))}分攤` : ''}">${payIds.map(id => `<span class="paid">${payAv(id)}</span>`).join('')}${shareIds.slice(0, 4).map(c.av).join('')}${shareIds.length > 4 ? `<span class="avatar sym">+${shareIds.length - 4}</span>` : ''}</span>` : ''}
    </span>
  </button>`;
}

function expShare(S, c) {
  const t = perPerson(c.expenses, c.people);
  const total = c.expenses.filter(e => isSplit(e, c.people)).reduce((a, e) => a + amountOf(e), 0);
  const ids = [...c.people.filter(p => p.status !== 'inactive' || t[p.id]).map(p => p.id), ...Object.keys(t).filter(k => t[k] && !c.idx.has(k))];
  const cats = byCategory(c.expenses), max = Math.max(1, ...cats.map(x => x[1]));
  const unbound = c.people.filter(p => !p.uid && p.status !== 'inactive').map(p => p.name);
  const all = c.expenses.reduce((a, e) => a + amountOf(e), 0), mine = c.me ? t[c.me] || 0 : null;
  // 摘要：總支出、我的負擔（明細上方只留一行），下面是每人負擔與分類
  return `
  <div class="summary">
    <div class="card"><span class="label">這趟總支出</span><b class="num">${money(all)}</b><span class="small muted">${c.expenses.length} 筆</span></div>
    <div class="card"><span class="label">我的負擔</span><b class="num">${mine === null ? '—' : money(mine)}</b><span class="small muted">${mine === null ? '你還不在同行者名單裡' : esc(c.name(c.me))}</span></div>
  </div>
  <section class="card">
    <div class="sec-h"><h2>每人負擔</h2><span class="small muted num">已分攤 ${money(total)}</span></div>
    <div class="pertable divide" style="margin-top:6px">${ids.map(id => {
      const p = c.people.find(x => x.id === id);
      return `<div class="r"><span class="who">${c.av(id)}<span>${esc(c.name(id))}</span>${id === c.me ? '<span class="tag accent">我</span>' : ''}${p && !p.uid ? '<span class="tag">沒有帳號</span>' : ''}</span><b class="num">${money(t[id])}</b></div>`;
    }).join('') || '<p class="small muted">還沒有同行者</p>'}</div>
    ${unbound.length ? `<p class="small muted" style="margin:6px 0 0">${esc(unbound.join('、'))}沒有帳號，這裡看得到該負擔多少，但不會有個人首頁統計。</p>` : ''}
  </section>
  <section class="card">
    <div class="sec-h"><h2>依分類</h2><span class="small muted">點類別看明細</span></div>
    <div class="catbars" style="margin-top:10px">${cats.map(x => `<button type="button" class="r" data-act="expFilter" data-v="cat:${esc(x[0])}" aria-label="看${esc(x[0])}明細" style="width:100%;background:none;border:0;padding:0;font:inherit;color:inherit;text-align:left;cursor:pointer"><span>${esc(x[0])}</span><span class="bar" style="display:block"><i style="width:${x[1] / max * 100}%"></i></span><span class="num">${money(x[1])} ›</span></button>`).join('') || '<p class="small muted">還沒有支出</p>'}</div>
  </section>`;
}

function expSettle(S, c) {
  const s = settlement(c.expenses, c.people, c.fund, c.deposits);
  const repaid = c.trip.raw.repaid || {};
  const warn = [s.noPayer && `${s.noPayer} 筆沒填付款人`, s.notSplit && `${s.notSplit} 筆尚未分攤`, s.fundOff && `${s.fundOff} 筆公費支付（公費已關閉）`].filter(Boolean);
  const rowIds = [...c.active.map(p => p.id), ...Object.keys(s.rows).filter(k => !c.active.some(p => p.id === k) && (s.rows[k].paid || s.rows[k].owe))];
  return `
  <section class="card">
    <div class="sec-h"><h2>誰該給誰</h2><span class="small muted">旅途中隨時可看</span></div>
    <div class="settle divide" style="margin-top:4px">${s.tx.map(x => {
      const key = repaidKey(x), paid = !!repaid[key];
      return `<div class="r${paid ? ' paid' : ''}">
        <div class="flow">${c.av(x.from)}<span>${esc(c.name(x.from))}</span><span class="muted">給</span>${c.av(x.to)}<span>${esc(c.name(x.to))}</span></div>
        <div style="display:grid;justify-items:end;gap:6px"><b class="num" style="font-family:var(--font-data)">${money(x.v)}</b>${paid ? '<span class="tag good">已還款</span>' : ''}
        <button type="button" class="btn sm" data-act="repaid" data-k="${esc(key)}" ${off(S)}>${paid ? '取消標記' : '標記已還款'}</button></div>
      </div>`;
    }).join('') || '<div class="empty">目前大家都不欠錢</div>'}</div>
    ${warn.length ? `<div class="check" style="margin-top:8px;background:color-mix(in srgb,var(--warn) 12%,var(--surface));color:var(--warn)">還有 ${warn.join('、')}，這些沒有算進來</div>` : ''}
  </section>
  <section class="card">
    <div class="sec-h"><h2>每人差額</h2><span class="small muted">已付 − 應負擔</span></div>
    <div class="diff divide" style="margin-top:6px">
      <div class="r h"><span>同行者</span><span>已付</span><span>應負擔</span><span>差額</span></div>
      ${rowIds.map(id => {
        const r = s.rows[id] || { paid: 0, owe: 0 }, d = Math.round((s.diff[id] || 0) * 100) / 100;
        return `<div class="r"><span>${esc(c.name(id))}${c.fund.on && c.fund.keeper === id ? ' <span class="tag accent">保管公費</span>' : ''}</span><span class="num">${money(r.paid)}</span><span class="num">${money(r.owe)}</span><span class="num ${d > 0 ? 'pos' : d < 0 ? 'neg' : ''}">${d > 0 ? '+' : ''}${money(d)}</span></div>`;
      }).join('')}
    </div>
    <p class="small muted" style="margin:8px 0 0">${c.fund.on ? `已付包含加進公費的錢。公費還剩 ${money(s.balance)}，在保管人${esc(c.name(c.fund.keeper))}手上，所以從保管人的差額扣掉。` : '這趟沒有開公費。'}</p>
  </section>
  ${c.fund.on ? `<section class="card"><div class="sec-h"><h2>公費</h2><span class="small muted">餘額 <b class="num">${money(fundIn(c.deposits) - fundOut(c.expenses))}</b></span></div>
    <button type="button" class="btn sm" data-act="expSeg" data-v="fund" style="justify-self:start;margin-top:8px">看公費明細</button></section>` : ''}`;
}

function expFund(S, c) {
  if (!c.fund.on) {
    return `
  <section class="card" style="display:grid;gap:10px">
    <h2 style="font-size:17px">這趟沒有開公費</h2>
    <p class="small muted" style="margin:0">開了以後，大家先把錢交給一位保管人，車票、門票等共同花費可以直接記成「公費支付」，結算時會一起算。</p>
    <button type="button" class="btn primary" data-act="fundOn" ${off(S)}>開啟公費</button>
  </section>`;
  }
  const bal = fundIn(c.deposits) - fundOut(c.expenses), used = c.expenses.filter(e => e.payerId === FUND);
  const keepers = c.active.some(p => p.id === c.fund.keeper) ? c.active : [...c.active, { id: c.fund.keeper, name: c.name(c.fund.keeper) }];
  return `
  <section class="card" style="display:grid;gap:12px">
    <div class="fundbal"><div><span class="label">公費餘額</span><br><b class="num ${bal < 0 ? 'neg' : ''}">${money(bal)}</b></div>
      <div class="small muted" style="text-align:right">收入 ${money(fundIn(c.deposits))}<br>支出 ${money(fundOut(c.expenses))}</div></div>
    ${bal < 0 ? `<div class="check bad">公費不夠，保管人先墊了 ${money(-bal)}，結算時會算回保管人</div>` : ''}
    <div class="field"><label for="keeper">保管人</label>
      <select class="select" id="keeper" ${off(S)}>${keepers.map(p => `<option value="${esc(p.id)}" ${c.fund.keeper === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
  </section>
  <section class="card">
    <div class="sec-h"><h2>公費明細</h2><button type="button" class="btn sm" data-act="addDeposit" ${off(S)}>${ICON.plus}加錢</button></div>
    <div class="pertable" style="margin-top:6px">${fundGroups(c.deposits, used).map(g => `<div class="dgroup"><span>${esc(monthDay(g.day))}</span></div>${g.list.map(x => x.pid !== undefined
      ? `<div class="r"><span class="who">${c.av(x.pid)}<span>${esc(c.name(x.pid))} 加錢</span></span><span class="row" style="gap:6px"><b class="num pos">+${money(x.amount)}</b>${canEdit(S, c.trip, x) ? `<button type="button" class="more" data-act="delDeposit" data-id="${esc(x.id)}" ${off(S)} aria-label="刪除這筆加錢紀錄">×</button>` : ''}</span></div>`
      : `<div class="r"><button type="button" class="linkbtn" data-act="editExp" data-id="${esc(x.id)}" style="justify-self:start;text-align:left;font-size:15px;color:inherit;text-decoration:none">${esc(x.name)}</button><b class="num">−${money(amountOf(x))}</b></div>`).join('')}`).join('') || '<p class="small muted">還沒有紀錄，有人交錢給保管人時按「加錢」記下來</p>'}</div>
  </section>
  <button type="button" class="btn danger" data-act="fundOff" ${off(S)}>關閉公費</button>`;
}

// 公費明細：加錢紀錄和公費付的支出依日期排，新的在上面
function fundGroups(deposits, used) {
  const at = x => x.createdAt?.seconds || 0;
  const all = [...deposits, ...used].sort((a, b) => spentDay(b).localeCompare(spentDay(a)) || at(b) - at(a));
  const out = [];
  for (const x of all) {
    const day = spentDay(x), g = out[out.length - 1];
    if (g && g.day === day) g.list.push(x); else out.push({ day, list: [x] });
  }
  return out;
}

/* ---------- 記一筆／編輯支出 ---------- */
// 表單的暫存內容；改了任何欄位 dirty 就變成 true，關閉時會提醒
export function expDraft(S, trip, e) {
  const c = ctxOf(S, trip), active = c.active.map(p => p.id);
  // 新的一筆：幣別用這趟上次選的，沒有就用旅程國家的幣別；匯率等打開表單後再查
  if (!e) {
    const cur = store.get(`fxCur:${trip.id}`) || tripCurrencies(trip.raw.country)[0] || TWD;
    // 哪天花的：預設今天；半夜補記前一天的帳可以改
    return { id: null, name: '', amt: '', spentOn: todayString(), cur, rate: '', rateDate: '', rateState: '', cat: '餐飲', pay: '現金', payWay: 'people', paid: {}, autoPay: c.me || '', payAll: false, mode: 'equal', sel: new Set(active), custom: {}, note: '', by: '', edit: true, dirty: false };
  }
  const s = sharesOf(e, c.people) || {}, mode = modeOf(e, c.people), fx = e.fx?.cur ? e.fx : null;
  const custom = {}, paid = {};
  // 外幣的平均分攤沒有存外幣金額，改成自訂時再從總額重新平均
  if (!fx || fx.shares) for (const k in s) custom[k] = String(fx ? fx.shares[k] ?? '' : s[k]);
  // 付款人一律換成「每人付了多少」：多人付照原本金額；只有一人付時那人跟著總金額走
  const payWay = e.payerId === FUND ? 'fund' : e.payerId ? 'people' : 'none';
  if (e.payerId === MULTI) { const pd = fx?.payers || paidOf(e); for (const k in pd) paid[k] = String(pd[k]); }
  return {
    id: e.id, name: e.name || '', amt: String((fx ? fx.amount : amountOf(e)) || ''),
    spentOn: spentDay(e), // 沒填過日期的舊資料，顯示新增那天
    cur: fx ? fx.cur : TWD, rate: fx ? String(fx.rate) : '', rateDate: fx?.date || '', rateState: fx ? 'saved' : '',
    cat: e.category || '其他', pay: payMethodOf(e) || '其他',
    payWay, paid, autoPay: e.payerId && e.payerId !== FUND && e.payerId !== MULTI ? e.payerId : payWay === 'none' ? c.me || '' : '', payAll: false, mode, sel: new Set(mode === 'none' ? active : Object.keys(s)), custom, note: e.note || '',
    by: e.createdByName || '', edit: canEdit(S, trip, e), dirty: false,
  };
}

const num = v => Number(v) || 0;
const round2 = v => Math.round(v * 100) / 100;
const foreign = d => !!d.cur && d.cur !== TWD;
// 表單裡的金額照這筆的幣別顯示
const fmt = d => v => (foreign(d) ? fxMoney(v, d.cur) : money(v));
// 依名單順序列出勾選的人（平均分攤的餘數照這個順序分）
const selected = (list, d) => list.filter(p => d.sel.has(p.id)).map(p => p.id);

// 每人付了多少（數字）：跟著總金額走的那位＝總金額扣掉其他人填的，不會小於 0
export function paidNow(d) {
  const out = {};
  for (const k in d.paid || {}) if (k !== d.autoPay) out[k] = num(d.paid[k]);
  if (d.autoPay) {
    const rest = round2(num(d.amt) - Object.values(out).reduce((a, v) => a + v, 0));
    out[d.autoPay] = rest > 0 ? rest : 0;
  }
  return out;
}
// 有付錢的人（金額大於 0），依填寫順序
export const payersNow = d => Object.entries(paidNow(d)).filter(x => x[1] > 0);

// 每人付的金額加總要等於總金額；公費付、還不確定不用檢查
export function payerCheck(d) {
  if (d.payWay !== 'people') return { ok: true, html: '' };
  const amt = num(d.amt), paid = payersNow(d);
  const sum = round2(paid.reduce((a, x) => a + x[1], 0)), gap = round2(amt - sum);
  const nums = `<b class="num">已填 ${sum.toLocaleString('zh-TW')} / 總額 ${amt.toLocaleString('zh-TW')}</b>`;
  if (!(amt > 0)) return { ok: false, html: '' };
  if (!paid.length) return { ok: false, html: `<div class="check bad"><span>請填誰付了多少</span>${nums}</div>` };
  return gap === 0 ? { ok: true, html: `<div class="check good"><span>${paid.length > 1 ? `${paid.length} 人付款，` : ''}加總等於總金額</span>${nums}</div>` }
    : { ok: false, html: `<div class="check bad"><span>${gap > 0 ? '還差' : '多了'} ${Math.abs(gap).toLocaleString('zh-TW')}，對齊後才能儲存</span>${nums}</div>` };
}

export function draftCheck(d, list) {
  const amt = num(d.amt), ids = selected(list, d);
  const sum = round2(ids.reduce((a, k) => a + num(d.custom[k]), 0)), gap = round2(amt - sum);
  let ok = !!d.name.trim() && amt > 0 && payerCheck(d).ok && (!foreign(d) || num(d.rate) > 0), html = '';
  const m = fmt(d);
  if (d.mode === 'equal') {
    ok = ok && ids.length > 0;
    html = ids.length ? `<div class="check good"><span>${ids.length} 人平均，加總等於總金額</span><b class="num">${esc(m(amt))}</b></div>` : '<div class="check bad">請至少勾選一位分攤對象</div>';
  } else if (d.mode === 'custom') {
    ok = ok && ids.length > 0 && gap === 0;
    html = !ids.length ? '<div class="check bad">請至少勾選一位分攤對象</div>'
      : gap === 0 ? `<div class="check good"><span>加總等於總金額</span><b class="num">${esc(m(amt))}</b></div>`
        : `<div class="check bad"><span>${gap > 0 ? '還差' : '多了'} ${Math.abs(gap).toLocaleString('zh-TW')}，對齊後才能儲存</span><b class="num">${sum.toLocaleString('zh-TW')} / ${amt.toLocaleString('zh-TW')}</b></div>`;
  }
  return { ok, html };
}

// 分攤名單：目前的同行者，加上這筆原本就有分攤、但已停用或已離開的人
export function shareList(c, d) {
  const extra = [...d.sel].filter(id => !c.active.some(p => p.id === id))
    .map(id => c.people.find(p => p.id === id) || { id, name: c.name(id), uid: 'gone', status: 'gone' });
  return [...c.active, ...extra];
}

// 點選用的圓形按鈕（裡面是隱藏的單選或核取方塊，沿用原本的 data-f 輸入事件）
const CAT_COLOR = { 交通: '#2f80c9', 住宿: '#7a5bc7', 餐飲: '#e8792b', 景點: '#2a9d6e', 購物: '#d1477a', '保險/簽證': '#5b6b80', 潛水費用: '#1f8fb3', 電信費: '#9a7b2f', 其他: '#7b8794' };
const CAT_ICON = { 交通: ICON.train, 住宿: ICON.bed, 餐飲: ICON.food, 景點: ICON.ticket, 購物: ICON.shop, '保險/簽證': ICON.passport, 潛水費用: TYPE_ICO['潛旅'], 電信費: ICON.signal, 其他: ICON.box };
const pick = (f, i, v, on, dis, icon, text) => `<label class="pick"><input type="radio" name="x-${f}" id="x-${f}-${i}" data-f="${f}" value="${esc(v)}" ${on ? 'checked' : ''} ${dis}>${icon}<span>${esc(text)}</span></label>`;

// 列出全部同行者，每人一格金額，留空＝沒付；人多時先列前幾位
const PAY_SHOW = 5;
export function payerList(c, d) {
  // 原本付過錢、但已停用或已離開的人也要列出（只有一人付的舊資料，那人只記在 autoPay）
  const extra = [...new Set([...Object.keys(d.paid), d.autoPay].filter(Boolean))];
  const list = [...c.active, ...extra.filter(k => !c.active.some(p => p.id === k))
    .map(id => c.people.find(p => p.id === id) || { id, name: c.name(id), uid: 'gone', status: 'gone' })];
  const me = list.findIndex(p => p.id === c.me);
  if (me > 0) list.unshift(...list.splice(me, 1)); // 自己排第一個
  return list;
}
function payerRows(c, d, paid, dis, m) {
  const all = payerList(c, d);
  const shown = d.payAll || all.length <= PAY_SHOW + 1 ? all
    : all.filter((p, i) => i < PAY_SHOW || paid[p.id] > 0 || num(d.paid[p.id]) > 0 || p.id === d.autoPay);
  const more = all.length - shown.length;
  // 只有一個人付全額時，其他人旁邊放 ⇅：按了就改成那個人付全額（例如我記帳、旅伴付錢）
  const one = d.edit && !dis && Object.values(paid).filter(v => v > 0).length <= 1;
  return `<div class="split-who divide">${shown.map(p => {
    const auto = p.id === d.autoPay, v = auto ? (paid[p.id] ? String(paid[p.id]) : '') : d.paid[p.id] ?? '';
    const sw = !one ? '' : paid[p.id] > 0 || (auto && !num(d.amt)) ? '<span class="paysw" aria-hidden="true"></span>'
      : `<button type="button" class="btn sm paysw" data-act="payTo" data-id="${esc(p.id)}" title="改成${esc(p.name)}付" aria-label="改成${esc(p.name)}付全額">⇅</button>`;
    return `<label class="r">${c.av(p.id)}
      <span class="grow">${esc(p.id === c.me && p.name !== '我' ? `${p.name}（我）` : p.name)}${p.uid ? '' : '<span class="tag">沒有帳號</span>'}${p.status === 'inactive' ? '<span class="tag warn">已停用</span>' : p.status === 'gone' ? '<span class="tag warn">已離開</span>' : ''}${auto && num(d.amt) > 0 ? '<span class="small muted">其餘自動算</span>' : ''}</span>
      <input class="input" data-paid="${esc(p.id)}" inputmode="decimal" value="${esc(v)}" placeholder="0" ${dis} aria-label="${esc(p.name)} 付的金額">${sw}</label>`;
  }).join('')}</div>
    ${more > 0 ? `<button type="button" class="btn sm" data-act="payAll" style="justify-self:start">顯示全部 ${all.length} 人</button>` : ''}
    ${payerCheck(d).html}
    ${d.edit && !dis ? '<p class="small muted" style="margin:0">沒付的人留空就好。</p>' : ''}`;
}

export function expSheetHtml(S, trip, d) {
  const c = ctxOf(S, trip), list = shareList(c, d), dis = d.edit && !S.offline ? '' : 'disabled';
  const eq = equalSplit(num(d.amt), selected(list, d)), chk = draftCheck(d, list);
  const paid = paidNow(d), payNames = payerList(c, d).filter(p => paid[p.id] > 0).map(p => (p.id === c.me ? '我' : p.name));
  const cats = CATS.includes(d.cat) ? CATS : [...CATS, d.cat], pays = PAYS.includes(d.pay) ? PAYS : [...PAYS, d.pay];
  const inactive = c.people.filter(p => p.status === 'inactive').map(p => p.name);
  const m = fmt(d);
  // 填寫順序：這筆是什麼 → 金額 → 幣別 → 哪天花的（預設今天）→ 類別，都用有框的輸入欄
  // 付款方式、備註是進階選項：平常收起，按了才展開；看別人記的或已經填了備註就直接攤開
  const more = d.more || !d.edit || !!d.note;
  // 表單上方一句話說明目前套用的付款人與分攤方式（例如「我付・平均分給 3 人」），下面改了會跟著變
  const who = d.payWay === 'fund' ? '公費付' : d.payWay === 'none' ? '還不確定誰付' : !payNames.length ? '還沒填誰付'
    : payNames.length === 1 ? `${payNames[0]}付` : payNames.length <= 3 ? `${payNames.join('、')}一起付` : `${payNames.length} 人一起付`;
  const how = d.mode === 'equal' ? `平均分給 ${selected(list, d).length} 人` : d.mode === 'custom' ? '自訂每人金額' : '先不分攤';
  return `
    ${head(d.id ? (d.edit ? '編輯支出' : '支出內容') : '記一筆支出')}
    ${d.edit ? `<p class="small muted" style="margin:0;text-align:center" role="status">目前設定：<b style="color:var(--fg)">${esc(who)}・${esc(how)}</b>（可在下方修改）</p>` : ''}
    ${d.askClose ? '<div class="confirm"><span>剛剛的修改還沒儲存，確定要離開嗎？</span><div class="row"><button type="button" class="btn sm" data-act="stayExp">繼續編輯</button><button type="button" class="btn sm danger" data-act="discardExp">不儲存，離開</button></div></div>' : ''}
    <div class="field"><label for="x-name">這筆是什麼</label><input class="input" id="x-name" data-f="name" maxlength="100" value="${esc(d.name)}" placeholder="例如：錦市場午餐" ${dis}></div>
    <div class="field"><label for="x-amt">金額</label>
      <div class="row" style="gap:8px;flex-wrap:nowrap"><input class="input data" id="x-amt" data-f="amt" inputmode="decimal" value="${esc(d.amt)}" placeholder="0" ${dis} style="flex:1;min-width:0">${curPicker(trip, d, dis)}</div>
      ${foreign(d) ? rateLine(d, dis) : ''}
    </div>
    <div class="field"><label for="x-spent">哪天花的</label><input class="input" type="date" id="x-spent" data-f="spentOn" value="${esc(d.spentOn)}" ${dis}></div>
    <div class="field"><span class="label">類別</span><div class="picks" role="radiogroup" aria-label="類別">${cats.map((x, i) => pick('cat', i, x, d.cat === x, dis, `<i>${CAT_ICON[x] || ICON.box}</i>`, x)).join('')}</div></div>
    <div class="field"><span class="label">誰付的錢</span>
      <div class="seg" style="justify-self:start">${[['people', '填每人金額'], ...(c.fund.on || d.payWay === 'fund' ? [['fund', c.fund.on ? '公費付' : '公費付（已關閉）']] : []), ['none', '還不確定']]
        .map(o => `<button type="button" data-act="payWay" data-v="${o[0]}" aria-pressed="${d.payWay === o[0]}" ${dis}>${o[1]}</button>`).join('')}</div>
      ${d.payWay === 'none' ? '<p class="small muted" style="margin:0">還不確定誰付的，這筆先不算進結算。</p>'
        : d.payWay === 'fund' ? '<p class="small muted" style="margin:0">這筆從公費扣，不算任何人付的。</p>' : payerRows(c, d, paid, dis, m)}
    </div>
    <div class="field"><span class="label">費用分攤</span>
      <div class="seg" style="justify-self:start">${[['equal', '平均'], ['custom', '自訂金額'], ['none', '先不分攤']].map(m => `<button type="button" data-act="expMode" data-v="${m[0]}" aria-pressed="${d.mode === m[0]}" ${dis}>${m[1]}</button>`).join('')}</div>
    </div>
    ${d.mode === 'none' ? '<p class="small muted" style="margin:0">這筆會標成「尚未分攤」，之後再回來補。</p>' : d.mode === 'equal' ? `
    <div class="picks who share" aria-label="誰要分攤">${list.map((p, i) => `
      <label class="pick"><input type="checkbox" id="x-sel-${i}" data-sel="${esc(p.id)}" ${d.sel.has(p.id) ? 'checked' : ''} ${dis}>
        ${avatar(p, c.idx.get(p.id) ?? 0)}<span>${esc(p.name)}${p.status === 'inactive' ? '（已停用）' : p.status === 'gone' ? '（已離開）' : ''}</span>
        <b class="num small">${d.sel.has(p.id) ? esc(m(eq[p.id] || 0)) : '不分'}</b></label>`).join('')}</div>
    ${chk.html}` : `
    <div class="split-who divide">${list.map(p => `
      <label class="r">
        <input type="checkbox" data-sel="${esc(p.id)}" ${d.sel.has(p.id) ? 'checked' : ''} ${dis}>
        <span class="grow">${esc(p.name)}${p.uid ? '' : '<span class="tag">沒有帳號</span>'}${p.status === 'inactive' ? '<span class="tag warn">已停用</span>' : p.status === 'gone' ? '<span class="tag warn">已離開</span>' : ''}</span>
        <input class="input" data-cust="${esc(p.id)}" inputmode="decimal" value="${d.sel.has(p.id) ? esc(d.custom[p.id] ?? '') : ''}" ${d.sel.has(p.id) && !dis ? '' : 'disabled'} aria-label="${esc(p.name)} 的金額">
      </label>`).join('')}</div>
    ${chk.html}`}
    ${d.mode !== 'none' && inactive.length ? `<p class="small muted" style="margin:0">${esc(inactive.join('、'))}已停用，不列入新支出。</p>` : ''}
    ${more ? `<div class="field"><span class="label">付款方式</span>
      <div class="chips" role="radiogroup" aria-label="付款方式">${pays.map((x, i) => `<label class="chip"><input type="radio" name="x-pay" id="x-pay-${i}" data-f="pay" value="${esc(x)}" ${d.pay === x ? 'checked' : ''} ${dis}>${esc(x)}</label>`).join('')}</div>
    </div>
    <div class="field"><label for="x-note">備註</label><input class="input" id="x-note" data-f="note" maxlength="200" value="${esc(d.note)}" ${dis}></div>` : `<button type="button" class="linkbtn" data-act="expMore" style="justify-self:start;font-size:14px">付款方式（${esc(d.pay || '未填')}）、備註 ▸</button>`}
    ${d.confirmDel ? `<div class="confirm"><span>確定刪除「${esc(d.name)}」？刪除後無法復原。</span><div class="row"><button type="button" class="btn sm" data-act="noDelExp">取消</button><button type="button" class="btn sm danger" data-act="yesDelExp">刪除</button></div></div>` : ''}
    ${d.edit ? `<div class="row">
      ${d.id && !S.offline ? '<button type="button" class="btn danger" data-act="askDelExp">刪除</button>' : ''}
      <button type="button" class="btn primary grow" data-act="saveExp" ${chk.ok && !d.saving && !S.offline ? '' : 'disabled'}>${d.saving ? '儲存中…' : S.offline ? '離線中無法儲存' : '儲存'}</button>
    </div>` : ''}
    ${d.by ? `<p class="small muted" style="margin:0;text-align:center">${esc(d.by)} 新增</p>` : ''}`;
}

// 幣別選單：這趟旅程國家的幣別排最前面，再來是新台幣和其他常用幣別
function curPicker(trip, d, dis) {
  const first = [...tripCurrencies(trip.raw.country), TWD];
  const rest = CURRENCIES.map(x => x[0]).filter(x => !first.includes(x));
  if (!first.includes(d.cur) && !rest.includes(d.cur)) rest.push(d.cur);
  const opt = x => `<option value="${esc(x)}" ${d.cur === x ? 'selected' : ''}>${esc(curInfo(x).name)} ${esc(x)}</option>`;
  return `<select class="select" id="x-cur" data-f="cur" aria-label="幣別" ${dis} style="width:auto;flex:none">${first.map(opt).join('')}<option disabled>──────</option>${rest.map(opt).join('')}</select>`;
}

// 外幣：換算成新台幣的金額與匯率，匯率可以自己改
function rateLine(d, dis) {
  const info = curInfo(d.cur), rate = num(d.rate);
  const when = d.rateState === 'manual' ? '自己填的匯率' : d.rateDate ? `${d.rateDate.slice(5).replace('-', '/')} 匯率${d.rateState === 'stale' ? '（離線，用上次查到的）' : ''}` : '';
  const note = d.rateState === 'loading' ? '正在查匯率…' : d.rateState === 'fail' ? '查不到匯率，請自己填' : when;
  return `<div class="ratebox">
    <b class="num">≈ NT$ ${rate > 0 ? money(toTwd(d.amt, rate)) : '—'}</b>
    <label class="small muted">1 ${esc(info.name)} =
      <input class="input rate" id="x-rate" data-f="rate" inputmode="decimal" value="${esc(d.rate)}" placeholder="0" aria-label="匯率" ${dis}> 新台幣</label>
    ${note ? `<span class="small ${d.rateState === 'fail' ? '' : 'muted'}"${d.rateState === 'fail' ? ' style="color:var(--warn)"' : ''}>${esc(note)}</span>` : ''}
    <details class="ratesrc-fold"><summary class="small muted">匯率來源說明 ⓘ</summary><span class="small muted ratesrc">匯率來自 <a href="https://frankfurter.dev/" target="_blank" rel="noopener">Frankfurter</a> 的各國央行參考匯率，僅供參考，實際金額以刷卡帳單或換匯收據為準</span></details>
  </div>`;
}

// 重畫表單內容，保留游標位置
export function renderExpSheet(S, trip, d) {
  const html = expSheetHtml(S, trip, d), sheet = $('#layer .sheet');
  if (!sheet) { openSheet(html); return; }
  const a = document.activeElement, id = a?.id, dc = a?.dataset?.cust, dp = a?.dataset?.paid, pos = a?.selectionStart;
  sheet.innerHTML = '<div class="grab"></div>' + html;
  const back = id ? document.getElementById(id) : dc ? sheet.querySelector(`[data-cust="${CSS.escape(dc)}"]`)
    : dp ? sheet.querySelector(`[data-paid="${CSS.escape(dp)}"]`) : null;
  if (back) { back.focus(); try { back.setSelectionRange(pos, pos); } catch { /* select 沒有游標 */ } }
}

// 從暫存內容整理成要寫進資料庫的欄位
export function draftFields(S, trip, d) {
  const c = ctxOf(S, trip), ids = selected(shareList(c, d), d), amount = num(d.amt);
  const shares = d.mode === 'equal' ? equalSplit(amount, ids)
    : d.mode === 'custom' ? Object.fromEntries(ids.map(k => [k, num(d.custom[k])])) : null;
  // 只有一人付時照舊存成單一付款人；兩人以上才存每人金額
  const paid = d.payWay === 'people' ? payersNow(d) : [];
  const payerId = d.payWay === 'fund' ? FUND : d.payWay === 'none' ? '' : paid.length > 1 ? MULTI : paid[0]?.[0] || '';
  const payers = payerId === MULTI ? Object.fromEntries(paid) : null;
  const base = { name: d.name.trim(), ...(d.spentOn ? { spentOn: d.spentOn } : {}), category: d.cat, payMethod: d.pay, note: d.note.trim(), payerId, splitMode: shares ? d.mode : null };
  if (!foreign(d)) return { ...base, amount, payers, personalShares: shares, fx: null };
  // 外幣：表單填的都是外幣，存檔時換成新台幣；平均分攤用新台幣重新平均，其他照比例分
  const rate = num(d.rate), twd = toTwd(amount, rate);
  return {
    ...base, amount: twd,
    payers: payers && allocate(twd, payers),
    personalShares: shares && (d.mode === 'equal' ? equalSplit(twd, ids) : allocate(twd, shares)),
    fx: { cur: d.cur, amount, rate, date: d.rateState === 'manual' ? '' : d.rateDate, shares: d.mode === 'custom' ? shares : null, payers },
  };
}

// 新增同行者之後：列出平均分攤、還沒算到這個人的支出，勾選的可以一次加進去
// 原本是全部人一起平均的預設勾選；只有部分人平均的（例如兩人一起吃）預設不勾
export function mateLeft(S, trip, pid) {
  const c = ctxOf(S, trip), before = c.active.filter(p => p.id !== pid).map(p => p.id);
  return (c.expenses || []).filter(e => modeOf(e, c.people) === 'equal' && !(pid in (sharesOf(e, c.people) || {})))
    .map(e => { const s = sharesOf(e, c.people); return { e, all: before.every(id => id in s) }; });
}
export function mateCheckSheet(S, trip, pid, name) {
  const list = mateLeft(S, trip, pid);
  if (!list.length) return false;
  openSheet(`${head(`已新增「${esc(name)}」`)}
    <p style="margin:0">這趟有 ${list.length} 筆平均分攤的支出還沒算到${esc(name)}。要一起分攤的勾起來，會重新平均。</p>
    <div class="split-who divide">${list.map(({ e, all }) => `<label class="r"><input type="checkbox" data-mate="${esc(e.id)}" ${all ? 'checked' : ''}>
      <span class="grow">${esc(e.name)}<span class="small muted">　${esc(monthDay(spentDay(e)))}・目前 ${Object.keys(sharesOf(e, ctxOf(S, trip).people)).length} 人平均</span></span><b class="num">${money(amountOf(e))}</b></label>`).join('')}</div>
    <p class="small muted" style="margin:0">原本全部人一起平均的已先勾好；只有部分人分的請自己確認。改完可以復原。</p>
    <div class="row"><button type="button" class="btn grow" data-act="close">先不用</button><button type="button" class="btn primary grow" data-act="mateApply" data-id="${esc(pid)}">加進勾選的支出</button></div>`);
  return true;
}
// 勾選的支出加上新同行者後重新平均：回傳 [支出 ID, 新分攤, 舊分攤]
export function mateShares(S, trip, pid, ids) {
  const c = ctxOf(S, trip);
  // 已經有這位同行者的（重試、別人剛好也加了）跳過，免得同一人算兩次
  return (c.expenses || []).filter(e => ids.includes(e.id) && !(pid in (sharesOf(e, c.people) || {}))).map(e => {
    const s = sharesOf(e, c.people) || {};
    return [e.id, equalSplit(amountOf(e), [...Object.keys(s), pid]), e.personalShares];
  });
}

export function depositSheet(S, trip) {
  const c = ctxOf(S, trip);
  openSheet(`${head('加錢到公費')}
    <div class="grid2"><div class="field"><label for="dp-who">誰加的</label><select class="select" id="dp-who">${c.active.map(p => `<option value="${esc(p.id)}" ${p.id === c.me ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="dp-amt">金額</label><input class="input data" id="dp-amt" inputmode="numeric" placeholder="1000"></div></div>
    <div class="field"><label for="dp-day">哪天加的</label><input class="input" type="date" id="dp-day" value="${todayString()}"></div>
    <button type="button" class="btn primary" data-act="saveDeposit">加進公費</button>`);
}
