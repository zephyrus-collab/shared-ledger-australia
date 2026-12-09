import { test } from "node:test";
import assert from "node:assert/strict";
import {
  verifyFirebaseIdToken, isAllowed, createSession, readSession, bytesToB64url, _resetKeyCacheForTests, COOKIE_NAME,
} from "../src/auth.js";
import worker from "../src/worker.js";

const enc = new TextEncoder();
const PROJECT = "memosaic-test";
const SECRET = "x".repeat(40);
const ME = "owner@example.com";

async function makeKeys() {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { pair, jwk: { ...jwk, kid: "k1", alg: "RS256", use: "sig" } };
}
async function sign(pair, payload, header = { alg: "RS256", kid: "k1", typ: "JWT" }) {
  const h = bytesToB64url(enc.encode(JSON.stringify(header))), p = bytesToB64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, enc.encode(h + "." + p));
  return h + "." + p + "." + bytesToB64url(sig);
}
const fakeFetch = (jwk) => async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { "cache-control": "max-age=100" } });
const nowSec = () => Math.floor(Date.now() / 1000);
const goodPayload = (over = {}) => ({
  iss: "https://securetoken.google.com/" + PROJECT, aud: PROJECT, sub: "uid1", iat: nowSec() - 10, exp: nowSec() + 3600,
  auth_time: nowSec() - 10, email: ME, email_verified: true, name: "Owner", firebase: { sign_in_provider: "google.com" }, ...over,
});

test("接受正確的憑證", async () => {
  _resetKeyCacheForTests();
  const { pair, jwk } = await makeKeys();
  const p = await verifyFirebaseIdToken(await sign(pair, goodPayload()), PROJECT, { fetch: fakeFetch(jwk) });
  assert.equal(p.email, ME);
});

test("拒絕：別的專案、過期、被竄改、別人簽的、錯的演算法", async () => {
  _resetKeyCacheForTests();
  const { pair, jwk } = await makeKeys();
  const f = { fetch: fakeFetch(jwk) };
  await assert.rejects(verifyFirebaseIdToken(await sign(pair, goodPayload({ aud: "other" })), PROJECT, f));
  await assert.rejects(verifyFirebaseIdToken(await sign(pair, goodPayload({ iss: "https://securetoken.google.com/other" })), PROJECT, f));
  await assert.rejects(verifyFirebaseIdToken(await sign(pair, goodPayload({ exp: nowSec() - 4000 })), PROJECT, f));
  const t = await sign(pair, goodPayload());
  const parts = t.split(".");
  const forged = parts[0] + "." + bytesToB64url(enc.encode(JSON.stringify(goodPayload({ email: "evil@example.com" })))) + "." + parts[2];
  await assert.rejects(verifyFirebaseIdToken(forged, PROJECT, f));
  const other = await makeKeys();
  await assert.rejects(verifyFirebaseIdToken(await sign(other.pair, goodPayload()), PROJECT, f));
  await assert.rejects(verifyFirebaseIdToken(await sign(pair, goodPayload(), { alg: "none", kid: "k1" }), PROJECT, f));
  await assert.rejects(verifyFirebaseIdToken("abc", PROJECT, f));
  await assert.rejects(verifyFirebaseIdToken(t, "", f));
});

test("允許名單", () => {
  assert.equal(isAllowed(goodPayload(), ME), true);
  assert.equal(isAllowed(goodPayload({ email: "OWNER@example.com" }), " owner@example.com , b@example.com"), true);
  assert.equal(isAllowed(goodPayload({ email: "x@example.com" }), ME), false);
  assert.equal(isAllowed(goodPayload({ email_verified: false }), ME), false);
  assert.equal(isAllowed(goodPayload({ firebase: { sign_in_provider: "password" } }), ME), false);
  assert.equal(isAllowed(goodPayload(), ""), false);
});

test("登入 cookie：簽發、讀取、竄改、過期、移出名單", async () => {
  const v = await createSession({ email: ME, name: "Owner", uid: "u" }, SECRET);
  assert.equal((await readSession(v, SECRET, ME)).email, ME);
  assert.equal(await readSession(v + "x", SECRET, ME), null);
  assert.equal(await readSession(v, "y".repeat(40), ME), null);
  assert.equal(await readSession(v, SECRET, "someone@example.com"), null);
  assert.equal(await readSession(v, SECRET, ME, Date.now() + 31 * 86400000), null);
  const [body] = v.split(".");
  assert.equal(await readSession(body + ".", SECRET, ME), null);
  await assert.rejects(createSession({ email: ME }, "short"));
});

test("後端路由：設定、未登入、登入流程、來源檢查、登出", async () => {
  _resetKeyCacheForTests();
  const { pair, jwk } = await makeKeys();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fakeFetch(jwk);
  try {
    const env = { FIREBASE_API_KEY: "a", FIREBASE_AUTH_DOMAIN: "d", FIREBASE_PROJECT_ID: PROJECT, FIREBASE_APP_ID: "i",
      SESSION_SECRET: SECRET, ALLOWED_EMAILS: ME, DB: {}, MEDIA: {}, ASSETS: { fetch: async () => new Response("asset") } };
    const base = "https://memosaic.example";
    const call = (path, init) => worker.fetch(new Request(base + path, init), env);

    assert.equal(await (await call("/")).text(), "asset");
    assert.equal((await (await call("/api/config")).json()).ready, true);
    assert.equal((await (await worker.fetch(new Request(base + "/api/config"), { ...env, SESSION_SECRET: "" })).json()).ready, false);
    assert.equal((await call("/api/me")).status, 401);

    const post = (idToken, origin = base) => call("/api/session", { method: "POST",
      headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify({ idToken }) });
    const good = await sign(pair, goodPayload());
    assert.equal((await post(good, "https://evil.example")).status, 403);
    assert.equal((await post(good, null)).status, 403);
    assert.equal((await post("garbage")).status, 401);
    assert.equal((await post(await sign(pair, goodPayload({ email: "stranger@example.com" })))).status, 403);

    const ok = await post(good);
    assert.equal(ok.status, 200);
    const setCookie = ok.headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /Secure/); assert.match(setCookie, /SameSite=Lax/);
    const cookie = setCookie.split(";")[0];
    assert.ok(cookie.startsWith(COOKIE_NAME + "="));
    const me = await call("/api/me", { headers: { cookie } });
    assert.equal((await me.json()).user.email, ME);
    assert.equal((await worker.fetch(new Request(base + "/api/me", { headers: { cookie } }), { ...env, ALLOWED_EMAILS: "x@example.com" })).status, 401);

    assert.equal((await call("/api/logout", { method: "POST" })).status, 403);
    const out = await call("/api/logout", { method: "POST", headers: { origin: base } });
    assert.match(out.headers.get("set-cookie"), /Max-Age=0/);
    assert.equal((await call("/api/books")).status, 401);
    assert.equal((await call("/api/m/abc/d")).status, 401);
    assert.equal((await call("/api/books", { method: "POST", headers: { cookie }, body: "{}" })).status, 403);
  } finally { globalThis.fetch = realFetch; }
});
