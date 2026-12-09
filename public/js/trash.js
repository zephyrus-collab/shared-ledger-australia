// 垃圾桶：救回或永久刪除，並顯示儲存空間的用量與檢查結果。
import { h, btn, toast, confirmBox } from "./ui.js";
import { api } from "./api.js";

const mb = (n) => (n < 1048576 ? Math.max(0.1, n / 1048576).toFixed(1) : (n / 1048576).toFixed(n < 104857600 ? 1 : 0)) + " MB";
const daysLeft = (t, keep, now) => Math.max(0, Math.ceil((t + keep * 86400000 - now) / 86400000));

export async function showTrash(root) {
  root.textContent = "";
  const head = h("div", "shelf-head");
  head.appendChild(h("h1", "", "垃圾桶"));
  const back = h("a", "btn ghost", "← 書櫃"); back.href = "#/";
  head.appendChild(back);
  root.appendChild(head);
  const body = h("div", "trash");
  root.appendChild(body);
  body.appendChild(h("p", "soft", "載入中…"));

  async function load() {
    let d;
    try { d = await api("/api/trash"); }
    catch (e) { body.textContent = ""; body.appendChild(h("p", "msg err", "讀取失敗：" + e.message)); return; }
    body.textContent = "";
    const total = d.books.length + d.pages.length + d.media.length;
    const intro = h("div", "card trash-intro");
    intro.appendChild(h("p", "", total
      ? "垃圾桶裡的東西會保留 " + d.keepDays + " 天，之後自動永久清除。目前共佔 " + mb(d.bytes) + "。"
      : "垃圾桶是空的。刪除的日記、頁面、照片和影片會先放在這裡 " + d.keepDays + " 天。"));
    if (total || d.files) {
      intro.appendChild(btn("btn danger", "清空垃圾桶", async () => {
        if (!(await confirmBox("清空垃圾桶？", "裡面的東西會立刻永久刪除，資料庫紀錄和檔案都會清掉，無法救回。", "永久刪除", true))) return;
        try { const r = await api("/api/trash", { method: "DELETE" }); toast("已永久刪除 " + r.books + " 本日記、" + r.pages + " 頁、" + r.media + " 個檔案。"); load(); }
        catch (e) { toast("清除失敗：" + e.message); }
      }));
    }
    body.appendChild(intro);

    const section = (title, items, render) => {
      if (!items.length) return;
      body.appendChild(h("h2", "trash-h", title));
      const list = h("div", "trash-list");
      items.forEach((it) => list.appendChild(render(it)));
      body.appendChild(list);
    };
    const row = (kind, it, main, sub, thumbId) => {
      const r = h("div", "trash-row");
      if (thumbId) { const im = h("img"); im.src = "/api/trash/thumb/" + thumbId; im.alt = ""; im.loading = "lazy"; r.appendChild(im); }
      const text = h("div", "trash-text");
      text.appendChild(h("div", "trash-main", main));
      text.appendChild(h("div", "soft small", sub + " · 還剩 " + daysLeft(it.deleted_at, d.keepDays, d.now) + " 天"));
      r.appendChild(text);
      r.appendChild(btn("btn ghost", "救回", async () => {
        try { await api("/api/trash/" + kind + "/" + it.id, { method: "POST" }); toast("已救回。"); load(); }
        catch (e) { toast("救回失敗：" + e.message); }
      }));
      r.appendChild(btn("btn danger", "永久刪除", async () => {
        if (!(await confirmBox("永久刪除？", "刪除後無法救回。", "永久刪除", true))) return;
        try { await api("/api/trash/" + kind + "/" + it.id, { method: "DELETE" }); load(); }
        catch (e) { toast("刪除失敗：" + e.message); }
      }));
      return r;
    };
    section("日記", d.books, (b) => row("book", b, b.title, b.pages + " 頁、" + b.media + " 個照片或影片"));
    section("頁面", d.pages, (p) => row("page", p, "《" + p.book_title + "》" + [p.date.replace(/-/g, "."), p.place].filter(Boolean).join(" · "),
      (p.snippet ? "「" + p.snippet + "」 · " : "") + p.media + " 個照片或影片"));
    section("照片與影片", d.media, (m) => row("media", m, m.kind === "video" ? "影片" : m.kind === "pdf" ? "PDF" : m.kind === "link" ? "連結卡片：" + (m.target_title ? "《" + m.target_title + "》" : "（那本日記已不存在）") : "照片",
      "《" + m.book_title + "》", m.kind === "link" ? null : m.id));

    // 儲存空間：分段檢查，一段一段加總（檔案很多時要跑好幾次）。
    body.appendChild(h("h2", "trash-h", "儲存空間"));
    const box = h("div", "card");
    box.appendChild(h("p", "", "檢查中…"));
    body.appendChild(box);
    async function scan(fix) {
      const sum = { files: 0, bytes: 0, orphanFiles: 0, orphanBytes: 0, pending: 0, missing: 0, cleaned: 0 };
      let from = 0;
      while (from != null) {
        const r = await api("/api/storage" + (fix ? "/clean" : "") + "?from=" + from, { method: fix ? "POST" : "GET" });
        for (const k of Object.keys(sum)) sum[k] += r[k] || 0;
        from = r.next;
        if (from != null) { box.textContent = ""; box.appendChild(h("p", "", "檢查中…（" + Math.round(from / 16 * 100) + "%）")); }
      }
      return sum;
    }
    const show = (s) => {
      box.textContent = "";
      box.appendChild(h("p", "", "目前存了 " + s.files + " 個檔案，共 " + mb(s.bytes) + "。"));
      const notes = [];
      if (s.cleaned) notes.push("已清掉 " + s.cleaned + " 個沒有紀錄的殘留檔案。");
      if (s.orphanFiles) notes.push("有 " + s.orphanFiles + " 個檔案沒有對應的紀錄（" + mb(s.orphanBytes) + "），可能是上傳到一半中斷留下的。");
      if (s.pending) notes.push("有 " + s.pending + " 個一天內上傳、尚未完成的檔案，暫時不處理。");
      if (s.missing) notes.push("注意：有 " + s.missing + " 個照片、影片或 PDF 有紀錄但檔案不見了。處理方式見 docs/03-維運手冊.md 的「檔案遺失」。");
      if (!notes.length) notes.push("檔案和資料庫紀錄完全一致，沒有殘留。");
      notes.forEach((n) => box.appendChild(h("p", "soft", n)));
      if (s.orphanFiles) box.appendChild(btn("btn ghost", "清掉殘留檔案", async () => {
        try { show(await scan(true)); } catch (e) { toast("清理失敗：" + e.message); }
      }));
    };
    try { show(await scan(false)); } catch (e) { box.textContent = ""; box.appendChild(h("p", "msg err", "檢查失敗：" + e.message)); }

    // 系統狀態：自動工作有沒有在跑、備份是什麼時候做的。
    body.appendChild(h("h2", "trash-h", "備份與系統狀態"));
    const sys = h("div", "card");
    body.appendChild(sys);
    const DAYMS = 86400000, when = (t) => new Date(t).toLocaleString("zh-TW", { hour12: false });
    const ago = (t, now) => { const d = Math.floor((now - t) / DAYMS); return d <= 0 ? "今天" : d + " 天前"; };
    async function showStatus() {
      sys.textContent = "";
      let st;
      try { st = await api("/api/status"); } catch (e) { sys.appendChild(h("p", "msg err", "讀取狀態失敗：" + e.message)); return; }
      const line = (text, warn) => sys.appendChild(h("p", warn ? "msg err" : "", text));
      if (!st.lastDaily) line("每天的自動整理還沒有執行過。網站剛建立的頭一天是正常的；超過兩天還是這樣，請看 docs/03-維運手冊.md 的「自動工作沒有執行」。", false);
      else {
        const late = st.now - st.lastDaily.at > 2 * DAYMS;
        line("每天的自動整理：上次在 " + when(st.lastDaily.at) + "（" + ago(st.lastDaily.at, st.now) + "）" + (late ? "。已經超過兩天沒有執行，請看 docs/03-維運手冊.md 的「自動工作沒有執行」。" : "，正常。"), late);
        if (st.lastDaily.errors) line("上次自動整理有步驟失敗：" + st.lastDaily.errors.join("；"), true);
      }
      if (!st.weekly) line("每週的資料庫備份：還沒有。第一份會在下一個星期日產生。", false);
      else {
        const late = st.now - st.weekly.at > 9 * DAYMS;
        line("每週的資料庫備份：最新一份是 " + when(st.weekly.at) + "（" + ago(st.weekly.at, st.now) + "，" + mb(st.weekly.bytes) + "）" + (late ? "。已經超過 9 天沒有新的備份。" : "。"), late);
      }
      line("備份共 " + st.backups + " 份，" + mb(st.backupBytes) + "。備份只包含文字、排版和紀錄，不包含照片影片檔案本身。", false);
      sys.appendChild(h("p", "soft", "建議每隔一陣子按下面的按鈕，把備份存一份到自己的電腦或外接硬碟。這樣就算 Cloudflare 帳號出問題，日記的文字也還在。"));
      sys.appendChild(btn("btn primary", "立刻備份並下載", async (ev) => {
        ev.target.disabled = true;
        try {
          const r = await api("/api/backup", { method: "POST" });
          const a = h("a"); a.href = "/api/backup?key=" + encodeURIComponent(r.key); a.download = ""; document.body.appendChild(a); a.click(); a.remove();
          toast("備份完成，正在下載（" + mb(r.bytes) + "）。");
          showStatus();
        } catch (e) { toast("備份失敗：" + e.message); ev.target.disabled = false; }
      }));
    }
    await showStatus();
  }
  await load();
}
