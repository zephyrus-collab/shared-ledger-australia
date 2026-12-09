import { test } from "node:test";
import assert from "node:assert/strict";
import { norm, normalize, parseDate, dateMatches } from "../src/search.js";

test("正規化：大小寫、全形半形、繁簡、異體字", () => {
  assert.equal(norm("ＡＢＣ　abc"), "abc abc");
  assert.equal(norm("臺灣"), norm("台湾"));
  assert.equal(norm("台灣"), norm("臺灣"));
  assert.equal(norm("裡面"), norm("裏面"));
  assert.equal(norm("嵐山"), norm("岚山"));
  assert.equal(norm("１２３"), "123");
  const n = normalize("Ａ嵐山");
  assert.deepEqual(n.map, [0, 1, 2]);
});

test("日期：YYYYMMDD 和各種寫法", () => {
  const day = { y: 2026, m: 11, d: 17 };
  for (const t of ["20261117", "2026-11-17", "2026/11/17", "2026.11.17", "2026年11月17日", "2026-11-7".replace("-7", "-17"), "2026/1/5"]) assert.ok(parseDate(t), t);
  for (const t of ["20261117", "2026-11-17", "2026/11/17", "2026.11.17", "2026年11月17日"]) assert.deepEqual(parseDate(t), day, t);
  assert.deepEqual(parseDate("2026/1/5"), { y: 2026, m: 1, d: 5 });
  for (const t of ["202611", "2026-11", "2026/11", "2026.11", "2026年11月"]) assert.deepEqual(parseDate(t), { y: 2026, m: 11 }, t);
  for (const t of ["2026", "2026年"]) assert.deepEqual(parseDate(t), { y: 2026 }, t);
  for (const t of ["11/17", "11-17", "11.17", "1117", "11月17日"]) assert.deepEqual(parseDate(t), { m: 11, d: 17 }, t);
  assert.deepEqual(parseDate("11月"), { m: 11 });
  for (const t of ["嵐山", "abc", "20261340", "1340", "99999999", "12"]) assert.equal(parseDate(t), null, t);
  assert.ok(dateMatches("2026-11-17", parseDate("20261117")));
  assert.ok(dateMatches("2026-11-17", parseDate("202611")));
  assert.ok(dateMatches("2025-11-17", parseDate("1117")));
  assert.ok(!dateMatches("2026-11-18", parseDate("20261117")));
  assert.ok(!dateMatches("", parseDate("2026")));
});
