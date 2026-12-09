// 匯出 PDF：把整本日記排成列印用的版面，交給瀏覽器的「列印 → 另存為 PDF」。
// 用瀏覽器自己的列印，是因為這樣版面和網站上完全一樣、文字可以選取，也不需要額外的程式。
//
// 和網站畫面不同的地方：
//   - 影片不能播放：影片的位置印第一個畫面，加上 QR code（需要分享連結，沒有的話先詢問）；
//     最後另外附一頁「影片清單」，連收在照片堆裡、看不到的影片也列進去。
//   - 文字太長、頁面上只顯示開頭的，緊接著加一頁印出全文。
// 列印時的頁面大小和樣式在 book.css 的「匯出 PDF」那一段。
import { h, btn, toast, dialog, overlays } from "../ui.js";
import { renderPage } from "../render.js";
import { layoutFor } from "../layout.js";
import { fmtDuration } from "../media.js";
import qrcode from "/vendor/qrcode/qrcode.mjs";
import { S } from "./state.js";
import { activeShare, createShare, shareUrl } from "./sharing.js";

// QR code 圖案（SVG）。內容只有我們自己產生的網址，沒有使用者輸入的文字。
function qrSvg(text) {
  const q = qrcode(0, "M"); q.addData(text); q.make();
  const box = h("div", "qr-code");
  box.innerHTML = q.createSvgTag({ cellSize: 2, margin: 2, scalable: true });
  return box;
}
const fmt = (d) => (d ? d.replace(/-/g, ".") : "");

export async function exportPdf() {
  const book = S.book, pages = S.pages;
  const videos = [];
  pages.forEach((p, pi) => p.media.forEach((m) => { if (m.kind === "video") videos.push({ m, pi }); }));
  let base = null;
  if (videos.length) {
    let s;
    try { s = await activeShare(book.id); } catch (e) { toast("讀取分享連結失敗：" + e.message); return; }
    if (!s) {
      const r = await dialog({
        title: "影片要不要印上 QR code？",
        body: "這本日記有 " + videos.length + " 支影片。PDF 裡的影片不能播放，可以在影片的位置印上 QR code，用手機掃描就能看。QR code 需要一個分享連結（永久有效，隨時可以在「分享」裡停止）。",
        stack: true,
        buttons: [{ label: "建立分享連結並印上 QR code", value: "yes", kind: "primary" }, { label: "不要，只印影片的第一個畫面", value: "no" }, { label: "取消", value: null }],
      });
      if (!r.value) return;
      if (r.value === "yes") {
        try { s = await createShare(book.id, null); } catch (e) { toast("建立分享連結失敗：" + e.message); return; }
      }
    }
    if (s) base = shareUrl(s.path);
  }
  const videoUrl = (m) => base + "?v=" + m.id.slice(0, 8);

  const root = h("div"); root.id = "print-root";
  const bar = h("div", "print-bar");
  const close = () => { root.remove(); document.body.classList.remove("printing"); overlays.closed(close); };
  bar.append(h("span", "", "這是列印版面。在列印視窗的「目的地」選「另存為 PDF」，就能存成 PDF。"),
    btn("btn primary", "列印／存成 PDF", () => window.print()), btn("btn ghost", "關閉", close));
  root.appendChild(bar);

  pages.forEach((p, i) => {
    const sec = renderPage(p, { book, index: i, prev: i > 0 ? pages[i - 1] : null, editing: false, current: true,
      onOpen() {}, onReadMore() {}, onCaption() {}, onLink() {} });
    if (base) {
      sec.querySelectorAll("[data-m]").forEach((el) => {
        const m = p.media.find((x) => x.id === el.dataset.m);
        if (!m || m.kind !== "video") return;
        const badge = h("div", "qr-badge");
        badge.append(qrSvg(videoUrl(m)), h("span", "", "掃描看影片 " + fmtDuration(m.duration)));
        (el.querySelector(".shot") || el).appendChild(badge);
      });
    }
    root.appendChild(sec);
    // 頁面上的便籤只放得下開頭時，下一頁印全文。
    if (layoutFor(p).els.some((e) => e.more)) {
      const t = h("section", "print-text");
      t.appendChild(h("h3", "", ["第 " + (i + 1) + " 頁的全文", p.title, fmt(p.date), p.place].filter(Boolean).join(" · ")));
      t.appendChild(h("div", "print-body", p.text));
      root.appendChild(t);
    }
  });
  if (base) {
    const list = h("section", "print-list");
    list.appendChild(h("h3", "", "這本日記裡的影片"));
    list.appendChild(h("p", "", "用手機相機掃描 QR code，或在瀏覽器輸入下面的網址，就能看影片。"));
    for (const { m, pi } of videos) {
      const row = h("div", "pl-row"), info = h("div", "pl-info");
      info.append(h("strong", "", "第 " + (pi + 1) + " 頁" + (m.caption ? "：" + m.caption : "")),
        h("span", "", "長度 " + fmtDuration(m.duration)), h("span", "pl-url", videoUrl(m)));
      row.append(qrSvg(videoUrl(m)), info);
      list.appendChild(row);
    }
    root.appendChild(list);
  }

  document.body.appendChild(root);
  document.body.classList.add("printing");
  overlays.opened(close);
  window.scrollTo(0, 0);
  // 等照片都載入再叫出列印視窗，不然 PDF 裡會有空白的相框。
  const imgs = Array.from(root.querySelectorAll("img"));
  imgs.forEach((im) => { im.loading = "eager"; });
  toast("正在準備列印版面…", 3000);
  await Promise.race([
    Promise.all(imgs.map((im) => (im.complete ? null : new Promise((ok) => { im.addEventListener("load", ok, { once: true }); im.addEventListener("error", ok, { once: true }); })))),
    new Promise((ok) => setTimeout(ok, 30000)),
  ]);
  if (!root.isConnected) return;
  window.print();
}
