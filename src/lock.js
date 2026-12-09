// 編輯鎖定：一本日記同一時間只能有一個畫面在編輯。
// 鎖是一張會過期的租約：編輯中的畫面要持續報到才能維持，
// 斷線、當機或關掉瀏覽器後，租約到期就自動失效，不需要任何人手動解鎖。
import { HttpError } from "./api.js";

export const leaseSeconds = (env) => Number(env.LOCK_SECONDS) || 75;
export const idleSeconds = (env) => Number(env.IDLE_SECONDS) || 600;
export const validSession = (v) => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);

const LOCKED = () => new HttpError(423, "另一台裝置正在編輯這本日記", { locked: true });

// 取得或延長鎖。只有在沒人持有、已過期、或原本就是自己持有時才會成功，而且是一個動作完成，不會兩邊同時搶到。
export async function acquire(env, bookId, sid) {
  if (!validSession(sid)) throw new HttpError(400, "缺少裝置識別");
  const now = Date.now();
  const r = await env.DB.prepare(
    `UPDATE books SET lock_holder = ?2, lock_until = ?3
     WHERE id = ?1 AND deleted_at IS NULL AND (lock_holder IS NULL OR lock_until < ?4 OR lock_holder = ?2)`)
    .bind(bookId, sid, now + leaseSeconds(env) * 1000, now).run();
  if (r.meta.changes) return true;
  const b = await env.DB.prepare("SELECT id FROM books WHERE id = ?1 AND deleted_at IS NULL").bind(bookId).first();
  if (!b) throw new HttpError(404, "找不到這筆資料");
  return false;
}

// 編輯類的操作：必須持有鎖（順便延長）。拿不到就拒絕。
export async function hold(env, bookId, sid) {
  if (!(await acquire(env, bookId, sid))) throw LOCKED();
}

// 不需要進入編輯模式的操作（改書名、換封面、刪除整本、把頁面移進來）：只要沒有「別的」畫面正在編輯就可以。
export async function free(env, bookId, sid) {
  const b = await env.DB.prepare("SELECT lock_holder, lock_until FROM books WHERE id = ?1").bind(bookId).first();
  if (b && b.lock_holder && b.lock_holder !== sid && b.lock_until >= Date.now()) throw LOCKED();
}

export async function release(env, bookId, sid) {
  if (!validSession(sid)) return;
  await env.DB.prepare("UPDATE books SET lock_holder = NULL, lock_until = NULL WHERE id = ?1 AND lock_holder = ?2").bind(bookId, sid).run();
}

export async function bookOfPage(env, pageId) {
  const r = await env.DB.prepare("SELECT book_id FROM pages WHERE id = ?1").bind(pageId).first();
  if (!r) throw new HttpError(404, "找不到這筆資料");
  return r.book_id;
}
export async function bookOfMedia(env, mediaId) {
  const r = await env.DB.prepare("SELECT book_id FROM media WHERE id = ?1").bind(mediaId).first();
  if (!r) throw new HttpError(404, "找不到這筆資料");
  return r.book_id;
}
