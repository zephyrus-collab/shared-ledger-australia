// 照片與影片：在裝置上壓縮後上傳。只傳壓縮版，原檔留在你自己的裝置上。
import { api, ApiError } from "./api.js";

const DISPLAY_LONG = 1600, THUMB_LONG = 480;
const VIDEO = { long: 1920, bitrate: 3_500_000, fps: 30, maxSeconds: 180, partBytes: 8 * 1024 * 1024 };

function toJpeg(source, sw, sh, long, quality) {
  const sc = Math.min(1, long / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(sw * sc)); c.height = Math.max(1, Math.round(sh * sc));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height); // 透明背景的圖片轉成白底
  ctx.drawImage(source, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) => {
    c.toBlob((b) => (b ? resolve({ blob: b, w: c.width, h: c.height }) : reject(new Error("無法壓縮這張圖片"))), "image/jpeg", quality);
  });
}

async function decode(file) {
  if (window.createImageBitmap) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close && bmp.close() };
    } catch (e) { /* 改用下面的方式 */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i); i.onerror = () => reject(new Error("這個瀏覽器無法讀取這張圖片"));
      i.src = url;
    });
    return { source: img, w: img.naturalWidth, h: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) { URL.revokeObjectURL(url); throw e; }
}

export const isImage = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|gif|webp|heic|heif|avif)$/i.test(f.name);
export const isPdf = (f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
export const isVideo = (f) => /^video\//.test(f.type) || /\.(mov|mp4|m4v|webm)$/i.test(f.name);

async function imageForm(file) {
  const d = await decode(file);
  try {
    const display = await toJpeg(d.source, d.w, d.h, DISPLAY_LONG, 0.85);
    const thumb = await toJpeg(d.source, d.w, d.h, THUMB_LONG, 0.8);
    const form = new FormData();
    form.append("file", display.blob, "d.jpg");
    form.append("thumb", thumb.blob, "t.jpg");
    form.append("w", String(display.w)); form.append("h", String(display.h));
    return form;
  } finally { d.close(); }
}

export async function uploadImage(pageId, file) {
  return (await api("/api/pages/" + pageId + "/media", { method: "POST", form: await imageForm(file) })).media;
}
export async function uploadCover(bookId, file) {
  return api("/api/books/" + bookId + "/cover", { method: "POST", form: await imageForm(file) });
}

/* ---------- PDF 附件 ---------- */
// 原檔照原樣上傳；另外在裝置上把第一頁畫成圖片，當作貼在頁面上的封面。
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
let pdfPromise = null;
function loadPdfJs() {
  return (pdfPromise = pdfPromise || import("/vendor/pdfjs/pdf.min.mjs").then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
    return lib;
  }));
}
// 第一頁畫不出來時（例如有密碼保護），改用一張寫著檔名的白紙。
function placeholderPage(name) {
  const c = document.createElement("canvas"); c.width = 848; c.height = 1200;
  const g = c.getContext("2d");
  g.fillStyle = "#fffdf8"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#c2553f"; g.fillRect(0, 0, c.width, 150);
  g.fillStyle = "#fff"; g.font = "bold 72px sans-serif"; g.textBaseline = "middle"; g.fillText("PDF", 60, 78);
  g.fillStyle = "#3a332c"; g.font = "44px sans-serif";
  let line = "", y = 300;
  for (const ch of name) {
    if (g.measureText(line + ch).width > c.width - 120) { g.fillText(line, 60, y); line = ""; y += 64; if (y > 700) break; }
    line += ch;
  }
  if (line && y <= 700) g.fillText(line, 60, y);
  return c;
}
async function firstPage(file) {
  let doc = null;
  try {
    const lib = await loadPdfJs();
    doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
    const page = await doc.getPage(1), base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(3, DISPLAY_LONG / Math.max(base.width, base.height)) });
    const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    return { canvas: c, pages: doc.numPages, drawn: true };
  } catch (e) {
    return { canvas: placeholderPage(file.name || "文件.pdf"), pages: doc ? doc.numPages : 0, drawn: false };
  } finally { try { if (doc) await doc.destroy(); } catch (e) {} }
}
export async function uploadPdf(pageId, file) {
  if (file.size > MAX_PDF_BYTES) throw new Error("PDF 不能超過 20 MB（這個檔案是 " + (file.size / 1048576).toFixed(1) + " MB）");
  const first = await firstPage(file), c = first.canvas;
  const display = await toJpeg(c, c.width, c.height, DISPLAY_LONG, 0.85);
  const thumb = await toJpeg(c, c.width, c.height, THUMB_LONG, 0.8);
  const form = new FormData();
  form.append("file", display.blob, "d.jpg");
  form.append("thumb", thumb.blob, "t.jpg");
  form.append("w", String(display.w)); form.append("h", String(display.h));
  form.append("pdf", file, "f.pdf");
  form.append("name", file.name || "文件.pdf");
  form.append("pages", String(first.pages));
  const r = await withRetry(() => api("/api/pages/" + pageId + "/pdf", { method: "POST", form }), 2);
  return { media: r.media, drawn: first.drawn };
}

/* ---------- 影片 ---------- */
let mbPromise = null;
const loadMediabunny = () => (mbPromise = mbPromise || import("/vendor/mediabunny.min.mjs"));

// 從壓縮好的影片抓一個畫面當封面圖。
function grabPoster(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob), v = document.createElement("video");
    const fail = () => { URL.revokeObjectURL(url); reject(new Error("無法產生影片的縮圖")); };
    const timer = setTimeout(fail, 15000);
    v.muted = true; v.playsInline = true; v.preload = "auto";
    v.addEventListener("error", () => { clearTimeout(timer); fail(); });
    v.addEventListener("loadeddata", () => { v.currentTime = Math.min(0.2, (v.duration || 1) / 2); }, { once: true });
    v.addEventListener("seeked", async () => {
      clearTimeout(timer);
      try {
        const display = await toJpeg(v, v.videoWidth, v.videoHeight, DISPLAY_LONG, 0.82);
        const thumb = await toJpeg(v, v.videoWidth, v.videoHeight, THUMB_LONG, 0.8);
        resolve({ display, thumb });
      } catch (e) { reject(e); } finally { URL.revokeObjectURL(url); }
    }, { once: true });
    v.src = url;
  });
}

async function withRetry(fn, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); }
    catch (e) { last = e; if (e instanceof ApiError && e.status >= 400 && e.status < 500) throw e; await new Promise((r) => setTimeout(r, 800 * (i + 1))); }
  }
  throw last;
}

// onProgress(階段文字, 0 到 1)
export async function uploadVideo(pageId, file, onProgress = () => {}) {
  if (!("VideoEncoder" in window) || !("VideoDecoder" in window)) throw new Error("這個瀏覽器不支援在裝置上壓縮影片，請改用 Chrome 或更新瀏覽器");
  const MB = await loadMediabunny();
  const probe = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  const vt = await probe.getPrimaryVideoTrack();
  if (!vt) throw new Error("這個檔案裡找不到影像");
  const seconds = await probe.computeDuration();
  if (seconds > VIDEO.maxSeconds + 3) throw new Error("影片長度是 " + Math.round(seconds) + " 秒，超過 3 分鐘的上限");
  const scale = Math.min(1, VIDEO.long / Math.max(vt.displayWidth, vt.displayHeight));
  const w = Math.max(2, Math.round(vt.displayWidth * scale / 2) * 2), h = Math.max(2, Math.round(vt.displayHeight * scale / 2) * 2);

  const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
  const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: "in-memory" }), target: new MB.BufferTarget() });
  const conv = await MB.Conversion.init({
    input, output, showWarnings: false,
    video: { width: w, height: h, fit: "contain", codec: "avc", bitrate: VIDEO.bitrate, frameRate: VIDEO.fps, forceTranscode: true },
  });
  const dropped = conv.discardedTracks || [];
  if (!conv.isValid || dropped.some((d) => d.track && d.track.type === "video")) throw new Error("這台裝置無法轉換這支影片");
  const silent = dropped.some((d) => d.track && d.track.type === "audio");
  conv.onProgress = (x) => onProgress("壓縮影片", x);
  onProgress("壓縮影片", 0);
  await conv.execute();
  const blob = new Blob([output.target.buffer], { type: "video/mp4" });

  onProgress("準備上傳", 0);
  const poster = await grabPoster(blob);
  const form = new FormData();
  form.append("file", poster.display.blob, "d.jpg");
  form.append("thumb", poster.thumb.blob, "t.jpg");
  form.append("w", String(w)); form.append("h", String(h));
  form.append("bytes", String(blob.size)); form.append("duration", String(Math.min(seconds, 185)));
  const start = await withRetry(() => api("/api/pages/" + pageId + "/video/start", { method: "POST", form }));

  // 分段上傳：某一段失敗只重傳那一段。
  const total = Math.ceil(blob.size / VIDEO.partBytes), parts = [];
  for (let i = 0; i < total; i++) {
    onProgress("上傳影片", i / total);
    const piece = blob.slice(i * VIDEO.partBytes, (i + 1) * VIDEO.partBytes);
    const path = "/api/uploads/" + start.mediaId + "/part?n=" + (i + 1) + "&u=" + encodeURIComponent(start.uploadId);
    parts.push(await withRetry(() => api(path, { method: "PUT", raw: piece })));
  }
  onProgress("上傳影片", 1);
  const done = await withRetry(() => api("/api/pages/" + pageId + "/video/complete", {
    method: "POST", json: { mediaId: start.mediaId, uploadId: start.uploadId, parts, w, h, duration: Math.min(seconds, 185) },
  }));
  return { media: done.media, silent };
}

export function fmtDuration(s) {
  s = Math.round(s || 0);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
