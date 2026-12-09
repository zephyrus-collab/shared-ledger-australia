// 垃圾桶、永久清除、儲存空間檢查。
// 「永久清除」一定同時刪掉資料庫的紀錄和儲存空間的檔案，兩邊不會只刪一邊。
import { HttpError, keyOf, sendObject } from "./api.js";
import { backupDatabase, setMeta, getMetaAll } from "./db.js";
import { reindexPages } from "./search.js";

export const KEEP_DAYS = 30;
const DAY = 86400000;
const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
const marks = (n) => Array.from({ length: n }, (_, i) => "?" + (i + 1)).join(",");

/* ---------- 列出垃圾桶 ---------- */
export async function list(env) {
  const db = env.DB;
  const [books, pages, media, size] = await db.batch([
    db.prepare(`SELECT b.id, b.title, b.deleted_at,
        (SELECT COUNT(*) FROM pages p WHERE p.book_id = b.id) AS pages,
        (SELECT COUNT(*) FROM media m WHERE m.book_id = b.id AND m.kind <> 'cover') AS media
      FROM books b WHERE b.deleted_at IS NOT NULL ORDER BY b.deleted_at DESC`),
    db.prepare(`SELECT p.id, p.date, p.place, substr(p.text, 1, 40) AS snippet, p.deleted_at, b.title AS book_title,
        (SELECT COUNT(*) FROM media m WHERE m.page_id = p.id) AS media
      FROM pages p JOIN books b ON b.id = p.book_id
      WHERE p.deleted_at IS NOT NULL AND b.deleted_at IS NULL ORDER BY p.deleted_at DESC`),
    db.prepare(`SELECT m.id, m.kind, m.deleted_at, b.title AS book_title, (SELECT t.title FROM books t WHERE t.id = m.target_book_id) AS target_title
      FROM media m JOIN books b ON b.id = m.book_id LEFT JOIN pages p ON p.id = m.page_id
      WHERE m.deleted_at IS NOT NULL AND m.kind <> 'cover' AND b.deleted_at IS NULL AND (m.page_id IS NULL OR p.deleted_at IS NULL)
      ORDER BY m.deleted_at DESC LIMIT 300`),
    db.prepare(`SELECT COALESCE(SUM(m.bytes), 0) AS bytes, COUNT(*) AS n
      FROM media m JOIN books b ON b.id = m.book_id LEFT JOIN pages p ON p.id = m.page_id
      WHERE m.deleted_at IS NOT NULL OR b.deleted_at IS NOT NULL OR p.deleted_at IS NOT NULL`),
  ]);
  return { keepDays: KEEP_DAYS, now: Date.now(), books: books.results, pages: pages.results, media: media.results,
    bytes: size.results[0].bytes, files: size.results[0].n };
}

export async function thumb(env, id, request) {
  const m = await env.DB.prepare("SELECT id FROM media WHERE id = ?1").bind(id).first();
  if (!m) throw new HttpError(404, "找不到這筆資料");
  return sendObject(env, keyOf(id, "t"), "image/jpeg", request);
}

/* ---------- 救回 ---------- */
export async function restore(env, kind, id) {
  const db = env.DB;
  if (kind === "book") {
    const r = await db.prepare("UPDATE books SET deleted_at = NULL, updated_at = ?2 WHERE id = ?1 AND deleted_at IS NOT NULL").bind(id, Date.now()).run();
    if (!r.meta.changes) throw new HttpError(404, "找不到這筆資料");
  } else if (kind === "page") {
    const p = await db.prepare("SELECT p.id FROM pages p JOIN books b ON b.id = p.book_id WHERE p.id = ?1 AND p.deleted_at IS NOT NULL AND b.deleted_at IS NULL").bind(id).first();
    if (!p) throw new HttpError(404, "找不到這一頁，或它所屬的日記也在垃圾桶裡");
    await db.prepare("UPDATE pages SET deleted_at = NULL WHERE id = ?1").bind(id).run();
  } else if (kind === "media") {
    const m = await db.prepare(`SELECT m.id, m.page_id FROM media m JOIN books b ON b.id = m.book_id LEFT JOIN pages p ON p.id = m.page_id
      WHERE m.id = ?1 AND m.deleted_at IS NOT NULL AND b.deleted_at IS NULL AND (m.page_id IS NULL OR p.deleted_at IS NULL)`).bind(id).first();
    if (!m) throw new HttpError(404, "找不到這個檔案，或它所屬的頁面也在垃圾桶裡");
    const c = await db.prepare("SELECT COUNT(*) AS n FROM media WHERE page_id = ?1 AND deleted_at IS NULL").bind(m.page_id).first();
    if (c.n >= 60) throw new HttpError(400, "那一頁已經放滿了，請先移除幾張再救回");
    await db.prepare("UPDATE media SET deleted_at = NULL WHERE id = ?1").bind(id).run();
    if (m.page_id) await reindexPages(env, [m.page_id]);
  } else throw new HttpError(404, "找不到這個功能");
  return { ok: true };
}

/* ---------- 永久清除 ---------- */
// 先刪儲存空間的檔案，再刪資料庫紀錄。中途失敗的話紀錄還在，下次會再清一次，不會留下沒人認領的檔案。
async function purgeMediaIds(env, ids) {
  if (!ids.length) return 0;
  const keys = ids.flatMap((id) => [keyOf(id, "d"), keyOf(id, "t"), keyOf(id, "v"), keyOf(id, "f")]);
  for (const part of chunk(keys, 900)) await env.MEDIA.delete(part);
  for (const part of chunk(ids, 50)) await env.DB.prepare("DELETE FROM media WHERE id IN (" + marks(part.length) + ")").bind(...part).run();
  return ids.length;
}
const idsOf = async (stmt) => (await stmt.all()).results.map((r) => r.id);

async function purgeBook(env, id) {
  const n = await purgeMediaIds(env, await idsOf(env.DB.prepare("SELECT id FROM media WHERE book_id = ?1").bind(id)));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM pages WHERE book_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM books WHERE id = ?1").bind(id),
    // 別本日記裡連到這一本的連結卡片也一起拿掉（使用者的要求：永久清除後卡片消失）。卡片沒有檔案，直接刪紀錄。
    env.DB.prepare("DELETE FROM media WHERE kind = 'link' AND target_book_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM shares WHERE book_id = ?1").bind(id),
  ]);
  return n;
}
async function purgePage(env, id) {
  const n = await purgeMediaIds(env, await idsOf(env.DB.prepare("SELECT id FROM media WHERE page_id = ?1").bind(id)));
  await env.DB.prepare("DELETE FROM pages WHERE id = ?1").bind(id).run();
  return n;
}

export async function purgeOne(env, kind, id) {
  const db = env.DB;
  if (kind === "book") {
    if (!(await db.prepare("SELECT id FROM books WHERE id = ?1 AND deleted_at IS NOT NULL").bind(id).first())) throw new HttpError(404, "找不到這筆資料");
    return { ok: true, media: await purgeBook(env, id) };
  }
  if (kind === "page") {
    if (!(await db.prepare("SELECT id FROM pages WHERE id = ?1 AND deleted_at IS NOT NULL").bind(id).first())) throw new HttpError(404, "找不到這筆資料");
    return { ok: true, media: await purgePage(env, id) };
  }
  if (kind === "media") {
    if (!(await db.prepare("SELECT id FROM media WHERE id = ?1 AND deleted_at IS NOT NULL").bind(id).first())) throw new HttpError(404, "找不到這筆資料");
    return { ok: true, media: await purgeMediaIds(env, [id]) };
  }
  throw new HttpError(404, "找不到這個功能");
}

// 清除刪除時間早於 cutoff 的所有項目。只會動到已經有刪除記號的東西。
export async function purgeBefore(env, cutoff) {
  const db = env.DB;
  let books = 0, pages = 0, media = 0;
  for (const id of await idsOf(db.prepare("SELECT id FROM books WHERE deleted_at IS NOT NULL AND deleted_at < ?1").bind(cutoff))) { media += await purgeBook(env, id); books++; }
  for (const id of await idsOf(db.prepare("SELECT id FROM pages WHERE deleted_at IS NOT NULL AND deleted_at < ?1").bind(cutoff))) { media += await purgePage(env, id); pages++; }
  media += await purgeMediaIds(env, await idsOf(db.prepare("SELECT id FROM media WHERE deleted_at IS NOT NULL AND deleted_at < ?1").bind(cutoff)));
  return { books, pages, media };
}
export const purgeAll = async (env) => ({ ok: true, ...(await purgeBefore(env, Date.now() + 1)) });

/* ---------- 儲存空間檢查 ---------- */
// 比對儲存空間的檔案和資料庫的紀錄：
//   孤兒 = 有檔案但資料庫沒有紀錄（例如上傳到一半失敗）。超過一天的才算，避免誤刪正在上傳的檔案。
//   遺失 = 資料庫有紀錄但檔案不見了。只回報，不自動處理。
// 檔案可能有幾十萬個，所以分段檢查：檔案編號的第一個字是 0–9、a–f 共 16 種，一種一段，每一段各自比對。
// 一次請求只處理到「列了大約 LIST_BUDGET 次清單」為止，回傳 next（下一段的編號），由呼叫的人接著做；next 是 null 代表全部做完。
const SHARDS = "0123456789abcdef", LIST_BUDGET = 12;
const need = (kind) => (kind === "video" ? ["d", "t", "v"] : kind === "pdf" ? ["d", "t", "f"] : kind === "link" ? [] : ["d", "t"]);
export async function checkStorage(env, fix, from = 0) {
  const out = { files: 0, bytes: 0, orphanFiles: 0, orphanBytes: 0, pending: 0, missing: 0, cleaned: 0, records: 0, next: null };
  const old = Date.now() - DAY;
  let lists = 0, i = Math.max(0, Math.floor(from));
  for (; i < SHARDS.length && lists < LIST_BUDGET; i++) {
    const c = SHARDS[i], known = new Map(), seen = new Map(), orphanKeys = [];
    let shardOrphanBytes = 0;
    for (const r of (await env.DB.prepare("SELECT id, kind, deleted_at FROM media WHERE id LIKE ?1").bind(c + "%").all()).results) if (r.id[0] === c) known.set(r.id, r);
    let cursor;
    do {
      const page = await env.MEDIA.list({ prefix: "m/" + c, limit: 1000, cursor });
      lists++;
      for (const o of page.objects) {
        out.files++; out.bytes += o.size;
        const parts = o.key.split("/"), id = parts[1], variant = (parts[2] || "").split(".")[0];
        if (!known.has(id)) {
          if (new Date(o.uploaded).getTime() < old) { out.orphanFiles++; out.orphanBytes += o.size; shardOrphanBytes += o.size; orphanKeys.push(o.key); } else out.pending++;
          continue;
        }
        if (!seen.has(id)) seen.set(id, new Set());
        seen.get(id).add(variant);
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    out.records += known.size;
    for (const [id, r] of known) {
      if (r.deleted_at) continue;
      const have = seen.get(id) || new Set();
      if (!need(r.kind).every((v) => have.has(v))) out.missing++;
    }
    if (fix && orphanKeys.length) {
      for (const part of chunk(orphanKeys, 900)) await env.MEDIA.delete(part);
      out.cleaned += orphanKeys.length; out.orphanFiles -= orphanKeys.length; out.orphanBytes -= shardOrphanBytes;
    }
  }
  out.next = i < SHARDS.length ? i : null;
  return out;
}
async function listBackups(env) {
  const all = [];
  let cursor;
  do {
    const page = await env.MEDIA.list({ prefix: "backups/", limit: 1000, cursor });
    for (const o of page.objects) all.push({ key: o.key, bytes: o.size, at: new Date(o.uploaded).getTime() });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return all.sort((a, b) => b.at - a.at);
}

/* ---------- 系統狀態、手動備份 ---------- */
// 讓使用者自己看得到「每天的自動工作有沒有在跑、備份是什麼時候做的」。
export async function status(env) {
  const meta = await getMetaAll(env), backups = await listBackups(env);
  const parse = (v) => { try { return JSON.parse(v); } catch (e) { return null; } };
  const newest = (prefix) => backups.find((b) => b.key.startsWith("backups/" + prefix)) || null;
  return { now: Date.now(), schema: Number(meta.schema) || 0, lastDaily: parse(meta.last_daily), lastDailyError: parse(meta.last_daily_error),
    weekly: newest("weekly/"), monthly: newest("monthly/"), manual: newest("manual/"), latest: backups[0] || null,
    backups: backups.length, backupBytes: backups.reduce((n, b) => n + b.bytes, 0) };
}
export async function backupNow(env) {
  const r = await backupDatabase(env, "manual/" + new Date().toISOString().replace(/[:.]/g, "-"));
  // 手動備份只留最近 5 份，避免越積越多。
  const mine = (await listBackups(env)).filter((b) => b.key.startsWith("backups/manual/"));
  if (mine.length > 5) await env.MEDIA.delete(mine.slice(5).map((b) => b.key));
  return { ok: true, ...r };
}
export async function downloadBackup(env, key) {
  if (!/^backups\/[A-Za-z0-9_\-/.]+\.json$/.test(key) || key.includes("..")) throw new HttpError(404, "找不到這份備份");
  const obj = await env.MEDIA.get(key);
  if (!obj) throw new HttpError(404, "找不到這份備份");
  const name = "memosaic-" + key.slice(8).replace(/\//g, "-");
  return new Response(obj.body, { headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="' + name + '"', "cache-control": "no-store" } });
}

/* ---------- 每日排程 ---------- */
// 每天：清除超過 30 天的垃圾、檢查一段儲存空間並清掉孤兒檔案（16 段輪流，16 天檢查完一輪）。
// 每週日：備份資料庫（留最近 8 份）。每月 1 日：另存一份長期備份（不刪）。
// 每一步各自記錄成敗：某一步失敗不會讓其他步驟跟著不做，失敗原因會顯示在「垃圾桶與儲存空間」頁面。
export async function daily(env, when = new Date()) {
  const out = { at: when.getTime() }, errors = [];
  const step = async (name, fn) => { try { out[name] = await fn(); } catch (e) { errors.push(name + "：" + (e && e.message ? e.message : String(e))); } };
  const ymd = when.toISOString().slice(0, 10);
  await step("purged", () => purgeBefore(env, when.getTime() - KEEP_DAYS * DAY));
  if (when.getUTCDay() === 0) await step("weekly", async () => {
    const r = await backupDatabase(env, "weekly/" + ymd);
    const all = (await env.MEDIA.list({ prefix: "backups/weekly/", limit: 1000 })).objects.map((o) => o.key).sort();
    if (all.length > 8) await env.MEDIA.delete(all.slice(0, all.length - 8));
    return r;
  });
  if (when.getUTCDate() === 1) await step("monthly", () => backupDatabase(env, "monthly/" + ymd.slice(0, 7)));
  await step("storage", async () => {
    const meta = await getMetaAll(env), from = Number(meta.storage_next) || 0;
    const r = await checkStorage(env, true, from >= SHARDS.length ? 0 : from);
    await setMeta(env, "storage_next", String(r.next == null ? 0 : r.next));
    return { from, next: r.next, files: r.files, cleaned: r.cleaned, missing: r.missing };
  });
  if (errors.length) { out.errors = errors; await setMeta(env, "last_daily_error", { at: when.getTime(), errors }); }
  await setMeta(env, "last_daily", out);
  return out;
}
