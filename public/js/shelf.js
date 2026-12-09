// 書櫃：列出所有日記，新增一本。
import { h, btn, askText, toast, today } from "./ui.js";
import { api, mediaUrl } from "./api.js";
import { searchBox } from "./search.js";
import { archiveAll } from "./archive.js";

const shortDate = (d) => (d ? d.replace(/-/g, ".") : "");
function range(b) {
  if (!b.date_from) return "";
  if (b.date_from === b.date_to) return shortDate(b.date_from);
  const sameYear = b.date_from.slice(0, 4) === b.date_to.slice(0, 4);
  return shortDate(b.date_from) + " – " + (sameYear ? shortDate(b.date_to).slice(5) : shortDate(b.date_to));
}

export async function showShelf(root, user) {
  root.textContent = "";
  const head = h("div", "shelf-head");
  head.appendChild(h("h1", "", "我的書櫃"));
  head.appendChild(h("p", "soft", "歡迎，" + (user.name || user.email)));
  root.appendChild(head);
  const grid = h("div", "shelf");
  // 搜尋全部日記：有打字時顯示結果，清空就回到書櫃。
  const finder = searchBox({ placeholder: "搜尋全部日記：文字、地點、日期", onState: (on) => { grid.hidden = on; },
    onPick: (r) => { location.hash = "#/b/" + r.bookId + "/p/" + r.pageId; } });
  root.appendChild(finder.el);
  root.appendChild(grid);
  grid.appendChild(h("p", "soft", "載入中…"));

  let books = [];
  try { books = (await api("/api/books")).books; }
  catch (e) { grid.textContent = ""; grid.appendChild(h("p", "msg err", "讀取書櫃失敗：" + e.message)); return; }

  grid.textContent = "";
  for (const b of books) {
    const a = h("a", "bookcard");
    a.href = "#/b/" + b.id;
    const cover = h("div", "cover");
    if (b.cover) { const i = h("img"); i.src = mediaUrl(b.cover, "t"); i.alt = ""; i.loading = "lazy"; cover.appendChild(i); }
    cover.appendChild(h("span", "cover-title", b.title));
    if (b.locked) cover.appendChild(h("span", "cover-lock", "另一台裝置編輯中"));
    a.appendChild(cover);
    a.appendChild(h("div", "book-meta", [range(b), b.page_count + " 頁"].filter(Boolean).join(" · ")));
    grid.appendChild(a);
  }
  const add = btn("bookcard add", null, async () => {
    const title = await askText("新增一本日記", "書名", "", "例如：2026 日本行");
    if (!title) return;
    try {
      const r = await api("/api/books", { method: "POST", json: { title, date: today() } });
      location.hash = "#/b/" + r.book.id + "/edit";
    } catch (e) { toast("建立失敗：" + e.message); }
  });
  const plus = h("div", "cover plus"); plus.appendChild(h("span", "", "＋ 新增一本"));
  add.appendChild(plus);
  grid.appendChild(add);
  const foot = h("p", "center small");
  const tl = h("a", "", "垃圾桶與儲存空間"); tl.href = "#/trash"; foot.appendChild(tl);
  // 全部封存：每一本各自下載一個 ZIP，離線也能看。
  const al = h("a", "", "全部封存（下載到這台裝置）"); al.href = "#/";
  al.addEventListener("click", (ev) => { ev.preventDefault(); archiveAll(); });
  foot.appendChild(document.createTextNode("　·　")); foot.appendChild(al);
  root.appendChild(foot);
  if (!books.length) root.appendChild(h("p", "soft center", "書櫃還是空的，按「新增一本」開始寫第一本日記。"));
}
