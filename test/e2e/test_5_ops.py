"""備份與系統狀態頁面、登入頁（沒登入時）、沒登入不能讀資料。"""
from common import *

async def main(b):
    c = Checks("5 備份與登入頁")
    _, pg = await new_page(b)
    await make_book(pg, "備份測試", ["要被備份的文字"])
    await pg.goto(BASE + "/#/trash"); await pg.wait_for_selector("text=立刻備份並下載", timeout=30000)
    body = await pg.inner_text("#app")
    c.ok("儲存空間檢查有結果", "目前存了" in body, body[-300:])
    c.ok("顯示自動整理和備份的狀態", "每天的自動整理" in body and "每週的資料庫備份" in body)
    async with pg.expect_download() as dl:
        await pg.click("text=立刻備份並下載")
    d = await dl.value; path = await d.path()
    import json
    data = json.load(open(path, encoding="utf-8"))
    c.ok("下載的備份是完整的 JSON，三個表都在", all(k in data["tables"] for k in ("books", "pages", "media")) and data["schema"] >= 5, d.suggested_filename)
    c.ok("備份裡找得到剛寫的文字", any(p["text"] == "要被備份的文字" for p in data["tables"]["pages"]))
    c.ok("沒有程式錯誤", not pg.errs, pg.errs)

    _, anon = await new_page(b, login=False)
    await anon.goto(BASE + "/"); await anon.wait_for_selector("#login", state="visible", timeout=15000)
    c.ok("沒登入時顯示登入畫面", await anon.is_visible("#view-login"))
    mods = await anon.evaluate("""async () => { const a = await import('/vendor/firebase/firebase-app.js'), b = await import('/vendor/firebase/firebase-auth.js');
      return [typeof a.initializeApp, typeof b.getAuth, typeof b.signInWithPopup, typeof b.GoogleAuthProvider]; }""")
    c.ok("登入用的程式從自己的網站載入成功", mods == ["function"] * 4, mods)
    codes = await anon.evaluate("async () => [(await fetch('/api/books')).status, (await fetch('/api/search?q=a')).status, (await fetch('/api/status')).status, (await fetch('/api/backup?key=backups/x.json')).status]")
    c.ok("沒登入時資料、搜尋、狀態、備份都拿不到", codes == [401, 401, 401, 401], codes)
    return c.done()
run(main)
