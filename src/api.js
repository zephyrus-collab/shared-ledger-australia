// 日記、頁面、照片與影片的後端功能。所有函式都假設呼叫前已確認登入。
import { ensureSchema } from "./db.js";
import * as trash from "./trash.js";
import * as lock from "./lock.js";
import * as finder from "./search.js";
import * as sharing from "./share.js";

const MAX_TITLE = 60, MAX_TEXT = 2000, MAX_PLACE = 30, MAX_PAGE_TITLE = 30, MAX_CAPTION = 40, MAX_MEDIA_PER_PAGE = 60;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024, MAX_THUMB_BYTES = 400 * 1024, MAX_LAYOUT_BYTES = 60 * 1024;
const MAX_PDF_BYTES = 20 * 1024 * 1024, MAX_NAME = 120;
const MAX_VIDEO_BYTES = 130 * 1024 * 1024, MAX_VIDEO_SECONDS = 185, MAX_PART_BYTES = 12 * 1024 * 1024;

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const bad = (msg) => new HttpError(400, msg);
const notFound = () => new HttpError(404, "找不到這筆資料");
const now = () => Date.now();
const uid = () => crypto.randomUUID();
const str = (v, max) => String(v == null ? "" : v).slice(0, max);
const isDate = (v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v);
const isId = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);
// d = 顯示用大圖、t = 縮圖、v = 影片、f = PDF 原檔
export const keyOf = (id, variant) => `m/${id}/${variant}.${variant === "v" ? "mp4" : variant === "f" ? "pdf" : "jpg"}`;

function pageOut(row, media) {
  let layout = null;
  try { layout = row.layout ? JSON.parse(row.layout) : null; } catch (e) {}
  return { id: row.id, pos: row.pos, title: row.title || "", date: row.date, place: row.place, text: row.text, mode: row.mode, layout, rev: row.rev, media: media || [] };
}
const mediaOut = (m) => ({ id: m.id, kind: m.kind, w: m.w, h: m.h, caption: m.caption, duration: m.duration || 0, name: m.name || "", docPages: m.doc_pages || 0,
  ...(m.kind === "link" ? { targetId: m.target_book_id } : {}), ...(m.kind === "pdf" ? { public: !!m.public } : {}) });

async function getBook(db, id) {
  const b = await db.prepare("SELECT * FROM books WHERE id = ?1 AND deleted_at IS NULL").bind(id).first();
  if (!b) throw notFound();
  return b;
}
async function getPage(db, id) {
  const p = await db.prepare(
    "SELECT p.* FROM pages p JOIN books b ON b.id = p.book_id WHERE p.id = ?1 AND p.deleted_at IS NULL AND b.deleted_at IS NULL").bind(id).first();
  if (!p) throw notFound();
  return p;
}
async function pageMedia(db, pageId) {
  const r = await db.prepare("SELECT * FROM media WHERE page_id = ?1 AND deleted_at IS NULL ORDER BY pos, created_at").bind(pageId).all();
  return withLinks(db, r.results.map(mediaOut));
}

/* ---------- 連結卡片 ---------- */
// 連結卡片是 media 表裡 kind = 'link' 的一列，target_book_id 指向另一本日記，沒有任何檔案。
// 讀出來時補上那本日記現在的書名、封面、是否在垃圾桶（target）。
// 那本日記已經被永久清除（資料庫裡找不到）時，卡片直接不回傳，畫面上就消失了。
export const COVER_SQL = `COALESCE(
  (SELECT c.id FROM media c WHERE c.id = b.cover_id AND c.deleted_at IS NULL),
  (SELECT m.id FROM media m JOIN pages p ON p.id = m.page_id
    WHERE p.book_id = b.id AND p.deleted_at IS NULL AND m.deleted_at IS NULL AND m.kind <> 'link'
    ORDER BY p.pos, m.pos LIMIT 1))`;
export async function withLinks(db, list) {
  const ids = [...new Set(list.filter((m) => m.kind === "link").map((m) => m.targetId))];
  if (!ids.length) return list;
  const r = await db.prepare("SELECT b.id, b.title, b.deleted_at, " + COVER_SQL + " AS cover FROM books b WHERE b.id IN (" + ids.map((_, i) => "?" + (i + 1)).join(",") + ")").bind(...ids).all();
  const found = new Map(r.results.map((b) => [b.id, { id: b.id, title: b.title, cover: b.cover || null, deleted: !!b.deleted_at }]));
  return list.filter((m) => m.kind !== "link" || found.has(m.targetId)).map((m) => (m.kind === "link" ? { ...m, target: found.get(m.targetId) } : m));
}
export async function addLink(env, pageId, body) {
  const p = await getPage(env.DB, pageId);
  const targetId = str(body.bookId, 64);
  if (targetId === p.book_id) throw bad("不能連結到同一本日記");
  const t = await env.DB.prepare("SELECT id FROM books WHERE id = ?1 AND deleted_at IS NULL").bind(targetId).first();
  if (!t) throw notFound();
  const pos = await pageRoom(env.DB, pageId);
  const id = uid();
  // 卡片固定是直式（像一本書），寬高只用來決定排版比例。
  await env.DB.prepare(`INSERT INTO media (id, book_id, page_id, kind, pos, w, h, bytes, caption, target_book_id, created_by, created_at)
     VALUES (?1, ?2, ?3, 'link', ?4, 900, 1200, 0, '', ?5, '', ?6)`).bind(id, p.book_id, pageId, pos, targetId, now()).run();
  const [m] = await withLinks(env.DB, [{ id, kind: "link", w: 900, h: 1200, caption: "", duration: 0, name: "", docPages: 0, targetId }]);
  return { media: m };
}

/* ---------- 日記 ---------- */
export async function listBooks(env, sid) {
  const r = await env.DB.prepare(`
    SELECT b.id, b.title, b.updated_at,
      (b.lock_holder IS NOT NULL AND b.lock_holder <> ?1 AND b.lock_until >= ?2) AS locked,
      (SELECT COUNT(*) FROM pages p WHERE p.book_id = b.id AND p.deleted_at IS NULL) AS page_count,
      (SELECT MIN(p.date) FROM pages p WHERE p.book_id = b.id AND p.deleted_at IS NULL AND p.date <> '') AS date_from,
      (SELECT MAX(p.date) FROM pages p WHERE p.book_id = b.id AND p.deleted_at IS NULL AND p.date <> '') AS date_to,
      ${COVER_SQL} AS cover
    FROM books b WHERE b.deleted_at IS NULL ORDER BY b.updated_at DESC`).bind(sid || "", Date.now()).all();
  return { books: r.results.map((b) => ({ ...b, locked: !!b.locked })) };
}

export async function createBook(env, body) {
  const title = str(body.title, MAX_TITLE).trim();
  if (!title) throw bad("請輸入書名");
  const id = uid(), pageId = uid(), t = now();
  const date = isDate(body.date || "") ? (body.date || "") : "";
  await env.DB.batch([
    env.DB.prepare("INSERT INTO books (id, title, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)").bind(id, title, t),
    env.DB.prepare("INSERT INTO pages (id, book_id, pos, date, created_at, updated_at) VALUES (?1, ?2, 1, ?3, ?4, ?4)").bind(pageId, id, date, t),
  ]);
  await finder.reindexBook(env, id, title);
  await finder.reindexPages(env, [pageId]);
  return readBook(env, id, "");
}

export async function readBook(env, id, sid) {
  const b = await getBook(env.DB, id);
  const lockedByOther = !!(b.lock_holder && b.lock_holder !== sid && b.lock_until >= Date.now());
  const [pages, media, cover] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM pages WHERE book_id = ?1 AND deleted_at IS NULL ORDER BY pos, created_at").bind(id),
    env.DB.prepare("SELECT * FROM media WHERE book_id = ?1 AND deleted_at IS NULL AND page_id IS NOT NULL ORDER BY pos, created_at").bind(id),
    env.DB.prepare("SELECT id FROM media WHERE id = ?1 AND deleted_at IS NULL").bind(b.cover_id || ""),
  ]);
  const byPage = new Map();
  for (const m of await withLinks(env.DB, media.results.map((x) => ({ ...mediaOut(x), _page: x.page_id })))) {
    if (!byPage.has(m._page)) byPage.set(m._page, []);
    const { _page, ...out } = m;
    byPage.get(m._page).push(out);
  }
  return {
    book: { id: b.id, title: b.title, hasCover: cover.results.length > 0, lockedByOther },
    pages: pages.results.map((p) => pageOut(p, byPage.get(p.id))),
  };
}

export async function updateBook(env, id, body) {
  await getBook(env.DB, id);
  const title = str(body.title, MAX_TITLE).trim();
  if (!title) throw bad("請輸入書名");
  await env.DB.prepare("UPDATE books SET title = ?2, updated_at = ?3 WHERE id = ?1").bind(id, title, now()).run();
  await finder.reindexBook(env, id, title);
  return { book: { id, title } };
}

// 刪除只是做記號，資料和檔案都還在，可以從垃圾桶救回；30 天後才會永久清除。
export async function deleteBook(env, id) {
  await getBook(env.DB, id);
  await env.DB.prepare("UPDATE books SET deleted_at = ?2 WHERE id = ?1").bind(id, now()).run();
  return { ok: true };
}

// 調整頁面順序：依送來的順序重新編號。
export async function reorderPages(env, bookId, body) {
  await getBook(env.DB, bookId);
  const ids = Array.isArray(body.pageIds) ? body.pageIds.filter(isId) : [];
  const rows = (await env.DB.prepare("SELECT id FROM pages WHERE book_id = ?1 AND deleted_at IS NULL").bind(bookId).all()).results;
  const have = new Set(rows.map((r) => r.id));
  if (ids.length !== have.size || new Set(ids).size !== ids.length || !ids.every((i) => have.has(i))) throw bad("頁面清單不一致，請重新整理後再試");
  const t = now();
  const stmts = ids.map((pid, i) => env.DB.prepare("UPDATE pages SET pos = ?2 WHERE id = ?1 AND book_id = ?3").bind(pid, i + 1, bookId));
  stmts.push(env.DB.prepare("UPDATE books SET updated_at = ?2 WHERE id = ?1").bind(bookId, t));
  await env.DB.batch(stmts);
  return { ok: true };
}

/* ---------- 封面 ---------- */
export async function setCover(env, bookId, form, user) {
  const b = await getBook(env.DB, bookId);
  const { fb, tb, w, h } = await readImageForm(form);
  const id = uid(), t = now();
  await putImages(env, id, fb, tb);
  const stmts = [
    env.DB.prepare("INSERT INTO media (id, book_id, page_id, kind, pos, w, h, bytes, created_by, created_at) VALUES (?1, ?2, NULL, 'cover', 0, ?3, ?4, ?5, ?6, ?7)")
      .bind(id, bookId, w, h, fb.byteLength + tb.byteLength, user.email || "", t),
    env.DB.prepare("UPDATE books SET cover_id = ?2, updated_at = ?3 WHERE id = ?1").bind(bookId, id, t),
  ];
  // 換掉的舊封面直接做刪除記號，之後由自動清除處理。
  if (b.cover_id) stmts.push(env.DB.prepare("UPDATE media SET deleted_at = ?2 WHERE id = ?1 AND kind = 'cover'").bind(b.cover_id, t));
  await env.DB.batch(stmts);
  return { cover: id };
}
export async function clearCover(env, bookId) {
  const b = await getBook(env.DB, bookId);
  const t = now();
  const stmts = [env.DB.prepare("UPDATE books SET cover_id = NULL, updated_at = ?2 WHERE id = ?1").bind(bookId, t)];
  if (b.cover_id) stmts.push(env.DB.prepare("UPDATE media SET deleted_at = ?2 WHERE id = ?1 AND kind = 'cover'").bind(b.cover_id, t));
  await env.DB.batch(stmts);
  return { ok: true };
}

/* ---------- 頁面 ---------- */
export async function createPage(env, bookId, body) {
  await getBook(env.DB, bookId);
  const rows = (await env.DB.prepare("SELECT id, pos, date, place FROM pages WHERE book_id = ?1 AND deleted_at IS NULL ORDER BY pos, created_at").bind(bookId).all()).results;
  let pos = 1, date = "", place = "";
  if (rows.length) {
    let i = rows.findIndex((r) => r.id === body.after);
    if (i < 0) i = rows.length - 1;
    const a = rows[i], b = rows[i + 1];
    pos = b ? (a.pos + b.pos) / 2 : a.pos + 1;
    date = a.date; place = a.place; // 新的一頁沿用上一頁的日期和地點
  }
  const id = uid(), t = now();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO pages (id, book_id, pos, date, place, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)").bind(id, bookId, pos, date, place, t),
    env.DB.prepare("UPDATE books SET updated_at = ?2 WHERE id = ?1").bind(bookId, t),
  ]);
  await finder.reindexPages(env, [id]);
  return { page: pageOut(await getPage(env.DB, id), []) };
}

export async function updatePage(env, id, body) {
  const p = await getPage(env.DB, id);
  // 版本號不符，代表這一頁在別的裝置被改過。回傳對方的內容，由使用者決定保留哪一份。
  if (!body.force && Number(body.rev) !== p.rev) {
    throw new HttpError(409, "這一頁在另一台裝置被修改過", { page: pageOut(p, await pageMedia(env.DB, id)) });
  }
  const date = body.date == null ? p.date : String(body.date);
  if (!isDate(date)) throw bad("日期格式不正確");
  const place = body.place == null ? p.place : str(body.place, MAX_PLACE).trim();
  const title = body.title == null ? (p.title || "") : str(body.title, MAX_PAGE_TITLE).trim();
  const text = body.text == null ? p.text : str(body.text, MAX_TEXT);
  const mode = body.mode == null ? p.mode : (body.mode === "mosaic" ? "mosaic" : "feature");
  let layout = p.layout;
  if (body.layout !== undefined) {
    layout = body.layout == null ? null : JSON.stringify(body.layout);
    if (layout && layout.length > MAX_LAYOUT_BYTES) throw bad("版面資料太大");
  }
  const t = now(), rev = p.rev + 1;
  const stmts = [
    env.DB.prepare("UPDATE pages SET date = ?2, place = ?3, text = ?4, mode = ?5, layout = ?6, rev = ?7, updated_at = ?8, title = ?9 WHERE id = ?1")
      .bind(id, date, place, text, mode, layout, rev, t, title),
    env.DB.prepare("UPDATE books SET updated_at = ?2 WHERE id = ?1").bind(p.book_id, t),
  ];
  if (Array.isArray(body.mediaOrder)) {
    body.mediaOrder.slice(0, MAX_MEDIA_PER_PAGE).forEach((mid, i) => {
      stmts.push(env.DB.prepare("UPDATE media SET pos = ?3 WHERE id = ?1 AND page_id = ?2").bind(String(mid), id, i + 1));
    });
  }
  await env.DB.batch(stmts);
  if (text !== p.text || place !== p.place || title !== (p.title || "") || p.search == null) await finder.reindexPages(env, [id]);
  return { page: pageOut(await getPage(env.DB, id), await pageMedia(env.DB, id)) };
}

export async function deletePage(env, id) {
  const p = await getPage(env.DB, id);
  const t = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE pages SET deleted_at = ?2 WHERE id = ?1").bind(id, t),
    env.DB.prepare("UPDATE books SET updated_at = ?2 WHERE id = ?1").bind(p.book_id, t),
  ]);
  return { ok: true };
}

// 把一頁移到另一本的最後面，頁面上的照片和影片跟著走。
export async function movePage(env, id, body) {
  const p = await getPage(env.DB, id);
  const target = await getBook(env.DB, String(body.bookId || ""));
  if (target.id === p.book_id) throw bad("這一頁已經在這本日記裡");
  const last = await env.DB.prepare("SELECT COALESCE(MAX(pos), 0) AS m FROM pages WHERE book_id = ?1 AND deleted_at IS NULL").bind(target.id).first();
  const t = now();
  await env.DB.batch([
    env.DB.prepare("UPDATE pages SET book_id = ?2, pos = ?3, updated_at = ?4 WHERE id = ?1").bind(id, target.id, last.m + 1, t),
    env.DB.prepare("UPDATE media SET book_id = ?2 WHERE page_id = ?1").bind(id, target.id),
    env.DB.prepare("UPDATE books SET updated_at = ?3 WHERE id IN (?1, ?2)").bind(p.book_id, target.id, t),
  ]);
  return { ok: true };
}

/* ---------- 照片 ---------- */
const isJpeg = (buf) => { const b = new Uint8Array(buf.slice(0, 3)); return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff; };

async function readImageForm(form) {
  const file = form.get("file"), thumb = form.get("thumb");
  const w = Math.round(Number(form.get("w"))), h = Math.round(Number(form.get("h")));
  if (!file || !thumb || typeof file === "string" || typeof thumb === "string") throw bad("缺少檔案");
  if (!(w > 0 && h > 0 && w <= 8000 && h <= 8000)) throw bad("圖片尺寸不正確");
  if (file.size > MAX_IMAGE_BYTES || thumb.size > MAX_THUMB_BYTES) throw new HttpError(413, "檔案太大");
  const [fb, tb] = await Promise.all([file.arrayBuffer(), thumb.arrayBuffer()]);
  if (!isJpeg(fb) || !isJpeg(tb)) throw bad("只接受 JPEG 圖片");
  return { fb, tb, w, h };
}
async function putImages(env, id, fb, tb) {
  const meta = { httpMetadata: { contentType: "image/jpeg" } };
  await Promise.all([env.MEDIA.put(keyOf(id, "d"), fb, meta), env.MEDIA.put(keyOf(id, "t"), tb, meta)]);
}
async function pageRoom(db, pageId) {
  const c = await db.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(pos), 0) AS maxpos FROM media WHERE page_id = ?1 AND deleted_at IS NULL").bind(pageId).first();
  if (c.n >= MAX_MEDIA_PER_PAGE) throw bad("一頁最多放 " + MAX_MEDIA_PER_PAGE + " 個");
  return c.maxpos + 1;
}

export async function uploadImage(env, pageId, form, user) {
  const p = await getPage(env.DB, pageId);
  const { fb, tb, w, h } = await readImageForm(form);
  const pos = await pageRoom(env.DB, pageId);
  const id = uid(), t = now();
  await putImages(env, id, fb, tb);
  await env.DB.prepare(
    "INSERT INTO media (id, book_id, page_id, kind, pos, w, h, bytes, created_by, created_at) VALUES (?1, ?2, ?3, 'image', ?4, ?5, ?6, ?7, ?8, ?9)")
    .bind(id, p.book_id, pageId, pos, w, h, fb.byteLength + tb.byteLength, user.email || "", t).run();
  return { media: { id, kind: "image", w, h, caption: "", duration: 0 } };
}

/* ---------- PDF 附件 ---------- */
// PDF 原檔照原樣存（不壓縮），另外存一張第一頁的圖片當封面，是在使用者的裝置上產生的。
export async function uploadPdf(env, pageId, form, user) {
  const p = await getPage(env.DB, pageId);
  const { fb, tb, w, h } = await readImageForm(form);
  const pdf = form.get("pdf");
  if (!pdf || typeof pdf === "string") throw bad("缺少檔案");
  if (pdf.size > MAX_PDF_BYTES) throw new HttpError(413, "PDF 不能超過 20 MB");
  const head = new TextDecoder("latin1").decode(await pdf.slice(0, 1024).arrayBuffer());
  if (!head.includes("%PDF-")) throw bad("這個檔案不是 PDF");
  const name = str(form.get("name"), MAX_NAME).replace(/[\\/\u0000-\u001f]/g, " ").trim() || "文件.pdf";
  const docPages = clampInt(form.get("pages"), 0, 100000);
  const pos = await pageRoom(env.DB, pageId);
  const id = uid(), t = now();
  const caption = str(name.replace(/\.pdf$/i, ""), MAX_CAPTION);
  await putImages(env, id, fb, tb);
  await env.MEDIA.put(keyOf(id, "f"), pdf, { httpMetadata: { contentType: "application/pdf" } });
  await env.DB.prepare(
    `INSERT INTO media (id, book_id, page_id, kind, pos, w, h, bytes, caption, name, doc_pages, created_by, created_at)
     VALUES (?1, ?2, ?3, 'pdf', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`)
    .bind(id, p.book_id, pageId, pos, w, h, fb.byteLength + tb.byteLength + pdf.size, caption, name, docPages, user.email || "", t).run();
  await finder.reindexPages(env, [pageId]);
  return { media: { id, kind: "pdf", w, h, caption, duration: 0, name, docPages } };
}
const clampInt = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo; };

/* ---------- 影片：分段上傳 ---------- */
// 1. start：先存封面圖（影片的第一個畫面），開一個分段上傳。
// 2. part：一段一段傳，某一段失敗可以只重傳那一段。
// 3. complete：全部傳完才寫進資料庫。沒完成的上傳不會出現在日記裡，殘留的檔案由一致性檢查清掉。
export async function videoStart(env, pageId, form) {
  await getPage(env.DB, pageId);
  await pageRoom(env.DB, pageId);
  const { fb, tb } = await readImageForm(form);
  const bytes = Number(form.get("bytes")), duration = Number(form.get("duration"));
  if (!(bytes > 0 && bytes <= MAX_VIDEO_BYTES)) throw new HttpError(413, "影片檔案太大");
  if (!(duration > 0 && duration <= MAX_VIDEO_SECONDS)) throw bad("影片長度超過 3 分鐘");
  const id = uid();
  await putImages(env, id, fb, tb);
  const mp = await env.MEDIA.createMultipartUpload(keyOf(id, "v"), { httpMetadata: { contentType: "video/mp4" } });
  return { mediaId: id, uploadId: mp.uploadId };
}

export async function videoPart(env, mediaId, url, request) {
  const uploadId = url.searchParams.get("u") || "", n = Number(url.searchParams.get("n"));
  if (!isId(mediaId) || !uploadId || !(n >= 1 && n <= 100)) throw bad("上傳參數不正確");
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > MAX_PART_BYTES) throw new HttpError(413, "分段大小不正確");
  const mp = env.MEDIA.resumeMultipartUpload(keyOf(mediaId, "v"), uploadId);
  let part;
  try { part = await mp.uploadPart(n, buf); } catch (e) { throw bad("這一段上傳失敗，請重試"); }
  return { partNumber: part.partNumber, etag: part.etag };
}

export async function videoComplete(env, pageId, body, user) {
  const p = await getPage(env.DB, pageId);
  const id = String(body.mediaId || ""), uploadId = String(body.uploadId || "");
  const w = Math.round(Number(body.w)), h = Math.round(Number(body.h)), duration = Number(body.duration);
  if (!isId(id) || !uploadId || !Array.isArray(body.parts) || !body.parts.length) throw bad("上傳參數不正確");
  if (!(w > 0 && h > 0 && w <= 8000 && h <= 8000) || !(duration > 0 && duration <= MAX_VIDEO_SECONDS)) throw bad("影片資訊不正確");
  const pos = await pageRoom(env.DB, pageId);
  const mp = env.MEDIA.resumeMultipartUpload(keyOf(id, "v"), uploadId);
  let obj;
  try { obj = await mp.complete(body.parts.map((x) => ({ partNumber: Number(x.partNumber), etag: String(x.etag) }))); }
  catch (e) { throw bad("影片合併失敗，請重新上傳"); }
  // 確認真的是 MP4，而且大小在限制內。
  const head = await env.MEDIA.get(keyOf(id, "v"), { range: { offset: 0, length: 12 } });
  const sig = head ? new TextDecoder().decode(new Uint8Array(await head.arrayBuffer()).slice(4, 8)) : "";
  if (sig !== "ftyp" || obj.size > MAX_VIDEO_BYTES) {
    await env.MEDIA.delete([keyOf(id, "v"), keyOf(id, "d"), keyOf(id, "t")]);
    throw bad("這不是可用的影片檔");
  }
  await env.DB.prepare(
    "INSERT INTO media (id, book_id, page_id, kind, pos, w, h, bytes, duration, created_by, created_at) VALUES (?1, ?2, ?3, 'video', ?4, ?5, ?6, ?7, ?8, ?9, ?10)")
    .bind(id, p.book_id, pageId, pos, w, h, obj.size, duration, user.email || "", now()).run();
  return { media: { id, kind: "video", w, h, caption: "", duration } };
}

/* ---------- 讀取、修改、刪除單一媒體 ---------- */
async function getMedia(db, id) {
  const m = await db.prepare(`
    SELECT m.* FROM media m JOIN books b ON b.id = m.book_id LEFT JOIN pages p ON p.id = m.page_id
    WHERE m.id = ?1 AND m.deleted_at IS NULL AND b.deleted_at IS NULL AND (m.page_id IS NULL OR p.deleted_at IS NULL)`).bind(id).first();
  if (!m) throw notFound();
  return m;
}

// 改圖說，或切換 PDF 的「分享時公開」。body 裡有哪一個欄位就改哪一個。
export async function updateMedia(env, id, body) {
  const m = await getMedia(env.DB, id);
  if ("caption" in body) {
    await env.DB.prepare("UPDATE media SET caption = ?2 WHERE id = ?1").bind(id, str(body.caption, MAX_CAPTION).trim()).run();
    await finder.reindexPages(env, [m.page_id]);
  }
  if ("public" in body) {
    if (m.kind !== "pdf") throw bad("只有 PDF 有這個設定");
    await env.DB.prepare("UPDATE media SET public = ?2 WHERE id = ?1").bind(id, body.public ? 1 : 0).run();
  }
  return { ok: true };
}

export async function deleteMedia(env, id) {
  const m = await getMedia(env.DB, id);
  await env.DB.prepare("UPDATE media SET deleted_at = ?2 WHERE id = ?1").bind(id, now()).run();
  if (m.caption || m.kind === "pdf") await finder.reindexPages(env, [m.page_id]);
  return { ok: true };
}

// 送出檔案。影片支援「只要其中一段」的請求，這樣才能拖曳進度條、在 iPhone 上播放。
export async function sendObject(env, key, type, request, extra) {
  const rangeHeader = request.headers.get("range");
  const base = { ...(extra || {}), "content-type": type, "x-content-type-options": "nosniff", "cache-control": "private, max-age=31536000, immutable", "accept-ranges": "bytes" };
  const m = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null;
  if (m && (m[1] || m[2])) {
    const headObj = await env.MEDIA.head(key);
    if (!headObj) throw notFound();
    const size = headObj.size;
    let start, end;
    if (m[1] === "") { start = Math.max(0, size - Number(m[2])); end = size - 1; }
    else { start = Number(m[1]); end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1); }
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { "content-range": "bytes */" + size } });
    const obj = await env.MEDIA.get(key, { range: { offset: start, length: end - start + 1 } });
    if (!obj) throw notFound();
    return new Response(obj.body, { status: 206, headers: { ...base, "content-range": `bytes ${start}-${end}/${size}`, "content-length": String(end - start + 1) } });
  }
  const obj = await env.MEDIA.get(key);
  if (!obj) throw notFound();
  const etag = obj.httpEtag;
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { ...base, etag } });
  return new Response(obj.body, { headers: { ...base, etag, "content-length": String(obj.size) } });
}

// 每次都先查資料庫確認這個媒體還有效，才從儲存空間取出。
export async function serveMedia(env, id, variant, request) {
  if (!["d", "t", "v", "f"].includes(variant)) throw notFound();
  const m = await getMedia(env.DB, id);
  if (variant === "v" && m.kind !== "video") throw notFound();
  if (variant === "f") {
    if (m.kind !== "pdf") throw notFound();
    // 預設在瀏覽器裡打開；網址加上 ?dl=1 則是下載，並帶上原本的檔名。
    const dl = new URL(request.url).searchParams.get("dl") === "1";
    const disposition = (dl ? "attachment" : "inline") + "; filename=\"document.pdf\"; filename*=UTF-8''" + encodeURIComponent(m.name || "document.pdf");
    return sendObject(env, keyOf(id, "f"), "application/pdf", request, { "content-disposition": disposition });
  }
  return sendObject(env, keyOf(id, variant), variant === "v" ? "video/mp4" : "image/jpeg", request);
}

/* ---------- 路由 ---------- */
export async function handleData(request, env, url, user) {
  await ensureSchema(env);
  const seg = url.pathname.split("/").filter(Boolean).slice(1); // 去掉 "api"
  const method = request.method;
  const sid = request.headers.get("x-ms-session") || "";
  const json = async () => { try { return (await request.json()) || {}; } catch (e) { throw bad("請求格式錯誤"); } };
  const form = async () => { try { return await request.formData(); } catch (e) { throw bad("上傳格式錯誤"); } };
  // 編輯類操作要先持有這本的鎖；選單類操作只要求沒有別的畫面在編輯。
  const hold = (bookId) => lock.hold(env, bookId, sid);
  const free = (bookId) => lock.free(env, bookId, sid);

  if (seg[0] === "books") {
    const id = seg[1];
    if (seg.length === 1 && method === "GET") return listBooks(env, sid);
    if (seg.length === 1 && method === "POST") return createBook(env, await json());
    if (seg.length === 2 && method === "GET") return readBook(env, id, sid);
    if (seg.length === 2 && method === "PATCH") { await free(id); return updateBook(env, id, await json()); }
    if (seg.length === 2 && method === "DELETE") { await free(id); return deleteBook(env, id); }
    if (seg.length === 3 && seg[2] === "lock" && method === "POST") {
      await hold(id);
      return { ok: true, lease: lock.leaseSeconds(env), idle: lock.idleSeconds(env) };
    }
    if (seg.length === 3 && seg[2] === "lock" && method === "DELETE") { await lock.release(env, id, sid); return { ok: true }; }
    if (seg.length === 3 && seg[2] === "pages" && method === "POST") { await hold(id); return createPage(env, id, await json()); }
    if (seg.length === 3 && seg[2] === "order" && method === "PATCH") { await hold(id); return reorderPages(env, id, await json()); }
    if (seg.length === 3 && seg[2] === "shares" && method === "GET") return sharing.list(env, id);
    if (seg.length === 3 && seg[2] === "shares" && method === "POST") return sharing.create(env, id, await json());
    if (seg.length === 3 && seg[2] === "cover" && method === "POST") { await free(id); return setCover(env, id, await form(), user); }
    if (seg.length === 3 && seg[2] === "cover" && method === "DELETE") { await free(id); return clearCover(env, id); }
  }
  if (seg[0] === "pages" && seg.length >= 2) {
    const id = seg[1];
    if (seg.length === 3 && seg[2] === "move" && method === "POST") {
      // 來源和目標都不能有別的畫面在編輯，而且自己要持有其中一本的鎖。
      const body = await json(), from = await lock.bookOfPage(env, id), to = String(body.bookId || "");
      await free(from); await free(to);
      const mine = await env.DB.prepare("SELECT COUNT(*) AS n FROM books WHERE id IN (?1, ?2) AND lock_holder = ?3 AND lock_until >= ?4").bind(from, to, sid, Date.now()).first();
      if (!mine.n) throw new HttpError(423, "請先進入編輯模式", { locked: true });
      return movePage(env, id, body);
    }
    const bookId = await lock.bookOfPage(env, id);
    if (seg.length === 2 && method === "PATCH") { await hold(bookId); return updatePage(env, id, await json()); }
    if (seg.length === 2 && method === "DELETE") { await hold(bookId); return deletePage(env, id); }
    if (seg.length === 3 && seg[2] === "media" && method === "POST") { await hold(bookId); return uploadImage(env, id, await form(), user); }
    if (seg.length === 3 && seg[2] === "pdf" && method === "POST") { await hold(bookId); return uploadPdf(env, id, await form(), user); }
    if (seg.length === 3 && seg[2] === "link" && method === "POST") { await hold(bookId); return addLink(env, id, await json()); }
    if (seg.length === 4 && seg[2] === "video" && seg[3] === "start" && method === "POST") { await hold(bookId); return videoStart(env, id, await form()); }
    if (seg.length === 4 && seg[2] === "video" && seg[3] === "complete" && method === "POST") { await hold(bookId); return videoComplete(env, id, await json(), user); }
  }
  if (seg[0] === "uploads" && seg.length === 3 && seg[2] === "part" && method === "PUT") return videoPart(env, seg[1], url, request);
  if (seg[0] === "media" && seg.length === 2 && (method === "PATCH" || method === "DELETE")) {
    await hold(await lock.bookOfMedia(env, seg[1]));
    return method === "PATCH" ? updateMedia(env, seg[1], await json()) : deleteMedia(env, seg[1]);
  }
  if (seg[0] === "m" && seg.length === 3 && method === "GET") return serveMedia(env, seg[1], seg[2], request);
  if (seg[0] === "shares" && seg.length === 2 && method === "DELETE") return sharing.revoke(env, seg[1]);
  if (seg[0] === "search" && seg.length === 1 && method === "GET") return finder.search(env, url.searchParams.get("q"), url.searchParams.get("book") || "");
  if (seg[0] === "places" && seg.length === 1 && method === "GET") return finder.places(env);
  if (seg[0] === "trash") {
    if (seg.length === 1 && method === "GET") return trash.list(env);
    if (seg.length === 1 && method === "DELETE") return trash.purgeAll(env);
    if (seg.length === 3 && seg[1] === "thumb" && method === "GET") return trash.thumb(env, seg[2], request);
    if (seg.length === 3 && method === "POST") {
      // 救回頁面或檔案會改到那本日記的內容，所以那本不能有別的畫面在編輯。
      if (seg[1] === "page") await free(await lock.bookOfPage(env, seg[2]));
      if (seg[1] === "media") await free(await lock.bookOfMedia(env, seg[2]));
      return trash.restore(env, seg[1], seg[2]);
    }
    if (seg.length === 3 && method === "DELETE") return trash.purgeOne(env, seg[1], seg[2]);
  }
  // 儲存空間檢查分段進行：每次處理一部分，回傳 next，前端接著問下一段，直到 next 是 null。
  if (seg[0] === "storage" && seg.length === 1 && method === "GET") return trash.checkStorage(env, false, Number(url.searchParams.get("from")) || 0);
  if (seg[0] === "storage" && seg.length === 2 && seg[1] === "clean" && method === "POST") return trash.checkStorage(env, true, Number(url.searchParams.get("from")) || 0);
  if (seg[0] === "status" && seg.length === 1 && method === "GET") return trash.status(env);
  if (seg[0] === "backup" && seg.length === 1 && method === "POST") return trash.backupNow(env);
  if (seg[0] === "backup" && seg.length === 1 && method === "GET") return trash.downloadBackup(env, url.searchParams.get("key") || "");
  throw new HttpError(404, "找不到這個功能");
}
