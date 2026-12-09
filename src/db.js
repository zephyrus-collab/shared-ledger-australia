// 資料庫結構與升級。規則：只新增、不破壞。每次結構變動加一個新版本，舊資料原封不動。
// 升級在網站收到第一個請求時自動執行；已有資料時，升級前會先把整個資料庫備份到儲存空間。

const MIGRATIONS = [
  {
    version: 1,
    statements: [
      `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS books (
         id TEXT PRIMARY KEY, title TEXT NOT NULL,
         created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER)`,
      `CREATE TABLE IF NOT EXISTS pages (
         id TEXT PRIMARY KEY, book_id TEXT NOT NULL, pos REAL NOT NULL,
         date TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '',
         mode TEXT NOT NULL DEFAULT 'feature', layout TEXT, rev INTEGER NOT NULL DEFAULT 1,
         created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER)`,
      `CREATE INDEX IF NOT EXISTS pages_book ON pages (book_id, pos)`,
      `CREATE TABLE IF NOT EXISTS media (
         id TEXT PRIMARY KEY, book_id TEXT NOT NULL, page_id TEXT, kind TEXT NOT NULL, pos REAL NOT NULL,
         w INTEGER NOT NULL, h INTEGER NOT NULL, bytes INTEGER NOT NULL, caption TEXT NOT NULL DEFAULT '',
         created_by TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, deleted_at INTEGER)`,
      `CREATE INDEX IF NOT EXISTS media_page ON media (page_id, pos)`,
    ],
  },
  {
    // 影片長度；自己上傳的封面。
    version: 2,
    statements: [
      `ALTER TABLE media ADD COLUMN duration REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE books ADD COLUMN cover_id TEXT`,
    ],
  },
  {
    // 編輯鎖定：誰持有、何時過期。
    version: 3,
    statements: [
      `ALTER TABLE books ADD COLUMN lock_holder TEXT`,
      `ALTER TABLE books ADD COLUMN lock_until INTEGER`,
    ],
  },
  {
    // PDF 附件：原本的檔名、頁數。
    version: 4,
    statements: [
      `ALTER TABLE media ADD COLUMN name TEXT NOT NULL DEFAULT ''`,
      `ALTER TABLE media ADD COLUMN doc_pages INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    // 搜尋用的文字（已轉成不分繁簡、大小寫的形式）。NULL 代表還沒整理，會在搜尋時補上。
    version: 5,
    statements: [
      `ALTER TABLE pages ADD COLUMN search TEXT`,
      `ALTER TABLE books ADD COLUMN search TEXT`,
    ],
  },
  {
    // 連結卡片：media.kind = 'link' 的那一列，指向另一本日記。
    version: 6,
    statements: [
      `ALTER TABLE media ADD COLUMN target_book_id TEXT`,
    ],
  },
  {
    // 分享連結；PDF 附件「分享時公開」的開關（預設不公開）。
    version: 7,
    statements: [
      `CREATE TABLE IF NOT EXISTS shares (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        revoked_at INTEGER,
        opens INTEGER NOT NULL DEFAULT 0,
        last_open_at INTEGER
      )`,
      `CREATE INDEX IF NOT EXISTS shares_book ON shares (book_id)`,
      `ALTER TABLE media ADD COLUMN public INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    // 每一頁自己的標題（沒寫就是空字串）。
    version: 8,
    statements: [
      `ALTER TABLE pages ADD COLUMN title TEXT NOT NULL DEFAULT ''`,
    ],
  },
];

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;
const TABLES = ["books", "pages", "media"];

let ready = null;

async function currentVersion(db) {
  try {
    const row = await db.prepare("SELECT v FROM meta WHERE k = 'schema'").first();
    return row ? Number(row.v) : 0;
  } catch (e) {
    return 0; // meta 表還不存在，代表全新的資料庫
  }
}

// 把三個資料表完整匯出成一份 JSON，存進儲存空間的 backups/ 底下。
// 做法：請資料庫直接把每一列組成 JSON 文字，這裡只負責把文字接起來。
// 這樣不管資料多大，這支程式本身幾乎不花運算時間（免費方案每次只有 10 毫秒可用）。
// 一次取一小批，是因為資料庫單次回傳的大小有上限。
const BACKUP_BATCH = { books: 500, pages: 100, media: 1000 };
export async function backupDatabase(env, name) {
  const db = env.DB, parts = [], rows = [];
  parts.push('{"takenAt":' + JSON.stringify(new Date().toISOString()) + ',"schema":' + (await currentVersion(db)) + ',"tables":{');
  for (let t = 0; t < TABLES.length; t++) {
    const table = TABLES[t];
    const cols = (await db.prepare("PRAGMA table_info(" + table + ")").all()).results.map((c) => c.name).filter((c) => /^[a-z_0-9]+$/i.test(c));
    const expr = "'{' || " + cols.map((c, i) => "'" + (i ? "," : "") + '"' + c + '":\' || json_quote(' + c + ")").join(" || ") + " || '}'";
    parts.push((t ? "," : "") + JSON.stringify(table) + ":[");
    let last = 0, count = 0;
    for (;;) {
      const r = await db.prepare("SELECT rowid AS _r, " + expr + " AS j FROM " + table + " WHERE rowid > ?1 ORDER BY rowid LIMIT ?2").bind(last, BACKUP_BATCH[table]).all();
      if (!r.results.length) break;
      for (const x of r.results) { parts.push((count ? "," : "") + x.j); count++; }
      last = r.results[r.results.length - 1]._r;
      if (r.results.length < BACKUP_BATCH[table]) break;
    }
    parts.push("]");
    rows.push(count);
  }
  parts.push("}}");
  const blob = new Blob(parts, { type: "application/json" });
  await env.MEDIA.put("backups/" + name + ".json", blob, { httpMetadata: { contentType: "application/json" } });
  return { key: "backups/" + name + ".json", bytes: blob.size, rows };
}

// 系統自己的小筆記（例如「上次備份是什麼時候」），存在 meta 表。
export async function setMeta(env, k, v) {
  await env.DB.prepare("INSERT INTO meta (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = ?2").bind(k, typeof v === "string" ? v : JSON.stringify(v)).run();
}
export async function getMetaAll(env) {
  const out = {};
  for (const r of (await env.DB.prepare("SELECT k, v FROM meta").all()).results) out[r.k] = r.v;
  return out;
}

async function migrate(env) {
  const db = env.DB;
  let version = await currentVersion(db);
  if (version > 0 && version < SCHEMA_VERSION && env.MEDIA) {
    await backupDatabase(env, "before-upgrade/v" + version + "-" + Date.now()); // 備份失敗就不升級
  }
  for (const m of MIGRATIONS) {
    if (m.version <= version) continue;
    const stmts = m.statements.map((s) => db.prepare(s));
    stmts.push(db.prepare("INSERT INTO meta (k, v) VALUES ('schema', ?1) ON CONFLICT(k) DO UPDATE SET v = ?1").bind(String(m.version)));
    await db.batch(stmts); // 同一批全部成功或全部不做
    version = m.version;
  }
  return version;
}

export function ensureSchema(env) {
  if (!ready) ready = migrate(env).catch((e) => { ready = null; throw e; });
  return ready;
}
