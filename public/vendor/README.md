# public/vendor：放在自己網站裡的第三方元件

這些檔案是別人寫的程式，直接放一份在這裡，網站運作時不需要連到外部網站去下載。
**不要手動修改裡面的內容**；要升級時照下面的步驟整份換掉。

| 資料夾／檔案 | 用途 | 版本 | 授權 | 來源 |
| --- | --- | --- | --- | --- |
| `mediabunny.min.mjs` | 在使用者的裝置上壓縮影片 | 1.61.3 | MPL-2.0 | npm 套件 `mediabunny` 的 `dist/bundles/mediabunny.min.mjs` |
| `pdfjs/` | 在使用者的裝置上把 PDF 第一頁畫成圖片 | 4.10.38 | Apache-2.0 | npm 套件 `pdfjs-dist` 的 `legacy/build/pdf.min.mjs`、`pdf.worker.min.mjs` |
| `firebase/` | Google 登入 | 12.19.0 | Apache-2.0 | npm 套件 `firebase` 根目錄的 `firebase-app.js`、`firebase-auth.js` |
| `qrcode/` | 匯出 PDF 時畫影片的 QR code | 1.5.2 | MIT | npm 套件 `qrcode-generator` 的 `qrcode.js`，改名為 `qrcode.mjs`，並在最後加了一行 `export default qrcode;`（其餘不變） |
| `client-zip/` | 完整封存時在瀏覽器裡組 ZIP（不壓縮，照片影片本來就壓縮過） | 2.5.1 | MIT | npm 套件 `client-zip` 的 `index.js`，改名為 `client-zip.js` |

## firebase 有一處改動

`firebase-auth.js` 原本第一行會從 `https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js` 載入另一個檔案。
這裡把那個網址改成 `./firebase-app.js`（同資料夾的檔案），其餘內容和原版完全相同。升級時要重做這一步：

```
npm pack firebase@<新版本>        # 或 npm i firebase@<新版本> 到一個暫存資料夾
# 複製 firebase-app.js、firebase-auth.js 到 public/vendor/firebase/
# 把 firebase-auth.js 裡的 https://www.gstatic.com/firebasejs/<新版本>/firebase-app.js 換成 ./firebase-app.js
# 把 public/app.js 裡的 FIREBASE_VERSION 改成新版本（那是本機檔案載入失敗時的備用來源）
```

登入本身仍然需要連到 Google（這是 Google 登入的本質），放在這裡的只是「登入用的程式」。

## 還沒有放進來的外部資源

手寫風格的字型（霞鶩文楷 LXGW WenKai TC、Caveat）目前仍從 Google Fonts 載入，設定在 `public/index.html`。
沒有放進來的原因：中文字型被切成兩百多個小檔案，在「用網頁手動上傳到 GitHub」的流程下很不方便。
連不到 Google Fonts 時，文字會改用裝置內建的字型顯示，功能不受影響。日後要改成自己存一份的做法寫在 `docs/02-開發與測試.md`。
