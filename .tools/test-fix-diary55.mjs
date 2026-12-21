/* ============================================================
   日記帳（diary.html）: 2台・2つの窓で同じ日を書いたとき、書いている最中の取り込みほか（v55）の確認
     node .tools/test-fix-diary55.mjs                    … 全部
     ONLY=a,e node .tools/test-fix-diary55.mjs           … 項目を選ぶ（下の記号）
     DIARY_ROOT=/別の場所 node .tools/test-fix-diary55.mjs … その場所の diary.html・index.html で試す（修正前との比べ用）
   「（変えない）」と付けたものは、修正前から正しく動いていて、直したあとも変わらないことを見る

   a 2台で同じ日記を書いた: 段落ごとに合わせて両方残す。片方だけが変えたときは、消した文は消えたまま。何度同期しても増えない
   b 控えが無い（v54 から更新したばかり）・別の置き場・時計の遅れた端末・暗号化
   c 書いている最中の取り込み: 変わっていなければ画面を触らない。変わったら、打った文も届いた文も残す（変換中・打ちかけのタグ・題名）
   d 別々に作った同じ日の日記と、別のタブ
   e バックアップから戻した日記は、自動同期を ON に戻すと Drive へ送られる
   f 自動同期 OFF のとき、自分で同期した失敗は入口の☁に出る（同期していなければ出さない）
   g 「Driveを作り直す」で送れない写真があっても止まらず、送れなかったことが残る
   h 検索（キーを離さない入力・前後の空白）／無くなったタグの絞り込み／総文字数
   i 書式: 表をまたいだ箇条書き・引用、箇条書きから1項目だけ外す、写真の貼り付け
   j 日付欄をキーボードで打つ／ロック中の Markdown／0時を過ぎたカレンダー
   ============================================================ */
import { startServer, launch, newDevice, collectErrors, makeChecker, sleep, waitFor, ROOT } from "./lib/harness.mjs";
import { createFakeDrive } from "./lib/fake-drive.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const only = (process.env.ONLY || "").split(",").map((s) => s.trim()).filter(Boolean);
const want = (k) => !only.length || only.includes(String(k));
const srv = await startServer(process.env.DIARY_ROOT || ROOT);
const browser = await launch();
const { ok, done } = makeChecker("test-fix-diary55");
const pageErrors = [];
const PC = { viewport: { width: 1400, height: 900 } };

/* ── 道具 ─────────────────────────────────────────── */
async function open(ctx, file = "diary.html") {
  const page = await ctx.newPage();
  page.errs = collectErrors(page);
  page.dialogs = [];
  page.on("dialog", (d) => { page.dialogs.push(d.message()); d.accept().catch(() => {}); });
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.goto(srv.url + file);
  if (file === "diary.html") await ready(page);
  return page;
}
async function ready(f) {
  await f.waitForFunction(() => typeof storageReady !== "undefined" && storageReady === true
    && document.getElementById("calendarDays").children.length > 0 && !!(window.google && google.accounts && google.accounts.oauth2));
  await sleep(150);
}
/** 入口（index.html）と、その中の日記帳 */
async function openShell(ctx) {
  const page = await open(ctx, "index.html");
  await waitFor(() => page.frames().find((f) => f.url().includes("diary.html")), { label: "日記帳の iframe" });
  const diary = page.frames().find((f) => f.url().includes("diary.html"));
  await ready(diary);
  return { page, diary };
}
async function section(name, fn) {
  try { await fn(); } catch (e) { ok(false, name + ": 例外で止まった", String(e && e.message || e).slice(0, 300)); }
}
const driveDiary = (drive) => { const f = drive.byName("diary.json")[0]; return f ? drive.json(f.id) : null; };
/** 端末2台（同じ Drive）。朝の文を書いた今日の日記が、どちらにも同期済み */
async function twoDevices(drive, html = "<div>朝の文</div>", more = {}) {
  const ca = await newDevice(browser, { drive, contextOptions: PC }), cb = await newDevice(browser, { drive, contextOptions: PC });
  const A = await open(ca), B = await open(cb);
  A.ctx = ca; B.ctx = cb;
  await A.evaluate(async ([html, more]) => {
    const now = new Date().toISOString();
    entries.push(Object.assign({ id: genId(), date: localDateStr(), title: "今日の出来事", content: html, contentFormat: "html", tags: ["朝"], createdAt: now, updatedAt: now }, more));
    await saveEntriesToStorage();
    loadEntry(entries[0]); renderEntriesList();
  }, [html, more]);
  await sync(A); await sync(B);
  await B.evaluate(() => loadEntry(entries[0]));
  return [A, B];
}
/** 設定の「Driveへ保存」と同じ。自動の送信・取り込みの間隔も空ける */
async function sync(page) { await page.evaluate(() => drivePushAll(false)); await rested(page); }
const pull = async (page) => { await page.evaluate(() => drivePullAndMerge(true)); await page.evaluate(() => { drivePushLastAt = Date.now(); }); };
const rested = (page) => page.evaluate(() => { if (drivePushQuietTimer) { clearTimeout(drivePushQuietTimer); drivePushQuietTimer = null; } drivePushLastAt = Date.now() + 3600e3; drivePullLastAt = Date.now(); });
/** 本文の終わりに1段落書き足して保存する（自動の送信はさせない） */
async function addLine(page, text) {
  await rested(page);
  await page.click("#contentEditor");
  await page.evaluate(() => rteFocusBody(true));
  await page.keyboard.press("Enter");
  await page.keyboard.type(text);
  await page.evaluate(() => saveEntry(true));
  await rested(page);
}
/** 本文を書き換えて保存する（段落を消したことにするなど） */
const setBody = (page, html) => page.evaluate(async (html) => { rteEditor().innerHTML = html; syncEditorContent(); await saveEntry(true); }, html);
/** 段落の文字の並び（画面・端末・Drive） */
const LINES = (html) => html.replace(/<br>/g, "\n").replace(/<\/(div|p|li|td)>|<(div|p|ul|ol|hr)[^>]*>/g, "\n").replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").split("\n").map((s) => s.trim()).filter(Boolean);
const shown = async (page) => LINES(await page.evaluate(() => serializeEditor(rteEditor())));
const kept = async (page) => LINES(await page.evaluate(() => JSON.parse(localStorage.getItem("diaryEntries"))[0].content));
const sent = (drive) => LINES(driveDiary(drive).entries[0].content);
const count = (list, s) => list.filter((x) => x === s).length;
const once = (list, ...ss) => ss.every((s) => count(list, s) === 1);
const toasts = (page) => page.evaluate(() => (window.__toasts || []).join(" | "));
const listenToasts = (page) => page.evaluate(() => {
  window.__toasts = [];
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => window.__toasts.push(n.textContent)))).observe(document.getElementById("toastRegion"), { childList: true });
});
/** Drive の返事を遅らせる（v.ms。0 なら遅らせない） */
async function slowDrive(ctx, re = /alt=media/) {
  const v = { ms: 0, hit: 0 };
  await ctx.route((u) => u.hostname === "www.googleapis.com" && re.test(u.href), async (r) => { v.hit++; if (v.ms) await sleep(v.ms); await r.fallback(); });
  return v;
}
/** カーソルを、この文字の終わりに置く */
const caretAfter = (page, text) => page.evaluate((text) => {
  const w = document.createTreeWalker(rteEditor(), NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) { const i = n.nodeValue.indexOf(text); if (i >= 0) { rteEditor().focus(); const r = document.createRange(); r.setStart(n, i + text.length); r.collapse(true); rteSetSelection(r); return true; } }
  return false;
}, text);

/* ── a 2台で同じ日記を書いた ───────────────────────── */
if (want("a")) {
  await section("a1", async () => {
    console.log("a) 2台で同じ日記を書いた");
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive);
    await listenToasts(B);
    // A（PC）が昼に書き足して送る。B（スマホ）は受け取らないまま、夜に書き足す。タグもそれぞれに付ける
    await A.evaluate(() => { currentEntry.tags.push("仕事"); });
    await addLine(A, "昼にPCで書いた"); await sync(A);
    await B.evaluate(() => { currentEntry.tags.push("散歩"); });
    await addLine(B, "夜にスマホで書いた"); await sync(B);
    const d = sent(drive);
    ok(once(d, "朝の文", "昼にPCで書いた", "夜にスマホで書いた"), "a1: あとから送っても、先に送った端末の文が残る（朝の文は1つ）", d);
    ok(JSON.stringify(d) === JSON.stringify(["朝の文", "昼にPCで書いた", "夜にスマホで書いた"]), "a1: 書いた順に並ぶ・区切りや写しは入らない", d);
    ok(["朝", "仕事", "散歩"].every((t) => driveDiary(drive).entries[0].tags.includes(t)), "a1: タグも両方残る", driveDiary(drive).entries[0].tags);
    ok(/両方の文を残して/.test(await toasts(B)), "a1: まとめたことを知らせる", await toasts(B));
    ok(JSON.stringify(await shown(B)) === JSON.stringify(d) && JSON.stringify(await kept(B)) === JSON.stringify(d), "a1: 送った端末の画面と保存も同じ中身", [await shown(B), await kept(B)]);
    await pull(A);
    ok(JSON.stringify(await shown(A)) === JSON.stringify(d), "a1: もう1台も同じ中身・同じ並び", await shown(A));
    // 何度同期しても変わらない（増えない・送り合いにならない）
    const u = driveDiary(drive).entries[0].updatedAt;
    for (let i = 0; i < 3; i++) { await sync(A); await sync(B); }
    ok(JSON.stringify(sent(drive)) === JSON.stringify(d) && driveDiary(drive).entries[0].updatedAt === u, "a1: 何度同期しても、増えも書き換えもしない", sent(drive));
    ok(await A.evaluate(() => { const m = JSON.parse(localStorage.getItem("diary:gd:base") || "null"); return !!m && Object.values(m).every((v) => typeof v === "number"); }), "a1: 端末に覚えるのは id と時刻だけ");
    ok(!A.errs.length && !B.errs.length, "a1: エラーなし", [A.errs, B.errs]);
    await A.ctx.close(); await B.ctx.close();
  });
  await section("a2", async () => {
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive, "<div>残す文</div><div>消す文</div>");
    await setBody(B, "<div>残す文</div>"); await sync(B); await pull(A);
    ok(JSON.stringify(await kept(A)) === JSON.stringify(["残す文"]) && JSON.stringify(sent(drive)) === JSON.stringify(["残す文"]), "a2: （変えない）片方だけが変えたときは、消した文は消えたまま", [await kept(A), sent(drive)]);
    // 片方が段落を直し、もう片方が別の段落を足した（開いたままなので、直す前の文は戻らない）
    await setBody(A, "<div>残す文を直した</div>"); await sync(A);
    await addLine(B, "別の段落"); await sync(B);
    ok(JSON.stringify(sent(drive)) === JSON.stringify(["残す文を直した", "別の段落"]), "a2: 直した段落と足した段落が1つずつ（直す前の文は戻さない）", sent(drive));
    // 開き直したあとでも、書いた文は失わない
    await pull(A);
    await addLine(A, "Aの二つ目"); await sync(A);
    await addLine(B, "Bの二つ目"); await B.reload(); await ready(B); await rested(B); await sync(B);
    ok(once(sent(drive), "残す文を直した", "別の段落", "Aの二つ目", "Bの二つ目"), "a2: 送る前に開き直しても、両方の文が1つずつ残る", sent(drive));
    await A.ctx.close(); await B.ctx.close();
  });
  await section("a3", async () => {
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive, '<ul class="todo"><li>牛乳</li><li>手紙</li></ul>');
    await setBody(A, '<ul class="todo"><li data-done="1">牛乳</li><li>手紙</li></ul>'); await sync(A);
    await setBody(B, '<ul class="todo"><li>牛乳</li><li>手紙</li><li>切手</li></ul>'); await sync(B);
    const h = driveDiary(drive).entries[0].content;
    ok(h === '<ul class="todo"><li data-done="1">牛乳</li><li>手紙</li><li>切手</li></ul>', "a3: チェックボックスは項目ごとに合わせる（済みの印も、足した項目も残る）", h);
    // 題名を両方が変えた・写真とファイルの目印
    await A.evaluate(async () => { currentEntry.title = "映画"; await saveEntry(true); }); await sync(A);
    await B.evaluate(async () => { currentEntry.title = "買い物"; await saveEntry(true); });
    await B.evaluate(async () => { const c = document.createElement("canvas"); c.width = c.height = 8; const b = await new Promise((r) => c.toBlob(r)); await insertImageFiles([new File([b], "p.png", { type: "image/png" })]); await saveEntry(true); });
    await sync(B);
    const e = driveDiary(drive).entries[0];
    ok(/映画/.test(e.title) && /買い物/.test(e.title) && /data-did="i/.test(e.content) && /切手/.test(e.content), "a3: 題名は両方残し、写真も失わない", [e.title, e.content]);
    await pull(A); await sync(A); await sync(B);
    ok(driveDiary(drive).entries[0].title === e.title, "a3: 題名も増えていかない", driveDiary(drive).entries[0].title);
    await A.ctx.close(); await B.ctx.close();
  });
}

/* ── b 控えが無い・別の置き場・時計・暗号化 ─────────────── */
if (want("b")) {
  await section("b1", async () => {
    console.log("b) 控えが無い・別の置き場・時計の遅れ・暗号化");
    // v54 から更新したばかり（控えが無い）で、送っていない変更があり、ほかの端末も書いていた
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive);
    await addLine(A, "昼の文"); await sync(A);
    await addLine(B, "夜の文");
    await B.evaluate(() => localStorage.removeItem("diary:gd:base")); await B.reload(); await ready(B); await rested(B);
    await sync(B);
    ok(once(sent(drive), "朝の文", "昼の文", "夜の文"), "b1: 更新して最初の同期でも、両方の文が残る", sent(drive));
    // 相手は変わっていない: 送っていない「消した文」を戻さない
    await pull(A);
    await setBody(A, "<div>朝の文</div><div>夜の文</div>");
    await A.evaluate(() => localStorage.removeItem("diary:gd:base")); await A.reload(); await ready(A); await rested(A);
    await sync(A);
    ok(JSON.stringify(sent(drive)) === JSON.stringify(["朝の文", "夜の文"]), "b1: （変えない）更新して最初の同期で、消した文を戻さない", sent(drive));
    await A.ctx.close(); await B.ctx.close();
  });
  await section("b2", async () => {
    // 別の置き場（別のアカウントなど）につながった。前の置き場とそろっていても、そちらの文を黙って捨てない
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive);
    await addLine(A, "前の置き場に送った文"); await sync(A);
    const old = driveDiary(drive), e = { ...old.entries[0], content: "<div>朝の文</div><div>別の置き場の文</div>", updatedAt: new Date(Date.now() + 1000).toISOString() };
    const f = drive.byName("diary.json")[0]; drive.files.delete(f.id);
    drive.put("diary.json", { ...old, entries: [e] }, { parents: ["appDataFolder"] });
    await sync(A);
    ok(once(sent(drive), "朝の文", "前の置き場に送った文", "別の置き場の文"), "b2: 別の置き場につながっても、どちらの文も残る", sent(drive));
    await A.ctx.close(); await B.ctx.close();
  });
  await section("b3", async () => {
    // 時計が10分遅れた端末で、受け取った日記の文を消した
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive, "<div>残す文</div><div>消す文</div>");
    await B.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => now() - 600e3; const D = Date; window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now()); } static now() { return D.now(); } }; });
    await setBody(B, "<div>残す文</div>");
    await sync(B); await pull(A);
    ok(JSON.stringify(sent(drive)) === JSON.stringify(["残す文"]) && JSON.stringify(await kept(A)) === JSON.stringify(["残す文"]), "b3: 時計の遅れた端末で直した分も、ほかの端末に届く", [sent(drive), await kept(A)]);
    await A.ctx.close(); await B.ctx.close();
  });
  await section("b4", async () => {
    const drive = createFakeDrive();
    const ca = await newDevice(browser, { drive, contextOptions: PC }), cb = await newDevice(browser, { drive, contextOptions: PC });
    const A = await open(ca), B = await open(cb);
    for (const p of [A, B]) await p.evaluate(async () => { document.getElementById("encNewPass").value = "abcdefgh1"; document.getElementById("encNewPass2").value = "abcdefgh1"; await applyPassphrase(); });
    await A.evaluate(async () => { const e = { id: genId(), date: localDateStr(), title: "題", content: "<div>秘密の朝</div>", contentFormat: "html", tags: ["秘密の札"], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; entries.push(e); await saveEntriesToStorage(); loadEntry(e); });
    await sync(A);
    // B は Drive の鍵（A の salt）を、同じパスフレーズから作る
    await B.evaluate(async () => { const f = JSON.parse(localStorage.getItem("diaryDriveEnc") || "null"); await drivePullAndMerge(true).catch(() => {}); });
    B.removeAllListeners("dialog"); B.on("dialog", (d) => d.accept("abcdefgh1").catch(() => {}));
    await sync(B);
    await B.evaluate(() => { if (entries[0]) loadEntry(entries[0]); });
    await addLine(A, "秘密の昼"); await sync(A);
    await addLine(B, "秘密の夜"); await sync(B);
    await pull(A);
    const a = await shown(A), b = await shown(B);
    ok(once(a, "秘密の朝", "秘密の昼", "秘密の夜") && JSON.stringify(a) === JSON.stringify(b), "b4: 暗号化していても、両方の文が残る", [a, b]);
    const raw = await A.evaluate(() => JSON.stringify(Object.assign({}, localStorage))) + await B.evaluate(() => JSON.stringify(Object.assign({}, localStorage))) + [...drive.files.values()].map((f) => f.content.toString("utf8")).join("");
    ok(raw.length > 100 && !/秘密/.test(raw), "b4: （変えない）読める文は、端末の保存にも Drive にも出ていない");
    await ca.close(); await cb.close();
  });
}

/* ── c 書いている最中の取り込み ─────────────────────── */
if (want("c")) {
  await section("c1", async () => {
    console.log("c) 書いている最中の取り込み");
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive);
    // 開いている日記が変わらない取り込み（ほかの日の日記だけが届く）
    await A.evaluate(async () => { entries.push({ id: genId(), date: "2026-01-05", title: "ほかの日", content: "x", contentFormat: "html", tags: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }); await saveEntriesToStorage(); });
    await sync(A);
    await B.evaluate(() => { window.__ed = rteEditor(); document.getElementById("tagInput").value = "打ちかけの"; });
    await caretAfter(B, "朝の文");
    await pull(B);
    ok(await B.evaluate(() => rteEditor() === window.__ed && document.activeElement === window.__ed && entries.length === 2), "c1: 開いている日記が変わらない取り込みでは、画面もカーソルもそのまま");
    ok(await B.evaluate(() => document.getElementById("tagInput").value === "打ちかけの"), "c1: 打ちかけのタグも残る");
    await B.keyboard.type("つづき"); await sleep(1200);
    ok(JSON.stringify(await kept(B)) === JSON.stringify(["朝の文つづき"]), "c1: そのまま打った文字が、続きに入って保存される", await kept(B));
    await A.ctx.close(); await B.ctx.close();
  });
  await section("c2", async () => {
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive, "<div>一段目</div><div>二段目</div>");
    const slow = await slowDrive(B.ctx);
    // A が一段目の前と終わりに足す。B は取り込みの最中に二段目の続きを打つ
    await setBody(A, "<div>前に足した</div><div>一段目</div><div>二段目</div><div>後に足した</div>"); await sync(A);
    await caretAfter(B, "二段目");
    slow.ms = 700;
    const p = pull(B);
    await sleep(300); await B.keyboard.type("を打つ");
    await p;
    await B.keyboard.type("途中");
    await sleep(1200);
    const e = ["前に足した", "一段目", "二段目を打つ途中", "後に足した"];
    ok(JSON.stringify(await shown(B)) === JSON.stringify(e), "c2: 取り込みの前後に打った文字も、届いた段落も、画面に残る", await shown(B));
    ok(JSON.stringify(await kept(B)) === JSON.stringify(e), "c2: 保存した中身も画面と同じ", await kept(B));
    // 元に戻す（Ctrl+Z）で、届いた段落まで消さない
    await B.keyboard.press("Control+z"); await sleep(1100);
    const z = await kept(B);
    ok(z.includes("前に足した") && z.includes("後に足した") && !z.some((x) => /を打つ途中/.test(x)), "c2: 元に戻しても、戻るのは自分の打った分だけ", z);
    await A.ctx.close(); await B.ctx.close();
  });
  await section("c3", async () => {
    // 送信のあいだ（写真・diary.json を送っている間）に打つ
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive, "<div>一段目</div>");
    const slow = await slowDrive(B.ctx, /\/upload\//);
    await addLine(A, "Aの文"); await sync(A);
    await addLine(B, "Bの文");
    slow.ms = 900;
    const p = B.evaluate(() => drivePushRun(true));
    await sleep(500); await B.keyboard.type("の続き"); await p; await sleep(1200);
    slow.ms = 0; await sync(B);
    ok(once(sent(drive), "一段目", "Aの文", "Bの文の続き"), "c3: 送っている間に打っても、混ぜた文を画面の古い本文で消さない", sent(drive));
    await A.ctx.close(); await B.ctx.close();
  });
  await section("c4", async () => {
    // 日本語の変換中に届いた
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive, "<div>一段目</div>");
    await addLine(A, "Aの文"); await sync(A);
    const cdp = await B.ctx.newCDPSession(B);
    await caretAfter(B, "一段目");
    await cdp.send("Input.imeSetComposition", { text: "きょう", selectionStart: 3, selectionEnd: 3 });
    await pull(B);
    await cdp.send("Input.imeSetComposition", { text: "きょうは", selectionStart: 4, selectionEnd: 4 });
    ok(await B.evaluate(() => document.activeElement === rteEditor()) && (await shown(B)).join() === "一段目きょうは", "c4: 変換中は画面を触らない（変換が切れない）", await shown(B));
    await sleep(1100);
    ok(once(await kept(B), "一段目きょうは", "Aの文"), "c4: そのあいだの保存にも、届いた文が入っている", await kept(B));
    await cdp.send("Input.insertText", { text: "今日は晴れ" }); await sleep(1200);
    ok(JSON.stringify(await shown(B)) === JSON.stringify(["一段目今日は晴れ", "Aの文"]) && JSON.stringify(await kept(B)) === JSON.stringify(["一段目今日は晴れ", "Aの文"]), "c4: 変換が終わると、届いた文も画面に出る。保存も同じ", [await shown(B), await kept(B)]);
    await B.keyboard.type("！"); await sleep(1100);
    ok(once(await kept(B), "一段目今日は晴れ！", "Aの文"), "c4: カーソルは打っていたところのまま", await kept(B));
    ok(!B.errs.length, "c4: エラーなし", B.errs);
    await A.ctx.close(); await B.ctx.close();
  });
  await section("c5", async () => {
    // 題名を打っている最中・タグと題名が届く
    const drive = createFakeDrive();
    const [A, B] = await twoDevices(drive);
    await A.evaluate(async () => { currentEntry.tags.push("届いた札"); await saveEntry(true); }); await addLine(A, "Aの文"); await sync(A);
    await B.fill("#editorTitle", ""); await B.click("#editorTitle"); await B.keyboard.type("Bの題");
    await pull(B);
    await B.keyboard.type("名"); await sleep(1200);
    const e = await B.evaluate(() => ({ t: document.getElementById("editorTitle").value, s: JSON.parse(localStorage.getItem("diaryEntries"))[0], tags: document.getElementById("tagsDisplay").textContent }));
    ok(e.t === "Bの題名" && e.s.title === "Bの題名" && /Aの文/.test(e.s.content) && e.s.tags.includes("届いた札") && /届いた札/.test(e.tags), "c5: 題名を打っている最中でも、題名・届いた文・タグが残る", e);
    await A.ctx.close(); await B.ctx.close();
  });
}

/* ── d 別々に作った同じ日の日記・別のタブ ─────────────── */
if (want("d")) {
  await section("d1", async () => {
    console.log("d) 別々に作った同じ日の日記・別のタブ");
    const drive = createFakeDrive();
    const ca = await newDevice(browser, { drive, contextOptions: PC }), cb = await newDevice(browser, { drive, contextOptions: PC });
    const A = await open(ca), B = await open(cb);
    await sync(A); await sync(B);
    await A.evaluate(() => writeToday()); await A.keyboard.type("PCで書いた今日"); await A.evaluate(() => saveEntry(true)); await sync(A);
    // B は電波の無いところで今日の日記を作り、つながったあとも打ち続ける
    const slow = await slowDrive(cb, /alt=media|\/upload\//);
    await rested(B);
    await B.evaluate(() => { drivePullLastAt = Date.now(); return writeToday(); }); await B.keyboard.type("スマホで書いた");
    await B.evaluate(() => saveEntry(true));
    slow.ms = 500;
    const p = B.evaluate(() => drivePushRun(true));
    for (let i = 0; i < 10; i++) { await B.keyboard.type("あ"); await sleep(200); }
    await p; await sleep(1000); slow.ms = 0; await sync(B);
    const all = driveDiary(drive).entries, d = all.map((e) => e.content).join();
    ok(all.length === 1 && /PCで書いた今日/.test(d) && /スマホで書いたあああああああああ/.test(d), "d1: 打ち続けていても、相手の書いた今日の文が消えない（1件にまとまる）", d);
    await sync(A); await sync(B); await sync(A);
    const d2 = driveDiary(drive).entries.map((e) => e.content).join();
    ok((d2.match(/PCで書いた今日/g) || []).length === 1 && (d2.match(/スマホで書いた/g) || []).length === 1, "d1: 何度同期しても、同じ文が2度並ばない", d2);
    await ca.close(); await cb.close();
  });
  await section("d2", async () => {
    // 同じ端末の2つのタブで、同じ日記を開いている
    const ctx = await newDevice(browser, { contextOptions: PC });
    const A = await open(ctx);
    await A.evaluate(async () => { const e = { id: genId(), date: localDateStr(), title: "t", content: "<div>元の文</div>", contentFormat: "html", tags: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }; entries.push(e); await saveEntriesToStorage(); loadEntry(e); });
    const B = await open(ctx);
    await B.evaluate(() => { loadEntry(entries[0]); document.getElementById("tagInput").value = "打ちかけ"; });
    // B で打っている途中（まだ保存していない）に、A が保存する
    await caretAfter(B, "元の文"); await B.keyboard.press("Enter"); await B.keyboard.type("Bで打った");
    await B.evaluate(() => { clearTimeout(autoSaveTimer); });
    await A.evaluate(async () => { rteEditor().innerHTML = "<div>元の文</div><div>Aで打った</div>"; syncEditorContent(); await saveEntry(true); });
    await sleep(400);
    await B.keyboard.type("続き"); await sleep(1300);
    const b = await shown(B), s = await kept(B);
    ok(once(b, "元の文", "Aで打った", "Bで打った続き") && JSON.stringify(b) === JSON.stringify(s), "d2: 別のタブの分も、打っていた分も残り、画面と保存が同じ", [b, s]);
    await sleep(300);
    ok(JSON.stringify(await shown(A)) === JSON.stringify(s), "d2: 先に保存したタブの画面も同じになる", await shown(A));
    ok(await B.evaluate(() => document.getElementById("tagInput").value === "打ちかけ"), "d2: 打ちかけのタグが残る");
    // A だけが直したときは、B の画面はそのまま直る（文は増えない）
    await B.evaluate(() => { window.__ed = rteEditor(); });
    await A.evaluate(async () => { rteEditor().innerHTML = "<div>元の文</div>"; syncEditorContent(); await saveEntry(true); }); await sleep(500);
    ok(JSON.stringify(await shown(B)) === JSON.stringify(["元の文"]) && await B.evaluate(() => rteEditor() === window.__ed), "d2: 相手だけが消したときは消える。画面は作り直さない", await shown(B));
    await ctx.close();
  });
}

/* ── e バックアップから戻した日記 ───────────────────── */
if (want("e")) await section("e", async () => {
  console.log("e) バックアップから戻した日記を送る");
  const drive = createFakeDrive();
  const ctx = await newDevice(browser, { drive, contextOptions: PC });
  const { page, diary } = await openShell(ctx);
  await diary.evaluate(async () => {
    const t = new Date(Date.now() - 86400e3).toISOString();
    entries.push({ id: "e-new", date: "2026-02-02", title: "あとで直した", content: "<div>元の文</div><div>あとで消した文</div>", contentFormat: "html", tags: [], createdAt: t, updatedAt: t });
    await saveEntriesToStorage();
  });
  const bk = { app: "nikki-kininari", version: 1, diary: await diary.evaluate(() => { const l = JSON.parse(localStorage.getItem("diaryEntries")); l.push({ id: "e-old", date: "2026-02-01", title: "戻した日記", content: "戻した文", contentFormat: "html", tags: [], createdAt: "2026-02-01T00:00:00.000Z", updatedAt: "2026-02-01T00:00:00.000Z" }); return JSON.stringify(l); }) };
  bk.app = await page.evaluate(async () => (await (await fetch("index.html")).text()).match(/KN_BACKUP_APP\s*=\s*'([^']+)'/)[1]);
  // バックアップのあとで直して、Drive へ送った
  await diary.evaluate(async () => { entries[0].content = "<div>元の文</div>"; entries[0].updatedAt = new Date().toISOString(); await saveEntriesToStorage(); await drivePushAll(false); });
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nk55-")), "bk.json");
  fs.writeFileSync(file, JSON.stringify(bk));
  await page.click("#knBackupBtn");
  await page.setInputFiles("#knImport", file);
  await sleep(4500);
  const d2 = page.frames().find((f) => f.url().includes("diary.html")); await ready(d2);
  ok(await d2.evaluate(() => !autoSyncDriveEnabled && drivePendingAt() > 0 && entries.length === 2), "e: 取り込んだあとは自動同期が OFF で、送っていない印が付いている");
  ok(driveDiary(drive).entries.length === 1, "e: （変えない）ON に戻すまでは送らない");
  await page.click("#knBackupBtn"); await sleep(300); await page.click("#knSyncAuto");
  let arrived = true;
  try { await waitFor(() => driveDiary(drive).entries.some((e) => e.id === "e-old"), { timeout: 8000 }); } catch (e) { arrived = false; }
  ok(arrived, "e: 自動同期を ON に戻すと、戻した日記が Drive に届く", driveDiary(drive).entries.map((e) => e.title));
  const e = driveDiary(drive).entries.find((x) => x.id === "e-new");
  ok(e && !/あとで消した文/.test(e.content), "e: （変えない）Drive のほうが新しい日記は、古いバックアップの文を混ぜない", e);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  await ctx.close();
});

/* ── f 自動同期 OFF のときの失敗 ─────────────────────── */
if (want("f")) await section("f", async () => {
  console.log("f) 自動同期 OFF のとき、自分で同期した失敗");
  const drive = createFakeDrive();
  const ctx = await newDevice(browser, { drive, contextOptions: PC });
  await ctx.addInitScript(() => { try { if (localStorage.getItem("shared:nksync:auto") === null) localStorage.setItem("shared:nksync:auto", "0"); } catch (e) {} });
  const p = await open(ctx);
  await p.evaluate(async () => { await writeToday(); rteEditor().innerHTML = "one"; syncEditorContent(); await saveEntry(true); await drivePushAll(false); });
  ok(await p.evaluate(() => diarySyncTrouble()) === null, "f: （変えない）うまくいっていれば何も出さない");
  await p.evaluate(async () => { rteEditor().innerHTML = "two"; syncEditorContent(); await saveEntry(true); });
  await p.evaluate(() => { const o = JSON.parse(localStorage.getItem("shared:gd:token")); o.exp = 1; localStorage.setItem("shared:gd:token", JSON.stringify(o)); });
  ok(await p.evaluate(() => diarySyncTrouble()) === null, "f: （変えない）同期していなければ、送っていない日記があっても出さない");
  await p.evaluate(() => drivePushRun(true));   // 入口の「今すぐ全部同期」と同じ
  ok(/未送信/.test(String(await p.evaluate(() => diarySyncTrouble()))), "f: ログインが切れていて送れなかったら、そう出す");
  await p.evaluate(() => { const o = JSON.parse(localStorage.getItem("shared:gd:token")); o.exp = Date.now() + 3600e3; localStorage.setItem("shared:gd:token", JSON.stringify(o)); });
  // ほかの端末が、別のパスフレーズで暗号化していた
  const f = drive.byName("diary.json")[0], plain = f.content;
  f.content = Buffer.from(await p.evaluate(async () => { const salt = crypto.getRandomValues(new Uint8Array(16)); const k = await ENC.deriveKey("otherpass1", salt, 250000); return JSON.stringify(await ENC.encryptString(JSON.stringify({ entries: [], deleted: [] }), k, salt, 250000)); }));
  await p.evaluate(() => drivePushRun(true));
  ok(/暗号化/.test(String(await p.evaluate(() => diarySyncTrouble()))), "f: 開けない日記で止まったら、そう出す（✅ のままにしない）", await p.evaluate(() => diarySyncTrouble()));
  f.content = plain; await p.evaluate(() => { localStorage.removeItem("diaryDriveEnc"); return drivePushRun(true); });
  ok(await p.evaluate(() => diarySyncTrouble()) === null, "f: うまくいったら消える", await p.evaluate(() => diarySyncTrouble()));
  await ctx.close();
});

/* ── g Driveを作り直す ──────────────────────────────── */
if (want("g")) await section("g", async () => {
  console.log("g) Driveを作り直すとき、写真を送れなかった");
  const drive = createFakeDrive();
  const ctx = await newDevice(browser, { drive, contextOptions: PC });
  const v = { fail: false };
  await ctx.route((u) => u.hostname === "www.googleapis.com" && /\/upload\//.test(u.href), (r) => {
    if (v.fail && /dy-img-/.test((r.request().postDataBuffer() || Buffer.alloc(0)).toString("latin1").slice(0, 600))) return r.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    return r.fallback();
  });
  const p = await open(ctx);
  await p.evaluate(async () => { await writeToday(); await drivePushAll(false); });
  await rested(p);
  await p.evaluate(async () => { const c = document.createElement("canvas"); c.width = c.height = 8; const b = await new Promise((r) => c.toBlob(r)); await insertImageFiles([new File([b], "p.png", { type: "image/png" })]); await saveEntry(true); });
  await rested(p);
  p.dialogs.length = 0; v.fail = true;
  await p.evaluate(() => driveRebuildRemote(false));
  ok(!p.dialogs.some((d) => /object Object|見つかりません/.test(d)), "g: 「画像[object Object]枚が見つかりません」と聞かれない", p.dialogs);
  ok(/data-did/.test(JSON.stringify(driveDiary(drive).entries)), "g: 日記の本文は作り直せている");
  ok(await p.evaluate(() => drivePendingAt() > 0 && driveAttFailed === 1), "g: 送れなかった写真が残っている（次の同期でもう一度送る）", await p.evaluate(() => [drivePendingAt(), driveAttFailed]));
  v.fail = false; await p.evaluate(() => drivePushRun(true));
  ok([...drive.files.values()].some((f) => /^dy-img-/.test(f.name)) && await p.evaluate(() => driveAttFailed === 0), "g: 次の同期で送れる");
  await ctx.close();
});

/* ── h 検索・タグ・文字数 ───────────────────────────── */
if (want("h")) await section("h", async () => {
  console.log("h) 検索・タグの絞り込み・総文字数");
  const ctx = await newDevice(browser, { contextOptions: PC });
  const p = await open(ctx);
  await p.evaluate(async () => {
    const mk = (date, title, content, tags) => ({ id: genId(), date, title, content, contentFormat: "html", tags, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    entries.push(mk("2026-12-01", "一", "<div><strong>海</strong>を見た</div>", ["旅"]), mk("2026-12-02", "二", '<div>山<span class="dy-file" data-fid="fabcdef1" data-name="a.pdf">a.pdf</span></div>', []));
    await saveEntriesToStorage(); renderEntriesList(); updateStats();
  });
  ok(await p.evaluate(() => document.getElementById("totalChars").textContent) === "5", "h: 総文字数は、書式やファイルの名前を除いた本文の文字の数", await p.evaluate(() => document.getElementById("totalChars").textContent));
  const n = () => p.evaluate(() => document.querySelectorAll("#entriesList .entry-item").length);
  await p.fill("#searchInput", "海");   // 音声入力・候補の選択・貼り付けと同じく、キーを離す合図が来ない
  ok(await n() === 1, "h: キーを使わない入力でも、すぐ検索する", await n());
  await p.fill("#searchInput", " 海 "); await p.evaluate(() => filterEntries());
  ok(await n() === 1, "h: 前後に空白が入っても見つかる", await n());
  await p.fill("#searchInput", ""); await p.evaluate(() => filterEntries());
  await p.evaluate(() => { toggleTagFilter("旅"); loadEntry(entries[0]); });
  await p.evaluate(() => removeTag(0)); await sleep(200);
  ok(await n() === 2, "h: 絞り込んでいたタグが無くなったら、絞り込みも外れる（空の一覧のまま戻せなくならない）", await n());
  await ctx.close();
});

/* ── i 書式 ─────────────────────────────────────────── */
if (want("i")) await section("i", async () => {
  console.log("i) 表をまたいだ書式・箇条書きから1項目だけ外す・写真の貼り付け");
  const ctx = await newDevice(browser, { contextOptions: PC });
  const p = await open(ctx);
  await p.evaluate(async () => { await writeToday(); });
  const put = async (html) => { await p.evaluate((h) => { rteEditor().innerHTML = h; syncEditorContent(); rteEditor().focus(); }, html); };
  const cmd = (n) => p.click(`#rteBar [data-cmd="${n}"]`);
  const T = "<table><tbody><tr><td>体温</td></tr></tbody></table>";
  await put(`<div>朝</div>${T}<div>昼</div><div>夜</div>`); await p.keyboard.press("Control+a"); await cmd("ul");
  let h = await p.evaluate(() => currentEntry.content);
  ok(LINES(h).join() === "朝,体温,昼,夜" && /<li>朝<\/li><\/ul><table>.*<\/table><ul><li>昼<\/li><li>夜<\/li><\/ul>/.test(h), "i: 表をまたいで箇条書きにしても、順番が変わらない", h);
  await put("<div>朝</div><ul><li>a</li></ul><div>夜</div>"); await p.keyboard.press("Control+a"); await cmd("quote");
  h = await p.evaluate(() => currentEntry.content);
  ok(LINES(h).join() === "朝,a,夜" && (h.match(/<blockquote>/g) || []).length === 2, "i: 箇条書きをまたいで引用にしても、順番が変わらない", h);
  await put('<ul class="todo"><li data-done="1">一</li><li>二</li><li data-done="1">三</li></ul>');
  await caretAfter(p, "二"); await cmd("todo");
  h = await p.evaluate(() => currentEntry.content);
  ok(h === '<ul class="todo"><li data-done="1">一</li></ul><div>二</div><ul class="todo"><li data-done="1">三</li></ul>', "i: チェックボックスを押すと、カーソルのある項目だけが外れる（ほかの済みの印は残る）", h);
  await put("<ul><li>一</li><li>二</li></ul>"); await p.keyboard.press("Control+a"); await cmd("ul");
  h = await p.evaluate(() => currentEntry.content);
  ok(h === "<div>一</div><div>二</div>", "i: （変えない）全部選んで押せば、全部外れる", h);
  // 日記の写真をコピーして貼る
  const did = await p.evaluate(async () => { rteEditor().innerHTML = ""; const c = document.createElement("canvas"); c.width = 30; c.height = 20; const b = await new Promise((r) => c.toBlob(r)); await insertImageFiles([new File([b], "p.png", { type: "image/png" })]); await saveEntry(true); return rteEditor().querySelector("img").dataset.did; });
  await p.evaluate((did) => {
    rteEditor().innerHTML = "<div>x</div>"; syncEditorContent(); rteFocusBody(true);
    const dt = new DataTransfer(); dt.setData("text/html", `<img data-did="${did}">写真`); dt.setData("text/plain", "写真");
    rteEditor().dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  }, did);
  await sleep(400);
  ok(await p.evaluate(() => { const i = rteEditor().querySelector("img[data-did]"); return !!i && /^blob:/.test(i.src) && i.naturalWidth === 30; }), "i: 貼り付けた写真が、すぐに見える", await p.evaluate(() => rteEditor().innerHTML));
  await ctx.close();
});

/* ── j 日付欄・ロック中の Markdown・0時 ───────────────── */
if (want("j")) {
  await section("j1", async () => {
    console.log("j) 日付欄・ロック中の Markdown・0時");
    const ctx = await newDevice(browser, { contextOptions: { ...PC, locale: "en-US" } });
    const p = await open(ctx);
    await p.evaluate(async () => {
      const mk = (date, title) => ({ id: genId(), date, title, content: title, contentFormat: "html", tags: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      entries.push(mk("2026-12-01", "一日"), mk("2026-12-20", "動かす")); await saveEntriesToStorage(); loadEntry(entries[1]);
      window.__dates = []; const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === "diaryEntries") window.__dates.push(JSON.parse(v).find((e) => e.title === "動かす").date); return s.call(this, k, v); };
    });
    await listenToasts(p);
    // 月/日/年 の順に打つ（12 → 15 → 2025）。日を打つ途中の「1日」には、もう日記がある
    await p.focus("#editorDate"); await p.keyboard.type("12152025", { delay: 60 }); await sleep(200);
    await p.click("#contentEditor"); await sleep(500);
    const r = await p.evaluate(() => ({ d: JSON.parse(localStorage.getItem("diaryEntries")).find((e) => e.title === "動かす").date, all: window.__dates }));
    ok(r.d === "2025-12-15", "j1: 日付をキーボードで最後まで打てる（途中の日に日記があっても断られない）", [r, await toasts(p)]);
    ok(r.all.every((d) => d === "2026-12-20" || d === "2025-12-15"), "j1: 打つ途中の日付（西暦0002年など）では保存しない", r.all);
    await p.evaluate(() => { const i = document.getElementById("editorDate"); i.value = "2026-12-18"; i.dispatchEvent(new Event("change")); }); await sleep(300);
    ok(await p.evaluate(() => currentEntry.date) === "2026-12-18", "j1: （変えない）カレンダーから選んだときは、すぐ移す");
    await p.focus("#editorDate"); await p.keyboard.type("12310002", { delay: 60 }); await p.keyboard.press("Enter"); await sleep(300);
    ok(await p.evaluate(() => currentEntry.date === "2026-12-18" && document.getElementById("editorDate").value === "2026-12-18"), "j1: ありえない年は断って、元の日付に戻す", await p.evaluate(() => [currentEntry.date, document.getElementById("editorDate").value]));
    await ctx.close();
  });
  await section("j2", async () => {
    const ctx = await newDevice(browser, { contextOptions: { ...PC, acceptDownloads: true } });
    let { page, diary } = await openShell(ctx);
    await diary.evaluate(async () => { await writeToday(); document.getElementById("encNewPass").value = "abcdefgh1"; document.getElementById("encNewPass2").value = "abcdefgh1"; await applyPassphrase(); });
    await page.reload();
    await waitFor(() => page.frames().find((f) => f.url().includes("diary.html")));
    diary = page.frames().find((f) => f.url().includes("diary.html")); await ready(diary);
    await diary.evaluate(() => closeModal("unlockModal"));
    await page.click('.apptab[data-app="tasks"]'); await sleep(400);
    let dl = 0; page.on("download", () => dl++);
    await page.click("#knBackupBtn"); await sleep(300); await page.click("#knMd"); await sleep(800);
    const v = { tab: await page.evaluate(() => document.querySelector(".apptab.active").dataset.app), modal: await diary.evaluate(() => document.getElementById("unlockModal").classList.contains("active")) };
    ok(v.tab === "diary" && v.modal, "j2: ロック中に Markdown を押すと、日記帳のタブでパスフレーズを聞く", v);
    await diary.evaluate(async () => { document.getElementById("unlockPass").value = "abcdefgh1"; await submitUnlock(); }); await sleep(1000);
    ok(dl === 1, "j2: 解除したら、そのまま書き出す", dl);
    await ctx.close();
  });
  await section("j3", async () => {
    const ctx = await newDevice(browser, { contextOptions: PC });
    const p = await ctx.newPage();
    p.on("pageerror", (e) => pageErrors.push(e.message));
    await p.clock.install({ time: new Date("2026-12-20T23:50:00") });
    await p.goto(srv.url + "diary.html"); await p.clock.runFor(2000);
    const s = () => p.evaluate(() => ({ cal: (document.querySelector(".calendar-day.today") || {}).textContent, btn: document.getElementById("writeTodayDate").textContent }));
    const a = await s();
    await p.clock.fastForward("08:00:00"); await p.clock.runFor(61000);
    const b = await s();
    ok(/20/.test(a.cal) && /21/.test(b.cal) && /21/.test(b.btn), "j3: 開いたまま0時を過ぎたら、カレンダーの「今日」も移る", [a, b]);
    await ctx.close();
  });
}

ok(pageErrors.length === 0, "ページの例外なし", pageErrors.slice(0, 5));
await browser.close();
await srv.close();
done();
