// 畫面：把狀態畫出來（書頁、編輯面板、上方工具列），以及建立整個日記畫面的元件。
import { h, btn } from "../ui.js";
import { mediaUrl } from "../api.js";
import { FEATURED, MOSAIC_MAX } from "../layout.js";
import { renderPage, fillerPage, linkFace } from "../render.js";
import { fmtDuration } from "../media.js";
import { enableDragSort } from "../dragsort.js";
import { MAX_TEXT, S, seedOf, cur } from "./state.js";
import { setStatus } from "./save.js";
import { undo } from "./undo.js";
import { editPage, addPage, resetDelete, deletePage, moveFront, sortMedia, removeMedia, saveCaption, addFiles, addLink, toggleEdit, bookMenu } from "./actions.js";
import { openLightbox, openReader, openLinked } from "./viewer.js";
import { openFind, loadPlaces, openOverview } from "./overview.js";
import { pdfShareControls } from "./sharing.js";

/* ---------- 畫面 ---------- */

export function render() { renderBook(); renderPanel(); renderBar(); }

export function renderBook() {
  const wrap = S.el.pages;
  // 正在播放的影片不要因為重畫而中斷：只有在翻頁或內容改變時才會走到這裡。
  wrap.querySelectorAll("video").forEach((v) => { try { v.pause(); } catch (e) {} });
  const start = S.cur - (S.cur % 2);
  const frag = document.createDocumentFragment();
  const mk = (i) => renderPage(S.pages[i], {
    book: S.book, index: i, prev: i > 0 ? S.pages[i - 1] : null, editing: S.editing, current: i === S.cur,
    onOpen: (mi) => openLightbox(i, mi), onReadMore: () => openReader(i), onCaption: saveCaption, onLink: openLinked,
  });
  frag.appendChild(mk(start));
  frag.appendChild(start + 1 < S.pages.length ? mk(start + 1) : fillerPage(S.editing ? addPage : null));
  wrap.textContent = "";
  wrap.appendChild(frag);
  S.el.root.classList.toggle("editing", S.editing);
}

export function renderBar() {
  const n = S.pages.length;
  S.el.title.textContent = S.book.title;
  S.el.where.textContent = "第 " + (S.cur + 1) + " / " + n + " 頁";
  S.el.prev.disabled = S.cur === 0;
  S.el.next.disabled = S.cur === n - 1;
  S.el.edit.textContent = S.editing ? "完成" : "編輯";
  S.el.edit.className = "btn " + (S.editing ? "primary" : "ghost");
  S.el.add.hidden = !S.editing;
  S.el.undo.hidden = !S.editing;
  S.el.undo.disabled = !S.editing || !S.undo.length;
  if (!S.editing) setStatus(S.book.lockedByOther ? "locked" : "idle");
}

export function renderPanel() {
  const P = S.el.panel;
  P.hidden = !S.editing;
  if (!S.editing) return;
  const p = cur();
  S.el.pLabel.textContent = "第 " + (S.cur + 1) + " 頁";
  S.el.pTotal.textContent = "共 " + S.pages.length + " 頁";
  if (S.el.pageTitle.value !== (p.title || "")) S.el.pageTitle.value = p.title || "";
  if (S.el.date.value !== p.date) S.el.date.value = p.date;
  if (S.el.place.value !== p.place) S.el.place.value = p.place;
  if (S.el.text.value !== p.text) S.el.text.value = p.text;
  S.el.count.textContent = p.text.length + " / " + MAX_TEXT;
  resetDelete();
  const over = p.media.length > 4, mosaicOn = p.mode === "mosaic" && p.media.length >= 2;
  S.el.thumbs.textContent = "";
  p.media.forEach((m, idx) => {
    const t = h("div", "thumb" + (over && !mosaicOn && idx < FEATURED ? " star" : ""));
    t.setAttribute("role", "button"); t.tabIndex = 0;
    t.setAttribute("aria-label", "把第 " + (idx + 1) + " 個移到最前面");
    const im = m.kind === "link" ? linkFace(m, "t") : h("img");
    if (m.kind !== "link") { im.src = mediaUrl(m.id, "t"); im.alt = ""; im.loading = "lazy"; }
    t.appendChild(im);
    if (m.kind === "video") t.appendChild(h("span", "vmark", "▶ " + fmtDuration(m.duration)));
    if (m.kind === "pdf") t.appendChild(h("span", "vmark", "PDF"));
    if (m.kind === "link") t.appendChild(h("span", "vmark", "連結"));
    im.draggable = false; t.dataset.id = m.id;
    t.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); moveFront(m.id); } });
    const x = btn("x", "×", (ev) => { ev.stopPropagation(); removeMedia(m.id); });
    x.setAttribute("aria-label", "移除第 " + (idx + 1) + " 個" + (m.kind === "video" ? "影片" : m.kind === "pdf" ? " PDF" : m.kind === "link" ? "連結卡片" : "照片"));
    t.appendChild(x);
    S.el.thumbs.appendChild(t);
  });
  S.el.tip.hidden = p.media.length < 2;
  S.el.tip.textContent = (over && !mosaicOn ? "超過 4 個時，前 3 個是精選大圖，其餘收進照片堆。" : "") + "點縮圖可以把它移到最前面；按住拖曳可以調整順序（手機要長按到縮圖浮起來再拖）。";
  S.el.seg.hidden = p.media.length < 2;
  pdfShareControls(S.el.pdfShare);
  S.el.segFeature.setAttribute("aria-pressed", String(!mosaicOn));
  S.el.segMosaic.setAttribute("aria-pressed", String(mosaicOn));
  const vids = p.media.filter((m) => m.kind === "video").length, docs = p.media.filter((m) => m.kind === "pdf").length, pics = p.media.length - vids - docs;
  if (!S.uploading) S.el.info.textContent = "這一頁有 " + pics + " 張照片、" + vids + " 支影片" + (docs ? "、" + docs + " 個 PDF" : "") +
    (mosaicOn ? (p.media.length > MOSAIC_MAX ? "，頁面上顯示前 " + MOSAIC_MAX + " 個" : "") : (over ? "，其中 " + (p.media.length - FEATURED) + " 個在照片堆" : ""));
}

/* ---------- 操作 ---------- */
export function goTo(i) {
  i = Math.max(0, Math.min(S.pages.length - 1, i));
  if (i === S.cur) return;
  const same = (i - (i % 2)) === (S.cur - (S.cur % 2));
  S.cur = i;
  if (same) {
    S.el.pages.querySelectorAll(".page").forEach((el) => el.classList.toggle("current", el.dataset.index === String(i)));
    renderPanel(); renderBar();
  } else render();
}

// key 相同、間隔很短的連續修改（例如連續打字）算成同一步復原。
/* ---------- 建立畫面 ---------- */
export function build(root) {
  root.textContent = "";
  const el = { root: h("div", "bookview") };
  const bar = h("div", "bar");
  const back = h("a", "btn ghost", "← 書櫃"); back.href = "#/";
  el.title = h("h1", "bar-title");
  el.status = h("span", "save-status"); el.status.setAttribute("aria-live", "polite");
  el.menu = btn("btn ghost", "⋯", bookMenu); el.menu.setAttribute("aria-label", "這本日記的選項");
  el.edit = btn("btn ghost", "編輯", toggleEdit);
  el.overview = btn("btn ghost", "頁面總覽", openOverview);
  el.find = btn("btn ghost", "搜尋", openFind); el.find.setAttribute("aria-label", "搜尋這本日記");
  el.undo = btn("btn ghost", "↶ 復原", undo); el.undo.title = "復原上一步（Ctrl+Z）"; el.undo.hidden = true;
  bar.append(back, el.title, el.status, el.undo, el.find, el.overview, el.menu, el.edit);
  el.notice = h("div", "notice"); el.notice.setAttribute("role", "status"); el.notice.hidden = true;
  el.noticeText = h("span");
  el.notice.append(el.noticeText, btn("btn ghost", "知道了", () => { el.notice.hidden = true; }));

  const work = h("div", "work");
  const P = (el.panel = h("aside", "panel"));
  P.setAttribute("aria-label", "編輯這一頁");
  const hd = h("h2"); el.pLabel = h("span"); el.pTotal = h("small"); hd.append(el.pLabel, el.pTotal);
  const fh = h("label", "field"); fh.appendChild(h("span", "", "這一頁的標題（可以不寫）"));
  el.pageTitle = h("input"); el.pageTitle.type = "text"; el.pageTitle.id = "f-title"; el.pageTitle.maxLength = 30; el.pageTitle.placeholder = "例如：嵐山竹林"; fh.appendChild(el.pageTitle);
  const row = h("div", "row");
  const fd = h("label", "field"); fd.appendChild(h("span", "", "這一頁的日期"));
  el.date = h("input"); el.date.type = "date"; el.date.id = "f-date"; fd.appendChild(el.date);
  const fp = h("label", "field"); fp.appendChild(h("span", "", "這一頁的地點"));
  el.place = h("input"); el.place.type = "text"; el.place.id = "f-place"; el.place.maxLength = 30; el.place.placeholder = "例如：嵐山"; fp.appendChild(el.place);
  el.placeList = h("datalist"); el.placeList.id = "place-list"; el.place.setAttribute("list", "place-list"); fp.appendChild(el.placeList);
  row.append(fd, fp);
  const ft = h("label", "field"); ft.appendChild(h("span", "", "這一頁的文字"));
  el.text = h("textarea"); el.text.id = "f-text"; el.text.maxLength = MAX_TEXT; el.text.placeholder = "這一頁想寫什麼…"; ft.appendChild(el.text);
  el.count = h("div", "count");
  // 主要的按鈕只接受照片和影片：Android 手機會因此打開系統的「照片選擇器」，裡面可以直接選 Google 相簿。
  // （只要可選的類型裡混了 PDF，Android 就會改用一般的檔案選擇器，看不到 Google 相簿。）
  // PDF 和拍照放在旁邊另一個小按鈕，選擇畫面和以前一樣（相機、檔案）。
  const fb = h("label", "filebtn", "加入照片或影片");
  el.files = h("input"); el.files.type = "file"; el.files.id = "f-files"; el.files.accept = "image/*,video/*"; el.files.multiple = true; fb.appendChild(el.files);
  const fo = h("label", "filebtn other", "PDF、拍照或其他檔案");
  el.other = h("input"); el.other.type = "file"; el.other.id = "f-other"; el.other.accept = "image/*,video/*,application/pdf,.pdf"; el.other.multiple = true; fo.appendChild(el.other);
  const fbs = h("div", "filebtns"); fbs.append(fb, fo);
  el.linkBtn = btn("btn ghost linkbtn", "＋ 連結到另一本日記", addLink);
  el.thumbs = h("div", "thumbs");
  el.tip = h("p", "tip", "超過 4 個時，前 3 個是精選大圖，其餘收進照片堆。點縮圖可以把它移到最前面。");
  el.seg = h("div", "seg"); el.seg.setAttribute("role", "group"); el.seg.setAttribute("aria-label", "這一頁的呈現方式");
  el.segFeature = btn("", "精選大圖", () => { if (cur().mode !== "feature") editPage((p) => { p.mode = "feature"; }); render(); });
  el.segMosaic = btn("", "馬賽克小圖", () => { if (cur().mode !== "mosaic") editPage((p) => { p.mode = "mosaic"; }); render(); });
  el.seg.append(el.segFeature, el.segMosaic);
  const two = h("div", "two");
  el.shuffle = btn("btn primary", "換一種排法", () => { editPage(() => {}, null, seedOf(cur()) + 1); renderBook(); });
  el.del = btn("btn danger", "刪除這一頁", deletePage);
  two.append(el.shuffle, el.del);
  el.info = h("p", "soft small"); el.info.setAttribute("aria-live", "polite");
  el.pdfShare = h("div", "pdf-shares"); el.pdfShare.hidden = true;
  P.append(hd, fh, row, ft, el.count, fbs, el.linkBtn, el.thumbs, el.tip, el.pdfShare, el.seg, two, el.info);

  const stage = h("main", "stage");
  const book = h("div", "book"); el.pages = h("div", "pages"); book.appendChild(el.pages);
  const nav = h("nav", "nav"); nav.setAttribute("aria-label", "翻頁");
  el.prev = btn("btn", "‹ 上一頁", () => goTo(S.cur - 1));
  el.where = h("span", "where"); el.where.setAttribute("aria-live", "polite");
  el.next = btn("btn", "下一頁 ›", () => goTo(S.cur + 1));
  el.add = btn("btn add", "＋ 新增一頁", addPage);
  nav.append(el.prev, el.where, el.next, el.add);
  stage.append(book, nav);
  work.append(P, stage);
  el.root.append(bar, el.notice, work);
  root.appendChild(el.root);

  el.date.addEventListener("input", () => { editPage((p) => { p.date = el.date.value; }, "date"); renderBook(); });
  el.place.addEventListener("input", () => { editPage((p) => { p.place = el.place.value.trim(); }, "place"); debounceBook(); });
  el.pageTitle.addEventListener("input", () => { editPage((p) => { p.title = el.pageTitle.value.trim(); }, "title"); debounceBook(); });
  el.text.addEventListener("input", () => {
    editPage((p) => { p.text = el.text.value; }, "text");
    el.count.textContent = el.text.value.length + " / " + MAX_TEXT;
    debounceBook();
  });
  el.place.addEventListener("focus", loadPlaces);
  [el.files, el.other].forEach((inp) => inp.addEventListener("change", (ev) => { const f = Array.from(ev.target.files); ev.target.value = ""; addFiles(f); }));
  enableDragSort(el.thumbs, { item: ".thumb", ignore: ".x", enabled: () => !!S && S.editing,
    onTap: (t) => moveFront(t.dataset.id), onSort: sortMedia });
  el.pages.addEventListener("pointerdown", (ev) => {
    const pg = ev.target.closest ? ev.target.closest(".page") : null;
    if (S.editing && pg && pg.dataset.index != null && Number(pg.dataset.index) !== S.cur) goTo(Number(pg.dataset.index));
  });
  let sx = 0, sy = 0, swiping = false;
  el.pages.addEventListener("touchstart", (ev) => {
    swiping = ev.touches.length === 1 && !(ev.target.closest && ev.target.closest(".cap.editable"));
    if (swiping) { sx = ev.touches[0].clientX; sy = ev.touches[0].clientY; }
  }, { passive: true });
  el.pages.addEventListener("touchend", (ev) => {
    if (!swiping) return;
    const t = ev.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) goTo(S.cur + (dx < 0 ? 1 : -1));
  }, { passive: true });
  ["dragenter", "dragover"].forEach((t) => book.addEventListener(t, (ev) => { if (S.editing) { ev.preventDefault(); book.classList.add("drag"); } }));
  ["dragleave", "drop"].forEach((t) => book.addEventListener(t, (ev) => { ev.preventDefault(); book.classList.remove("drag"); }));
  book.addEventListener("drop", (ev) => { if (ev.dataTransfer && ev.dataTransfer.files.length) addFiles(ev.dataTransfer.files); });
  return el;
}
export let bookTimer = 0;
export function debounceBook() { clearTimeout(bookTimer); bookTimer = setTimeout(() => { if (S) renderBook(); }, 200); }
