// 一本日記的進入點：打開、關閉，以及鍵盤、切換分頁、離開頁面時的處理。
// 其餘功能分別在 book/ 資料夾裡，各檔案開頭有一句話說明它負責什麼；總覽見 docs/01-架構總覽.md。
import { $, h, overlays } from "./ui.js";
import { api } from "./api.js";
import { S, ensureLayout, setS } from "./book/state.js";
import { flush, hasUnsaved } from "./book/save.js";
import { lockUrl, draftNotice, stopTimers, heartbeat, reloadBook, enterEdit } from "./book/editlock.js";
import { undo } from "./book/undo.js";
import { render, goTo, build } from "./book/view.js";
import { flushCaptions } from "./book/actions.js";
import { lb, closeLightbox, stepLb, closeReader } from "./book/viewer.js";
import { closeOverview } from "./book/overview.js";

// 從別的裝置或分頁切回來時，沒有未儲存的內容就重新載入，看到最新的版本。
export async function refresh() {
  if (!S || document.visibilityState !== "visible") return;
  if (S.editing) { heartbeat(); return; } // 編輯中：馬上報到一次，確認鎖還在
  if (S.entering) return;
  const me = S;
  try { if (await reloadBook() && S === me && !S.editing) render(); } catch (e) { /* 下次再試 */ }
}

export function onKey(ev) {
  if (!S) return;
  if (lb.open) {
    // 正在輸入圖說時，左右鍵是移動游標，不是換張
    const typing = document.activeElement && document.activeElement.classList.contains("lb-cap-input");
    if (ev.key === "Escape") closeLightbox(); else if (!typing && ev.key === "ArrowLeft") stepLb(-1); else if (!typing && ev.key === "ArrowRight") stepLb(1);
    return;
  }
  if (!$("reader").hidden) { if (ev.key === "Escape") closeReader(); return; }
  if (!$("dialog").hidden) return;
  const inField = () => { const a = document.activeElement; return !!a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable); };
  if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "z" && S.editing && !inField()) { ev.preventDefault(); undo(); return; }
  if (!$("overview").hidden) { if (ev.key === "Escape") closeOverview(); return; }
  const tag = (document.activeElement && document.activeElement.tagName) || "";
  if (tag === "INPUT" || tag === "TEXTAREA" || (document.activeElement && document.activeElement.isContentEditable)) return;
  if (ev.key === "ArrowLeft") goTo(S.cur - 1); else if (ev.key === "ArrowRight") goTo(S.cur + 1);
}
export function onUnload(ev) {
  if (!hasUnsaved()) return;
  flushCaptions();
  flush({ keepalive: true });
  ev.preventDefault(); ev.returnValue = "";
}
// 真的離開頁面時把鎖還回去，別的裝置不用等它過期。
export function onPageHide() {
  if (S && S.editing) { try { api(lockUrl(), { method: "DELETE", keepalive: true }).catch(() => {}); } catch (e) {} }
}
export function onActivity() { if (S) S.lastAct = Date.now(); }

export let wired = false;
export function wireGlobal() {
  if (wired) return;
  wired = true;
  document.addEventListener("keydown", onKey);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("beforeunload", onUnload);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("online", () => { if (S && S.editing) { heartbeat(); flush(); } });
  ["pointerdown", "keydown", "input", "touchstart"].forEach((t) => document.addEventListener(t, onActivity, { capture: true, passive: true }));
  $("lb-close").addEventListener("click", closeLightbox);
  $("lb-prev").addEventListener("click", () => stepLb(-1));
  $("lb-next").addEventListener("click", () => stepLb(1));
  let lx = 0, ly = 0;
  $("lb-stage").addEventListener("touchstart", (ev) => { lx = ev.touches[0].clientX; ly = ev.touches[0].clientY; }, { passive: true });
  $("lb-stage").addEventListener("touchend", (ev) => {
    const t = ev.changedTouches[0], dx = t.clientX - lx, dy = t.clientY - ly;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) stepLb(dx < 0 ? 1 : -1);
  }, { passive: true });
  $("rd-close").addEventListener("click", closeReader);
  $("reader").addEventListener("click", (ev) => { if (ev.target === $("reader")) closeReader(); });
}

export async function openBook(root, id, startEditing, pageId) {
  wireGlobal();
  root.textContent = "";
  root.appendChild(h("p", "soft center", "載入中…"));
  let data;
  try { data = await api("/api/books/" + id); }
  catch (e) {
    root.textContent = "";
    root.appendChild(h("p", "msg err", e.status === 404 ? "找不到這本日記，可能已經被刪除。" : "讀取失敗：" + e.message));
    const back = h("a", "btn ghost", "← 回書櫃"); back.href = "#/"; root.appendChild(back);
    return;
  }
  if (!data.pages.length) {
    // 一本沒有任何頁面的日記（例如最後一頁被永久清除）：補一頁空白的。這需要短暫取得編輯權。
    try {
      await api("/api/books/" + id + "/lock", { method: "POST" });
      data.pages.push((await api("/api/books/" + id + "/pages", { method: "POST", json: {} })).page);
      await api("/api/books/" + id + "/lock", { method: "DELETE" });
    } catch (e) {
      root.textContent = "";
      root.appendChild(h("p", "msg err", e.status === 423 ? "另一台裝置正在編輯這本日記，請稍後再打開。" : "讀取失敗：" + e.message));
      const back = h("a", "btn ghost", "← 回書櫃"); back.href = "#/"; root.appendChild(back);
      return;
    }
  }
  setS({ book: data.book, pages: data.pages, cur: 0, editing: false, entering: false, leaving: false, undoing: false, undo: [],
    lease: 75, idle: 600, lastAct: Date.now(), beat: 0, idleTimer: 0, saveTimer: 0, flushing: null, again: false, uploading: 0, el: null });
  S.pages.forEach(ensureLayout);
  if (pageId) S.cur = Math.max(0, S.pages.findIndex((p) => p.id === pageId));
  S.el = build(root);
  render();
  if (startEditing) await enterEdit();
  draftNotice();
}

// 離開這本日記前呼叫：把還沒存的內容存好。
export async function closeBook() {
  if (!S) return;
  overlays.forget(); // 整個日記畫面要收掉了：不要再去動瀏覽紀錄
  closeLightbox(); closeReader(); closeOverview();
  const me = S;
  if (S.editing) {
    flushCaptions();
    try { await flush(); } catch (e) {}
    stopTimers();
    api("/api/books/" + me.book.id + "/lock", { method: "DELETE" }).catch(() => {});
    me.editing = false;
  }
  clearTimeout(me.saveTimer);
  if (S === me) setS(null);
}
