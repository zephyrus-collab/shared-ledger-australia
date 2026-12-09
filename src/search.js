// 搜尋：不分大小寫、全形半形、繁簡與異體字；空格分開多個詞；也認得各種日期寫法。
import { T2S_FROM, T2S_TO } from "./t2s.js";

const T2S = new Map();
{ const a = Array.from(T2S_FROM), b = Array.from(T2S_TO); for (let i = 0; i < a.length; i++) T2S.set(a[i], b[i]); }

// 逐字正規化，並記下每個正規化後的字對應原文的第幾個字，之後才能在原文上標出符合的位置。
export function normalize(text) {
  let out = "";
  const map = [];
  const src = String(text || "");
  for (let i = 0; i < src.length; i++) {
    let ch = src[i];
    const code = ch.charCodeAt(0);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < src.length) { out += ch + src[i + 1]; map.push(i, i); i++; continue; }
    let n = ch.normalize("NFKC").toLowerCase();
    if (n.length === 1) n = T2S.get(n) || n;
    if (/\s/.test(n)) n = " ";
    for (let k = 0; k < n.length; k++) { out += n[k]; map.push(i); }
  }
  return { text: out, map };
}
export const norm = (text) => normalize(text).text;

/* ---------- 日期 ---------- */
const pad = (v) => String(v).padStart(2, "0");
const okMD = (m, d) => m >= 1 && m <= 12 && (d == null || (d >= 1 && d <= 31));
const okY = (y) => y >= 1900 && y <= 2199;
// 把一個搜尋詞解讀成日期條件。回傳 { y?, m?, d? }，不是日期就回傳 null。
// 認得：20261117、2026-11-17、2026/11/17、2026.11.17、2026年11月17日、202611、2026-11、2026年11月、2026、11/17、11-17、11.17、1117、11月17日
export function parseDate(term) {
  const t = term.trim();
  let m;
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(t)) && okY(+m[1]) && okMD(+m[2], +m[3])) return { y: +m[1], m: +m[2], d: +m[3] };
  if ((m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(t)) && okY(+m[1]) && okMD(+m[2], +m[3])) return { y: +m[1], m: +m[2], d: +m[3] };
  if ((m = /^(\d{4})(\d{2})$/.exec(t)) && okY(+m[1]) && okMD(+m[2])) return { y: +m[1], m: +m[2] };
  if ((m = /^(\d{4})[-/.年](\d{1,2})月?$/.exec(t)) && okY(+m[1]) && okMD(+m[2])) return { y: +m[1], m: +m[2] };
  if ((m = /^(\d{4})年?$/.exec(t)) && okY(+m[1])) return { y: +m[1] };
  if ((m = /^(\d{1,2})[-/.月](\d{1,2})日?$/.exec(t)) && okMD(+m[1], +m[2])) return { m: +m[1], d: +m[2] };
  if ((m = /^(\d{2})(\d{2})$/.exec(t)) && okMD(+m[1], +m[2])) return { m: +m[1], d: +m[2] };
  if ((m = /^(\d{1,2})月$/.exec(t)) && okMD(+m[1])) return { m: +m[1] };
  return null;
}
export function dateMatches(date, c) {
  if (!date || !c) return false;
  const [y, m, d] = date.split("-").map(Number);
  return (c.y == null || c.y === y) && (c.m == null || c.m === m) && (c.d == null || c.d === d);
}

/* ---------- 比對 ---------- */
function snippet(original, n, terms) {
  // 找到第一個符合的位置，取前後一小段原文，並標出這一段裡所有符合的位置。
  let first = -1;
  for (const t of terms) { const i = n.text.indexOf(t); if (i >= 0 && (first < 0 || i < first)) first = i; }
  if (first < 0) return { text: original.slice(0, 70).replace(/\s+/g, " "), marks: [], cut: original.length > 70 };
  const at = n.map[first], start = Math.max(0, at - 22), end = Math.min(original.length, start + 78);
  const marks = [];
  for (const t of terms) {
    let i = n.text.indexOf(t);
    while (i >= 0) {
      const a = n.map[i], b = n.map[i + t.length - 1] + 1;
      if (a >= start && b <= end) marks.push([a - start, b - start]);
      i = n.text.indexOf(t, i + t.length);
    }
  }
  marks.sort((x, y) => x[0] - y[0]);
  return { text: original.slice(start, end).replace(/\n/g, " "), marks, lead: start > 0, cut: end < original.length };
}

/* ---------- 搜尋用的文字（索引） ---------- */
// 每一頁存一份「整理過的文字」在 pages.search：內文、地點、圖說、PDF 檔名，全部轉成不分繁簡大小寫的形式。
// 搜尋時由資料庫直接比對這個欄位，所以日記再多，這支程式也只需要處理最後找到的那幾十頁。
// 規則：任何會改到這些內容的操作，做完都要呼叫 reindexPages（或 reindexBook）。
export async function reindexPages(env, pageIds) {
  const ids = [...new Set(pageIds)].filter(Boolean);
  for (let i = 0; i < ids.length; i += 40) {
    const part = ids.slice(i, i + 40), marks = part.map((_, k) => "?" + (k + 1)).join(",");
    const [pages, media] = await env.DB.batch([
      env.DB.prepare("SELECT id, title, text, place FROM pages WHERE id IN (" + marks + ")").bind(...part),
      env.DB.prepare("SELECT page_id, kind, caption, name FROM media WHERE deleted_at IS NULL AND page_id IN (" + marks + ") ORDER BY pos, created_at").bind(...part),
    ]);
    const extra = new Map();
    for (const m of media.results) {
      const t = [m.kind === "pdf" && (m.name || "").startsWith(m.caption) ? "" : m.caption, m.kind === "pdf" ? m.name : ""].filter(Boolean).join(" ");
      if (t) extra.set(m.page_id, (extra.get(m.page_id) || "") + " " + t);
    }
    const stmts = pages.results.map((p) => env.DB.prepare("UPDATE pages SET search = ?2 WHERE id = ?1")
      .bind(p.id, norm(p.text) + "\n" + norm(p.place) + "\n" + norm(p.title || "") + "\n" + norm(extra.get(p.id) || "")));
    if (stmts.length) await env.DB.batch(stmts);
  }
}
export async function reindexBook(env, bookId, title) {
  await env.DB.prepare("UPDATE books SET search = ?2 WHERE id = ?1").bind(bookId, norm(title)).run();
}
// 補上還沒整理過的頁面（剛升級上來的舊資料）。一次只做一小批；回傳是否還有剩。
async function catchUp(env) {
  for (const b of (await env.DB.prepare("SELECT id, title FROM books WHERE search IS NULL LIMIT 50").all()).results) await reindexBook(env, b.id, b.title);
  for (let round = 0; round < 3; round++) {
    const ids = (await env.DB.prepare("SELECT id FROM pages WHERE search IS NULL LIMIT 40").all()).results.map((r) => r.id);
    if (!ids.length) return false;
    await reindexPages(env, ids);
  }
  return !!(await env.DB.prepare("SELECT 1 AS x FROM pages WHERE search IS NULL LIMIT 1").first());
}
const datePattern = (c) => (c.y == null ? "____" : String(c.y)) + "-" + (c.m == null ? "__" : pad(c.m)) + "-" + (c.d == null ? "__" : pad(c.d));

export async function search(env, query, bookId) {
  const raw = String(query || "").slice(0, 100).trim().split(/\s+/).filter(Boolean).slice(0, 8);
  if (!raw.length) return { results: [], terms: 0, total: 0 };
  const terms = raw.map((t) => ({ text: norm(t), date: parseDate(norm(t)) })).filter((t) => t.text);
  const indexing = await catchUp(env);
  const db = env.DB, binds = [];
  const q = (v) => { binds.push(v); return "?" + binds.length; };
  // 每個詞算一分：出現在這一頁的文字、所屬日記的書名，或是日期相符，就算符合。
  const hit = terms.map((t) => {
    const a = q(t.text);
    return "(instr(COALESCE(p.search, ''), " + a + ") > 0 OR instr(COALESCE(b.search, ''), " + a + ") > 0" + (t.date ? " OR p.date LIKE " + q(datePattern(t.date)) : "") + ")";
  }).join(" + ");
  const where = "p.deleted_at IS NULL AND b.deleted_at IS NULL" + (bookId ? " AND b.id = " + q(bookId) : "");
  const inner = "SELECT p.id, p.book_id, p.pos, p.created_at, p.date, p.place, p.text, p.title AS page_title, b.title, COALESCE(b.search, '') AS bsearch, " + hit + " AS hit FROM pages p JOIN books b ON b.id = p.book_id WHERE " + where;
  const [found, count] = await db.batch([
    db.prepare("SELECT x.*, (SELECT COUNT(*) FROM pages z WHERE z.book_id = x.book_id AND z.deleted_at IS NULL AND (z.pos < x.pos OR (z.pos = x.pos AND z.created_at <= x.created_at))) AS page_no FROM (" +
      inner + ") x WHERE x.hit > 0 ORDER BY x.hit DESC, x.date DESC, x.pos LIMIT 60").bind(...binds),
    db.prepare("SELECT COUNT(*) AS n FROM (" + inner + ") x WHERE x.hit > 0").bind(...binds),
  ]);
  const rows = found.results, byPage = new Map();
  if (rows.length) {
    const marks = rows.map((_, i) => "?" + (i + 1)).join(",");
    const media = await db.prepare("SELECT id, page_id, kind, caption, name FROM media WHERE deleted_at IS NULL AND page_id IN (" + marks + ") ORDER BY pos, created_at").bind(...rows.map((r) => r.id)).all();
    for (const m of media.results) { if (!byPage.has(m.page_id)) byPage.set(m.page_id, []); byPage.get(m.page_id).push(m); }
  }
  const out = rows.map((p) => {
    const ms = byPage.get(p.id) || [];
    const nText = normalize(p.text), nPlace = norm(p.place), nTitle = norm(p.page_title || "");
    const extras = ms.map((m) => [m.kind === "pdf" && (m.name || "").startsWith(m.caption) ? "" : m.caption, m.kind === "pdf" ? m.name : ""].filter(Boolean).join(" ")).filter(Boolean);
    let score = 0;
    const textTerms = [];
    for (const t of terms) {
      if (t.date && dateMatches(p.date, t.date)) score += 4;
      if (nPlace.includes(t.text)) score += 5;
      if (nTitle.includes(t.text)) score += 5;
      if (p.bsearch.includes(t.text)) score += 2;
      if (nText.text.includes(t.text)) { score += 3; textTerms.push(t.text); }
    }
    const matchedExtra = extras.find((e) => terms.some((t) => norm(e).includes(t.text)));
    return { bookId: p.book_id, bookTitle: p.title, pageId: p.id, pageNo: p.page_no, pageTitle: p.page_title || "", date: p.date, place: p.place,
      snippet: snippet(p.text, nText, textTerms), extra: !textTerms.length && matchedExtra ? matchedExtra.slice(0, 60) : "",
      thumb: (ms.find((m) => m.kind !== "link") || {}).id || null, hit: p.hit, all: p.hit === terms.length, score };
  });
  // 全部詞都符合的排最前，再來是符合比較多詞的，然後看符合的位置（地點、文字比書名重要），最後新的日期在前。
  out.sort((a, b) => b.hit - a.hit || b.score - a.score || (b.date || "").localeCompare(a.date || "") || a.pageNo - b.pageNo);
  return { terms: terms.length, total: count.results[0].n, results: out, indexing };
}

// 用過的地點，常用的在前，給填地點時的自動完成用。
export async function places(env) {
  const r = await env.DB.prepare(`SELECT p.place, COUNT(*) AS n, MAX(p.updated_at) AS t FROM pages p JOIN books b ON b.id = p.book_id
    WHERE p.deleted_at IS NULL AND b.deleted_at IS NULL AND p.place <> '' GROUP BY p.place ORDER BY n DESC, t DESC LIMIT 300`).all();
  return { places: r.results.map((x) => x.place) };
}
