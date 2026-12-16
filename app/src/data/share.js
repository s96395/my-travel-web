// 唯讀分享：把旅程整理成一份給外人看的內容，存在 shares/{分享代碼}，不用登入就能讀
// 旅程主檔有邀請碼和同行者名字，不能直接給外人讀，所以只複製能公開的欄位
// 不放：支出、待辦、行李、潛水、票券、同行者與建立者名字、訂位代號、住宿確認碼／密碼／地址
// 不放座標（Google 規定最多存 30 天）；分享頁不用 Google 地圖，路線圖照順序自己畫，導航按鈕用地點代碼開 Google 地圖
// 規則（shareShapeOk）只收這裡整理出來的欄位：這裡要新增欄位時，firestore.rules 也要一起加
import { doc, getDoc, writeBatch, deleteField, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase.js';
import { itemsOfDay, isMapLink } from '../lib/itinerary.js';

// 分享代碼：24 碼英數，猜不到
export function newShareId() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint32Array(24)), n => abc[n % abc.length]).join('');
}

const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined && o[k] !== null && o[k] !== '').map(k => [k, o[k]]));

// trip：旅程主檔；items：行程（已整理過的格式）；flights、stays：含舊版單筆資料；cover：封面（cover/main）
// showNotes：建立者分享時勾的「顯示備註」
export function buildShare({ trip, items, flights, stays, cover, showNotes }) {
  const days = [...new Set(items.map(it => it.day).filter(Boolean))];
  const shown = days.flatMap(d => itemsOfDay(items, d));
  return {
    v: 1,
    showNotes: !!showNotes,
    trip: pick(trip, ['title', 'startDate', 'endDate', 'country', 'city', 'tripType']),
    cover: cover ? pick(cover, ['src', 'x', 'y', 'z', 'style']) : null,
    items: shown.map(it => ({
      // id：退房、入住拖曳過的位置記的是排在哪一站後面，分享頁要對得上
      ...pick(it, ['id', 'day', 'order', 'kind', 'title', 'area', 'type', 'meal', 'timeText', 'placeId']),
      ...(it.priority === 'must' ? { must: true } : {}),
      // 有訂位的時間才顯示（同行程頁）
      ...(it.time && it.book === 'done' ? { time: it.time } : {}),
      // Google 地圖連結拿來導航；一般地址可能是私人住址，不放
      ...(isMapLink(it.address) ? { mapUrl: it.address } : {}),
      ...(showNotes ? pick(it, ['note', 'tip']) : {}),
    })),
    // id、flyAfter：班機拖曳過的位置（以日期分），住宿列也可能排在班機後面，要對得起來
    flights: flights.map(f => ({ ...pick(f, ['id', 'leg', 'airline', 'flightNo', 'from', 'fromCity', 'fromTerminal', 'fromTz', 'dep', 'to', 'toCity', 'toTerminal', 'toTz', 'arr']), ...(f.flyAfter && typeof f.flyAfter === 'object' ? { flyAfter: f.flyAfter } : {}) })),
    // outAfter、inAfter：退房、入住拖曳過的位置（'' 是當天最前面，要保留）
    stays: stays.map(s => ({ ...pick(s, ['id', 'name', 'checkInDate', 'checkOutDate', 'gid']), ...Object.fromEntries(['outAfter', 'inAfter'].filter(k => typeof s[k] === 'string').map(k => [k, s[k]])) })),
  };
}

// 分享或更新：每次按分享都重新寫一次內容；分享代碼記在旅程主檔，之後連結不變
// 內容和旅程主檔的代碼一起寫入，不會只寫成一半
export async function publishShare(tripId, uid, data, shareId) {
  const id = shareId || newShareId();
  const b = writeBatch(db);
  b.set(doc(db, 'shares', id), { ...data, tripId, ownerId: uid, updatedAt: serverTimestamp() });
  if (!shareId) b.update(doc(db, 'trips', tripId), { shareId: id });
  await b.commit();
  return id;
}

// 關閉分享：刪掉內容並清掉旅程主檔的代碼，舊連結就打不開；之後再分享會換新代碼
export async function closeShare(tripId, shareId) {
  const b = writeBatch(db);
  b.delete(doc(db, 'shares', shareId));
  b.update(doc(db, 'trips', tripId), { shareId: deleteField() });
  await b.commit();
}

// 看分享：不用登入
export async function loadShare(shareId) {
  const s = await getDoc(doc(db, 'shares', shareId));
  return s.exists() ? s.data() : null;
}
