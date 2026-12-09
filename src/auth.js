// 登入相關：驗證 Firebase 的身分憑證、簽發與檢查 Memosaic 自己的登入 cookie。
// 只用瀏覽器與 Workers 內建的 Web Crypto，不依賴外部套件。

const JWK_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
export const COOKIE_NAME = "ms_session";
export const SESSION_DAYS = 30;

let keyCache = { keys: null, expires: 0 };

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64urlToBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToB64url(bytes) {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function googleKeys(fetchImpl, now) {
  if (keyCache.keys && now < keyCache.expires) return keyCache.keys;
  const res = await fetchImpl(JWK_URL);
  if (!res.ok) throw new Error("無法取得 Google 公開金鑰");
  const body = await res.json();
  const m = /max-age=(\d+)/.exec(res.headers.get("cache-control") || "");
  keyCache = { keys: body.keys || [], expires: now + (m ? Number(m[1]) : 3600) * 1000 };
  return keyCache.keys;
}

// 驗證 Firebase ID token。成功回傳內容，失敗丟出錯誤。
export async function verifyFirebaseIdToken(token, projectId, opts = {}) {
  const fetchImpl = opts.fetch || fetch;
  const now = opts.now || Date.now();
  if (!projectId) throw new Error("尚未設定 Firebase 專案");
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("憑證格式錯誤");
  let header, payload;
  try {
    header = JSON.parse(dec.decode(b64urlToBytes(parts[0])));
    payload = JSON.parse(dec.decode(b64urlToBytes(parts[1])));
  } catch (e) {
    throw new Error("憑證格式錯誤");
  }
  if (header.alg !== "RS256" || !header.kid) throw new Error("憑證演算法不符");
  const keys = await googleKeys(fetchImpl, now);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error("找不到對應的金鑰");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlToBytes(parts[2]), enc.encode(parts[0] + "." + parts[1]));
  if (!ok) throw new Error("憑證簽章無效");
  const sec = Math.floor(now / 1000), skew = 300;
  if (payload.aud !== projectId) throw new Error("憑證不屬於這個專案");
  if (payload.iss !== "https://securetoken.google.com/" + projectId) throw new Error("憑證發行者不符");
  if (!payload.sub || typeof payload.sub !== "string") throw new Error("憑證缺少使用者");
  if (!(payload.exp > sec - skew)) throw new Error("憑證已過期");
  if (!(payload.iat <= sec + skew)) throw new Error("憑證時間不正確");
  if (!(payload.auth_time <= sec + skew)) throw new Error("憑證時間不正確");
  return payload;
}

export function isAllowed(payload, allowedList) {
  const allowed = String(allowedList || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) return false;
  if (!payload.email || payload.email_verified !== true) return false;
  const provider = payload.firebase && payload.firebase.sign_in_provider;
  if (provider !== "google.com") return false;
  return allowed.includes(String(payload.email).toLowerCase());
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function createSession(user, secret, now = Date.now()) {
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET 尚未設定或太短");
  const body = bytesToB64url(enc.encode(JSON.stringify({
    email: user.email, name: user.name || "", uid: user.uid, exp: Math.floor(now / 1000) + SESSION_DAYS * 86400,
  })));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body));
  return body + "." + bytesToB64url(sig);
}

export async function readSession(value, secret, allowedList, now = Date.now()) {
  if (!value || !secret || secret.length < 32) return null;
  const i = value.indexOf(".");
  if (i < 1) return null;
  const body = value.slice(0, i);
  let sigBytes;
  try { sigBytes = b64urlToBytes(value.slice(i + 1)); } catch (e) { return null; }
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), sigBytes, enc.encode(body));
  if (!ok) return null;
  let data;
  try { data = JSON.parse(dec.decode(b64urlToBytes(body))); } catch (e) { return null; }
  if (!(data.exp > Math.floor(now / 1000))) return null;
  // 每次都重新比對允許名單：從名單移除某個信箱後，對方既有的登入立刻失效。
  const allowed = String(allowedList || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(String(data.email || "").toLowerCase())) return null;
  return data;
}

export function getCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

export function sessionCookie(value, maxAgeSeconds) {
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

export function _resetKeyCacheForTests() { keyCache = { keys: null, expires: 0 }; }
