// Memosaic 的後端進入點：登入相關的網址在這裡處理，其餘 /api/ 確認登入後交給 api.js；也接每天的排程。
import {
  COOKIE_NAME, SESSION_DAYS, verifyFirebaseIdToken, isAllowed, createSession, readSession, getCookie, sessionCookie,
} from "./auth.js";
import { handleData, HttpError } from "./api.js";
import * as sharing from "./share.js";
import { ensureSchema } from "./db.js";
import { daily } from "./trash.js";

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

// 會改變狀態的請求必須來自本站，避免其他網站冒用登入狀態。
function sameOrigin(request) {
  const origin = request.headers.get("origin");
  return !!origin && origin === new URL(request.url).origin;
}

export async function currentUser(request, env) {
  return readSession(getCookie(request, COOKIE_NAME), env.SESSION_SECRET, env.ALLOWED_EMAILS);
}

async function handleApi(request, env, url) {
  const path = url.pathname, method = request.method;

  if (path === "/api/config" && method === "GET") {
    const firebase = {
      apiKey: env.FIREBASE_API_KEY || "", authDomain: env.FIREBASE_AUTH_DOMAIN || "",
      projectId: env.FIREBASE_PROJECT_ID || "", appId: env.FIREBASE_APP_ID || "",
    };
    const missing = [];
    if (!firebase.apiKey || !firebase.authDomain || !firebase.projectId || !firebase.appId) missing.push("Firebase 設定");
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) missing.push("SESSION_SECRET");
    if (!env.ALLOWED_EMAILS) missing.push("ALLOWED_EMAILS");
    if (!env.DB) missing.push("資料庫（D1）");
    if (!env.MEDIA) missing.push("儲存空間（R2）");
    return json({ firebase, ready: missing.length === 0, missing });
  }

  if (path === "/api/me" && method === "GET") {
    const user = await currentUser(request, env);
    return user ? json({ user: { email: user.email, name: user.name } }) : json({ user: null }, 401);
  }

  if (path === "/api/session" && method === "POST") {
    if (!sameOrigin(request)) return json({ error: "來源不符" }, 403);
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: "請求格式錯誤" }, 400); }
    let payload;
    try { payload = await verifyFirebaseIdToken(body && body.idToken, env.FIREBASE_PROJECT_ID); }
    catch (e) { return json({ error: "登入驗證失敗：" + e.message }, 401); }
    if (!isAllowed(payload, env.ALLOWED_EMAILS)) return json({ error: "這個帳號沒有使用權限" }, 403);
    let value;
    try { value = await createSession({ email: payload.email, name: payload.name, uid: payload.sub }, env.SESSION_SECRET); }
    catch (e) { return json({ error: e.message }, 500); }
    return json({ user: { email: payload.email, name: payload.name || "" } }, 200,
      { "set-cookie": sessionCookie(value, SESSION_DAYS * 86400) });
  }

  if (path === "/api/logout" && method === "POST") {
    if (!sameOrigin(request)) return json({ error: "來源不符" }, 403);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
  }

  // 分享連結：不用登入，只能讀。token 本身就是鑰匙（見 share.js）。
  const sm = /^\/api\/share\/([^/]+)(?:\/m\/([^/]+)\/([a-z]))?$/.exec(path);
  if (sm && method === "GET") {
    if (!env.DB || !env.MEDIA) return json({ error: "資料庫或儲存空間尚未設定" }, 503);
    const noindex = { "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" };
    try {
      await ensureSchema(env);
      if (sm[2]) {
        const r = await sharing.media(env, sm[1], sm[2], sm[3], request);
        const headers = new Headers(r.headers);
        Object.entries(noindex).forEach(([k, v]) => headers.set(k, v));
        return new Response(r.body, { status: r.status, headers });
      }
      return json(await sharing.view(env, sm[1]), 200, noindex);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, noindex);
      throw e;
    }
  }

  // 以下是日記資料，全部需要登入。
  const user = await currentUser(request, env);
  if (!user) return json({ error: "請先登入" }, 401);
  if (method !== "GET" && !sameOrigin(request)) return json({ error: "來源不符" }, 403);
  if (!env.DB || !env.MEDIA) return json({ error: "資料庫或儲存空間尚未設定" }, 503);
  try {
    const result = await handleData(request, env, url, user);
    return result instanceof Response ? result : json(result);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...(e.extra || {}) }, e.status);
    throw e;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // 分享頁面 /s/<token>：回傳 share.html（頁面本身是固定的，內容由頁面裡的程式向 /api/share/ 讀取）。
    if (/^\/s\/[^/]+\/?$/.test(url.pathname) && request.method === "GET") {
      let r = await env.ASSETS.fetch(new Request(new URL("/share.html", url), request));
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) r = await env.ASSETS.fetch(new Request(new URL(r.headers.get("location"), url), request));
      const headers = new Headers(r.headers);
      headers.set("x-robots-tag", "noindex, nofollow"); headers.set("referrer-policy", "no-referrer"); headers.set("cache-control", "no-store");
      return new Response(r.body, { status: r.status, headers });
    }
    if (url.pathname.startsWith("/api/")) {
      try { return await handleApi(request, env, url); }
      catch (e) { console.error(e); return json({ error: "伺服器發生錯誤" }, 500); }
    }
    return env.ASSETS.fetch(request);
  },
  // 每天由 Cloudflare 自動呼叫一次（時間設定在 wrangler.jsonc 的 triggers）。
  async scheduled(event, env, ctx) {
    if (!env.DB || !env.MEDIA) return;
    ctx.waitUntil((async () => {
      await ensureSchema(env);
      console.log("daily", JSON.stringify(await daily(env, new Date(event.scheduledTime))));
    })());
  },
};
