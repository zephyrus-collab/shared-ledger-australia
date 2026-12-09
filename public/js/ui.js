// 小工具：建立元素、提示訊息、對話框。
export const $ = (id) => document.getElementById(id);
export function h(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
export function btn(cls, text, onClick) {
  const b = h("button", cls, text);
  b.type = "button";
  if (onClick) b.addEventListener("click", onClick);
  return b;
}

let toastTimer = 0;
export function toast(msg, ms = 4500) {
  const el = $("toast");
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// 對話框。options: { title, body, input: {label, value, maxLength, placeholder}, buttons: [{label, value, kind}] }
// 回傳 { value, text }；按 Esc 或點背景等於按下 value 為 null 的取消。
export function dialog(options) {
  return new Promise((resolve) => {
    const wrap = $("dialog"), card = h("div", "dlg-card");
    card.setAttribute("role", "dialog"); card.setAttribute("aria-modal", "true");
    card.appendChild(h("h2", "", options.title));
    if (options.body) card.appendChild(h("p", "soft", options.body));
    let input = null;
    if (options.input) {
      const f = h("label", "field");
      f.appendChild(h("span", "", options.input.label));
      input = h("input"); input.type = "text"; input.value = options.input.value || "";
      input.maxLength = options.input.maxLength || 60; input.placeholder = options.input.placeholder || "";
      f.appendChild(input); card.appendChild(f);
    }
    (options.blocks || []).forEach((b) => {
      const f = h("div", "field");
      f.appendChild(h("span", "", b.label));
      f.appendChild(h("div", "dlg-block", b.text));
      card.appendChild(f);
    });
    let select = null;
    if (options.select) {
      const f = h("label", "field");
      f.appendChild(h("span", "", options.select.label));
      select = h("select");
      options.select.options.forEach((o) => { const op = h("option", "", o.label); op.value = o.value; op.disabled = !!o.disabled; select.appendChild(op); });
      f.appendChild(select); card.appendChild(f);
    }
    const row = h("div", "dlg-row");
    const done = (value) => {
      document.removeEventListener("keydown", onKey);
      wrap.hidden = true; wrap.textContent = "";
      resolve({ value, text: input ? input.value.trim() : "", choice: select ? select.value : "" });
    };
    const primary = options.buttons.find((b) => b.kind === "primary" || b.kind === "danger");
    if (options.stack) row.classList.add("stacked");
    options.buttons.forEach((b) => row.appendChild(btn("btn " + (b.kind || "ghost"), b.label, () => done(b.value))));
    card.appendChild(row);
    const onKey = (ev) => {
      if (ev.key === "Escape") done(null);
      else if (ev.key === "Enter" && input && document.activeElement === input && primary) done(primary.value);
    };
    document.addEventListener("keydown", onKey);
    wrap.textContent = ""; wrap.appendChild(card); wrap.hidden = false;
    wrap.onclick = (ev) => { if (ev.target === wrap) done(null); };
    (input || row.lastChild).focus();
    if (input) input.select();
  });
}
export async function askText(title, label, value = "", placeholder = "") {
  const r = await dialog({ title, input: { label, value, placeholder },
    buttons: [{ label: "取消", value: null }, { label: "確定", value: "ok", kind: "primary" }] });
  return r.value === "ok" && r.text ? r.text : null;
}
export async function confirmBox(title, body, okLabel = "確定", danger = false) {
  const r = await dialog({ title, body, buttons: [{ label: "取消", value: null }, { label: okLabel, value: "ok", kind: danger ? "danger" : "primary" }] });
  return r.value === "ok";
}

export function fmtDate(v, short) {
  if (!v) return "";
  const p = v.split("-");
  const d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  return (short ? "" : p[0] + ".") + p[1] + "." + p[2] + " 星期" + "日一二三四五六".charAt(d.getDay());
}
export function today() {
  const n = new Date();
  return n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-" + String(n.getDate()).padStart(2, "0");
}

/* ---------- 蓋在畫面上的視窗（放大瀏覽、繼續閱讀、頁面總覽、搜尋、分享、列印版面）與「上一頁」 ---------- */
// 手機的返回手勢、返回鍵和瀏覽器的上一頁，應該先關掉最上面那個視窗，而不是離開整本日記。
// 做法：每個視窗打開時，在瀏覽紀錄裡多放一筆，記著這個視窗的編號（編號只會越來越大）。
// 使用者按返回時，瀏覽器退到前一筆並通知我們；我們把「編號比那一筆新」的視窗全部關掉。
//   opened(close)：視窗打開時呼叫，close 是「把畫面關掉」的函式。
//   closed(close)：使用者用按鈕等方式關掉視窗時呼叫，會把那個視窗放的那一筆紀錄退掉。
//   after(fn)：等剛才的「退一筆紀錄」完成後再做 fn（例如關掉視窗後馬上跳到別本日記）。
//   forget()：整個畫面要換掉時呼叫（例如離開日記），不動瀏覽紀錄。
//
// 注意：退紀錄（history.back）是非同步的，可能過一陣子才完成（分頁在背景時更久）。
// 退紀錄還沒完成時打開的視窗，先不放紀錄，等退完再放；否則晚到的通知會把新視窗當成要關掉的。
const layers = []; // { id, close, pushed }
let seq = 0, pending = false, waiting = [];
const atId = () => (history.state && history.state.msOverlay) || 0;
function pushEntry(L) { try { history.pushState({ msOverlay: L.id }, ""); L.pushed = true; } catch (e) {} }
export const overlays = {
  opened(close) {
    const L = { id: ++seq, close, pushed: false };
    layers.push(L);
    if (!pending) pushEntry(L);
  },
  closed(close) {
    let i = layers.length - 1;
    while (i >= 0 && layers[i].close !== close) i--;
    if (i < 0) return;
    const [L] = layers.splice(i, 1);
    // 只有在「目前正停在這個視窗的那一筆」時才退；否則留著，之後按返回會自然略過它。
    if (L.pushed && atId() === L.id) { pending = true; history.back(); }
  },
  after(fn) { if (pending) waiting.push(fn); else fn(); },
  forget() { layers.length = 0; },
};
window.addEventListener("popstate", () => {
  const at = atId();
  for (let i = layers.length - 1; i >= 0; i--) {
    const L = layers[i];
    if (L.pushed && L.id > at) { layers.splice(i, 1); L.close(); }
  }
  pending = false;
  layers.forEach((L) => { if (!L.pushed) pushEntry(L); }); // 等退紀錄時打開的視窗，現在補放紀錄
  const run = waiting; waiting = [];
  run.forEach((fn) => fn());
});
