import { test } from "node:test";
import assert from "node:assert/strict";
import { checkStorage } from "../src/trash.js";

const DAY = 86400000;
// 假的資料庫和儲存空間：只模擬 checkStorage 用到的兩個動作。
function fakeEnv(rows, objects, pageSize = 1000) {
  const deleted = [];
  return {
    deleted,
    DB: { prepare: () => ({ bind: (like) => ({ all: async () => ({ results: rows.filter((r) => r.id.startsWith(like.slice(0, -1))) }) }) }) },
    MEDIA: {
      list: async ({ prefix, cursor }) => {
        const all = objects.filter((o) => o.key.startsWith(prefix) && !deleted.includes(o.key)), at = Number(cursor) || 0;
        return { objects: all.slice(at, at + pageSize), truncated: at + pageSize < all.length, cursor: String(at + pageSize) };
      },
      delete: async (keys) => { deleted.push(...keys); },
    },
  };
}
const obj = (key, size, ageDays) => ({ key, size, uploaded: new Date(Date.now() - ageDays * DAY) });
// 把分段的結果全部跑完加總，和畫面上的做法一樣。
async function runAll(env, fix) {
  const sum = { files: 0, bytes: 0, orphanFiles: 0, orphanBytes: 0, pending: 0, missing: 0, cleaned: 0, records: 0 };
  let from = 0, calls = 0;
  while (from != null) {
    const r = await checkStorage(env, fix, from);
    for (const k of Object.keys(sum)) sum[k] += r[k];
    from = r.next; calls++;
    assert.ok(calls < 50);
  }
  return { ...sum, calls };
}

test("儲存空間檢查：分辨正常、孤兒、上傳中、遺失", async () => {
  const rows = [
    { id: "a1-img-ok", kind: "image", deleted_at: null },
    { id: "b2-vid-ok", kind: "video", deleted_at: null },
    { id: "c3-vid-broken", kind: "video", deleted_at: null },
    { id: "d4-pdf-ok", kind: "pdf", deleted_at: null },
    { id: "e5-pdf-broken", kind: "pdf", deleted_at: null },
    { id: "f6-trashed", kind: "image", deleted_at: 123 },
    { id: "07-gone", kind: "image", deleted_at: null },
  ];
  const objects = [
    obj("m/a1-img-ok/d.jpg", 100, 5), obj("m/a1-img-ok/t.jpg", 10, 5),
    obj("m/b2-vid-ok/d.jpg", 100, 5), obj("m/b2-vid-ok/t.jpg", 10, 5), obj("m/b2-vid-ok/v.mp4", 1000, 5),
    obj("m/c3-vid-broken/d.jpg", 100, 5), obj("m/c3-vid-broken/t.jpg", 10, 5),
    obj("m/d4-pdf-ok/d.jpg", 100, 5), obj("m/d4-pdf-ok/t.jpg", 10, 5), obj("m/d4-pdf-ok/f.pdf", 500, 5),
    obj("m/e5-pdf-broken/d.jpg", 100, 5), obj("m/e5-pdf-broken/t.jpg", 10, 5),
    obj("m/f6-trashed/d.jpg", 100, 5),
    obj("m/99-orphan-old/d.jpg", 70, 3), obj("m/99-orphan-old/v.mp4", 700, 3),
    obj("m/88-uploading/d.jpg", 50, 0.1),
    obj("backups/weekly/2026-11-15.json", 40, 1),
  ];
  const env = fakeEnv(rows, objects);
  const r = await runAll(env, false);
  assert.equal(r.files, 16);
  assert.equal(r.orphanFiles, 2);
  assert.equal(r.orphanBytes, 770);
  assert.equal(r.pending, 1);
  assert.equal(r.missing, 3);        // 少了影片檔、少了 PDF 檔、整個不見各一個；在垃圾桶裡的不算遺失
  assert.equal(r.records, 7);
  assert.deepEqual(env.deleted, []); // 只檢查時不刪任何東西

  const fixed = await runAll(env, true);
  assert.equal(fixed.cleaned, 2);
  assert.equal(fixed.orphanFiles, 0);
  assert.deepEqual(env.deleted.sort(), ["m/99-orphan-old/d.jpg", "m/99-orphan-old/v.mp4"]); // 只刪超過一天的孤兒，其他都不碰
});

test("儲存空間檢查：檔案很多時會分成好幾次，結果加起來一樣", async () => {
  const rows = [], objects = [];
  for (let i = 0; i < 4000; i++) {
    const id = (i % 16).toString(16) + "-" + i;
    rows.push({ id, kind: "image", deleted_at: null });
    objects.push(obj("m/" + id + "/d.jpg", 100, 5), obj("m/" + id + "/t.jpg", 10, 5));
  }
  const r = await runAll(fakeEnv(rows, objects, 100), false); // 每次清單只回 100 個，逼它分很多次
  assert.equal(r.files, 8000);
  assert.equal(r.missing, 0);
  assert.equal(r.orphanFiles, 0);
  assert.ok(r.calls > 1);
});
