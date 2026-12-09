"""連結卡片（加入、點開、復原、刪除時變灰、永久清除時消失）與完整封存（下載 ZIP、離線打開、連結互跳）。"""
from common import *
import zipfile, tempfile, pathlib

async def card_info(pg):
    return await pg.evaluate("""() => Array.from(document.querySelectorAll('.page.current .bookface')).map(f => [f.querySelector('.bf-title').textContent, f.classList.contains('gone')])""")

async def archive(pg, bid, title):
    """在網頁裡呼叫封存，關掉「另存新檔」視窗（測試時改用一般下載），回傳下載的 ZIP 路徑。"""
    async with pg.expect_download(timeout=60000) as dl:
        await pg.evaluate("""async ([id, t]) => { window.showSaveFilePicker = undefined; const m = await import('/js/archive.js'); await m.archiveBook(id, t); }""", [bid, title])
    d = await dl.value
    return await d.path(), d.suggested_filename

async def main(b):
    c = Checks("6 連結卡片與封存")
    _, pg = await new_page(b)
    osaka = await make_book(pg, "大阪 Osaka", ["大阪第一頁"])
    kyoto = await make_book(pg, "京都 Kyoto", ["", "第二頁"])
    # 大阪放一張照片，讓連結卡片有封面
    await open_book(pg, osaka); await edit(pg); await upload(pg, [photo(2)], 1); await pg.click(DONE); await pg.wait_for_timeout(500)

    await open_book(pg, kyoto); await edit(pg)
    await pg.fill("#f-text", "從京都出發。"); await upload(pg, [photo(0), PDF], 2)
    await pg.click("text=連結到另一本日記"); await pg.wait_for_selector(".dlg-card select")
    opts = await pg.evaluate("Array.from(document.querySelectorAll('.dlg-card option')).map(o => o.value)")
    c.ok("可選的日記不包含自己", osaka in opts and kyoto not in opts, opts)
    await pg.select_option(".dlg-card select", osaka); await pg.click(".dlg-card button.primary")
    await pg.wait_for_function("document.querySelectorAll('.thumb').length == 3"); await pg.wait_for_timeout(1200)
    c.ok("頁面上出現連結卡片，顯示書名", await card_info(pg) == [["大阪 Osaka", False]], await card_info(pg))
    c.ok("卡片有那本日記的封面照片", await pg.evaluate("!!document.querySelector('.page.current .bookface img')"))
    c.ok("編輯面板的縮圖標示「連結」", await pg.locator('.thumb .vmark:text("連結")').count() == 1)
    await pg.click(UNDO); await pg.wait_for_function("document.querySelectorAll('.thumb').length == 2")
    c.ok("復原：卡片拿掉", await card_info(pg) == [])
    await pg.click("text=連結到另一本日記"); await pg.wait_for_selector(".dlg-card select")
    await pg.select_option(".dlg-card select", osaka); await pg.click(".dlg-card button.primary")
    await pg.wait_for_function("document.querySelectorAll('.thumb').length == 3"); await pg.wait_for_timeout(1200)
    await pg.click(".page.current .linkcard .shot"); await pg.wait_for_timeout(400)
    c.ok("編輯中點卡片不會跳走", pg.url.endswith("#/b/" + kyoto + "") or "/b/" + kyoto in pg.url)
    # 拖曳：把卡片拖到最前面
    ids = await thumb_ids(pg)
    bx = [await pg.locator(".thumb").nth(i).bounding_box() for i in range(3)]
    mid = lambda r: (r["x"] + r["width"] / 2, r["y"] + r["height"] * 0.7)
    await pg.mouse.move(*mid(bx[2])); await pg.mouse.down(); await pg.mouse.move(*mid(bx[1]), steps=6); await pg.mouse.move(*mid(bx[0]), steps=6); await pg.mouse.up(); await pg.wait_for_timeout(1500)
    c.ok("卡片可以和照片一起拖曳排序", (await thumb_ids(pg))[0] == ids[2])
    await pg.click(DONE); await pg.wait_for_timeout(600)
    await pg.click(".page.current .linkcard .shot"); await pg.wait_for_timeout(800)
    c.ok("閱讀模式點卡片：打開那一本", "/b/" + osaka in pg.url and "大阪 Osaka" in await pg.inner_text(".bar"), pg.url)

    # 刪除大阪 → 卡片變灰、不能點
    st = await pg.evaluate("async (id) => (await fetch('/api/books/' + id, { method: 'DELETE', headers: { 'x-ms-session': crypto.randomUUID() } })).status", osaka)
    await open_book(pg, kyoto)
    c.ok("那本被刪除：卡片變灰並寫「已刪除」", st == 200 and await card_info(pg) == [["大阪 Osaka", True]] and "這本日記已刪除" in await pg.inner_text(".page.current .bookface"), await card_info(pg))
    await pg.click(".page.current .linkcard .shot", force=True); await pg.wait_for_timeout(500)
    c.ok("變灰的卡片點了沒反應", "/b/" + kyoto in pg.url)
    await pg.evaluate("async (id) => fetch('/api/trash/book/' + id, { method: 'POST', headers: { 'x-ms-session': crypto.randomUUID() } })", osaka)
    await open_book(pg, kyoto)
    c.ok("救回後卡片恢復正常", await card_info(pg) == [["大阪 Osaka", False]])
    trash_title = None

    # 封存兩本，解壓縮到同一個資料夾
    out = pathlib.Path(tempfile.mkdtemp())
    for bid, title in ((kyoto, "京都 Kyoto"), (osaka, "大阪 Osaka")):
        path, name = await archive(pg, bid, title)
        c.ok("封存檔名：書名加編號", name.startswith(title) and name.endswith(".zip"), name)
        with zipfile.ZipFile(path) as z:
            names = z.namelist(); z.extractall(out)
        root = name[:-4] + "/"
        need = [root + x for x in ("index.html", "data.json", "說明.txt", "memosaic-archive.png")]
        c.ok("封存內容齊全：" + title, all(n in names for n in need) and any(n.startswith(root + "media/") for n in names), names[:6])
        if bid == kyoto:
            c.ok("PDF 原檔也在封存裡", any(n.endswith("-f.pdf") for n in names))
            kyoto_dir = out / name[:-4]
    _, off = await new_page(b, login=False)
    await off.goto((kyoto_dir / "index.html").as_uri()); await off.wait_for_selector(".arc-pages .page")
    c.ok("離線打開：書名和頁數正確", "京都 Kyoto" in await off.inner_text(".arc-head") and await off.locator(".arc-pages .page").count() == 2)
    await off.wait_for_timeout(800)
    imgs = await off.evaluate("Array.from(document.querySelectorAll('.arc-pages img')).map(i => [i.complete, i.naturalWidth > 0])")
    c.ok("離線打開：照片都載得出來", imgs and all(x[1] for x in imgs), imgs)
    c.ok("離線打開：文字在", "從京都出發。" in await off.inner_text(".arc-pages"))
    await off.click(".arc-pages .shot.zoom >> nth=1"); await off.wait_for_selector("#lb:not([hidden])")
    c.ok("離線打開：點照片可以放大", await off.evaluate("document.querySelector('#lb-stage img, #lb-stage .bookface') != null"))
    await off.click("#lb-close")
    await off.click(".arc-pages .linkcard .shot"); await off.wait_for_timeout(1500)
    c.ok("離線打開：連結卡片跳到旁邊那本的封存", "大阪" in await off.title() and off.url.endswith("/index.html"), off.url)
    c.ok("離線打開：沒有程式錯誤", not off.errs, off.errs)

    # 永久清除大阪 → 京都裡的卡片消失
    await pg.evaluate("""async (id) => { const H = { 'x-ms-session': crypto.randomUUID() };
      await fetch('/api/books/' + id, { method: 'DELETE', headers: H }); await fetch('/api/trash/book/' + id, { method: 'DELETE', headers: H }); }""", osaka)
    await open_book(pg, kyoto)
    c.ok("那本被永久清除：卡片消失", await card_info(pg) == [] and await pg.locator(".page.current .frame").count() == 2)
    c.ok("書櫃上的封面沒有被連結卡片影響", await pg.evaluate("async () => (await (await fetch('/api/books')).json()).books.every(b => b.cover === null || typeof b.cover === 'string')"))
    c.ok("沒有程式錯誤", not pg.errs, pg.errs)
    return c.done()
run(main)
