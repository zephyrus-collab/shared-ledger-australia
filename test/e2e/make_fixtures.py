"""產生測試用的照片和 PDF。用法：python3 make_fixtures.py <輸出資料夾>"""
import sys, os
from PIL import Image, ImageDraw

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
colors = [(90, 160, 200), (70, 120, 100), (185, 185, 140), (110, 100, 80), (140, 120, 180), (200, 140, 110), (120, 170, 150)]
for i, c in enumerate(colors):
    w, h = (1600, 1067) if i % 2 == 0 else (1200, 1600)
    im = Image.new("RGB", (w, h), c)
    d = ImageDraw.Draw(im)
    d.ellipse((w * 0.3, h * 0.25, w * 0.7, h * 0.6), fill=(250, 240, 200))
    d.rectangle((0, h * 0.75, w, h), fill=(60, 100, 80))
    im.save(os.path.join(out, "p%d.jpg" % i), quality=85)

# 一個三頁的小 PDF，手寫出來的，不需要額外的套件。
def pdf(pages):
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for n in range(pages):
        text = "BT /F1 36 Tf 60 740 Td (Kyoto Itinerary p%d) Tj ET BT /F1 16 Tf 60 690 Td (temple, ramen, river walk) Tj ET" % (n + 1)
        objs.append("<< /Length %d >>\nstream\n%s\nendstream" % (len(text), text))
        objs.append("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents %d 0 R /Resources << /Font << /F1 3 0 R >> >> >>" % len(objs))
        kids.append("%d 0 R" % len(objs))
    objs[1] = "<< /Type /Pages /Kids [%s] /Count %d >>" % (" ".join(kids), pages)
    body, offsets = "%PDF-1.4\n", []
    for i, o in enumerate(objs):
        offsets.append(len(body)); body += "%d 0 obj\n%s\nendobj\n" % (i + 1, o)
    xref = len(body)
    body += "xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + "".join("%010d 00000 n \n" % o for o in offsets)
    body += "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return body.encode("latin1")
open(os.path.join(out, "行程表 Kyoto.pdf"), "wb").write(pdf(3))
# 一支 3 秒的小影片（需要 ffmpeg；沒有的話跳過，用到影片的測試項目會略過）。
import shutil, subprocess
if shutil.which("ffmpeg"):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=24", "-t", "3",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", os.path.join(out, "v.mp4")], check=False)
print("fixtures in", out)
