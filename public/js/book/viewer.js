// 放大瀏覽照片／影片／PDF，以及長文字的「繼續閱讀」。
import { $, h, btn, toast, overlays } from "../ui.js";
import { mediaUrl } from "../api.js";
import { linkFace } from "../render.js";
import { S } from "./state.js";
import { saveCaption } from "./actions.js";
import { render } from "./view.js";

// 連結卡片：打開那一本。編輯中不跳走，免得還沒按「完成」就離開。
export function openLinked(m) {
  if (!m.target || m.target.deleted) return;
  if (S && S.editing) { toast("按「完成」離開編輯後，才能從這裡打開那本日記。"); return; }
  if (lb.open) closeLightbox();
  overlays.after(() => { location.hash = "#/b/" + m.target.id; });
}

/* ---------- 放大瀏覽、長文閱讀 ---------- */
export const lb = { page: 0, idx: 0, open: false, changed: false };
export function showLb() {
  const list = S.pages[lb.page].media, m = list[lb.idx], stage = $("lb-stage");
  stage.querySelectorAll("video").forEach((v) => { try { v.pause(); } catch (e) {} });
  stage.textContent = "";
  if (m.kind === "link") {
    const face = linkFace(m, "d"); face.classList.add("big"); stage.appendChild(face);
    if (!(m.target && m.target.deleted)) {
      const bar = h("div", "lb-doc");
      bar.appendChild(btn("btn primary", "打開這本日記", () => openLinked(m)));
      stage.appendChild(bar);
    }
  } else if (m.kind === "video") {
    const v = h("video"); v.src = mediaUrl(m.id, "v"); v.poster = mediaUrl(m.id, "d");
    v.controls = true; v.playsInline = true; v.setAttribute("playsinline", ""); stage.appendChild(v);
  } else {
    const im = h("img"); im.src = mediaUrl(m.id, "d"); im.alt = m.caption || "照片"; stage.appendChild(im);
  }
  $("lb-cap").textContent = m.caption || "";
  if (m.kind === "pdf") {
    // PDF：這裡看到的是第一頁。完整內容用瀏覽器打開，或下載回來。
    const bar = h("div", "lb-doc");
    const open = h("a", "btn primary", "打開 PDF" + (m.docPages ? "（" + m.docPages + " 頁）" : "")); open.href = mediaUrl(m.id, "f"); open.target = "_blank"; open.rel = "noopener";
    const down = h("a", "btn", "下載"); down.href = mediaUrl(m.id, "f") + "?dl=1"; down.setAttribute("download", m.name || "document.pdf");
    bar.append(open, down);
    stage.appendChild(bar);
    if (m.name && m.name.replace(/\.pdf$/i, "") !== m.caption) $("lb-cap").textContent = (m.caption ? m.caption + "　" : "") + m.name;
  }
  // 編輯中：圖說變成可以直接輸入的欄位。照片堆和馬賽克裡的照片，只能在這裡加圖說。
  if (S.editing && m.kind !== "link") {
    const cap = $("lb-cap"), inp = h("input", "lb-cap-input");
    inp.type = "text"; inp.maxLength = 40; inp.value = m.caption || "";
    inp.placeholder = "寫一句圖說"; inp.setAttribute("aria-label", "這張的圖說");
    inp.addEventListener("input", () => { saveCaption(m, inp.value.slice(0, 40)); lb.changed = true; });
    inp.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); inp.blur(); } });
    cap.textContent = "";
    cap.appendChild(inp);
    if (m.kind === "pdf" && m.name) cap.appendChild(h("div", "lb-cap-name", m.name));
  }
  $("lb-count").textContent = lb.idx + 1 + " / " + list.length;
  $("lb-prev").disabled = lb.idx === 0;
  $("lb-next").disabled = lb.idx === list.length - 1;
}
export function pausePageVideos() { if (S) S.el.pages.querySelectorAll("video").forEach((v) => { try { v.pause(); } catch (e) {} }); }
export function openLightbox(pi, idx) {
  pausePageVideos(); lb.page = pi; lb.idx = idx;
  if (!lb.open) overlays.opened(closeLightbox);
  lb.open = true; $("lb").hidden = false; showLb(); $("lb-close").focus();
}
export function closeLightbox() {
  if (!lb.open) return;
  overlays.closed(closeLightbox); // 用按鈕關掉時，把打開時多放的那筆瀏覽紀錄退掉；由返回手勢觸發時這行不會有動作
  lb.open = false; $("lb").hidden = true;
  $("lb-stage").querySelectorAll("video").forEach((v) => { try { v.pause(); } catch (e) {} });
  $("lb-stage").textContent = "";
  if (lb.changed) { lb.changed = false; if (S) render(); } // 頁面上精選照片的圖說也要跟著更新
}
export function stepLb(d) {
  const n = S.pages[lb.page].media.length, i = Math.max(0, Math.min(n - 1, lb.idx + d));
  if (i !== lb.idx) { lb.idx = i; showLb(); }
}
export function openReader(pi) {
  const p = S.pages[pi];
  $("rd-meta").textContent = [p.title, p.date ? p.date.replace(/-/g, ".") : "", p.place].filter(Boolean).join(" · ");
  $("rd-text").textContent = p.text;
  if ($("reader").hidden) overlays.opened(closeReader);
  $("reader").hidden = false;
  $("rd-close").focus();
}
export function closeReader() { if ($("reader").hidden) return; overlays.closed(closeReader); $("reader").hidden = true; }
