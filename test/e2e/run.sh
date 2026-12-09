#!/usr/bin/env bash
# 一鍵執行全部瀏覽器測試：啟動一個全新的本機網站（空的資料庫），跑完所有測試後關掉。
# 用法：在專案根目錄執行  bash test/e2e/run.sh        （只跑某一個：bash test/e2e/run.sh test_4_pdf_search.py）
# 需要：Node、Python 3、pip install playwright pillow、Chrome 或 playwright install chromium。細節見 docs/02-開發與測試.md。
set -u
cd "$(dirname "$0")/../.."
PORT=${E2E_PORT:-8799}
WORK=$(mktemp -d)
SECRET=test-secret-test-secret-test-secret-0000
EMAIL=tester@example.com
export E2E_BASE="http://localhost:$PORT" E2E_FIX="$WORK/fixtures" E2E_STATE="$WORK/state"
export E2E_COOKIE="$(node test/e2e/make-cookie.mjs "$SECRET" "$EMAIL")"
python3 test/e2e/make_fixtures.py "$E2E_FIX" || exit 1
# 測試時把鎖的租約縮成 6 秒、閒置時間縮成 20 秒，才不用真的等 75 秒和 10 分鐘。
# 這個埠已經有東西在跑（例如上一次測試沒有關乾淨）就停下來，否則測試會連到舊的資料庫。
if curl -s -o /dev/null "$E2E_BASE/api/config"; then echo "埠 $PORT 已經有程式在使用，請先關掉它（或用 E2E_PORT 換一個埠）"; exit 1; fi
# setsid 讓本機網站和它底下的程式成為一組，結束時整組一起關掉。
setsid npx wrangler dev --port "$PORT" --persist-to "$WORK/state" --var SESSION_SECRET:$SECRET --var ALLOWED_EMAILS:$EMAIL --var LOCK_SECONDS:6 --var IDLE_SECONDS:20 > "$WORK/server.log" 2>&1 &
SERVER=$!
trap 'kill -- -$SERVER 2>/dev/null' EXIT
for i in $(seq 1 60); do curl -s -o /dev/null "$E2E_BASE/api/config" && break; sleep 1; done
curl -s -o /dev/null "$E2E_BASE/api/config" || { echo "本機網站沒有啟動成功，請看 $WORK/server.log"; exit 1; }
FAILED=0
for t in ${@:-test_1_lock_undo.py test_2_offline_idle.py test_3_touch.py test_4_pdf_search.py test_5_ops.py test_6_link_archive.py test_7_share_print.py test_8_title_caption.py}; do
  echo "== $t"
  (cd test/e2e && python3 "$t") || FAILED=1
  sleep 7   # 讓上一個測試留下的編輯鎖過期
done
[ $FAILED = 0 ] && echo "全部通過" || echo "有測試沒過（伺服器紀錄在 $WORK/server.log）"
exit $FAILED
