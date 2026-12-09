"""分享連結（不用登入就能看、PDF 預設不公開、連結卡片只在目標也分享時顯示、停止、過期、直接打開影片）與匯出 PDF（QR code、全文頁、影片清單、頁面大小）。"""
from common import *
import subprocess, io

LONG = "今天的行程很滿。" + "早上搭電車到嵐山，沿著竹林小徑慢慢走，風吹過竹葉的聲音很好聽。" * 14

async def menu(pg, label):
    await pg.click('.bar button[aria-label="這本日記的選項"]'); await pg.wait_for_selector(".dlg-card")
    await pg.click('.dlg-card button:text-is("%s")' % label)

async def make_share(pg, days_label=None):
    await menu(pg, "分享"); await pg.wait_for_selector(".share-card")
    await pg.wait_for_selector(".share-list > *")  # 等清單讀完，才知道原本有幾個
    if days_label: await pg.select_option(".share-make select", label=days_label)
    before = await pg.locator(".share-row").count()
    await pg.click("text=建立分享連結"); await pg.wait_for_function("n => document.querySelectorAll('.share-row').length > n", arg=before)
    url = await pg.input_value(".share-row >> nth=0 >> .share-url")
    return url

def sql(command):
    subprocess.run(["npx", "wrangler", "d1", "execute", "memosaic", "--local", "--persist-to", os.environ["E2E_STATE"], "--command", command],
                   cwd=os.path.join(os.path.dirname(__file__), "..", ".."), check=True, capture_output=True)

async def main(b):
    c = Checks("7 分享與匯出 PDF")
    _, pg = await new_page(b)
    osaka = await make_book(pg, "大阪 Osaka", ["大阪的一頁"])
    kyoto = await make_book(pg, "京都 Kyoto", [""])
    await open_book(pg, osaka); await edit(pg); await upload(pg, [photo(3)], 1); await pg.click(DONE); await pg.wait_for_timeout(400)
    await open_book(pg, kyoto); await edit(pg)
    # 連結卡片先加，排在最前面（成為精選大圖之一，不會被收進照片堆）
    await pg.click("text=連結到另一本日記"); await pg.wait_for_selector(".dlg-card select"); await pg.select_option(".dlg-card select", osaka); await pg.click(".dlg-card button.primary")
    await pg.wait_for_function("document.querySelectorAll('.thumb').length == 1")
    await pg.fill("#f-text", LONG); await upload(pg, [photo(0), photo(1), PDF], 4)
    has_video = await add_video(pg)
    await pg.wait_for_timeout(1500); await pg.click(DONE); await pg.wait_for_timeout(500)
    await open_book(pg, kyoto)
    if not has_video: print("  （沒有 ffmpeg，略過影片相關的檢查）")

    url = await make_share(pg)
    c.ok("建立分享連結（/s/ 加上長隨機碼）", "/s/" in url and len(url.split("/s/")[1]) >= 30, url)
    await pg.click(".share-card >> text=關閉")
    token = url.split("/s/")[1]

    cA, anon = await new_page(b, login=False)
    await anon.goto(url); await anon.wait_for_selector(".arc-pages .page", timeout=15000)
    c.ok("沒登入也看得到：書名與內容", "京都 Kyoto" in await anon.inner_text(".arc-head") and "嵐山" in await anon.inner_text(".arc-pages"))
    kinds = lambda: anon.evaluate("ARCHIVE.pages[0].media.map(m => m.kind)")
    c.ok("PDF 預設不公開：看不到", "pdf" not in await kinds(), await kinds())
    c.ok("連結的那本沒有分享：卡片隱藏", await anon.locator(".bookface").count() == 0)
    if has_video: c.ok("影片看得到", await anon.locator(".vbadge").count() >= 1)
    await anon.wait_for_function("Array.from(document.querySelectorAll('.arc-pages img')).every(i => i.complete)", timeout=15000)
    imgs = await anon.evaluate("Array.from(document.querySelectorAll('.arc-pages img')).map(i => i.naturalWidth > 0)")
    c.ok("照片載得出來", imgs and all(imgs), imgs)
    media = await pg.evaluate("async (id) => (await (await fetch('/api/books/' + id)).json()).pages[0].media", kyoto)
    pdf = [m for m in media if m["kind"] == "pdf"][0]
    codes = await anon.evaluate("""async ([t, pdf, osaka]) => [
      (await fetch('/api/share/' + t + '/m/' + pdf + '/f')).status, (await fetch('/api/share/' + t + '/m/' + pdf + '/d')).status,
      (await fetch('/api/books')).status, (await fetch('/api/books/' + osaka)).status, (await fetch('/api/share/abcdefghijklmnopqrstuvwxyz0123456789')).status]""", [token, pdf["id"], osaka])
    c.ok("拿不到：不公開的 PDF、登入後才有的資料、亂猜的連結", codes == [404, 404, 401, 401, 410], codes)
    hdr = await anon.evaluate("async () => { const r = await fetch(location.href); return [r.headers.get('x-robots-tag'), r.headers.get('referrer-policy')]; }")
    c.ok("分享頁面不讓搜尋引擎收錄", hdr[0] and "noindex" in hdr[0], hdr)

    # 打開 PDF 的公開開關、分享大阪
    await edit(pg)
    await pg.check(".pdf-share input"); await pg.wait_for_timeout(600)
    await pg.click(DONE); await pg.wait_for_timeout(500)
    await open_book(pg, osaka); osaka_url = await make_share(pg); await pg.click(".share-card >> text=關閉")
    await anon.reload(); await anon.wait_for_selector(".arc-pages .page")
    c.ok("打開開關後 PDF 看得到", "pdf" in await kinds(), await kinds())
    await anon.wait_for_function("(() => { const i = document.querySelector('.bookface img'); return !i || i.complete; })()", timeout=10000)
    c.ok("那本也分享後：連結卡片出現，封面載得出來", await anon.locator(".bookface").count() == 1 and await anon.evaluate("(() => { const i = document.querySelector('.bookface img'); return !!i && i.naturalWidth > 0; })()"))
    await anon.click(".arc-pages .linkcard .shot"); await anon.wait_for_selector(".arc-head h1:text('大阪 Osaka')", timeout=10000)
    c.ok("點連結卡片：打開那本的分享頁", anon.url == osaka_url, anon.url)
    if has_video:
        vid = [m for m in media if m["kind"] == "video"][0]["id"]
        await anon.goto(url + "?v=" + vid[:8]); await anon.wait_for_selector("#lb:not([hidden]) video", timeout=10000)
        src = await anon.get_attribute("#lb-stage video", "src")
        st = await anon.evaluate("async (s) => { const r = await fetch(s, { headers: { range: 'bytes=0-99' } }); return [r.status, r.headers.get('content-type')]; }", src)
        c.ok("網址帶 ?v=：直接打開那支影片，影片可以讀取", st == [206, "video/mp4"], st)

    # 開啟次數
    await open_book(pg, kyoto); await menu(pg, "分享"); await pg.wait_for_selector(".share-row")
    info = await pg.inner_text(".share-row >> nth=0")
    import re
    n = int(re.search(r"打開過 (\d+) 次", info).group(1))
    c.ok("管理畫面顯示打開過幾次", n >= 2, info)
    # 停止分享
    await pg.click(".share-row >> nth=0 >> text=停止分享"); await pg.click(".share-row >> nth=0 >> text=再按一次確認停止"); await pg.wait_for_timeout(800)
    c.ok("停止後標示已停止", "已停止分享" in await pg.inner_text(".share-row >> nth=0"))
    await anon.goto(url); await anon.wait_for_selector(".arc-msg")
    c.ok("停止後連結立刻失效", "已經失效" in await anon.inner_text(".arc-msg"))
    # 過期
    await pg.click(".share-card >> text=關閉")
    url7 = await make_share(pg, "7 天")
    c.ok("7 天的連結顯示期限", "有效到" in await pg.inner_text(".share-row >> nth=0"))
    sql("UPDATE shares SET expires_at = 1 WHERE token = '%s'" % url7.split("/s/")[1])
    await anon.goto(url7); await anon.wait_for_selector(".arc-msg")
    c.ok("過期後連結失效", "已經失效" in await anon.inner_text(".arc-msg"))
    await pg.click(".share-card >> text=關閉")

    # 匯出 PDF
    # 用箭頭函式包起來：直接寫成字串時，Playwright 會把算出來的函式「順便執行一次」，計數就錯了。
    await pg.evaluate("() => { window.__printed = 0; window.print = () => { window.__printed++; }; }")
    await menu(pg, "匯出 PDF")
    if has_video:
        await pg.wait_for_selector(".dlg-card >> text=影片要不要印上 QR code")
        await pg.click(".dlg-card >> text=建立分享連結並印上 QR code")
    await pg.wait_for_function("window.__printed === 1", timeout=40000)
    c.ok("列印版面出現，其他畫面隱藏", await pg.is_visible("#print-root") and not await pg.is_visible(".bar"))
    c.ok("文字太長的頁面後面多一頁全文", await pg.locator("#print-root .print-text").count() == 1 and "竹林" in await pg.inner_text("#print-root .print-text"))
    if has_video:
        c.ok("影片位置印上 QR code，最後附影片清單", await pg.locator("#print-root .qr-badge svg, #print-root .pl-row svg").count() >= 1 and await pg.locator("#print-root .pl-row").count() == 1)
        qr_url = await pg.inner_text(".pl-url")
        c.ok("QR code 的網址是有效的分享連結", "/s/" in qr_url and "?v=" in qr_url)
    pdf_bytes = await pg.pdf(prefer_css_page_size=True, print_background=True)
    from pypdf import PdfReader
    r = PdfReader(io.BytesIO(pdf_bytes)); box = r.pages[0].mediabox
    pages_expected = 1 + 1 + (1 if has_video else 0)
    c.ok("PDF 頁數：日記 1 頁＋全文 1 頁" + ("＋影片清單 1 頁" if has_video else ""), len(r.pages) == pages_expected, len(r.pages))
    c.ok("PDF 頁面大小 150×200 mm", abs(float(box.width) - 425.2) < 2 and abs(float(box.height) - 566.9) < 2, (float(box.width), float(box.height)))
    await pg.click(".print-bar >> text=關閉"); await pg.wait_for_timeout(300)
    c.ok("關閉列印版面後回到日記", (await pg.locator("#print-root").count()) == 0 and await pg.is_visible(".bar"))
    c.ok("沒有程式錯誤", not pg.errs and not anon.errs, (pg.errs, anon.errs))
    return c.done()
run(main)
