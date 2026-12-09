// 完整封存：把一本日記打包成一個 ZIP，解壓縮後用瀏覽器打開 index.html 就能離線閱讀。
//
// 整個打包在使用者的瀏覽器裡進行（Cloudflare 免費方案的伺服器處理不了這麼大的檔案）：
//   1. 向後端拿這本日記的內容（和打開日記時是同一個網址）。
//   2. 組出 index.html：裡面直接放進樣式、日記內容，以及畫頁面用的程式（見 bundle）。
//   3. 一個一個下載照片、影片、PDF，邊下載邊寫進 ZIP（不會整份放在記憶體裡）。
//   4. 電腦版 Chrome／Edge 直接寫到使用者選的位置；其他瀏覽器先組好再下載。
//
// 封存裡的資料夾結構（每一份都一樣）：
//   <書名>-<編號前8碼>/index.html             打開這個
//   <書名>-<編號前8碼>/media/<檔案編號>-d.jpg   照片（d 大圖、t 縮圖）、-v.mp4 影片、-f.pdf PDF
//   <書名>-<編號前8碼>/data.json              同一份日記內容，給日後的程式讀（例如匯回系統）
//   <書名>-<編號前8碼>/說明.txt
//   <書名>-<編號前8碼>/memosaic-archive.png   一個 1×1 的小圖，讓別本封存的連結卡片確認「這本在旁邊」
import { h, btn, toast } from "./ui.js";
import { api, mediaUrl } from "./api.js";
import { fmtDuration } from "./media.js";
import { downloadZip } from "/vendor/client-zip/client-zip.js";

export const ARCHIVE_FORMAT = 1;
const MARKER_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const EXT = { d: "jpg", t: "jpg", v: "mp4", f: "pdf" };
const FILES = { image: ["d", "t"], video: ["d", "t", "v"], pdf: ["d", "t", "f"], link: [] };

// 資料夾名稱：書名（拿掉檔名不允許的字）加上編號前 8 碼，避免同名的書互相覆蓋。
export function folderName(title, id) {
  let s = String(title || "日記").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).replace(/[. ]+$/, "");
  return (s || "日記") + "-" + String(id).slice(0, 8);
}

/* ---------- 把網站自己的程式打包成一段可以離線執行的程式 ---------- */
// 瀏覽器不允許從本機檔案載入「模組」，所以把 ui.js、layout.js、render.js 的原始碼拿來，
// 各自包成一個函式（import 換成從前一個模組取值、export 換成回傳值），再接上 archive/viewer.js。
// 這樣封存裡畫頁面的程式和網站上的是同一份，排版不會不一樣。
async function text(path) {
  const r = await fetch(path, { cache: "no-store" });
  if (!r.ok) throw new Error("讀取 " + path + " 失敗");
  return r.text();
}
export function wrapModule(name, source) {
  const imports = [], exports = [];
  const body = source.replace(/^import \{([^}]*)\} from "\.\/(\w+)\.js";\s*$/gm, (_, names, mod) => {
    imports.push("var { " + names.trim() + " } = M_" + mod + ";");
    return "";
  }).replace(/^export (async function|function|const|let|class) ([A-Za-z_$][\w$]*)/gm, (_, kind, id) => {
    exports.push(id);
    return kind + " " + id;
  });
  if (/^\s*(import|export)\b/m.test(body)) throw new Error(name + " 裡有封存打包看不懂的 import／export 寫法");
  return "var M_" + name + " = (function () {\n" + imports.join("\n") + "\n" + body + "\nreturn { " + exports.join(", ") + " };\n})();\n";
}
async function bundle() {
  const [ui, layout, render, viewer] = await Promise.all(["/js/ui.js", "/js/layout.js", "/js/render.js", "/archive/viewer.js"].map(text));
  return [
    // 網址換成封存裡的相對路徑；其餘兩個是 render.js 會用到、但不需要整個搬進來的小函式。
    "var M_api = { mediaUrl: function (id, v) { return 'media/' + id + '-' + v + '.' + ({ d: 'jpg', t: 'jpg', v: 'mp4', f: 'pdf' }[v] || 'jpg'); } };",
    "var M_media = { fmtDuration: " + fmtDuration.toString() + " };",
    wrapModule("ui", ui), wrapModule("layout", layout), wrapModule("render", render), viewer,
  ].join("\n");
}
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
async function indexHtml(data) {
  const [css1, css2, css3, js] = await Promise.all([text("/style.css"), text("/book.css"), text("/archive/archive.css"), bundle()]);
  const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Memosaic 完整封存 格式 ${ARCHIVE_FORMAT}">
<title>${esc(data.book.title)}</title>
<style>
${css1}
${css2}
${css3}
</style>
</head>
<body class="archive">
<div id="app"></div>
<div class="lb" id="lb" role="dialog" aria-modal="true" aria-label="照片瀏覽" hidden>
  <div class="lb-top"><span id="lb-count"></span><button type="button" id="lb-close">關閉</button></div>
  <div class="lb-stage" id="lb-stage"></div>
  <div class="lb-bottom">
    <button type="button" id="lb-prev" aria-label="上一張">‹</button>
    <div class="lb-cap" id="lb-cap"></div>
    <button type="button" id="lb-next" aria-label="下一張">›</button>
  </div>
</div>
<div class="overlay" id="reader" role="dialog" aria-modal="true" aria-label="完整文字" hidden>
  <article class="reader-card">
    <div class="reader-head"><span id="rd-meta"></span><button type="button" class="btn ghost" id="rd-close">關閉</button></div>
    <div class="reader-text" id="rd-text"></div>
  </article>
</div>
<div class="toast" id="toast" role="status" hidden></div>
<noscript><p style="padding:20px">這份封存需要開啟瀏覽器的 JavaScript 才能顯示。日記的文字也在同一個資料夾的 data.json 裡。</p></noscript>
<script>window.ARCHIVE = ${json};</script>
<script>
${js}
</script>
</body>
</html>
`;
}
function readme(data, missing) {
  return [
    "Memosaic 完整封存：《" + data.book.title + "》",
    "封存時間：" + data.exportedAt,
    "",
    "怎麼看",
    "  用瀏覽器（Chrome、Edge、Safari、Firefox 都可以）打開這個資料夾裡的 index.html。",
    "  不需要網路，也不需要登入。點照片可以放大，影片可以播放，PDF 可以打開。",
    "",
    "連結到別本日記的卡片",
    "  如果那本日記也做了封存，並且解壓縮在和這本相同的資料夾裡，點卡片就會打開那本。",
    "  例如：D:\\日記封存\\京都之旅-xxxxxxxx\\ 和 D:\\日記封存\\大阪-xxxxxxxx\\ 放在一起。",
    "",
    "資料夾裡有什麼",
    "  index.html             打開這個就能看日記",
    "  media\\                 照片、影片、PDF（網站上的壓縮版，不是原始檔）",
    "  data.json              日記的文字和排版（純文字格式，給程式讀取，例如日後匯回系統）",
    "  memosaic-archive.png   讓別本封存的連結卡片找到這本用的小圖，請不要刪除",
    "",
    "字型：封存裡沒有放網站的手寫字型，會用電腦內建的字型顯示，版面不變。",
    ...(missing.length ? ["", "注意：以下檔案在封存時下載失敗，沒有放進來：", ...missing.map((m) => "  " + m)] : []),
    "",
  ].join("\r\n");
}

/* ---------- 打包一本 ---------- */
// 收集這本日記要放進封存的內容和檔案清單。
async function collect(bookId) {
  const d = await api("/api/books/" + bookId);
  const files = new Map(); // 檔名 → 下載網址
  const add = (id, v) => files.set("media/" + id + "-" + v + "." + EXT[v], mediaUrl(id, v));
  const pages = d.pages.map((p) => ({
    id: p.id, title: p.title || "", date: p.date, place: p.place, text: p.text, mode: p.mode, layout: p.layout,
    media: p.media.map((m) => {
      (FILES[m.kind] || ["d", "t"]).forEach((v) => add(m.id, v));
      const out = { id: m.id, kind: m.kind, w: m.w, h: m.h, caption: m.caption, duration: m.duration, name: m.name, docPages: m.docPages };
      if (m.kind === "link") {
        out.target = { ...m.target, folder: folderName(m.target.title, m.target.id) };
        if (m.target.cover) { add(m.target.cover, "t"); add(m.target.cover, "d"); }
      }
      return out;
    }),
  }));
  const data = { format: "memosaic-archive", formatVersion: ARCHIVE_FORMAT, exportedAt: new Date().toISOString(),
    book: { id: d.book.id, title: d.book.title }, pages };
  return { data, files, folder: folderName(d.book.title, d.book.id) };
}

// 依序產生 ZIP 裡的每一個檔案。照片影片是「輪到它才下載」，所以記憶體只會放著正在處理的那一個。
async function* entries(c, prog) {
  const root = c.folder + "/", now = new Date(), missing = [];
  yield { name: root + "index.html", input: await indexHtml(c.data), lastModified: now };
  yield { name: root + "data.json", input: JSON.stringify(c.data, null, 1), lastModified: now };
  yield { name: root + "memosaic-archive.png", input: Uint8Array.from(atob(MARKER_PNG), (ch) => ch.charCodeAt(0)), lastModified: now };
  let i = 0;
  for (const [name, url] of c.files) {
    if (prog.cancelled) throw new DOMException("取消", "AbortError");
    prog.file(++i, c.files.size);
    let r = null;
    for (let attempt = 0; attempt < 3 && !r; attempt++) {
      try { const x = await fetch(url); if (x.ok) r = x; else if (x.status === 404) break; } catch (e) { await new Promise((ok) => setTimeout(ok, 1500)); }
    }
    if (!r) { missing.push(name); continue; }
    prog.bytes(Number(r.headers.get("content-length")) || 0);
    yield { name: root + name, input: r, lastModified: now };
  }
  yield { name: root + "說明.txt", input: readme(c.data, missing), lastModified: now };
  prog.missing = missing;
}

// 進度視窗。
function progressBox(title) {
  const wrap = h("div", "overlay arc-prog"), card = h("div", "dlg-card");
  const line = h("p", "", "準備中…"), sub = h("p", "soft small", ""), bar = h("progress");
  bar.max = 1; bar.value = 0;
  const p = { cancelled: false, missing: [], total: 0 };
  const cancel = btn("btn ghost", "取消", () => { p.cancelled = true; cancel.disabled = true; line.textContent = "正在取消…"; });
  card.append(h("h2", "", title), line, bar, sub, cancel);
  wrap.appendChild(card); wrap.hidden = false;
  document.body.appendChild(wrap);
  p.set = (text, frac) => { line.textContent = text; if (frac != null) bar.value = frac; };
  p.sub = (text) => { sub.textContent = text; };
  p.file = (i, n) => { p.set("正在加入第 " + i + " / " + n + " 個檔案", i / n); };
  p.bytes = (n) => { p.total += n; p.sub("已加入 " + (p.total / 1048576).toFixed(1) + " MB"); };
  p.close = () => wrap.remove();
  return p;
}

// 決定存到哪裡。電腦版 Chrome／Edge 會跳出「另存新檔」，直接邊打包邊寫入那個檔案；
// 其他瀏覽器回傳 null，等打包完再用一般下載的方式存。
async function pickTarget(name, dir) {
  if (dir) return (await dir.getFileHandle(name, { create: true })).createWritable();
  if (window.showSaveFilePicker) {
    const fh = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: "ZIP 壓縮檔", accept: { "application/zip": [".zip"] } }] });
    return fh.createWritable();
  }
  return null;
}
async function writeZip(c, prog, target) {
  const zip = downloadZip(entries(c, prog));
  if (target) { await zip.body.pipeTo(target); return; }
  const blob = await zip.blob();
  const a = h("a"); a.href = URL.createObjectURL(blob); a.download = c.folder + ".zip";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const keepAwake = async () => { try { return await navigator.wakeLock.request("screen"); } catch (e) { return null; } };

// 封存一本。必須在使用者按下按鈕後直接呼叫（瀏覽器規定「另存新檔」視窗要由點擊觸發）。
export async function archiveBook(bookId, title) {
  let target = null;
  try { target = await pickTarget(folderName(title, bookId) + ".zip"); }
  catch (e) { if (e.name === "AbortError") return; target = null; }
  const prog = progressBox("完整封存《" + title + "》"), wake = await keepAwake();
  try {
    const c = await collect(bookId);
    await writeZip(c, prog, target);
    prog.close();
    toast(prog.missing.length ? "封存完成，但有 " + prog.missing.length + " 個檔案下載失敗，清單寫在封存裡的「說明.txt」。" : "封存完成。解壓縮後打開 index.html 就能看。", 9000);
  } catch (e) {
    prog.close();
    try { if (target) await target.abort(); } catch (x) {}
    if (e.name === "AbortError") toast("已取消封存。");
    else toast("封存失敗：" + e.message, 9000);
  } finally { try { if (wake) await wake.release(); } catch (e) {} }
}

// 全部封存：每一本各自一個 ZIP。電腦版 Chrome／Edge 先選一個資料夾，全部存進去；
// 其他瀏覽器一本一本下載（瀏覽器可能會問「是否允許下載多個檔案」，請選允許）。
export async function archiveAll() {
  let dir = null;
  if (window.showDirectoryPicker) {
    try { dir = await window.showDirectoryPicker({ mode: "readwrite" }); }
    catch (e) { if (e.name === "AbortError") return; dir = null; }
  }
  let books;
  try { books = (await api("/api/books")).books; } catch (e) { toast("讀取日記清單失敗：" + e.message); return; }
  if (!books.length) { toast("還沒有任何日記。"); return; }
  const prog = progressBox("全部封存（共 " + books.length + " 本）"), wake = await keepAwake();
  const failed = [];
  let missing = 0;
  try {
    for (let i = 0; i < books.length; i++) {
      if (prog.cancelled) throw new DOMException("取消", "AbortError");
      const b = books[i];
      prog.sub("第 " + (i + 1) + " / " + books.length + " 本：《" + b.title + "》");
      prog.total = 0;
      let target = null;
      try {
        const c = await collect(b.id);
        target = dir ? await pickTarget(c.folder + ".zip", dir) : null;
        const inner = { ...prog, file: (k, n) => prog.set("第 " + (i + 1) + " / " + books.length + " 本：第 " + k + " / " + n + " 個檔案", (i + k / n) / books.length), bytes: () => {} };
        Object.defineProperty(inner, "cancelled", { get: () => prog.cancelled });
        await writeZip(c, inner, target);
        missing += (inner.missing || []).length;
      } catch (e) {
        try { if (target) await target.abort(); } catch (x) {}
        if (e.name === "AbortError") throw e;
        failed.push(b.title);
      }
    }
    prog.close();
    if (failed.length) toast("封存完成，但這幾本失敗了：" + failed.join("、") + "。可以到那本日記的選單單獨封存。", 12000);
    else toast("全部封存完成" + (missing ? "，有 " + missing + " 個檔案下載失敗（寫在各本的「說明.txt」）" : "") + "。把這些 ZIP 解壓縮到同一個資料夾，連結卡片就能互相打開。", 12000);
  } catch (e) {
    prog.close();
    toast(e.name === "AbortError" ? "已取消。已經完成的那幾本會保留。" : "封存失敗：" + e.message, 9000);
  } finally { try { if (wake) await wake.release(); } catch (e) {} }
}
