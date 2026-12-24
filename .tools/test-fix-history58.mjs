/* ============================================================
   履歴を残す・日記の「この日の予定と実績」（v58）
     node .tools/test-fix-history58.mjs         … 全部（30秒ほど。節ごとに並べて動かす）
     node .tools/test-fix-history58.mjs t2 d    … 名前に含む節だけ

   t1 タスク: 半年より前に終えたものは、題名と日付だけの記録にして残す。「完了」で見られて、消せる
   t2 記録の同期: 2台の分を合わせる・消した記録は戻らない・未完了に戻したものは記録から外す・古い版が混ざっても消えない
   t3 予定日を延ばしたとき、その日が来ていた予定日だけを覚える（編集・Googleタスクから）
   k1 気になり帳: 済んだ日時を覚える（カード・ノート表示）。未完了に戻すと消える。Drive に載る
   d1 日記: 過ぎた日・今日・先の日の中身    d2 押すと本文に入る（日記の無い日・カーソルの位置・同じ行・元に戻す・保存）
   d3 ロック中は出さない・たたむ・多い日    d4 ほかのタブでの変更が届く・書いている文はそのまま    d5 カレンダーの印
   d6 スマホ: はみ出さない・キーボードを出さない
   h1 入口: 日付を開くと、まだのアプリを裏で読み込み、ほかの端末の分が届く。ログインが無い・自動同期が切なら読み込まない
   ============================================================ */
process.env.TZ = "Asia/Tokyo";
import { ROOT, startServer, launch, newDevice, collectErrors, makeChecker, sleep, waitFor } from "./lib/harness.mjs";
import { createFakeDrive, setDriveClock } from "./lib/fake-drive.mjs";

const ONLY = process.argv.slice(2);
const checker = makeChecker("test-fix-history58");
const server = await startServer(process.env.HIST_ROOT || ROOT);
const BASE = server.url;
const browser = await launch();
const AU = "https://www.googleapis.com/auth/";
const SCOPE = [AU + "drive.file", AU + "drive.appdata", AU + "calendar.events", AU + "tasks"].join(" ");
const DAY = 86400e3, NOW = Date.now();
setDriveClock(NOW - 600e3);
const p2 = (n) => String(n).padStart(2, "0");
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const noon = new Date(NOW); noon.setHours(12, 0, 0, 0);
const day = (off) => ymd(noon.getTime() + off * DAY);                 // 今日から off 日後
const at = (off, h, m) => { const d = new Date(noon.getTime() + off * DAY); d.setHours(h, m, 0, 0); return d.getTime(); };
const md = (s) => Number(s.slice(5, 7)) + "/" + Number(s.slice(8));
const mdFrom = (s, base) => (s.slice(0, 4) === base.slice(0, 4) ? "" : s.slice(0, 4) + "/") + md(s);   // 年が違えば年も

/* ── 道具 ─────────────────────────────────────────── */
const login = () => ({ "shared:gd:cid": "test-client",
  "shared:gd:token": JSON.stringify({ token: "fake." + Buffer.from(SCOPE).toString("base64"), exp: Date.now() + 3600e3, scope: SCOPE }) });
async function device(values = {}, { drive = null, contextOptions = {}, gt = null } = {}) {
  const ctx = await newDevice(browser, { drive, contextOptions: { viewport: { width: 1300, height: 900 }, timezoneId: "Asia/Tokyo", ...contextOptions } });
  await ctx.route(/\/__blank\.html$/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  if (gt) await ctx.route("https://tasks.googleapis.com/**", gt);
  await put(ctx, values);
  return ctx;
}
async function put(ctx, values) {
  const p = await ctx.newPage();
  await p.goto(BASE + "__blank.html");
  await p.evaluate((o) => { for (const k in o) localStorage.setItem(k, typeof o[k] === "string" ? o[k] : JSON.stringify(o[k])); }, values);
  await p.close();
}
async function open(ctx, file, sel) {
  const page = await ctx.newPage();
  page.errs = collectErrors(page);
  page.on("dialog", (d) => d.accept().catch(() => {}));
  await page.goto(BASE + file);
  await page.waitForSelector(sel, { timeout: 15000, state: "attached" });
  return page;
}
const ls = (page, k) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "null"), k);
const until = async (fn, ms = 10000) => { try { await waitFor(fn, { timeout: ms }); return true; } catch (e) { return false; } };
const task = (id, title, o = {}) => ({ id, title, note: "", date: "", time: "", rep: "", done: false, doneAt: 0, createdAt: NOW - 400 * DAY, updatedAt: NOW - 300 * DAY, ...o });
const memo = (id, title, o = {}) => ({ id, title, body: "", category: "やること", tags: [], links: [], notebookId: null, date: null, time: null, remind: null, srs: null,
  attachments: [], done: false, pinned: false, createdAt: NOW - 20 * DAY, updatedAt: NOW - 10 * DAY, ...o });
const store = (items, o = {}) => ({ "tasks:v1": { items, deleted: [], gdel: [], ...o } });
const syncNow = async (page) => {
  const busy = () => page.evaluate(() => /同期しています/.test(document.getElementById("syncMsg").textContent));
  await until(async () => !(await busy()));
  await page.evaluate(() => document.getElementById("bSyncNow").click());
  await sleep(60);
  await until(async () => !(await busy()));
};
const SHARED = "nikki-apps-data.json";
const sect = (drive) => { const f = drive.byName(SHARED)[0]; return f ? drive.json(f.id).apps.tasks : null; };
const logIds = async (p) => ((await ls(p, "tasks:v1")).log || []).map((x) => x.id).sort().join();

const sections = [];
const section = (name, fn) => { if (!ONLY.length || ONLY.some((o) => name.includes(o))) sections.push([name, fn]); };

/* ── t タスク ───────────────────────────────────── */
section("t1 タスク: 半年より前に終えたものの記録", async (ok) => {
  const old = at(-200, 9, 30);
  const ctx = await device(store([
    task("o1", "昔の<b>完了</b>", { done: true, doneAt: old, date: day(-203), time: "10:00", note: "長いメモ".repeat(50), was: [day(-210)], gtaskId: "G1" }),
    task("o2", "最近の完了", { done: true, doneAt: at(-3, 18, 5), date: day(-3) }),
    task("o3", "まだ", { date: day(0) })]));
  const p = await open(ctx, "tasks.html", "#nt");
  let d = await ls(p, "tasks:v1");
  ok(d.items.map((x) => x.id).sort().join() === "o2,o3" && d.log.length === 1, "一覧からは片付け、記録に移す", d);
  ok(JSON.stringify(d.log[0]) === JSON.stringify({ id: "o1", title: "昔の<b>完了</b>", doneAt: old, date: day(-203), time: "10:00", was: [day(-210)] }), "残すのは題名・予定日・完了日だけ（メモは残さない）", d.log[0]);
  ok(/題名と日付は「完了」に残してあります/.test(await p.textContent("#toast")), "残してあることを知らせる");
  ok((await p.textContent("#cDone")) === "2", "「完了」の数に、記録の分も入る", await p.textContent("#cDone"));
  ok((await p.locator("[data-logmore]").count()) === 0, "「完了」以外の一覧には出さない");
  await p.click('#filters [data-f="done"]');
  const n = new Date(at(-3, 18, 5));
  ok((await p.textContent('[data-id="o2"]')).includes(`${n.getMonth() + 1}/${n.getDate()} 18:05に完了`), "最近の完了に、終えた日時を出す", await p.textContent('[data-id="o2"]'));
  ok(/記録を見る（1件）/.test(await p.textContent("[data-logmore]")), "記録は、押すまで件数だけ");
  await p.click("[data-logmore]");
  const row = await p.locator(".item.done").last().innerText();
  ok(row.includes("昔の<b>完了</b>") && row.includes("9:30に完了") && row.includes("予定 " + day(-203).replace(/-0?/g, "/")), "題名（文字のまま）・終えた日時・予定日を出す", row);
  await p.click('[data-logdel="o1"]');
  d = await ls(p, "tasks:v1");
  ok(d.log.length === 0 && d.deleted.some((x) => x.id === "o1" && x.v === undefined), "ごみ箱で記録を消せる（ほかの端末にも伝わる印つき）", d);
  await p.reload(); await p.waitForSelector("#nt");
  ok((await ls(p, "tasks:v1")).log.length === 0, "開き直しても戻らない");
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
  // 何年ぶんもあるとき
  const many = Array.from({ length: 6000 }, (_, i) => ({ id: "L" + i, title: "毎日の薬 " + i, date: day(-200 - (i % 900)), doneAt: NOW - 200 * DAY - i * 3600e3 }));
  const c2 = await device(store([task("x", "まだ")], { log: many }));
  const q = await open(c2, "tasks.html", "#nt");
  await q.click('#filters [data-f="done"]');
  ok(/この半年に終えたタスクはありません/.test(await q.textContent("#list")), "記録だけのときも、空の一覧とは言わない");
  await q.click("[data-logmore]");
  ok((await q.locator("[data-logdel]").count()) === 100, "多いときは100件ずつ", await q.locator("[data-logdel]").count());
  await q.click("[data-logmore]");
  ok((await q.locator("[data-logdel]").count()) === 200, "「もっと前を見る」で続きが出る");
  const ms = await q.evaluate(() => { const t = performance.now(); document.querySelector('#filters [data-f="open"]').click(); document.getElementById("nt").value = "a"; document.getElementById("bAdd").click(); return performance.now() - t; });
  ok(ms < 300, "6000件の記録があっても、追加が重くならない", ms);
  ok(q.errs.length === 0, "エラーなし（多いとき）", q.errs);
  await c2.close();
});

section("t2 記録の同期", async (ok) => {
  const drive = createFakeDrive();
  const old = NOW - 200 * DAY;
  const done = (id, t) => task(id, t, { done: true, doneAt: old, date: day(-200), updatedAt: old });
  const c1 = await device({ ...login(), ...store([done("a", "Aだけの昔の完了"), done("s", "両方にある昔の完了")]) }, { drive });
  const c2 = await device({ ...login(), ...store([done("b", "Bだけの昔の完了"), done("s", "両方にある昔の完了")]) }, { drive });
  const A = await open(c1, "tasks.html", "#nt"); await syncNow(A);
  const B = await open(c2, "tasks.html", "#nt"); await syncNow(B); await syncNow(A);
  ok((await logIds(A)) === "a,b,s" && (await logIds(B)) === "a,b,s", "2台の記録が合わさる（同じものは1つ）", [await logIds(A), await logIds(B)]);
  // 消した記録
  await A.click('#filters [data-f="done"]'); await A.click("[data-logmore]"); await A.click('[data-logdel="a"]');
  await syncNow(A); await syncNow(B); await syncNow(A);
  ok((await logIds(A)) === "b,s" && (await logIds(B)) === "b,s", "片方で消した記録は、もう片方でも消えて、戻らない", [await logIds(A), await logIds(B)]);
  // 古い版の端末は、記録の欄を持たずに送る
  const f = drive.byName(SHARED)[0], doc = drive.json(f.id);
  delete doc.apps.tasks.log;
  await A.evaluate(([id, body, t]) => fetch(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, { method: "PATCH", headers: { Authorization: "Bearer " + JSON.parse(t).token, "Content-Type": "application/json" }, body }), [f.id, JSON.stringify(doc), login()["shared:gd:token"]]);
  ok(sect(drive) && !sect(drive).log, "（準備）Drive の記録が、古い版に落とされた");
  await syncNow(A);
  ok((await logIds(A)) === "b,s" && (sect(drive).log || []).length === 2, "古い版の端末が混ざっても、記録は残り、Drive にも戻る", sect(drive).log);
  // 別の端末で未完了に戻していた（片付けより新しい編集）
  const c3 = await device({ ...login(), ...store([{ ...done("b", "Bだけの昔の完了"), done: false, doneAt: 0, updatedAt: NOW }]) }, { drive });
  const C = await open(c3, "tasks.html", "#nt"); await syncNow(C); await syncNow(A);
  const d = await ls(A, "tasks:v1");
  ok(d.items.some((x) => x.id === "b" && !x.done) && (await logIds(A)) === "s", "未完了に戻したものは一覧に戻り、記録からは外れる", { items: d.items.map((x) => x.id), log: d.log });
  ok(![A, B, C].some((p) => p.errs.length), "エラーなし", [A.errs, B.errs, C.errs]);
  await Promise.all([c1.close(), c2.close(), c3.close()]);
  // 延ばす前の予定日も、古い版の端末を通ると Drive から落ちる
  const c5 = await device({ ...login(), ...store([task("w", "延ばした", { date: day(2), was: [day(-1)] })]) }, { drive });
  const E = await open(c5, "tasks.html", "#nt"); await syncNow(E);
  const doc2 = drive.json(f.id); doc2.apps.tasks.items.forEach((x) => delete x.was);
  await E.evaluate(([id, body, t]) => fetch(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, { method: "PATCH", headers: { Authorization: "Bearer " + JSON.parse(t).token, "Content-Type": "application/json" }, body }), [f.id, JSON.stringify(doc2), login()["shared:gd:token"]]);
  await syncNow(E);
  const w = (await ls(E, "tasks:v1")).items.find((x) => x.id === "w");
  ok(w && JSON.stringify(w.was) === JSON.stringify([day(-1)]) && sect(drive).items.find((x) => x.id === "w").was, "延ばす前の予定日も、古い版の端末に落とされない", w);
  await c5.close();
  // 同じ端末の古い版のタブが、記録の欄なしで書いた
  const c4 = await device(store([task("x", "まだ")], { log: [{ id: "z", title: "昔", doneAt: old }] }));
  const D = await open(c4, "tasks.html", "#nt");
  await put(c4, store([task("x", "まだ"), task("y", "古いタブで足した")]));
  await until(async () => (await D.textContent("#list")).includes("古いタブで足した"));
  await D.fill("#nt", "こちらで足した"); await D.click("#bAdd");
  ok((await logIds(D)) === "z" && (await ls(D, "tasks:v1")).items.length === 3, "同じ端末の古い版のタブが書いても、記録は残る", await ls(D, "tasks:v1"));
  await c4.close();
});

section("t3 予定日を延ばしたとき", async (ok) => {
  const g = { id: "G1", title: "Googleのもの", status: "needsAction", due: day(3) + "T00:00:00.000Z", updated: new Date(NOW).toISOString() };
  const gt = (r) => {
    const u = r.request().url(), J = (o) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(o) });
    return /users\/@me\/lists/.test(u) ? J({ items: [{ id: "L1", title: "マイタスク" }] }) : r.request().method() === "GET" ? J({ items: [g] }) : J(g);
  };
  const ctx = await device({ ...login(), ...store([
    task("late", "過ぎた予定", { date: day(-2) }), task("today", "今日の予定", { date: day(0) }), task("next", "先の予定", { date: day(5) }),
    task("goog", "Googleのもの", { date: day(-1), gtaskId: "G1", gtaskUpdated: "2020-01-01T00:00:00.000Z", gtSyncedAt: NOW - 300 * DAY })]) }, { drive: createFakeDrive(), gt });
  const p = await open(ctx, "tasks.html", "#nt");
  const move = async (id, d) => { await p.click(`[data-ed="${id}"]`); await p.fill("#eDate", d); await p.click(`[data-esave="${id}"]`); };
  const one = async (id) => (await ls(p, "tasks:v1")).items.find((x) => x.id === id);
  await move("late", day(1)); await move("today", day(2)); await move("next", day(8));
  ok(JSON.stringify((await one("late")).was) === JSON.stringify([day(-2)]), "過ぎていた予定日を覚える", await one("late"));
  ok(JSON.stringify((await one("today")).was) === JSON.stringify([day(0)]), "今日の予定を延ばしたときも覚える", await one("today"));
  ok((await one("next")).was === undefined, "先の予定を組み直しただけなら覚えない", await one("next"));
  await p.click('[data-ed="late"]'); await p.fill("#eTitle", "題名だけ直す"); await p.click('[data-esave="late"]');
  ok((await one("late")).was.length === 1, "日付を変えない編集では増えない");
  await p.click("#bGt");
  ok(await until(async () => (await one("goog")).date === day(3)), "（準備）Googleタスクで変えた日付が届く", await one("goog"));
  ok(JSON.stringify((await one("goog")).was) === JSON.stringify([day(-1)]), "Googleタスクの側で延ばしたときも覚える", await one("goog"));
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

/* ── k 気になり帳 ───────────────────────────────── */
section("k1 気になり帳: 済んだ日", async (ok) => {
  const drive = createFakeDrive();
  const CARD = { "kininari:note:view": "\"card\"", "kininari:note:viewV45": "1", "kininari:sort": "manual", "kininari:gd:linked": "1" };
  const ctx = await device({ ...login(), ...CARD, "kininari:data:v2": { memos: [memo("m1", "図書館"), memo("m2", "前の版で完了", { done: true }), memo("m3", "変な値", { done: false, doneAt: 5 })], notebooks: [] } }, { drive });
  const p = await open(ctx, "kininari.html", ".capture-input");
  const one = async (id) => (await ls(p, "kininari:data:v2")).memos.find((m) => m.id === id);
  const t = new Date(), label = `✓ ${t.getMonth() + 1}/${t.getDate()} に済み`;
  await p.click('[data-ro-id="m1"] .check');
  let m = await one("m1");
  ok(m.done && Math.abs(m.doneAt - Date.now()) < 60e3, "完了にすると、済んだ日時を覚える", m);
  ok((await p.textContent('[data-ro-id="m1"]')).includes(label), "カードに済んだ日を出す", await p.textContent('[data-ro-id="m1"]'));
  ok(!(await p.textContent('[data-ro-id="m2"]')).includes("に済み"), "前の版で完了にしたものには、日を作らない");
  ok((await one("m3")).doneAt === undefined, "未完了なのに日時があるものは外す", await one("m3"));
  ok(await until(() => { const f = drive.byName("kininari-data.json")[0]; const o = f && drive.json(f.id).memos.find((x) => x.id === "m1"); return o && o.doneAt === m.doneAt; }), "Drive にも載る");
  await p.click('[data-ro-id="m1"] .check');
  m = await one("m1");
  ok(!m.done && !("doneAt" in m), "未完了に戻すと消える", m);
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await p.close();
  await put(ctx, { "kininari:note:view": "\"note\"" });
  const q = await open(ctx, "kininari.html", ".npg-item");
  await q.locator(".npg-item", { hasText: "前の版で完了" }).click();
  ok(await until(async () => (await q.locator(".np-chip.flat").count()) && (await q.locator(".np-chip.flat").first().textContent()) === "完了"), "ノート表示: 日の無いものは「完了」のまま");
  await q.locator(".npg-item", { hasText: "図書館" }).click();
  await until(async () => (await q.locator(".np-chip.flat").count()) === 0);
  await q.locator('button[aria-label*="メニュー"], button[title*="メニュー"], .np-more').last().click();
  await q.getByText("完了にする", { exact: true }).click();
  ok(await until(async () => (await q.locator(".np-chip.flat").count()) && (await q.locator(".np-chip.flat").first().textContent()) === label), "ノート表示から完了にしても、済んだ日が出る");
  ok(q.errs.length === 0, "エラーなし（ノート表示）", q.errs);
  await ctx.close();
});

/* ── d 日記 ─────────────────────────────────────── */
const Y = day(-1), T = day(0), F = day(3);
const PLAN = {
  "tasks:v1": { items: [
    task("a", "牛乳を買う", { date: Y, done: true, doneAt: at(-1, 9, 12) }),
    task("b", "本を返す", { date: day(-4), done: true, doneAt: at(-1, 14, 30) }),
    task("c", "そうじ", { date: Y, time: "15:00" }),
    task("d", "年賀状", { date: F, was: [Y] }),
    task("e", "歯医者", { date: T, time: "14:00" }),
    task("f", "おそくなった", { date: Y, done: true, doneAt: at(0, 0, 1) }),
    task("g", "早めに済んだ", { date: Y, done: true, doneAt: at(-3, 8, 0) }),
    task("h", "延ばして終えた", { date: Y, was: [day(-6), day(-5)], done: true, doneAt: at(-1, 23, 59) }),
    task("i", "<img src=x onerror=window.__xss=1>", { date: T }),
    task("j", "日なしにした", { date: "", was: [Y] })],
    log: [{ id: "z", title: "去年の用事", date: day(-400), doneAt: at(-399, 10, 0) }], deleted: [], gdel: [] },
  "kininari:data:v2": { memos: [
    memo("m1", "レシピを調べる", { date: Y, done: true, doneAt: at(-1, 20, 5) }), memo("m2", "カフェ", { date: T }),
    memo("m3", "前の版で完了", { date: Y, done: true }), memo("m4", "牛乳を買う", { date: Y, done: true, doneAt: at(-1, 9, 12) }), memo("m5", "日付なし") ], notebooks: [] },
  "autogenic:v1": [{ ts: at(-1, 7, 0), date: Y, sec: 300, steps: [] }, { ts: at(-1, 22, 0), date: Y, sec: 420, steps: [] }, { ts: at(-9, 7, 0), date: day(-9), sec: 60, steps: [] }],
  "image-streaming:v1": [{ ts: at(-1, 21, 0), date: Y, sec: 600, scene: "", note: "" }]
};
const diary = async (ctx) => { const p = await open(ctx, "diary.html", "#calendarDays .calendar-day"); await sleep(300); return p; };
const pick = async (p, d) => { await p.evaluate((x) => selectDate(x), d); await sleep(120); };
const panel = (p) => p.evaluate(() => { const o = {}; document.querySelectorAll("#dayPlan .dp-g").forEach((g) => { o[g.querySelector(".dp-l").textContent] = [...g.querySelectorAll(".dp-i")].map((b) => b.textContent); }); return o; });
const lines = (p) => p.evaluate(() => document.getElementById("contentEditor").innerText.split("\n").map((s) => s.trim()).filter(Boolean));
const entry = (id, date, content) => ({ id, date, title: "題", content, contentFormat: "html", tags: [], createdAt: new Date(NOW).toISOString(), updatedAt: new Date(NOW).toISOString() });

section("d1 日記: 日付ごとの中身", async (ok) => {
  const ctx = await device(PLAN);
  const p = await diary(ctx);
  ok((await p.locator("#dayPlan").count()) === 0, "日付を開くまでは出さない");
  await pick(p, Y);
  let g = await panel(p);
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  ok(eq(g["終えたこと"], [`✓ 早めに済んだ（${mdFrom(day(-3), Y)}に完了）`, "✓ 前の版で完了", "✓ 9:12 牛乳を買う", `✓ 14:30 本を返す（予定 ${mdFrom(day(-4), Y)}）`, "✓ 20:05 レシピを調べる", `✓ 23:59 延ばして終えた（予定 ${mdFrom(day(-6), Y)}）`]),
    "終えたこと: 時刻順。別の日の予定だったものは予定日つき・同じものは1つ・時刻の分からないものは時刻なし", g["終えたこと"]);
  ok(eq(g["できなかったこと"], ["・15:00 そうじ（できなかった）", `・年賀状（${mdFrom(F, Y)}に変更）`, `・おそくなった（${mdFrom(T, Y)}に完了）`, "・日なしにした（予定日なしに変更）"]), "できなかったこと: 残ったもの・延ばしたもの・あとで終えたもの", g["できなかったこと"]);
  ok(eq(g["練習"], ["🌙 くつろぎ 12分（2回）", "🌙 暗室 10分"]), "練習: その日の合計", g["練習"]);
  ok(!g["予定"] && !g["まだのこと"], "過ぎた日に「まだのこと」は出さない");
  await pick(p, T);
  g = await panel(p);
  ok(eq(g["まだのこと"], ["□ 14:00 歯医者", "□ <img src=x onerror=window.__xss=1>", "□ カフェ"]) && g["終えたこと"].length === 1, "今日: 終えたことと、まだのこと", g);
  ok(!(await p.evaluate(() => window.__xss)) && (await p.locator("#dayPlan img").count()) === 0, "題名に書かれたタグは、文字のまま");
  await pick(p, F);
  ok(eq(await panel(p), { "予定": ["□ 年賀状"] }), "先の日: 予定だけ", await panel(p));
  await pick(p, day(-399));
  ok(eq((await panel(p))["終えたこと"], [`✓ 10:00 去年の用事（予定 ${mdFrom(day(-400), day(-399))}）`]), "半年より前に終えたタスクも、記録から出る", await panel(p));
  await pick(p, day(-20));
  ok((await p.locator("#dayPlan").count()) === 0, "何も無い日は、欄ごと出さない");
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("d2 押すと本文に入る", async (ok) => {
  const ctx = await device({ ...PLAN, diaryEntries: [entry("e1", T, "<div>一行目</div><div>二行目</div><ul><li>箇条</li></ul>")] });
  const p = await diary(ctx);
  // 日記の無い日
  await pick(p, Y);
  await p.locator(".dp-i", { hasText: "9:12 牛乳を買う" }).click();
  ok(await until(async () => (await p.locator("#contentEditor").count()) && (await lines(p)).join() === "✓ 9:12 牛乳を買う"), "日記の無い日は、その日の日記を作って入れる", await p.locator("#contentEditor").count() && await lines(p));
  await p.locator(".dp-i", { hasText: "9:12 牛乳を買う" }).click();
  ok((await lines(p)).length === 1, "もう書いてある行は、2度入れない");
  await p.click(".dp-all");
  const all = await lines(p);
  ok(all.length === 12 && new Set(all).size === 12 && all[0] === "✓ 9:12 牛乳を買う", "「まとめて書く」は、まだ書いていない行だけを足す", all);
  await p.evaluate(() => document.querySelector('[data-cmd="undo"]').click());
  ok((await lines(p)).length === 1, "元に戻すで、まとめて戻る", await lines(p));
  ok(await until(async () => ((await ls(p, "diaryEntries")) || []).some((e) => e.date === Y && /牛乳を買う/.test(e.content)), 15000), "そのまま自動で保存される");
  // 書いてある日記: カーソルのある行の下へ
  await pick(p, T);
  ok((await lines(p)).join() === "一行目,二行目,箇条" && (await p.locator("#dayPlan").count()) === 1, "日記のある日にも出る");
  await p.locator(".dp-i", { hasText: "歯医者" }).click();
  ok((await lines(p)).join() === "一行目,二行目,箇条,□ 14:00 歯医者", "カーソルが無ければ最後に入る", await lines(p));
  await p.locator("#contentEditor div", { hasText: "一行目" }).first().click();
  await p.locator(".dp-i", { hasText: "カフェ" }).click();
  ok((await lines(p)).join() === "一行目,□ カフェ,二行目,箇条,□ 14:00 歯医者", "カーソルのある行の下に入る（行の途中に割り込まない）", await lines(p));
  await p.keyboard.type("！");
  ok((await lines(p))[1] === "□ カフェ！", "続けて打つと、入れた行の後ろに書ける", await lines(p));
  await p.locator("#contentEditor li").click();
  await p.locator(".dp-i", { hasText: "<img" }).click();
  const after = await p.evaluate(() => { const u = document.querySelector("#contentEditor ul"); return { li: u.innerText.trim(), next: u.nextElementSibling.innerText, img: document.querySelectorAll("#contentEditor img").length }; });
  ok(after.li === "箇条" && after.next === "□ <img src=x onerror=window.__xss=1>" && !after.img && !(await p.evaluate(() => window.__xss)), "箇条書きの中には入れず、その下へ。タグは文字のまま", after);
  // 日付を変える
  await p.fill("#editorDate", F); await p.locator("#editorDate").blur();
  ok(await until(async () => JSON.stringify(await panel(p)) === JSON.stringify({ "予定": ["□ 年賀状"] })), "日記の日付を変えると、その日の分に替わる", await panel(p));
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("d3 ロック・たたむ・多い日", async (ok) => {
  const many = { "tasks:v1": { items: Array.from({ length: 40 }, (_, i) => task("n" + i, "用事" + p2(i), { date: Y })), deleted: [], gdel: [] } };
  const ctx = await device({ ...many, diaryEntries: [entry("e1", Y, "<div>あ</div>")] }, { contextOptions: { viewport: { width: 1280, height: 620 } } });
  const p = await diary(ctx);
  await pick(p, Y);
  ok((await p.locator(".dp-i").count()) === 12 && (await p.textContent(".dp-more")) === "ほか28件", "多い日は12件と「ほか◯件」", [await p.locator(".dp-i").count()]);
  const h = await p.evaluate(() => document.getElementById("contentEditor").getBoundingClientRect().height);
  ok(h >= 200, "低い画面でも本文の欄が潰れない", h);
  await p.click(".dp-more");
  ok((await p.locator(".dp-i").count()) === 40, "押すと全部出る");
  await p.click(".dp-t");
  ok(!(await p.locator(".dp-body").isVisible()), "見出しを押すとたためる");
  await p.reload(); await p.waitForSelector("#calendarDays .calendar-day"); await sleep(300); await pick(p, Y);
  ok((await p.locator("#dayPlan").count()) === 1 && !(await p.locator(".dp-body").isVisible()), "たたんだことを覚えている");
  await p.click(".dp-t");
  ok(await p.locator(".dp-body").isVisible(), "もう一度押すと開く");
  await p.evaluate(async () => { document.getElementById("encNewPass").value = "abcd1234"; document.getElementById("encNewPass2").value = "abcd1234"; await applyPassphrase(); });
  await p.reload(); await p.waitForSelector("#editorSection"); await sleep(500);
  ok(await p.evaluate(() => appLocked), "（準備）ロックされた");
  await p.evaluate((d) => { newEntryDefaultDate = d; renderEditor(); renderDayPlan(); }, Y);
  ok((await p.locator("#dayPlan").count()) === 0, "ロック中は出さない");
  await p.evaluate(async () => { document.getElementById("unlockPass").value = "abcd1234"; await submitUnlock(); });
  await pick(p, Y);
  ok((await p.locator("#dayPlan").count()) === 1, "解除すると出る");
  await ctx.close();
});

section("d4 ほかのタブでの変更が届く", async (ok) => {
  const ctx = await device({ ...PLAN, diaryEntries: [entry("e1", T, "<div>書いてある</div>")] });
  const p = await diary(ctx), q = await open(ctx, "tasks.html", "#nt");
  await pick(p, T);
  await p.bringToFront(); await p.click("#contentEditor"); await p.keyboard.press("Control+End"); await p.keyboard.type("途中の文");
  await q.evaluate(() => document.querySelector('[data-ck="e"]').click());
  ok(await until(async () => ((await panel(p))["終えたこと"] || []).some((s) => /歯医者/.test(s))), "タスクを終えると、開いたままの日記の欄に出る", await panel(p));
  ok((await p.evaluate(() => document.activeElement.id)) === "contentEditor", "本文からカーソルが外れない");
  await p.keyboard.type("の続き");
  ok((await lines(p)).join() === "書いてある途中の文の続き", "書いている文はそのまま", await lines(p));
  ok(p.errs.length + q.errs.length === 0, "エラーなし", [p.errs, q.errs]);
  await ctx.close();
});

section("d5 カレンダーの印", async (ok) => {
  const ctx = await device({ "tasks:v1": { items: [task("t", "タスクの予定", { date: T }), task("u", "終えた", { date: T, done: true, doneAt: NOW })], deleted: [], gdel: [] },
    "kininari:data:v2": { memos: [memo("m", "メモの予定", { date: T })], notebooks: [] } });
  const p = await diary(ctx);
  const items = await p.evaluate(() => [...document.querySelectorAll(".kn-cal-item")].map((b) => b.textContent));
  ok(items.length === 2 && items.every((s) => s.startsWith(T.slice(5).replace("-", "/"))) && items.join().includes("タスクの予定") && items.join().includes("メモの予定"), "今月の一覧に、タスクと気になり帳の両方（終えたものは出さない）", items);
  ok((await p.getAttribute(".kn-task-dot", "title")) === "タスクの予定\nメモの予定", "日付の印にも両方", await p.getAttribute(".kn-task-dot", "title"));
  const to = await p.evaluate(async () => { const got = []; window.addEventListener("message", (e) => e.data && e.data.knTab && got.push(e.data.knTab)); document.querySelectorAll(".kn-cal-item").forEach((b) => b.click()); await new Promise((r) => setTimeout(r, 200)); return got.sort().join(); });
  ok(to === "kininari,tasks", "押すと、それぞれのアプリへ移る", to);
  // 多い月
  await put(ctx, { "tasks:v1": { items: Array.from({ length: 30 }, (_, i) => task("n" + i, "用事" + p2(i), { date: T })), deleted: [], gdel: [] } });
  const count = () => p.locator(".kn-cal-item").count();
  ok(await until(async () => (await count()) === 8) && (await p.textContent(".kn-cal-more")) === "ほか23件を見る", "多い月は8件と「ほか◯件を見る」", await count());
  await p.click(".kn-cal-more");
  ok((await count()) === 31 && (await p.locator(".kn-cal-more").count()) === 0, "押すと全部出る", await count());
  await pick(p, T);
  ok((await count()) === 31, "日付を押しても、開いたまま", await count());
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("d6 スマホ", async (ok) => {
  const long = "とても長い題名のタスクがここに入ったときに横にはみ出さないかどうかを確かめるための文です";
  const v = JSON.parse(JSON.stringify(PLAN)); v["tasks:v1"].items.push(task("L", long, { date: Y }), task("L2", "A".repeat(90), { date: Y }));
  const ctx = await device({ ...v, diaryEntries: [entry("e1", T, "<div>あ</div>")] }, { contextOptions: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true } });
  const p = await diary(ctx);
  await pick(p, Y);
  const fit = () => p.evaluate(() => { const o = document.getElementById("dayPlan").getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("#dayPlan button")].every((b) => { const r = b.getBoundingClientRect(); return r.left >= o.left && r.right <= o.right + 0.5; }); });
  ok(await fit(), "長い題名でも、横にはみ出さない（日記の無い日）");
  ok(await until(() => p.evaluate(() => { const r = document.getElementById("dayPlan").getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight - 100; })), "日付を押すと、欄が見える所まで動く");
  await pick(p, T);
  ok(await fit(), "長い題名でも、横にはみ出さない（日記のある日）");
  await p.locator(".dp-i", { hasText: "歯医者" }).tap();
  ok((await lines(p)).join() === "あ,□ 14:00 歯医者" && (await p.evaluate(() => document.activeElement.id)) !== "contentEditor", "押しても、キーボードは出さない（本文を選び直さない）", await lines(p));
  await p.locator(".dp-i", { hasText: "カフェ" }).tap();
  ok((await lines(p)).join() === "あ,□ 14:00 歯医者,□ カフェ", "続けて押すと、押した順に並ぶ", await lines(p));
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

/* ── h 入口 ─────────────────────────────────────── */
section("h1 入口: ほかの端末の分が届く", async (ok) => {
  const drive = createFakeDrive();
  const pc = await device({ ...login(), ...store([task("r", "PCで終えたタスク", { date: T, done: true, doneAt: at(0, 0, 2), updatedAt: NOW })]) }, { drive });
  const A = await open(pc, "tasks.html", "#nt"); await syncNow(A); await pc.close();
  const loadedApps = (p) => p.evaluate(() => ["tasks", "kininari", "autogenic", "anshitsu", "bgm"].filter((a) => document.getElementById("frame-" + a).getAttribute("src")).join());
  const hub = async (values) => {
    const ctx = await device(values, { drive });
    const p = await open(ctx, "index.html", "#frame-diary");
    const f = await (await p.waitForSelector("#frame-diary")).contentFrame();
    await f.waitForSelector("#calendarDays .calendar-day"); await sleep(400);
    return { ctx, p, f };
  };
  const run = async () => {
    const { ctx, p, f } = await hub(login());
    ok((await loadedApps(p)) === "", "日付を開くまでは、ほかのアプリを読み込まない", await loadedApps(p));
    await f.evaluate((d) => writeOnDate(d), T);
    await f.waitForSelector("#contentEditor"); await f.click("#contentEditor");
    ok(await until(async () => (((await panel(f)) || {})["終えたこと"] || []).some((s) => /PCで終えたタスク/.test(s)), 15000), "日付を開くと、PC で終えたタスクが裏の同期で届いて出る", await panel(f));
    ok(await until(async () => (await loadedApps(p)) === "tasks,kininari,autogenic,anshitsu", 12000), "4つのアプリを順に読み込む（音は要らない）", await loadedApps(p));
    await sleep(1500);
    ok((await p.evaluate(() => document.activeElement.id)) === "frame-diary" && (await f.evaluate(() => document.activeElement.id)) === "contentEditor", "裏で読み込んでも、本文からカーソルが外れない");
    ok((await p.evaluate(() => document.querySelector(".appframe.active").id)) === "frame-diary", "表示しているタブは日記帳のまま");
    ok(p.errs.length === 0, "エラーなし", p.errs);
    await ctx.close();
  };
  const no = async (label, values) => {
    const { ctx, p, f } = await hub(values);
    await f.evaluate((d) => selectDate(d), T); await sleep(3000);
    ok((await loadedApps(p)) === "", label, await loadedApps(p));
    await ctx.close();
  };
  // 取り込みは、全部のアプリを止めてから書く。その間に裏の読み込みが開くと、古い内容で上書きされうる
  const stop = async () => {
    const { ctx, p, f } = await hub(login());
    await f.evaluate((d) => selectDate(d), T); await sleep(300);
    const q = await ctx.newPage(); await q.goto(BASE + "__blank.html");
    await q.evaluate(() => new BroadcastChannel("nk-shell").postMessage({ nkImport: "start" }));   // 別のウィンドウで取り込みを始めた
    await sleep(3500);
    const src = await p.evaluate(() => [...document.querySelectorAll(".appframe")].map((x) => x.getAttribute("src")).filter((s) => s && s !== "about:blank"));
    ok(src.length === 0, "バックアップの取り込みが始まったら、裏の読み込みもやめる", src);
    await ctx.close();
  };
  await Promise.all([run(), stop(), no("ログインしていないときは読み込まない", {}), no("自動同期を切っているときは読み込まない", { ...login(), "shared:nksync:auto": "0" })]);
});

/* 節どうしは端末も Drive も別なので、並べて動かす（4つずつ）。結果は節ごとにまとめて出す */
const queue = sections.slice();
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let s; (s = queue.shift());) {
    const out = [], ok = (cond, label, extra) => { out.push([cond, label, extra]); return !!cond; };
    try { await s[1](ok); } catch (e) { ok(false, "途中で止まった", String(e && e.stack || e).split("\n").slice(0, 4).join(" | ")); }
    console.log("\n■ " + s[0]);
    out.forEach((a) => checker.ok(...a));
  }
}));
await browser.close();
await server.close();
checker.done();
