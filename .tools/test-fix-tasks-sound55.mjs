/* v55 で直した「タスク」「音」の確かめ
     node .tools/test-fix-tasks-sound55.mjs [番号,番号…]
     REVIEW_ROOT=/別の場所 node .tools/test-fix-tasks-sound55.mjs … その場所の版で試す（修正前との比べ用）
   タスク
    1. 1回の「押した」で開くログイン画面は1つ。それで Drive も Googleタスクも進む
    2. Googleタスクの権限だけ断られても Drive は同期でき、押すたびに聞かない
    3. 送れなかった変更は印を残して送り直す（すぐ閉じた・電波が無い・ログイン切れ・2つの画面・送信中の編集）
    4. 編集フォームは、直した欄だけを保存する
    5. 半年たった完了の片付けは、ほかの端末の新しい編集に勝たない
    6. 毎月に変えたとき、いまの期限の日が基準になる
    7. カレンダー: 印は1回ごと・二度押しで2つ作らない
    8. 日本語の変換を確定するEnterで登録しない（タスク・音）
    9. 繰り返しタスクの並び
   音
   10. 切り替え・停止で「もう一度タップ」と出ない。ロック画面・カードも合う
   11. 途中で止めたファイルは続きから
   12. YouTube を止める場面（消した・埋め込み不可・音源を鳴らした）
   13. まとめて入れた順に並ぶ。壊れたファイルは飛ばす
   14. スリープタイマーで止まったら集中タイマーも止まる
   15. YouTube の部品を、つながったあとで読み直す */
import path from "node:path";
import { startServer, launch, newDevice, makeChecker, waitFor, sleep, ROOT } from "./lib/harness.mjs";
import { createFakeDrive } from "./lib/fake-drive.mjs";

const SERVE_ROOT = process.env.REVIEW_ROOT ? path.resolve(process.env.REVIEW_ROOT) : ROOT;
const only = (process.argv[2] || "").split(",").filter(Boolean);
const c = makeChecker("tasks-sound55");
const srv = await startServer(SERVE_ROOT);
const br = await launch();
const AU = "https://www.googleapis.com/auth/";
const STD = [AU + "drive.file", AU + "drive.appdata", AU + "calendar.events"].join(" ");
const ALL = STD + " " + AU + "tasks";
const DAY = 86400000;
const allErrs = [];
const json = (route, status, obj) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(obj) });
const jst = (s) => Date.parse(s + "+09:00");
async function sec(n, name, fn) {
  if (only.length && !only.includes(String(n))) return;
  console.log(n + ". " + name);
  try { await fn(); }
  catch (e) { c.ok(false, name + ": 最後まで確かめられない（例外）", String((e && e.message) || e).split("\n")[0].slice(0, 300)); }
}
const soon = (fn, timeout = 6000) => waitFor(fn, { timeout }).then(() => true, () => false);

/* ── Google の偽物 ── */
function fakeTasks() {
  const tasks = new Map(), log = [], hooks = { list: null, post: 0 };
  let seq = 0, clock = Date.parse("2026-10-01T00:00:00.000Z");
  const upd = () => new Date((clock += 1000)).toISOString();
  const add = (t) => { const o = { title: "", notes: "", status: "needsAction", updated: upd(), ...t, id: t.id || "g" + ++seq }; tasks.set(o.id, o); return o; };
  async function handle(route) {
    const req = route.request(), u = new URL(req.url()), method = req.method();
    log.push(method + " " + u.pathname);
    const m0 = /^Bearer fake\.(.*)$/.exec(req.headers()["authorization"] || "");
    if (!m0) return json(route, 401, {});
    if (!Buffer.from(m0[1], "base64").toString("utf8").split(/\s+/).includes(AU + "tasks")) return json(route, 403, {});
    const p = u.pathname.replace(/^\/tasks\/v1/, "");
    if (p === "/users/@me/lists") return json(route, 200, { items: [{ id: "L1", title: "マイタスク" }] });
    const m = /^\/lists\/L1\/tasks(?:\/([^/]+))?$/.exec(p);
    if (!m) return json(route, 404, {});
    const cur = m[1] && tasks.get(decodeURIComponent(m[1])), b = JSON.parse(req.postData() || "{}");
    if (method === "GET") { const items = [...tasks.values()].map((t) => ({ ...t })); return json(route, 200, { items }); }
    if (method === "POST") { if (hooks.post) await sleep(hooks.post); return json(route, 200, add(b)); }
    if (!cur) return json(route, 404, {});
    if (method === "DELETE") { tasks.delete(cur.id); return route.fulfill({ status: 204, body: "" }); }
    for (const k of Object.keys(b)) { if (b[k] === null) delete cur[k]; else cur[k] = b[k]; }
    cur.updated = upd();
    return json(route, 200, cur);
  }
  return { tasks, log, hooks, add, handle, titles: () => [...tasks.values()].map((t) => t.title) };
}
function fakeCal() {
  const events = [];
  return { events, async handle(route) {
    const req = route.request();
    if (!/\/calendar\/v3\//.test(req.url()) || req.method() !== "POST") return false;
    const ev = { id: "ev" + (events.length + 1), ...JSON.parse(req.postData()) };
    events.push(ev); await sleep(400);
    return json(route, 200, ev);
  } };
}

/* ── タスク ── */
async function openTasks({ drive = null, gt = null, cal = null, ls = {}, token = ALL, clock, ctx = null, init = null } = {}) {
  if (!ctx) {
    ctx = await newDevice(br, { drive, onExternal: cal ? cal.handle : null, contextOptions: { timezoneId: "Asia/Tokyo" } });
    if (gt) await ctx.route("https://tasks.googleapis.com/**", gt.handle);
    if (init) await ctx.addInitScript(init);
  }
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => allErrs.push(String((e && e.stack) || e)));
  if (clock !== undefined) await page.clock.install(clock === null ? {} : { time: clock });
  await page.goto(srv.url + "__blank__");
  await page.evaluate(({ ls, token }) => {
    localStorage.setItem("shared:gd:cid", "test-client");
    for (const k of Object.keys(ls)) localStorage.setItem(k, typeof ls[k] === "string" ? ls[k] : JSON.stringify(ls[k]));
    if (token) localStorage.setItem("shared:gd:token", JSON.stringify({ token: "fake." + btoa(token), exp: Date.now() + 3600e3, scope: token }));
  }, { ls, token });
  await page.goto(srv.url + "tasks.html");
  await page.waitForSelector("#list");
  return { ctx, page };
}
const task = (o) => ({ note: "", date: "", time: "", rep: "", done: false, doneAt: 0, gcalEventId: "", createdAt: 1000, updatedAt: 1000, ...o });
const items = (page) => page.evaluate(() => (JSON.parse(localStorage.getItem("tasks:v1") || "null") || { items: [] }).items);
const store = (page, k) => page.evaluate((k) => localStorage.getItem(k), k);
const names = (page) => page.evaluate(() => [...document.querySelectorAll("#list .item .it")].map((e) => e.textContent));
const calls = (page) => page.evaluate(() => (window.__fakeGisCalls || []).length);
const addTask = async (page, t) => { await page.fill("#nt", t); await page.press("#nt", "Enter"); };
function onDrive(drive) {
  const f = drive.byName("nikki-apps-data.json")[0], d = f && drive.json(f.id);
  return (d && d.apps && d.apps.tasks) || null;
}
const linked = (extra = {}) => ({ "tasks:v1": { items: [task({ id: "a", title: "A", gtaskId: "G1", gtaskUpdated: "2026-10-01T00:00:01.000Z", gtSyncedAt: 1000 })], deleted: [] },
  "tasks:gtaskAuto": "1", ...extra });
/* 1回の「押した」で開けるログイン画面は1つ（gis-stub の popupBlocked）。クリックごとに数え直す。
   __grant: 許可される権限の変え方（"more": 前に許可したタスクの権限も付いてくる / "noTasks": タスクだけ断る） */
const POPUP = `(() => {
  window.__fakeGis = { mode: "popupBlocked" };
  window.addEventListener("click", () => { window.__fakeGisPopupUsed = false; }, true);
  const iv = setInterval(() => {
    const o2 = window.google && google.accounts && google.accounts.oauth2; if (!o2) return; clearInterval(iv);
    const orig = o2.initTokenClient;
    o2.initTokenClient = (cfg) => {
      const T = "${AU}tasks", g = window.__grant; let s = cfg.scope.split(" ");
      if (g === "more" && s.indexOf(T) < 0) s.push(T);
      if (g === "noTasks") s = s.filter((x) => x !== T);
      return orig({ ...cfg, scope: s.join(" ") });
    };
  }, 1);
})();`;

for (const grant of ["", "more"]) await sec(1, "ログイン画面は1つ（" + (grant ? "前の許可も付いてくる" : "頼んだ権限だけ") + "）", async () => {
  const drive = createFakeDrive(), gt = fakeTasks(); gt.add({ id: "G1", title: "A" });
  const { page, ctx } = await openTasks({ drive, gt, ls: linked({ "shared:nksync:sync:tasks": "2026-12-01T00:00:00.000Z" }), token: null, clock: null, init: POPUP });
  await page.evaluate((g) => { window.__grant = g; }, grant);
  await addTask(page, "牛乳");
  await sleep(300); await page.clock.fastForward(10500); await sleep(500);
  c.ok(await calls(page) === 0, "押す前はログイン画面を頼まない", await calls(page));
  await page.click("h1");
  const sent = await soon(() => gt.titles().includes("牛乳"), 8000);
  c.ok(sent, "押したら Googleタスクへ送られる", gt.titles());
  c.ok(await soon(() => { const d = onDrive(drive); return d && d.items.some((x) => x.title === "牛乳"); }), "同じ1回で Drive にも入る", onDrive(drive));
  c.ok(await calls(page) === 1, "ログイン画面は1つだけ", await calls(page));
  await ctx.close();
});

await sec(2, "Googleタスクの権限だけ断る", async () => {
  const drive = createFakeDrive(), gt = fakeTasks(); gt.add({ id: "G1", title: "A" });
  const { page, ctx } = await openTasks({ drive, gt, ls: linked({ "shared:nksync:sync:tasks": "2026-12-01T00:00:00.000Z" }), token: null, clock: null, init: POPUP });
  await page.evaluate(() => { window.__grant = "noTasks"; });
  await addTask(page, "牛乳");
  await sleep(300); await page.clock.fastForward(10500); await sleep(300);
  await page.click("h1");
  c.ok(await soon(() => { const d = onDrive(drive); return d && d.items.some((x) => x.title === "牛乳"); }), "Drive は同期できる", onDrive(drive));
  for (let i = 0; i < 4; i++) { await page.click("h1"); await sleep(250); }
  await addTask(page, "卵"); await page.clock.fastForward(10500); await sleep(300);
  await page.click("h1"); await sleep(400);
  c.ok(await calls(page) === 1, "そのあと押しても、変えても、もう聞かない", await calls(page));
  c.ok(/まだGoogleタスクへ送っていない/.test(await page.textContent("#gtNote")), "送れていないことが出ている", await page.textContent("#gtNote"));
  // 「Googleタスクと同期」を押したら、あらためて頼む
  await page.evaluate(() => { window.__grant = ""; });
  await page.evaluate(() => document.getElementById("bGt").scrollIntoView()); await page.click("#bGt");
  c.ok(await soon(() => gt.titles().includes("牛乳") && gt.titles().includes("卵"), 8000), "「Googleタスクと同期」を押して許可すれば送られる", gt.titles());
  await ctx.close();
});

await sec(3, "送れなかった変更を送り直す", async () => {
  const PEND = "tasks:gtaskPending", off = { "shared:nksync:auto": "0" };
  { // 10秒たつ前に閉じた
    const gt = fakeTasks(); gt.add({ id: "G1", title: "A" });
    const { page, ctx } = await openTasks({ gt, ls: linked(off) });
    await page.click(".ck"); await sleep(400);
    c.ok(/まだGoogleタスクへ送っていない/.test(await page.textContent("#gtNote")), "送るまでは、まだ送っていないと出る", await page.textContent("#gtNote"));
    await page.reload();
    c.ok(await soon(() => gt.tasks.get("G1").status === "completed", 8000), "すぐ閉じた変更も、次に開いたとき送られる", gt.tasks.get("G1"));
    c.ok(await soon(async () => !(await store(page, PEND)) && !/まだGoogleタスクへ送っていない/.test(await page.textContent("#gtNote"))), "送れたら印も案内も消える");
    const n = gt.log.length; await page.reload(); await sleep(4000);
    c.ok(gt.log.length === n, "残りが無ければ、開いただけでは通信しない", gt.log.slice(n));
    await ctx.close();
  }
  { // 電波が無い
    const gt = fakeTasks(); gt.add({ id: "G1", title: "A" }); let down = true;
    const { page, ctx } = await openTasks({ ls: linked(off), clock: null });
    await ctx.route("https://tasks.googleapis.com/**", (r) => (down ? r.abort("internetdisconnected") : gt.handle(r)));
    await ctx.setOffline(true);
    await page.click(".ck"); await page.clock.fastForward(10500); await sleep(600);
    c.ok(!!(await store(page, PEND)), "送れなければ印が残る");
    down = false; await ctx.setOffline(false); await sleep(200); await page.clock.fastForward(2000);
    c.ok(await soon(() => gt.tasks.get("G1").status === "completed"), "電波が戻ったら送られる（何も触らなくても）", gt.tasks.get("G1"));
    await ctx.close();
  }
  { // ログイン切れ。開き直しても、押すまで頼まない
    const gt = fakeTasks(); gt.add({ id: "G1", title: "A" });
    const { page, ctx } = await openTasks({ gt, ls: linked(off), token: null });
    await page.click(".ck"); await sleep(300); await page.reload(); await sleep(3800);
    c.ok(await calls(page) === 0 && /ログインが切れています/.test(await page.textContent("#gtNote")), "ログイン切れは案内だけ（勝手にログイン画面を頼まない）", [await calls(page), await page.textContent("#gtNote")]);
    await page.click("h1");
    c.ok(await soon(() => gt.tasks.get("G1").status === "completed"), "押したらつなぎ直して送る");
    c.ok(await calls(page) === 1, "ログイン画面は1回", await calls(page));
    await ctx.close();
  }
  { // 同じ端末で2つ開いていて、片方の画面でログインした／同時に電波が戻った
    const gt = fakeTasks(); gt.hooks.post = 400;
    const A = await openTasks({ gt, ls: { "tasks:v1": { items: [task({ id: "n1", title: "新しい用事", updatedAt: Date.now() })], deleted: [] }, "tasks:gtaskAuto": "1", [PEND]: "x.1", ...off }, token: null });
    const B = await openTasks({ ctx: A.ctx, token: null });
    await sleep(3500);
    await A.page.click("h1");
    await soon(() => gt.titles().length > 0); await sleep(2500);
    c.ok(gt.titles().length === 1, "2つの画面が同時に送り直しても、Googleタスクに1件だけ", gt.titles());
    c.ok(!!(await items(B.page))[0].gtaskId, "紐付けも残る", await items(B.page));
    await A.ctx.close();
  }
  { // 送っている最中に直した分は、印を残して次に送る
    const gt = fakeTasks(); gt.add({ id: "G1", title: "A" }); gt.hooks.post = 1200;
    const { page, ctx } = await openTasks({ gt, ls: linked(off), clock: null });
    await addTask(page, "先の用事"); await page.clock.fastForward(10500);
    await soon(() => gt.log.some((x) => /^POST/.test(x)));
    await page.click('[data-ck="a"]'); await sleep(1600);
    c.ok(!!(await store(page, PEND)), "送っているあいだの変更の印は消さない");
    await page.clock.fastForward(10500);
    c.ok(await soon(() => gt.tasks.get("G1").status === "completed"), "その変更も次に送られる", gt.tasks.get("G1"));
    c.ok(await soon(async () => !(await store(page, PEND))), "全部送れたら印が消える");
    await ctx.close();
  }
});

await sec(4, "編集フォームは直した欄だけ保存する", async () => {
  const drive = createFakeDrive(), t0 = Date.now() - 5e6;
  const A = await openTasks({ drive, ls: { "tasks:v1": { items: [task({ id: "a", title: "歯医者", date: "2027-01-25", updatedAt: t0 })], deleted: [] } } });
  await waitFor(() => onDrive(drive), { label: "Drive に入る" });
  const B = await openTasks({ drive }); await waitFor(async () => (await items(B.page)).length === 1);
  await A.page.click("[data-ed]");                     // 1台目で開いたまま
  await A.page.fill("#eTitle", "歯医者（予約）");
  await B.page.click("[data-ed]"); await B.page.fill("#eDate", "2027-01-28"); await B.page.fill("#eNote", "10時に変更"); await B.page.click("[data-esave]");
  await waitFor(() => onDrive(drive).items[0].date === "2027-01-28", { timeout: 15000 });
  await A.page.evaluate(() => document.getElementById("bSyncNow").click()); await waitFor(async () => (await items(A.page))[0].date === "2027-01-28");
  c.ok(await A.page.inputValue("#eDate") === "2027-01-28" && await A.page.inputValue("#eNote") === "10時に変更", "触っていない欄は、開いたままでも新しい中身になる", [await A.page.inputValue("#eDate"), await A.page.inputValue("#eNote")]);
  c.ok(await A.page.inputValue("#eTitle") === "歯医者（予約）", "直している欄はそのまま残る", await A.page.inputValue("#eTitle"));
  await A.page.click("[data-esave]");
  c.ok(await soon(() => onDrive(drive).items[0].title === "歯医者（予約）", 15000), "直した欄は保存される");
  const d = onDrive(drive).items[0];
  c.ok(d.date === "2027-01-28" && d.note === "10時に変更", "ほかの端末で直した日付・メモを消さない", d);
  const u = (await items(A.page))[0].updatedAt;
  await A.page.click("[data-ed]"); await sleep(20); await A.page.click("[data-esave]");
  c.ok((await items(A.page))[0].updatedAt === u && !(await A.page.$("#eTitle")), "何も直さずに保存しても、直したことにならない");
  await A.ctx.close(); await B.ctx.close();
});

await sec(5, "片付けは新しい編集に勝たない", async () => {
  const now = Date.now(), old = now - 200 * DAY;
  const stale = task({ id: "a", title: "車検の準備", done: true, doneAt: old, updatedAt: old, gtaskId: "G1", gtaskUpdated: "2026-05-01T00:00:00.000Z", gtSyncedAt: old, synced: 1 });
  const fresh = { ...stale, done: false, doneAt: 0, note: "昨日書き足した", updatedAt: now - DAY }; delete fresh.synced;
  { // Drive あり: 長く開いていなかった端末が片付けても、生きているタスクは残る
    const drive = createFakeDrive(), gt = fakeTasks(); gt.add({ id: "G1", title: "車検の準備", status: "needsAction" });
    const PC = await openTasks({ drive, ls: { "tasks:v1": { items: [fresh], deleted: [] } } }); await waitFor(() => onDrive(drive));
    const SP = await openTasks({ drive, gt, ls: { "tasks:v1": { items: [stale], deleted: [] }, "shared:nksync:sync:tasks": "2026-06-01T00:00:00Z" } });
    await sleep(4500);
    c.ok(onDrive(drive).items.some((x) => x.id === "a" && x.note === "昨日書き足した"), "Drive に残っている", onDrive(drive));
    c.ok((await items(SP.page)).some((x) => x.id === "a" && !x.done), "片付けた端末にも、新しい中身で戻る", await items(SP.page));
    await SP.page.click("#bGt"); await sleep(1500);
    c.ok(gt.tasks.has("G1") && !gt.log.some((x) => /^DELETE/.test(x)), "Googleタスクからも消さない", gt.log);
    await PC.page.reload(); await sleep(2500);
    c.ok((await items(PC.page)).some((x) => x.id === "a"), "もう1台でも消えない");
    await PC.ctx.close(); await SP.ctx.close();
  }
  { // Drive なし: Googleタスクで未完了に戻してあったら、消さずに取り込む
    const gt = fakeTasks(); gt.add({ id: "G1", title: "車検の準備", status: "needsAction" });
    const P = await openTasks({ gt, ls: { "tasks:v1": { items: [stale], deleted: [] }, "shared:nksync:auto": "0" } });
    await P.page.click("#bGt"); await soon(async () => (await items(P.page)).length === 1);
    c.ok(gt.tasks.has("G1") && (await items(P.page)).some((x) => x.gtaskId === "G1" && !x.done), "Drive が無くても、Googleタスクで生きているものは消えず、戻ってくる", [gt.titles(), await items(P.page)]);
    await P.ctx.close();
  }
  { // ふつうの片付けは、これまでどおり効く（ほかの端末・Googleタスクからも消え、戻ってこない）
    const drive = createFakeDrive(), gt = fakeTasks();
    gt.add({ id: "G1", title: "車検の準備", status: "completed", completed: new Date(old).toISOString(), updated: "2026-05-01T00:00:00.000Z" });
    const keep = task({ id: "k", title: "残すもの", updatedAt: now - DAY });
    const st = { "tasks:v1": { items: [{ ...stale, synced: undefined }, keep], deleted: [] }, "shared:nksync:auto": "1" };
    const P = await openTasks({ drive, gt, ls: st }); await waitFor(() => onDrive(drive));
    await P.page.click("#bGt");
    c.ok(await soon(() => !gt.tasks.has("G1")), "Googleタスクからも片付く", gt.titles());
    await P.page.reload(); await sleep(2500);
    const d = onDrive(drive);
    c.ok(d.items.map((x) => x.id).join() === "k" && (await items(P.page)).map((x) => x.id).join() === "k" && d.deleted.some((x) => x.id === "a"), "半年前の完了は片付いたまま", d);
    await P.ctx.close();
  }
});

await sec(6, "毎週→毎月", async () => {
  const { page, ctx } = await openTasks({ token: null, clock: jst("2026-12-21T10:00:00"),
    ls: { "tasks:v1": { items: [task({ id: "a", title: "ゴミ袋を買う", date: "2026-12-21", rep: "weekly", repDay: 7 })], deleted: [] } } });
  await page.click("[data-ed]"); await page.selectOption("#eRep", "monthly"); await page.click("[data-esave]");
  await page.click('[data-ck="a"]');
  const nx = (await items(page)).find((x) => !x.done);
  c.ok(nx && nx.date === "2027-01-21", "次は1か月後の同じ日になる", nx);
  // 31日が短い月で丸められたあとも、31日に戻る（これまでの決まり）
  await page.evaluate(() => localStorage.removeItem("tasks:v1"));
  const P = await openTasks({ token: null, clock: jst("2027-02-28T10:00:00"), ls: { "tasks:v1": { items: [task({ id: "m", title: "家賃", date: "2027-02-28", rep: "monthly", repDay: 31 })], deleted: [] } } });
  await P.page.click("[data-ed]"); await P.page.fill("#eNote", "振込"); await P.page.click("[data-esave]"); await P.page.click('[data-ck="m"]');
  const n2 = (await items(P.page)).find((x) => !x.done);
  c.ok(n2 && n2.date === "2027-03-31", "31日の基準は、メモを直しても変わらない", n2);
  await ctx.close(); await P.ctx.close();
});

await sec(7, "カレンダー", async () => {
  const cal = fakeCal();
  const { page, ctx } = await openTasks({ cal, ls: { "shared:nksync:auto": "0" } });
  await page.click("#bDetail"); await page.fill("#nt", "歯医者"); await page.fill("#nDate", "2027-01-25"); await page.check("#nCal"); await page.click("#bAdd");
  await sleep(800);
  await page.fill("#nt", "牛乳を買う"); await page.click("#qToday"); await page.click("#bAdd"); await sleep(800);
  c.ok(cal.events.map((e) => e.summary).join() === "歯医者", "次に足したタスクは予定に入らない", cal.events.map((e) => e.summary));
  const id = (await items(page)).find((x) => x.title === "牛乳を買う").id;
  await page.dblclick('[data-cal="' + id + '"]'); await sleep(1200);
  const ev = cal.events.filter((e) => e.summary === "牛乳を買う"), t = (await items(page)).find((x) => x.id === id);
  c.ok(ev.length === 1 && t.gcalEventId === ev[0].id, "二度押しでも予定は1つ。紐付けも合っている", [ev.map((e) => e.id), t.gcalEventId]);
  await ctx.close();
});

await sec(9, "繰り返しタスクの並び", async () => {
  for (const ord of [true, false]) {
    const { page, ctx } = await openTasks({ token: null, clock: jst("2026-12-21T10:00:00"), ls: { "tasks:v1": { deleted: [],
      items: [1, 2, 3].map((i) => task({ id: "r" + i, title: "日課" + i, date: "2026-12-21", rep: "daily", createdAt: 1000 + i, ...(ord ? { ord: (i * 2 % 7) * 1000, ordAt: 5 } : {}) })) } } });
    const before = await names(page);
    for (const n of before) await page.click('[data-ck="r' + n.slice(-1) + '"]');
    const after = await names(page);
    c.ok(before.length === 3 && after.join() === before.join(), (ord ? "手で並べた順" : "並べていないもの") + "は、次の日の分も同じ順", { before, after });
    await ctx.close();
  }
});

/* ── 音（入口ごと開く）── */
const FAKE_YT = `(function(){
  var log = window.__ytLog = [], P = window.__yt = { state: -1, ready: false, events: {} };
  function Player(el, opts){ var self = this; P.events = (opts && opts.events) || {};
    setTimeout(function(){ if (P.events.onReady) P.events.onReady({ target: self }); P.ready = true; }, 0); }
  function rec(fn, st){ return function(){ log.push({ fn: fn, args: [].slice.call(arguments) }); if (st != null) P.fire(st); }; }
  var R = { loadVideoById: 1, cueVideoById: 5, loadPlaylist: 1, cuePlaylist: 5, playVideo: 1, pauseVideo: 2, stopVideo: 5, nextVideo: null };
  Object.keys(R).forEach(function(k){ Player.prototype[k] = rec(k, R[k]); });
  Player.prototype.setVolume = function(){};
  Player.prototype.getPlayerState = function(){ return P.state; };
  Player.prototype.getVideoData = function(){ return {}; };
  Player.prototype.getPlaylist = function(){ return null; };
  Player.prototype.getPlaylistIndex = function(){ return -1; };
  P.fire = function(s){ P.state = s; if (P.events.onStateChange) P.events.onStateChange({ data: s }); };
  window.__FakeYT = { Player: Player };
  if (window.__noYt) return;
  window.YT = window.__FakeYT;
  window.addEventListener("load", function(){ if (typeof window.onYouTubeIframeAPIReady === "function") window.onYouTubeIframeAPIReady(); });
})();`;
const SPY = `(() => {
  if (window.top !== window) return;
  const h = window.__msh = {}, orig = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
  navigator.mediaSession.setActionHandler = (a, f) => { h[a] = f; try { orig(a, f); } catch (e) {} };
  window.__osc = 0; const A = window.AudioContext, co = A.prototype.createOscillator;
  A.prototype.createOscillator = function () { window.__osc++; return co.call(this); };
})();`;
async function shell(seed, { clock = false, noYt = false, routes = null } = {}) {
  const ctx = await newDevice(br, { contextOptions: { timezoneId: "Asia/Tokyo" } });
  if (routes) await routes(ctx);
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => allErrs.push(String((e && e.stack) || e)));
  page.on("dialog", (d) => d.accept().catch(() => {}));
  if (noYt) await page.addInitScript("window.__noYt = true;");
  await page.addInitScript(FAKE_YT); await page.addInitScript(SPY);
  await page.addInitScript((seed) => { if (window.top === window && !sessionStorage.getItem("__s")) { sessionStorage.setItem("__s", "1"); localStorage.setItem("bgm:v1", JSON.stringify(seed)); } }, seed);
  if (clock) await page.clock.install({ time: Date.now() });
  await page.goto(srv.url + "index.html");
  await page.click('.apptab[data-app="bgm"]');
  const fr = await waitFor(() => page.frames().find((f) => /\/bgm\.html/.test(f.url())), { label: "音のフレーム" });
  if (!noYt) await fr.waitForFunction(() => window.__yt && window.__yt.ready);
  await fr.waitForFunction(() => { const b = document.getElementById("bFocusOpen"); return b && !b.hidden; });
  return { ctx, page, fr };
}
function wav(sec, freq = 300) {
  const sr = 8000, n = Math.round(sr * sec), b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(300 * Math.sin(2 * Math.PI * freq * i / sr)), 44 + i * 2);
  return b;
}
const F = (name, sec = 25) => ({ name: name + ".wav", mimeType: "audio/wav", buffer: wav(sec) });
const BAD = (name) => ({ name: name + ".mp3", mimeType: "audio/mpeg", buffer: Buffer.from("not audio at all".repeat(100)) });
const snd = (page) => page.evaluate(() => { const a = document.getElementById("nkSound"); return { paused: a.paused, ct: a.currentTime, src: a.getAttribute("src") || "" }; });
const lock = (page) => page.evaluate(() => { const m = navigator.mediaSession.metadata; return m ? m.title : ""; });
const toast = (fr) => fr.evaluate(() => { const e = document.getElementById("toast"); return e.style.display === "block" ? e.textContent : ""; });
const cards = (fr) => fr.evaluate(() => [...document.querySelectorAll("#auList .aucard")].map((e) => ({ n: e.querySelector(".an").firstChild.textContent, on: e.classList.contains("on") })));
const onCard = async (fr) => { const x = (await cards(fr)).find((x) => x.on); return x ? x.n : ""; };
const put = async (fr, files, n) => { await fr.setInputFiles("#auFile", files); await waitFor(async () => (await cards(fr)).length === n, { label: "取り込み" }); };
const tap = (fr, sel) => fr.evaluate((q) => document.querySelector(q).click(), sel);
const card = (fr, name) => fr.evaluate((name) => [...document.querySelectorAll("#auList .aucard")].find((e) => e.querySelector(".an").firstChild.textContent === name).click(), name);
const yt = (fr) => fr.evaluate(() => ({ st: window.__yt.state, last: (window.__ytLog.slice(-1)[0] || {}).fn }));
const vid = (ch, o = {}) => ({ id: "y" + ch.repeat(11), kind: "video", vid: ch.repeat(11), list: "", title: "曲" + ch.toUpperCase(), cats: [], fav: false, plays: {}, lastAt: 0, updatedAt: 1000, ...o });
const V = (ch) => '="y' + ch.repeat(11) + '"]';
const watchToast = (fr) => fr.evaluate(() => { const e = document.getElementById("toast"); window.__t = []; new MutationObserver(() => { const s = e.textContent; if (s && window.__t.slice(-1)[0] !== s) window.__t.push(s); }).observe(e, { childList: true, characterData: true, subtree: true, attributes: true }); });
const toasts = (fr) => fr.evaluate(() => window.__t);

await sec(8, "変換を確定するEnter", async () => {
  const fire = (fr, sel, type, o) => fr.evaluate(([sel, type, o]) => { document.querySelector(sel).dispatchEvent(new KeyboardEvent(type, { key: "Enter", bubbles: true, cancelable: true, ...o })); }, [sel, type, o]);
  const { page, ctx } = await openTasks({ token: null });
  await page.fill("#nt", "歯医者");
  await fire(page, "#nt", "keydown", { isComposing: true, keyCode: 229 });
  await fire(page, "#nt", "keydown", { keyCode: 229 });       // Safari
  c.ok((await items(page)).length === 0 && await page.inputValue("#nt") === "歯医者", "タスク: 確定のEnterでは足さない", await items(page));
  await page.press("#nt", "Enter");
  c.ok((await items(page)).length === 1, "タスク: ふつうのEnterでは足す");
  await ctx.close();
  const S = await shell({ items: [], mode: "yt" });
  await S.fr.evaluate(() => { window.__n = {}; ["bAdd", "auSave"].forEach((id) => document.getElementById(id).addEventListener("click", (e) => { window.__n[id] = (window.__n[id] || 0) + 1; e.stopImmediatePropagation(); }, true)); });
  for (const [sel, type] of [["#addUrl", "keydown"], ["#addName", "keydown"], ["#auUrl", "keypress"]]) {
    await fire(S.fr, sel, type, { isComposing: true, keyCode: 229 }); await fire(S.fr, sel, type, { keyCode: 229 });
  }
  c.ok(await S.fr.evaluate(() => Object.keys(window.__n).length === 0), "音: 登録の3つの欄でも、確定のEnterでは登録しない", await S.fr.evaluate(() => window.__n));
  for (const [sel, type] of [["#addUrl", "keydown"], ["#addName", "keydown"], ["#auUrl", "keypress"]]) await fire(S.fr, sel, type, { keyCode: 13 });
  c.ok(await S.fr.evaluate(() => window.__n.bAdd === 2 && window.__n.auSave === 1), "音: ふつうのEnterでは登録する", await S.fr.evaluate(() => window.__n));
  await S.ctx.close();
});

await sec(10, "切り替え・停止", async () => {
  const tracks = [{ id: "ra", kind: "stream", name: "局A", url: "https://radio.test/a" }, { id: "rb", kind: "stream", name: "局B", url: "https://radio.test/b" }];
  const { page, fr, ctx } = await shell({ items: [], mode: "au", tracks });
  await ctx.route("https://radio.test/a", async (r) => { await sleep(15000); r.abort().catch(() => {}); });
  await ctx.route("https://radio.test/b", async (r) => { await sleep(300); await r.fulfill({ status: 200, contentType: "audio/wav", body: wav(25) }); });
  await watchToast(fr);
  await card(fr, "局A"); await sleep(700); await card(fr, "局B"); await sleep(1800);
  c.ok(!(await toasts(fr)).some((x) => /もう一度/.test(x)), "読み込み中に別の局へ移っても「もう一度タップ」と出ない", await toasts(fr));
  c.ok(await onCard(fr) === "局B" && await lock(page) === "局B" && !(await snd(page)).paused, "鳴っている局のカードが点き、ロック画面にも出る", [await onCard(fr), await lock(page)]);
  await card(fr, "局A"); await sleep(700); await card(fr, "局A"); await sleep(500);
  c.ok(!(await toasts(fr)).some((x) => /もう一度/.test(x)) && (await snd(page)).paused, "読み込み中に止めても出ない", await toasts(fr));
  await card(fr, "局A"); await sleep(700); await tap(fr, "#mSc"); await tap(fr, '[data-sc="rain"]'); await sleep(1800);
  c.ok(!(await toasts(fr)).some((x) => /もう一度/.test(x)) && await fr.evaluate(() => document.querySelector('[data-sc="rain"]').classList.contains("on")) && !!(await lock(page)), "就寝用の音へ移っても同じ", [await toasts(fr), await lock(page)]);
  await ctx.close();
});

await sec(11, "続きから", async () => {
  const { page, fr, ctx } = await shell({ items: [], mode: "au" });
  await put(fr, [F("講演", 60), F("ほか", 60)], 2);
  const seek = async () => { await page.evaluate(() => { document.getElementById("nkSound").currentTime = 40; }); await sleep(400); };
  await card(fr, "講演"); await sleep(500); await seek();
  await page.evaluate(() => window.__msh.pause()); await sleep(300); await card(fr, "講演"); await sleep(700);
  let s = await snd(page); c.ok(!s.paused && s.ct > 39, "ロック画面で一時停止 → カードを押すと続きから", s);
  await seek(); await card(fr, "講演"); await sleep(300); c.ok((await snd(page)).paused, "カードを押すと止まる"); await card(fr, "講演"); await sleep(700);
  s = await snd(page); c.ok(!s.paused && s.ct > 39 && await lock(page) === "講演", "カードで止めて、もう一度押しても続きから", s);
  await card(fr, "ほか"); await sleep(600); s = await snd(page); c.ok(!s.paused && s.ct < 5, "別の音源は頭から", s);
  await seek(); await page.evaluate(() => window.__msh.nexttrack()); await sleep(700); s = await snd(page);
  c.ok(!s.paused && s.ct < 5, "「次」で移ったものも頭から", s);
  await ctx.close();
});

await sec(12, "YouTube を止める場面", async () => {
  { const { page, fr, ctx } = await shell({ items: [vid("a"), vid("b"), vid("n", { noEmbed: true })], mode: "yt" });
    await tap(fr, "[data-play" + V("a")); c.ok((await yt(fr)).st === 1, "（曲Aが鳴っている）");
    await tap(fr, "[data-del" + V("b")); await sleep(200); c.ok((await yt(fr)).st === 1, "ほかの曲を消しても止まらない", await yt(fr));
    await tap(fr, "[data-del" + V("a")); await sleep(300); c.ok((await yt(fr)).st !== 1, "鳴っている曲を消したら止まる", await yt(fr));
    c.ok(await lock(page) !== "曲A", "ロック画面にも残らない", await lock(page));
    await ctx.close(); }
  { const { fr, ctx } = await shell({ items: [vid("a"), vid("n", { noEmbed: true })], mode: "yt" });
    await tap(fr, "[data-play" + V("a")); await tap(fr, "[data-play" + V("n")); await sleep(400);
    c.ok((await yt(fr)).st !== 1, "埋め込み不可の曲を開いたら、前の曲は止まる", await yt(fr));
    await tap(fr, "#bPlay"); await sleep(300); c.ok((await yt(fr)).st !== 1, "そのまま ▶ を押しても、前の曲は鳴り出さない", await yt(fr));
    await ctx.close(); }
  { const { page, fr, ctx } = await shell({ items: [vid("a")], mode: "yt" });
    await put(fr, [F("一", 2), F("二", 2)], 2);
    await tap(fr, "[data-play" + V("a")); await card(fr, "一"); await sleep(600);
    c.ok((await yt(fr)).st === 2 && !(await snd(page)).paused, "音源を鳴らしたら YouTube は一時停止", await yt(fr));
    await tap(fr, "[data-play" + V("a")); await sleep(2500);
    c.ok((await yt(fr)).st === 1, "音源が自動で次へ進んでも、あとから鳴らした YouTube は止めない", await yt(fr));
    await tap(fr, "#mSc"); await tap(fr, '[data-sc="rain"]'); await sleep(700);
    c.ok((await yt(fr)).st === 1 && !(await snd(page)).paused, "就寝用の音は、これまでどおり重ねられる", await yt(fr));
    await ctx.close(); }
});

await sec(13, "まとめて入れた音源", async () => {
  { const { fr, ctx } = await shell({ items: [], mode: "au" });
    await put(fr, [F("前からある", 25)], 1); await put(fr, [F("01 序曲", 1), F("02 第一楽章", 1), F("03 第二楽章", 1)], 4);
    c.ok((await cards(fr)).map((x) => x.n).join() === "01 序曲,02 第一楽章,03 第二楽章,前からある", "選んだ順に、前からあるものの上へ入る", await cards(fr));
    const seen = []; await card(fr, "01 序曲");
    for (const t0 = Date.now(); Date.now() - t0 < 5500;) { const n = await onCard(fr); if (n && n !== seen[seen.length - 1]) seen.push(n); await sleep(60); }
    c.ok(seen.join().startsWith("01 序曲,02 第一楽章,03 第二楽章"), "その順に流れる", seen);
    await ctx.close(); }
  { const { page, fr, ctx } = await shell({ items: [], mode: "au", tracks: [] });
    await put(fr, [F("良1", 1), BAD("壊1"), BAD("壊2"), F("良2", 25)], 4); await watchToast(fr);
    const order = (await cards(fr)).map((x) => x.n);   // 直す前の版は逆順に並ぶので、間に壊れたものが来るよう短い方から
    await card(fr, order[0] === "良1" ? "良1" : "良2");
    if (order[0] !== "良1") await page.evaluate(() => { document.getElementById("nkSound").currentTime = 24; });
    await sleep(4000);
    const s = await snd(page), t = await toasts(fr);
    c.ok(!s.paused && /良/.test(await onCard(fr)), "壊れたファイルを飛ばして、次の曲が鳴る", [await cards(fr), s]);
    c.ok(!t.some((x) => /もう一度/.test(x)) && t.some((x) => /壊.*再生できなかった/.test(x)), "飛ばしたことを知らせる（「もう一度タップ」とは出ない）", t);
    await fr.evaluate(() => { window.__t = []; }); await card(fr, "壊1"); await sleep(600);
    c.ok((await toasts(fr)).join() === "この音源を再生できませんでした。ファイルが壊れているか、URLが音声ではないかもしれません。", "自分で選んだ壊れたファイルは、理由だけを出す", await toasts(fr));
    await ctx.close(); }
  { const { page, fr, ctx } = await shell({ items: [], mode: "au" });
    await put(fr, [F("良", 1), BAD("壊1"), BAD("壊2")], 3); await watchToast(fr);
    // 鳴らせる曲の実体が途中で無くなった（端末の空きが足りずに消された）
    await card(fr, "良"); await sleep(200);
    await fr.evaluate(() => new Promise((res) => { const r = indexedDB.open("BgmAudioDB", 1); r.onsuccess = () => { const tx = r.result.transaction("tracks", "readwrite"), id = JSON.parse(localStorage.getItem("bgm:v1")).tracks.find((t) => t.name === "良").id; tx.objectStore("tracks").delete(id); tx.oncomplete = () => { r.result.close(); res(); }; }; }));
    await sleep(3000);
    const n = (await toasts(fr)).length; await sleep(1000);
    c.ok((await snd(page)).paused && /ここで止めます/.test((await toasts(fr)).slice(-1)[0] || "") && (await toasts(fr)).length === n, "鳴らせるものが無ければ、知らせて止まる（回り続けない）", await toasts(fr));
    await ctx.close(); }
});

await sec(14, "スリープタイマーと集中タイマー", async () => {
  const { page, fr, ctx } = await shell({ items: [], mode: "sc", focus: { work: 25, brk: 5 } }, { clock: true });
  await tap(fr, "#bFocusOpen"); await tap(fr, "#bFocus"); await tap(fr, '[data-sc="rain"]'); await page.clock.runFor(1500); await sleep(500);
  await tap(fr, '#tbar .tb[data-t="15"]'); await page.clock.runFor(1000);
  for (let i = 0; i < 17; i++) await page.clock.runFor(60000);
  await sleep(300);
  c.ok((await snd(page)).paused, "タイマーで音が止まる");
  c.ok(await page.evaluate(() => localStorage.getItem("nk:focusTimer")) === null && !/あと/.test(await fr.textContent("#fState")), "集中タイマーも止まり、表示も戻る", await fr.textContent("#fState"));
  for (let i = 0; i < 40; i++) await page.clock.runFor(60000);
  c.ok(await page.evaluate(() => window.__osc) === 0, "そのあとチャイムが鳴らない", await page.evaluate(() => window.__osc));
  await ctx.close();
});

await sec(15, "YouTube の部品の読み直し", async () => {
  let n = 0, down = true;
  const API = 'window.YT = window.__FakeYT; setTimeout(function(){ window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(); }, 0);';
  const { fr, ctx } = await shell({ items: [vid("a")], mode: "yt" }, { noYt: true, routes: (ctx) => ctx.route("https://www.youtube.com/iframe_api", (r) => { n++; return down ? r.abort("internetdisconnected") : r.fulfill({ status: 200, contentType: "text/javascript", body: API }); }) });
  await sleep(500);
  await tap(fr, "[data-play" + V("a")); await sleep(500);
  c.ok(n >= 2, "読めていないとき ▶ を押すと、もう一度読みに行く", n);
  await ctx.setOffline(true); await sleep(200); down = false; await ctx.setOffline(false);
  c.ok(await soon(async () => (await yt(fr)).last === "loadVideoById"), "つながったら読み直し、待たせていた曲が始まる", [n, await yt(fr)]);
  await ctx.setOffline(true); await sleep(200); const m = n; await ctx.setOffline(false); await sleep(600);
  c.ok(n === m, "読めたあとは、もう頼まない", [m, n]);
  await ctx.close();
});

c.ok(allErrs.length === 0, "ページの例外が無い", allErrs);
await br.close();
await srv.close();
c.done();
