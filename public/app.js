// Memosaic 前端入口：登入流程，以及在書櫃和日記之間切換。
import { showShelf as renderShelf } from "./js/shelf.js";
import { openBook, closeBook } from "./js/book.js";
import { showTrash } from "./js/trash.js";

const FIREBASE_VERSION = "12.19.0";
const $ = (id) => document.getElementById(id);
const views = ["view-loading", "view-setup", "view-login", "app"];
const show = (id) => views.forEach((v) => { $(v).hidden = v !== id; });
let me = null;

// 網址決定畫面：#/ 是書櫃，#/b/<id> 是某一本日記，後面加 /edit 直接進入編輯。
let routing = Promise.resolve();
function route() {
  routing = routing.then(async () => {
    if (!me) return;
    await closeBook();
    const m = /^#\/b\/([^/]+)(\/edit|\/p\/([^/]+))?$/.exec(location.hash);
    document.body.classList.toggle("in-book", !!m);
    // /edit 只用一次：進入後把網址改回一般的樣子，重新整理時才會回到閱讀模式。
    // /p/<頁面編號> 是從搜尋結果點進來：直接翻到那一頁。
    if (m && m[2]) history.replaceState(null, "", "#/b/" + m[1]);
    if (m) await openBook($("app"), m[1], m[2] === "/edit", m[3] || null);
    else if (location.hash === "#/trash") await showTrash($("app"));
    else await renderShelf($("app"), me);
    window.scrollTo(0, 0);
  }).catch(() => {});
}
window.addEventListener("hashchange", route);

async function api(path, options = {}) {
  const res = await fetch(path, { credentials: "same-origin", ...options });
  let data = null;
  try { data = await res.json(); } catch (e) {}
  return { ok: res.ok, status: res.status, data: data || {} };
}

function showShelf(user) {
  me = user;
  $("who-name").textContent = user.email;
  $("who").hidden = false;
  show("app");
  route();
}

function loginError(text) {
  const el = $("login-err");
  el.textContent = text;
  el.hidden = !text;
}

let fb = null;
async function loadFirebase(config) {
  if (fb) return fb;
  // 登入用的程式放了一份在自己的網站裡（public/vendor/firebase）。萬一載入失敗，才改從 Google 的網站載入同一個版本。
  let appMod, authMod;
  try {
    [appMod, authMod] = await Promise.all([import("/vendor/firebase/firebase-app.js"), import("/vendor/firebase/firebase-auth.js")]);
  } catch (e) {
    const base = "https://www.gstatic.com/firebasejs/" + FIREBASE_VERSION + "/";
    [appMod, authMod] = await Promise.all([import(base + "firebase-app.js"), import(base + "firebase-auth.js")]);
  }
  const app = appMod.initializeApp(config);
  fb = { auth: authMod.getAuth(app), mod: authMod };
  return fb;
}

// 把 Google 登入的結果換成 Memosaic 自己的登入狀態。
async function exchange(firebaseUser) {
  const idToken = await firebaseUser.getIdToken();
  const r = await api("/api/session", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken }),
  });
  try { await fb.mod.signOut(fb.auth); } catch (e) {}
  if (!r.ok) throw new Error(r.data.error || "登入失敗");
  return r.data.user;
}

async function start() {
  const who = await api("/api/me");
  const cfg = await api("/api/config");
  if (who.ok && who.data.user && cfg.ok && cfg.data.ready) { showShelf(who.data.user); return; }

  if (!cfg.ok || !cfg.data.ready) {
    const list = $("setup-list");
    list.textContent = "";
    (cfg.data.missing || ["無法讀取設定"]).forEach((m) => { const li = document.createElement("li"); li.textContent = m; list.appendChild(li); });
    show("view-setup");
    return;
  }

  show("view-login");
  const btn = $("login");

  // 從 Google 的頁面跳轉回來時，接續完成登入（手機上彈出視窗被擋時會走這條路）。
  try {
    const f = await loadFirebase(cfg.data.firebase);
    const back = await f.mod.getRedirectResult(f.auth);
    if (back && back.user) { showShelf(await exchange(back.user)); return; }
  } catch (e) {
    loginError(e.message || "登入失敗，請再試一次。");
  }

  btn.addEventListener("click", async () => {
    loginError("");
    btn.disabled = true;
    try {
      const f = await loadFirebase(cfg.data.firebase);
      const provider = new f.mod.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      let result;
      try {
        result = await f.mod.signInWithPopup(f.auth, provider);
      } catch (e) {
        const code = e && e.code ? e.code : "";
        if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
          await f.mod.signInWithRedirect(f.auth, provider);
          return;
        }
        if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") { btn.disabled = false; return; }
        throw e;
      }
      showShelf(await exchange(result.user));
    } catch (e) {
      loginError((e && e.message) || "登入失敗，請再試一次。");
      btn.disabled = false;
    }
  });
}

$("logout").addEventListener("click", async () => {
  await closeBook();
  await api("/api/logout", { method: "POST" });
  location.reload();
});

start().catch(() => {
  show("view-login");
  loginError("連不上伺服器，請確認網路後重新整理。");
});
