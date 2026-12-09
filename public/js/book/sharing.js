// 分享連結的管理畫面（日記選單 →「分享」），以及編輯面板上 PDF 的「分享時公開」開關。
// 後端在 src/share.js。
import { $, h, btn, toast, overlays } from "../ui.js";
import { api } from "../api.js";
import { S, cur } from "./state.js";
import { closeOverview } from "./overview.js";
import { gone } from "./actions.js";

export const shareUrl = (path) => location.origin + path;
const day = (t) => new Date(t).toLocaleDateString("zh-TW");
const when = (t) => new Date(t).toLocaleString("zh-TW", { hour12: false, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast("連結已複製，可以貼到 LINE 或訊息裡。"); }
  catch (e) { toast("無法自動複製，請長按或選取連結文字來複製。"); }
}
function describe(s) {
  if (s.revokedAt) return "已停止分享（" + day(s.revokedAt) + "）";
  if (s.expiresAt && !s.active) return "已過期（" + day(s.expiresAt) + "）";
  return s.expiresAt ? "有效到 " + day(s.expiresAt) : "永久有效（可以隨時停止）";
}
export async function createShare(bookId, days) {
  return (await api("/api/books/" + bookId + "/shares", { method: "POST", json: { days } })).share;
}
export async function activeShare(bookId) {
  return (await api("/api/books/" + bookId + "/shares")).shares.find((s) => s.active) || null;
}

export async function openShares() {
  const wrap = $("overview");
  const book = S.book;
  wrap.textContent = "";
  const card = h("div", "ov-card share-card");
  const head = h("div", "ov-head");
  head.appendChild(h("h2", "", "分享《" + book.title + "》"));
  head.appendChild(btn("btn ghost", "關閉", closeOverview));
  card.appendChild(head);
  card.appendChild(h("p", "soft", "拿到連結的人不用登入就能看這本日記，只能看、不能改。PDF 附件預設不公開，要在編輯時逐個打開「分享時公開」。"));

  const make = h("div", "share-make");
  const sel = h("select"); sel.setAttribute("aria-label", "連結的期限");
  [["", "永久（可以隨時停止）"], ["30", "30 天"], ["7", "7 天"]].forEach(([v, t]) => { const o = h("option", "", t); o.value = v; sel.appendChild(o); });
  const go = btn("btn primary", "建立分享連結", async () => {
    go.disabled = true;
    try { const s = await createShare(book.id, sel.value ? Number(sel.value) : null); await copy(shareUrl(s.path)); await fill(); }
    catch (e) { toast("建立失敗：" + e.message); }
    go.disabled = false;
  });
  make.append(sel, go);
  card.appendChild(make);
  const list = h("div", "share-list");
  card.appendChild(list);

  async function fill() {
    list.textContent = "";
    let shares;
    try { shares = (await api("/api/books/" + book.id + "/shares")).shares; }
    catch (e) { list.appendChild(h("p", "msg err", "讀取失敗：" + e.message)); return; }
    if (!shares.length) { list.appendChild(h("p", "soft", "這本還沒有分享過。")); return; }
    for (const s of shares) {
      const row = h("div", "share-row" + (s.active ? "" : " off"));
      const url = h("input", "share-url"); url.readOnly = true; url.value = shareUrl(s.path); url.setAttribute("aria-label", "分享連結");
      url.addEventListener("focus", () => url.select());
      row.appendChild(url);
      row.appendChild(h("p", "soft small", "建立於 " + day(s.createdAt) + "　·　" + describe(s) + "　·　打開過 " + s.opens + " 次" + (s.lastOpenAt ? "（最後一次 " + when(s.lastOpenAt) + "）" : "")));
      if (s.active) {
        const tools = h("div", "share-tools");
        tools.appendChild(btn("btn ghost", "複製連結", () => copy(url.value)));
        const stop = btn("btn danger", "停止分享", async () => {
          if (stop.dataset.sure !== "1") { stop.dataset.sure = "1"; stop.textContent = "再按一次確認停止"; return; }
          try { await api("/api/shares/" + s.id, { method: "DELETE" }); toast("已停止分享，這個連結立刻失效。"); await fill(); }
          catch (e) { toast("停止失敗：" + e.message); }
        });
        tools.appendChild(stop);
        row.appendChild(tools);
      }
      list.appendChild(row);
    }
  }
  wrap.appendChild(card);
  if (wrap.hidden) overlays.opened(closeOverview);
  wrap.hidden = false;
  wrap.onclick = (ev) => { if (ev.target === wrap) closeOverview(); };
  await fill();
}

// 編輯面板：這一頁的每個 PDF 一個「分享時公開」的勾選框。
export function pdfShareControls(box) {
  box.textContent = "";
  const p = cur(), pdfs = p.media.filter((m) => m.kind === "pdf");
  box.hidden = !pdfs.length;
  if (!pdfs.length) return;
  box.appendChild(h("p", "soft small", "PDF 在分享連結裡預設看不到。勾選後，拿到分享連結的人也能打開："));
  for (const m of pdfs) {
    const lab = h("label", "pdf-share"), cb = h("input");
    cb.type = "checkbox"; cb.checked = !!m.public;
    cb.addEventListener("change", async () => {
      const want = cb.checked;
      try { await api("/api/media/" + m.id, { method: "PATCH", json: { public: want } }); m.public = want; toast(want ? "這個 PDF 分享時會公開。" : "這個 PDF 分享時不公開。"); }
      catch (e) { cb.checked = !want; if (!gone(e)) toast("設定失敗：" + e.message); }
    });
    lab.append(cb, document.createTextNode(" 分享時公開「" + (m.name || m.caption || "PDF") + "」"));
    box.appendChild(lab);
  }
}
