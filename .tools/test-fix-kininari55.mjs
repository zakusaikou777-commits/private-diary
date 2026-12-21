/* ============================================================
   気になり帳（kininari.html）: v55 で直したところの確認
     node .tools/test-fix-kininari55.mjs              … 全部
     node .tools/test-fix-kininari55.mjs a1 c1        … 名前に含む節だけ
     KN_ROOT=/別の場所 node .tools/test-fix-kininari55.mjs … その場所の版で試す（修正前との比べ用）

   a1〜a7 送り残し: すぐ閉じた・電波が無い・ログイン切れ・送っている間に書いた・自動同期OFF・リンクからの取り込み・
          入口の☁。何も変えていないときは Drive に書かない
   b1 バックアップからの復元が、ほかの端末の内容で取り消されない（同じ内容のものは更新時刻を進めない）
   c1 親の無いフォルダ・輪になったフォルダも出る（同期では書き換えない。動かす・消すができる）
   d1 透明な画像が黒くならない    d2 Excel の表は文字（表）として貼る
   e1 スマホで書き足しても、PC で下の画像に隠れない（元に戻しても）
   f1 カレンダー: 時刻⇔終日の更新・日付を消したあとの解除・メモを消したとき
   g1 Android の通知（Service Worker から出す）    h1 AIで整理    i1 日付の打ち直し    j1 検索
   ============================================================ */
import path from "node:path";
import { ROOT, startServer, launch, newDevice, collectErrors, makeChecker, sleep, waitFor } from "./lib/harness.mjs";
import { createFakeDrive } from "./lib/fake-drive.mjs";

const SERVE_ROOT = process.env.KN_ROOT ? path.resolve(process.env.KN_ROOT) : ROOT;
const ONLY = process.argv.slice(2);
const { ok, done } = makeChecker("test-fix-kininari55");
const DATA_KEY = "kininari:data:v2";
const FILE_NAME = "kininari-data.json";
const GD_SCOPE = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.events";
const server = await startServer(SERVE_ROOT);
const BASE = server.url;
const browser = await launch();
const PC = { viewport: { width: 1400, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

/* ── 道具 ─────────────────────────────────────────── */
let clock = Date.now() - 48 * 3600 * 1000;
function memo(id, title, extra = {}) {
  clock += 60000;
  return { id, title, body: "", category: "メモ", tags: [], links: [], notebookId: null, date: null, time: null,
    remind: null, srs: null, attachments: [], done: false, pinned: false, createdAt: clock, updatedAt: clock, ...extra };
}
const folder = (id, name, extra = {}) => { clock += 1000; return { id, name, color: "#3E6CA3", parentId: null, pinned: false, createdAt: clock, updatedAt: clock, ...extra }; };
const file = (memos, notebooks = []) => ({ app: "kininari", memos, notebooks, files: [], attExternal: 1, deleted: [] });
const tokenLS = (expMs = 3600 * 1000) => ({ "shared:gd:token": JSON.stringify({ token: "fake." + Buffer.from(GD_SCOPE).toString("base64"), exp: Date.now() + expMs, scope: GD_SCOPE }) });
const linked = () => ({ ...tokenLS(), "kininari:gd:linked": "1" });
const CARD = { "kininari:note:view": "\"card\"", "kininari:note:viewV45": "1" };
const NOTE = { "kininari:note:view": "\"note\"", "kininari:note:viewV45": "1" };
const data = (memos, notebooks = []) => ({ [DATA_KEY]: { memos, notebooks } });
async function device(values, { drive = null, contextOptions = PC, onExternal = null, serviceWorkers = "block" } = {}) {
  const ctx = await newDevice(browser, { drive, contextOptions, onExternal, serviceWorkers });
  await ctx.route(/\/__blank\.html$/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  const p = await ctx.newPage();
  await p.goto(BASE + "__blank.html");
  await p.evaluate((o) => { for (const k in o) localStorage.setItem(k, typeof o[k] === "string" ? o[k] : JSON.stringify(o[k])); }, values);
  await p.close();
  return ctx;
}
async function open(ctx, sel = ".capture-input", url = "kininari.html") {
  const page = await ctx.newPage();
  page.errs = collectErrors(page);
  page.dialogs = [];
  page.no = null;   // この言葉のある確認には「キャンセル」と答える
  page.on("dialog", (d) => { page.dialogs.push(d.message()); (page.no && page.no.test(d.message()) ? d.dismiss() : d.accept()).catch(() => {}); });
  await page.goto(BASE + url);
  await page.waitForSelector(sel, { timeout: 15000 });
  return page;
}
async function addMemo(page, title) {
  await page.fill(".capture-input", title);
  await page.press(".capture-input", "Enter");
}
const local = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), DATA_KEY);
const driveObj = (drive) => { const f = drive.byName(FILE_NAME)[0]; return f ? drive.json(f.id) : { memos: [] }; };
const driveTitles = (drive) => driveObj(drive).memos.map((m) => m.title);
const until = async (fn, ms = 10000) => { try { await waitFor(fn, { timeout: ms }); return true; } catch (e) { return false; } };
const onDrive = (drive, title, ms) => until(() => driveTitles(drive).includes(title), ms);
const writes = (drive) => drive.log.filter((r) => r.method !== "GET" && r.path.startsWith("/upload/")).length;
const tip = (page) => page.getAttribute('button[aria-label="端末間でデータを引き継ぐ"]', "title");
const gisCalls = (page) => page.evaluate(() => (window.__fakeGisCalls || []).length);
const expire = (page) => page.evaluate(() => { const o = JSON.parse(localStorage.getItem("shared:gd:token")); o.exp = Date.now() - 1000; localStorage.setItem("shared:gd:token", JSON.stringify(o)); });
/** 1分たってから画面に戻ったことにする */
const comeBack = (page) => page.evaluate(() => { const o = Date.now; Date.now = () => o() + 65000; window.dispatchEvent(new Event("focus")); });
const paste = (page, o) => page.evaluate(async ({ html, plain, w, h, clear }) => {
  const dt = new DataTransfer();
  if (plain) dt.setData("text/plain", plain);
  if (html) dt.setData("text/html", html);
  if (w) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const g = c.getContext("2d");
    if (!clear) { g.fillStyle = "#3a7"; g.fillRect(0, 0, w, h); }
    g.fillStyle = "#000"; g.fillRect(w / 2, h / 2, 40, 40);
    dt.items.add(new File([await new Promise((r) => c.toBlob(r, "image/png"))], "image.png", { type: "image/png" }));
  }
  const a = document.activeElement;
  a.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
}, o);
async function section(name, fn) {
  if (ONLY.length && !ONLY.some((o) => name.includes(o))) return;
  console.log("\n■ " + name);
  try { await fn(); } catch (e) { ok(false, name + " が途中で止まった", String(e && e.stack || e).split("\n").slice(0, 3).join(" | ")); }
}

/* ── a 送り残し ─────────────────────────────────────── */
await section("a1 書いてすぐ閉じた分は、次に開いたときに送る（何も変えていなければ書かない）", async () => {
  const drive = createFakeDrive();
  drive.put(FILE_NAME, file([memo("p1", "もとからあるメモ", { synced: 1 })]));
  const ctx = await device({ ...linked(), ...CARD }, { drive });
  let page = await open(ctx);
  await until(async () => (await local(page)).memos.some((m) => m.id === "p1"));
  await sleep(1500);
  ok(writes(drive) === 0, "開いて取り込んだだけなら、Drive に書かない", writes(drive));
  // 送る前に閉じる（通信も止めておき、閉じるときの送信も届かなかったことにする）
  drive.hang(() => true);
  await addMemo(page, "書いてすぐ閉じた");
  await sleep(500);
  await page.close();
  drive.hang(null);
  ok(!driveTitles(drive).includes("書いてすぐ閉じた"), "閉じた時点では、まだ Drive に無い");
  page = await open(ctx);
  ok(await onDrive(drive, "書いてすぐ閉じた"), "次に開いたとき、何も書かなくても送る");
  ok(await until(async () => (await tip(page)) === "同期しました"), "送り終えたら「同期しました」", await tip(page));
  await page.close();
  const n = writes(drive), at = drive.byName(FILE_NAME)[0].modifiedTime;
  page = await open(ctx);
  await sleep(2500);
  await comeBack(page);
  await sleep(1500);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await sleep(3000);
  ok(writes(drive) === n && drive.byName(FILE_NAME)[0].modifiedTime === at, "開く・戻る・電波が戻るだけでは、Drive に書かない", [n, writes(drive)]);
  // 前の版から替えた直後（印が無い）は、見比べるだけで、同じなら書かない
  await page.evaluate(() => localStorage.removeItem("kininari:gd:unsent"));
  await page.close();
  page = await open(ctx);
  await sleep(2500);
  ok(writes(drive) === n, "印の無い（前の版から替えた）端末でも、同じ内容なら書かない", [n, writes(drive)]);
  // 画面を離れるときは、3秒を待たずに送りはじめる
  await addMemo(page, "離れる直前に書いた");
  await sleep(300);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { get: () => "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  });
  ok(await onDrive(drive, "離れる直前に書いた", 1800), "画面が隠れたら、待たずに送る");
  ok(page.errs.length === 0, "a1: エラーなし", page.errs);
  await ctx.close();
});

await section("a2 電波の無い所で書いた分は、電波が戻ったら送る", async () => {
  const drive = createFakeDrive();
  drive.put(FILE_NAME, file([memo("p1", "もとからあるメモ", { synced: 1 })]));
  const ctx = await device({ ...linked(), ...CARD }, { drive });
  const page = await open(ctx);
  await until(async () => (await tip(page)) === "同期しました");
  await sleep(500);
  let off = true;
  await ctx.route("https://www.googleapis.com/**", (r) => off ? r.abort("internetdisconnected") : r.fallback());
  await ctx.setOffline(true);
  await addMemo(page, "電波の無い所で書いた");
  await sleep(300);
  ok(/まだDriveに送っていない変更があります/.test(await tip(page)), "書いた直後から「まだ送っていない」と出る", await tip(page));
  await until(async () => /ネットワーク/.test(await tip(page)));
  ok(/まだDriveに送っていない変更があります/.test(await tip(page)), "送れなかったあとも「まだ送っていない」と出る", await tip(page));
  off = false;
  await ctx.setOffline(false);
  ok(await onDrive(drive, "電波の無い所で書いた"), "電波が戻ったら、何も書かなくても送る");
  ok(await until(async () => (await tip(page)) === "同期しました"), "送り終えたら「同期しました」", await tip(page));
  await ctx.close();
});

await section("a3 ログインが切れている間に書いた分は、つなぎ直したら送る", async () => {
  const drive = createFakeDrive();
  drive.put(FILE_NAME, file([memo("p1", "もとからあるメモ", { synced: 1 })]));
  const ctx = await device({ ...linked(), ...CARD }, { drive });
  let page = await open(ctx);
  await until(async () => (await tip(page)) === "同期しました");
  await sleep(500);
  await expire(page);
  await addMemo(page, "切れている間に書いた");
  await until(async () => /ログインが切れています/.test(await tip(page)));
  await page.close();
  page = await open(ctx);
  await until(async () => /ログインが切れています/.test(await tip(page)));
  ok(/まだDriveに送っていない変更があります。.*ログインが切れています/.test(await tip(page)), "開き直しても「まだ送っていない」と「切れています」が出る", await tip(page));
  ok((await gisCalls(page)) === 0, "押すまでは、ログイン画面を出さない");
  // ほかのタブ（ほかのアプリ）でログインし直した
  const other = await ctx.newPage();
  await other.goto(BASE + "__blank.html");
  await other.evaluate((v) => localStorage.setItem("shared:gd:token", v), tokenLS()["shared:gd:token"]);
  ok(await onDrive(drive, "切れている間に書いた"), "ほかのタブでログインし直したら、続けて送る");
  ok((await gisCalls(page)) === 0, "そのとき、ログイン画面は出さない");
  await ctx.close();
});

await section("a4 送っている間に書いた分は、送り残しとして残る", async () => {
  const drive = createFakeDrive();
  drive.put(FILE_NAME, file([memo("p1", "もとからあるメモ", { synced: 1 })]));
  const ctx = await device({ ...linked(), ...CARD }, { drive });
  let page = await open(ctx);
  await until(async () => (await tip(page)) === "同期しました");
  await sleep(500);
  // 送信（PATCH）の返事を遅らせ、その間に書いて、送り終えてから次の送信の前に閉じる
  let hold = null;
  await ctx.route("https://www.googleapis.com/upload/**", async (r) => { if (hold === null) await new Promise((res) => { hold = res; }); return r.fallback(); });
  await addMemo(page, "先に書いた");
  await until(() => !!hold);
  await addMemo(page, "送っている間に書いた");
  hold();
  await onDrive(drive, "先に書いた");
  await sleep(300);
  drive.hang(() => true);
  ok((await tip(page)) !== "同期しました", "送り終えても、あとから書いた分があるので「同期しました」と言わない", await tip(page));
  await page.close();
  drive.hang(null);
  ok(!driveTitles(drive).includes("送っている間に書いた"), "（閉じた時点では、まだ Drive に無い）");
  page = await open(ctx);
  ok(await onDrive(drive, "送っている間に書いた"), "開き直したら送る");
  await ctx.close();
});

await section("a5 自動同期がOFFのとき・リンクからの取り込み", async () => {
  const drive = createFakeDrive();
  drive.put(FILE_NAME, file([memo("p1", "もとからあるメモ", { synced: 1 })]));
  const ctx = await device({ ...linked(), ...CARD }, { drive });
  let page = await open(ctx);
  await until(async () => (await tip(page)) === "同期しました");
  await page.close();
  // リンク（ブックマークレット・拡張）から足して、送る前にタブが閉じた
  drive.hang(() => true);
  page = await open(ctx, ".capture-input", "kininari.html?x=1#knadd=" + encodeURIComponent(JSON.stringify({ t: "切り取った記事", u: "https://example.com/a" })));
  ok(await until(async () => (await local(page)).memos.some((m) => m.title === "切り取った記事")), "リンクからメモが入る");
  await page.close();
  drive.hang(null);
  page = await open(ctx);
  ok(await onDrive(drive, "切り取った記事"), "送る前に閉じた分も、次に開いたときに送る");
  await until(async () => (await tip(page)) === "同期しました");
  await sleep(500);
  await page.evaluate(() => localStorage.setItem("shared:nksync:auto", "0"));
  await page.reload();
  await page.waitForSelector(".capture-input");
  await addMemo(page, "OFFの間に書いた");
  await sleep(4000);
  ok(!driveTitles(drive).includes("OFFの間に書いた"), "OFFなら自動では送らない");
  ok(/まだDriveに送っていない変更があります。自動同期がOFFです/.test(await tip(page)), "「まだ送っていない」「OFF」と出る", await tip(page));
  await ctx.close();
});

await section("a6 入口の☁: 送り残しがあれば「同期しました」と言わない・全部同期で送る", async () => {
  const drive = createFakeDrive();
  drive.put(FILE_NAME, file([memo("p1", "もとからあるメモ", { synced: 1 })]));
  const ctx = await device({ ...linked(), ...CARD, "shared:nksync:auto": "0", ...data([memo("k1", "OFFの間のメモ")]) }, { drive });
  await ctx.addInitScript(() => {
    if (window.top !== window) return;
    window.__st = [];
    window.addEventListener("message", (e) => { const s = e.data && e.data.nkSyncStatus; if (s && s.app === "kininari") window.__st.push(s); });
  });
  const page = await ctx.newPage();
  await page.goto(BASE + "index.html");
  await page.click('.apptab[data-app="kininari"]');
  const last = () => page.evaluate(() => window.__st[window.__st.length - 1]);
  await until(async () => !!(await last()));
  await sleep(500);
  const s = await last();
  ok(s.phase !== "ok" && /まだDriveに送っていない変更があります/.test(s.msg || ""), "自動同期がOFFで送り残しがあると、入口に知らせる", s);
  await page.click("#knBackupBtn");
  await page.click("#knSyncAll");
  ok(await onDrive(drive, "OFFの間のメモ", 20000), "「今すぐ全部同期」で送る");
  ok(await until(async () => (await last()).phase === "ok"), "送り終えたら ok", await last());
  await sleep(500);
  ok((await last()).phase === "ok" && !(await last()).msg, "そのあとも ok のまま", await last());
  await ctx.close();
});

await section("a7 この端末のほうに、Drive に無い変更があるときだけ送る（同じ同期を2つのタブで）", async () => {
  const drive = createFakeDrive();
  drive.put(FILE_NAME, file([memo("p1", "もとからあるメモ", { synced: 1 })]));
  const ctx = await device({ ...linked(), ...CARD }, { drive });
  const a = await open(ctx), b = await open(ctx);
  await until(async () => (await tip(b)) === "同期しました");
  await sleep(500);
  const n = writes(drive);
  await addMemo(a, "タブAで書いた");
  ok(await onDrive(drive, "タブAで書いた"), "タブAで書いた分が Drive に載る");
  await sleep(3500);
  ok(writes(drive) === n + 1, "もう1つのタブが同じ内容を送り直さない", writes(drive) - n);
  ok(await until(async () => (await tip(b)) === "同期しました"), "もう1つのタブにも、送り残しは残らない", await tip(b));
  await ctx.close();
});

/* ── b バックアップからの復元 ──────────────────────────── */
await section("b1 復元した内容が、ほかの端末の内容で取り消されない", async () => {
  const drive = createFakeDrive();
  const same = memo("s1", "変えていないメモ", { body: "<div>そのまま</div>", synced: 1 });
  const srs = { b: 2, d: Date.now() + 5 * 86400000, rv: 3, st: 1, iv: 0 };   // 復習の進み具合
  drive.put(FILE_NAME, file([memo("r1", "レシピ", { body: "<div>大事な長い本文</div>", srs, synced: 1 }), same, memo("o1", "並びだけ替えた", { synced: 1, ord: 5, ordAt: 1000 })],
    [folder("f1", "料理", { synced: 1 })]));
  const A = await device({ ...linked(), ...CARD }, { drive }), B = await device({ ...linked(), ...CARD }, { drive });
  const a = await open(A);
  await until(async () => (await local(a)).memos.some((m) => m.id === "r1"));
  await sleep(500);
  const bk = JSON.stringify({ app: "kininari", ...(await local(a)), files: [], deleted: [] });
  // 本文を間違えて上書きし、並びとフォルダの名前も変えて同期 → もう1台にも届く
  await a.evaluate((k) => {
    const o = JSON.parse(localStorage.getItem(k)), now = Date.now();
    const r = o.memos.find((m) => m.id === "r1");
    Object.assign(r, { body: "<div>間違えて上書き</div>", srs: { ...r.srs, b: 0, rv: 9 }, updatedAt: now });
    Object.assign(o.memos.find((m) => m.id === "o1"), { ord: 99, ordAt: now });
    Object.assign(o.notebooks[0], { name: "間違えた名前", updatedAt: now });
    o.memos.push({ ...r, id: "x1", title: "この端末だけのメモ", synced: undefined });
    localStorage.setItem(k, JSON.stringify(o));
  }, DATA_KEY);
  await a.reload();
  await a.waitForSelector(".capture-input");
  await addMemo(a, "きっかけ");
  await onDrive(drive, "きっかけ");
  const b = await open(B);
  ok(await until(async () => (await local(b)).memos.some((m) => m.body.includes("間違えて上書き"))), "（もう1台にも、間違えた内容が届いている）");
  await a.click('button[aria-label="端末間でデータを引き継ぐ"]');
  await a.click('.data-tab:has-text("読み込む")');
  await a.fill(".data-pane textarea", bk);
  await a.click(".data-actions .btn.solid");
  await until(() => (driveObj(drive).memos.find((m) => m.id === "r1") || {}).body === "<div>大事な長い本文</div>");
  const at = (await local(a)).memos.find((m) => m.id === "s1");
  ok(at.updatedAt === same.updatedAt, "同じ内容のメモは、更新時刻を進めない", [at.updatedAt, same.updatedAt]);
  ok(!(await local(a)).memos.some((m) => m.id === "x1"), "この端末だけにあったメモは、これまでどおり置き換わる");
  await sleep(1000);
  await comeBack(b);
  await sleep(6000);
  await comeBack(a);
  await sleep(2500);
  for (const [n, d] of [["Drive", driveObj(drive)], ["復元した端末", await local(a)], ["もう1台", await local(b)]]) {
    ok(d.memos.find((m) => m.id === "r1").body === "<div>大事な長い本文</div>", n + ": 本文が復元したまま", d.memos.find((m) => m.id === "r1").body);
    ok(d.memos.find((m) => m.id === "r1").srs.b === 2 && d.memos.find((m) => m.id === "r1").srs.rv === 3, n + ": 復習の進み具合も復元したまま", d.memos.find((m) => m.id === "r1").srs);
    ok(d.memos.find((m) => m.id === "o1").ord === 5, n + ": 並びも復元したまま", d.memos.find((m) => m.id === "o1").ord);
    ok(d.notebooks[0].name === "料理", n + ": フォルダの名前も復元したまま", d.notebooks[0].name);
  }
  await A.close();
  await B.close();
});

/* ── c フォルダ ─────────────────────────────────────── */
await section("c1 親の無いフォルダ・輪になったフォルダ", async () => {
  const drive = createFakeDrive();
  const fs = [folder("g1", "ふつう", { synced: 1 }), folder("g2", "迷子", { parentId: "nowhere", synced: 1 }),
    folder("g3", "輪の古い方", { parentId: "g4", synced: 1 }), folder("g4", "輪の新しい方", { parentId: "g3", synced: 1 }), folder("g5", "自分が親", { parentId: "g5", synced: 1 })];
  drive.put(FILE_NAME, file([memo("m1", "迷子の中のページ", { notebookId: "g2", synced: 1 }), memo("m2", "輪の中のページ", { notebookId: "g4", synced: 1 })], fs));
  const ctx = await device({ ...linked(), ...NOTE }, { drive });
  const page = await open(ctx, ".nv");
  await until(async () => (await page.$$(".ns-row")).length >= 5, 8000);
  const names = () => page.$$eval(".ns-row .ns-name", (e) => e.map((x) => x.textContent.trim()));
  const n1 = await names();
  ok(n1.some((x) => x.includes("迷子")), "親の無いフォルダが出る", n1);
  ok(n1.some((x) => x.includes("輪の古い方")), "輪になったフォルダが出る", n1);
  ok(n1.some((x) => x.includes("自分が親")), "自分が親になっているフォルダも出る", n1);
  const w = writes(drive);
  await sleep(4000);
  const raw = (await local(page)).notebooks;
  ok(raw.find((f) => f.id === "g2").parentId === "nowhere" && raw.find((f) => f.id === "g2").updatedAt === fs[1].updatedAt && writes(drive) === w && w === 0, "出すだけで、保存した内容や Drive は書き換えない", raw.find((f) => f.id === "g2"));
  await page.click('.ns-name:has-text("迷子")');
  ok(await until(async () => (await page.$$eval(".npg-tt", (e) => e.map((x) => x.textContent))).includes("迷子の中のページ"), 3000), "開くと、中のページが見える");
  // 名前を変えても直す必要のないフォルダは変わらない。消すと、中のページはフォルダなしへ
  await page.click('.ns-row:has-text("輪の古い方") .ns-more');
  await page.click(".fa-btn.danger");
  await page.click(".danger-solid");
  await sleep(400);
  const after = await local(page);
  ok(!after.notebooks.some((f) => f.id === "g3") && after.notebooks.find((f) => f.id === "g4").parentId === null, "輪のフォルダを消せて、残りは一番上に出る", after.notebooks.map((f) => [f.name, f.parentId]));
  ok(await until(async () => { const d = driveObj(drive); return !d.notebooks.some((f) => f.id === "g3") && d.notebooks.find((f) => f.id === "g4").parentId === null; }), "消した・直した形が Drive にも載る");
  ok(page.errs.length === 0, "c1: エラーなし", page.errs);
  await ctx.close();
});

/* ── d 貼り付け ─────────────────────────────────────── */
await section("d1 透明な画像を貼っても黒くならない", async () => {
  const ctx = await device({ ...NOTE, ...data([memo("n1", "図")]) });
  const page = await open(ctx, ".np");
  await paste(page, { w: 600, h: 300, clear: true });
  await page.waitForSelector(".nb-img img");
  const px = () => page.evaluate(async () => {
    const im = document.querySelector(".nb-img img");
    await im.decode();
    const c = document.createElement("canvas");
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext("2d");
    g.drawImage(im, 0, 0);
    return [...g.getImageData(4, 4, 1, 1).data];
  });
  const c1 = await px();
  ok(c1[0] > 240 && c1[1] > 240 && c1[2] > 240, "透けている所は白になる", c1);
  await ctx.close();
});

await section("d2 Excel の表は画像ではなく表として貼る（画像のコピーはこれまでどおり）", async () => {
  const xl = { plain: "りんご\t100\nみかん\t80", html: "<html><head><style>td{color:red}</style></head><body><table><tr><td>りんご</td><td>100</td></tr><tr><td>みかん</td><td>80</td></tr></table></body></html>", w: 200, h: 60 };
  for (const [name, view, sel] of [["ノート", NOTE, ".np"], ["カードの編集", CARD, ".capture-input"]]) {
    const ctx = await device({ ...view, ...data([memo("n1", "表")]) });
    const page = await open(ctx, sel);
    const area = view === CARD ? ".rich-area" : ".nb-text";
    if (view === CARD) { await page.click('.card .mini:has-text("編集")'); await page.waitForSelector(area); } else await page.click(".nc-canvas", { position: { x: 60, y: 60 } });
    await page.click(area);
    // 本物の貼り付けと同じく、アプリが止めなければブラウザが HTML を差し込む
    await page.evaluate(() => document.addEventListener("paste", (e) => { if (!e.defaultPrevented) document.execCommand("insertHTML", false, e.clipboardData.getData("text/html").replace(/^[\s\S]*<body>|<\/body>[\s\S]*$/g, "")); }));
    await paste(page, xl);
    await sleep(1200);
    const r = await page.evaluate((s) => ({ td: document.querySelectorAll(s + " td").length, img: document.querySelectorAll(s + " img, .nb-img").length, att: document.querySelectorAll(".att-item, .att-thumb").length }), area);
    ok(r.td === 4 && r.img === 0, name + ": 表として入る（画像にならない）", r);
    await paste(page, { html: '<meta charset="utf-8"><img src="https://example.com/a.png" alt="絵">', w: 300, h: 200 });
    ok(await until(async () => await page.evaluate(() => document.querySelectorAll(".rich-area img, .nb-img img").length) === 1, 4000), name + ": 画像のコピーは画像として入る");
    await ctx.close();
  }
});

/* ── e スマホで書き足す ────────────────────────────────── */
await section("e1 スマホで書き足しても、PC で下の画像に隠れない", async () => {
  const seed = memo("n1", "旅のメモ", { body: "<div>一行目</div>" });
  const pc = await device({ ...NOTE, ...data([seed]) });
  let a = await open(pc, ".np");
  await paste(a, { w: 480, h: 300 });
  await a.waitForSelector(".nb-img img");
  await sleep(1500);
  const base = (await local(a)).memos[0];
  // 画像の横（右）と、文字にわざと重ねた箱も置いておく
  const over = { id: "ov", t: "text", x: 200, y: base.canvas.blocks[0].y + 8, w: 120, html: "重ねた" };
  const side = { id: "sd", t: "text", x: 900, y: base.canvas.blocks[0].y, w: 200, html: "右の箱" };
  const m0 = { ...base, canvas: { ...base.canvas, blocks: [...base.canvas.blocks, over, side] } };
  await pc.close();
  const ph = await device({ ...NOTE, ...data([m0]) }, { contextOptions: PHONE });   // （画像の中身は無いが、箱の位置だけを見る）
  const p = await open(ph, ".np");
  await sleep(1000);
  const pos = async (pg) => Object.fromEntries((await local(pg)).memos[0].canvas.blocks.map((b) => [b.id, [b.x, b.y]]));
  const p0 = await pos(p);
  await sleep(800);
  ok(JSON.stringify(await pos(p)) === JSON.stringify(p0), "開いただけでは、並びを変えない");
  const textId = m0.canvas.blocks[0].id, imgId = m0.canvas.blocks.find((b) => b.t === "img").id;
  await p.click('[data-bid="' + textId + '"] .nb-text');
  await p.keyboard.press("Control+End");
  for (let i = 0; i < 12; i++) { await p.keyboard.press("Enter"); await p.keyboard.type("スマホで書き足した行" + i + "。少し長めに書いて折り返しもさせてみる"); }
  await sleep(1200);
  const order = () => p.$$eval("[data-bid]", (e) => e.map((x) => x.getAttribute("data-bid")));
  ok((await order()).indexOf(imgId) > (await order()).indexOf(textId), "スマホの並び（文字→画像）は変わらない", await order());
  const saved = (await local(p)).memos[0];
  // PC で開いたときの重なりを見る
  const overlap = async (m) => {
    const c = await device({ ...NOTE, ...data([m]) });
    const q = await open(c, ".np");
    await sleep(700);
    const r = await q.evaluate(([t, i]) => { const f = (id) => { const e = document.querySelector('[data-bid="' + id + '"]'); return { top: e.offsetTop, bottom: e.offsetTop + e.offsetHeight }; }; return { text: f(t), img: f(i) }; }, [textId, imgId]);
    await c.close();
    return { ...r, gap: r.img.top - r.text.bottom };
  };
  const r1 = await overlap(saved);
  ok(r1.gap >= 0 && r1.gap < 80, "PC で開くと、画像は書き足した文字のすぐ下にある（重ならない・離れすぎない）", r1);
  const p1 = await pos(p);
  ok(p1.ov[1] === p0.ov[1] && p1.sd[1] === p0.sd[1], "わざと重ねた箱・横の箱は動かさない", [p0, p1]);
  // 画像を消してから書き足し、「元に戻す」（知らせのボタン・Ctrl+Z）で戻す
  for (const [how, back] of [["知らせの「元に戻す」", async () => p.click(".nc-toast button")],
    ["Ctrl+Z", async () => { await p.keyboard.press("Escape"); await p.keyboard.press("Control+z"); }]]) {
    await p.evaluate(() => document.activeElement.blur());
    await p.click('[data-bid="' + imgId + '"]');
    await p.keyboard.press("Delete");
    await sleep(300);
    await p.click('[data-bid="' + textId + '"] .nb-text');
    await p.keyboard.press("Control+End");
    for (let i = 0; i < 5; i++) { await p.keyboard.press("Enter"); await p.keyboard.type("消したあとの行" + i); }
    await back();
    await sleep(1200);
    const m = (await local(p)).memos[0];
    ok(m.canvas.blocks.some((b) => b.id === imgId) && /消したあとの行4/.test(m.body), how + ": 消した画像が戻り、書いた文字も残る", m.canvas.blocks.map((b) => b.id));
    const r = await overlap(m);
    ok(r.gap >= 0, how + ": 戻した画像は、書き足した文字に重ならない", r);
  }
  ok(p.errs.filter((x) => !/404/.test(x)).length === 0, "e1: エラーなし", p.errs);
  await ph.close();
});

await section("e2 スマホで、長い本文のメモに写真を足しても重ならない", async () => {
  const body = Array.from({ length: 14 }, (_, i) => "<h2>見出し" + i + "</h2><div>" + "本文の行です。".repeat(16) + "</div><ul><li>あ</li><li>い</li></ul>").join("");
  const ph = await device({ ...NOTE, ...data([memo("n1", "長いメモ", { body })]) }, { contextOptions: PHONE });
  const p = await open(ph, ".np");
  await sleep(500);
  const png = await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 480; c.height = 300; c.getContext("2d").fillRect(0, 0, 480, 300); return c.toDataURL("image/jpeg").split(",")[1]; });
  await p.setInputFiles(".nc-tb input[type=file]", { name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from(png, "base64") });
  await until(async () => !!((await local(p)).memos[0].canvas || { blocks: [] }).blocks.some((b) => b.t === "img"));
  const m = (await local(p)).memos[0];
  await ph.close();
  const c = await device({ ...NOTE, ...data([m]) });
  const q = await open(c, ".np");
  await sleep(700);
  const r = await q.evaluate(() => { const [t, i] = [".nbk-text, [data-bid] .nb-text", ".nbk-img"].map((s) => document.querySelector(s).closest("[data-bid]")); return { bottom: t.offsetTop + t.offsetHeight, top: i.offsetTop }; });
  ok(r.top >= r.bottom && r.top - r.bottom < 60, "PC で開くと、写真は本文のすぐ下にある", r);
  await c.close();
});

/* ── f カレンダー ───────────────────────────────────── */
/** カレンダーの偽物。PATCH は本物と同じく入れ子も混ぜ、date と dateTime が両方残ると 400 */
function fakeCalendar() {
  const ev = new Map();
  let n = 0;
  const cal = { ev, fail: 0 };
  const merge = (a, b) => { const o = { ...a }; for (const k in b) { if (b[k] === null) delete o[k]; else if (typeof b[k] === "object" && !Array.isArray(b[k])) o[k] = merge(o[k] || {}, b[k]); else o[k] = b[k]; } return o; };
  cal.handle = async (route) => {
    const r = route.request(), u = new URL(r.url());
    if (!u.pathname.includes("/calendar/")) return false;
    const id = decodeURIComponent(u.pathname.split("/events/")[1] || "");
    const j = (s, o) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(o) });
    if (cal.fail) return j(cal.fail, { error: { code: cal.fail } });
    if (r.method() === "POST") { const e = { id: "ev" + (++n), ...JSON.parse(r.postData()) }; ev.set(e.id, e); return j(200, e); }
    if (r.method() === "PATCH") {
      if (!ev.has(id)) return j(404, { error: { code: 404 } });
      const e = merge(ev.get(id), JSON.parse(r.postData()));
      if (["start", "end"].some((k) => e[k].date && e[k].dateTime)) return j(400, { error: { code: 400, message: "Invalid start time." } });
      ev.set(id, e);
      return j(200, e);
    }
    if (r.method() === "DELETE") { ev.delete(id); return route.fulfill({ status: 204, body: "" }); }
    return j(200, { items: [...ev.values()] });
  };
  return cal;
}
await section("f1 カレンダー: 時刻⇔終日の更新・日付を消したあとの解除・メモを消したとき", async () => {
  const cal = fakeCalendar();
  const mk = (id, t) => memo(id, t, { date: "2027-01-31", time: "10:00", body: "持ち物" });
  const ctx = await device({ ...tokenLS(), ...NOTE, ...data([mk("n1", "歯医者")]) }, { onExternal: cal.handle });
  const page = await open(ctx, ".np");
  const menu = async (t) => { await page.click(".np-more"); await page.click('.np-mi:has-text("' + t + '")', { timeout: 3000 }); await sleep(700); };
  const items = async () => { await page.click(".np-more"); const r = await page.$$eval(".np-mi", (e) => e.map((x) => x.textContent)); await page.keyboard.press("Escape"); return r; };
  await menu("カレンダーに登録");
  await page.click('.np-chip:has-text("分類・タグ・日付・リンク")');
  await page.fill(".np-det input[type=time]", "");
  await page.click(".nb-text");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await sleep(1200);
  await menu("カレンダーを更新");
  let e = cal.ev.get("ev1");
  ok(e.start.date === "2027-01-31" && !e.start.dateTime, "時刻を消して更新すると、終日の予定になる", e);
  ok(!e.description, "本文を空にしたことも伝わる", e.description);
  await page.fill(".np-det input[type=time]", "13:30");
  await sleep(300);
  await menu("カレンダーを更新");
  e = cal.ev.get("ev1");
  ok(/T13:30/.test(e.start.dateTime || "") && !e.start.date, "時刻を付けて更新すると、時刻のある予定に戻る", e.start);
  // Google カレンダーで消した予定は、しばらく cancelled のまま残る
  cal.ev.get("ev1").status = "cancelled";
  await menu("カレンダーを更新");
  ok(await until(async () => (await local(page)).memos[0].gcalEventId === "ev2", 3000) && cal.ev.has("ev2"), "カレンダー側で消した予定を更新すると、登録し直す", [...cal.ev.keys()]);
  cal.ev.delete("ev1");
  // 日付を消したあとも解除できる
  await page.click(".clear-date");
  await sleep(400);
  const it = await items();
  ok(it.some((t) => t.includes("カレンダーから解除")) && !it.some((t) => t.includes("カレンダーを更新")), "日付を消しても「解除」は残る（更新は出ない）", it);
  if (it.some((t) => t.includes("カレンダーから解除"))) await menu("カレンダーから解除");
  ok(cal.ev.size === 0 && !(await local(page)).memos[0].gcalEventId, "解除すると、予定が消える", cal.ev.size);
  await ctx.close();
  // メモを消す（カード表示）
  const cal2 = fakeCalendar();
  cal2.ev.set("evA", { id: "evA" }).set("evB", { id: "evB" }).set("evC", { id: "evC" });
  const ctx2 = await device({ ...tokenLS(), ...CARD, ...data([{ ...mk("a", "消すメモ"), gcalEventId: "evA" }, { ...memo("b", "日付の無いメモ"), gcalEventId: "evB" }, { ...mk("c", "消せないメモ"), gcalEventId: "evC" }]) }, { onExternal: cal2.handle });
  const p2 = await open(ctx2);
  const card = (t) => p2.locator("section.list .card", { hasText: t });
  ok(await card("日付の無いメモ").locator('.mini:has-text("解除")').count() === 1, "カードでも、日付の無いメモに「解除」が出る");
  await card("消すメモ").locator(".mini.danger").click();
  ok(await until(() => !cal2.ev.has("evA"), 4000), "メモを消すとき「予定も消す」を選ぶと、カレンダーの予定も消える");
  ok(p2.dialogs.length === 2 && /予定も消しますか/.test(p2.dialogs[1]), "予定をどうするかは、別に聞く", p2.dialogs);
  p2.no = /予定も消しますか/;
  await card("日付の無いメモ").locator(".mini.danger").click();
  await sleep(800);
  ok(cal2.ev.has("evB") && !(await local(p2)).memos.some((m) => m.id === "b"), "「残す」を選ぶと、メモだけが消えて予定は残る", [...cal2.ev.keys()]);
  p2.no = null;
  cal2.fail = 500;
  await card("消せないメモ").locator(".mini.danger").click();
  ok(await until(async () => /予定が残っています/.test(await p2.evaluate(() => (document.querySelector(".toast") || {}).textContent || "")), 6000), "予定を消せなかったら、残っていると知らせる");
  await ctx2.close();
});

/* ── g 通知 ───────────────────────────────────────── */
await section("g1 Android の通知（new Notification が断られるとき）", async () => {
  const ctx = await device({ ...NOTE, "kininari:notify": "1", ...data([memo("n1", "薬をのむ")]) }, { serviceWorkers: "allow", contextOptions: { ...PHONE, permissions: ["notifications"] } });
  await ctx.addInitScript(() => {
    window.__sw = [];
    const N = function () { throw new TypeError("Failed to construct 'Notification': Illegal constructor."); };
    N.permission = "granted"; N.requestPermission = async () => "granted";
    window.Notification = N;
    ServiceWorkerRegistration.prototype.showNotification = function (t, o) { window.__sw.push([t, o && o.tag]); return Promise.resolve(); };
  });
  const page = await open(ctx, ".np");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => 1));
  await sleep(300);
  const d = new Date(Date.now() - 60000), two = (n) => String(n).padStart(2, "0");
  await page.evaluate(([k, date, time]) => {
    const o = JSON.parse(localStorage.getItem(k));
    Object.assign(o.memos[0], { date, time, remind: 0 });
    const v = JSON.stringify(o);
    localStorage.setItem(k, v);
    window.dispatchEvent(new StorageEvent("storage", { key: k, newValue: v }));
  }, [DATA_KEY, d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()), two(d.getHours()) + ":" + two(d.getMinutes())]);
  await until(() => page.evaluate(() => window.__sw.length > 0), 3000);
  const sw = await page.evaluate(() => window.__sw);
  ok(sw.length === 1 && /薬をのむ/.test(sw[0][0]), "Service Worker から通知を1回出す", sw);
  // 日付を打ち直している途中（保存した直後）の過去の日付では、通知を出さない
  await page.evaluate((k) => {
    const o = JSON.parse(localStorage.getItem(k));
    Object.assign(o.memos[0], { date: "2026-01-05", updatedAt: Date.now() });
    const v = JSON.stringify(o);
    localStorage.setItem(k, v);
    window.dispatchEvent(new StorageEvent("storage", { key: k, newValue: v }));
  }, DATA_KEY);
  await sleep(1200);
  ok(await page.evaluate(() => window.__sw.length) === 1, "直したばかりのメモでは、すぐに通知を出さない", await page.evaluate(() => window.__sw));
  await ctx.close();
});

/* ── h AIで整理 ────────────────────────────────────── */
await section("h1 AIで整理: 返事が切れない長さ・文字だけ送る・同じ名前のフォルダ・残りの提案", async () => {
  let sent = null, stop = "end_turn";
  const ai = async (ctx, make) => ctx.route("https://api.anthropic.com/**", (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    sent = JSON.parse(r.request().postData());
    let text = JSON.stringify(make());
    if (stop === "max_tokens") text = text.slice(0, text.length / 2);
    return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ content: [{ type: "text", text }], stop_reason: stop }) });
  });
  const img = '<img src="https://www.example-news.jp/images/2026/12/21/long-long-long-path/ogp-image-1200x630.jpg?w=1200&amp;h=630&amp;fit=crop&amp;q=80" alt=""><div>大事な要点はここ</div>';
  const ctx = await device({ ...NOTE, "kininari:note:sel": { f: "none", p: null }, "kininari:apikey": "sk-x",
    ...data(["a", "b", "c", "d"].map((x) => memo(x, "メモ" + x, { body: img })), [folder("t", "旅行")]) });
  await ai(ctx, () => ({ summary: "まとめ", tags: { a: ["甲"], c: ["丙"] }, groups: [{ name: " 旅行", ids: ["a", "b"] }, { name: "食べ物", ids: ["c", "d"] }] }));
  const page = await open(ctx, ".np");
  await page.click('button[aria-label="AIで整理する"]');
  await page.waitForSelector(".ai-summary");
  ok(sent.max_tokens >= 16000, "返事の長さに余裕を持たせる", sent.max_tokens);
  const list = JSON.parse(sent.messages[0].content.slice(sent.messages[0].content.indexOf("[{")));
  ok(list.every((m) => m.body === "大事な要点はここ"), "本文は文字だけを送る（HTML のタグを送らない）", list[0].body);
  await page.click(".ai-grp button");
  await sleep(400);
  const d = await local(page);
  ok(d.notebooks.filter((f) => f.name.trim() === "旅行").length === 1, "同じ名前のフォルダがあれば、そこへ入れる", d.notebooks.map((f) => f.name));
  ok(["a", "b"].every((id) => d.memos.find((m) => m.id === id).notebookId === "t"), "メモがそのフォルダに入る");
  const t = await page.innerText(".modal-body");
  ok(/食べ物/.test(t) && /メモa/.test(t) && /甲/.test(t), "1つ採用しても、残りの提案（フォルダ・タグ）は消えない", t.replace(/\s+/g, " ").slice(0, 200));
  await page.click(".modal-close");
  stop = "max_tokens";
  await page.click('button[aria-label="AIで整理する"]');
  await page.waitForSelector(".ai-error");
  const er = await page.innerText(".ai-error p");
  ok(/途中で切れました/.test(er) && !/キー/.test(er), "返事が途中で切れたときは、そう伝える（キーのせいにしない）", er);
  await ctx.close();
});

/* ── i 日付 ───────────────────────────────────────── */
await section("i1 日付を打ち直しても、時刻と通知は消えない", async () => {
  const ctx = await device({ ...NOTE, ...data([memo("n1", "歯医者", { date: "2027-01-31", time: "10:00", remind: 30 })]) });
  const page = await open(ctx, ".np");
  await page.click('.np-chip:has-text("分類・タグ・日付・リンク")');
  await page.click(".np-det input[type=date]", { position: { x: 12, y: 12 } });
  await page.keyboard.type("02");   // 2月31日は無いので、いったん空になる
  await sleep(300);
  await page.keyboard.type("15");
  await sleep(300);
  const m = (await local(page)).memos[0];
  ok(m.date === "2027-02-15" && m.time === "10:00" && m.remind === 30, "日付だけが変わる", [m.date, m.time, m.remind]);
  await page.click(".clear-date");
  await sleep(300);
  const c = (await local(page)).memos[0];
  ok(c.date === null && c.time === null && c.remind == null, "「消す」を押すと、時刻と通知も消える", [c.date, c.time, c.remind]);
  await ctx.close();
});

/* ── j 検索 ───────────────────────────────────────── */
await section("j1 検索は文字を相手にする（リンクの URL・いくつかの言葉）", async () => {
  const ms = [memo("s1", "会議", { body: "<div>来週の<b>重要</b>事項を確認</div>" }), memo("s2", "メール", { body: "Q&amp;A を読む", tags: ["仕事"] }),
    memo("s3", "写真", { body: "<div>りんご</div>" }), memo("s4", "記事", { links: ["https://www.example-news.jp/a/1"] }),
    memo("s5", "本文のリンク", { body: '<div><a href="https://shop.example.com/x?a=1&amp;b=2">お店</a></div>' })];
  const ctx = await device({ ...NOTE, ...data(ms) });
  const page = await open(ctx, ".np");
  for (const [q, want] of [["重要事項", ["会議"]], ["Q&A", ["メール"]], ["div", []], ["example-news", ["記事"]], ["a=1&b=2", ["本文のリンク"]], ["会議 重要", ["会議"]], ["会議　りんご", []], ["りんご", ["写真"]], ["仕事 q&a", ["メール"]]]) {
    await page.fill(".nv-search input", q);
    await sleep(200);
    const got = await page.$$eval(".npg-tt", (e) => e.map((x) => x.textContent));
    ok(JSON.stringify(got) === JSON.stringify(want), "「" + q + "」", got);
  }
  await ctx.close();
});

await browser.close();
await server.close();
done();
