// 編輯鎖定（進入／離開編輯、定時報到、閒置自動離開、鎖被拿走時的處理），
// 以及「留在這台裝置上還沒存到的修改」在重新進入編輯時怎麼接回來。
import { toast, dialog } from "../ui.js";
import { api } from "../api.js";
import { loadDrafts, removeDraft, countDrafts } from "../drafts.js";
import { S, seedOf, relayout, ensureLayout, cur } from "./state.js";
import { setStatus, markDirty, flush } from "./save.js";
import { render, renderBar, goTo } from "./view.js";
import { flushCaptions } from "./actions.js";
import { loadPlaces, closeOverview } from "./overview.js";

/* ---------- 編輯鎖定 ---------- */
// 一本日記同一時間只有一個畫面能編輯。進入編輯時向伺服器登記，之後每隔一小段時間報到一次；
// 斷線或關掉瀏覽器後不再報到，伺服器那邊的登記會自己過期。
export const lockUrl = () => "/api/books/" + S.book.id + "/lock";
export function notice(text) {
  const n = S.el.notice;
  n.hidden = !text;
  S.el.noticeText.textContent = text || "";
}
export function draftNotice() {
  if (!S || S.editing) return;
  const n = countDrafts(S.book.id);
  if (n && S.el.notice.hidden) notice("這台裝置上有 " + n + " 頁修改還沒存入。按「編輯」後可以逐頁選擇要不要套用。");
}
export function stopTimers() { clearInterval(S.beat); clearInterval(S.idleTimer); S.beat = S.idleTimer = 0; }
export function startTimers() {
  stopTimers();
  S.beat = setInterval(heartbeat, Math.max(1, S.lease / 3.75) * 1000);
  S.idleTimer = setInterval(checkIdle, Math.min(15, Math.max(1, S.idle / 4)) * 1000);
}
export async function heartbeat() {
  const me = S;
  if (!S || !S.editing) return;
  try { await api(lockUrl(), { method: "POST" }); }
  catch (e) { if (S === me && e.status === 423) lostLock(); } // 連不上就下次再試；回來時鎖還在就繼續
}
export function checkIdle() {
  if (S && S.editing && !S.uploading && Date.now() - S.lastAct > S.idle * 1000) exitEdit("idle");
}
export function applyBook(data, keepId) {
  S.book = data.book; S.pages = data.pages; S.pages.forEach(ensureLayout);
  const i = S.pages.findIndex((p) => p.id === keepId);
  S.cur = i >= 0 ? i : Math.max(0, Math.min(S.cur, S.pages.length - 1));
}
export async function reloadBook() {
  const me = S, at = cur() ? cur().id : null;
  const data = await api("/api/books/" + S.book.id);
  if (S !== me) return false;
  applyBook(data, at);
  return true;
}
export async function enterEdit() {
  if (!S || S.editing || S.entering) return;
  const me = S, id = S.book.id;
  S.entering = true;
  try {
    let r;
    try { r = await api(lockUrl(), { method: "POST" }); }
    catch (e) {
      if (S !== me) return;
      if (e.status === 423) { S.book.lockedByOther = true; notice("另一台裝置正在編輯這本日記，現在只能瀏覽。等對方完成後再按「編輯」。"); renderBar(); }
      else toast("無法進入編輯：" + e.message);
      return;
    }
    if (S !== me) { api("/api/books/" + id + "/lock", { method: "DELETE" }).catch(() => {}); return; }
    S.lease = r.lease; S.idle = r.idle;
    try { await reloadBook(); } // 先拿到最新內容再開始改
    catch (e) { api("/api/books/" + id + "/lock", { method: "DELETE" }).catch(() => {}); if (S === me) toast("無法進入編輯：" + e.message); return; }
    if (S !== me) { api("/api/books/" + id + "/lock", { method: "DELETE" }).catch(() => {}); return; }
    S.editing = true; S.undo = []; S.lastAct = Date.now();
    notice("");
    loadPlaces();
    startTimers();
    setStatus("idle");
    render();
    await reconcileDrafts();
  } finally { me.entering = false; }
}
export async function exitEdit(reason) {
  if (!S || !S.editing || S.leaving) return;
  const me = S;
  S.leaving = true;
  try {
    flushCaptions();
    await flush();
    if (S !== me || !S.editing) return;
    const unsaved = S.pages.some((p) => p._dirty);
    if (unsaved && reason !== "idle") { toast("目前連不上伺服器，還有內容沒存好。連上網路後再按「完成」。", 7000); return; }
    stopTimers(); clearTimeout(S.saveTimer);
    S.editing = false; S.undo = [];
    S.pages.forEach((p) => { p._dirty = false; });
    closeOverview();
    api(lockUrl(), { method: "DELETE" }).catch(() => {});
    if (reason === "idle") {
      const mins = Math.round(S.idle / 60);
      notice("超過 " + (mins >= 1 ? mins + " 分鐘" : S.idle + " 秒") + "沒有操作，已自動離開編輯模式，讓其他裝置可以編輯。" +
        (unsaved ? "有內容還沒存到伺服器，已留在這台裝置上，下次按「編輯」時可以選擇要不要套用。" : "內容都已儲存。"));
    }
    setStatus("idle");
    render();
    if (unsaved) { try { await reloadBook(); render(); } catch (e) {} }
  } finally { me.leaving = false; }
}
// 鎖被別的畫面拿走了（通常是這裡斷線太久）：改成只能瀏覽，沒存到的修改留在這台裝置上。
export function lostLock() {
  if (!S || !S.editing) return;
  stopTimers(); clearTimeout(S.saveTimer);
  S.editing = false; S.undo = [];
  S.pages.forEach((p) => { p._dirty = false; });
  closeOverview();
  S.book.lockedByOther = true;
  const n = countDrafts(S.book.id);
  notice("另一台裝置已經開始編輯這本日記，這裡改成只能瀏覽。" +
    (n ? "你有 " + n + " 頁修改還沒存入，已留在這台裝置上；等對方完成後按「編輯」，可以逐頁選擇要不要套用。" : "你的內容都已儲存。"));
  render();
  reloadBook().then((ok) => { if (ok) render(); }).catch(() => {});
}

/* ---------- 留在這台裝置上的修改 ---------- */
export const sameOrder = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
export function orderMedia(p, order) {
  const rank = new Map(order.map((id, i) => [id, i]));
  p.media = p.media.map((m, i) => ({ m, k: rank.has(m.id) ? rank.get(m.id) : order.length + i })).sort((a, b) => a.k - b.k).map((x) => x.m);
}
export function applySnap(p, d) {
  p.text = d.text; p.date = d.date; p.place = d.place; p.mode = d.mode;
  if (d.title != null) p.title = d.title; // 舊版留下的暫存沒有標題這一欄
  orderMedia(p, d.order || []);
  relayout(p, d.seed);
  markDirty(p);
}
export function draftSame(p, d) {
  const ids = p.media.map((m) => m.id), have = new Set(ids), want = (d.order || []).filter((id) => have.has(id));
  return p.text === d.text && p.date === d.date && p.place === d.place && p.mode === d.mode && (d.title == null || (p.title || "") === d.title) &&
    (d.seed == null || d.seed === seedOf(p)) && sameOrder(want, ids.filter((id) => want.includes(id))) ;
}
export const describe = (text, date, place, title) => (title ? "【" + title + "】\n" : "") + [date ? date.replace(/-/g, ".") : "", place].filter(Boolean).join(" · ") + (date || place ? "\n" : "") + (text || "（沒有文字）");
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("文字已複製。"); }
  catch (e) { toast("無法自動複製，請在視窗裡手動選取文字。"); }
}
export async function reconcileDrafts() {
  const me = S, id = S.book.id, all = loadDrafts(id);
  let applied = 0;
  for (const pid of Object.keys(all)) {
    const d = all[pid];
    if (S !== me || !S.editing) return;
    const i = S.pages.findIndex((x) => x.id === pid), p = S.pages[i];
    if (!p) {
      if ((d.text || "").trim()) {
        const r = await dialog({ title: "有一頁沒存到的修改，但那一頁已經不在這本日記裡", body: "那一頁可能被刪除或移到別本了。需要的話可以把你寫的文字複製起來。",
          blocks: [{ label: "你寫的文字", text: d.text }],
          buttons: [{ label: "丟掉", value: "drop" }, { label: "複製文字", value: "copy", kind: "primary" }] });
        if (r.value === "copy") await copyText(d.text);
      }
      removeDraft(id, pid); continue;
    }
    if (draftSame(p, d)) { removeDraft(id, pid); continue; }
    if (p.rev === d.baseRev) { applySnap(p, d); applied++; continue; } // 這一頁之後沒有人動過：直接接回去
    goTo(i);
    for (;;) {
      const sameText = p.text === d.text;
      const r = await dialog({ title: "第 " + (i + 1) + " 頁：你有沒存到的修改，但這一頁之後又被改過",
        body: "要用哪一份？" + (sameText ? "（兩份的文字相同，差別在日期、地點、照片順序或排法。）" : ""),
        blocks: [{ label: "目前的版本", text: describe(p.text, p.date, p.place, p.title) }, { label: "你沒存到的版本", text: describe(d.text, d.date, d.place, d.title) }],
        stack: true,
        buttons: [{ label: "套用我沒存到的版本", value: "mine", kind: "primary" }, { label: "保留目前的版本", value: "theirs" },
          { label: "複製我寫的文字", value: "copy" }, { label: "先不決定，離開編輯", value: null }] });
      if (S !== me || !S.editing) return;
      if (r.value === "copy") { await copyText(d.text); continue; }
      if (r.value === "mine") { applySnap(p, d); render(); }
      else if (r.value === "theirs") removeDraft(id, pid);
      else { toast("還沒決定的修改仍留在這台裝置上。"); await exitEdit(); draftNotice(); return; }
      break;
    }
  }
  if (S !== me) return;
  if (applied) { render(); toast("已把上次沒存到的 " + applied + " 頁修改接回來。"); }
}
