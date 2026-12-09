// 編輯時的各種操作：改文字、加頁刪頁、照片排序與移除、圖說、上傳檔案、日記選單。
import { h, toast, dialog, askText, confirmBox } from "../ui.js";
import { api } from "../api.js";
import { MAX_MEDIA } from "../layout.js";
import { uploadImage, uploadVideo, uploadPdf, uploadCover, isImage, isVideo, isPdf } from "../media.js";
import { removeDraft } from "../drafts.js";
import { archiveBook } from "../archive.js";
import { openShares } from "./sharing.js";
import { exportPdf } from "./print.js";
import { S, relayout, ensureLayout, cur } from "./state.js";
import { markDirty, flush } from "./save.js";
import { draftNotice, enterEdit, exitEdit, lostLock } from "./editlock.js";
import { snap, pushUndo } from "./undo.js";
import { render, renderBook } from "./view.js";

export function editPage(change, key, seed) {
  const p = cur(), top = S.undo[S.undo.length - 1], t = Date.now();
  if (key && top && top.type === "page" && top.pageId === p.id && top.key === key && t - top.at < 3000) top.at = t;
  else pushUndo({ type: "page", pageId: p.id, key, before: snap(p), at: t });
  change(p);
  relayout(p, seed);
  markDirty(p);
}
export function gone(e) { if (e && e.status === 423) { lostLock(); return true; } return false; }

export async function addPage() {
  if (!S.editing) return;
  await flush();
  if (!S || !S.editing) return;
  try {
    const r = await api("/api/books/" + S.book.id + "/pages", { method: "POST", json: { after: cur().id } });
    if (!S) return;
    S.pages.splice(S.cur + 1, 0, r.page);
    ensureLayout(r.page);
    S.cur += 1;
    pushUndo({ type: "pageAdd", pageId: r.page.id });
    render();
    S.el.text.focus({ preventScroll: true });
  } catch (e) { if (!gone(e)) toast("新增頁面失敗：" + e.message); }
}

export let delTimer = 0;
export function resetDelete() { clearTimeout(delTimer); delTimer = 0; if (S) S.el.del.textContent = "刪除這一頁"; }
export async function deletePage() {
  if (!delTimer) { S.el.del.textContent = "再按一次確認"; delTimer = setTimeout(resetDelete, 3500); return; }
  resetDelete();
  const p = cur(), index = S.cur;
  await flush();
  if (!S || !S.editing) return;
  try {
    await api("/api/pages/" + p.id, { method: "DELETE" });
    if (!S) return;
    removeDraft(S.book.id, p.id);
    S.pages.splice(index, 1);
    const entry = { type: "pageDelete", pageId: p.id, index };
    if (!S.pages.length) {
      const r = await api("/api/books/" + S.book.id + "/pages", { method: "POST", json: {} });
      S.pages.push(r.page); ensureLayout(r.page); entry.placeholder = r.page.id;
    }
    pushUndo(entry);
    S.cur = Math.min(index, S.pages.length - 1);
    render();
    toast("這一頁已移到垃圾桶。按「復原」可以馬上放回來。");
  } catch (e) { if (!gone(e)) toast("刪除失敗：" + e.message); }
}

export function moveFront(id) {
  const p = cur(), i = p.media.findIndex((m) => m.id === id);
  if (i <= 0) return;
  editPage((x) => x.media.unshift(x.media.splice(i, 1)[0]));
  render();
}
export function sortMedia(from, to) {
  const p = cur();
  if (from !== to && p.media[from]) editPage((x) => x.media.splice(to, 0, x.media.splice(from, 1)[0]));
  render();
}
export async function removeMedia(id) {
  const p = cur(), index = p.media.findIndex((m) => m.id === id);
  if (index < 0) return;
  try {
    await api("/api/media/" + id, { method: "DELETE" });
    if (!S) return;
    pushUndo({ type: "mediaRemove", pageId: p.id, index, media: p.media[index] });
    p.media = p.media.filter((m) => m.id !== id);
    relayout(p); markDirty(p); render();
  } catch (e) { if (!gone(e)) toast("移除失敗：" + e.message); }
}

export const capPending = new Map();
export async function sendCaption(m) {
  try { await api("/api/media/" + m.id, { method: "PATCH", json: { caption: m.caption } }); }
  catch (e) { if (!gone(e)) toast("圖說儲存失敗：" + e.message); }
}
export function flushCaptions() {
  for (const [id, c] of capPending) { clearTimeout(c.timer); capPending.delete(id); sendCaption(c.m); }
}
export function saveCaption(m, text) {
  if (!S.editing) return;
  const top = S.undo[S.undo.length - 1], t = Date.now();
  if (top && top.type === "caption" && top.id === m.id && t - top.at < 3000) top.at = t;
  else pushUndo({ type: "caption", id: m.id, before: m.caption || "", at: t });
  m.caption = text;
  if (capPending.has(m.id)) clearTimeout(capPending.get(m.id).timer);
  capPending.set(m.id, { m, timer: setTimeout(() => { capPending.delete(m.id); sendCaption(m); }, 700) });
}

// 在這一頁加一張連結卡片，連到另一本日記。卡片和照片影片一起排版。
export async function addLink() {
  if (!S.editing) return;
  const p = cur();
  if (p.media.length >= MAX_MEDIA) { toast("這一頁已經放滿 " + MAX_MEDIA + " 個了。"); return; }
  let books;
  try { books = (await api("/api/books")).books.filter((b) => b.id !== S.book.id); }
  catch (e) { toast("讀取日記清單失敗：" + e.message); return; }
  if (!books.length) { toast("目前只有這一本日記，先到書櫃新增另一本。"); return; }
  const r = await dialog({ title: "連結到另一本日記", body: "這一頁會多一張像小書的卡片，點了就打開那一本。",
    select: { label: "連到", options: books.map((b) => ({ value: b.id, label: b.title })) },
    buttons: [{ label: "取消", value: null }, { label: "加入", value: "ok", kind: "primary" }] });
  if (r.value !== "ok" || !r.choice || !S || !S.editing) return;
  await flush();
  if (!S || !S.editing) return;
  try {
    const res = await api("/api/pages/" + p.id + "/link", { method: "POST", json: { bookId: r.choice } });
    if (!S) return;
    p.media.push(res.media);
    pushUndo({ type: "mediaAdd", pageId: p.id, ids: [res.media.id] });
    relayout(p); markDirty(p); render();
  } catch (e) { if (!gone(e)) toast("加入失敗：" + e.message); }
}

export async function addFiles(list) {
  if (!S.editing) return;
  if (S.uploading) { toast("上一批還在處理，請等它完成。"); return; }
  let files = Array.from(list).filter((f) => isImage(f) || isVideo(f) || isPdf(f));
  const p = cur();
  const room = MAX_MEDIA - p.media.length, skipped = Math.max(0, files.length - room);
  files = files.slice(0, Math.max(room, 0));
  if (!files.length) { toast(skipped ? "這一頁已經放滿 " + MAX_MEDIA + " 個了。" : "請選擇照片、影片或 PDF。"); return; }
  await flush(); // 先把文字存好，確保頁面的版本是最新的
  if (!S || !S.editing) return;
  const errors = [], added = [];
  let silent = 0, plain = 0, wake = null;
  S.uploading = files.length;
  try { if (navigator.wakeLock && files.some(isVideo)) wake = await navigator.wakeLock.request("screen"); } catch (e) {}
  for (let i = 0; i < files.length; i++) {
    const f = files[i], tag = "（" + (i + 1) + " / " + files.length + "）";
    try {
      let m;
      if (isVideo(f)) {
        const r = await uploadVideo(p.id, f, (phase, x) => { if (S) S.el.info.textContent = phase + " " + Math.round(x * 100) + "% " + tag + "，請保持畫面開啟"; });
        m = r.media; if (r.silent) silent++;
      } else if (isPdf(f)) {
        S.el.info.textContent = "正在處理 PDF " + tag;
        const r = await uploadPdf(p.id, f);
        m = r.media; if (!r.drawn) plain++;
      } else {
        S.el.info.textContent = "正在上傳照片 " + tag;
        m = await uploadImage(p.id, f);
      }
      if (!S) return;
      p.media.push(m); added.push(m.id); relayout(p);
      if (cur() === p) renderBook();
    } catch (e) { errors.push((f.name || "檔案") + "：" + (e && e.message ? e.message : "失敗")); if (e && e.status === 423) lostLock(); }
    if (!S) return;
    S.uploading = files.length - i - 1;
    S.lastAct = Date.now(); // 上傳中不算閒置
    if (!S.editing) break;
  }
  try { if (wake) await wake.release(); } catch (e) {}
  S.uploading = 0;
  if (!S.editing) { if (errors.length) toast("上傳中斷：" + errors[errors.length - 1], 9000); return; }
  if (added.length) pushUndo({ type: "mediaAdd", pageId: p.id, ids: added });
  markDirty(p);
  render();
  const msgs = [];
  if (errors.length) msgs.push(errors.length + " 個沒有成功。" + errors.slice(0, 2).join("；"));
  if (plain) msgs.push(plain + " 個 PDF 的第一頁畫不出來（可能有密碼保護），封面改用檔名，檔案本身沒問題。");
  if (silent) msgs.push(silent + " 支影片的聲音無法處理，上傳後沒有聲音。");
  if (skipped) msgs.push("一頁最多 " + MAX_MEDIA + " 個，有 " + skipped + " 個沒有加入。");
  if (msgs.length) toast(msgs.join(" "), 9000);
}

export async function toggleEdit() {
  if (S.editing) { await exitEdit(); draftNotice(); }
  else await enterEdit();
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const i = h("input"); i.type = "file"; i.accept = accept;
    i.addEventListener("change", () => resolve(i.files[0] || null), { once: true });
    i.addEventListener("cancel", () => resolve(null), { once: true });
    i.click();
  });
}

export async function bookMenu() {
  const buttons = [{ label: "修改書名", value: "rename", kind: "primary" }, { label: "上傳封面照片", value: "cover" }];
  if (S.book.hasCover) buttons.push({ label: "移除封面，改回自動", value: "nocover" });
  buttons.push({ label: "分享", value: "share" }, { label: "匯出 PDF", value: "pdf" });
  buttons.push({ label: "完整封存（下載到這台裝置）", value: "archive" });
  buttons.push({ label: "刪除這本日記", value: "delete", kind: "danger" }, { label: "取消", value: null });
  const r = await dialog({ title: S.book.title, stack: true, buttons });
  if (!S) return;
  if (r.value === "share") return openShares();
  if (r.value === "pdf") {
    if (S.editing) { await flush(); if (!S) return; }
    return exportPdf();
  }
  if (r.value === "archive") {
    if (S.editing) { await flush(); if (!S) return; }
    return archiveBook(S.book.id, S.book.title);
  }
  if (r.value === "rename") {
    const title = await askText("修改書名", "書名", S.book.title);
    if (!title || !S) return;
    try { await api("/api/books/" + S.book.id, { method: "PATCH", json: { title } }); S.book.title = title; render(); }
    catch (e) { toast("修改失敗：" + e.message); }
  } else if (r.value === "cover") {
    const f = await pickFile("image/*");
    if (!f || !S) return;
    toast("正在上傳封面…");
    try { await uploadCover(S.book.id, f); if (S) S.book.hasCover = true; toast("封面已更新，回到書櫃就會看到。"); }
    catch (e) { toast("封面上傳失敗：" + e.message); }
  } else if (r.value === "nocover") {
    try { await api("/api/books/" + S.book.id + "/cover", { method: "DELETE" }); S.book.hasCover = false; toast("已改回自動選擇封面。"); }
    catch (e) { toast("移除失敗：" + e.message); }
  } else if (r.value === "delete") {
    if (!(await confirmBox("刪除「" + S.book.title + "」？", "整本日記會移到垃圾桶，30 天內可以救回。", "刪除", true))) return;
    try { await api("/api/books/" + S.book.id, { method: "DELETE" }); location.hash = "#/"; }
    catch (e) { toast("刪除失敗：" + e.message); }
  }
}
