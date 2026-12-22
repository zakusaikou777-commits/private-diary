/* ============================================================
   気になり帳（kininari.html）: v56 で直したところの確認（同じ端末の2つのタブ）
     node .tools/test-fix-kininari56.mjs              … 全部（1分ほど）
     node .tools/test-fix-kininari56.mjs a1 b1        … 名前に含む節だけ
     KN_ROOT=/別の場所 node .tools/test-fix-kininari56.mjs … その場所の版で試す（修正前との比べ用）

   a1 同じメモを2つのタブで直す（題名と本文・タグ・添付）    a2 本文を両方で直したときは、どうするか尋ねる
   a3 開いている間にほかで変わっただけなら、破棄の確認は出ない
   b1 2つのタブでほとんど同時に足す・直す・消す・フォルダを作る    b2 Drive との同期も重なる
   c1 ほかのタブで消したものは戻らない    c2 保存できなかった内容を、次の操作で消さない
   d1 2台がほとんど同時に Drive へ書いても、負けた方の新しいメモが消えない（ほかの端末で消したものは消える）
   ============================================================ */
import path from "node:path";
import { ROOT, startServer, launch, newDevice, collectErrors, makeChecker, sleep, waitFor } from "./lib/harness.mjs";
import { createFakeDrive } from "./lib/fake-drive.mjs";

const SERVE_ROOT = process.env.KN_ROOT ? path.resolve(process.env.KN_ROOT) : ROOT;
const ONLY = process.argv.slice(2);
const { ok, done } = makeChecker("test-fix-kininari56");
const DATA_KEY = "kininari:data:v2";
const FILE_NAME = "kininari-data.json";
const GD_SCOPE = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/calendar.events";
const server = await startServer(SERVE_ROOT);
const BASE = server.url;
const browser = await launch();
const PC = { viewport: { width: 1400, height: 900 } };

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
const CARD = { "kininari:note:view": "\"card\"", "kininari:note:viewV45": "1", "kininari:sort": "manual" };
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
/** 1分たってから画面に戻ったことにする */
const comeBack = (page) => page.evaluate(() => { const o = Date.now; Date.now = () => o() + 65000; window.dispatchEvent(new Event("focus")); });
async function section(name, fn) {
  if (ONLY.length && !ONLY.some((o) => name.includes(o))) return;
  console.log("\n■ " + name);
  try { await fn(); } catch (e) { ok(false, name + " が途中で止まった", String(e && e.stack || e).split("\n").slice(0, 3).join(" | ")); }
}

/** カードの編集を開く */
async function edit(page, id) {
  await page.click(`[data-ro-id="${id}"] button.mini:has-text("編集")`);
  await page.waitForSelector(".card.editing .edit-title");
}
const setTitle = (page, t) => page.fill(".card.editing .edit-title", t);
const typeBody = async (page, t) => { await page.click(".card.editing .rich-area"); await page.keyboard.press("Control+End"); await page.keyboard.type(t); };
const saveEdit = (page) => page.click(".kn-full-b.solid");
const one = async (page, id) => (await local(page)).memos.find((m) => m.id === id);
const tick = () => sleep(250);

await section("a1 同じメモを2つのタブで直しても、別々の欄なら両方残る", async () => {
  const ctx = await device({ ...CARD, ...data([memo("m1", "もとの題", { body: "もとの本文", tags: ["あ"], attachments: [{ id: "f0", name: "もと.txt", type: "text/plain", size: 1 }] })]) });
  const A = await open(ctx), B = await open(ctx);
  await edit(A, "m1"); await edit(B, "m1");           // 両方で開いておく
  await typeBody(A, "＋Aで書き足した");
  await saveEdit(A); await tick();
  await setTitle(B, "Bで直した題");
  await saveEdit(B); await tick();
  let m = await one(B, "m1");
  ok(/Aで書き足した/.test(m.body) && m.title === "Bで直した題", "A が本文、B が題名を直すと、両方残る", { title: m.title, body: m.body });
  ok(B.dialogs.length === 0, "別々の欄なら、何も尋ねない", B.dialogs);
  ok((await A.textContent(`[data-ro-id="m1"]`)).includes("Bで直した題"), "A の画面にも B の題名が出る");
  // 並びのある欄（タグ・添付）は、足した分・外した分を合わせる
  await edit(B, "m1");
  await A.evaluate((k) => {                            // A の側で、添付とタグが増えたことにする
    const d = JSON.parse(localStorage.getItem(k)), x = d.memos[0];
    x.attachments = [...x.attachments, { id: "f1", name: "Aの添付.txt", type: "text/plain", size: 1 }];
    x.tags = [...x.tags, "Aのタグ"]; x.updatedAt = Date.now();
    localStorage.setItem(k, JSON.stringify(d));
  }, DATA_KEY);
  await tick();
  const tagIn = B.locator(".card.editing .tag-input");
  await tagIn.fill("Bのタグ"); await tagIn.press("Enter");
  await saveEdit(B); await tick();
  m = await one(B, "m1");
  ok(["あ", "Aのタグ", "Bのタグ"].every((t) => m.tags.includes(t)) && m.attachments.length === 2, "両方で足したタグと添付が残る", { tags: m.tags, att: m.attachments.map((a) => a.name) });
  ok(A.errs.length + B.errs.length === 0, "画面のエラーは無い", [...A.errs, ...B.errs]);
  await ctx.close();
});

await section("a2 本文を両方で直したときは、どうするか尋ねる", async () => {
  const run = async (no) => {
    const ctx = await device({ ...CARD, ...data([memo("m1", "題", { body: "もと" })]) });
    const A = await open(ctx), B = await open(ctx);
    await edit(A, "m1"); await edit(B, "m1");
    await typeBody(A, "・Aの文"); await saveEdit(A); await tick();
    B.no = no;
    await typeBody(B, "・Bの文"); await saveEdit(B); await tick();
    const m = await one(B, "m1");
    const r = { body: m.body, dialogs: B.dialogs, open: await B.locator(".card.editing").count(), errs: [...A.errs, ...B.errs] };
    await ctx.close();
    return r;
  };
  const [keep, mine] = await Promise.all([run(/書き換え/), run(null)]);
  ok(keep.dialogs.length === 1 && /書き換え/.test(keep.dialogs[0]), "書き換えられていることを知らせて尋ねる", keep.dialogs);
  ok(/Aの文/.test(keep.body) && /Bの文/.test(keep.body), "［キャンセル］なら両方の本文を残す", keep.body);
  ok(!/Aの文/.test(mine.body) && /Bの文/.test(mine.body), "［OK］なら、いま書いた本文にする", mine.body);
  ok(!keep.open && !mine.open && !keep.errs.length && !mine.errs.length, "どちらも保存して閉じる", [keep.open, mine.open, keep.errs, mine.errs]);
});

await section("a3 ほかのタブで変わっただけなら、閉じるときに破棄の確認を出さない", async () => {
  const ctx = await device({ ...CARD, ...data([memo("m1", "題", { body: "もと" })]) });
  const A = await open(ctx), B = await open(ctx);
  await edit(B, "m1");
  await edit(A, "m1"); await setTitle(A, "Aで直した題"); await saveEdit(A); await tick();
  await B.click(".kn-full-x"); await tick();
  ok(B.dialogs.length === 0, "何も直していないのに「破棄しますか」と聞かない", B.dialogs);
  ok((await one(B, "m1")).title === "Aで直した題", "A の変更は残る");
  await edit(B, "m1"); await setTitle(B, "書きかけ");
  await B.click(".kn-full-x"); await tick();
  ok(B.dialogs.length === 1, "書きかけがあれば、これまでどおり確認する", B.dialogs);
  await ctx.close();
});

await section("b1 2つのタブでほとんど同時に操作しても、どちらも残る", async () => {
  const N = 12;
  const base = Array.from({ length: N }, (_, i) => memo("e" + i, "直すメモ" + i));
  const ctx = await device({ ...CARD, ...data([...base, memo("d0", "消すメモ")]) });
  const A = await open(ctx), B = await open(ctx);
  // 同時に足す
  for (let i = 0; i < N; i++) {
    await Promise.all([A.fill(".capture-input", "A足す" + i), B.fill(".capture-input", "B足す" + i)]);
    await Promise.all([A.press(".capture-input", "Enter"), B.press(".capture-input", "Enter")]);
    await sleep(40);
  }
  await sleep(600);
  const titles = (await local(A)).memos.map((m) => m.title);
  const lost = [];
  for (let i = 0; i < N; i++) for (const t of ["A足す" + i, "B足す" + i]) if (!titles.includes(t)) lost.push(t);
  ok(lost.length === 0, `同時に足した ${N * 2} 件が全部残る`, lost);
  ok(new Set(titles).size === titles.length, "同じメモが二重にならない", titles.length);
  // 同時に、同じメモの別々のところを変える（A はピン、B は完了）
  for (let i = 0; i < N; i++) {
    const sel = `[data-ro-id="e${i}"] `;
    await Promise.all([A.click(sel + '.pin'), B.click(sel + ".check")]);
    await sleep(30);
  }
  await sleep(600);
  const ms = (await local(A)).memos.filter((m) => /^e\d/.test(m.id));
  ok(ms.every((m) => m.pinned && m.done), "同じメモのピンと完了を同時に変えても、両方残る", ms.filter((m) => !m.pinned || !m.done).map((m) => [m.id, m.pinned, m.done]));
  // 消すのと足すのが同時
  await B.fill(".capture-input", "消すのと同時に足す");
  await Promise.all([A.click('[data-ro-id="d0"] .mini.danger'), B.press(".capture-input", "Enter")]);
  await sleep(600);
  const after = (await local(B)).memos;
  ok(!after.some((m) => m.id === "d0") && after.some((m) => m.title === "消すのと同時に足す"), "消したものは消え、足したものは残る", after.slice(0, 3).map((m) => m.title));
  const [sa, sb, st] = [await A.locator("[data-ro-id]").count(), await B.locator("[data-ro-id]").count(), after.length];
  ok(sa === sb && sa === st, "2つのタブの画面と、保存した中身が同じになる", [sa, sb, st]);
  ok(A.errs.length + B.errs.length === 0, "画面のエラーは無い", [...A.errs, ...B.errs]);
  await ctx.close();
});

await section("b2 Drive との同期が重なっても、2つのタブで足したものが全部 Drive に載る", async () => {
  const drive = createFakeDrive();
  drive.put(FILE_NAME, file([memo("p1", "もとからあるメモ", { synced: 1 })]));
  const ctx = await device({ ...linked(), ...CARD }, { drive });
  const A = await open(ctx), B = await open(ctx);
  await until(async () => (await local(A)).memos.some((m) => m.id === "p1"));
  const want = [];
  for (let i = 0; i < 10; i++) {
    want.push("A" + i + "番", "B" + i + "番");
    await Promise.all([A.fill(".capture-input", "A" + i + "番"), B.fill(".capture-input", "B" + i + "番")]);
    await Promise.all([A.press(".capture-input", "Enter"), B.press(".capture-input", "Enter")]);
    await sleep(i % 3 === 2 ? 1600 : 100);             // ときどき送信（3秒後）と重なるように
  }
  await until(() => want.every((t) => driveTitles(drive).includes(t)), 15000);
  const miss = want.filter((t) => !driveTitles(drive).includes(t));
  ok(miss.length === 0, "全部 Drive に載る", miss);
  const here = (await local(A)).memos.map((m) => m.title);
  ok(want.every((t) => here.includes(t)) && here.length === want.length + 1, "この端末にも全部残り、二重にならない", here.length);
  await ctx.close();
});

await section("c1 ほかのタブで消したものは、戻ってこない", async () => {
  const ctx = await device({ ...CARD, ...data([memo("k1", "残す"), memo("x1", "消す")], [folder("f1", "フォルダ")]) });
  const A = await open(ctx), B = await open(ctx);
  await A.click('[data-ro-id="x1"] .pin');   // A が触った直後に、B が消す
  await tick();
  await B.click('[data-ro-id="x1"] .mini.danger');
  await sleep(500);
  await addMemo(A, "そのあと A で足す");
  await sleep(500);
  const d = await local(A);
  ok(!d.memos.some((m) => m.id === "x1"), "消したメモは戻らない", d.memos.map((m) => m.title));
  ok(d.memos.some((m) => m.title === "そのあと A で足す") && d.memos.some((m) => m.id === "k1") && d.notebooks.length === 1, "ほかのメモとフォルダは残る");
  // ピンを付けた直後に、ほかのタブで外す（外した方が残る）
  await A.click('[data-ro-id="k1"] .pin');
  await until(async () => (await one(B, "k1")).pinned, 2000);
  await sleep(120);
  await B.click('[data-ro-id="k1"] .pin');
  await sleep(700);
  ok((await one(A, "k1")).pinned === false, "ほかのタブで元に戻した変更を、付け直さない", (await one(A, "k1")).pinned);
  await ctx.close();
});

await section("c2 保存できなかった内容を、次の操作で消さない", async () => {
  const ctx = await device({ ...CARD, ...data([memo("m1", "題")]) });
  const A = await open(ctx);
  await A.evaluate(() => { const set = Storage.prototype.setItem; window.__full = true; Storage.prototype.setItem = function (k, v) { if (window.__full && k === "kininari:data:v2") throw new DOMException("full", "QuotaExceededError"); return set.call(this, k, v); }; });
  await addMemo(A, "保存できないメモ");
  await tick();
  ok((await A.textContent("body")).includes("保存できませんでした"), "保存できなかったことを知らせる");
  await A.evaluate(() => { window.__full = false; });   // 空きができた
  await A.click('[data-ro-id="m1"] .pin');
  await tick();
  const d = await local(A);
  ok(d.memos.some((m) => m.title === "保存できないメモ") && d.memos.find((m) => m.id === "m1").pinned, "次に保存できたときに、一緒に保存する", d.memos.map((m) => [m.title, m.pinned]));
  await ctx.close();
});

await section("d1 2台が同時に Drive へ書いても、負けた方の新しいメモが消えない", async () => {
  const drive = createFakeDrive();
  drive.put(FILE_NAME, file([memo("p1", "もとからあるメモ", { synced: 1 })]));
  // 2台とも「書く直前の確認」を通り抜けてから、続けて書かせる
  const real = drive.handle.bind(drive);
  let hold = true, waiting = [];
  drive.handle = async (route) => {
    const rq = route.request();
    if (hold && rq.method() === "PATCH" && rq.url().includes("/upload/")) {
      await new Promise((go) => { waiting.push(go); if (waiting.length === 2) { hold = false; waiting.forEach((f) => f()); } });
    }
    return real(route);
  };
  const [c1, c2] = [await device({ ...linked(), ...CARD }, { drive }), await device({ ...linked(), ...CARD }, { drive })];
  const A = await open(c1), B = await open(c2);
  for (const p of [A, B]) await until(async () => (await local(p)).memos.some((m) => m.id === "p1"));
  await sleep(1000);
  await Promise.all([addMemo(A, "Aの新しいメモ"), addMemo(B, "Bの新しいメモ")]);
  ok(await until(() => !hold, 15000), "2台の書き込みが重なった");
  await sleep(1500);
  const lostOne = driveTitles(drive).filter((t) => /新しいメモ/.test(t)).length === 1;
  ok(lostOne, "Drive には、あとから書いた方だけが残っている（ここまでは避けられない）", driveTitles(drive));
  for (let i = 0; i < 3; i++) for (const p of [A, B]) { await comeBack(p); await sleep(1500); }
  await sleep(2500);
  const both = (t) => t.includes("Aの新しいメモ") && t.includes("Bの新しいメモ") && t.length === 3;
  const got = [(await local(A)).memos.map((m) => m.title), (await local(B)).memos.map((m) => m.title), driveTitles(drive)];
  ok(got.every(both), "次の同期で、2台と Drive の全部に両方がそろう", got);
  // 印の付き方が変わっても、ほかの端末で消したものは消える
  await A.click('.card:has-text("Bの新しいメモ") .mini.danger');
  await until(() => !driveTitles(drive).includes("Bの新しいメモ"), 10000);
  await comeBack(B); await sleep(2500);
  const b = (await local(B)).memos.map((m) => m.title);
  ok(!b.includes("Bの新しいメモ") && b.includes("Aの新しいメモ"), "ほかの端末で消したメモは、書いた端末からも消える", b);
  await c1.close(); await c2.close();
});

await browser.close();
await server.close();
done();
