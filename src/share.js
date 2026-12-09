// 分享連結：讓沒有登入的人看一本日記（只能看，不能改）。
//
// 每一個分享連結是 shares 表的一列。token 是連結裡那段很長的隨機碼，等於「看這本日記的鑰匙」，所以：
//   - 只回傳給登入的使用者（建立、列出時），不會出現在任何公開的回應裡（除了連結卡片要用的那本的 token，那本本來就公開了）。
//   - 停止分享（revoked_at）或過期（expires_at）後，用這個 token 什麼都拿不到。
//
// 分享出去的內容和閱讀模式一樣，但有兩個例外（都是使用者決定的）：
//   - PDF 附件預設不公開，只有在編輯時打開「分享時公開」的才看得到（media.public = 1）。
//   - 連結卡片：連到的那本也有有效的分享連結才顯示，點了打開那本的分享頁；否則卡片直接隱藏。
import { HttpError, readBook, sendObject, keyOf, COVER_SQL } from "./api.js";

const DAY = 86400000;
const bad = (msg) => new HttpError(400, msg);
// 連結失效時的訊息。故意不區分「停止分享」「過期」「日記被刪除」「根本沒有這個連結」，不透露多餘的資訊。
const gone = () => new HttpError(410, "這個分享連結已經失效。請向分享給你的人要新的連結。");

function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(24)); // 192 位元的隨機碼，猜不到
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const ACTIVE = "s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > ?2)";
const shareOut = (s, t) => ({
  id: s.id, path: "/s/" + s.token, createdAt: s.created_at, expiresAt: s.expires_at, revokedAt: s.revoked_at,
  opens: s.opens, lastOpenAt: s.last_open_at, active: !s.revoked_at && (!s.expires_at || s.expires_at > t),
});

/* ---------- 給登入的使用者：建立、列出、停止 ---------- */
export async function list(env, bookId) {
  const r = await env.DB.prepare("SELECT * FROM shares WHERE book_id = ?1 ORDER BY created_at DESC LIMIT 50").bind(bookId).all();
  const t = Date.now();
  return { shares: r.results.map((s) => shareOut(s, t)) };
}
export async function create(env, bookId, body) {
  const b = await env.DB.prepare("SELECT id FROM books WHERE id = ?1 AND deleted_at IS NULL").bind(bookId).first();
  if (!b) throw new HttpError(404, "找不到這本日記");
  const days = body.days == null ? null : Number(body.days);
  if (days !== null && ![7, 30].includes(days)) throw bad("期限只能是永久、30 天或 7 天");
  const t = Date.now(), s = { id: crypto.randomUUID(), token: newToken(), created_at: t, expires_at: days ? t + days * DAY : null, revoked_at: null, opens: 0, last_open_at: null };
  await env.DB.prepare("INSERT INTO shares (id, book_id, token, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(s.id, bookId, s.token, s.created_at, s.expires_at).run();
  return { share: shareOut(s, t) };
}
export async function revoke(env, id) {
  const r = await env.DB.prepare("UPDATE shares SET revoked_at = ?2 WHERE id = ?1 AND revoked_at IS NULL").bind(id, Date.now()).run();
  if (!r.meta || !r.meta.changes) {
    if (!(await env.DB.prepare("SELECT id FROM shares WHERE id = ?1").bind(id).first())) throw new HttpError(404, "找不到這個分享連結");
  }
  return { ok: true };
}

/* ---------- 給拿到連結的人（不用登入） ---------- */
async function activeShare(env, token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ""))) throw gone();
  const s = await env.DB.prepare("SELECT s.*, b.cover_id FROM shares s JOIN books b ON b.id = s.book_id WHERE s.token = ?1 AND b.deleted_at IS NULL AND " + ACTIVE)
    .bind(token, Date.now()).first();
  if (!s) throw gone();
  return s;
}
// 這幾本日記裡，各自有沒有有效的分享連結；有的話回傳其中一個 token。
async function sharedTokens(env, bookIds) {
  if (!bookIds.length) return new Map();
  const marks = bookIds.map((_, i) => "?" + (i + 2)).join(",");
  const r = await env.DB.prepare("SELECT s.book_id, s.token FROM shares s JOIN books b ON b.id = s.book_id WHERE b.deleted_at IS NULL AND " +
    ACTIVE.replace("?2", "?1") + " AND s.book_id IN (" + marks + ") ORDER BY s.created_at").bind(Date.now(), ...bookIds).all();
  return new Map(r.results.map((x) => [x.book_id, x.token]));
}

export async function view(env, token) {
  const s = await activeShare(env, token);
  await env.DB.prepare("UPDATE shares SET opens = opens + 1, last_open_at = ?2 WHERE id = ?1").bind(s.id, Date.now()).run();
  const d = await readBook(env, s.book_id, "");
  const linked = [...new Set(d.pages.flatMap((p) => p.media.filter((m) => m.kind === "link").map((m) => m.targetId)))];
  const shared = await sharedTokens(env, linked);
  const pages = d.pages.map((p) => ({
    id: p.id, title: p.title, date: p.date, place: p.place, text: p.text, mode: p.mode, layout: p.layout,
    media: p.media
      .filter((m) => (m.kind !== "pdf" || m.public) && (m.kind !== "link" || (m.target && !m.target.deleted && shared.has(m.targetId))))
      .map((m) => {
        const { targetId, public: _p, ...out } = m;
        if (m.kind === "link") out.target = { title: m.target.title, cover: m.target.cover, deleted: false, share: shared.get(m.targetId) };
        return out;
      }),
  }));
  return { book: { title: d.book.title }, pages };
}

// 分享頁面要的照片、影片、PDF。只給這本日記裡、目前看得到的東西。
export async function media(env, token, id, variant, request) {
  const s = await activeShare(env, token);
  if (!["d", "t", "v", "f"].includes(variant)) throw gone();
  const m = await env.DB.prepare("SELECT m.*, p.deleted_at AS page_deleted FROM media m LEFT JOIN pages p ON p.id = m.page_id WHERE m.id = ?1 AND m.deleted_at IS NULL")
    .bind(id).first();
  if (!m || m.kind === "link") throw new HttpError(404, "找不到這個檔案");
  let ok = false;
  if (m.book_id === s.book_id) {
    ok = (m.page_id && !m.page_deleted) || (m.kind === "cover" && m.id === s.cover_id);
  } else if (variant === "d" || variant === "t") {
    // 連結卡片上的封面：那本也有有效的分享，而且這張正是它目前的封面。
    const cover = await env.DB.prepare("SELECT " + COVER_SQL + " AS cover FROM books b WHERE b.id = ?1").bind(m.book_id).first();
    const link = await env.DB.prepare("SELECT 1 AS x FROM media WHERE book_id = ?1 AND kind = 'link' AND deleted_at IS NULL AND target_book_id = ?2 LIMIT 1").bind(s.book_id, m.book_id).first();
    ok = !!(cover && cover.cover === m.id && link && (await sharedTokens(env, [m.book_id])).size);
  }
  if (!ok) throw new HttpError(404, "找不到這個檔案");
  if (m.kind === "pdf" && !m.public) throw new HttpError(404, "找不到這個檔案");
  if (variant === "v" && m.kind !== "video") throw new HttpError(404, "找不到這個檔案");
  if (variant === "f") {
    if (m.kind !== "pdf") throw new HttpError(404, "找不到這個檔案");
    return sendObject(env, keyOf(id, "f"), "application/pdf", request,
      { "content-disposition": "inline; filename=\"document.pdf\"; filename*=UTF-8''" + encodeURIComponent(m.name || "document.pdf") });
  }
  return sendObject(env, keyOf(id, variant), variant === "v" ? "video/mp4" : "image/jpeg", request);
}
