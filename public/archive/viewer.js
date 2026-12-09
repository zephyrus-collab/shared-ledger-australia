// 完整封存裡的閱讀程式（離線用），也是分享頁面的閱讀程式（ARCHIVE.mode === "share"，見 public/js/share.js）。
// 這個檔案會原封不動放進每一份封存的 index.html 裡，在使用者電腦上直接用瀏覽器打開，不連網路。
// 它在 ui.js、layout.js、render.js 之後執行（打包方式見 public/js/archive.js 的 bundle），
// 透過 M_ui、M_render、M_api 取用那些程式；日記內容在 ARCHIVE 變數裡。
// 注意：這裡刻意寫成舊式的寫法（var、function），不用 import/export，
// 因為瀏覽器不允許從「本機檔案」載入模組程式。
(function () {
  "use strict";
  var D = window.ARCHIVE, book = D.book, pages = D.pages, shared = D.mode === "share";
  var h = M_ui.h, btn = M_ui.btn, toast = M_ui.toast, mediaUrl = M_api.mediaUrl;
  var renderPage = M_render.renderPage, linkFace = M_render.linkFace;
  var $ = function (id) { return document.getElementById(id); };

  document.title = book.title + (shared ? "（Memosaic）" : "（Memosaic 封存）");
  var app = $("app");
  var head = h("header", "arc-head");
  head.appendChild(h("h1", "", book.title));
  var dates = pages.map(function (p) { return p.date; }).filter(Boolean).sort();
  var fmt = function (d) { return d.replace(/-/g, "."); };
  var meta = [dates.length ? (dates[0] === dates[dates.length - 1] ? fmt(dates[0]) : fmt(dates[0]) + " – " + fmt(dates[dates.length - 1])) : "",
    "共 " + pages.length + " 頁", shared ? "" : "封存於 " + fmt(D.exportedAt.slice(0, 10))].filter(Boolean).join(" · ");
  head.appendChild(h("p", "soft", meta));
  head.appendChild(h("p", "soft small", shared ? "有人和你分享了這本日記。點照片可以放大，點影片可以播放。" : "這是 Memosaic 日記的離線封存。點照片可以放大，點影片可以播放。"));
  app.appendChild(head);

  var wrap = h("main", "arc-pages");
  pages.forEach(function (p, i) {
    wrap.appendChild(renderPage(p, {
      book: book, index: i, prev: i > 0 ? pages[i - 1] : null, editing: false, current: true,
      onOpen: function (mi) { openLb(i, mi); }, onReadMore: function () { openReader(i); },
      onCaption: function () {}, onLink: openLink,
    }));
  });
  app.appendChild(wrap);

  /* ---------- 連結卡片：打開同一個資料夾裡另一本的封存 ---------- */
  // 每一份封存的資料夾裡都有一個 memosaic-archive.png。先試著載入那本封存的這個小圖：
  // 載得到，代表那本也解壓縮在旁邊，就跳過去；兩種常見的資料夾擺法都試試看。
  function openLink(m) {
    var t = m.target;
    if (!t || t.deleted) return;
    if (shared) { if (t.share) location.href = "/s/" + encodeURIComponent(t.share); return; }
    if (!t.folder) { toast("這本封存沒有記錄那本日記的位置。"); return; }
    var tries = ["../" + t.folder + "/", "../../" + t.folder + "/" + t.folder + "/"];
    (function next(i) {
      if (i >= tries.length) {
        toast("找不到《" + t.title + "》的封存。請把那本也封存下來，解壓縮到和這本相同的資料夾裡。", 8000);
        return;
      }
      var probe = new Image();
      probe.onload = function () { location.href = tries[i] + "index.html"; };
      probe.onerror = function () { next(i + 1); };
      probe.src = tries[i] + "memosaic-archive.png";
    })(0);
  }

  /* ---------- 放大瀏覽 ---------- */
  var lb = { page: 0, idx: 0 };
  function showLb() {
    var list = pages[lb.page].media, m = list[lb.idx], stage = $("lb-stage");
    stage.querySelectorAll("video").forEach(function (v) { try { v.pause(); } catch (e) {} });
    stage.textContent = "";
    if (m.kind === "link") {
      var face = linkFace(m, "d"); face.classList.add("big"); stage.appendChild(face);
      if (!(m.target && m.target.deleted)) {
        var lbar = h("div", "lb-doc");
        lbar.appendChild(btn("btn primary", "打開這本日記", function () { openLink(m); }));
        stage.appendChild(lbar);
      }
    } else if (m.kind === "video") {
      var v = h("video"); v.src = mediaUrl(m.id, "v"); v.poster = mediaUrl(m.id, "d");
      v.controls = true; v.playsInline = true; v.setAttribute("playsinline", ""); stage.appendChild(v);
    } else {
      var im = h("img"); im.src = mediaUrl(m.id, "d"); im.alt = m.caption || "照片"; stage.appendChild(im);
    }
    $("lb-cap").textContent = m.caption || "";
    if (m.kind === "pdf") {
      var bar = h("div", "lb-doc");
      var open = h("a", "btn primary", "打開 PDF" + (m.docPages ? "（" + m.docPages + " 頁）" : ""));
      open.href = mediaUrl(m.id, "f"); open.target = "_blank"; open.rel = "noopener";
      bar.appendChild(open);
      stage.appendChild(bar);
      if (m.name) $("lb-cap").textContent = (m.caption && m.name.replace(/\.pdf$/i, "") !== m.caption ? m.caption + "　" : "") + m.name;
    }
    $("lb-count").textContent = (lb.idx + 1) + " / " + list.length;
    $("lb-prev").disabled = lb.idx === 0;
    $("lb-next").disabled = lb.idx === list.length - 1;
  }
  function openLb(pi, idx) {
    wrap.querySelectorAll("video").forEach(function (v) { try { v.pause(); } catch (e) {} });
    lb.page = pi; lb.idx = idx; $("lb").hidden = false; showLb(); $("lb-close").focus();
  }
  function closeLb() {
    $("lb").hidden = true;
    $("lb-stage").querySelectorAll("video").forEach(function (v) { try { v.pause(); } catch (e) {} });
    $("lb-stage").textContent = "";
  }
  function step(d) {
    var n = pages[lb.page].media.length, i = Math.max(0, Math.min(n - 1, lb.idx + d));
    if (i !== lb.idx) { lb.idx = i; showLb(); }
  }
  $("lb-close").addEventListener("click", closeLb);
  $("lb-prev").addEventListener("click", function () { step(-1); });
  $("lb-next").addEventListener("click", function () { step(1); });
  // 手機：左右滑動換下一張
  var sx = null;
  $("lb-stage").addEventListener("touchstart", function (ev) { sx = ev.touches[0].clientX; }, { passive: true });
  $("lb-stage").addEventListener("touchend", function (ev) {
    if (sx == null) return;
    var dx = ev.changedTouches[0].clientX - sx; sx = null;
    if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
  });

  /* ---------- 繼續閱讀 ---------- */
  function openReader(i) {
    var p = pages[i];
    $("rd-meta").textContent = [p.title, p.date ? fmt(p.date) : "", p.place].filter(Boolean).join(" · ");
    $("rd-text").textContent = p.text;
    $("reader").hidden = false; $("rd-close").focus();
  }
  function closeReader() { $("reader").hidden = true; }
  $("rd-close").addEventListener("click", closeReader);
  $("reader").addEventListener("click", function (ev) { if (ev.target === $("reader")) closeReader(); });

  // 從匯出 PDF 上的 QR code 進來（網址帶 ?v=<影片編號前幾碼>）：直接打開那支影片。
  if (D.openMedia) {
    pages.some(function (p, pi) {
      var mi = p.media.findIndex(function (m) { return m.id.indexOf(D.openMedia) === 0; });
      if (mi < 0) return false;
      var sec = wrap.children[pi]; if (sec && sec.scrollIntoView) sec.scrollIntoView();
      openLb(pi, mi); return true;
    });
  }

  document.addEventListener("keydown", function (ev) {
    if (!$("lb").hidden) {
      if (ev.key === "Escape") closeLb();
      else if (ev.key === "ArrowLeft") step(-1);
      else if (ev.key === "ArrowRight") step(1);
    } else if (!$("reader").hidden && ev.key === "Escape") closeReader();
  });
})();
