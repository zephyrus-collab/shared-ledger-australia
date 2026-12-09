// 復原上一步。每個可復原的動作在發生時記一筆（pushUndo），復原時依種類反向操作。
import { $, toast } from "../ui.js";
import { api } from "../api.js";
import { removeDraft } from "../drafts.js";
import { MAX_UNDO, S, seedOf, relayout, cur } from "./state.js";
import { markDirty, flush } from "./save.js";
import { heartbeat, reloadBook, lostLock, applySnap } from "./editlock.js";
import { render, renderBar } from "./view.js";
import { flushCaptions } from "./actions.js";
import { openOverview } from "./overview.js";

/* ---------- 復原（只在這一次編輯期間有效，最多 20 步） ---------- */
export const snap = (p) => ({ title: p.title || "", text: p.text, date: p.date, place: p.place, mode: p.mode, seed: seedOf(p), order: p.media.map((m) => m.id) });
export function pushUndo(entry) {
  S.undo.push(entry);
  if (S.undo.length > MAX_UNDO) S.undo.shift();
  if (S.el) S.el.undo.disabled = false;
}
export function findMedia(id) { for (const p of S.pages) { const m = p.media.find((x) => x.id === id); if (m) return m; } return null; }
export const isBlank = (p) => !p.text && !p.media.length;
export async function saveOrder() { await api("/api/books/" + S.book.id + "/order", { method: "PATCH", json: { pageIds: S.pages.map((p) => p.id) } }); }
// 把救回來或移回來的那一頁放回原本的位置。
export async function putBack(pageId, index, placeholderId) {
  await reloadBook();
  const ph = placeholderId && S.pages.find((p) => p.id === placeholderId);
  if (ph && isBlank(ph) && S.pages.length > 1) { await api("/api/pages/" + ph.id, { method: "DELETE" }); removeDraft(S.book.id, ph.id); S.pages = S.pages.filter((p) => p !== ph); }
  const i = S.pages.findIndex((p) => p.id === pageId);
  if (i >= 0) { S.pages.splice(Math.min(index, S.pages.length - 1), 0, S.pages.splice(i, 1)[0]); await saveOrder(); S.cur = S.pages.findIndex((p) => p.id === pageId); }
}
export const UNDO_LABEL = { page: "這一頁的修改", caption: "圖說", mediaRemove: "移除的照片或影片", mediaAdd: "剛加入的照片或影片", pageDelete: "刪除的頁面", pageAdd: "新增的頁面", order: "頁面順序", moveOut: "移到另一本的頁面" };
export async function undo() {
  if (!S || !S.editing || S.undoing) return;
  if (S.uploading) { toast("上傳完成後才能復原。"); return; }
  const e = S.undo.pop();
  if (!e) return;
  const me = S;
  S.undoing = true;
  try {
    flushCaptions();
    await flush();
    if (S !== me || !S.editing) return;
    const page = e.pageId ? S.pages.find((p) => p.id === e.pageId) : null;
    if (e.type === "page") {
      if (!page) { toast("那一頁已經不在這本日記裡，無法復原那一步。"); return; }
      applySnap(page, e.before); S.cur = S.pages.indexOf(page);
    } else if (e.type === "caption") {
      const m = findMedia(e.id);
      if (m) { m.caption = e.before; await api("/api/media/" + e.id, { method: "PATCH", json: { caption: e.before } }); }
    } else if (e.type === "mediaRemove") {
      if (!page) { toast("那一頁已經不在這本日記裡，無法復原那一步。"); return; }
      await api("/api/trash/media/" + e.media.id, { method: "POST" });
      page.media.splice(Math.min(e.index, page.media.length), 0, e.media);
      relayout(page); markDirty(page); S.cur = S.pages.indexOf(page);
    } else if (e.type === "mediaAdd") {
      for (const id of e.ids) { try { await api("/api/media/" + id, { method: "DELETE" }); } catch (err) { if (err.status !== 404) throw err; } }
      if (page) { page.media = page.media.filter((m) => !e.ids.includes(m.id)); relayout(page); markDirty(page); S.cur = S.pages.indexOf(page); }
    } else if (e.type === "pageDelete") {
      await api("/api/trash/page/" + e.pageId, { method: "POST" });
      await putBack(e.pageId, e.index, e.placeholder);
    } else if (e.type === "pageAdd") {
      if (page && S.pages.length > 1) {
        await api("/api/pages/" + page.id, { method: "DELETE" }); removeDraft(S.book.id, page.id);
        S.pages.splice(S.pages.indexOf(page), 1); S.cur = Math.min(S.cur, S.pages.length - 1);
      }
    } else if (e.type === "order") {
      const rank = new Map(e.before.map((id, i) => [id, i])), here = cur();
      S.pages.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 1e9) - (rank.has(b.id) ? rank.get(b.id) : 1e9));
      S.cur = S.pages.indexOf(here);
      await saveOrder();
    } else if (e.type === "moveOut") {
      await api("/api/pages/" + e.pageId + "/move", { method: "POST", json: { bookId: S.book.id } });
      await putBack(e.pageId, e.index, e.placeholder);
    }
    if (S !== me) return;
    render();
    if (!$("overview").hidden) openOverview();
    toast("已復原：" + UNDO_LABEL[e.type]);
  } catch (err) {
    if (S !== me) return;
    if (err.status === 423 && e.type === "moveOut") { S.undo.push(e); toast("現在移不回來：那一本正有另一台裝置在編輯。"); heartbeat(); }
    else if (err.status === 423) lostLock();
    else { S.undo.push(e); toast("復原失敗：" + err.message); }
  } finally { me.undoing = false; if (S === me) renderBar(); }
}
