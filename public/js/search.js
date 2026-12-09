// 搜尋畫面：書櫃（搜全部日記）和日記裡（只搜這一本）共用。
import { h, btn } from "./ui.js";
import { api, mediaUrl } from "./api.js";

function marked(sn) {
  const span = h("span", "sr-text");
  if (sn.lead) span.appendChild(document.createTextNode("…"));
  let at = 0;
  for (const [a, b] of sn.marks || []) {
    if (a < at) continue;
    span.appendChild(document.createTextNode(sn.text.slice(at, a)));
    span.appendChild(h("mark", "", sn.text.slice(a, b)));
    at = b;
  }
  span.appendChild(document.createTextNode(sn.text.slice(at) + (sn.cut ? "…" : "")));
  return span;
}

// 建立一個搜尋框加結果清單。options: { bookId, placeholder, onPick(result), onState(有沒有在搜尋) }
export function searchBox(options) {
  const wrap = h("div", "search");
  const input = h("input", "search-input");
  input.type = "search"; input.placeholder = options.placeholder; input.maxLength = 100;
  input.setAttribute("aria-label", options.placeholder); input.autocomplete = "off"; input.enterKeyHint = "search";
  const hint = h("p", "soft small search-hint", "可以用空格分開多個詞，例如「京都 拉麵」。日期可以打 20261117、202611、11/17。");
  const list = h("div", "search-results"); list.setAttribute("aria-live", "polite");
  wrap.append(input, hint, list);
  let timer = 0, seq = 0;
  async function run() {
    const q = input.value.trim(), mine = ++seq;
    if (options.onState) options.onState(!!q);
    hint.hidden = !!q;
    if (!q) { list.textContent = ""; return; }
    let d;
    try { d = await api("/api/search?q=" + encodeURIComponent(q) + (options.bookId ? "&book=" + options.bookId : "")); }
    catch (e) { if (mine === seq) { list.textContent = ""; list.appendChild(h("p", "msg err", "搜尋失敗：" + e.message)); } return; }
    if (mine !== seq) return; // 已經打了新的字，這份結果過期了
    list.textContent = "";
    if (!d.results.length) { list.appendChild(h("p", "soft", "找不到符合「" + q + "」的頁面。")); return; }
    const full = d.results.filter((r) => r.all).length;
    list.appendChild(h("p", "soft small", "找到 " + d.total + " 頁" + (d.total > d.results.length ? "，顯示前 " + d.results.length + " 頁" : "") +
      (d.terms > 1 && full < d.results.length ? "（前 " + full + " 頁符合全部的詞，其餘只符合一部分）" : "")));
    let partialShown = false;
    for (const r of d.results) {
      if (d.terms > 1 && !r.all && !partialShown && full > 0) { list.appendChild(h("p", "soft small sr-div", "只符合一部分的詞")); partialShown = true; }
      const row = btn("sr-row", null, () => options.onPick(r));
      const pic = h("span", "sr-pic");
      if (r.thumb) { const im = h("img"); im.src = mediaUrl(r.thumb, "t"); im.alt = ""; im.loading = "lazy"; pic.appendChild(im); }
      const body = h("span", "sr-body");
      const meta = [options.bookId ? "" : "《" + r.bookTitle + "》", "第 " + r.pageNo + " 頁" + (r.pageTitle ? "：" + r.pageTitle : ""), r.date ? r.date.replace(/-/g, ".") : "", r.place].filter(Boolean).join(" · ");
      body.appendChild(h("span", "sr-meta", meta));
      if (r.snippet.text) body.appendChild(marked(r.snippet));
      if (r.extra) body.appendChild(h("span", "sr-extra", "圖說或檔名：" + r.extra));
      row.append(pic, body);
      list.appendChild(row);
    }
  }
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(run, 250); });
  input.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { clearTimeout(timer); run(); } });
  return { el: wrap, input, clear() { input.value = ""; run(); } };
}
