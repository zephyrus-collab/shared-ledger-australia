// 把排好的版面畫成畫面。閱讀和編輯共用這一份。
import { h, btn, fmtDate } from "./ui.js";
import { mediaUrl } from "./api.js";
import { layoutFor } from "./layout.js";
import { fmtDuration } from "./media.js";

const TAPE_COLORS = ["#e8b7a6", "#a9c6c2", "#e5cf8f", "#c7b6d6", "#b9cf9f"];

const svg = (inner, vb) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb + '" aria-hidden="true">' + inner + "</svg>";
const DECO = {
  sprig() {
    let leaves = "";
    for (let i = 0; i < 5; i++) {
      const y = 78 - i * 14, s = i % 2 ? 1 : -1;
      leaves += '<path d="M30 ' + y + " q" + s * 16 + " -10 " + s * 20 + " -22 q" + -s * 14 + " 4 " + -s * 20 + ' 22z" fill="#9db08a" opacity=".85"/>';
    }
    return svg('<path d="M30 96 C30 70 30 40 30 10" stroke="#7d8f6c" stroke-width="2" fill="none" stroke-linecap="round"/>' + leaves, "0 0 60 100");
  },
  daisy() {
    let p = "";
    for (let i = 0; i < 10; i++) p += '<ellipse cx="30" cy="12" rx="5.5" ry="12" fill="#fffdf6" stroke="#e3d9c4" stroke-width=".8" transform="rotate(' + i * 36 + ' 30 30)"/>';
    return svg(p + '<circle cx="30" cy="30" r="7" fill="#e7c15a"/>', "0 0 60 60");
  },
  heart: () => svg('<path d="M30 50 C8 34 10 14 22 14 c5 0 8 4 8 7 c0-3 3-7 8-7 c12 0 14 20-8 36z" fill="none" stroke="#c2553f" stroke-width="2.4" stroke-linejoin="round" opacity=".75"/>', "0 0 60 60"),
  stamp: () => svg('<circle cx="30" cy="30" r="25" fill="none" stroke="#6f86a8" stroke-width="1.6" stroke-dasharray="3 2.4" opacity=".8"/><circle cx="30" cy="30" r="19" fill="none" stroke="#6f86a8" stroke-width="1" opacity=".8"/><path d="M14 34 l32 -10 l-12 16 l-4 -7 l-8 2z" fill="#6f86a8" opacity=".8"/>', "0 0 60 60"),
  star: () => svg('<path d="M30 6 l6.5 15 16 1.6 -12 11 3.6 16 -14.1 -8.4 -14.1 8.4 3.6 -16 -12 -11 16 -1.6z" fill="#e7c15a" opacity=".85"/>', "0 0 60 60"),
};

function place(e, el) {
  e.style.left = el.x + "cqw"; e.style.top = el.y + "cqw";
  e.style.width = el.w + "cqw"; e.style.height = el.h + "cqw";
  if (el.r) e.style.transform = "rotate(" + el.r + "deg)";
}
function tape(t, parentW, width = 15) {
  const e = h("div", "tape");
  e.style.backgroundColor = TAPE_COLORS[t.c % TAPE_COLORS.length];
  e.style.width = width + "cqw";
  if (!t.at || t.at === "top") { e.style.left = (parentW - width) / 2 + "cqw"; e.style.top = "-1.7cqw"; e.style.transform = "rotate(" + (t.r || 0) + "deg)"; }
  else if (t.at === "left") { e.style.left = "-5cqw"; e.style.top = ".4cqw"; e.style.transform = "rotate(-38deg)"; }
  else { e.style.right = "-5cqw"; e.style.top = ".4cqw"; e.style.transform = "rotate(38deg)"; }
  return e;
}
function img(id, variant, alt) {
  const i = h("img");
  i.src = mediaUrl(id, variant); i.alt = alt || ""; i.loading = "lazy"; i.decoding = "async"; i.draggable = false;
  return i;
}

// 連結卡片的樣子：像一本小書，封面是那本日記的封面照片，下面寫書名。那本在垃圾桶裡時變灰。
export function linkFace(m, variant) {
  const t = m.target || { title: "", deleted: true, cover: null };
  const f = h("div", "bookface" + (t.deleted ? " gone" : "") + (t.cover ? "" : " plain"));
  if (t.cover) f.appendChild(img(t.cover, variant, ""));
  f.appendChild(h("div", "bf-title", t.title || ""));
  f.appendChild(h("div", "bf-tag", t.deleted ? "這本日記已刪除" : "另一本日記 →"));
  return f;
}
const kindName = (m) => (m.kind === "video" ? "影片" : m.kind === "pdf" ? "PDF 文件" : m.kind === "link" ? "連結到《" + ((m.target && m.target.title) || "") + "》" : "照片");

// ctx: { book, index, prev, editing, current, onOpen(i), onReadMore(), onCaption(media, text), onLink(media) }
export function renderPage(page, ctx) {
  const sec = h("section", "page" + (ctx.current ? " current" : ""));
  sec.setAttribute("aria-label", "第 " + (ctx.index + 1) + " 頁");
  sec.dataset.index = String(ctx.index);
  const byId = new Map(page.media.map((m) => [m.id, m]));
  const L = layoutFor(page);

  // 頁首（使用者訂的規則）：
  //   這一頁有標題，而且和前一頁的標題不同 → 大字是標題，下面小字寫日期和地點。
  //   沒有標題（或標題和前一頁一樣），但換了一天 → 大字是日期，小字是地點。第 1 頁也是這樣，不放日記的書名。
  //   同一天、換了地點 → 只寫地點；日期地點都一樣 → 只標「續」。
  const prev = ctx.prev, title = (page.title || "").trim();
  const newTitle = !!title && (ctx.index === 0 || title !== (prev.title || "").trim());
  if (ctx.index === 0 || newTitle || prev.date !== page.date) {
    let big, small;
    if (newTitle) { big = title; small = [fmtDate(page.date), page.place].filter(Boolean).join(" · "); }
    else {
      big = fmtDate(page.date, true) || (ctx.index === 0 ? "" : "未填日期"); small = page.place;
      if (!big && small) { big = small; small = ""; } // 第 1 頁沒寫日期：地點放大
    }
    const head = h("header", "el head"), t = h("h2", "title", big);
    t.style.fontSize = Math.max(3.4, Math.min(newTitle ? 5.4 : 4.6, 82 / Math.max(big.length, 1))).toFixed(2) + "cqw";
    head.appendChild(t);
    const sub = h("div", "sub");
    if (small) sub.appendChild(h("span", "", small));
    sub.appendChild(h("i"));
    head.appendChild(sub);
    sec.appendChild(head);
  } else if (prev.place !== page.place && page.place) {
    sec.appendChild(h("div", "el cont place", page.place));
  } else {
    sec.appendChild(h("div", "el cont", "續"));
  }

  let hasContent = false;
  for (const el of L.els) {
    if (el.t === "deco") {
      const d = h("div", "el deco"); d.innerHTML = DECO[el.k] ? DECO[el.k]() : ""; place(d, el); sec.appendChild(d);
      continue;
    }
    if (el.t === "frame" || el.t === "stack") {
      const m = byId.get(el.m);
      if (!m) continue;
      hasContent = true;
      const stack = el.t === "stack";
      const f = stack ? btn("el frame stack", null, () => ctx.onOpen(el.i)) : h("div", "el frame");
      place(f, el);
      f.dataset.m = m.id; // 匯出 PDF 時用來找到影片的位置，印上 QR code
      f.style.padding = el.pad + "cqw " + el.pad + "cqw 0";
      const shot = h("div", "shot");
      shot.style.width = el.pw + "cqw"; shot.style.height = el.ph + "cqw";
      shot.appendChild(m.kind === "link" ? linkFace(m, stack ? "t" : "d") : img(m.id, stack ? "t" : "d", m.caption || kindName(m)));
      f.appendChild(shot);
      if (m.kind === "link" && !stack) {
        // 連結卡片：點了打開那一本。那本在垃圾桶裡時不能點。
        f.classList.add("linkcard");
        if (!(m.target && m.target.deleted)) {
          shot.classList.add("zoom"); shot.setAttribute("role", "link"); shot.tabIndex = 0;
          shot.setAttribute("aria-label", kindName(m));
          shot.addEventListener("click", () => ctx.onLink && ctx.onLink(m));
          shot.addEventListener("keydown", (ev) => { if (ev.key === "Enter") ctx.onLink && ctx.onLink(m); });
        }
      }
      if (m.kind === "pdf" && !stack) {
        // PDF：相框裡是第一頁的樣子，點了看大圖，並可打開或下載原檔。
        shot.classList.add("zoom", "doc");
        shot.appendChild(h("span", "vbadge pdf", "PDF" + (m.docPages ? " · " + m.docPages + " 頁" : "")));
        shot.addEventListener("click", () => ctx.onOpen(el.i));
      }
      if (m.kind === "video" && !stack) {
        // 影片：先顯示第一個畫面，按下播放鍵才載入影片，在相框裡直接播。
        shot.appendChild(h("span", "vbadge", "影片 " + fmtDuration(m.duration)));
        const play = btn("play", null, () => {
          const v = h("video");
          v.src = mediaUrl(m.id, "v"); v.poster = mediaUrl(m.id, "d");
          v.controls = true; v.playsInline = true; v.setAttribute("playsinline", ""); v.autoplay = true;
          shot.textContent = ""; shot.appendChild(v);
          const p = v.play(); if (p && p.catch) p.catch(() => {});
        });
        play.setAttribute("aria-label", "播放影片");
        shot.appendChild(play);
      }
      if (stack) {
        f.setAttribute("aria-label", "照片堆，還有 " + el.n + " 個，點開看全部");
        shot.appendChild(h("div", "more", "還有 " + el.n + " 個"));
        f.appendChild(h("div", "cap", "點開看全部"));
      } else {
        if (m.kind === "image") { shot.classList.add("zoom"); shot.addEventListener("click", () => ctx.onOpen(el.i)); }
        const c = h("div", "cap", m.caption);
        if (ctx.editing) {
          c.contentEditable = "true"; c.spellcheck = false; c.classList.add("editable");
          c.setAttribute("role", "textbox"); c.setAttribute("aria-label", "圖說");
          c.addEventListener("input", () => ctx.onCaption(m, c.textContent.slice(0, 40)));
          c.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); c.blur(); } });
        }
        f.appendChild(c);
        if (el.tape) f.appendChild(tape(el.tape, el.w));
      }
      sec.appendChild(f);
      continue;
    }
    if (el.t === "tile") {
      const m = byId.get(el.m);
      if (!m) continue;
      hasContent = true;
      const t = btn("el tile", null, () => ctx.onOpen(el.i));
      t.setAttribute("aria-label", "第 " + (el.i + 1) + " 個，點開放大");
      place(t, el);
      t.dataset.m = m.id;
      t.appendChild(m.kind === "link" ? linkFace(m, "t") : img(m.id, "t", m.caption));
      if (m.kind === "video") t.appendChild(h("span", "vbadge", "▶ " + fmtDuration(m.duration)));
      if (m.kind === "pdf") t.appendChild(h("span", "vbadge pdf", "PDF"));
      if (el.n) t.appendChild(h("span", "more", "+" + el.n));
      sec.appendChild(t);
      continue;
    }
    if (el.t === "note" || el.t === "paper") {
      hasContent = true;
      const n = h("div", "el " + (el.t === "paper" ? "paper" : "note n" + (el.c % 4)));
      place(n, el);
      n.style.fontSize = el.fs + "cqw";
      const body = h("div", "txt", el.text);
      if (el.more) {
        body.appendChild(document.createTextNode("…"));
        const more = btn("readmore", "繼續閱讀", ctx.onReadMore);
        body.appendChild(more);
      }
      n.appendChild(body);
      if (el.tape) n.appendChild(tape(el.tape, el.w, 11));
      sec.appendChild(n);
    }
  }
  if (!hasContent) sec.appendChild(h("div", "el empty", ctx.editing ? "這一頁還是空的。\n加入照片，或寫幾句話。" : "這一頁還是空的。"));
  if (ctx.editing) sec.appendChild(h("div", "el editing", "編輯中"));
  sec.appendChild(h("div", "el pageno", "~ " + (ctx.index + 1) + " ~"));
  return sec;
}

export function fillerPage(onAdd) {
  const sec = h("section", "page filler");
  if (onAdd) {
    const b = btn("addpage", null, onAdd);
    b.appendChild(h("span", "", "＋ 新增一頁"));
    sec.appendChild(b);
  } else {
    sec.setAttribute("aria-hidden", "true");
    const d = h("div", "endmark"); d.innerHTML = DECO.daisy();
    sec.appendChild(d);
  }
  return sec;
}
