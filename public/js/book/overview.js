// 搜尋這一本、頁面總覽（跳頁、調整順序、把一頁移到另一本）。
import { $, h, btn, toast, dialog, overlays } from "../ui.js";
import { api } from "../api.js";
import { renderPage } from "../render.js";
import { removeDraft } from "../drafts.js";
import { enableDragSort } from "../dragsort.js";
import { searchBox } from "../search.js";
import { S, ensureLayout, cur } from "./state.js";
import { setStatus, flush } from "./save.js";
import { heartbeat } from "./editlock.js";
import { pushUndo, saveOrder } from "./undo.js";
import { render, goTo } from "./view.js";
import { gone } from "./actions.js";
import { pausePageVideos } from "./viewer.js";

/* ---------- 搜尋這一本 ---------- */
export function openFind() {
  pausePageVideos();
  const wrap = $("overview");
  wrap.textContent = "";
  const card = h("div", "ov-card find-card");
  const head = h("div", "ov-head");
  head.appendChild(h("h2", "", "搜尋這本日記"));
  head.appendChild(btn("btn ghost", "關閉", closeOverview));
  const box = searchBox({ bookId: S.book.id, placeholder: "文字、地點、日期",
    onPick: (r) => { closeOverview(); const i = S.pages.findIndex((p) => p.id === r.pageId); if (i >= 0) goTo(i); else toast("那一頁已經不在這本日記裡。"); } });
  card.append(head, box.el);
  wrap.appendChild(card);
  if (wrap.hidden) overlays.opened(closeOverview);
  wrap.hidden = false;
  wrap.onclick = (ev) => { if (ev.target === wrap) closeOverview(); };
  box.input.focus();
}
// 用過的地點，填地點時可以直接選。
export async function loadPlaces() {
  try {
    const r = await api("/api/places");
    if (!S) return;
    S.el.placeList.textContent = "";
    r.places.forEach((p) => { const o = h("option"); o.value = p; S.el.placeList.appendChild(o); });
  } catch (e) { /* 沒有也不影響編輯 */ }
}

/* ---------- 頁面總覽：跳頁、調整順序、移到另一本 ---------- */
export function closeOverview() { if (!$("overview").hidden) overlays.closed(closeOverview); $("overview").hidden = true; $("overview").textContent = ""; }
export function openOverview() {
  pausePageVideos();
  const wrap = $("overview");
  wrap.textContent = "";
  const card = h("div", "ov-card");
  const head = h("div", "ov-head");
  head.appendChild(h("h2", "", "頁面總覽"));
  head.appendChild(h("span", "soft small", S.editing ? "點一頁跳過去；拖曳（手機長按後拖）或用箭頭調整順序" : "點一頁跳過去。要調整順序請先按「編輯」"));
  head.appendChild(btn("btn ghost", "關閉", closeOverview));
  const grid = h("div", "ov-grid");
  S.pages.forEach((p, i) => {
    const item = h("div", "ov-item" + (i === S.cur ? " here" : ""));
    const mini = btn("ov-mini", null, () => { closeOverview(); goTo(i); });
    mini.setAttribute("aria-label", "跳到第 " + (i + 1) + " 頁");
    mini.appendChild(renderPage(p, { book: S.book, index: i, prev: i > 0 ? S.pages[i - 1] : null, editing: false, current: false,
      onOpen() {}, onReadMore() {}, onCaption() {} }));
    item.appendChild(mini);
    item.appendChild(h("div", "ov-label", "第 " + (i + 1) + " 頁" + (p.title ? "：" + p.title : "") + (p.date ? " · " + p.date.slice(5).replace("-", ".") : "") + (p.place ? " · " + p.place : "")));
    if (S.editing) {
      const tools = h("div", "ov-tools");
      const left = btn("btn ghost", "◀", () => movePageTo(i, i - 1)); left.disabled = i === 0; left.setAttribute("aria-label", "往前移一頁");
      const right = btn("btn ghost", "▶", () => movePageTo(i, i + 1)); right.disabled = i === S.pages.length - 1; right.setAttribute("aria-label", "往後移一頁");
      const other = btn("btn ghost", "移到另一本", () => moveToBook(i));
      tools.append(left, right, other);
      item.appendChild(tools);
    }
    grid.appendChild(item);
  });
  if (S.editing) enableDragSort(grid, { item: ".ov-item", ignore: ".ov-tools", enabled: () => !!S && S.editing,
    onSort: (from, to) => { if (from === to) openOverview(); else movePageTo(from, to); } });
  card.append(head, grid);
  wrap.appendChild(card);
  if (wrap.hidden) overlays.opened(closeOverview);
  wrap.hidden = false;
  wrap.onclick = (ev) => { if (ev.target === wrap) closeOverview(); };
}
export async function movePageTo(from, to) {
  if (to < 0 || to >= S.pages.length || from === to) return;
  await flush();
  if (!S || !S.editing) return;
  const here = cur(), before = S.pages.slice();
  S.pages.splice(to, 0, S.pages.splice(from, 1)[0]);
  S.cur = S.pages.indexOf(here);
  render(); openOverview();
  try { await saveOrder(); pushUndo({ type: "order", before: before.map((p) => p.id) }); setStatus("saved"); }
  catch (e) { if (!S) return; if (gone(e)) return; S.pages = before; S.cur = S.pages.indexOf(here); render(); openOverview(); toast("順序沒有存成功：" + e.message); }
}
export async function moveToBook(i) {
  const p = S.pages[i];
  let books;
  try { books = (await api("/api/books")).books.filter((b) => b.id !== S.book.id); } catch (e) { toast("讀取書櫃失敗：" + e.message); return; }
  if (!books.length) { toast("目前只有這一本日記，先到書櫃新增另一本。"); return; }
  if (books.every((b) => b.locked)) { toast("其他日記都有另一台裝置正在編輯，現在不能移過去。"); return; }
  const r = await dialog({ title: "把第 " + (i + 1) + " 頁移到另一本", body: "這一頁和上面的照片、影片會移到那一本的最後面。正在被另一台裝置編輯的日記不能選。",
    select: { label: "移到", options: books.filter((b) => !b.locked).concat(books.filter((b) => b.locked))
      .map((b) => ({ value: b.id, label: b.title + (b.locked ? "（另一台裝置編輯中）" : ""), disabled: b.locked })) },
    buttons: [{ label: "取消", value: null }, { label: "移過去", value: "ok", kind: "primary" }] });
  if (r.value !== "ok" || !r.choice || !S) return;
  await flush();
  if (!S || !S.editing) return;
  try {
    await api("/api/pages/" + p.id + "/move", { method: "POST", json: { bookId: r.choice } });
    if (!S) return;
    removeDraft(S.book.id, p.id);
    S.pages.splice(i, 1);
    const entry = { type: "moveOut", pageId: p.id, index: i };
    if (!S.pages.length) { const n = await api("/api/books/" + S.book.id + "/pages", { method: "POST", json: {} }); S.pages.push(n.page); ensureLayout(n.page); entry.placeholder = n.page.id; }
    pushUndo(entry);
    S.cur = Math.min(S.cur, S.pages.length - 1);
    render(); openOverview();
    toast("已移過去。按「復原」可以移回來。");
  } catch (e) {
    if (e.status === 423) { toast("移不過去：那一本正有另一台裝置在編輯。"); heartbeat(); }
    else toast("移動失敗：" + e.message);
  }
}
