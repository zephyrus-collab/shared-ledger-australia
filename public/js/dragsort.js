// 拖曳排序，滑鼠和手指共用。
//   滑鼠：按住並移動幾個像素就開始拖。
//   手指：按住不動約 0.45 秒才開始拖（會浮起來並震動一下）；在那之前滑動視為捲動，放開視為點一下。
// options: { item: 選擇器, ignore: 不啟動拖曳的子元素選擇器, longPressMs, enabled(), onTap(el, index), onSort(from, to) }
export function enableDragSort(container, options) {
  const longPress = options.longPressMs || 450;
  let g = null, swallowClick = false;
  const items = () => Array.from(container.querySelectorAll(":scope > " + options.item));

  function start() {
    if (!g || g.dragging) return;
    g.dragging = true;
    g.el.classList.add("lifting");
    container.classList.add("sorting");
    try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) {}
  }
  function finish(commit) {
    if (!g) return;
    clearTimeout(g.timer);
    const was = g;
    g = null;
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    was.el.classList.remove("lifting");
    container.classList.remove("sorting");
    if (was.dragging) {
      swallowClick = true; setTimeout(() => { swallowClick = false; }, 350);
      const to = items().indexOf(was.el);
      if (commit && to >= 0 && to !== was.from) options.onSort(was.from, to);
      else if (to !== was.from) options.onSort(was.from, was.from); // 取消：請呼叫端照原順序重畫
    } else if (commit && !was.cancelled && options.onTap) {
      if (!was.touch || performance.now() - was.t0 < longPress) options.onTap(was.el, was.from);
    }
  }
  function onMove(ev) {
    if (!g || ev.pointerId !== g.id) return;
    const dx = ev.clientX - g.x0, dy = ev.clientY - g.y0, dist = Math.hypot(dx, dy);
    if (!g.dragging) {
      if (g.touch) { if (dist > 10) { g.cancelled = true; clearTimeout(g.timer); } } // 還沒長按就滑動：這是捲動
      else if (dist > 6) start();
      if (!g.dragging) return;
    }
    ev.preventDefault();
    const under = document.elementFromPoint(ev.clientX, ev.clientY);
    const target = under && under.closest ? under.closest(options.item) : null;
    if (target && target !== g.el && target.parentNode === container) {
      const list = items(), ti = list.indexOf(target), ci = list.indexOf(g.el);
      container.insertBefore(g.el, ti > ci ? target.nextSibling : target);
    }
    // 拖到邊緣時自動捲動：先捲清單本身，再捲整個頁面。
    const r = container.getBoundingClientRect();
    if (container.scrollHeight > container.clientHeight + 2) {
      if (ev.clientY < r.top + 26) container.scrollTop -= 12; else if (ev.clientY > r.bottom - 26) container.scrollTop += 12;
    }
    if (ev.clientY < 60) window.scrollBy(0, -14); else if (ev.clientY > window.innerHeight - 60) window.scrollBy(0, 14);
  }
  const onUp = (ev) => { if (g && ev.pointerId === g.id) finish(true); };
  const onCancel = (ev) => { if (g && ev.pointerId === g.id) finish(g.dragging); };

  container.addEventListener("pointerdown", (ev) => {
    if (g || (options.enabled && !options.enabled())) return;
    if (ev.pointerType === "mouse" && ev.button !== 0) return;
    const el = ev.target.closest ? ev.target.closest(options.item) : null;
    if (!el || el.parentNode !== container) return;
    if (options.ignore && ev.target.closest(options.ignore)) return;
    g = { el, id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, t0: performance.now(), touch: ev.pointerType !== "mouse",
      dragging: false, cancelled: false, from: items().indexOf(el), timer: 0 };
    if (g.touch) g.timer = setTimeout(() => { if (g && !g.cancelled) start(); }, longPress);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
  });
  // 拖曳中不要讓頁面跟著捲動，也不要跳出長按選單。
  container.addEventListener("touchmove", (ev) => { if (g && g.dragging && ev.cancelable) ev.preventDefault(); }, { passive: false });
  container.addEventListener("contextmenu", (ev) => { if (g || swallowClick) ev.preventDefault(); });
  container.addEventListener("click", (ev) => { if (swallowClick) { ev.stopPropagation(); ev.preventDefault(); } }, true);
  container.addEventListener("dragstart", (ev) => ev.preventDefault());
}
