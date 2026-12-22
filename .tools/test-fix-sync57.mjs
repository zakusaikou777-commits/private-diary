/* ============================================================
   2台がほとんど同時に Drive へ送ったとき（v57）
     node .tools/test-fix-sync57.mjs              … 全部（1分ほど。節ごとに並べて動かす）
     node .tools/test-fix-sync57.mjs a1 k1        … 名前に含む節だけ
     SYNC_ROOT=/別の場所 node .tools/test-fix-sync57.mjs … その場所の版で試す（修正前との比べ用）

   タスク・音・暗室・くつろぎは1つのファイル（nikki-apps-data.json）を分け合っていて、書くときは丸ごと書く。
   「書く直前の確認」を2台とも通ると、あとから書いた方だけが残り、先に書いた分は Drive から消える。
   a1 タスク どうし    a2 タスクと音（別のアプリでも起きる）    a3 音 どうし
   a4 電波の悪い端末が送っている間に、続けて2件足す（1件目は Drive から読み直して「同期済み」になっている）
   b1 くつろぎ・暗室の記録も、上書きされたら送り直す
   c1 ほかの端末で消したものは、これまでどおり消える    c2 長く使っていなかった端末は、消した記録が無くても消えたものとみなす
   k1 気になり帳: a4 と同じ場面でも消えない（v56 の直しで足りていることの確認）
   ============================================================ */
import path from "node:path";
import { ROOT, startServer, launch, newDevice, collectErrors, makeChecker, sleep, waitFor } from "./lib/harness.mjs";
import { createFakeDrive, setDriveClock } from "./lib/fake-drive.mjs";

const SERVE_ROOT = process.env.SYNC_ROOT ? path.resolve(process.env.SYNC_ROOT) : ROOT;
const ONLY = process.argv.slice(2);
const checker = makeChecker("test-fix-sync57");
const server = await startServer(SERVE_ROOT);
const BASE = server.url;
const browser = await launch();
const SCOPE = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/tasks";
const DAY = 24 * 3600e3;
setDriveClock(Date.now() - 600e3);

/* ── 道具 ─────────────────────────────────────────── */
const login = () => ({ "shared:gd:cid": "test-client",
  "shared:gd:token": JSON.stringify({ token: "fake." + Buffer.from(SCOPE).toString("base64"), exp: Date.now() + 3600e3, scope: SCOPE }) });
async function device(drive, values = {}) {
  const ctx = await newDevice(browser, { drive, contextOptions: { viewport: { width: 1200, height: 900 } } });
  await ctx.route(/\/__blank\.html$/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  const p = await ctx.newPage();
  await p.goto(BASE + "__blank.html");
  await p.evaluate((o) => { for (const k in o) localStorage.setItem(k, typeof o[k] === "string" ? o[k] : JSON.stringify(o[k])); }, { ...login(), ...values });
  await p.close();
  return ctx;
}
async function open(ctx, app) {
  const page = await ctx.newPage();
  page.errs = collectErrors(page);
  page.on("dialog", (d) => d.accept().catch(() => {}));
  await page.goto(BASE + app.file);
  await page.waitForSelector(app.sel, { timeout: 15000 });
  await app.sync(page);
  return page;
}
const ls = (page, k) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "null"), k);
const doc = (drive, name) => { const f = drive.byName(name)[0]; return f ? drive.json(f.id) : null; };
const until = async (fn, ms = 12000) => { try { await waitFor(fn, { timeout: ms }); return true; } catch (e) { return false; } };
const SHARED = "nikki-apps-data.json";
/** 「いますぐ同期」を押して、終わるまで待つ */
const syncNow = async (page) => {
  const busy = () => page.evaluate(() => /同期しています/.test(document.getElementById("syncMsg").textContent));
  await until(async () => !(await busy()));
  await page.evaluate(() => document.getElementById("bSyncNow").click());
  await sleep(60);
  await until(async () => !(await busy()));
};
const vid = (s) => (s + "___________").slice(0, 11);

const TASKS = { file: "tasks.html", sel: "#nt", sync: syncNow,
  add: async (p, t) => { await p.fill("#nt", t); await p.click("#bAdd"); },
  del: async (p, t) => {
    const id = (await ls(p, "tasks:v1")).items.find((x) => x.title === t).id;
    await p.evaluate((i) => document.querySelector('[data-del="' + i + '"]').click(), id);
  },
  local: async (p) => (((await ls(p, "tasks:v1")) || {}).items || []).map((x) => x.title),
  drive: (d) => { const o = doc(d, SHARED); return ((o && o.apps.tasks && o.apps.tasks.items) || []).map((x) => x.title); } };
const SOUND = { file: "bgm.html", sel: "#addUrl", sync: syncNow,
  add: (p, t) => p.evaluate(([v, n]) => {
    document.getElementById("addUrl").value = "https://www.youtube.com/watch?v=" + v;
    document.getElementById("addName").value = n;
    document.getElementById("bAdd").click();
  }, [vid(t), t]),
  local: async (p) => (((await ls(p, "bgm:v1")) || {}).items || []).map((x) => x.title),
  drive: (d) => { const o = doc(d, SHARED); return ((o && o.apps.bgm && o.apps.bgm.items) || []).map((x) => x.title); } };
/** 1分たってから画面に戻ったことにして、同期が終わるまで待つ */
const comeBack = async (p) => { await p.evaluate(() => { const o = Date.now; Date.now = () => o() + 65000; window.dispatchEvent(new Event("focus")); }); await sleep(1500); };
const NOTES = { file: "kininari.html", sel: ".capture-input", sync: comeBack,
  add: async (p, t) => { await p.fill(".capture-input", t); await p.press(".capture-input", "Enter"); },
  local: async (p) => (((await ls(p, "kininari:data:v2")) || {}).memos || []).map((x) => x.title),
  drive: (d) => ((doc(d, "kininari-data.json") || {}).memos || []).map((x) => x.title) };
const NOTE_LS = { "kininari:gd:linked": "1", "kininari:note:view": "\"card\"", "kininari:note:viewV45": "1", "kininari:sort": "manual", "kininari:data:v2": { memos: [], notebooks: [] } };

const ctxOf = (route) => route.request().frame().page().context();
const isWrite = (route) => route.request().method() === "PATCH" && route.request().url().includes("/upload/");
/** 2台とも「書く直前の確認」を通り抜けてから、first → second の順に続けて書かせる */
function collide(drive, first, second) {
  const real = drive.handle, got = new Map();
  const st = { done: false };
  drive.handle = async (route) => {
    if (st.done || !isWrite(route)) return real(route);
    const c = ctxOf(route);
    if (got.has(c)) return real(route);
    let free; const wait = new Promise((r) => { free = r; });
    got.set(c, free);
    if (got.size === 2) { st.done = true; got.get(first)(); }
    await wait;
    const r = await real(route);
    if (c === first) got.get(second)();
    return r;
  };
  return st;
}
/** who の次の書き込みを、release() まで届かせない（電波が悪く、送るのに時間がかかっている） */
function slowUpload(drive, who) {
  const real = drive.handle, st = { waiting: false };
  let free; const wait = new Promise((r) => { free = r; });
  st.release = async () => { free(); await until(() => st.landed); };
  drive.handle = async (route) => {
    if (!st.waiting && isWrite(route) && ctxOf(route) === who) { st.waiting = true; await wait; const r = await real(route); st.landed = true; return r; }
    return real(route);
  };
  return st;
}
const has = (list, ...t) => t.every((x) => list.includes(x));
const sections = [];
const section = (name, fn) => { if (!ONLY.length || ONLY.some((o) => name.includes(o))) sections.push([name, fn]); };

/* ── a 上書きされても消えない ───────────────────────── */
async function race(ok, appA, appB) {
  const drive = createFakeDrive();
  const c1 = await device(drive), A = await open(c1, appA);
  await appA.add(A, "original01"); await appA.sync(A);
  const c2 = await device(drive), B = await open(c2, appB);
  const st = collide(drive, c1, c2);
  await Promise.all([appA.add(A, "fromAAAA01"), appB.add(B, "fromBBBB01")]);
  ok(await until(() => st.done), "2台の書き込みが重なった");
  await until(() => appB.drive(drive).includes("fromBBBB01"));
  ok(!appA.drive(drive).includes("fromAAAA01"), "先に書いた分は、Drive から消えている（ここまでは避けられない）", appA.drive(drive));
  for (let i = 0; i < 2; i++) { await appA.sync(A); await appB.sync(B); }
  const a = await appA.local(A), b = await appB.local(B);
  ok(has(a, "original01", "fromAAAA01"), "先に書いた端末から、足したものが消えない", a);
  ok(has(b, "fromBBBB01"), "あとから書いた端末の分も残る", b);
  ok(has(appA.drive(drive), "original01", "fromAAAA01") && has(appB.drive(drive), "fromBBBB01"), "次の同期で、Drive に両方がそろう", [appA.drive(drive), appB.drive(drive)]);
  ok(!A.errs.length && !B.errs.length, "エラーなし", [A.errs, B.errs]);
  return { A, B, c1, c2, drive };
}
section("a1 タスクを2台で同時に足す", async (ok) => {
  const { A, B, c1, c2 } = await race(ok, TASKS, TASKS);
  ok(has(await TASKS.local(B), "fromAAAA01") && (await TASKS.local(A)).length === 3, "2台とも同じ3件になる（二重にならない）", [await TASKS.local(A), await TASKS.local(B)]);
  await c1.close(); await c2.close();
});
section("a2 片方はタスク、もう片方は音を同時に足す", async (ok) => {
  const { c1, c2 } = await race(ok, TASKS, SOUND);
  await c1.close(); await c2.close();
});
section("a3 音を2台で同時に足す", async (ok) => {
  const { A, B, c1, c2 } = await race(ok, SOUND, SOUND);
  ok((await SOUND.local(A)).length === 3 && (await SOUND.local(B)).length === 3, "2台とも同じ3件になる", [await SOUND.local(A), await SOUND.local(B)]);
  await c1.close(); await c2.close();
});
async function slow(ok, app, appB, values = {}) {
  const drive = createFakeDrive();
  const c1 = await device(drive, values), A = await open(c1, app);
  await app.add(A, "original01"); await until(() => app.drive(drive).includes("original01")); await sleep(300);
  const c2 = await device(drive, values), B = await open(c2, appB);
  const st = slowUpload(drive, c2);
  await appB.add(B, "fromBBBB01");
  ok(await until(() => st.waiting), "もう1台が送り始めた（まだ届いていない）");
  await app.add(A, "firstAAA01"); await until(() => app.drive(drive).includes("firstAAA01")); await sleep(300);
  if (app === NOTES) { await comeBack(A); }
  await app.add(A, "secondAA01"); await until(() => app.drive(drive).includes("secondAA01")); await sleep(300);
  ok(has(app.drive(drive), "firstAAA01", "secondAA01"), "その間に足した2件は、いったん Drive に載った", app.drive(drive));
  await st.release();
  ok(!app.drive(drive).includes("firstAAA01"), "遅れて届いた書き込みが、それを上書きした", app.drive(drive));
  await sleep(500);
  for (let i = 0; i < 2; i++) { await app.sync(A); await appB.sync(B); }
  await until(() => has(app.drive(drive), "original01", "firstAAA01", "secondAA01"), 6000);
  const a = await app.local(A);
  ok(has(a, "original01", "firstAAA01", "secondAA01"), "足した2件とも、端末から消えない", a);
  ok(has(app.drive(drive), "original01", "firstAAA01", "secondAA01") && has(appB.drive(drive), "fromBBBB01"), "Drive にも全部そろう", [app.drive(drive), appB.drive(drive)]);
  ok(!A.errs.length && !B.errs.length, "エラーなし", [A.errs, B.errs]);
  return { A, B, c1, c2, drive };
}
section("a4 電波の悪い端末が送っている間に、タスクを続けて2件足す", async (ok) => {
  const { c1, c2 } = await slow(ok, TASKS, SOUND);
  await c1.close(); await c2.close();
});

/* ── b 記録 ─────────────────────────────────────── */
section("b1 くつろぎ・暗室の記録も、上書きされたら送り直す", async (ok) => {
  for (const [file, app, key, sel] of [["autogenic.html", "autogenic", "autogenic:v1", "#bSync"], ["image-streaming.html", "anshitsu", "image-streaming:v1", "#bSync"]]) {
    const drive = createFakeDrive(), t = Date.now() - 2 * DAY, day = new Date(t).toISOString().slice(0, 10);
    const rec = (ts, sec) => ({ ts, date: day, sec, steps: ["1"], level: 2, odd: false, scene: "", note: "" });
    const c1 = await device(drive, { [key]: [rec(t, 300)] });
    const page = await c1.newPage();
    page.errs = collectErrors(page);
    await page.goto(BASE + file);
    const secs = () => { const o = doc(drive, SHARED); return ((o && o.apps[app] && o.apps[app].history) || []).map((x) => x.sec); };
    ok(await until(() => secs().includes(300)), app + ": 記録が Drive に載る", secs());
    const f = drive.byName(SHARED)[0], old = drive.json(f.id);
    old.apps[app].history = [];                   // ほかの端末が、この記録を知らないまま書いた
    await sleep(500);
    drive.write(f.id, old);
    await page.close();
    const again = await c1.newPage();
    await again.goto(BASE + file);
    ok(await until(() => secs().includes(300)), app + ": 次に開いたときに送り直す", secs());
    ok(((await ls(again, key)) || []).length === 1, app + ": 端末の記録も消えない");
    await c1.close();
  }
});

/* ── c 消したものは戻らない ─────────────────────────── */
const old = (id, title, at) => ({ id, title, note: "", date: "", time: "", rep: "", done: false, doneAt: 0, gcalEventId: "", createdAt: at, updatedAt: at, synced: 1 });
section("c1 ほかの端末で消したタスクは、これまでどおり消える", async (ok) => {
  const drive = createFakeDrive();
  const c1 = await device(drive), A = await open(c1, TASKS);
  await TASKS.add(A, "keepkeep01"); await TASKS.add(A, "erase00001"); await TASKS.sync(A);
  const c2 = await device(drive), B = await open(c2, TASKS);
  ok(has(await TASKS.local(B), "keepkeep01", "erase00001"), "準備: 2台に2件ずつ");
  await TASKS.del(A, "erase00001"); await TASKS.sync(A); await TASKS.sync(B); await TASKS.sync(A);
  const r = [await TASKS.local(A), await TASKS.local(B), TASKS.drive(drive)];
  ok(r.every((l) => l.length === 1 && l[0] === "keepkeep01"), "消した端末・もう1台・Drive のどれにも残らない", r);
  // 消した記録ごと上書きされても、消した端末が覚えている
  const f = drive.byName(SHARED)[0], back = drive.json(f.id);
  const gone = (await ls(B, "tasks:v1")).deleted[0];
  ok(!!gone, "消した記録は、もう1台にも伝わっている", gone);
  back.apps.tasks.deleted = []; back.apps.tasks.items.push({ ...old(gone.id, "erase00001", gone.at - 1000) });
  drive.write(f.id, back);
  await TASKS.sync(A); await TASKS.sync(B);
  ok(!TASKS.drive(drive).includes("erase00001") && !(await TASKS.local(B)).includes("erase00001"), "消す前の内容で上書きされても、戻ってこない", TASKS.drive(drive));
  await c1.close(); await c2.close();
});
section("c2 長く使っていなかった端末・初めての相手の決まり（混ぜ方だけ）", async (ok) => {
  const ctx = await device(createFakeDrive()), p = await ctx.newPage();
  await p.goto(BASE + "__blank.html");
  await p.addScriptTag({ url: BASE + "sync.js" });
  const r = await p.evaluate((DAY) => {
    const now = Date.now(), it = (id, at, x) => ({ id, updatedAt: at, synced: 1, ...x });
    const L = [it("rolled", now - 5000), it("dead", now - 5000), it("edited", now - 1000), { id: "new", updatedAt: now - 9000 }];
    const tombs = [{ id: "dead", at: now - 3000 }, { id: "edited", at: now - 3000 }];
    const ids = (ago) => NKSync.mergeById(L, [], ago === null ? 0 : now - ago * DAY, tombs).map((o) => o.id).sort().join();
    return { recent: ids(1), d79: ids(79), d81: ids(81), d200: ids(200), none: ids(null) };
  }, DAY);
  ok(r.recent === "edited,new,rolled" && r.d79 === r.recent, "80日以内に同期していれば、消した記録の無いものは残す", r);
  ok(r.d81 === "edited,new" && r.d200 === r.d81, "それより前なら、消した記録がもう片付いているので、これまでどおり消えたものとみなす", r);
  ok(r.none === "edited,new", "最後の同期が分からないときも、これまでどおり", r);
  await ctx.close();
});

/* ── k 気になり帳 ───────────────────────────────── */
section("k1 気になり帳: 電波の悪い端末が送っている間に、続けて2件足す", async (ok) => {
  const { c1, c2 } = await slow(ok, NOTES, NOTES, NOTE_LS);
  await c1.close(); await c2.close();
});
/* 節どうしは端末も Drive も別なので、並べて動かす。結果は節ごとにまとめて出す */
await Promise.all(sections.map(async ([name, fn]) => {
  const out = [];
  const ok = (cond, label, extra) => { out.push([cond, label, extra]); return !!cond; };
  try { await fn(ok); } catch (e) { ok(false, "途中で止まった", String(e && e.stack || e).split("\n").slice(0, 3).join(" | ")); }
  console.log("\n■ " + name);
  out.forEach((a) => checker.ok(...a));
}));
await browser.close();
await server.close();
checker.done();
