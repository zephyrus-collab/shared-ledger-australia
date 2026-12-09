"""瀏覽器測試共用的小工具。環境變數由 run.sh 設定：
   E2E_BASE（網址）、E2E_COOKIE（登入 cookie）、E2E_FIX（測試檔案資料夾）、CHROME（可選，Chrome 的路徑）"""
import os, asyncio
from playwright.async_api import async_playwright

BASE = os.environ.get("E2E_BASE", "http://localhost:8799")
COOKIE = os.environ["E2E_COOKIE"]
FIX = os.environ["E2E_FIX"]
EDIT = '.bar button:text-is("編輯")'
DONE = ".bar .btn.primary"
UNDO = ".bar >> text=復原"
photo = lambda i: os.path.join(FIX, "p%d.jpg" % i)
PDF = os.path.join(FIX, "行程表 Kyoto.pdf")

class Checks:
    def __init__(self, name): self.name, self.res = name, []
    def ok(self, label, cond, extra=""):
        self.res.append(bool(cond)); print(("  PASS " if cond else "  FAIL ") + label, extra if not cond else "")
    def done(self):
        print("%s: %d / %d" % (self.name, sum(self.res), len(self.res)))
        return all(self.res)

async def launch(p):
    exe = os.environ.get("CHROME")
    return await p.chromium.launch(executable_path=exe, args=["--no-sandbox"]) if exe else await p.chromium.launch()

async def new_page(browser, mobile=False, login=True):
    ctx = await browser.new_context(viewport={"width": 400, "height": 800} if mobile else {"width": 1400, "height": 900}, has_touch=mobile, is_mobile=mobile)
    if login: await ctx.add_cookies([{"name": "ms_session", "value": COOKIE, "url": BASE}])
    pg = await ctx.new_page(); pg.errs = []
    ignore = ("Failed to load resource", "ERR_INTERNET", "Report Only", "net::ERR")
    pg.on("console", lambda m: pg.errs.append(m.text) if m.type == "error" and not any(x in m.text for x in ignore) else None)
    pg.on("pageerror", lambda e: pg.errs.append("pageerror: " + str(e)))
    return ctx, pg

async def make_book(pg, title, texts=("",)):
    """直接呼叫後端建立一本日記，每個 texts 一頁。回傳日記編號。"""
    if not pg.url.startswith(BASE): await pg.goto(BASE + "/")
    return await pg.evaluate("""async ([title, texts]) => {
      const H = { "content-type": "application/json", "x-ms-session": crypto.randomUUID() };
      const j = async (u, m, b) => (await fetch(u, { method: m, headers: H, body: JSON.stringify(b || {}) })).json();
      const r = await j("/api/books", "POST", { title }); const id = r.book.id;
      await j("/api/books/" + id + "/lock", "POST");
      const ps = [r.pages[0]];
      for (let i = 1; i < texts.length; i++) ps.push((await j("/api/books/" + id + "/pages", "POST", { after: ps[i - 1].id })).page);
      for (let i = 0; i < texts.length; i++) if (texts[i]) await j("/api/pages/" + ps[i].id, "PATCH", { rev: ps[i].rev, text: texts[i], date: "", place: "", mode: "feature", layout: null, mediaOrder: [] });
      await fetch("/api/books/" + id + "/lock", { method: "DELETE", headers: H });
      return id; }""", [title, list(texts)])

async def open_book(pg, bid):
    # 先回書櫃再打開：如果已經在同一本，直接 goto 同一個網址不會重新讀取資料。
    if "#/b/" in pg.url: await pg.goto(BASE + "/#/"); await pg.wait_for_selector(".bookcard.add")
    await pg.goto(BASE + "/#/b/" + bid); await pg.wait_for_selector(".page")
async def edit(pg):
    await pg.click(EDIT); await pg.wait_for_selector(".panel:not([hidden])", timeout=5000)
async def toast(pg): return await pg.inner_text("#toast") if await pg.is_visible("#toast") else ""
async def notice(pg): return await pg.inner_text(".notice span") if await pg.is_visible(".notice") else ""
async def page_texts(pg, bid):
    return await pg.evaluate("async (id) => (await (await fetch('/api/books/' + id)).json()).pages.map(p => p.text)", bid)
async def thumb_ids(pg):
    return await pg.evaluate("Array.from(document.querySelectorAll('.thumb')).map(t => t.dataset.id.slice(0, 6))")
async def upload(pg, files, expect):
    # 照片影片用主要的按鈕；有 PDF 時用旁邊「PDF、拍照或其他檔案」那個按鈕（主要按鈕不接受 PDF）
    target = "#f-other" if any(str(f).lower().endswith(".pdf") for f in files) else "#f-files"
    await pg.set_input_files(target, files)
    await pg.wait_for_function("n => document.querySelectorAll('.thumb').length == n", arg=expect, timeout=60000)
    await pg.wait_for_timeout(1500)

def run(main):
    async def go():
        async with async_playwright() as p:
            b = await launch(p)
            try: return await main(b)
            finally: await b.close()
    raise SystemExit(0 if asyncio.run(go()) else 1)

async def add_video(pg, page_index=None):
    """不經過裝置上的影片壓縮，直接用後端的上傳流程放一支小影片到目前這一頁（必須在編輯中）。
    沒有測試影片（沒裝 ffmpeg）時回傳 False。"""
    vid = os.path.join(FIX, "v.mp4")
    if not os.path.exists(vid): return False
    import base64
    b64 = lambda f: base64.b64encode(open(f, "rb").read()).decode()
    ok = await pg.evaluate("""async ([v, jpg]) => {
      const { api } = await import('/js/api.js'); const st = await import('/js/book/state.js');
      const bin = (b) => Uint8Array.from(atob(b), c => c.charCodeAt(0));
      const p = st.S.pages[st.S.cur], video = bin(v), poster = new Blob([bin(jpg)], { type: 'image/jpeg' });
      const f = new FormData(); f.append('file', poster, 'd.jpg'); f.append('thumb', poster, 't.jpg'); f.append('w', '640'); f.append('h', '360');
      f.append('bytes', String(video.length)); f.append('duration', '3');
      const s = await api('/api/pages/' + p.id + '/video/start', { method: 'POST', form: f });
      const part = await api('/api/uploads/' + s.mediaId + '/part?u=' + encodeURIComponent(s.uploadId) + '&n=1', { method: 'PUT', raw: video });
      const r = await api('/api/pages/' + p.id + '/video/complete', { method: 'POST', json: { mediaId: s.mediaId, uploadId: s.uploadId, w: 640, h: 360, duration: 3, parts: [part] } });
      return r.media.id; }""", [b64(vid), b64(photo(5))])
    # 重新打開這一頁，讓畫面讀到新的影片
    return ok
