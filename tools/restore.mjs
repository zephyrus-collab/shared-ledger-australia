// 把一份資料庫備份（backups/ 底下的 .json）轉成可以匯入的 SQL 檔。
// 用法：node tools/restore.mjs <備份檔.json> [輸出檔.sql]
// 完整的還原步驟寫在 docs/03-維運手冊.md 的「從備份還原」，請照那裡的順序做。
//
// 產生的 SQL 會：清空 books、pages、media 三個表，再把備份裡的每一列放回去。
// 它不會建立資料表：資料表由網站自己建立（部署後打開網站一次就會建好最新的結構）。
// 備份比現在的結構舊也沒關係：備份裡沒有的新欄位會用預設值。
import { readFileSync, writeFileSync } from "node:fs";

const [, , input, output = "restore.sql"] = process.argv;
if (!input) { console.error("用法：node tools/restore.mjs <備份檔.json> [輸出檔.sql]"); process.exit(1); }

const backup = JSON.parse(readFileSync(input, "utf8"));
const TABLES = ["books", "pages", "media"];
// 這些欄位不還原：編輯鎖定是暫時狀態；搜尋用文字會在第一次搜尋時自動重建。
const SKIP = { books: ["lock_holder", "lock_until", "search"], pages: ["search"], media: [] };
const lit = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? (Number.isFinite(v) ? String(v) : "NULL") : "'" + String(v).replace(/'/g, "''") + "'");

for (const t of TABLES) if (!Array.isArray(backup.tables && backup.tables[t])) { console.error("這個檔案不是 Memosaic 的備份：缺少 " + t); process.exit(1); }

const lines = ["-- Memosaic 還原檔。備份時間：" + backup.takenAt + "，資料庫結構版本：" + backup.schema];
for (const t of [...TABLES].reverse()) lines.push("DELETE FROM " + t + ";");
for (const t of TABLES) {
  for (const row of backup.tables[t]) {
    const cols = Object.keys(row).filter((c) => /^[a-z_0-9]+$/i.test(c) && !SKIP[t].includes(c));
    lines.push("INSERT INTO " + t + " (" + cols.join(", ") + ") VALUES (" + cols.map((c) => lit(row[c])).join(", ") + ");");
  }
}
writeFileSync(output, lines.join("\n") + "\n");
console.log("已產生 " + output + "：" + TABLES.map((t) => t + " " + backup.tables[t].length + " 筆").join("、"));
console.log("下一步見 docs/03-維運手冊.md 的「從備份還原」。");
