// 產生測試用的登入 cookie（跳過 Google 登入）。只在本機測試使用：密鑰和信箱都是測試專用的假值。
import { createSession } from "../../src/auth.js";
const [, , secret, email] = process.argv;
process.stdout.write(await createSession({ email, name: "Tester", uid: "test" }, secret));
