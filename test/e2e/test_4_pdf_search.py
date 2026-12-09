"""PDF 附件、搜尋（文字、繁簡、日期寫法、多個詞）、地點自動完成、便籤和照片的間距。"""
from common import *

async def main(b):
    c = Checks("4 PDF 與搜尋")
    _, pg = await new_page(b)
    bid = await make_book(pg, "京都之旅 Kyoto")
    await pg.goto(BASE + "/#/b/" + bid + "/edit"); await pg.wait_for_selector(".panel:not([hidden])")
    await pg.fill("#f-date", "2026-11-17"); await pg.fill("#f-place", "嵐山")
    await pg.fill("#f-text", "早上去嵐山看竹林，中午吃了一碗拉麵，味道很棒。\n下午沿著桂川散步，在臺灣沒看過這樣的楓葉。")
    acc = await pg.evaluate("[document.getElementById('f-files').accept, document.getElementById('f-other').accept]")
    c.ok("主要按鈕只接受照片影片（手機會打開照片選擇器，含 Google 相簿）；另一個按鈕接受 PDF", acc[0] == "image/*,video/*" and "application/pdf" in acc[1], acc)
    await upload(pg, [photo(0), PDF, photo(1)], 3)
    c.ok("縮圖上有 PDF 標記", await pg.locator('.thumb .vmark:text("PDF")').count() == 1)
    c.ok("頁面上的 PDF 卡片標示頁數", "3 頁" in await pg.inner_text(".frame .vbadge.pdf"))
    media = await pg.evaluate("async (id) => (await (await fetch('/api/books/' + id)).json()).pages[0].media", bid)
    pdf = [m for m in media if m["kind"] == "pdf"][0]
    c.ok("PDF 的檔名、頁數、直式比例", pdf["docPages"] == 3 and pdf["name"] == "行程表 Kyoto.pdf" and pdf["h"] > pdf["w"] and pdf["caption"] == "行程表 Kyoto", pdf)
    size = os.path.getsize(PDF)
    hdr = await pg.evaluate("""async (id) => { const r = await fetch('/api/m/' + id + '/f'); const n = (await r.arrayBuffer()).byteLength; const d = await fetch('/api/m/' + id + '/f?dl=1');
      return [r.status, r.headers.get('content-type'), r.headers.get('content-disposition'), n, d.headers.get('content-disposition')]; }""", pdf["id"])
    c.ok("PDF 原檔：可在瀏覽器開、大小不變、下載時帶中文檔名", hdr[0] == 200 and hdr[1] == "application/pdf" and hdr[2].startswith("inline") and hdr[3] == size and hdr[4].startswith("attachment") and "%E8%A1%8C%E7%A8%8B" in hdr[4], hdr)
    await pg.click(".frame .shot.doc"); await pg.wait_for_selector(".lb-doc a")
    c.ok("放大後有「打開 PDF」和「下載」", await pg.locator(".lb-doc a").count() == 2)
    # 返回（手機的返回手勢、瀏覽器的上一頁）應該只關掉大圖，留在日記裡
    await pg.go_back(); await pg.wait_for_timeout(400)
    c.ok("按返回：只關掉大圖，還在這本日記", (not await pg.is_visible("#lb")) and await pg.is_visible(".page") and pg.url.endswith("#/b/" + bid), pg.url)
    await pg.click(".frame .shot.doc"); await pg.wait_for_selector(".lb-doc a"); await pg.click("#lb-close"); await pg.wait_for_timeout(400)
    await pg.click(".bar >> text=頁面總覽"); await pg.wait_for_selector(".ov-item"); await pg.go_back(); await pg.wait_for_timeout(400)
    c.ok("用按鈕關掉大圖後，再開頁面總覽按返回：只關掉總覽", (not await pg.is_visible(".ov-item")) and await pg.is_visible(".panel") and pg.url.endswith("#/b/" + bid), pg.url)
    # 用按鈕關掉一個視窗後馬上打開另一個（瀏覽紀錄還在退的時候）：新視窗不能被誤關
    await pg.click(".bar >> text=頁面總覽"); await pg.wait_for_selector(".ov-item")
    await pg.evaluate("() => { document.querySelector('.ov-card .btn.ghost').click(); document.querySelector('.bar button[aria-label=\"搜尋這本日記\"]').click(); }")
    await pg.wait_for_timeout(1200)
    c.ok("關掉視窗後立刻開另一個：新視窗不會被誤關", await pg.is_visible(".find-card"))
    await pg.go_back(); await pg.wait_for_timeout(400)
    c.ok("接著按返回：只關掉新視窗，還在日記裡", (not await pg.is_visible(".find-card")) and pg.url.endswith("#/b/" + bid), pg.url)
    # 便籤不貼著照片：畫面上量實際的距離
    gap = await pg.evaluate("""() => { const pg = document.querySelector('.page.current'), r = e => e.getBoundingClientRect(); let min = 1e9;
      for (const n of pg.querySelectorAll('.note')) for (const f of pg.querySelectorAll('.frame')) { const a = r(n), b = r(f);
        min = Math.min(min, Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom)); }
      return min / r(pg).width * 100; }""")
    c.ok("便籤和照片之間有間距（至少頁寬的 2%）", gap >= 2, round(gap, 2))

    await pg.click("text=＋ 新增一頁"); await pg.wait_for_timeout(600)
    await pg.fill("#f-date", "2026-11-18"); await pg.fill("#f-text", "今天在京都車站買伴手禮。Ramen again!"); await pg.wait_for_timeout(1200)
    await pg.focus("#f-place"); await pg.wait_for_timeout(500)
    c.ok("填地點時有用過的地點可選", "嵐山" in await pg.evaluate("Array.from(document.querySelectorAll('#place-list option')).map(o => o.value)"))
    await pg.fill("#f-place", "京都車站"); await pg.wait_for_timeout(1500); await pg.click(DONE); await pg.wait_for_timeout(600)

    async def q(text):
        return await pg.evaluate("async ([q, b]) => (await (await fetch('/api/search?q=' + encodeURIComponent(q) + '&book=' + b)).json()).results.map(x => [x.pageNo, x.all, x.snippet.text, x.snippet.marks, x.extra])", [text, bid])
    r = await q("拉麵"); c.ok("搜尋文字並標出位置", [x[0] for x in r] == [1] and r[0][2][r[0][3][0][0]:r[0][3][0][1]] == "拉麵", r)
    c.ok("簡體找得到繁體", [x[0] for x in await q("岚山")] == [1])
    c.ok("台／臺 視為相同", [x[0] for x in await q("台灣")] == [1] and [x[0] for x in await q("台湾")] == [1])
    c.ok("不分大小寫和全形半形", [x[0] for x in await q("ＲＡＭＥＮ")] == [2] and sorted(x[0] for x in await q("kyoto")) == [1, 2])
    for d, exp in [("20261117", [1]), ("2026-11-17", [1]), ("2026/11/18", [2]), ("2026.11.18", [2]), ("202611", [1, 2]), ("2026", [1, 2]), ("1117", [1]), ("11/18", [2]), ("2026年11月17日", [1]), ("20251117", [])]:
        got = sorted(x[0] for x in await q(d)); c.ok("日期寫法 " + d, got == exp, got)
    r = await q("京都 拉麵"); c.ok("多個詞：全部符合的在前，部分符合的在後", len(r) == 2 and r[0][0] == 1 and r[0][1] and not r[1][1], [(x[0], x[1]) for x in r])
    r = await q("行程表"); c.ok("PDF 檔名也搜得到", [x[0] for x in r] == [1] and "行程表" in r[0][4], r)
    c.ok("找不到時回傳空的", await q("不存在的字串xyz") == [])
    await pg.click(".bar >> text=搜尋"); await pg.fill(".find-card .search-input", "車站"); await pg.wait_for_selector(".sr-row")
    c.ok("日記內搜尋：關鍵字標色", await pg.inner_text(".sr-row mark") == "車站")
    await pg.click(".sr-row"); await pg.wait_for_timeout(400); c.ok("點結果跳到那一頁", "第 2 / 2 頁" in await pg.inner_text(".where"))
    await pg.goto(BASE + "/#/"); await pg.wait_for_selector(".search-input"); await pg.fill(".search-input", "京都車站 伴手禮"); await pg.wait_for_selector(".sr-row")
    c.ok("書櫃搜尋時書櫃先隱藏", not await pg.is_visible(".shelf"))
    await pg.click(".sr-row >> nth=0"); await pg.wait_for_selector(".page"); await pg.wait_for_timeout(300)
    c.ok("從書櫃的結果直接打開那一頁", "第 2 / 2 頁" in await pg.inner_text(".where") and pg.url.endswith("#/b/" + bid), pg.url)

    await edit(pg); await pg.click(".nav >> text=上一頁"); await pg.wait_for_timeout(300)
    await pg.click(".thumb:has(.vmark) .x"); await pg.wait_for_function("document.querySelectorAll('.thumb').length == 2"); await pg.click(DONE); await pg.wait_for_timeout(500)
    c.ok("移除 PDF 後檔名搜不到了", await q("行程表") == [])
    st = await pg.evaluate("""async (id) => { const H = { 'x-ms-session': crypto.randomUUID() };
      const a = (await fetch('/api/m/' + id + '/f', { cache: 'no-store' })).status; const t = await (await fetch('/api/trash')).json();
      const d = await fetch('/api/trash/media/' + id, { method: 'DELETE', headers: H }); let from = 0, missing = 0, orphan = 0;
      while (from != null) { const s = await (await fetch('/api/storage?from=' + from)).json(); missing += s.missing; orphan += s.orphanFiles; from = s.next; }
      return [a, t.media.some(m => m.id === id && m.kind === 'pdf'), d.status, missing, orphan]; }""", pdf["id"])
    c.ok("刪除的 PDF：拿不到檔案、在垃圾桶、永久刪除後沒有殘留或遺失", st == [404, True, 200, 0, 0], st)
    c.ok("沒有程式錯誤", not pg.errs, pg.errs)
    return c.done()
run(main)
