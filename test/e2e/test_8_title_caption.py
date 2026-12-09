"""每一頁的標題與頁首規則、在放大瀏覽裡為照片堆裡的照片加圖說。"""
from common import *

async def head(pg, i=None):
    """目前這一頁（或第 i 頁）的頁首：('head', 大字, 小字) / ('cont', 文字)。"""
    return await pg.evaluate("""(i) => { const pg = i == null ? document.querySelector('.page.current') : document.querySelectorAll('.pages .page')[i];
      const hd = pg.querySelector('.head'); if (hd) return ['head', hd.querySelector('.title').textContent, hd.querySelector('.sub').textContent];
      const c = pg.querySelector('.cont'); return ['cont', c ? c.textContent : '']; }""", i)

async def main(b):
    c = Checks("8 頁面標題與圖說")
    _, pg = await new_page(b)
    bid = await make_book(pg, "京都之旅 Kyoto", ["第一頁", "第二頁", "第三頁", "第四頁"])
    await open_book(pg, bid); await edit(pg)
    async def setp(title=None, date=None, place=None):
        if date is not None: await pg.fill("#f-date", date)
        if place is not None: await pg.fill("#f-place", place)
        if title is not None: await pg.fill("#f-title", title)
        await pg.wait_for_timeout(300)
    async def go(n):
        while ("第 %d /" % n) not in await pg.inner_text(".where"):
            await pg.click(".nav >> text=" + ("下一頁" if int((await pg.inner_text(".where")).split("第 ")[1].split(" ")[0]) < n else "上一頁")); await pg.wait_for_timeout(150)

    await setp(date="2026-11-17", place="嵐山")
    h1 = await head(pg)
    c.ok("第 1 頁沒有標題：大字是日期、小字是地點，不放書名", h1[0] == "head" and "17" in h1[1] and "京都之旅" not in h1[1] and h1[2] == "嵐山", h1)
    await setp(title="嵐山竹林")
    c.ok("上方工具列仍然顯示日記的書名", "京都之旅 Kyoto" in await pg.inner_text(".bar"), await pg.inner_text(".bar"))
    h1 = await head(pg)
    c.ok("第 1 頁有標題：大字是標題，小字是日期和地點", h1[1] == "嵐山竹林" and "嵐山" in h1[2] and "11" in h1[2], h1)
    await go(2); await setp(date="2026-11-17", place="嵐山")
    c.ok("同一天同地點、沒有標題：只標「續」", await head(pg) == ["cont", "續"], await head(pg))
    await setp(title="嵐山竹林")
    c.ok("標題和前一頁一樣：還是「續」", await head(pg) == ["cont", "續"], await head(pg))
    await setp(title="渡月橋")
    h2 = await head(pg); c.ok("換了標題：顯示新標題", h2[0] == "head" and h2[1] == "渡月橋", h2)
    await go(3); await setp(date="2026-11-17", place="天龍寺")
    c.ok("同一天換地點、沒有標題：只寫地點", await head(pg) == ["cont", "天龍寺"], await head(pg))
    await go(4); await setp(date="2026-11-18", place="伏見稻荷")
    h4 = await head(pg); c.ok("換了一天、沒有標題：大字是日期", h4[0] == "head" and "18" in h4[1] and h4[2] == "伏見稻荷", h4)
    await setp(title="千本鳥居"); await pg.wait_for_timeout(3200)
    await pg.click(UNDO); await pg.wait_for_timeout(300)
    c.ok("復原標題", await pg.input_value("#f-title") == "" and "18" in (await head(pg))[1])
    await setp(title="千本鳥居"); await pg.wait_for_timeout(1500)
    titles = await pg.evaluate("async (id) => (await (await fetch('/api/books/' + id)).json()).pages.map(p => p.title)", bid)
    c.ok("標題有存到伺服器", titles == ["嵐山竹林", "渡月橋", "", "千本鳥居"], titles)
    r = await pg.evaluate("async (id) => (await (await fetch('/api/search?q=' + encodeURIComponent('鳥居') + '&book=' + id)).json()).results.map(x => [x.pageNo, x.pageTitle])", bid)
    c.ok("標題搜尋得到", r == [[4, "千本鳥居"]], r)

    # 照片堆裡的照片加圖說
    await upload(pg, [photo(i) for i in range(6)], 6)
    await pg.click(".page.current .frame.stack"); await pg.wait_for_selector("#lb:not([hidden]) .lb-cap-input")
    c.ok("編輯中打開照片堆：圖說可以輸入", await pg.is_visible(".lb-cap-input"))
    before = await pg.inner_text("#lb-count")
    await pg.fill(".lb-cap-input", "這是堆裡的照片"); await pg.press(".lb-cap-input", "ArrowLeft")
    c.ok("輸入時按左右鍵不會換張", await pg.inner_text("#lb-count") == before)
    idx = int(before.split(" /")[0]) - 1
    await pg.wait_for_timeout(1200); await pg.click("#lb-close"); await pg.wait_for_timeout(400)
    caps = await pg.evaluate("async (id) => (await (await fetch('/api/books/' + id)).json()).pages[3].media.map(m => m.caption)", bid)
    c.ok("圖說存到伺服器（照片堆裡那張）", caps[idx] == "這是堆裡的照片" and idx >= 3, (idx, caps))
    await pg.click(UNDO); await pg.wait_for_timeout(1200)
    caps = await pg.evaluate("async (id) => (await (await fetch('/api/books/' + id)).json()).pages[3].media.map(m => m.caption)", bid)
    c.ok("復原圖說", caps[idx] == "", caps)
    await pg.click(".page.current .frame.stack"); await pg.wait_for_selector(".lb-cap-input")
    for _ in range(idx - int((await pg.inner_text("#lb-count")).split(" /")[0]) + 1): await pg.click("#lb-next")
    await pg.fill(".lb-cap-input", "再寫一次"); await pg.wait_for_timeout(1200); await pg.click("#lb-close")
    # 精選照片：在大圖裡改，頁面上的圖說也跟著變
    await pg.click(".page.current .frame:not(.stack) .shot.zoom >> nth=0"); await pg.wait_for_selector(".lb-cap-input")
    await pg.fill(".lb-cap-input", "精選的圖說"); await pg.wait_for_timeout(300); await pg.click("#lb-close"); await pg.wait_for_timeout(300)
    c.ok("在大圖裡改精選照片的圖說，頁面上跟著更新", "精選的圖說" in await pg.inner_text(".page.current"))
    await pg.wait_for_timeout(1200); await pg.click(DONE); await pg.wait_for_timeout(500)
    await pg.click(".page.current .frame.stack"); await pg.wait_for_selector("#lb:not([hidden])")
    c.ok("閱讀模式：圖說只能看，不能改", await pg.locator(".lb-cap-input").count() == 0)
    found = False
    for _ in range(6):
        if await pg.inner_text("#lb-cap") == "再寫一次": found = True; break
        if await pg.is_disabled("#lb-next"): break
        await pg.click("#lb-next")
    c.ok("閱讀模式：照片堆裡那張的圖說看得到", found)
    await pg.click("#lb-close")
    # 分享頁也有標題
    await pg.click('.bar button[aria-label="這本日記的選項"]'); await pg.click('.dlg-card button:text-is("分享")')
    await pg.wait_for_selector(".share-list > *"); await pg.click("text=建立分享連結"); await pg.wait_for_selector(".share-row")
    url = await pg.input_value(".share-row >> nth=0 >> .share-url")
    _, anon = await new_page(b, login=False)
    await anon.goto(url); await anon.wait_for_selector(".arc-pages .page")
    c.ok("分享頁面顯示每一頁的標題", "千本鳥居" in await anon.inner_text(".arc-pages") and "渡月橋" in await anon.inner_text(".arc-pages"))
    c.ok("沒有程式錯誤", not pg.errs and not anon.errs, (pg.errs, anon.errs))
    return c.done()
run(main)
