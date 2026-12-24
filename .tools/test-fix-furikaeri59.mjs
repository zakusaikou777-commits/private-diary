/* ============================================================
   日記帳: 週・月のふり返りと、表計算用の書き出し（v59）
     node .tools/test-fix-furikaeri59.mjs         … 全部（20秒ほど。節ごとに並べて動かす）
     node .tools/test-fix-furikaeri59.mjs r3 h    … 名前に含む節だけ

   画面の中の「今日」は 2026-12-24（木）の正午に固定する（週は日曜から。年をまたぐ週もある）。
   r1 週: 予定どおり・遅れて・まだ・これから・予定日なし の分け方と件数、練習、日記を書いた日、前の週
   r2 月・前後への移動・今週／今月・週と月の切り替え・年またぎ・覚えておくこと
   r3 書き出し: 中身・文字化けしない印・区切りや引用符・式として動かさない・全部の期間・無いとき
   r4 行を押すとその日を開く・たたむ・ほか◯件・開いたままの更新・題名のタグ・ロック中
   r5 スマホ: はみ出さない・見出しが残る。Esc で閉じて元のボタンへ戻る
   h1 入口: 開くと、まだのアプリを裏で読み込む
   ============================================================ */
process.env.TZ = "Asia/Tokyo";
import fs from "node:fs";
import { ROOT, startServer, launch, newDevice, collectErrors, makeChecker, sleep, waitFor } from "./lib/harness.mjs";
import { createFakeDrive } from "./lib/fake-drive.mjs";

const ONLY = process.argv.slice(2);
const checker = makeChecker("test-fix-furikaeri59");
const server = await startServer(ROOT);
const BASE = server.url;
const browser = await launch();
const TODAY = "2026-12-24", NOON = Date.parse(TODAY + "T12:00:00+09:00");
const at = (d, t) => Date.parse(`${d}T${t}:00+09:00`);
const until = async (fn, ms = 8000) => { try { await waitFor(fn, { timeout: ms }); return true; } catch (e) { return false; } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const task = (id, title, o = {}) => ({ id, title, note: "", date: "", time: "", rep: "", done: false, doneAt: 0, createdAt: 1, updatedAt: 1, ...o });
const fin = (id, title, date, d, t, o = {}) => task(id, title, { date, done: true, doneAt: at(d, t), ...o });
const memo = (id, title, o = {}) => ({ id, title, body: "", category: "やること", tags: [], links: [], date: null, attachments: [], done: false, pinned: false, createdAt: 1, updatedAt: 1, ...o });
const entry = (date) => ({ id: "e" + date, date, title: "題", content: "あ", contentFormat: "html", tags: [], createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" });
const DATA = {
  "tasks:v1": { items: [
    fin("a", "当日に終えた", "2026-12-21", "2026-12-21", "09:12"),
    fin("b", "前の日に終えた", "2026-12-25", "2026-12-24", "08:00"),
    fin("c", "先週の予定を今週終えた", "2026-12-18", "2026-12-20", "10:00"),
    fin("d", "延ばした先の日に終えた", "2026-12-22", "2026-12-22", "18:00", { was: ["2026-12-20", "2026-12-21"] }),
    task("e", "過ぎたまま", { date: "2026-12-22" }),
    task("f", "来週へ延ばした", { date: "2026-12-29", was: ["2026-12-23"] }),
    task("g", "今日のこれから", { date: TODAY, time: "15:00" }),
    task("h", "今週の中で延ばした", { date: "2026-12-26", was: ["2026-12-21"] }),
    fin("i", "予定日なし", "", "2026-12-23", "19:00"),
    fin("j", "先週に終えた", "2026-12-14", "2026-12-14", "12:00"),
    fin("k", "先週の土曜の夜", "2026-12-19", "2026-12-19", "23:59"),
    task("l", "予定日も無く、まだ"),
    fin("m", "今週の予定を先に終えた", "2026-12-26", "2026-12-15", "07:00"),
    task("n", "年明け", { date: "2027-01-02" })],
    log: [fin("z", "=1+1", "2026-03-01", "2026-03-04", "10:05"), fin("y", "カンマ,と\"引用\"", "", "2025-12-31", "09:00")], deleted: [], gdel: [] },
  "kininari:data:v2": { memos: [
    memo("m1", "メモで終えた", { date: "2026-12-23", done: true, doneAt: at("2026-12-23", "20:05"), category: "行きたい" }),
    memo("m2", "いつ終えたか分からない", { date: "2026-12-22", done: true }),
    memo("m3", "日付なしのメモ"), memo("m4", "日付なしで完了", { done: true })], notebooks: [] },
  "autogenic:v1": [{ ts: at("2026-12-21", "07:00"), date: "2026-12-21", sec: 300 }, { ts: at("2026-12-23", "07:00"), date: "2026-12-23", sec: 450 }, { ts: at("2026-12-10", "07:00"), date: "2026-12-10", sec: 600 }],
  "image-streaming:v1": [{ ts: at("2026-12-20", "21:00"), date: "2026-12-20", sec: 600 }],
  diaryEntries: ["2026-12-20", "2026-12-23", "2026-12-19", "2026-12-01"].map(entry)
};
async function device(values = {}, { drive = null, contextOptions = {}, clock = true } = {}) {
  const ctx = await newDevice(browser, { drive, contextOptions: { viewport: { width: 1300, height: 900 }, timezoneId: "Asia/Tokyo", acceptDownloads: true, ...contextOptions } });
  if (clock) await ctx.clock.setFixedTime(NOON);
  await ctx.route(/\/__blank\.html$/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  await put(ctx, values);
  return ctx;
}
async function put(ctx, values) {
  const p = await ctx.newPage();
  await p.goto(BASE + "__blank.html");
  await p.evaluate((o) => { for (const k in o) localStorage.setItem(k, typeof o[k] === "string" ? o[k] : JSON.stringify(o[k])); }, values);
  await p.close();
}
async function diary(ctx, review = true) {
  const p = await ctx.newPage();
  p.errs = collectErrors(p);
  await p.goto(BASE + "diary.html");
  await p.waitForSelector("#calendarDays .calendar-day"); await sleep(300);
  if (review) { await p.click(".rv-open"); await p.waitForSelector("#reviewModal.active .rv-tiles"); }
  return p;
}
/** 画面の中身: { 見出し: ["題名 | 説明"] } */
const view = (p) => p.evaluate(() => { const o = {}; document.querySelectorAll(".rv-g").forEach((g) => { const s = g.querySelector("summary"); o[s.childNodes[1].textContent + " " + s.querySelector("b").textContent] = [...g.querySelectorAll(".rv-row")].map((r) => r.querySelector(".rv-t").textContent + " | " + r.querySelector(".rv-m").firstChild.textContent); }); return o; });
const tiles = (p) => p.evaluate(() => [...document.querySelectorAll(".rv-tile")].map((t) => [...t.children].map((c) => c.textContent).join(" ")));
const range = (p) => p.textContent("#reviewRange");
const csvParse = (text) => { const rows = [[]]; let c = "", q = false; for (let i = 0; i < text.length; i++) { const x = text[i]; if (q) { if (x === '"') { if (text[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += x; } else if (x === '"') q = true; else if (x === ",") { rows.at(-1).push(c); c = ""; } else if (x === "\r") { /* 次の \n で行を閉じる */ } else if (x === "\n") { rows.at(-1).push(c); c = ""; rows.push([]); } else c += x; } rows.pop(); return rows; };
async function save(p, sel) {
  const [dl] = await Promise.all([p.waitForEvent("download", { timeout: 5000 }), p.click(sel)]);
  const text = fs.readFileSync(await dl.path(), "utf8");
  return { name: await p.evaluate(() => [...document.querySelectorAll("#toastRegion .toast")].at(-1).textContent), text, rows: csvParse(text.replace(/^\uFEFF/, "")) };
}

const sections = [];
const section = (name, fn) => { if (!ONLY.length || ONLY.some((o) => name.includes(o))) sections.push([name, fn]); };

section("r1 週の中身", async (ok) => {
  const ctx = await device(DATA), p = await diary(ctx);
  ok((await range(p)) === "2026年 12/20(日) 〜 12/26(土)", "日曜から土曜まで（カレンダーと同じ）", await range(p));
  const v = await view(p);
  ok(same(v["予定どおり終えた 4件"], ["今週の予定を先に終えた | 12/15(火) 7:00 に終えた（予定 12/26(土)）", "当日に終えた | 12/21(月) 9:12 に終えた", "メモで終えた | 12/23(水) 20:05 に終えた", "前の日に終えた | 12/24(木) 8:00 に終えた（予定 12/25(金)）"]),
    "予定どおり: 当日か、それより前に終えたもの", v);
  ok(same(v["遅れて終えた 2件"], ["先週の予定を今週終えた | 予定 12/18(金) → 12/20(日) 10:00 に終えた（2日おくれ）", "延ばした先の日に終えた | 予定 12/20(日) → 12/22(火) 18:00 に終えた（2日おくれ）"]),
    "遅れて: 先週の予定を今週終えたもの。延ばしたものは、はじめの予定日から数える", v);
  ok(same(v["まだ 2件"], ["過ぎたまま | 予定 12/22(火)（2日すぎ）", "来週へ延ばした | 予定 12/23(水) → 12/29(火) に変更"]), "まだ: 過ぎたままのもの・この週の外へ延ばしたもの", v);
  ok(same(v["これから 2件"], ["今日のこれから | 12/24(木) 15:00 の予定", "今週の中で延ばした | 12/26(土) の予定（はじめは 12/21(月)）"]), "これから: 今日から週末まで", v);
  ok(same(v["予定日なしで終えた 1件"], ["予定日なし | 12/23(水) 19:00 に終えた"]) && same(v["終えた日の記録がない 1件"], ["いつ終えたか分からない | 予定 12/22(火)"]) && Object.keys(v).length === 6, "予定日の無いもの・前の版で完了にしたもの", v);
  ok(same(await tiles(p), ["終えたこと 6件 前の週は 3件", "練習 23分 くつろぎ 2回・暗室 1回", "日記を書いた日 2日 7日のうち"]), "件数・練習・日記を書いた日", await tiles(p));
  const bar = await p.evaluate(() => { const b = document.querySelector(".rv-bar"), w = b.getBoundingClientRect().width; return { label: b.getAttribute("aria-label"), part: [...b.children].map((i) => Math.round(i.getBoundingClientRect().width / w * 10)) }; });
  ok(/^予定があったもの 10件: 予定どおり終えた 4件（40%）、遅れて終えた 2件（20%）、まだ 2件（20%）、これから 2件（20%）$/.test(bar.label) && same(bar.part, [4, 2, 2, 2]), "帯の長さと読み上げが件数どおり", bar);
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("r2 月・移動・切り替え", async (ok) => {
  const ctx = await device(DATA), p = await diary(ctx);
  const now = () => p.evaluate(() => { const b = document.getElementById("reviewNow"); return b.textContent + (b.disabled ? "" : "へ"); });
  ok((await now()) === "今週", "今週を見ているあいだ、「今週」は押せない");
  await p.click("#reviewPrev");
  ok((await range(p)) === "2026年 12/13(日) 〜 12/19(土)" && (await tiles(p))[0] === "終えたこと 3件 前の週は 0件", "前の週。土曜の深夜に終えたものは、その週に入る", [await range(p), await tiles(p)]);
  const v = await view(p);
  ok(same(v["遅れて終えた 1件"], ["先週の予定を今週終えた | 予定 12/18(金) → 12/20(日) 10:00 に終えた（2日おくれ）"]), "前の週に予定して、次の週に終えたものは、前の週でも「遅れて」", v);
  ok((await now()) === "今週へ", "「今週」で戻れる"); await p.click("#reviewNow");
  await p.click("#reviewNext");
  ok((await range(p)) === "2026年 12/27(日) 〜 1/2(土)" && Object.values(await view(p)).flat().join().includes("年明け | 1/2(土) の予定") && (await view(p))["これから 2件"], "年をまたぐ週", [await range(p), await view(p)]);
  await p.click('[data-m="month"]');
  ok((await range(p)) === "2026年 12月", "年をまたぐ週から月へ: その週の初日の月", await range(p));
  ok((await now()) === "今月" && (await p.textContent("#reviewOut")) === "この月", "ボタンの言葉も月に替わる", [await now(), await p.textContent("#reviewOut")]);
  ok(same(await tiles(p), ["終えたこと 9件 前の月は 0件", "練習 33分 くつろぎ 3回・暗室 1回", "日記を書いた日 4日 31日のうち"]), "月の件数・練習・日記", await tiles(p));
  await p.click("#reviewNext");
  ok((await range(p)) === "2027年 1月" && (await view(p))["これから 1件"], "次の月（年が替わる）", await range(p));
  await p.click("#reviewPrev"); await p.click("#reviewPrev");
  ok((await range(p)) === "2026年 11月" && /この月に、予定も終えたこともありません/.test(await p.textContent("#reviewBody")), "何も無い月は、その旨を出す", await p.textContent("#reviewBody"));
  await p.click("#reviewNext"); await p.click('[data-m="week"]');
  ok((await range(p)) === "2026年 12/20(日) 〜 12/26(土)", "今月に戻って週へ切り替えると、今週になる", await range(p));
  await p.click('[data-m="month"]'); await p.click(".rv-x"); await p.reload(); await p.waitForSelector("#calendarDays .calendar-day"); await sleep(300); await p.click(".rv-open");
  ok((await range(p)) === "2026年 12月", "週か月かを覚えている", await range(p));
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("r3 書き出し", async (ok) => {
  const ctx = await device(DATA), p = await diary(ctx);
  const w = await save(p, "#reviewOut");
  ok(w.text.startsWith("\uFEFF") && w.text.includes("\r\n") && !/[^\r]\n/.test(w.text), "Excel で文字化けしない印（BOM）と、行の区切り");
  ok(same(w.rows[0], ["種類", "題名", "分類", "結果", "予定日", "変更後の予定日", "予定の時刻", "終えた日", "終えた時刻", "遅れた日数", "練習（分）"]) && w.rows.every((r) => r.length === 11), "見出しと、どの行も11の欄", w.rows[0]);
  const shown = (await p.locator(".rv-row").count());
  ok(w.rows.length === 1 + shown + 3 && shown === 12 && w.name.includes(`${shown + 3}件を書き出しました（ふり返り_2026-12-20_2026-12-26.csv）`), "画面の件数＋練習の回数と同じ", [w.rows.length, shown, w.name]);
  const row = (t) => w.rows.find((r) => r[1] === t);
  ok(same(row("延ばした先の日に終えた"), ["タスク", "延ばした先の日に終えた", "", "遅れて終えた", "2026/12/20", "2026/12/22", "", "2026/12/22", "18:00", "2", ""]), "延ばしたタスク: はじめの予定日と、変更後の予定日", row("延ばした先の日に終えた"));
  ok(same(row("今日のこれから"), ["タスク", "今日のこれから", "", "これから", "2026/12/24", "", "15:00", "", "", "", ""]) && same(row("メモで終えた").slice(0, 5), ["気になり帳", "メモで終えた", "行きたい", "予定どおり", "2026/12/23"]), "予定の時刻・気になり帳の分類", [row("今日のこれから"), row("メモで終えた")]);
  ok(same(w.rows.filter((r) => r[1] === "練習").map((r) => [r[0], r[7], r[8], r[10]]), [["暗室", "2026/12/20", "21:00", "10"], ["くつろぎ", "2026/12/21", "7:00", "5"], ["くつろぎ", "2026/12/23", "7:00", "7.5"]]), "練習は1回ずつ", w.rows.filter((r) => r[1] === "練習"));
  const key = w.rows.slice(1).map((r) => r[7] || r[4]);
  ok(same(key, key.slice().sort()), "日付の順に並ぶ", key);
  await p.click('[data-m="month"]');
  const m = await save(p, "#reviewOut");
  ok(m.name.includes("ふり返り_2026-12.csv"), "月の名前", m.name);
  const a = await save(p, '[data-out="all"]');
  const f = a.rows.find((r) => r[4] === "2026/03/01"), c = a.rows.find((r) => r[7] === "2025/12/31");
  ok(f && f[1] === "'=1+1" && f[3] === "遅れて終えた" && f[9] === "3", "全部の期間には、半年より前の記録も入る。「=」で始まる題名は式として動かさない", f);
  ok(c && c[1] === 'カンマ,と"引用"', "題名のカンマや引用符で、欄がずれない", c);
  ok(a.name.includes("ふり返り_全部_2026-12-24.csv") && !a.rows.some((r) => /日付なし|予定日も無く/.test(r[1])), "予定日も終えた日も無いものは入らない", a.name);
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
  const c2 = await device({}), q = await diary(c2);
  let dl = 0; q.on("download", () => dl++);
  await q.click("#reviewOut"); await q.click('[data-out="all"]'); await sleep(300);
  ok(dl === 0 && /書き出すものがありません/.test(await q.textContent("#toastRegion")), "何も無いときは、空のファイルを作らずに知らせる");
  ok(/この週に、予定も終えたこともありません/.test(await q.textContent("#reviewBody")) && q.errs.length === 0, "データの無い端末でも開ける", q.errs);
  await c2.close();
});

section("r4 押す・たたむ・更新・ロック", async (ok) => {
  const many = JSON.parse(JSON.stringify(DATA));
  for (let i = 0; i < 30; i++) many["tasks:v1"].items.push(fin("p" + i, "薬" + i, "2026-12-23", "2026-12-23", "08:" + String(i).padStart(2, "0")));
  many["tasks:v1"].items.push(task("x", "<img src=x onerror=window.__xss=1>", { date: TODAY }));
  const ctx = await device(many), p = await diary(ctx);
  const n = (k) => p.locator(`.rv-g[data-k="${k}"] .rv-row`).count();
  ok((await n("ontime")) === 10 && /ほか24件を見る/.test(await p.textContent(".rv-more")), "多いときは10件と「ほか◯件」", await n("ontime"));
  await p.click(".rv-more");
  ok((await n("ontime")) === 34, "押すと全部出る", await n("ontime"));
  ok((await p.locator(".rv img").count()) === 0 && !(await p.evaluate(() => window.__xss)), "題名に書かれたタグは、文字のまま");
  await p.click('.rv-g[data-k="ontime"] summary'); await sleep(100);
  const d = JSON.parse(JSON.stringify(many)); d["tasks:v1"].items.find((x) => x.id === "e").done = true; d["tasks:v1"].items.find((x) => x.id === "e").doneAt = NOON;
  await put(ctx, { "tasks:v1": d["tasks:v1"] });
  ok(await until(async () => !!(await view(p))["遅れて終えた 3件"]), "開いたままでも、ほかで終えた分が届く", Object.keys(await view(p)));
  ok(!(await p.evaluate(() => document.querySelector('.rv-g[data-k="ontime"]').open)), "たたんだ欄は、描き直してもたたんだまま");
  await p.locator(".rv-row", { hasText: "予定日なし" }).click();
  ok(!(await p.locator("#reviewModal").isVisible()) && (await p.inputValue("#editorDate")) === "2026-12-23", "行を押すと、その日の日記が開く");
  await p.click(".rv-open"); await p.click("#reviewPrev"); await p.click('.rv-g[data-k="ontime"] summary');
  await p.locator(".rv-row", { hasText: "先週に終えた" }).click();
  ok(/12月14日の日記はまだありません/.test(await p.textContent("#editorSection")) && (await p.locator("#dayPlan").count()) === 1, "日記の無い日なら「この日に書く」と、その日の予定と実績");
  ok(p.errs.filter((e) => !/404/.test(e)).length === 0, "エラーなし", p.errs);
  await p.evaluate(async () => { document.getElementById("encNewPass").value = "abcd1234"; document.getElementById("encNewPass2").value = "abcd1234"; await applyPassphrase(); });
  await p.reload(); await p.waitForSelector("#editorSection"); await sleep(500);
  await p.evaluate(() => { document.querySelectorAll(".modal.active").forEach((m) => closeModal(m.id)); openReview(); });
  ok(await p.evaluate(() => appLocked && !document.getElementById("reviewModal").classList.contains("active") && document.getElementById("unlockModal").classList.contains("active")), "ロック中は、解除の画面を出す");
  await ctx.close();
});

section("r5 スマホ・キーボード", async (ok) => {
  const big = JSON.parse(JSON.stringify(DATA)); big["tasks:v1"].items.push(task("L", "A".repeat(110), { date: TODAY }), task("L2", "とても長い題名のタスクがここに入ったときに折り返して全部読めるかどうかを確かめる文".repeat(2), { date: TODAY }));
  const ctx = await device(big, { contextOptions: { viewport: { width: 360, height: 700 }, hasTouch: true, isMobile: true } }), p = await diary(ctx);
  const fit = () => p.evaluate(() => { const o = document.querySelector(".rv").getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && o.left >= 0 && o.right <= innerWidth && [...document.querySelectorAll(".rv *")].every((e) => { const r = e.getBoundingClientRect(); return !r.width || (r.left >= o.left - 0.5 && r.right <= o.right + 0.5); }); });
  ok(await fit(), "横にはみ出さない（週）");
  await p.evaluate(() => { document.getElementById("reviewModal").scrollTop = 600; }); await sleep(100);
  const h = await p.evaluate(() => { const r = document.querySelector(".rv-head").getBoundingClientRect(); return { top: Math.round(r.top), hit: document.elementFromPoint(180, 3).closest(".rv-head") !== null }; });
  ok(h.top === 0 && h.hit, "下へ送っても、期間と「✕」が上に残る（すき間から中身が見えない）", h);
  await p.tap('[data-m="month"]');
  ok(await fit(), "横にはみ出さない（月）");
  await p.tap(".rv-x");
  ok(!(await p.locator("#reviewModal").isVisible()) && p.errs.length === 0, "✕ で閉じる", p.errs);
  await ctx.close();
  const c2 = await device(DATA), q = await diary(c2, false);
  await q.focus(".rv-open"); await q.keyboard.press("Enter"); await q.waitForSelector("#reviewModal.active");
  await q.keyboard.press("Escape");
  ok(!(await q.locator("#reviewModal").isVisible()) && (await q.evaluate(() => document.activeElement.className)) === "rv-open", "Enter で開き、Esc で閉じて元のボタンへ戻る");
  await c2.close();
});

section("h1 入口から", async (ok) => {
  const AU = "https://www.googleapis.com/auth/", scope = ["drive.file", "drive.appdata", "calendar.events", "tasks"].map((x) => AU + x).join(" ");
  const ctx = await device({ "shared:gd:cid": "test-client", "shared:gd:token": { token: "fake." + Buffer.from(scope).toString("base64"), exp: Date.now() + 3600e3, scope } }, { drive: createFakeDrive(), clock: false });
  const p = await ctx.newPage(); p.errs = collectErrors(p);
  await p.goto(BASE + "index.html");
  const f = await (await p.waitForSelector("#frame-diary")).contentFrame();
  await f.waitForSelector(".rv-open"); await sleep(400);
  const apps = () => p.evaluate(() => ["tasks", "kininari", "autogenic", "anshitsu"].filter((a) => document.getElementById("frame-" + a).getAttribute("src")).length);
  ok((await apps()) === 0, "開くまでは読み込まない");
  await f.click(".rv-open");
  ok(await until(async () => (await apps()) === 4, 12000), "開くと、まだのアプリを裏で読み込む（ほかの端末の分が届くように）", await apps());
  ok(await f.locator("#reviewModal").isVisible() && p.errs.length === 0, "ふり返りの画面は開いたまま", p.errs);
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
