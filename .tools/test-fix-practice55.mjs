/* v55 の検証: くつろぎ・暗室・共通の同期（sync.js）
   1. ログインが切れていても、練習の「はじめる」・練習中のタッチ・終えたあとの記録では、ログイン画面を出さない。
      待機中にほかの所を押したときは、これまでどおり出してつなぎ直す
   2. ほかのタブでログインし直されたら、押さなくても同期する
   3. 1つのログイン画面で、足りない権限をまとめて頼む（NKSync.create の askScope・getToken の相乗り）
   4. 暗室: 古いバックアップから戻しても録音を消さない。記録が帰ってくれば聞ける。
      記録の無い録音は、選んだときだけ消せる
   使い方: node .tools/test-fix-practice55.mjs
          REVIEW_ROOT=/別の場所 node .tools/test-fix-practice55.mjs … その場所の版で試す（修正前との比べ用） */
import path from "node:path";
import { startServer, launch, newDevice, makeChecker, collectErrors, sleep, waitFor, ROOT } from "./lib/harness.mjs";
import { createFakeDrive } from "./lib/fake-drive.mjs";

const SERVE_ROOT = process.env.REVIEW_ROOT ? path.resolve(process.env.REVIEW_ROOT) : ROOT;
const { ok, done } = makeChecker("くつろぎ・暗室・同期 v55");
const srv = await startServer(SERVE_ROOT);
const browser = await launch();
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, timezoneId: "Asia/Tokyo", locale: "ja-JP" };
const STD = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.events";

async function section(name, fn) {
  console.log("\n" + name);
  try { await fn(); } catch (e) { ok(false, name + " の途中で止まった", String((e && e.message) || e).slice(0, 300)); }
}
/** つないだことのある端末。exp: ログインの残り（ミリ秒。負なら切れている） */
async function open(file, app, { exp = -1000, seed = {}, drive = null, ctx = null } = {}) {
  const c = ctx || await newDevice(browser, { drive, contextOptions: PHONE });
  await c.addInitScript(([app, exp, seed, STD]) => {
    if (localStorage.getItem("__seed_" + app)) return;
    localStorage.setItem("__seed_" + app, "1");
    localStorage.setItem("shared:gd:cid", "test-client");
    localStorage.setItem("shared:nksync:sync:" + app, new Date(Date.now() - 7200e3).toISOString());
    localStorage.setItem("shared:gd:token", JSON.stringify({ token: "fake." + btoa(STD), exp: Date.now() + exp, scope: STD }));
    for (const k in seed) localStorage.setItem(k, seed[k]);
  }, [app, exp, seed, STD]);
  const page = await c.newPage();
  const errs = collectErrors(page);
  await page.goto(srv.url + file);
  await sleep(1500);
  return { c, page, errs, asks: () => page.evaluate(() => (window.__fakeGisCalls || []).length) };
}
const expire = (page) => page.evaluate((STD) => {
  localStorage.setItem("shared:gd:token", JSON.stringify({ token: "x", exp: Date.now() - 1, scope: STD }));
  const D = Date.now; Date.now = () => D() + 61000;          // 「戻ってきたら取り込む」は1分に1回まで
  window.postMessage({ nkShown: true }, location.origin);
}, STD);
const jsErrs = (errs) => errs.filter((e) => /pageerror/.test(e));

const CFG = { "autogenic:cfg": JSON.stringify({ gateSeen: true, steps: { heavy: true }, hand: "R", pace: 1, bg: "", wake: true, advance: "touch" }) };

await section("1. 練習の「はじめる」・練習中・終えたあとに、ログイン画面を出さない", async () => {
  for (const [file, app, start, seed, idle] of [
    ["autogenic.html", "autogenic", "#startBtn", CFG, '[data-h="R"]'],
    ["image-streaming.html", "anshitsu", "#beginBtn", {}, '#lengthSeg .seg[data-d="3"]'],
  ]) {
    const P = await open(file, app, { seed });
    await P.page.locator(start).scrollIntoViewIfNeeded();
    await P.page.locator(start).tap(); await sleep(600);
    ok(await P.asks() === 0, app + ": ログインが切れていても「はじめる」では出さない", await P.asks());
    await P.page.touchscreen.tap(195, 200); await sleep(400);
    ok(await P.asks() === 0, app + ": 練習中に画面に触れても出さない", await P.asks());
    ok(!jsErrs(P.errs).length, app + ": エラーが無い", P.errs);
    await P.c.close();

    const Q = await open(file, app, { seed, exp: 3600e3 });
    await Q.page.locator(start).scrollIntoViewIfNeeded();
    await Q.page.locator(start).tap(); await sleep(600);
    await expire(Q.page); await sleep(300);
    await Q.page.touchscreen.tap(195, 200); await sleep(400);
    ok(await Q.asks() === 0, app + ": 練習中にログインが切れても、触って出ることはない", await Q.asks());
    await Q.c.close();

    const S = await open(file, app, { seed });
    await S.page.locator(idle).first().scrollIntoViewIfNeeded();
    await S.page.locator(idle).first().tap(); await sleep(600);
    ok(await S.asks() === 1, app + ": 待機中にほかの所を押したときは、これまでどおりつなぎ直す", await S.asks());
    await S.c.close();
  }
});

await section("1b. 暗室の終了画面でも出さず、閉じたあとに出す", async () => {
  const P = await open("image-streaming.html", "anshitsu");
  await P.page.locator("#beginBtn").scrollIntoViewIfNeeded(); await P.page.locator("#beginBtn").tap(); await sleep(500);
  await P.page.evaluate(() => document.getElementById("endBtn").click()); await sleep(500);
  await P.page.touchscreen.tap(195, 120); await sleep(400);
  ok(await P.asks() === 0, "終了画面で触れても出さない", await P.asks());
  await P.c.close();
});

await section("2. ほかのタブでログインし直されたら、押さなくても同期する", async () => {
  const drive = createFakeDrive();
  const P = await open("bgm.html", "bgm", { drive });
  const st = () => P.page.evaluate(() => localStorage.getItem("shared:nksync:sync:bgm"));
  const before = await st();
  const other = await P.c.newPage(); await other.goto(srv.url + "version.js");
  await other.evaluate((STD) => localStorage.setItem("shared:gd:token", JSON.stringify({ token: "fake." + btoa(STD), exp: Date.now() + 3500e3, scope: STD })), STD);
  const synced = await waitFor(async () => (await st()) !== before, { timeout: 9000 }).catch(() => false);
  ok(synced, "ほかのタブのログインで同期が動く");
  ok(await P.asks() === 0, "ログイン画面は出ない", await P.asks());
  await P.c.close();
});

await section("3. 1つのログイン画面で、足りない権限をまとめて頼む", async () => {
  const P = await open("bgm.html", "bgm");
  const TASKS = "https://www.googleapis.com/auth/tasks";
  const r = await P.page.evaluate(async (TASKS) => {
    const D = NKSync.drive, STD = D.STD_SCOPE;
    window.__fakeGisCalls = [];
    const a = D.getToken({ scope: STD, interactive: true, also: TASKS });
    const b = D.getToken({ scope: TASKS, interactive: true });      // 同じ「押した」の中の2つ目
    const ra = await a.then(() => "ok", (e) => e.message), rb = await b.then(() => "ok", (e) => e.message);
    return { n: window.__fakeGisCalls.length, scope: window.__fakeGisCalls[0].scope, ra, rb };
  }, TASKS);
  ok(r.n === 1 && r.scope.includes("auth/tasks") && r.ra === "ok" && r.rb === "ok", "画面は1つで、両方の権限が取れる", r);
  // タスクの権限だけ断られた
  const d = await P.page.evaluate(async (TASKS) => {
    const D = NKSync.drive, STD = D.STD_SCOPE;
    localStorage.removeItem("shared:gd:token"); window.__fakeGisCalls = [];
    const orig = google.accounts.oauth2.initTokenClient;
    google.accounts.oauth2.initTokenClient = (c) => ({ requestAccessToken: () => setTimeout(() => c.callback({ access_token: "fake.y", expires_in: 3599, scope: STD }), 10) });
    const a = D.getToken({ scope: STD, interactive: true, also: TASKS }), b = D.getToken({ scope: TASKS, interactive: true });
    const ra = await a.then(() => "ok", (e) => e.message), rb = await b.then(() => "ok", (e) => e.message);
    google.accounts.oauth2.initTokenClient = orig;
    return { ra, rb };
  }, TASKS);
  ok(d.ra === "ok" && /403/.test(d.rb), "片方だけ断られたら、Drive は通り、タスクだけ失敗にする", d);
  await P.c.close();
});

await section("4. 暗室: 古いバックアップから戻しても録音を消さない", async () => {
  const now = Date.now(), tOld = now - 40 * 864e5, tNew = now - 2 * 864e5;
  const rec = (t) => ({ ts: t, date: new Date(t + 9 * 3600e3).toISOString().slice(0, 10), sec: 600, scene: "海" });
  const P = await open("image-streaming.html", "anshitsu", { seed: { "image-streaming:v1": JSON.stringify([rec(tOld), rec(tNew)]), "image-streaming:audio": "1" } });
  const put = () => P.page.evaluate((ks) => new Promise((res, rej) => {
    const rq = indexedDB.open("image-streaming-audio");
    rq.onupgradeneeded = () => { for (const s of ["clips", "meta"]) if (!rq.result.objectStoreNames.contains(s)) rq.result.createObjectStore(s, { keyPath: "key" }); };
    rq.onsuccess = () => { const db = rq.result, tx = db.transaction(["clips", "meta"], "readwrite");
      ks.forEach((t) => { tx.objectStore("clips").put({ key: String(t), type: "audio/webm", parts: [new ArrayBuffer(16)] }); tx.objectStore("meta").put({ key: String(t), size: 1000, sec: 600, at: t }); });
      tx.oncomplete = () => { db.close(); res(); }; tx.onerror = () => rej(tx.error); };
  }), [tOld, tNew]);
  const keys = () => P.page.evaluate(() => new Promise((res) => { const rq = indexedDB.open("image-streaming-audio"); rq.onsuccess = () => { const q = rq.result.transaction("meta").objectStore("meta").getAllKeys(); q.onsuccess = () => { rq.result.close(); res(q.result); }; }; }));
  const store = () => P.page.evaluate(() => document.getElementById("recStore").textContent);
  await put(); await P.page.reload(); await sleep(1200);
  ok((await keys()).length === 2 && !/記録の無い/.test(await store()), "（前提）録音が2件。記録の無いものは無い", await store());
  // 30日前のバックアップから戻した（新しい記録は入っていない）
  await P.page.evaluate((h) => localStorage.setItem("image-streaming:v1", JSON.stringify(h)), [rec(tOld)]);
  await P.page.reload(); await sleep(1200);
  ok((await keys()).length === 2, "録音は2件とも残る", await keys());
  ok(/記録の無い録音だけ消す（1件/.test(await store()), "記録の無い録音として数を出す", await store());
  // やめれば残り、選べばそれだけ消える
  if (await P.page.locator("#recStray").count()) {
    await P.page.evaluate(() => { document.getElementById("recStray").click(); document.getElementById("recClearNo").click(); });
    ok((await keys()).length === 2, "「やめる」なら残る");
    await P.page.evaluate(() => { document.getElementById("recStray").click(); document.getElementById("recClearYes").click(); }); await sleep(300);
    const k = await keys();
    ok(k.length === 1 && k[0] === String(tOld), "選んで消すと、記録の無い1件だけ消える", k);
    ok(!/記録の無い/.test(await store()), "消したあとは出さない", await store());
  } else ok(false, "記録の無い録音だけ消すボタンがある");
  ok(!jsErrs(P.errs).length, "エラーが無い", P.errs);
  await P.c.close();
});

await section("4b. 同期で記録が帰ってきたら、録音とまた結びつく", async () => {
  const now = Date.now(), t = now - 2 * 864e5;
  const r = { ts: t, date: new Date(t + 9 * 3600e3).toISOString().slice(0, 10), sec: 600, scene: "海" };
  const drive = createFakeDrive();
  const A = await open("image-streaming.html", "anshitsu", { drive, exp: 3600e3, seed: { "image-streaming:v1": JSON.stringify([r]) } });
  await A.page.evaluate(() => window.postMessage({ nkSync: "now" }, location.origin));
  await sleep(2500);
  const B = await open("image-streaming.html", "anshitsu", { drive, exp: 3600e3, seed: { "image-streaming:audio": "1" } });
  await B.page.evaluate((t) => new Promise((res) => { const rq = indexedDB.open("image-streaming-audio");
    rq.onupgradeneeded = () => { for (const s of ["clips", "meta"]) if (!rq.result.objectStoreNames.contains(s)) rq.result.createObjectStore(s, { keyPath: "key" }); };
    rq.onsuccess = () => { const db = rq.result, tx = db.transaction(["clips", "meta"], "readwrite"); tx.objectStore("clips").put({ key: String(t), type: "audio/webm", parts: [new ArrayBuffer(16)] }); tx.objectStore("meta").put({ key: String(t), size: 1000, sec: 600, at: t }); tx.oncomplete = () => { db.close(); res(); }; }; }), t);
  await B.page.reload();
  const back = await waitFor(() => B.page.evaluate(() => (JSON.parse(localStorage.getItem("image-streaming:v1") || "[]") || []).length === 1), { timeout: 9000 }).catch(() => false);
  ok(back, "（前提）記録が同期で帰ってきた"); await sleep(400);
  const s = await B.page.evaluate(() => document.getElementById("recStore").textContent);
  ok(/1件/.test(s) && !/記録の無い/.test(s), "録音は残っていて、記録の無いものとして数えない", s);
  await A.c.close(); await B.c.close();
});

await browser.close(); await srv.close();
done();
