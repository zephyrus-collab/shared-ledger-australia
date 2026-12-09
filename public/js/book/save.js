// 自動儲存：改過的頁面標記起來，停手約一秒後存到伺服器；存不成功會顯示離線並每 5 秒重試。
import { dialog } from "../ui.js";
import { api, ApiError } from "../api.js";
import { putDraft, removeDraft } from "../drafts.js";
import { S, seedOf, ensureLayout } from "./state.js";
import { lostLock } from "./editlock.js";
import { render } from "./view.js";

/* ---------- 儲存 ---------- */
export function setStatus(kind) {
  const el = S && S.el.status;
  if (!el) return;
  const map = { saved: "已儲存", saving: "儲存中…", offline: "離線，尚未儲存", idle: "", locked: "另一台裝置編輯中" };
  el.textContent = map[kind]; el.dataset.kind = kind;
}
export function markDirty(p) {
  p._dirty = true;
  putDraft(S.book.id, p, p.rev, seedOf(p)); // 同時記在這台裝置上，存進伺服器後才拿掉
  setStatus("saving");
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(flush, 900);
}
export async function savePage(p, opts = {}) {
  p._dirty = false;
  const bookId = S.book.id;
  const body = { rev: p.rev, title: p.title || "", date: p.date, place: p.place, text: p.text, mode: p.mode, layout: p.layout, mediaOrder: p.media.map((m) => m.id) };
  if (opts.force) body.force = true;
  try {
    const r = await api("/api/pages/" + p.id, { method: "PATCH", json: body, keepalive: !!opts.keepalive });
    p.rev = r.page.rev;
    if (p._dirty) { if (S && S.book.id === bookId) putDraft(bookId, p, p.rev, seedOf(p)); }
    else removeDraft(bookId, p.id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 423) { lostLock(); throw e; }
    if (e instanceof ApiError && e.status === 404) { removeDraft(bookId, p.id); return; } // 這一頁已經不存在了
    if (e instanceof ApiError && e.status === 409 && e.data.page) return resolveConflict(p, e.data.page);
    p._dirty = true;
    throw e;
  }
}
export async function resolveConflict(p, theirs) {
  const me = S;
  const r = await dialog({
    title: "這一頁在另一台裝置被修改過",
    body: "要保留哪一份？另一份的改動會被蓋掉。",
    buttons: [{ label: "用另一台的版本", value: "theirs" }, { label: "保留我現在的", value: "mine", kind: "primary" }],
  });
  if (S !== me || !S.editing) return;
  if (r.value === "mine") { p.rev = theirs.rev; return savePage(p, { force: true }); }
  Object.assign(p, theirs, { _dirty: false });
  removeDraft(S.book.id, p.id);
  ensureLayout(p);
  render();
}
export async function flush(opts = {}) {
  if (!S || !S.editing) return;
  const me = S;
  clearTimeout(S.saveTimer);
  if (S.flushing) { S.again = true; return S.flushing; } // 已經在存了：請它存完再看一次
  const run = (async () => {
    let failed = false;
    do {
      me.again = false;
      for (const p of me.pages.filter((x) => x._dirty)) {
        try { await savePage(p, opts); } catch (e) { failed = true; }
        if (S !== me || !me.editing) return true;
      }
    } while (!failed && (me.again || me.pages.some((x) => x._dirty)));
    return failed;
  })();
  S.flushing = run;
  const failed = await run;
  if (me.flushing === run) me.flushing = null;
  if (S !== me || !S.editing) return;
  if (failed) { setStatus("offline"); S.saveTimer = setTimeout(flush, 5000); }
  else setStatus("saved");
}
export const hasUnsaved = () => !!S && S.editing && (S.pages.some((p) => p._dirty) || !!S.flushing || S.uploading > 0);
