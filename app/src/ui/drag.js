// 行程長按拖曳：按住約 0.4 秒後可拖曳，放開時回報放在哪裡（規格書 F21）
// onDrop(id, target)：target = { kind: 'item', id, before } 或 { kind: 'day', d }；放在不能放的地方是 null（不移動）
const DR = { timer: null, el: null, id: null, sx: 0, sy: 0, active: false, line: null, target: null, raf: null, px: 0, py: 0, pill: null, pillTimer: null };
// 長按時不能開始拖的地方：⋯ 選單、連結、輸入欄位（站名、號碼這些按鈕可以長按拖，短按還是照常打開）
const NO_DRAG = '.more, a, input, select, textarea, summary, label';
// 拖到日期按鈕上要停一下才算換天，避免往上找位置時經過就被搬到別天
const PILL_WAIT = 600;

export function initDrag({ canEdit, onLocked, onDrop, onSwapDays }) {
  initDayDrag({ canEdit, onLocked, onSwapDays });
  document.addEventListener('pointerdown', e => {
    const it = e.target.closest('.item[data-iid]');
    if (!it || e.target.closest(NO_DRAG) || (e.button && e.button !== 0)) return;
    DR.el = it; DR.id = it.dataset.iid; DR.sx = e.clientX; DR.sy = e.clientY; DR.py = e.clientY;
    const lift = () => {
      if (!canEdit()) { it.classList.remove('pressing'); onLocked(); DR.el = null; return; }
      DR.active = true; DR.moved = false; it.classList.remove('pressing'); it.classList.add('lifted');
      try { it.setPointerCapture(e.pointerId); } catch { /* 有些瀏覽器不支援 */ }
      if (navigator.vibrate) try { navigator.vibrate(15); } catch { /* 忽略 */ }
      DR.line = document.createElement('div'); DR.line.className = 'dropline';
      autoScroll();
    };
    // 用滑鼠按住把手：直接開始拖（電腦上看到把手會直接拖）；手機觸控、或按住整列，才要長按
    if (e.pointerType === 'mouse' && e.target.closest('.grip')) { e.preventDefault(); lift(); return; }
    it.classList.add('pressing');
    DR.timer = setTimeout(lift, 400);
  });

  document.addEventListener('pointermove', e => {
    if (!DR.el) return;
    if (!DR.active) {
      // 還沒到長按時間就移動，視為捲動畫面
      if (Math.hypot(e.clientX - DR.sx, e.clientY - DR.sy) > 8) { clearTimeout(DR.timer); DR.el.classList.remove('pressing'); DR.el = null; }
      return;
    }
    e.preventDefault(); DR.px = e.clientX; DR.py = e.clientY; DR.moved = true;
    DR.el.style.transform = `translate(${e.clientX - DR.sx}px, ${e.clientY - DR.sy}px) scale(1.02)`;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    if (!under) return;
    // 正在停留的日期按鈕保留提示，其他的清掉
    document.querySelectorAll('.drop').forEach(x => { if (x !== DR.pill) x.classList.remove('drop'); });
    const dl = under.closest('.dli[data-dropd], .dpill[data-dropd]');
    if (dl) { DR.line.remove(); waitPill(dl); return; }
    clearPill();
    const tItem = under.closest('.item[data-iid]');
    if (tItem && tItem !== DR.el) { lineAt(tItem, e.clientY); return; }
    const day = under.closest('.day[data-dropd]');
    if (day) {
      // 在兩站中間的空隙、或剛好壓在橘線上：排到最近的那一站旁邊，不會跑到這天最後
      const box = day.querySelector('.items'), near = box && nearest(box, e.clientY);
      if (near) { lineAt(near, e.clientY); return; }
      // 這天還沒有行程：放進去
      if (box) box.insertBefore(DR.line, box.querySelector(':scope > .btn'));
      else day.appendChild(DR.line);
      DR.target = { kind: 'day', d: +day.dataset.dropd };
      return;
    }
    // 不在可放的位置：取消目前的目標，放開時不會移動
    DR.line.remove(); DR.target = null;
  }, { passive: false });

  document.addEventListener('touchmove', e => { if (DR.active) e.preventDefault(); }, { passive: false });
  document.addEventListener('pointerup', () => endDrag(onDrop));
  document.addEventListener('pointercancel', () => endDrag(null));
  // 長按拖曳後放開，不要再觸發站名按鈕的點擊
  document.addEventListener('click', e => { if (DR.eat && e.target.closest('.item[data-iid], .dpill')) { e.preventDefault(); e.stopPropagation(); } DR.eat = false; }, true);
  document.addEventListener('contextmenu', e => { if (e.target.closest('.item[data-iid], .dpill')) e.preventDefault(); });
}

// 拖到畫面上下緣時自動捲動；電腦版地圖旁的行程欄、手機底部面板的列表有自己的捲軸，拖到它的上下緣就捲它
function autoScroll() {
  if (!DR.active) return;
  const box = document.querySelector('.withmap > .day, .two > .day, .msheet .mbody');
  const r = box?.getBoundingClientRect();
  if (r && DR.px >= r.left && DR.px <= r.right) {
    // 欄位比畫面高時，只用看得到的上下緣；欄位自己捲到底了就改捲整頁
    const top = Math.max(r.top, 0), bot = Math.min(r.bottom, window.innerHeight);
    const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
    if (DR.py < top + 50) (box.scrollTop > 0 ? box : window).scrollBy(0, -8);
    else if (DR.py > bot - 50) (end ? window : box).scrollBy(0, 8);
  }
  else if (DR.py < 70) window.scrollBy(0, -8); else if (DR.py > window.innerHeight - 110) window.scrollBy(0, 8);
  DR.raf = requestAnimationFrame(autoScroll);
}

// 橘線放在某一站的上面或下面
function lineAt(tItem, y) {
  const r = tItem.getBoundingClientRect(), before = y < r.top + r.height / 2;
  tItem.parentNode.insertBefore(DR.line, before ? tItem : tItem.nextSibling);
  DR.target = { kind: 'item', id: tItem.dataset.iid, before };
}

// 同一個清單裡離手指最近的一站（不算正在拖的那站）
function nearest(box, y) {
  let best = null, bd = Infinity;
  box.querySelectorAll(':scope > .item[data-iid]').forEach(x => {
    if (x === DR.el) return;
    const r = x.getBoundingClientRect(), d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (d < bd) { bd = d; best = x; }
  });
  return best;
}

function waitPill(dl) {
  if (DR.pill === dl) return;
  clearPill();
  DR.pill = dl; DR.target = null; dl.classList.add('drophint');
  DR.pillTimer = setTimeout(() => {
    if (DR.pill !== dl || !DR.active) return;
    dl.classList.remove('drophint'); dl.classList.add('drop');
    DR.target = { kind: 'day', d: +dl.dataset.dropd };
  }, PILL_WAIT);
}
function clearPill() {
  clearTimeout(DR.pillTimer);
  DR.pill?.classList.remove('drophint', 'drop');
  DR.pill = null;
}

function endDrag(onDrop) {
  clearTimeout(DR.timer);
  if (DR.el) DR.el.classList.remove('pressing');
  if (!DR.active) { DR.el = null; return; }
  cancelAnimationFrame(DR.raf);
  const { id, target, el } = DR;
  DR.active = false; DR.el = null; DR.target = null; DR.line?.remove();
  DR.eat = true; setTimeout(() => { DR.eat = false; }, 400);
  clearPill();
  el.classList.remove('lifted'); el.style.transform = '';
  document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop'));
  // 按住後沒移動就放開（例如只是點一下把手）：不算拖曳，不跳提示
  if (onDrop && (DR.moved || target)) onDrop(id, target);
}

// 日期按鈕長按拖到另一天的日期按鈕上：兩天的行程整天對調（「未排」不能拖，也不能當目標）
// 日期列會左右捲動，按鈕本身拖不出去，所以拖的時候另外顯示一個跟著手指走的小卡
const PD = { timer: null, el: null, d: 0, sx: 0, sy: 0, active: false, ghost: null, over: null, raf: null, px: 0, py: 0 };
const dayOf = el => +el.dataset.dropd || 0;

function initDayDrag({ canEdit, onLocked, onSwapDays }) {
  document.addEventListener('pointerdown', e => {
    const pill = e.target.closest('.dpill[data-dropd]');
    if (!pill || !dayOf(pill) || (e.button && e.button !== 0)) return;
    PD.el = pill; PD.d = dayOf(pill); PD.sx = e.clientX; PD.sy = e.clientY;
    PD.timer = setTimeout(() => {
      if (!canEdit()) { onLocked(); PD.el = null; return; }
      PD.active = true; pill.classList.add('lifted');
      try { pill.setPointerCapture(e.pointerId); } catch { /* 有些瀏覽器不支援 */ }
      if (navigator.vibrate) try { navigator.vibrate(15); } catch { /* 忽略 */ }
      PD.ghost = document.createElement('div'); PD.ghost.className = 'dayghost';
      PD.ghost.textContent = `第 ${PD.d} 天 ⇄ 拖到要對調的那天`;
      document.body.appendChild(PD.ghost); moveGhost(e.clientX, e.clientY);
      PD.px = e.clientX; PD.py = e.clientY; rowScroll();
    }, 400);
  });

  document.addEventListener('pointermove', e => {
    if (!PD.el) return;
    if (!PD.active) {
      // 還沒到長按時間就移動，視為左右捲動日期列
      if (Math.hypot(e.clientX - PD.sx, e.clientY - PD.sy) > 8) { clearTimeout(PD.timer); PD.el = null; }
      return;
    }
    e.preventDefault(); PD.px = e.clientX; PD.py = e.clientY; moveGhost(e.clientX, e.clientY);
    hitDay();
  }, { passive: false });

  document.addEventListener('touchmove', e => { if (PD.active) e.preventDefault(); }, { passive: false });
  document.addEventListener('pointerup', () => endDayDrag(onSwapDays));
  document.addEventListener('pointercancel', () => endDayDrag(null));
}

// 手指下面是哪一天；日期列自動捲動時手指沒動，日期會換，所以捲動時和放開前也要重新看一次
function hitDay() {
  const t = document.elementFromPoint(PD.px, PD.py)?.closest('.dpill[data-dropd]');
  const ok = t && t !== PD.el && dayOf(t) ? t : null;
  if (ok !== PD.over) { PD.over?.classList.remove('drop'); ok?.classList.add('drop'); PD.over = ok; }
}

function moveGhost(x, y) { if (PD.ghost) PD.ghost.style.transform = `translate(${x + 12}px, ${y + 16}px)`; }

// 拖到日期列左右兩端時自動捲動，天數多也拖得到
function rowScroll() {
  if (!PD.active) return;
  const row = PD.el?.closest('.dpills'), r = row?.getBoundingClientRect();
  if (r) { if (PD.px < r.left + 40) { row.scrollLeft -= 6; hitDay(); } else if (PD.px > r.right - 40) { row.scrollLeft += 6; hitDay(); } }
  PD.raf = requestAnimationFrame(rowScroll);
}

function endDayDrag(onSwapDays) {
  clearTimeout(PD.timer);
  if (!PD.active) { PD.el = null; return; }
  cancelAnimationFrame(PD.raf); hitDay();
  const from = PD.d, to = PD.over ? dayOf(PD.over) : 0;
  PD.el.classList.remove('lifted'); PD.over?.classList.remove('drop'); PD.ghost?.remove();
  PD.active = false; PD.el = null; PD.over = null; PD.ghost = null;
  DR.eat = true; setTimeout(() => { DR.eat = false; }, 400);
  if (onSwapDays && to && to !== from) onSwapDays(from, to);
}
