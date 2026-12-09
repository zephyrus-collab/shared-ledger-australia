// 排版引擎：把一頁的內容（照片、文字、呈現方式）算成一組有位置的元件。
// 算出來的結果會存進資料庫，之後閱讀時直接照著畫，不再重算。
// LAYOUT_VERSION 加一，代表排法改版：所有頁面在下次打開時會用新排法重排一次（各頁的隨機種子不變）。
// 單位：頁面寬度 = 100，頁面高度 = 133.33（3:4）。
export const LAYOUT_VERSION = 4;
export const NOTE_GAP = 2.4; // 便籤和照片之間至少留的空隙
export const FEATURED = 3;
export const MOSAIC_MAX = 16;
export const MAX_MEDIA = 60;
const MIN_FS = 2.6, MAX_FS = 4.6;
const TAPES = 5, NOTE_COLORS = 4;

// 版型：[x, y, w, h]，單位是頁面寬高的百分比。m = 照片位置，n = 便條位置。
// 版型：m 是照片的位置，n 是預留給便籤的位置，數字是 [左, 上, 寬, 高]，單位是頁面寬、高的百分比。
// 便籤一律放在照片的上方或旁邊，不放在頁面最下面（使用者的要求：避免文字都擠在底部）。
const T = {
  1: [ { m: [[5,16,56,62]], n: [[64,16,31,30],[64,49,31,29]] },
       { m: [[12,38,76,56]], n: [[7,14,45,21],[55,15,38,20]] } ],
  2: [ { m: [[6,14,56,37],[6,54,56,40]], n: [[65,16,30,34],[65,54,30,30]] },
       { m: [[7,40,41,52],[52,41,41,52]], n: [[7,14,41,22],[52,15,41,21]] },
       { m: [[6,14,50,34],[6,51,88,43]], n: [[59,14,35,17],[59,33,35,16]] } ],
  3: [ { m: [[6,14,50,32],[6,49,44,31],[53,60,41,34]], n: [[59,15,35,20],[59,37,35,20]] },
       { m: [[6,36,42,28],[52,37,42,28],[22,66,56,29]], n: [[6,14,42,19],[52,15,42,18]] } ],
  4: [ { m: [[8,35,40,29],[52,35,40,29],[8,65,40,29],[52,65,40,29]], n: [[8,14,40,18],[52,15,40,17]] },
       { m: [[6,14,54,34],[62,46,32,24],[62,71,32,23],[6,50,54,44]], n: [[62,14,32,29]] } ],
};
const MOSAIC_NOTES = [[6,14,42,18],[52,15,42,17]];
// 段落多（每段一張便籤）時才會用到的版型：照片排在一側，便籤由上往下疊在另一側（在照片旁邊，不在頁面最下面）。
const T_TALL = {
  1: [ { m: [[6,22,52,56]], n: [[61,15,33,78]] } ],
  2: [ { m: [[6,14,52,38],[6,55,52,38]], n: [[61,15,33,78]] } ],
  3: [ { m: [[6,14,52,26],[6,43,52,26],[6,72,52,23]], n: [[61,15,33,78]] } ],
  4: [ { m: [[6,14,52,27],[6,44,25,24],[33,44,25,24],[6,71,52,24]], n: [[61,15,33,78]] } ],
};
const PAPER = [8, 15, 84, 79];
const DECO_SPOTS = [
  { k: "sprig", x: 1.5, y: 104, w: 9, h: 15, r: -14 },
  { k: "sprig", x: 89, y: 60, w: 8, h: 14, r: 18 },
  { k: "daisy", x: 88, y: 2.5, w: 8.5, h: 8.5, r: 0 },
  { k: "daisy", x: 2, y: 62, w: 7, h: 7, r: 0 },
  { k: "stamp", x: 84, y: 116, w: 11, h: 11, r: 14 },
  { k: "star", x: 46, y: 123, w: 5.5, h: 5.5, r: 12 },
  { k: "heart", x: 2.5, y: 14, w: 6, h: 6, r: -10 },
];

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r2 = (v) => Math.round(v * 100) / 100;
const box = (s) => ({ x: s[0], y: s[1] * 4 / 3, w: s[2], h: s[3] * 4 / 3 });

/* ---------- 文字 ---------- */
// 用「每行幾個字、總共幾行」來估算文字放不放得下。英數字大約佔半個中文字寬。
const NOTE = { pad: 2.4, lh: 1.7 }, PAPER_BOX = { pad: 4.5, lh: 1.75 };
const widthOf = (s) => { let n = 0; for (const ch of s) n += ch.charCodeAt(0) < 0x2e80 ? 0.55 : 1; return n; };
function fits(b, text, fs, g) {
  const cpl = Math.floor((b.w - 2 * g.pad) / fs + 0.01) - 1; // 留一個字的餘裕給標點換行
  const lines = Math.floor((b.h - 2 * g.pad) / (fs * g.lh) + 0.05);
  if (cpl < 2 || lines < 1) return false;
  let need = 0;
  for (const para of text.split("\n")) need += Math.max(1, Math.ceil(widthOf(para) / cpl));
  return need <= lines;
}
// 放得下的最大字體；連最小字體都放不下時回傳 null。
function fontFor(b, text, g, min = MIN_FS, max = MAX_FS) {
  for (let fs = max; fs >= min - 0.001; fs -= 0.1) if (fits(b, text, fs, g)) return r2(fs);
  return null;
}
const RESERVE = "…繼續閱讀哦";
// 截出放得下的開頭，盡量切在標點或換行之後。reserve 為 true 時留位置給「繼續閱讀」。
function cutToFit(text, b, fs, g, reserve) {
  const tail = reserve ? RESERVE : "";
  if (fits(b, text + (reserve ? "" : ""), fs, g)) return [text, ""];
  let lo = 1, hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(b, text.slice(0, mid) + tail, fs, g)) lo = mid; else hi = mid - 1;
  }
  let best = -1;
  for (let i = Math.floor(lo * 0.6); i < lo; i++) if ("。！？；，、\n.!?;, ".includes(text[i])) best = i;
  let at = best >= 0 ? best + 1 : lo;
  if (best < 0 && "。！？；，、.!?;,".includes(text[at] || "\u0000")) at++; // 標點不要掉到下一張的開頭（每行留有一個字的餘裕）
  return [text.slice(0, at).trim(), text.slice(at).trim()];
}
function splitMid(s) {
  const mid = Math.floor(s.length / 2);
  let best = -1;
  for (let i = 0; i < s.length - 1; i++) {
    if ("，。！？、；,.!?; \n".includes(s[i]) && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  }
  if (best < 0 || Math.abs(best - mid) > s.length * 0.3) best = mid;
  return [s.slice(0, best + 1).trim(), s.slice(best + 1).trim()].filter(Boolean);
}

// 把文字分配到便條位置。放不下時截斷，並標記 more（顯示「繼續閱讀」）。
export function fitNotes(text, boxes) {
  text = String(text || "").replace(/\r/g, "").replace(/\n{2,}/g, "\n").trim();
  if (!text || !boxes.length) return [];
  const paras = text.split("\n").map((p) => p.trim()).filter(Boolean);
  const tryParts = (parts) => {
    const sized = parts.map((t, i) => ({ text: t, fs: fontFor(boxes[i], t, NOTE), more: false }));
    return sized.every((x) => x.fs != null) ? sized : null;
  };
  let done = null;
  if (boxes.length === 1) done = tryParts([text]);
  else if (paras.length === 1) {
    if (text.length <= 50) done = tryParts([text]);
    if (!done) { const two = splitMid(text); if (two.length === 2) done = tryParts(two); }
  } else {
    let bestK = 1, bestD = Infinity;
    for (let k = 1; k < paras.length; k++) {
      const d = Math.abs(paras.slice(0, k).join("").length - paras.slice(k).join("").length);
      if (d < bestD) { bestD = d; bestK = k; }
    }
    done = tryParts([paras.slice(0, bestK).join("\n"), paras.slice(bestK).join("\n")]);
    if (!done && fits(boxes[0], text, MIN_FS, NOTE) === false) done = null;
  }
  if (done) return done;
  // 放不下：依序填滿，最後一張留位置給「繼續閱讀」。
  const out = [];
  let rest = text;
  for (let i = 0; i < boxes.length && rest; i++) {
    const last = i === boxes.length - 1;
    const [head, tail] = cutToFit(rest, boxes[i], MIN_FS, NOTE, last);
    out.push({ text: head, fs: MIN_FS, more: false });
    rest = tail;
  }
  if (rest && out.length) out[out.length - 1].more = true;
  return out;
}

/* ---------- 版面 ---------- */
function frameEl(item, slot, rand, index) {
  const b = box(slot), pad = 1.5, cap = 5.2;
  const a = clamp((item.w || 3) / (item.h || 2), 0.72, 1.7);
  const pw = Math.min(b.w - 2 * pad, (b.h - pad - cap) * a), ph = pw / a;
  const fw = pw + 2 * pad, fh = ph + pad + cap;
  const el = {
    t: "frame", m: item.id, i: index,
    x: r2(b.x + (b.w - fw) / 2 + (rand() - 0.5) * 1.6), y: r2(b.y + (b.h - fh) / 2 + (rand() - 0.5) * 1.2),
    w: r2(fw), h: r2(fh), r: r2((rand() - 0.5) * 6.5), pw: r2(pw), ph: r2(ph), pad,
  };
  const c = Math.floor(rand() * TAPES), where = rand();
  el.tape = where < 0.5 ? { c, at: "top", r: r2((rand() - 0.5) * 8) } : { c, at: where < 0.75 ? "left" : "right", r: 0 };
  return el;
}
function stackEl(item, slot, rand, extra, index) {
  const b = box(slot), pad = 1.5, cap = 5.2, a = 1.15;
  const pw = Math.min(b.w - 2 * pad - 3, (b.h - pad - cap - 2) * a), ph = pw / a;
  const fw = pw + 2 * pad, fh = ph + pad + cap;
  return { t: "stack", m: item.id, i: index, n: extra, x: r2(b.x + (b.w - fw) / 2), y: r2(b.y + (b.h - fh) / 2),
    w: r2(fw), h: r2(fh), r: r2((rand() - 0.5) * 4), pw: r2(pw), ph: r2(ph), pad };
}
function noteEl(part, b, rand, kind = "note") {
  const el = {
    t: kind, x: r2(b.x + (rand() - 0.5) * 1.2), y: r2(b.y + (rand() - 0.5) * 1.2), w: r2(b.w), h: r2(b.h),
    r: r2((rand() - 0.5) * (kind === "paper" ? 1.6 : 5)), c: Math.floor(rand() * NOTE_COLORS), fs: part.fs, text: part.text,
  };
  if (part.more) el.more = true;
  if (rand() < 0.6) el.tape = { c: Math.floor(rand() * TAPES), r: r2((rand() - 0.5) * 10) };
  return el;
}

/* ---------- 便籤：避開照片、留間距、位置自由一點 ---------- */
// 一個元件轉了角度之後實際佔到的範圍。
export function bounds(el) {
  const a = Math.abs(el.r || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const w = el.w * c + el.h * s, h = el.w * s + el.h * c, cx = el.x + el.w / 2, cy = el.y + el.h / 2;
  const grow = el.t === "stack" ? 1.6 : 0; // 照片堆後面那幾張會露出一點邊
  return { x: cx - w / 2 - grow, y: cy - h / 2 - grow, w: w + 2 * grow, h: h + 2 * grow };
}
const SAFE = { x: 4, y: 17.5, r: 96, b: 126.5 }; // 便籤可以用的範圍（避開頁首和頁碼）
const NOTE_TILT = 3.2, TAPE_UP = 1.8;
// 把便籤的預定位置修到不碰到任何照片：碰到時，從損失最少的那一邊往內縮。
function clearOf(b, obstacles, margin, inset) {
  let x = Math.max(b.x, SAFE.x + inset), y = Math.max(b.y, SAFE.y + inset), r = Math.min(b.x + b.w, SAFE.r - inset), bt = Math.min(b.y + b.h, SAFE.b - inset);
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const o of obstacles) {
      const ox = o.x - margin, oy = o.y - margin, or = o.x + o.w + margin, ob = o.y + o.h + margin;
      if (ox >= r || or <= x || oy >= bt || ob <= y) continue;
      const cuts = [["t", ob - y], ["b", bt - oy], ["l", or - x], ["r", r - ox]]
        .map(([k, d]) => [k, d / (k === "t" || k === "b" ? bt - y : r - x)]).sort((a, c) => a[1] - c[1]);
      const k = cuts[0][0];
      if (k === "t") y = ob; else if (k === "b") bt = oy; else if (k === "l") x = or; else r = ox;
      moved = true;
    }
    if (!moved) break;
  }
  return { x, y, w: Math.max(0, r - x), h: Math.max(0, bt - y) };
}
function linesFor(w, text, fs) {
  const cpl = Math.floor((w - 2 * NOTE.pad) / fs + 0.01) - 1;
  if (cpl < 2) return 99;
  let n = 0;
  for (const para of text.split("\n")) n += Math.max(1, Math.ceil(widthOf(para) / cpl));
  return n;
}
// slots：版型預留給便籤的位置；obstacles：照片實際佔到的範圍。
function placeNotes(text, slots, obstacles, rand) {
  // 傾斜的便籤四個角會多佔一點位置，先把這個量算進間距裡。
  const tiltRoom = (b) => Math.sin(NOTE_TILT * Math.PI / 180) * Math.max(b.w, b.h) / 2;
  let free = slots.map((b) => clearOf(b, obstacles, NOTE_GAP + tiltRoom(b), tiltRoom(b)))
    .map((b) => ({ x: b.x, y: b.y + TAPE_UP, w: b.w, h: b.h - TAPE_UP })) // 上緣留位置給紙膠帶
    .filter((b) => b.w >= 18 && b.h >= 9);
  if (!free.length) return [];
  const paras = String(text || "").replace(/\r/g, "").split("\n").map((p) => p.trim()).filter(Boolean);
  if (paras.length >= 2) return stackNotes(paras, free, rand);
  // 只有一段：文字很短、放一張就夠時，隨機挑一個位置，不要每次都貼在同一處。
  if (free.length > 1) {
    const k = Math.floor(rand() * free.length), solo = fitNotes(text, [free[k]]);
    if (solo.length === 1 && !solo[0].more && solo[0].fs >= 3.4) free = [free[k]];
  }
  let parts = fitNotes(text, free);
  // 分成兩張卻放得很勉強（字太小或被截斷）時，改成整段放進最大的那一張，通常比較好讀。
  if (free.length > 1 && (parts.some((x) => x.more) || parts.some((x) => x.fs < 3))) {
    const big = free.slice().sort((a, c) => c.w * c.h - a.w * a.h)[0], solo = fitNotes(text, [big]);
    const worst = (list) => Math.min(...list.map((x) => x.fs));
    if (solo.length === 1 && !solo[0].more && (parts.some((x) => x.more) || solo[0].fs > worst(parts))) { free = [big]; parts = solo; }
  }
  return parts.map((part, i) => {
    const n = shapeNote(part, free[i], rand);
    n.el.y = r2(n.b.y + Math.max(0, n.b.h - n.el.h) * rand());
    return n.el;
  });
}

// 一張便籤的大小、角度、顏色、紙膠帶（垂直位置由呼叫的人決定）。大小跟著文字走，不把整個預留位置填滿。
function shapeNote(part, b, rand) {
  const tape = rand() < 0.65 ? { c: Math.floor(rand() * TAPES), r: r2((rand() - 0.5) * 10) } : null;
  let w = b.w, h;
  if (!part.more) {
    const one = linesFor(b.w, part.text, part.fs) === 1;
    if (one) w = clamp(Math.max(...part.text.split("\n").map(widthOf)) * part.fs + part.fs * 1.4 + 2 * NOTE.pad + 2, 20, b.w);
    else w = clamp(b.w * (0.86 + rand() * 0.14), 20, b.w);
    while (linesFor(w, part.text, part.fs) > Math.floor((b.h - 2 * NOTE.pad) / (part.fs * NOTE.lh) + 0.05) && w < b.w) w = Math.min(b.w, w + 1);
  }
  h = clamp(linesFor(w, part.text, part.fs) * part.fs * NOTE.lh + 2 * NOTE.pad + 1.6, 9, b.h);
  if (part.more) h = b.h;
  const el = { t: "note", x: r2(b.x + (b.w - w) * rand()), y: b.y, w: r2(w), h: r2(h),
    r: r2((rand() - 0.5) * 2 * NOTE_TILT), c: Math.floor(rand() * NOTE_COLORS), fs: part.fs, text: part.text };
  if (part.more) el.more = true;
  if (tape) el.tape = tape;
  return { el, b };
}

/* ---------- 有換行的文字：每一段一張便籤，由上往下排 ---------- */
const paraCount = (text) => String(text || "").replace(/\r/g, "").split("\n").filter((p) => p.trim()).length;
// 一個版型大約放得下幾張便籤（每張至少一行最小的字）。扣掉紙膠帶和與照片的間距，粗略估計即可。
function roomFor(tpl) {
  return tpl.n.reduce((n, s) => n + Math.max(1, Math.floor((box(s).h - TAPE_UP - NOTE_GAP - 1.5 + STACK_GAP) / (NOTE_MIN_H + STACK_GAP))), 0);
}
// 使用者的規則：每換一行就是一張便籤，而且後一張不能排在比前一張還要上面的位置。
// 做法：
//   1. 版型預留給便籤的每個位置，看高度能疊幾張（至少放得下一行最小的字）。
//   2. 把便籤分給這些位置：哪個位置目前每張分到的空間最大，就再給它一張。
//   3. 每個位置裡的便籤由上往下疊；所有便籤依閱讀順序排好（由上到下，同一排由左到右），第 1 段給第一張，依此類推。
//   4. 每張的垂直位置在自己的範圍內隨機，但「看起來的上緣」（含傾斜）不能比前一張高。
// 段落比放得下的便籤還多時，剩下的段落併進最後一張（放不下的部分照常顯示「繼續閱讀」）。
// STACK_GAP：上下疊的兩張便籤之間的空隙。便籤會傾斜，寬的便籤角落最多上下突出約 1.3，所以要留比兩倍再多一點。
const STACK_GAP = 3, NOTE_MIN_H = MIN_FS * NOTE.lh + 2 * NOTE.pad + 1.6;
// 傾斜後，便籤看起來的上緣比沒傾斜時高出多少（回傳負數或 0）。
const tiltLift = (w, h, r) => { const a = Math.abs(r) * Math.PI / 180; return h / 2 - (w * Math.sin(a) + h * Math.cos(a)) / 2; };
function stackNotes(paras, free, rand) {
  const cap = free.map((b) => Math.max(1, Math.floor((b.h + STACK_GAP) / (NOTE_MIN_H + STACK_GAP))));
  const k = Math.min(paras.length, cap.reduce((a, c) => a + c, 0));
  const groups = paras.slice(0, k - 1).concat([paras.slice(k - 1).join("\n")]);
  const cnt = free.map(() => 0);
  for (let i = 0; i < k; i++) {
    let best = -1, bv = -1;
    free.forEach((b, r) => { if (cnt[r] < cap[r]) { const v = (b.h / (cnt[r] + 1)) * Math.sqrt(b.w); if (v > bv) { bv = v; best = r; } } });
    cnt[best]++;
  }
  const subs = [];
  free.forEach((b, r) => {
    const c = cnt[r];
    if (!c) return;
    const sh = (b.h - STACK_GAP * (c - 1)) / c;
    for (let j = 0; j < c; j++) subs.push({ x: b.x, y: b.y + j * (sh + STACK_GAP), w: b.w, h: sh });
  });
  // 閱讀順序：高度差不多（4 以內）的算同一排，同一排由左到右；不同排由上到下。
  subs.sort((a, c) => (Math.abs(a.y - c.y) < 4 ? a.x - c.x : a.y - c.y));
  const notes = groups.map((text, i) => {
    const b = subs[i];
    let fs = fontFor(b, text, NOTE), part;
    if (fs != null) part = { text, fs, more: false };
    else { const [head] = cutToFit(text, b, MIN_FS, NOTE, true); part = { text: head, fs: MIN_FS, more: true }; }
    return shapeNote(part, b, rand);
  });
  // 每張「看起來的上緣」最多可以到多低：自己的範圍，以及後面每一張的範圍（後面的不能比它高）。
  const lift = (n) => tiltLift(n.el.w, n.el.h, n.el.r);
  const hi = notes.map((n) => n.b.y + Math.max(0, n.b.h - n.el.h) + lift(n));
  for (let i = hi.length - 2; i >= 0; i--) hi[i] = Math.min(hi[i], hi[i + 1]);
  let prev = -Infinity;
  return notes.map((n, i) => {
    let lo = Math.max(n.b.y + lift(n), prev);
    if (lo > hi[i]) { n.el.r = 0; lo = Math.max(n.b.y, prev); } // 極少數情況：拉正這張就排得下
    const top = lo + Math.max(0, hi[i] - lo) * rand();
    prev = top;
    n.el.y = r2(top - lift(n));
    return n.el;
  });
}

// page: { text, mode, media: [{id, w, h}] }；seed 決定版型和隨機的角度、顏色。
export function computeLayout(page, seed) {
  seed = Math.abs(Math.floor(Number(seed) || 0));
  const rand = rng(seed * 7919 + 13);
  const media = (page.media || []).slice(0, MAX_MEDIA);
  const els = [];
  const flip = rand() < 0.5;
  const fx = (s) => (flip ? [100 - s[0] - s[2], s[1], s[2], s[3]] : s);

  DECO_SPOTS.slice().sort(() => rand() - 0.5).slice(0, 3).forEach((s) => els.push({ t: "deco", ...s }));

  const mosaic = page.mode === "mosaic" && media.length >= 2;
  if (!media.length) {
    // 沒有照片：文字為主，一張大信紙。
    const b = box(PAPER);
    const text = String(page.text || "").replace(/\r/g, "").trim();
    if (text) {
      let fs = fontFor(b, text, PAPER_BOX, 3.0), head = text, tail = "";
      if (fs == null) { fs = 3.0; [head, tail] = cutToFit(text, b, fs, PAPER_BOX, true); }
      els.push(noteEl({ text: head, fs, more: !!tail }, b, rand, "paper"));
    }
  } else if (mosaic) {
    const shown = Math.min(media.length, MOSAIC_MAX);
    const cols = shown <= 4 ? 2 : shown <= 9 ? 3 : 4, rows = Math.ceil(shown / cols);
    const hasText = !!String(page.text || "").trim();
    // 有文字時，上方留給便籤，照片格子往下排。段落多（每段一張便籤）時，便籤區跟著加高，最多到頁面一半。
    const nPara = paraCount(page.text);
    const topPct = hasText ? Math.min(52, 36 + Math.max(0, nPara - 2) * 8) : 14;
    const ax = 6, ay = topPct * 4 / 3, aw = 88, ah = (93 - topPct) * 4 / 3, gap = 1.6;
    const size = Math.min((aw - gap * (cols - 1)) / cols, (ah - gap * (rows - 1)) / rows);
    const ox = ax + (aw - (size * cols + gap * (cols - 1))) / 2, oy = ay + (ah - (size * rows + gap * (rows - 1))) / 2;
    for (let i = 0; i < shown; i++) {
      const el = { t: "tile", m: media[i].id, i, x: r2(ox + (i % cols) * (size + gap)), y: r2(oy + Math.floor(i / cols) * (size + gap)),
        w: r2(size), h: r2(size), r: r2((rand() - 0.5) * 3.2) };
      if (i === shown - 1 && media.length > shown) el.n = media.length - shown + 1;
      els.push(el);
    }
    const tiles = els.filter((e) => e.t === "tile").map(bounds);
    const band = topPct - 14 - 3; // 便籤區的高度（頁面高度的百分比）
    const boxes = MOSAIC_NOTES.map((s) => box([s[0], s[1], s[2], band]));
    const two = fitNotes(page.text, boxes);
    placeNotes(page.text, two.length === 1 && nPara < 2 ? [box([10, 14, 80, 19])] : boxes, tiles, rand).forEach((e) => els.push(e));
  } else {
    const over = media.length > 4;
    let variants = T[over ? 4 : media.length];
    // 有換行（每段一張便籤）時，優先用便籤空間夠放下所有段落的版型；都不夠就用空間最大的。
    const nPara = paraCount(page.text);
    if (nPara >= 2) {
      variants = variants.concat(T_TALL[over ? 4 : media.length] || []);
      const caps = variants.map(roomFor), need = Math.min(nPara, Math.max(...caps));
      variants = variants.filter((v, i) => caps[i] >= need);
    }
    const tpl = variants[seed % variants.length];
    (over ? media.slice(0, FEATURED) : media).forEach((item, i) => els.push(frameEl(item, fx(tpl.m[i]), rand, i)));
    if (over) els.push(stackEl(media[FEATURED], fx(tpl.m[3]), rand, media.length - FEATURED, FEATURED));
    // 便條依閱讀順序排列：左右並排時先左後右，上下排列時先上後下。
    const boxes = tpl.n.map((s) => box(fx(s))).sort((a, b) => (Math.abs(a.x - b.x) > 15 ? a.x - b.x : a.y - b.y));
    const photos = els.filter((e) => e.t === "frame" || e.t === "stack").map(bounds);
    placeNotes(page.text, boxes, photos, rand).forEach((e) => els.push(e));
  }
  return { v: LAYOUT_VERSION, seed, sig: signature(page), els };
}
// 用來判斷存下來的版面是否還對應目前的內容。內容沒變就沿用，不重算。
export function signature(page) {
  const ids = (page.media || []).map((m) => m.id).join(",");
  const text = String(page.text || "");
  let hsh = 0;
  for (let i = 0; i < text.length; i++) hsh = (Math.imul(hsh, 31) + text.charCodeAt(i)) | 0;
  return (page.mode === "mosaic" ? "m" : "f") + "|" + ids + "|" + text.length + ":" + hsh;
}

export function layoutFor(page) {
  const saved = page.layout;
  if (saved && saved.v === LAYOUT_VERSION && Array.isArray(saved.els) && saved.sig === signature(page)) return saved;
  return computeLayout(page, saved && Number.isFinite(saved.seed) ? saved.seed : 0);
}
