// 和後端溝通。登入過期時整頁重新載入，回到登入畫面。
export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data || {}; }
}
// 每個分頁有自己的識別碼，伺服器用它分辨「是哪一個畫面在編輯」。同一台電腦開兩個分頁也算兩個畫面。
export const sessionId = (() => {
  try {
    let v = sessionStorage.getItem("ms_sid");
    if (!v) { v = crypto.randomUUID(); sessionStorage.setItem("ms_sid", v); }
    return v;
  } catch (e) { return crypto.randomUUID(); }
})();

export async function api(path, options = {}) {
  const init = { credentials: "same-origin", method: options.method || "GET", headers: { "x-ms-session": sessionId } };
  if (options.json !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(options.json); }
  if (options.form) init.body = options.form;
  if (options.raw) init.body = options.raw;
  if (options.keepalive) init.keepalive = true;
  let res;
  try { res = await fetch(path, init); }
  catch (e) { throw new ApiError(0, "連不上伺服器"); }
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (res.status === 401 && !options.allow401) { location.reload(); throw new ApiError(401, "請重新登入"); }
  if (!res.ok) throw new ApiError(res.status, data.error || "發生錯誤", data);
  return data;
}
// 照片影片的網址。分享頁面會把開頭換成 /api/share/<token>/m/（見 share.js）。
let mediaRoot = "/api/m/";
export function setMediaRoot(root) { mediaRoot = root; }
export const mediaUrl = (id, variant) => mediaRoot + id + "/" + variant;
