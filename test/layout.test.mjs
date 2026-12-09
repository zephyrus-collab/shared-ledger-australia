import { test } from "node:test";
import assert from "node:assert/strict";
import { computeLayout, fitNotes, layoutFor, signature, MOSAIC_MAX, FEATURED } from "../public/js/layout.js";

const media = (n) => Array.from({ length: n }, (_, i) => ({ id: "m" + i, w: i % 2 ? 1200 : 1600, h: i % 2 ? 1600 : 1067 }));
const longText = "今天一早就出門，沿著河邊慢慢走，天氣很好。".repeat(40);

test("同樣的內容和種子，排出來的結果完全相同", () => {
  const p = { text: "早上去海邊。\n下午爬山。", mode: "feature", media: media(3) };
  assert.deepEqual(computeLayout(p, 5), computeLayout(p, 5));
  assert.notDeepEqual(computeLayout(p, 5), computeLayout(p, 6));
});

test("所有元件都在頁面範圍內，字體不小於下限", () => {
  for (const mode of ["feature", "mosaic"]) for (let n = 0; n <= 25; n++) for (let seed = 0; seed < 12; seed++) {
    for (const text of ["", "短短一句。", "第一段文字在這裡。\n第二段文字在這裡，稍微長一點點。", longText]) {
      const L = computeLayout({ text, mode, media: media(n) }, seed);
      for (const e of L.els) {
        if (e.t === "deco") continue;
        assert.ok(e.x >= -1 && e.y >= 10 && e.x + e.w <= 101 && e.y + e.h <= 133.4, `${mode} n=${n} seed=${seed} ${e.t} ${JSON.stringify([e.x, e.y, e.w, e.h])}`);
        if (e.fs != null) assert.ok(e.fs >= 2.6 && e.fs <= 4.6);
      }
    }
  }
});

test("照片數量：4 張以內全部展示，超過時是 3 張精選加一疊，馬賽克最多 16 格", () => {
  const count = (L, t) => L.els.filter((e) => e.t === t).length;
  assert.equal(count(computeLayout({ media: media(4) }, 1), "frame"), 4);
  const over = computeLayout({ media: media(23) }, 1);
  assert.equal(count(over, "frame"), FEATURED);
  assert.equal(over.els.find((e) => e.t === "stack").n, 20);
  const mo = computeLayout({ mode: "mosaic", media: media(23) }, 1);
  assert.equal(count(mo, "tile"), MOSAIC_MAX);
  assert.equal(mo.els.filter((e) => e.t === "tile").pop().n, 8);
  assert.equal(count(computeLayout({ mode: "mosaic", media: media(1) }, 1), "frame"), 1);
});

test("長文字會截斷並標記繼續閱讀，短文字不會", () => {
  const withPhotos = computeLayout({ text: longText, media: media(2) }, 3).els.filter((e) => e.t === "note");
  assert.equal(withPhotos.length, 2);
  assert.equal(withPhotos[1].more, true);
  assert.ok(longText.startsWith(withPhotos[0].text.slice(0, 10)));
  const paper = computeLayout({ text: longText, media: [] }, 3).els.find((e) => e.t === "paper");
  assert.equal(paper.more, true);
  assert.ok(paper.text.length > 200 && paper.text.length < longText.length);
  // 每張便條的字數不超過「每行字數 × 行數」，也就是不會溢出便條。
  for (const n of [...withPhotos, paper]) {
    const pad = n.t === "paper" ? 4.5 : 2.4, lh = n.t === "paper" ? 1.75 : 1.7;
    const cpl = Math.floor((n.w - 2 * pad) / n.fs), lines = Math.floor((n.h - 2 * pad) / (n.fs * lh) + 0.05);
    assert.ok(n.text.length + (n.more ? 6 : 0) <= cpl * lines, `${n.t} ${n.text.length} > ${cpl}x${lines}`);
  }
  const short = computeLayout({ text: "今天很開心。", media: [] }, 3).els.find((e) => e.t === "paper");
  assert.equal(short.more, undefined);
  assert.equal(short.text, "今天很開心。");
  assert.deepEqual(fitNotes("", [{ x: 0, y: 0, w: 40, h: 30 }]), []);
});

test("存下來的版面：內容沒變就沿用，內容變了才重算", () => {
  const p = { text: "海邊。", mode: "feature", media: media(2) };
  p.layout = computeLayout(p, 9);
  assert.equal(layoutFor(p), p.layout);
  const changed = { ...p, text: "海邊，風很大。" };
  const L = layoutFor(changed);
  assert.notEqual(L, p.layout);
  assert.equal(L.seed, 9);
  assert.equal(L.sig, signature(changed));
});

import { bounds, NOTE_GAP } from "../public/js/layout.js";
test("便籤和照片之間一定留有間距，便籤彼此不重疊，有文字就一定有便籤", () => {
  const shapes = [(i) => ({ w: 1600, h: 1067 }), (i) => ({ w: 1200, h: 1600 }), (i) => (i % 2 ? { w: 1200, h: 1600 } : { w: 1600, h: 1067 }), () => ({ w: 1000, h: 1000 })];
  const texts = ["測試多頁", "短短一句。", "第一段文字在這裡。\n第二段文字在這裡，稍微長一點點。", longText, "A short English note about the day."];
  let checked = 0;
  for (const mode of ["feature", "mosaic"]) for (const shape of shapes) for (const n of [1, 2, 3, 4, 5, 7, 12, 20]) for (let seed = 0; seed < 40; seed++) for (const text of texts) {
    const m = Array.from({ length: n }, (_, i) => ({ id: "m" + i, ...shape(i) }));
    const L = computeLayout({ text, mode, media: m }, seed);
    const photos = L.els.filter((e) => ["frame", "stack", "tile"].includes(e.t)).map(bounds);
    const notes = L.els.filter((e) => e.t === "note");
    assert.ok(notes.length >= 1, `沒有便籤 ${mode} n=${n} seed=${seed}`);
    const nb = notes.map(bounds);
    for (const a of nb) {
      assert.ok(a.x >= 2.5 && a.y >= 16 && a.x + a.w <= 97.5 && a.y + a.h <= 128, `便籤超出頁面 ${mode} n=${n} seed=${seed} ${JSON.stringify(a)}`);
      for (const p of photos) {
        const gapX = Math.max(p.x - (a.x + a.w), a.x - (p.x + p.w)), gapY = Math.max(p.y - (a.y + a.h), a.y - (p.y + p.h));
        assert.ok(Math.max(gapX, gapY) >= NOTE_GAP - 0.05, `太近 ${mode} n=${n} seed=${seed} gap=${Math.max(gapX, gapY).toFixed(2)}`);
        checked++;
      }
    }
    if (nb.length === 2) assert.ok(nb[0].x + nb[0].w <= nb[1].x || nb[1].x + nb[1].w <= nb[0].x || nb[0].y + nb[0].h <= nb[1].y || nb[1].y + nb[1].h <= nb[0].y, "便籤重疊");
    // 文字沒有被吃掉：便籤上的字加起來是原文的開頭
    const joined = notes.map((e) => e.text).join("").replace(/\s/g, "");
    assert.ok(text.replace(/\s/g, "").startsWith(joined) && (joined.length === text.replace(/\s/g, "").length || notes.some((e) => e.more)), "文字不完整");
  }
  assert.ok(checked > 10000);
});

test("便籤在照片的上方或旁邊，不會在頁面最下面", () => {
  for (const mode of ["feature", "mosaic"]) for (const n of [1, 2, 3, 4, 5, 9, 20]) for (let seed = 0; seed < 30; seed++) for (const text of ["短短一句。", longText]) {
    const m = Array.from({ length: n }, (_, i) => ({ id: "m" + i, w: i % 2 ? 1200 : 1600, h: i % 2 ? 1600 : 1067 }));
    const L = computeLayout({ text, mode, media: m }, seed);
    const notes = L.els.filter((e) => e.t === "note"), photos = L.els.filter((e) => ["frame", "stack", "tile"].includes(e.t));
    const lowestPhoto = Math.max(...photos.map((e) => e.y + e.h));
    for (const e of notes) {
      // 便籤不能整張都在所有照片的下面（上緣要高於最下面那張照片的底），而且上緣要在頁面的上面三分之二。
      assert.ok(e.y < lowestPhoto - 2, `便籤在所有照片下面 ${mode} n=${n} seed=${seed}`);
      assert.ok(e.y < 133.33 * 0.67, `便籤太低 ${mode} n=${n} seed=${seed} y=${e.y}`);
    }
  }
});

test("有換行時每一行一張便籤，後一張不會比前一張高，便籤彼此不重疊", () => {
  const lines = ["早上出門。", "中午在嵐山吃湯豆腐，很好吃，豆腐很嫩。", "下午去天龍寺。", "傍晚在渡月橋看夕陽，人很多。", "晚上回家休息。", "Tomorrow: Osaka!"];
  const overlap = (a, b) => !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
  let checked = 0;
  for (const mode of ["feature", "mosaic"]) for (const n of [1, 2, 3, 4, 5, 7, 12]) for (let np = 2; np <= 6; np++) for (let seed = 0; seed < 30; seed++) {
    if (mode === "mosaic" && n < 2) continue;
    const media = Array.from({ length: n }, (_, i) => ({ id: "m" + i, w: i % 2 ? 1200 : 1600, h: i % 2 ? 1600 : 1067 }));
    const paras = lines.slice(0, np);
    const L = computeLayout({ text: paras.join("\n"), mode, media }, seed);
    const notes = L.els.filter((e) => e.t === "note"), where = `${mode} 照片${n} ${np}段 seed=${seed}`;
    assert.equal(notes.length, np, "便籤張數不等於段落數 " + where);
    notes.forEach((e, i) => assert.ok(e.more ? paras[i].startsWith(e.text.replace(/…$/, "")) : e.text === paras[i], `第 ${i + 1} 張不是第 ${i + 1} 段 ${where}`));
    const tops = notes.map((e) => bounds(e).y);
    for (let i = 1; i < tops.length; i++) assert.ok(tops[i] >= tops[i - 1] - 0.01, `第 ${i + 1} 張比前一張高 ${where} ${tops.map((t) => t.toFixed(2))}`);
    const nb = notes.map(bounds);
    for (let i = 0; i < nb.length; i++) for (let j = i + 1; j < nb.length; j++) assert.ok(!overlap(nb[i], nb[j]), `便籤重疊 ${where}`);
    checked++;
  }
  assert.ok(checked > 1000);
});

test("段落比放得下的便籤還多時：前面的段落各一張，剩下的併進最後一張，順序不變", () => {
  const paras = Array.from({ length: 14 }, (_, i) => "第" + (i + 1) + "段。");
  for (const n of [1, 3, 6]) for (let seed = 0; seed < 20; seed++) {
    const media = Array.from({ length: n }, (_, i) => ({ id: "m" + i, w: 1600, h: 1067 }));
    const notes = computeLayout({ text: paras.join("\n"), mode: "feature", media }, seed).els.filter((e) => e.t === "note");
    assert.ok(notes.length >= 2 && notes.length <= paras.length);
    for (let i = 0; i < notes.length - 1; i++) assert.equal(notes[i].text, paras[i]);
    const tops = notes.map((e) => bounds(e).y);
    for (let i = 1; i < tops.length; i++) assert.ok(tops[i] >= tops[i - 1] - 0.01);
    const last = notes[notes.length - 1];
    assert.ok(paras.slice(notes.length - 1).join("\n").startsWith(last.text.replace(/…$/, "")), "最後一張不是剩下的段落");
  }
});

test("高度差不多、左右並排的便籤：前一段在左邊", () => {
  let sideBySide = 0;
  for (const n of [1, 2, 3, 4, 6]) for (let seed = 0; seed < 40; seed++) {
    const media = Array.from({ length: n }, (_, i) => ({ id: "m" + i, w: 1600, h: 1067 }));
    const notes = computeLayout({ text: "早上出門。\n中午吃拉麵。", mode: "feature", media }, seed).els.filter((e) => e.t === "note");
    const [a, b] = notes.map(bounds);
    if (Math.abs(a.y - b.y) < 4 && !(a.x + a.w <= b.x || b.x + b.w <= a.x) === false) {
      sideBySide++;
      assert.ok(a.x < b.x, `第 1 段在右邊 照片${n} seed=${seed}`);
    }
  }
  assert.ok(sideBySide > 10);
});
