// 目前開啟的那本日記的狀態，以及幾個到處都會用到的小工具。
// S 是「現在打開的日記」：沒有打開任何日記時是 null。其他檔案只能讀它、改它裡面的欄位；要整個換掉時呼叫 setS。
import { computeLayout, signature, LAYOUT_VERSION } from "../layout.js";

export const MAX_TEXT = 2000;
export const MAX_UNDO = 20;
export let S = null; // 目前開啟的日記狀態；離開時設為 null

export function seedFromId(id) {
  let n = 0;
  for (let i = 0; i < id.length; i++) n = (Math.imul(n, 31) + id.charCodeAt(i)) >>> 0;
  return n % 100000;
}
export const seedOf = (p) => (p.layout && Number.isFinite(p.layout.seed) ? p.layout.seed : seedFromId(p.id));
// 內容變了就重排並記下結果；內容沒變時沿用存下來的版面。
export function relayout(p, seed) { p.layout = computeLayout(p, seed == null ? seedOf(p) : seed); }
export function ensureLayout(p) { if (!p.layout || p.layout.v !== LAYOUT_VERSION || p.layout.sig !== signature(p)) relayout(p); }
export function cur() { return S.pages[S.cur]; }
export function setS(v) { S = v; }
