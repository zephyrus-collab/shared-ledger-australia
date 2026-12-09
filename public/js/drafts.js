// 尚未存進伺服器的修改，同時記在這台裝置的瀏覽器裡。
// 用途：斷線期間鎖被別的裝置拿走，或瀏覽器在還沒存好時被關掉，回來時可以逐頁選擇要不要套用。
// 這份資料只存在這台裝置；清除瀏覽器資料或使用無痕模式時會消失。
const key = (bookId) => "ms_drafts_" + bookId;

export function loadDrafts(bookId) {
  try { return JSON.parse(localStorage.getItem(key(bookId)) || "{}") || {}; } catch (e) { return {}; }
}
function store(bookId, all) {
  try {
    if (Object.keys(all).length) localStorage.setItem(key(bookId), JSON.stringify(all));
    else localStorage.removeItem(key(bookId));
  } catch (e) { /* 存不進去就算了，不影響正常編輯 */ }
}
export function putDraft(bookId, page, baseRev, seed) {
  const all = loadDrafts(bookId);
  all[page.id] = { title: page.title || "", text: page.text, date: page.date, place: page.place, mode: page.mode, seed,
    order: page.media.map((m) => m.id), baseRev, at: Date.now() };
  store(bookId, all);
}
export function removeDraft(bookId, pageId) {
  const all = loadDrafts(bookId);
  if (pageId in all) { delete all[pageId]; store(bookId, all); }
}
export const countDrafts = (bookId) => Object.keys(loadDrafts(bookId)).length;
