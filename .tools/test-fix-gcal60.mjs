/* ============================================================
   日記帳: Googleカレンダーの予定を並べる（v60）
     node .tools/test-fix-gcal60.mjs         … 全部（30秒ほど。節ごとに並べて動かす）
     node .tools/test-fix-gcal60.mjs g3 h    … 名前に含む節だけ

   画面の中の「今日」は 2026-12-24（木）の正午に固定する。Google は .tools/lib/fake-drive.mjs の偽物（drive.cal）。
   g1 「この日の予定と実績」: 文の形・並び・日をまたぐ予定・出さない予定・押すと本文に入る
   g2 カレンダーの印と「今月の予定」: 今日から先だけ・くり返しは1行・押すとその日・月を動かすと読む・頼み方
   g3 タスク・気になり帳から登録した予定を重ねて出さない
   g4 ログイン・自動同期・読み直し・チェックを外す
   g5 読めないとき: 権限なし（Drive のログインは切らない）・期限切れ・通信・置き場がいっぱい・別のアカウント・壊れた控え
   g6 ロック中は出さない・読まない    g7 スマホ・キーボード・別のタブ
   h1 入口から
   ============================================================ */
process.env.TZ = "Asia/Tokyo";
import { ROOT, startServer, launch, newDevice, collectErrors, makeChecker, sleep, waitFor } from "./lib/harness.mjs";
import { createFakeDrive } from "./lib/fake-drive.mjs";

const ONLY = process.argv.slice(2);
const checker = makeChecker("test-fix-gcal60");
const server = await startServer(process.env.GCAL_ROOT || ROOT);
const BASE = server.url;
const browser = await launch();
const T = "2026-12-24", NOON = Date.parse(T + "T12:00:00+09:00"), MIN = 60000;
const AU = "https://www.googleapis.com/auth/", SCOPE = ["drive.file", "drive.appdata", "calendar.events"].map((x) => AU + x).join(" ");
const until = async (fn, ms = 8000) => { try { await waitFor(fn, { timeout: ms }); return true; } catch (e) { return false; } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ── Google の形の予定 ─────────────────────────────── */
let seq = 0;
const dt = (s) => ({ dateTime: s.replace(" ", "T") + ":00+09:00", timeZone: "Asia/Tokyo" });
const timed = (summary, a, b, o = {}) => ({ id: "ev" + (++seq), status: "confirmed", summary, start: dt(a), end: dt(b), ...o });
const allday = (summary, a, b, o = {}) => ({ id: "ev" + (++seq), status: "confirmed", summary, start: { date: a }, end: { date: b }, ...o });
const task = (id, title, o = {}) => ({ id, title, note: "", date: "", time: "", rep: "", done: false, doneAt: 0, gcalEventId: "", createdAt: 1, updatedAt: 1, ...o });
const memo = (id, title, o = {}) => ({ id, title, body: "", category: "やること", tags: [], links: [], date: null, attachments: [], done: false, pinned: false, createdAt: 1, updatedAt: 1, ...o });
const entry = (date, content = "あ") => ({ id: "e" + date, date, title: "題", content, contentFormat: "html", tags: [], createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" });
const tasks = (items, o = {}) => ({ "tasks:v1": { items, deleted: [], gdel: [], log: [], ...o } });

const login = (exp = NOON + 3600e3, scope = SCOPE) => ({ "shared:gd:cid": "test-client", "shared:gd:token": { token: "fake." + Buffer.from(scope).toString("base64"), exp, scope } });
async function device(values = {}, { items = [], contextOptions = {}, now = NOON } = {}) {
  const drive = createFakeDrive(); drive.cal.items = items;
  const ctx = await newDevice(browser, { drive, contextOptions: { viewport: { width: 1300, height: 900 }, timezoneId: "Asia/Tokyo", ...contextOptions } });
  ctx.drive = drive; ctx.cal = drive.cal;
  if (now) await ctx.clock.setFixedTime(now);
  await ctx.route(/\/__blank\.html$/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  await put(ctx, values);
  return ctx;
}
async function put(ctx, values) {
  const p = await ctx.newPage();
  await p.goto(BASE + "__blank.html");
  await p.evaluate((o) => { for (const k in o) { if (o[k] === null) localStorage.removeItem(k); else localStorage.setItem(k, typeof o[k] === "string" ? o[k] : JSON.stringify(o[k])); } }, values);
  await p.close();
}
async function diary(ctx) {
  const p = await ctx.newPage();
  p.errs = collectErrors(p);
  p.on("dialog", (d) => d.accept().catch(() => {}));
  await p.goto(BASE + "diary.html");
  await p.waitForFunction(() => document.querySelector("#calendarDays .calendar-day") && window.knOverlay && window.google && google.accounts && google.accounts.oauth2 && !document.getElementById("gcalLine").hidden);
  await sleep(300);
  return p;
}
const quiet = (p) => until(() => p.evaluate(() => document.getElementById("gcalBtn").getAttribute("aria-disabled") !== "true"));
const pick = async (p, d) => { await p.evaluate((x) => selectDate(x), d); await sleep(120); await quiet(p); };
const panel = (p, k = "カレンダー") => p.evaluate((l) => { const g = [...document.querySelectorAll("#dayPlan .dp-g")].find((x) => x.querySelector(".dp-l").textContent === l); return g ? [...g.querySelectorAll(".dp-i")].map((b) => b.textContent) : null; }, k);
const lines = (p) => p.evaluate(() => document.getElementById("contentEditor").innerText.split("\n").map((s) => s.trim()).filter(Boolean));
const month = (p) => p.evaluate(() => [...document.querySelectorAll(".kn-cal-item")].map((b) => b.textContent));
const marks = (p) => p.evaluate(() => { const o = {}; document.querySelectorAll("#calendarDays button").forEach((b) => { const d = b.querySelectorAll(".kn-task-dot"); if (d.length) o[b.firstChild.textContent] = (d[0].classList.contains("cal") ? "○" : "●") + (d.length > 1 ? "×" + d.length : ""); }); return o; });
const btn = (p) => p.textContent("#gcalBtn");
const ls = (p, k) => p.evaluate((key) => JSON.parse(localStorage.getItem(key) || "null"), k);
const toast = (p) => p.evaluate(() => [...document.querySelectorAll("#toastRegion .toast")].map((t) => t.textContent).join("|"));
const asked = (p) => p.evaluate(() => (window.__fakeGisCalls || []).length);

const sections = [];
const section = (name, fn) => { if (!ONLY.length || ONLY.some((o) => name.includes(o))) sections.push([name, fn]); };

section("g1 この日の予定と実績", async (ok) => {
  const ctx = await device({ ...login(), ...tasks([task("a", "部屋のそうじ", { date: T })]), diaryEntries: [entry("2026-12-23", "<div>一行目</div>")] }, { items: [
    timed("歯医者", "2026-12-24 10:00", "2026-12-24 11:00"), timed("朝の用事", "2026-12-24 09:05", "2026-12-24 09:30"),
    allday("結婚記念日", "2026-12-24", "2026-12-25"), allday("旅行", "2026-12-23", "2026-12-26"), allday("年越し", "2026-12-30", "2027-01-03"),
    timed("夜勤", "2026-12-23 22:00", "2026-12-24 06:00"), timed("0時まで", "2026-12-24 21:00", "2026-12-25 00:00"), timed("合図だけ", "2026-12-24 13:00", "2026-12-24 13:00"),
    timed("断った会議", "2026-12-24 14:00", "2026-12-24 15:00", { attendees: [{ email: "x@example.com", responseStatus: "accepted" }, { self: true, responseStatus: "declined" }] }),
    timed("出る会議", "2026-12-24 16:00", "2026-12-24 17:00", { attendees: [{ email: "x@example.com", responseStatus: "declined" }, { self: true, responseStatus: "accepted" }] }),
    allday("自宅", "2026-12-24", "2026-12-25", { eventType: "workingLocation" }), timed(undefined, "2026-12-24 18:00", "2026-12-24 19:00"),
    timed("<img src=x onerror=window.__xss=1>", "2026-12-24 20:00", "2026-12-24 20:30"), timed("取り消し", "2026-12-24 08:00", "2026-12-24 09:00", { status: "cancelled" })] });
  const p = await diary(ctx);
  await pick(p, T);
  const g = await panel(p);
  ok(same(g, ["📅 旅行（12/23〜12/25）", "📅 12/23 22:00〜12/24 6:00 夜勤", "📅 結婚記念日", "📅 9:05〜9:30 朝の用事", "📅 10:00〜11:00 歯医者", "📅 13:00 合図だけ", "📅 16:00〜17:00 出る会議", "📅 18:00〜19:00 (無題)", "📅 20:00〜20:30 <img src=x onerror=window.__xss=1>", "📅 21:00〜24:00 0時まで"]),
    "終日・前の日からの続きが先、あとは時刻の順。断った予定・勤務場所・取り消しは出さない", g);
  ok(same(await panel(p, "まだのこと"), ["□ 部屋のそうじ"]) && /カレンダー 10・まだのこと 1/.test(await p.textContent(".dp-sum")), "タスクも今までどおり出る", await p.textContent(".dp-sum"));
  ok((await p.locator("#dayPlan img, #kn-cal-tasks img").count()) === 0 && !(await p.evaluate(() => window.__xss)), "題名に書かれたタグは、文字のまま");
  await pick(p, "2026-12-25");
  ok(same(await panel(p), ["📅 旅行（12/23〜12/25）"]), "0時に終わる予定は次の日に出ない。終日の予定は最終日まで出る", await panel(p));
  await pick(p, "2026-12-26");
  ok((await p.locator("#dayPlan").count()) === 0, "終日の予定の、次の日には出ない");
  await pick(p, "2027-01-02");
  ok(await until(async () => same(await panel(p), ["📅 年越し（2026/12/30〜1/2）"])), "開いた日の月も読む。年をまたぐ予定は年も書く", await panel(p));
  // 押すと本文に入る
  await pick(p, "2026-12-23");
  await p.locator(".dp-i", { hasText: "夜勤" }).click();
  ok(same(await lines(p), ["一行目", "📅 12/23 22:00〜12/24 6:00 夜勤"]), "押すと本文に入る", await lines(p));
  await p.click(".dp-all");
  ok(same(await lines(p), ["一行目", "📅 12/23 22:00〜12/24 6:00 夜勤", "📅 旅行（12/23〜12/25）"]), "「まとめて書く」は、まだ書いていないものだけ", await lines(p));
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("g2 印と今月の予定", async (ok) => {
  const yoga = ["03", "10", "17", "24", "31"].map((d) => timed("ヨガ", `2026-12-${d} 19:00`, `2026-12-${d} 20:00`, { recurringEventId: "yy" }));
  const ctx = await device({ ...login(), ...tasks([task("a", "年賀状", { date: "2026-12-25" }), task("b", "過ぎたまま", { date: "2026-12-15" })]) }, { items: [...yoga,
    timed("前の週の用事", "2026-12-15 10:00", "2026-12-15 11:00"), allday("旅行", "2026-12-22", "2026-12-27"), timed("夜勤", "2026-12-28 22:00", "2026-12-29 06:00"),
    allday("帰省", "2026-12-30", "2027-01-03"), timed("来月の用事", "2027-01-15 10:00", "2027-01-15 11:00"), timed("先月の用事", "2026-11-15 10:00", "2026-11-15 11:00")] });
  const p = await diary(ctx); await quiet(p);
  const q = ctx.cal.log[0] || {};
  ok(ctx.cal.log.length === 1 && q.singleEvents === "true" && q.orderBy === "startTime" && q.maxAttendees === "1" && Date.parse(q.timeMin) <= Date.parse("2026-12-01T00:00:00+09:00") && Date.parse(q.timeMax) === Date.parse("2027-01-01T00:00:00+09:00"),
    "開くと、出している月の分だけを1回で頼む", ctx.cal.log);
  ok(same(await marks(p), { 3: "○", 10: "○", 15: "●", 17: "○", 22: "○", 23: "○", 24: "○", 25: "●", 26: "○", 28: "○", 29: "○", 30: "○", 31: "○" }), "印: タスクのある日は赤、カレンダーだけの日は白抜き。続く日にも付く", await marks(p));
  const m = await month(p);
  ok(same(m, ["12/15過ぎたまま", "12/24📅 旅行（12/26まで）", "12/24📅 19:00 ヨガほか1回", "12/25年賀状", "12/28📅 22:00 夜勤", "12/30📅 帰省（2027/1/2まで）"]), "今月の予定: 今日から先だけ。同じ予定のくり返しは1行", m);
  ok(/タスク・気になり帳・カレンダー/.test(await p.textContent(".kn-cal-h")), "見出しにもカレンダーと出る");
  await p.locator(".kn-cal-item", { hasText: "夜勤" }).click(); await sleep(200);
  ok(/12月28日の日記はまだありません/.test(await p.textContent("#editorSection")) && same(await panel(p), ["📅 12/28 22:00〜12/29 6:00 夜勤"]), "押すと、その日を開く", await panel(p));
  await p.evaluate(() => changeMonth(1)); await quiet(p);
  ok(await until(async () => same(await month(p), ["01/01📅 帰省（1/2まで）", "01/15📅 10:00 来月の用事"])) && ctx.cal.log.length === 2, "次の月へ動かすと、その月を読む", [await month(p), ctx.cal.log.length]);
  await p.evaluate(() => { changeMonth(-1); changeMonth(-1); }); await quiet(p);
  ok(await until(async () => same(await marks(p), { 15: "○" })) && (await month(p)).length === 0, "過ぎた月は印だけ（今月の予定には出さない）", [await marks(p), await month(p)]);
  const n = ctx.cal.log.length;
  await p.evaluate(() => { changeMonth(1); changeMonth(1); changeMonth(-1); }); await sleep(300);
  ok(ctx.cal.log.length === n && (await month(p)).length === 6, "読んだばかりの月は、読み直さない", ctx.cal.log.length - n);
  await p.evaluate(() => { document.querySelector("#calendarDays button:nth-of-type(5)").focus(); knOverlay(); });
  ok(await p.evaluate(() => document.activeElement.classList.contains("calendar-day")), "予定が届いて描き直しても、選んでいる日付のボタンはそのまま");
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("g3 重ねて出さない", async (ok) => {
  const items = [timed("歯医者", "2026-12-24 15:00", "2026-12-24 16:00", { id: "L1" }), allday("済んだ用事", "2026-12-23", "2026-12-24", { id: "L2" }), allday("カフェに行く", "2026-12-24", "2026-12-25", { id: "L3" }),
    allday("カレンダー側で動かした", "2026-12-26", "2026-12-27", { id: "L4" }), allday("延ばした用事", "2026-12-22", "2026-12-23", { id: "L5" }), allday("昔の用事", "2026-12-24", "2026-12-25", { id: "old" }),
    timed("会議", "2026-12-24 10:00", "2026-12-24 11:00"), timed("会議", "2026-12-24 17:00", "2026-12-24 18:00"), timed("名前を直した予定", "2026-12-24 09:00", "2026-12-24 10:00", { id: "L6" })];
  const ctx = await device({ ...login(), ...tasks([
    task("1", "歯医者", { date: T, time: "15:00", gcalEventId: "L1" }), task("2", "済んだ用事", { date: "2026-12-23", gcalEventId: "L2", done: true, doneAt: NOON - 1440 * MIN }),
    task("4", "カレンダー側で動かした", { date: "2026-12-25", gcalEventId: "L4" }), task("5", "延ばした用事", { date: "2026-12-29", was: ["2026-12-22"], gcalEventId: "L5" }),
    task("6", "会議", { date: T, time: "10:00" }), task("7", "タスクの名前", { date: T, time: "9:00", gcalEventId: "L6" })],
    { log: [{ id: "z", title: "昔の用事", date: T, doneAt: NOON - 100 * MIN }] }),
  "kininari:data:v2": { memos: [memo("m", "カフェに行く", { date: T, gcalEventId: "L3" })], notebooks: [] } }, { items });
  const p = await diary(ctx);
  await pick(p, T);
  ok(same(await panel(p), ["📅 17:00〜18:00 会議"]), "登録した予定・同じ題名と時刻のものは、タスク・メモのほうだけ。時刻の違う「会議」は出す", await panel(p));
  await pick(p, "2026-12-23"); ok((await panel(p)) === null && (await panel(p, "終えたこと")).length === 1, "終えたタスクの予定も重ねない", await panel(p));
  await pick(p, "2026-12-22"); ok((await panel(p)) === null, "延ばす前の日に残っている予定も重ねない（「できなかったこと」に出ている）");
  await pick(p, "2026-12-26"); ok(same(await panel(p), ["📅 カレンダー側で動かした"]), "カレンダーの側で日を動かしたら、動かした先の日には出す", await panel(p));
  ok(same((await month(p)).filter((x) => /📅/.test(x)), ["12/24📅 17:00 会議", "12/26📅 カレンダー側で動かした"]), "今月の予定でも重ねない", await month(p));
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("g4 ログインと読み直し", async (ok) => {
  const items = [timed("歯医者", "2026-12-24 10:00", "2026-12-24 11:00")];
  const ctx = await device({ "shared:gd:cid": "test-client" }, { items }), p = await diary(ctx);
  await pick(p, T);
  ok((await btn(p)) === "↻ 押してつなぐ" && ctx.cal.log.length === 0 && (await asked(p)) === 0 && (await p.locator("#dayPlan").count()) === 0, "ログインしていないとき: 勝手に読まない・ログイン画面も出さない", await btn(p));
  await p.click("#gcalBtn");
  ok(await until(async () => same(await panel(p), ["📅 10:00〜11:00 歯医者"])) && (await btn(p)) === "↻ 更新（12:00）", "「押してつなぐ」で、ログインして読む", await btn(p));
  const calls = await p.evaluate(() => window.__fakeGisCalls);
  ok(calls.length === 1 && calls[0].activation && same(calls[0].scope.split(" ").sort(), SCOPE.split(" ").sort()), "頼む権限は今までと同じ（増やさない）", calls);
  // 時間がたったら読み直す
  items.push(timed("増えた予定", "2026-12-24 14:00", "2026-12-24 15:00"));
  await ctx.clock.setFixedTime(NOON + 5 * MIN); await p.evaluate(() => paintDriveChip()); await sleep(200);
  ok(ctx.cal.log.length === 1, "10分たつまでは読み直さない");
  await ctx.clock.setFixedTime(NOON + 11 * MIN); await p.evaluate(() => paintDriveChip());
  ok(await until(async () => ((await panel(p)) || []).length === 2) && (await btn(p)) === "↻ 更新（12:11）", "10分たったら、静かに読み直す", await btn(p));
  // 期限が切れた
  await ctx.clock.setFixedTime(NOON + 90 * MIN); await p.reload(); await p.waitForFunction(() => window.knOverlay && !document.getElementById("gcalLine").hidden); await sleep(300);
  const n = ctx.cal.log.length; await pick(p, T);
  ok(ctx.cal.log.length === n && ((await panel(p)) || []).length === 2 && (await p.evaluate(() => document.getElementById("gcalBtn").classList.contains("need"))) && /ログインが切れています/.test(await p.getAttribute("#gcalBtn", "title")), "ログインが切れても、読んだ予定は見られる", await btn(p));
  await p.evaluate(() => { window.__fakeGis = { mode: "cancel" }; }); await p.click("#gcalBtn");
  ok(await until(async () => /ログイン画面を開けませんでした|キャンセル/.test(await toast(p))) && (await panel(p)).length === 2 && (await quiet(p)), "ログインをやめたら、その旨を出して、予定はそのまま", await toast(p));
  // 別のアプリがログインしたら、押さなくても読む
  await p.evaluate(() => { window.__fakeGis = null; }); await put(ctx, login(NOON + 200 * MIN));
  ok(await until(() => ctx.cal.log.length === n + 1), "ほかのアプリがつなぎ直したら、押さなくても読む", ctx.cal.log.length - n);
  // 自動同期が OFF
  await quiet(p); await put(ctx, { "shared:nksync:auto": "0" }); await ctx.clock.setFixedTime(NOON + 110 * MIN);
  await p.evaluate(() => { paintDriveChip(); changeMonth(1); }); await sleep(300);
  ok(ctx.cal.log.length === n + 1 && (await btn(p)) === "↻ 読み込む", "自動同期が OFF なら、自分からは読まない", [ctx.cal.log.length - n, await btn(p)]);
  await p.click("#gcalBtn"); await quiet(p);
  ok(ctx.cal.log.length === n + 3 && (await btn(p)) === "↻ 更新（13:50）", "押せば読む（出している月と、開いている日の月）", [ctx.cal.log.length - n, await btn(p)]);
  await p.evaluate(() => changeMonth(-1));
  // チェックを外す
  await p.click("#gcalOn");
  ok((await panel(p)) === null && same(await marks(p), {}) && (await ls(p, "diary:gcal:v1")) === null && !(await p.locator("#gcalBtn").isVisible()), "チェックを外すと、出すのをやめて、残していた予定も消す", await marks(p));
  await put(ctx, { "shared:nksync:auto": "1" }); await p.reload(); await p.waitForFunction(() => window.knOverlay && !document.getElementById("gcalLine").hidden); await sleep(400);
  ok(ctx.cal.log.length === n + 3 && !(await p.isChecked("#gcalOn")), "開き直しても、外したまま。読みにも行かない", ctx.cal.log.length - n);
  await p.click("#gcalOn");
  ok(await until(async () => same(await marks(p), { 24: "○" })) && (await btn(p)) === "↻ 更新（13:50）", "付け直すと、すぐ読む", [await marks(p), await btn(p)]);
  // 読んでいる途中で外す
  ctx.cal.delay = 500; await p.click("#gcalBtn"); await p.click("#gcalOn"); await sleep(900);
  ok((await ls(p, "diary:gcal:v1")) === null && same(await marks(p), {}), "読んでいる途中で外したら、届いた予定は残さない");
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("g5 読めないとき", async (ok) => {
  const items = [timed("歯医者", "2026-12-24 10:00", "2026-12-24 11:00")];
  const quietErr = (p) => p.errs.filter((e) => !/Failed to load resource/.test(e));
  {
    const ctx = await device(login(), { items }); ctx.cal.status = 403; ctx.cal.reason = "accessNotConfigured";
    const p = await diary(ctx); await quiet(p);
    ok((await btn(p)) === "⚠ 読めません" && /Google Calendar API/.test(await p.getAttribute("#gcalBtn", "title")) && (await toast(p)) === "", "許可が無い: 行に出すだけ（知らせは出さない）", [await btn(p), await toast(p)]);
    ok(!!(await ls(p, "shared:gd:token")), "許可が無くても、Drive のログインは切らない");
    await p.evaluate(() => { for (let i = 0; i < 5; i++) { paintDriveChip(); renderCalendar(); } }); await ctx.clock.setFixedTime(NOON + 30 * MIN); await p.evaluate(() => paintDriveChip()); await sleep(200);
    ok(ctx.cal.log.length === 1, "何度も読みに行かない", ctx.cal.log.length);
    await p.click("#gcalBtn"); ok(await until(async () => /Google Calendar API/.test(await toast(p))), "押したときは、わけを知らせる", await toast(p));
    ctx.cal.status = 200; await p.click("#gcalBtn"); await quiet(p);
    ok((await btn(p)) === "↻ 更新（12:30）" && same(await marks(p), { 24: "○" }), "設定を直して押せば読める", await btn(p));
    // 期限切れ（Google から 401）
    ctx.cal.status = 401; await p.click("#gcalBtn"); await quiet(p);
    ok((await ls(p, "shared:gd:token")) === null && /期限が切れました/.test(await toast(p)) && same(await marks(p), { 24: "○" }), "期限切れは捨てて、つなぎ直せるようにする。予定は残す", await toast(p));
    ok(quietErr(p).length === 0, "エラーなし", quietErr(p));
    await ctx.close();
  }
  {
    // 通信できない → 静かに。時間を置いてから試す
    const ctx = await device(login(), { items }); let down = true;
    await ctx.route(/\/calendar\/v3\//, (r) => (down ? (ctx.tries = (ctx.tries || 0) + 1, r.abort()) : r.fallback()));
    const p = await diary(ctx); await quiet(p); await p.evaluate(() => { paintDriveChip(); renderCalendar(); }); await sleep(200);
    ok(ctx.tries === 1 && (await toast(p)) === "" && (await btn(p)) === "↻ 読み込む", "通信できないとき: 知らせは出さず、くり返さない", [ctx.tries, await btn(p)]);
    down = false; await ctx.clock.setFixedTime(NOON + 6 * MIN); await p.evaluate(() => paintDriveChip());
    ok(await until(async () => same(await marks(p), { 24: "○" })), "少したってから、また試す");
    // 別のアカウントに替わった
    await p.evaluate(() => changeMonth(1)); await quiet(p); await p.evaluate(() => changeMonth(-1));
    ok(Object.keys((await ls(p, "diary:gcal:v1")).m).length === 2, "月ごとに残す");
    ctx.cal.name = "other@example.com"; ctx.cal.items = [timed("別の人の予定", "2026-12-26 10:00", "2026-12-26 11:00")];
    await p.click("#gcalBtn"); await quiet(p);
    const c = await ls(p, "diary:gcal:v1");
    ok(same(Object.keys(c.m), ["2026-12"]) && same(await marks(p), { 26: "○" }) && !JSON.stringify(c).includes("example.com"), "別のアカウントに替わったら、前の人の予定は消す。アドレスは残さない", c);
    // 数が多い（続きのページ）
    ctx.cal.page = 40; ctx.cal.items = Array.from({ length: 100 }, (_, i) => timed("予定" + i, `2026-12-${String(1 + i % 28).padStart(2, "0")} 10:00`, `2026-12-${String(1 + i % 28).padStart(2, "0")} 11:00`));
    const n = ctx.cal.log.length; await p.click("#gcalBtn"); await quiet(p);
    ok(ctx.cal.log.length === n + 3 && (await ls(p, "diary:gcal:v1")).m["2026-12"].ev.length === 100, "多い月は、続きも読む", ctx.cal.log.length - n);
    await ctx.close();
  }
  {
    // 置き場がいっぱい: 残せなくても、開いている間は出す。描くたびに読み直さない
    const ctx = await device(login(), { items }), p0 = await ctx.newPage();
    await p0.addInitScript(() => { const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === "diary:gcal:v1") throw new DOMException("full", "QuotaExceededError"); return s.call(this, k, v); }; });
    p0.errs = collectErrors(p0); await p0.goto(BASE + "diary.html"); await p0.waitForFunction(() => window.knOverlay && document.querySelector("#calendarDays button")); await sleep(600);
    await pick(p0, "2027-01-05"); await pick(p0, T); await sleep(600);
    ok(same(await panel(p0), ["📅 10:00〜11:00 歯医者"]) && ctx.cal.log.length === 2 && p0.errs.length === 0, "置き場がいっぱいでも出す。くり返し読まない", [await panel(p0), ctx.cal.log.length, p0.errs]);
    await ctx.close();
    // 予定がとても多い月が2つ: 両方は残せないが、どちらも出す。2つのタブで読み直し合わない
    const many = (ym) => Array.from({ length: 480 }, (_, i) => timed(`${i}の` + "予".repeat(110), `${ym}-${String(1 + i % 28).padStart(2, "0")} 10:00`, `${ym}-${String(1 + i % 28).padStart(2, "0")} 11:00`));
    const c5 = await device(login(), { items: [...many("2026-12"), ...many("2027-01")] }), t1 = await diary(c5), t2 = await diary(c5);
    await Promise.all([t1, t2].map((t) => pick(t, "2027-01-05"))); await sleep(1200);
    const size = (await t1.evaluate(() => localStorage.getItem("diary:gcal:v1") || "")).length;
    ok(c5.cal.log.length <= 16 && size > 0 && size <= 150000 && same([Object.keys(await marks(t1)).length, (await panel(t1)).length], [28, 12]), "予定がとても多くても、どちらの月も出る。残す大きさは控えめ・読み直しをくり返さない", [c5.cal.log.length, size, Object.keys(await marks(t1)).length, await panel(t1)]);
    await c5.close();
    // 壊れた控え・大きすぎる控え
    for (const bad of ["{", "[]", '{"m":5}', '{"m":{"2026-12":{"at":"x","ev":[null,{"t":1},{"t":"a","a":"b"}]}}}']) {
      const c3 = await device({ "shared:gd:cid": "x", "diary:gcal:v1": bad }), q = await diary(c3); await pick(q, T);
      ok(q.errs.length === 0 && same(await marks(q), {}), "壊れた控えでも動く: " + bad.slice(0, 30), q.errs);
      await c3.close();
    }
    const m = {}; for (let y = 2020; y < 2026; y++) for (let k = 1; k <= 12; k++) m[`${y}-${String(k).padStart(2, "0")}`] = { at: y * 100 + k, ev: [{ t: "あ".repeat(100), a: `${y}-01-01`, b: `${y}-01-01` }] };
    const c4 = await device({ ...login(), "diary:gcal:v1": { acct: "", m } }, { items }), r = await diary(c4); await quiet(r);
    const left = Object.keys((await ls(r, "diary:gcal:v1")).m).sort();
    ok(left.length === 13 && left.at(-1) === "2026-12" && left[0] === "2025-01", "残すのは13か月分まで（古いものから捨てる）", left);
    await c4.close();
  }
});

section("g6 ロック中", async (ok) => {
  const ctx = await device({ ...login(), diaryEntries: [entry(T)] }, { items: [timed("歯医者", "2026-12-24 10:00", "2026-12-24 11:00")] }), p = await diary(ctx);
  await quiet(p); ok(same(await marks(p), { 24: "○" }), "鍵をかける前は出ている");
  await p.evaluate(async () => { document.getElementById("encNewPass").value = "abcd1234"; document.getElementById("encNewPass2").value = "abcd1234"; await applyPassphrase(); });
  await ctx.clock.setFixedTime(NOON + 30 * MIN); const n = ctx.cal.log.length;
  await p.reload(); await p.waitForFunction(() => window.knOverlay && appLocked); await sleep(500);
  ok(same(await marks(p), {}) && (await month(p)).length === 0 && !(await p.locator("#gcalLine").isVisible()) && ctx.cal.log.length === n, "ロック中は、出さない・読まない", [await marks(p), ctx.cal.log.length - n]);
  await p.evaluate(async () => { document.getElementById("unlockPass").value = "abcd1234"; await submitUnlock(); });
  ok(await until(async () => same(await marks(p), { 24: "○" }) && (await p.locator("#gcalLine").isVisible())), "解除すると出る", await marks(p));
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("g7 スマホ・別のタブ", async (ok) => {
  const items = [timed("とても長い題名の予定がここに入ったときに折り返して全部読めるかどうかを確かめるための文", "2026-12-24 10:00", "2026-12-24 11:00"), timed("B".repeat(110), "2026-12-24 12:00", "2026-12-24 13:00")];
  const ctx = await device(login(), { items, contextOptions: { viewport: { width: 360, height: 700 }, hasTouch: true, isMobile: true } }), p = await diary(ctx);
  await quiet(p); await pick(p, T);
  const fit = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll("#gcalLine *, .kn-cal-item, .dp-i")].every((e) => { const r = e.getBoundingClientRect(); return !r.width || (r.left >= 0 && r.right <= innerWidth); }));
  ok((await fit()) && (await panel(p)).length === 2, "横にはみ出さない");
  const row = await p.evaluate(() => { const a = document.querySelector("#gcalLine label").getBoundingClientRect(), b = document.getElementById("gcalBtn").getBoundingClientRect(); return { one: Math.abs(a.top - b.top) < 6, h: Math.min(a.height, b.height) }; });
  ok(row.one && row.h >= 32, "チェックと「更新」は1行。指で押せる大きさ", row);
  await ctx.close();
  const c2 = await device(login(), { items: [timed("歯医者", "2026-12-24 10:00", "2026-12-24 11:00")] }), a = await diary(c2); await quiet(a);
  const b = await diary(c2); await quiet(b); await pick(b, T);
  ok(c2.cal.log.length === 1 && (await panel(b)).length === 1, "別のタブで読んだ分は、そのまま使う", c2.cal.log.length);
  c2.cal.items = []; await a.click("#gcalBtn"); await quiet(a);
  ok(await until(async () => (await panel(b)) === null && same(await marks(b), {})), "片方で読み直すと、もう片方の画面もそろう", await panel(b));
  await a.click("#gcalOn"); ok(await until(async () => !(await b.isChecked("#gcalOn"))), "チェックを外したことも伝わる");
  // PC の幅でも1行
  ok(await a.evaluate(() => document.getElementById("gcalLine").getBoundingClientRect().height < 45), "PC でも1行");
  // 選んだ日にマウスを置いたままでも、数字が読める
  await b.click(`#calendarDays button[onclick="selectDate('${T}')"]`); await sleep(500);
  const col = await b.evaluate(() => { const e = document.querySelector("#calendarDays .selected"), s = getComputedStyle(e); return [e.matches(":hover"), s.backgroundColor, s.color]; });
  ok(col[0] && col[1] !== "rgba(33, 128, 141, 0.1)" && col[2] === "rgb(255, 255, 255)", "選んだ日にマウスを置いたままでも、白い数字が読める", col);
  ok(a.errs.length + b.errs.length === 0, "エラーなし", [a.errs, b.errs]);
  await c2.close();
});

section("h1 入口から", async (ok) => {
  const now = Date.now(), d = new Date(now), ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const ctx = await device({ "shared:gd:cid": "test-client" }, { now: null, items: [timed("歯医者", ds + " 10:00", ds + " 11:00")] });
  const p = await ctx.newPage(); p.errs = collectErrors(p);
  await p.goto(BASE + "index.html");
  const f = await (await p.waitForSelector("#frame-diary")).contentFrame();
  await f.waitForFunction(() => window.knOverlay && window.google && google.accounts && !document.getElementById("gcalLine").hidden); await sleep(300);
  ok(ctx.cal.log.length === 0, "ログインしていなければ読まない");
  await f.click("#gcalBtn");
  ok(await until(async () => same(Object.values(await marks(f)), ["○"])), "入口の中でも、押してつなげば出る", await marks(f));
  const ids = ctx.drive.byName("diary.json").length;
  ok(ids === 0, "カレンダーのためにつないだだけで、日記を Drive へ送らない", ids);
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

/* 節どうしは端末が別なので、並べて動かす。結果は節ごとにまとめて出す */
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
