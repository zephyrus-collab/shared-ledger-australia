// 分享頁面的進入點（public/share.html）。
// 讀取分享的內容，接著交給和「完整封存」同一個閱讀程式（public/archive/viewer.js）來畫，
// 所以分享頁面和封存看起來一樣：所有頁面由上往下排成一欄，手機上也好讀。
import * as ui from "./ui.js";
import * as render from "./render.js";
import { setMediaRoot, mediaUrl } from "./api.js";

const token = decodeURIComponent((location.pathname.match(/^\/s\/([^/]+)/) || [])[1] || "");
const app = document.getElementById("app");
const say = (text) => { app.textContent = ""; const p = ui.h("p", "arc-msg", text); app.appendChild(p); };

(async () => {
  let res, data = {};
  try { res = await fetch("/api/share/" + encodeURIComponent(token), { cache: "no-store" }); data = await res.json(); }
  catch (e) { say("連不上伺服器，請稍後再試。"); return; }
  if (!res.ok) { say(data.error || "這個分享連結已經失效。"); return; }
  setMediaRoot("/api/share/" + encodeURIComponent(token) + "/m/");
  app.textContent = "";
  // viewer.js 是一般的程式（不是模組），透過這幾個全域變數取用畫頁面的程式和日記內容。
  Object.assign(window, {
    M_ui: ui, M_render: render, M_api: { mediaUrl },
    ARCHIVE: { mode: "share", book: data.book, pages: data.pages, openMedia: new URLSearchParams(location.search).get("v") || "" },
  });
  const s = document.createElement("script");
  s.src = "/archive/viewer.js";
  document.body.appendChild(s);
})();
