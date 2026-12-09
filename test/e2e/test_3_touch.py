"""手機：長按拖曳排序、輕點移到最前面、滑動不誤觸。用模擬的觸控事件。"""
from common import *

async def main(b):
    c = Checks("3 手機觸控")
    ctx, pg = await new_page(b, mobile=True)
    bid = await make_book(pg, "觸控測試")
    await open_book(pg, bid); await edit(pg)
    await upload(pg, [photo(i) for i in range(5)], 5)
    await pg.locator(".thumbs").scroll_into_view_if_needed()
    cdp = await ctx.new_cdp_session(pg)
    async def touch(kind, x=None, y=None):
        await cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [] if x is None else [{"x": x, "y": y}]})
    async def at(i):
        r = await pg.locator(".thumb").nth(i).bounding_box(); return r["x"] + r["width"] / 2, r["y"] + r["height"] * 0.7
    o0 = await thumb_ids(pg)
    x, y = await at(3); await touch("touchStart", x, y); await pg.wait_for_timeout(80); await touch("touchEnd"); await pg.wait_for_timeout(400)
    o1 = await thumb_ids(pg); c.ok("輕點：移到最前面", o1 == [o0[3], o0[0], o0[1], o0[2], o0[4]], o1)
    x, y = await at(2); await touch("touchStart", x, y); await pg.wait_for_timeout(700)
    c.ok("長按後縮圖浮起來", await pg.locator(".thumb.lifting").count() == 1)
    await touch("touchEnd"); await pg.wait_for_timeout(400)
    c.ok("長按後直接放開：順序不變", await thumb_ids(pg) == o1)
    x, y = await at(2); x2, y2 = await at(0)
    await touch("touchStart", x, y); await pg.wait_for_timeout(250); await touch("touchMove", x - 20, y); await touch("touchMove", x2, y2); await pg.wait_for_timeout(100); await touch("touchEnd"); await pg.wait_for_timeout(400)
    c.ok("還沒長按夠久就滑動：當成捲動，順序不變", await thumb_ids(pg) == o1)
    x, y = await at(0); await touch("touchStart", x, y); await pg.wait_for_timeout(650)
    tx, ty = await at(3)
    for k in range(1, 9): await touch("touchMove", x + (tx - x) * k / 8, y + (ty - y) * k / 8); await pg.wait_for_timeout(30)
    await touch("touchEnd"); await pg.wait_for_timeout(500)
    o2 = await thumb_ids(pg); c.ok("長按後拖曳：排序改變", o2 == [o1[1], o1[2], o1[3], o1[0], o1[4]], o2)
    await pg.click(UNDO); await pg.wait_for_timeout(400); c.ok("復原拖曳", await thumb_ids(pg) == o1)
    await pg.click(DONE); await pg.wait_for_timeout(400)
    c.ok("沒有程式錯誤", not pg.errs, pg.errs)
    return c.done()
run(main)
