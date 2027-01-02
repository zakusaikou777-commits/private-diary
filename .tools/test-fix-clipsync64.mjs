/* くつろぎ「読み上げの音声」の、声の切り替えと端末どうしの同期（v64）の検証（配布には不要。要 playwright）
     node .tools/test-fix-clipsync64.mjs            … 全部（節ごとに並べて動かす。30秒ほど）
     node .tools/test-fix-clipsync64.mjs --root=DIR … 別の場所のファイルで
     node .tools/test-fix-clipsync64.mjs a c        … 一部だけ

   1台＝ブラウザのコンテキスト1つ。同じ偽の Drive（lib/fake-drive.mjs）を見せて、PC とスマホの代わりにする。
   a 付けた音声が届いて流れる     b 付け直す・外す          c 両方で変えた・時計がずれている
   d 2台が同時に送った           e 途中で切れた・ログイン切れ  f つないでいない・自動同期OFF・許可が無い
   g 壊れたファイル              h 送り受けの最中に変えた      i 使っていない人・入口の中・取り込み
   j 声を足して切り替える         k 声を足す・名前・消すが伝わる  l 書き出し・v63 の音声・名前だけ消えた声
   m ファイル名から文を当てる      n まとめて選んで付ける
   o バックアップから戻した音声が、次の同期で消えない・まとめて選ぶ間に、その声が消された
   p 最後の1件を外しても、黙って別の声に切り替わらない    q はじめての同期で、両方の端末の音声を失わない
   r 混み合い・空き不足・届いている途中で声を消す         s 見るだけでは設定を変えない・練習の途中で声が変わらない・当て方の印 */
import path from "node:path";
import { startServer, launch, newDevice, makeChecker, collectErrors, waitFor, sleep, ROOT } from "./lib/harness.mjs";
import { createFakeDrive } from "./lib/fake-drive.mjs";

const rootArg = process.argv.find((a) => a.startsWith("--root="));
const root = rootArg ? path.resolve(rootArg.slice(7)) : ROOT;
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const { ok, done } = makeChecker("test-fix-clipsync64");
const G = "https://www.googleapis.com/auth/", FILE = G + "drive.file", ALL = [FILE, G + "drive.appdata", G + "calendar.events"].join(" ");
const MARK = "nk:voiceClipsAt", PRE = "nk-voice-";

/** 長さ sec 秒の音（WAV） */
function wav(sec, sr = 8000) {
  const n = Math.round(sec * sr), b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i * 0.17)), 44 + i * 2);
  return b;
}
const CFG = { gateSeen: true, steps: { heavy: true }, hand: "R", pace: 1, bg: "", bgVol: 18, wake: false, advance: "time", stageMin: 0, vPitch: 1, vRate: 0.9 };
const SHORT = { steps: [{ id: "intro", name: "導入", always: true, lines: [{ say: "始めます。", hold: 0 }] }, { id: "calm", name: "背景公式", always: true, lines: [{ say: "落ち着いている。", hold: 0 }] },
  { id: "heavy", name: "重感", def: true, hand: true, lines: [{ say: "%A%腕が、重たい。", hold: 0 }] }], cancel: [{ say: "戻します。", hold: 0 }, { say: "目を開けます。", hold: 0 }], updatedAt: 1 };
const A = "始めます。", B = "落ち着いている。", C = "右腕が、重たい。", D = "戻します。";

function INIT(arg) {
  if (!sessionStorage.getItem("__seeded")) { for (const k in arg.seed) if (localStorage.getItem(k) === null) localStorage.setItem(k, arg.seed[k]); sessionStorage.setItem("__seeded", "1"); }
  if (arg.skew) { const N = Date.now.bind(Date); Date.now = () => N() + arg.skew; }
  const T = window.__t = { log: [], confirm: [] };
  window.SpeechSynthesisUtterance = function (t) { this.text = String(t); };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speaking: false, pending: false, getVoices: () => [{ name: "Test ja", lang: "ja-JP", voiceURI: "x", localService: true }],
    speak(u) { T.log.push(u.text); setTimeout(() => { if (u.onstart) u.onstart({}); setTimeout(() => u.onend && u.onend({}), 80); }, 0); }, cancel() {} } });
  const P = AudioContext.prototype, cs = BaseAudioContext.prototype.createBufferSource;
  P.createBufferSource = function () { const s = cs.call(this), st = s.start.bind(s); s.start = (...a) => { T.log.push("♪" + s.buffer.duration.toFixed(1)); return st(...a); }; return s; };
  window.prompt = (m, d) => { T.asked = [m, d]; return T.answer === undefined ? null : T.answer; };
  window.confirm = (m) => { T.confirm.push(m); return true; };
}
const srv = await startServer(root);
const browser = await launch({ args: ["--autoplay-policy=user-gesture-required"] });
const token = (scope = ALL) => JSON.stringify({ token: "fake." + Buffer.from(scope).toString("base64"), exp: Date.now() + 3600e3 * 24 * 400, scope });

/** 端末1台。o: {scope: トークンの権限（null なら未ログイン）, auto, skew: 時計のずれ（ミリ秒）, seed} */
async function device(drive, o = {}) {
  const seed = { "autogenic:cfg": JSON.stringify(CFG), "autogenic:script": JSON.stringify(SHORT), "shared:gd:cid": "test-client", ...o.seed };
  if (o.scope !== null) seed["shared:gd:token"] = token(o.scope);
  if (o.auto === false) seed["shared:nksync:auto"] = "0";
  const ctx = await newDevice(browser, { drive, contextOptions: { timezoneId: "Asia/Tokyo", viewport: { width: 390, height: 844 } } });
  await ctx.addInitScript(INIT, { seed, skew: o.skew || 0 });
  return ctx;
}
async function open(ctx, file = "autogenic.html") {
  const page = await ctx.newPage(), errs = collectErrors(page);
  await page.goto(srv.url + file);
  return wrap(page, page, errs);
}
function wrap(page, F, errs) {
  const P = { page, F, errs,
    row: (t) => F.locator("#clipBody .crow").filter({ has: F.locator(".ct", { hasText: new RegExp("^" + t + "$") }) }),
    act: (t, a) => P.row(t).locator(`[data-act="${a}"]`).click(),
    show: async () => { await F.click("#clipOpen"); await F.waitForSelector("#clipBody .crow"); },
    /** ファイルを付けて、保存が済むまで待つ */
    put: async (t, sec, name = "x.wav") => {
      const m = await P.mark(), [fc] = await Promise.all([page.waitForEvent("filechooser"), P.act(t, "file")]);
      await fc.setFiles({ name, mimeType: "audio/wav", buffer: wav(sec) });
      await waitFor(async () => (await P.mark()) !== m); await sleep(60);
    },
    del: async (t) => { const m = await P.mark(); await P.act(t, "del"); await waitFor(async () => (await P.mark()) !== m); await sleep(60); },
    mark: () => F.evaluate((k) => localStorage.getItem(k), MARK),
    /** この端末に付いている音声 { 文: 名前 } */
    has: () => F.evaluate(async () => Object.fromEntries((await NKClips.all()).map((c) => [c.t, c.name]).sort())),
    /** 声ごとの音声 { 声の名前: [ファイル名…] } */
    sets: () => F.evaluate(async () => { const d = await NKClips.load(), o = {}; for (const v in d.names) o[d.names[v]] = []; d.clips.forEach((c) => { const n = d.names[c.v] || "?" + c.v; (o[n] = o[n] || []).push(c.name); }); for (const k in o) o[k].sort(); return o; }),
    /** 並んでいる声のボタン（選んでいるものに * ） */
    chips: (id = "clipSets") => F.evaluate((i) => [...document.querySelectorAll("#" + i + " .chip")].map((b) => b.textContent + (b.classList.contains("on") && b.getAttribute("aria-pressed") === "true" ? "*" : "")), id),
    tap: (name, id = "clipSets") => F.locator("#" + id + " .chip", { hasText: new RegExp("^" + name + "$") }).click(),
    add: async (name, btn = "#clipAdd") => { const m = await P.mark(); await F.evaluate((n) => { window.__t.answer = n; }, name); await F.click(btn); await waitFor(async () => (await P.mark()) !== m); await sleep(60); },
    play: async () => { await F.evaluate(() => { window.__t.log.length = 0; }); await page.click("#startBtn"); await F.waitForFunction(() => window.__t.log.length >= 5, null, { timeout: 15000 }); await F.waitForFunction(() => document.getElementById("run").style.display !== "block", null, { timeout: 15000 }); return F.evaluate(() => window.__t.log); },
    note: () => F.textContent("#clipSync"),
    toast: () => F.evaluate(() => { const t = document.getElementById("toast"); return t.style.display === "block" ? t.textContent : ""; }),
    idle: () => waitFor(async () => !/同期しています/.test(await P.note()), { timeout: 20000, label: "同期の終わり" }),
    /** 「いますぐ同期」を押して、終わるまで待つ */
    sync: async () => { await P.idle(); await F.evaluate(() => document.getElementById("clipSyncNow").click()); await sleep(40); await P.idle(); }
  };
  return P;
}
/** 開いて、起動時の同期が済むまで待つ */
const start = async (ctx, file) => { const P = await open(ctx, file); await waitFor(async () => /同期しました|⚠️|切れて|つないで|OFF/.test(await P.note())); return P; };
const fin = async (n, ...ps) => { for (const P of ps) ok(!P.errs.length, n + ": 画面のエラーが出ていない", P.errs); };
const voice = (drive) => [...drive.files.values()].filter((f) => f.name.startsWith(PRE));
const live = (drive) => voice(drive).filter((f) => !f.appProperties.del);
const ups = (drive) => drive.log.filter((x) => x.method === "POST" && x.path.startsWith("/upload/")).length;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Drive の返事を遅らせる・失敗させる。hit(req) が真のものに fn(route, 次へ) */
const tap = (drive, hit, fn) => { const h = drive.handle; drive.handle = async (r) => (hit(r.request()) ? fn(r, () => h(r)) : h(r)); return () => { drive.handle = h; }; };
const isVoicePost = (q) => q.method() === "POST" && /upload/.test(q.url()) && (q.postData() || "").includes(PRE);

const S = {
  a: async () => {
    const drive = createFakeDrive(), pc = await device(drive), P = await start(pc);
    await P.show();
    await P.put(A, 1, "はじめ.wav"); await P.put(C, 1.5, "うで.wav");
    ok(/このあと同期します/.test(await P.note()), "付けると、このあと同期することが出る", await P.note());
    await waitFor(() => live(drive).length === 2, { timeout: 15000 }); await P.idle();
    ok(/^☁ 同期しました/.test(await P.note()), "付けたあと、何も押さなくても同期する", await P.note());
    ok(voice(drive).every((f) => f.parents.includes("appDataFolder")) && !/はじめ|うで|始め|重た/.test(voice(drive).map((f) => f.name).join()), "マイドライブに出ない場所に置き、名前に文は入らない", voice(drive).map((f) => f.name));
    const main = drive.byName("nikki-apps-data.json")[0];
    ok(main.content.length < 4000, "ほかのアプリと分け合うファイルは、大きくならない", main.content.length);
    const ph = await device(drive), Q = await start(ph);
    await waitFor(async () => Object.keys(await Q.has()).length === 2);
    await waitFor(async () => /取り込みました/.test(await Q.toast()));
    ok(eq(await Q.has(), { [C]: "うで.wav", [A]: "はじめ.wav" }) || eq(await Q.has(), { [A]: "はじめ.wav", [C]: "うで.wav" }), "スマホでくつろぎを開くだけで、PCで付けた音声が届く", await Q.has());
    ok(/音声 2件を付けました/.test(await Q.toast()), "届いたことを知らせる", await Q.toast());
    const raw = (X) => X.F.evaluate(async () => { const o = []; for (const c of (await NKClips.all()).sort((a, b) => a.k < b.k ? -1 : 1)) o.push([c.k, c.at, c.sr, c.d, c.src, [...new Uint8Array(await crypto.subtle.digest("SHA-256", c.pcm))].join()]); return JSON.stringify(o); });
    ok(await raw(P) === await raw(Q), "音も時刻も、1ビットも変わらずに届く");
    const n = drive.log.length, u = ups(drive); await Q.F.evaluate(() => { window.__t.log.length = 0; }); await Q.page.click("#startBtn");
    await Q.page.waitForFunction(() => window.__t.log.length >= 5, null, { timeout: 15000 });
    ok(eq(await Q.F.evaluate(() => window.__t.log), ["♪1.0", "落ち着いている", "♪1.5", "戻します", "目を開けます"]), "届いた音声で練習が流れる", await Q.F.evaluate(() => window.__t.log));
    await P.sync(); await P.sync();
    ok(ups(drive) === u && drive.log.slice(n).filter((x) => /alt=media/.test(x.query)).length <= 4, "変わっていなければ、送り直さない・取り直さない", drive.log.slice(n).map((x) => x.method + x.path).slice(0, 20));
    await fin("a", P, Q); await pc.close(); await ph.close();
  },
  b: async () => {
    const drive = createFakeDrive(), pc = await device(drive), ph = await device(drive), P = await start(pc), Q = await start(ph);
    await P.show(); await P.put(A, 1, "1.wav"); await P.put(B, 1, "2.wav"); await P.sync();
    await Q.show(); await Q.sync();
    ok(Object.keys(await Q.has()).length === 2, "「いますぐ同期」でも届く", await Q.has());
    const u = ups(drive); await Q.put(A, 2, "直し.wav"); await Q.sync();
    ok(voice(drive).length === 2 && drive.log.filter((x) => x.method === "DELETE").length === 1, "付け直すと、前のファイルは片付ける", voice(drive).length);
    ok(ups(drive) === u + 1, "送るのは、変わった音声だけ", ups(drive) - u);
    await P.sync();
    ok((await P.has())[A] === "直し.wav" && /直し\.wav/.test(await P.row(A).locator(".cs").textContent()), "スマホで付け直すと、PCも変わる。開いている一覧もすぐ変わる", await P.has());
    await P.del(A);
    ok(/ほかの端末からも消えます/.test(await P.F.evaluate(() => window.__t.confirm.at(-1))), "外す前に、ほかの端末からも消えると伝える", await P.F.evaluate(() => window.__t.confirm));
    await P.sync(); ok(!(await P.has())[A], "外したものは、次の同期で戻ってこない", await P.has());
    await Q.sync();
    ok(eq(await Q.has(), { [B]: "2.wav" }) && /端末の声で読みます/.test(await Q.row(A).locator(".cs").textContent()), "PCで外すと、スマホからも外れる", await Q.has());
    ok(/音声 1件を外しました/.test(await Q.toast()), "外れたことを知らせる", await Q.toast());
    await Q.page.reload(); await waitFor(async () => /同期しました/.test(await Q.note())); await P.sync();
    ok(eq(await Q.has(), { [B]: "2.wav" }) && eq(await P.has(), { [B]: "2.wav" }), "開き直しても、外したまま");
    await Q.show(); await Q.put(A, 1, "また.wav"); await Q.sync(); await P.sync();
    ok((await P.has())[A] === "また.wav" && live(drive).length === 2 && voice(drive).length === 2, "外した文に付け直せば、また届く", await P.has());
    await P.F.evaluate(() => document.getElementById("clipClear").click()); await waitFor(async () => !Object.keys(await P.has()).length); await P.sync(); await Q.sync();
    ok(!Object.keys(await Q.has()).length && !live(drive).length, "「すべて外す」も伝わる", await Q.has());
    const R = await start(await device(drive));
    ok(!Object.keys(await R.has()).length && !/取り込み/.test(await R.toast()), "あとからつないだ端末にも、外したものは付かない");
    await fin("b", P, Q, R); await R.page.context().close(); await pc.close(); await ph.close();
  },
  c: async () => {
    // ph は時計が1時間遅れている
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), ph = await device(drive, { auto: false, skew: -3600e3 }), P = await start(pc), Q = await start(ph);
    await P.show(); await Q.show();
    await P.put(A, 1, "pc.wav"); await P.sync(); await Q.sync();
    await Q.put(A, 1, "phone.wav"); await Q.sync(); await P.sync();
    ok((await P.has())[A] === "phone.wav", "時計の遅れた端末で付け直しても、あとから付けたほうが残る", await P.has());
    await Q.del(A); await Q.sync(); await P.sync();
    ok(!(await P.has())[A], "時計の遅れた端末で外しても、ちゃんと外れる", await P.has());
    await Q.put(B, 1, "q.wav"); await sleep(20); await P.put(B, 1, "p.wav"); await Q.sync(); await P.sync(); await Q.sync();
    ok((await P.has())[B] === "p.wav" && (await Q.has())[B] === "p.wav" && live(drive).length === 1, "同期する前に両方で付けたら、あとから付けたほうにそろう", [await P.has(), await Q.has()]);
    await P.put(B, 1, "p2.wav"); await Q.del(B); await P.del(B); await P.put(B, 1, "p3.wav"); await Q.sync(); await P.sync(); await Q.sync();
    ok((await Q.has())[B] === "p3.wav" && (await P.has())[B] === "p3.wav", "片方で外し、もう片方であとから付け直したら、付いたまま", [await P.has(), await Q.has()]);
    await P.put(C, 1, "c.wav"); await P.del(C); const v = voice(drive).length; await P.sync();
    ok(voice(drive).length === v, "送る前に外したものは、何も送らない");
    await fin("c", P, Q); await pc.close(); await ph.close();
  },
  d: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), ph = await device(drive, { auto: false }), P = await start(pc), Q = await start(ph);
    await P.show(); await Q.show();
    await P.put(A, 1, "pc.wav"); await sleep(20); await Q.put(A, 1, "phone.wav"); await Q.put(B, 1, "b.wav");
    // 2台とも「まだ無い」と見てから送るように、一覧の返事をそろえる
    let n = 0, go; const gate = new Promise((r) => { go = r; });
    const off = tap(drive, (q) => q.method() === "GET" && decodeURIComponent(q.url()).includes("name contains '" + PRE), async (r, next) => { const x = next(); if (++n === 2) go(); await x; });
    const off2 = tap(drive, isVoicePost, async (r, next) => { await gate; return next(); });
    await Promise.all([P.sync(), Q.sync()]); off2(); off();
    const two = live(drive).length;
    await P.sync(); await Q.sync(); await P.sync();
    ok(two === 3 && live(drive).length === 2, "2台が同時に送って同じ文のものが2つできても、1つに片付く", [two, live(drive).length]);
    ok((await P.has())[A] === "phone.wav" && (await Q.has())[A] === "phone.wav" && (await P.has())[B] === "b.wav", "どちらの端末も、あとから付けたほうになる", [await P.has(), await Q.has()]);
    // 送った直後は一覧に出ないことがある
    const off3 = tap(drive, (q) => q.method() === "GET" && decodeURIComponent(q.url()).includes("name contains '" + PRE), async (r) => r.fulfill({ status: 200, contentType: "application/json",
      body: JSON.stringify({ files: voice(drive).filter((f) => !f.content.includes("c.wav")).map((f) => ({ id: f.id, name: f.name, appProperties: f.appProperties })) }) }));
    await P.put(C, 1, "c.wav"); await P.sync(); const u = ups(drive), back = live(drive).length;
    await P.sync(); off3();
    ok(back === 3 && ups(drive) === u, "送ったばかりのものが一覧に出なくても、もう一度は送らない", [back, ups(drive) - u]);
    // まったく同じものが2つあり、2台が別の順番で見ても、両方とも消してしまわない
    await Q.sync(); const one = live(drive).find((f) => f.content.includes("b.wav")), tw = drive.put(one.name, "", { parents: ["appDataFolder"], mimeType: one.mimeType });
    tw.content = one.content; tw.appProperties = { ...one.appProperties };
    let k = 0, go2; const both = new Promise((r) => { go2 = r; });
    const off4 = tap(drive, (q) => q.method() === "GET" && decodeURIComponent(q.url()).includes("name contains '" + PRE), async (r) => {
      const l = voice(drive).map((f) => ({ id: f.id, name: f.name, appProperties: f.appProperties })); if (++k === 2) { l.reverse(); go2(); } await both;
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ files: l }) }); });
    await Promise.all([P.sync(), Q.sync()]); off4(); P.errs.length = Q.errs.length = 0;   // 片付けが重なると、あとのほうは「もう無い」と返る
    ok(live(drive).filter((f) => f.name === one.name).length === 1, "同じものが2つあるとき、2台が同時に片付けても、1つは残る", live(drive).filter((f) => f.name === one.name).length);
    await fin("d", P, Q); await pc.close(); await ph.close();
  },
  e: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), P = await start(pc);
    await P.show(); for (const [t, n] of [[A, "1"], [B, "2"], [C, "3"], [D, "4"]]) await P.put(t, 1, n + ".wav");
    let n = 0, off = tap(drive, isVoicePost, async (r, next) => (++n > 2 ? r.abort() : next()));
    await P.sync(); off();
    ok(live(drive).length === 2 && /⚠️.*(ネットワーク|通信)/.test(await P.note()), "送っている途中で電波が切れたら、知らせる", [live(drive).length, await P.note()]);
    P.errs.length = 0;
    await P.sync(); ok(live(drive).length === 4 && ups(drive) === 1 + 4, "次の同期で、残りだけを送る", [live(drive).length, ups(drive)]);
    const ph = await device(drive, { auto: false }), Q = await start(ph); await Q.show();
    n = 0; off = tap(drive, (q) => /alt=media/.test(q.url()) && voice(drive).some((f) => q.url().includes(f.id)), async (r, next) => (++n > 2 ? r.abort() : next()));
    await Q.sync(); off(); Q.errs.length = 0;
    ok(Object.keys(await Q.has()).length === 2 && await Q.F.locator("#clipBody .cs.on").count() === 2, "受け取りが途中で切れても、届いた分は使える", await Q.has());
    await Q.sync(); ok(Object.keys(await Q.has()).length === 4, "次の同期で、残りが届く", await Q.has());
    // ログインが切れた
    await Q.F.evaluate(() => { localStorage.removeItem("shared:gd:token"); localStorage.setItem("shared:nksync:auto", "1"); });
    await Q.put(A, 1, "切れたあと.wav"); await waitFor(async () => /ログインが切れて/.test(await Q.note()), { timeout: 8000 });
    ok(/「いますぐ同期」を押すと/.test(await Q.note()) && await Q.F.evaluate(() => (window.__fakeGisCalls || []).length) === 0, "ログインが切れていたら、押す場所を案内する（勝手にログイン画面を出さない）", await Q.note());
    await Q.page.click("#clipSyncNow"); await waitFor(async () => /同期しました/.test(await Q.note())); await P.sync();
    ok(await Q.F.evaluate(() => window.__fakeGisCalls.length) === 1 && (await P.has())[A] === "切れたあと.wav", "「いますぐ同期」でつなぎ直して、そのまま届く", await P.has());
    drive.failNext(0); let m = 0; off = tap(drive, isVoicePost, async (r, next) => (++m === 1 ? r.fulfill({ status: 401, contentType: "application/json", body: '{"error":{"code":401}}' }) : next()));
    await P.put(B, 1, "b2.wav"); await P.sync(); off();
    ok(/⚠️.*期限が切れました/.test(await P.note()), "送る途中でログインが切れても、止まったままにならない", await P.note());
    P.errs.length = 0; await P.sync(); await Q.sync();
    ok((await Q.has())[B] === "b2.wav", "つなぎ直すと届く", await Q.has());
    off = tap(drive, isVoicePost, async (r) => r.fulfill({ status: 403, contentType: "application/json", body: '{"error":{"code":403,"message":"x","errors":[{"reason":"storageQuotaExceeded"}]}}' }));
    await P.put(C, 1, "c2.wav"); await P.sync(); off(); P.errs.length = 0;
    ok(/空き容量が足りない/.test(await P.note()) && await P.F.evaluate(() => !!localStorage.getItem("shared:gd:token")) && (await P.has())[C] === "c2.wav", "ドライブがいっぱいのときは、そう伝える。音声もログインも失わない", await P.note());
    await fin("e", P, Q); await pc.close(); await ph.close();
  },
  f: async () => {
    const drive = createFakeDrive(), no = await device(drive, { scope: null }), P = await start(no);
    await P.show(); ok(/まだGoogleドライブとつないでいない/.test(await P.note()), "つないでいない端末では、この端末だけにあると出る", await P.note());
    await P.put(A, 1, "1.wav"); await sleep(3600);
    ok(drive.log.length === 0 && /この端末だけ/.test(await P.note()), "つないでいなければ、何も送らない", drive.log.length);
    await P.del(A); ok(!/ほかの端末/.test(await P.F.evaluate(() => window.__t.confirm.at(-1))), "つないでいなければ、外すときに、ほかの端末の話はしない");
    await P.put(A, 1, "1.wav"); await P.page.click("#clipSyncNow"); await waitFor(async () => /同期しました/.test(await P.note()));
    ok(live(drive).length === 1, "「いますぐ同期」でつなぐと、前から付けてあった音声も送る");
    await fin("f1", P); await no.close();
    const d2 = createFakeDrive(), mn = await device(d2, { auto: false }), Q = await start(mn);
    await Q.show(); await Q.put(A, 1, "1.wav"); await sleep(3600);
    ok(d2.log.length === 0 && /自動同期がOFF/.test(await Q.note()), "自動同期がOFFなら、勝手に送らない", [d2.log.length, await Q.note()]);
    await Q.sync(); ok(live(d2).length === 1 && /同期しました/.test(await Q.note()), "押せば送る", await Q.note());
    await Q.page.reload(); await Q.F.evaluate(() => document.getElementById("clipSyncNow").click()); await sleep(1300);
    ok(/同期しました/.test(await Q.note()), "開いてすぐ押しても、結果の表示が消えない", await Q.note());
    await fin("f2", Q); await mn.close();
    const d3 = createFakeDrive(), lk = await device(d3, { scope: FILE, seed: { "autogenic:v1": JSON.stringify([{ ts: 1e12, date: "2026-12-01", min: 5 }]) } }), R = await start(lk);
    ok(/同期しました/.test(await R.note()) && d3.byName("nikki-apps-data.json").length === 1, "専用の置き場の許可が無くても、音声を使っていなければ、記録の同期はこれまでどおり", await R.note());
    await R.show(); await R.put(A, 1, "1.wav"); await R.sync();
    ok(/⚠️ 音声を同期する許可がありません/.test(await R.note()) && await R.F.evaluate(() => !!localStorage.getItem("shared:gd:token")), "許可が無いときは、理由を出す。ログインは捨てない", await R.note());
    await fin("f3", R); await lk.close();
  },
  g: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), P = await start(pc);
    await P.show(); await P.put(A, 1, "1.wav"); await P.put(B, 1, "2.wav"); await P.put(C, 1, "3.wav"); await P.sync();
    const f = live(drive), a = f.find((x) => x.content.includes("1.wav")), b = f.find((x) => x.content.includes("2.wav"));
    a.content = a.content.subarray(0, 21); b.content = f.find((x) => x.content.includes("3.wav")).content;   // 途中までしか無い・別の文のもの
    for (const [name, p] of [[PRE + "x", { at: "5" }], [PRE + "0".repeat(32), {}], ["my-" + PRE + "1".repeat(32), { at: "5" }], [PRE + "2".repeat(32), { at: "abc" }]]) { const x = drive.put(name, "zz", { parents: ["appDataFolder"] }); x.appProperties = p; }
    const odd = [...drive.files.values()].filter((x) => x.content.toString() === "zz").map((x) => x.id), n0 = drive.files.size, ph = await device(drive, { auto: false }), Q = await start(ph); await Q.show(); await Q.sync();
    ok(eq(await Q.has(), { [C]: "3.wav" }) && /同期しました/.test(await Q.note()), "読めない音声は飛ばし、ほかの音声は届く", [await Q.has(), await Q.note()]);
    const m = drive.log.length; await Q.sync();
    ok(!drive.log.slice(m).some((x) => x.path.endsWith(a.id) || x.path.endsWith(b.id)), "読めないものを、同期のたびに取り直さない");
    ok(drive.files.size === n0 && !drive.log.some((x) => odd.some((id) => x.path.endsWith(id))), "形の違うファイルには触らない（取らない・消さない）", [n0, drive.files.size]);
    await Q.put(A, 1, "直した.wav"); await Q.sync(); await P.sync();
    ok((await P.has())[A] === "直した.wav", "付け直せば、元に戻る", await P.has());
    await fin("g", P, Q); await pc.close(); await ph.close();
  },
  h: async () => {
    const drive = createFakeDrive(), pc = await device(drive), ph = await device(drive, { auto: false }), P = await start(pc), Q = await start(ph);
    await P.show(); await Q.show(); await P.put(A, 1, "1.wav");
    // 送っている最中に、別の文に付け、いま送っている文も付け直す
    let off = tap(drive, isVoicePost, async (r, next) => { await sleep(2500); return next(); });
    await P.F.evaluate(() => document.getElementById("clipSyncNow").click());
    await waitFor(async () => /音声 0 \/ 1/.test(await P.note()));
    ok(/^☁ 同期しています…（音声 0 \/ 1）/.test(await P.note()) && await P.F.isDisabled("#clipSyncNow"), "送っている間は、進みぐあいが出る", await P.note());
    await P.put(B, 1, "2.wav"); await P.put(A, 1, "1b.wav"); off();
    await waitFor(() => live(drive).length === 2 && live(drive).some((f) => f.content.includes("1b.wav")), { timeout: 15000 }); await P.idle();
    ok(voice(drive).length === 2, "送っている最中に変えた分も、続けて送る", voice(drive).length);
    // 受け取っている最中に、同じ文に付ける
    off = tap(drive, (q) => /alt=media/.test(q.url()) && voice(drive).some((f) => q.url().includes(f.id)), async (r, next) => { await sleep(1500); return next(); });
    await Q.F.evaluate(() => document.getElementById("clipSyncNow").click()); await waitFor(async () => /音声 0 \/ 2/.test(await Q.note()));
    await Q.put(A, 1, "手元.wav"); await Q.idle(); off();
    ok(eq(await Q.has(), { [A]: "手元.wav", [B]: "2.wav" }) || ((await Q.has())[A] === "手元.wav" && (await Q.has())[B] === "2.wav"), "受け取っている最中にこの端末で付けた音声を、上書きしない", await Q.has());
    await Q.sync(); await P.sync(); ok((await P.has())[A] === "手元.wav", "次の同期で、そちらにそろう", await P.has());
    // ほかのアプリの同期を待たせない
    off = tap(drive, isVoicePost, async (r, next) => { await sleep(2500); return next(); });
    await P.put(A, 1, "大.wav"); await P.F.evaluate(() => document.getElementById("clipSyncNow").click()); await waitFor(async () => /音声 0/.test(await P.note()));
    const t = await pc.newPage(); await t.goto(srv.url + "tasks.html"); await t.fill("#nt", "ためし"); await t.click("#bAdd"); const t0 = Date.now(); await t.evaluate(() => document.getElementById("bSyncNow").click());
    await waitFor(() => { const f = drive.byName("nikki-apps-data.json")[0]; return /ためし/.test(f.content.toString()); });
    ok(/同期しています/.test(await P.note()), "音声を送っている間も、タスクの同期は進む", [Date.now() - t0, await P.note()]); off(); await P.idle();
    await fin("h", P, Q); await pc.close(); await ph.close();
  },
  i: async () => {
    const drive = createFakeDrive(), n = await device(drive), N = await start(n);
    const db = await N.F.evaluate(async (k) => [(await indexedDB.databases()).map((d) => d.name), localStorage.getItem(k)], MARK);
    ok(!db[0].includes("nk-voice-clips") && !db[1] && voice(drive).length === 0, "音声を使っていない人には、置き場もファイルも作らない", db);
    await fin("i1", N); await n.close();
    // 入口の中で付けて、別の端末の入口で受け取る
    const inFrame = async (ctx) => { const P0 = await open(ctx, "index.html"); await P0.page.click('.apptab[data-app="autogenic"]'); const F = await waitFor(() => P0.page.frames().find((f) => /autogenic\.html/.test(f.url()))); await F.waitForSelector("#clipOpen"); return wrap(P0.page, F, P0.errs); };
    const pc = await device(drive), ph = await device(drive), P = await inFrame(pc);
    await P.show(); await P.put(A, 1, "入口.wav"); await waitFor(() => live(drive).length === 1, { timeout: 12000 }); await P.idle();
    const Q = await inFrame(ph); await waitFor(async () => (await Q.has())[A] === "入口.wav", { timeout: 12000 });
    ok(true, "入口の中のくつろぎどうしでも届く");
    // 書き出したものを、音声を外したあとで取り込む
    const dump = await P.F.evaluate(async () => NKClips.dump());
    await P.put(A, 1, "新しい.wav"); await P.sync(); await P.F.evaluate(async (d) => NKClips.restore(d), dump);
    ok((await P.has())[A] === "入口.wav", "取り込みは、書き出したときの音声に戻す"); await P.sync();
    ok((await P.has())[A] === "新しい.wav", "同期すると、ほかのデータと同じく、あとから付けたほうになる", await P.has());
    await Q.F.evaluate(() => document.getElementById("clipOpen").click()); const w = await Q.F.evaluate(() => document.getElementById("clips").scrollWidth <= document.getElementById("clips").clientWidth);
    ok(w, "スマホの幅で、横にはみ出さない");
    await fin("i2", P, Q); await pc.close(); await ph.close();
  }
  ,
  j: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), P = await start(pc);
    ok(!(await P.F.isVisible("#clipSets")), "音声を使っていない人には、切り替えのボタンを出さない");
    await P.show(); ok(eq(await P.chips("clipTabs"), ["音声1*"]), "はじめの声は1つ", await P.chips("clipTabs"));
    await P.put(A, 1, "a1.wav"); await P.put(C, 1.5, "a2.wav");
    await P.add("自分の声", "#clipName"); ok(eq(await P.chips("clipTabs"), ["自分の声*"]) && await P.F.evaluate(() => window.__t.asked[1]) === "音声1", "名前を変えられる", await P.chips("clipTabs"));
    await P.add("  キャラB  "); ok(eq(await P.chips("clipTabs"), ["自分の声", "キャラB*"]), "声を足すと、その声に切り替わる", await P.chips("clipTabs"));
    ok(/端末の声で読みます/.test(await P.row(A).locator(".cs").textContent()) && /^5文のうち0文/.test(await P.page.textContent("#clipSum").then((t) => t.replace(/^\d/, "5"))), "足したばかりの声には、音声は付いていない", await P.page.textContent("#clipSum"));
    ok(/まだ音声が付いていません/.test(await P.page.textContent("#clipNow")), "「声」の欄にも、まだ付いていないと出る", await P.page.textContent("#clipNow"));
    await P.put(A, 2, "b1.wav"); await P.put(B, 1.2, "b2.wav");
    ok(eq(await P.sets(), { "自分の声": ["a1.wav", "a2.wav"], "キャラB": ["b1.wav", "b2.wav"] }), "同じ文に、声ごとに別の音声を持てる", await P.sets());
    await P.page.click("#clipClose");
    ok(eq(await P.chips(), ["端末の声", "自分の声", "キャラB*"]), "「声」の欄に、切り替えのボタンが並ぶ", await P.chips());
    const b = await P.play(); ok(eq(b, ["♪2.0", "♪1.2", "みぎうでが、重たい", "戻します", "目を開けます"]), "選んだ声の音声で流れ、付いていない文は端末の声", b);
    await P.page.waitForSelector("#startBtn", { state: "visible" });
    await P.tap("自分の声"); ok(eq(await P.chips(), ["端末の声", "自分の声*", "キャラB"]), "1回押すだけで切り替わる", await P.chips());
    const a = await P.play(); ok(eq(a, ["♪1.0", "落ち着いている", "♪1.5", "戻します", "目を開けます"]), "切り替えた声で流れる", a);
    await P.tap("端末の声"); const d = await P.play(); ok(d.every((x) => x[0] !== "♪"), "「端末の声」にも1回で戻せる", d);
    await P.page.reload(); await sleep(400); ok(eq(await P.chips(), ["端末の声*", "自分の声", "キャラB"]), "選んだ声は、開き直しても残る", await P.chips());
    await P.tap("キャラB"); await P.page.reload(); await sleep(400); ok(eq(await P.chips(), ["端末の声", "自分の声", "キャラB*"]), "キャラの選択も残る", await P.chips());
    // 一覧の中での切り替えと、消す
    await P.show(); await P.tap("自分の声", "clipTabs"); ok(/a1\.wav/.test(await P.row(A).locator(".cs").textContent()), "一覧も、選んだ声のものに変わる");
    await P.act(A, "del"); await waitFor(async () => (await P.sets())["自分の声"].length === 1); ok((await P.sets())["キャラB"].length === 2, "外すのは、選んでいる声の音声だけ", await P.sets());
    await P.page.click("#clipClear"); await waitFor(async () => !(await P.sets())["自分の声"]);
    ok(/「自分の声」と、その音声（1件）/.test(await P.F.evaluate(() => window.__t.confirm.at(-1))) && eq(await P.sets(), { "キャラB": ["b1.wav", "b2.wav"] }) && eq(await P.chips("clipTabs"), ["キャラB*"]), "声ごと消せる。ほかの声は残り、そちらに切り替わる", [await P.sets(), await P.chips("clipTabs")]);
    await P.F.evaluate(() => { window.__t.answer = undefined; }); await P.page.click("#clipAdd"); await sleep(150); await P.F.evaluate(() => { window.__t.answer = "   "; }); await P.page.click("#clipAdd"); await sleep(150);
    ok((await P.chips("clipTabs")).length === 1, "名前を入れずにやめたら、何も増えない");
    await P.add('<img src=x onerror=alert(1)>とても長い名前'); ok(!(await P.page.$("#clipTabs img")) && (await P.chips("clipTabs"))[1].length <= 21, "名前の記号はただの文字。長すぎる名前は切る", await P.chips("clipTabs"));
    await P.page.setViewportSize({ width: 320, height: 640 }); await P.add("あいうえおかきくけこさしすせそたちつてと");
    ok(await P.F.evaluate(() => document.getElementById("clips").scrollWidth <= 320 && document.documentElement.scrollWidth <= 320), "長い名前が並んでも、幅320pxからはみ出さない");
    await fin("j", P); await pc.close();
  },
  k: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), ph = await device(drive, { auto: false }), P = await start(pc), Q = await start(ph);
    await P.show(); await P.put(A, 1, "a.wav"); await P.add("キャラB"); await P.put(A, 2, "b.wav"); await P.sync(); await Q.sync();
    ok(eq(await Q.sets(), { "キャラB": ["b.wav"], "?": ["a.wav"] }) && eq(await Q.chips(), ["端末の声", "音声1*", "キャラB"]), "足した声が、名前も音声もスマホに届く", [await Q.sets(), await Q.chips()]);
    ok(/音声 2件を付けました/.test(await Q.toast()), "知らせる件数は音声だけ（名前は数えない）", await Q.toast());
    await P.tap("音声1", "clipTabs"); await P.sync(); await Q.tap("キャラB"); await Q.sync(); await P.sync();
    ok(eq(await P.chips(), ["端末の声", "音声1*", "キャラB"]) && eq(await Q.chips(), ["端末の声", "音声1", "キャラB*"]), "どの声を使うかは端末ごと（押し替えても、もう片方は変わらない）", [await P.chips(), await Q.chips()]);
    await Q.show(); await Q.add("めたん", "#clipName"); await Q.sync(); await P.sync();
    ok(eq(await P.chips("clipTabs"), ["音声1*", "めたん"]), "名前を変えたことも伝わる", await P.chips("clipTabs"));
    const u = ups(drive); await P.sync(); await Q.sync(); ok(ups(drive) === u, "変わっていなければ送らない", ups(drive) - u);
    await P.tap("めたん", "clipTabs"); await P.page.click("#clipClear"); await waitFor(async () => !(await P.sets())["めたん"]); await P.sync(); await Q.sync();
    ok(eq(await Q.chips("clipTabs"), ["音声1*"]) && eq(Object.values(await Q.has()), ["a.wav"]), "声ごと消すと、もう片方からも消え、残った声に切り替わる", [await Q.chips("clipTabs"), await Q.has()]);
    await Q.page.reload(); await sleep(500); await Q.sync(); ok(eq(await Q.chips(), ["端末の声", "音声1*"]), "開き直しても戻ってこない", await Q.chips());
    await fin("k", P, Q); await pc.close(); await ph.close();
  },
  l: async () => {
    // v63 のままの置き場（鍵は文だけ）
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), P = await start(pc);
    await P.F.evaluate(async (k) => {
      localStorage.setItem(k, "1"); const db = await new Promise((ok) => { const r = indexedDB.open("nk-voice-clips", 1); r.onupgradeneeded = () => r.result.createObjectStore("clips", { keyPath: "k" }); r.onsuccess = () => ok(r.result); });
      await new Promise((ok) => { const t = db.transaction("clips", "readwrite"); t.objectStore("clips").put({ k: "始めます", t: "始めます。", sr: 24000, d: 1, pcm: new Int16Array(24000).fill(900).buffer, src: "file", name: "v63.wav", at: 1700000000000 }); t.oncomplete = ok; }); db.close();
    }, MARK);
    await P.page.reload(); await sleep(400);
    ok(eq(await P.chips(), ["端末の声", "音声1*"]), "v63 で付けた音声は、はじめの声としてそのまま使える", await P.chips());
    await P.show(); ok(/v63\.wav/.test(await P.row(A).locator(".cs").textContent()), "どの文のものかも、そのまま");
    await P.add("キャラB"); await P.put(A, 1, "b.wav"); await P.put(B, 1, "b2.wav");
    const dump = await P.F.evaluate(async () => JSON.stringify(await NKClips.dump()));
    const ph = await device(drive, { auto: false }), Q = await start(ph); const n = await Q.F.evaluate(async (d) => NKClips.restore(JSON.parse(d)), dump); await Q.page.reload(); await sleep(400);
    ok(n === 4 && eq(await Q.sets(), await P.sets()) && eq(await Q.chips(), ["端末の声", "音声1*", "キャラB"]), "書き出し・取り込みで、声の分けかたと名前も移る", [n, await Q.sets(), await Q.chips()]);
    ok(await Q.F.evaluate(async () => NKClips.restore([{ set: 1, v: "../x", name: "x" }, { set: 1, v: "ab", name: "" }, { t: "始めます。", v: "A b", sr: 24000, b64: "AAAAAAAA" }, { t: "。", sr: 24000, b64: "AAAAAAAA" }, null, 3])) === 0, "形の違うものは入れない");
    // 片方で声ごと消し、もう片方ではその声に足していた
    await P.sync(); await Q.sync(); await Q.show(); await Q.tap("キャラB", "clipTabs"); await P.tap("キャラB", "clipTabs"); await P.page.click("#clipClear"); await waitFor(async () => !(await P.sets())["キャラB"]); await P.sync();
    await Q.put(C, 1, "あとから.wav"); await Q.sync(); await P.sync();
    ok(eq(await Q.chips("clipTabs"), ["音声1", "名前のない声*"]) && eq(await P.chips("clipTabs"), ["音声1*", "名前のない声"]), "消した声に、別の端末で足していた音声は失わない（名前のない声として残る）", [await Q.chips("clipTabs"), await P.chips("clipTabs")]);
    await P.tap("名前のない声", "clipTabs"); await P.add("付け直し", "#clipName"); await P.sync(); await Q.sync();
    ok(eq(await Q.chips("clipTabs"), ["音声1", "付け直し*"]), "名前を付け直せる", await Q.chips("clipTabs"));
    await fin("l", P, Q); await pc.close(); await ph.close();
  }
  ,
  m: async () => {
    const pc = await device(null, { scope: null, seed: { "autogenic:script": "{}" } }), P = await start(pc); await P.show();
    const T = await P.F.evaluate(() => [...document.querySelectorAll("#clipBody .ct")].map((x) => x.textContent)), N = await P.F.locator("#clipBody > .estep .ct").count();
    ok(T.length === 31 && N === 22, "はじめから入っている文で確かめる（22文＋そのほか9文）", [T.length, N]);
    const run = (names) => P.F.evaluate(([n, t, m]) => NKClips.match(n, t, m).map((x) => (x.how === "dup" ? "重" : x.i)), [names, T, N]);
    const seq = (n) => Array.from({ length: n }, (x, i) => i), p3 = (i) => String(i + 1).padStart(3, "0"), cut = (t, n) => (t.length > n ? t.slice(0, n) + "…" : t);
    const main = T.slice(0, N);
    for (const [label, names, want] of [
      ["番号_キャラ（スタイル）_途中で切れた文", main.map((t, i) => `${p3(i)}_キャラB（ノーマル）_${cut(t, 9)}.wav`), seq(N)],
      ["もっと短く切れた文（6字）でも、番号と合わせて", main.map((t, i) => `${p3(i)}_キャラB_${cut(t, 6)}.wav`), seq(N)],
      ["文だけの名前（番号なし・順番ばらばら）", main.slice().reverse().map((t) => t + ".mp3"), seq(N).reverse()],
      ["Mac の名前（濁点が分かれた字）", main.map((t) => (t + ".m4a").normalize("NFD")), seq(N)],
      ["そのほかの文も", T.map((t) => t + ".wav"), seq(31)],
      ["番号だけ", main.map((t, i) => i + 1 + ".wav"), seq(N)],
      ["Windows のまとめて名前変更「声 (1)」", main.map((t, i) => `声 (${i + 1}).wav`), seq(N)],
      ["番号が後ろ・キャラ名に数字", main.map((t, i) => `キャラ2_${i + 1}.wav`), seq(N)],
      ["一部だけ番号で", ["7.wav", "8.wav"], [6, 7]],
      ["似た短い文が丸ごと入っていても、長く合うほう", ["両手を、ぎゅっと握って、ひらきます。何度….wav"], [17]],
      ["似た文のどちらか名前で決まらないときは、番号の文", ["018_両手を、ぎゅっと握って、ひらきます。.wav", "019_両腕を.wav"], [17, 18]],
      ["同じ文の2つ目を、似たほかの文に回さない", ["両手を、ぎゅっと握って、ひらきます。何度か繰り返してください。.wav", "両手を、ぎゅっと握って、ひらきます。何度か繰り返してください。 (1).wav"], [17, "重"]],
      ["全角の番号と記号", ["０７＿あ.wav", "０８＿い.wav"], [6, 7]],
      ["文と番号が混ざり、食い違わない", ["007_右腕が、重たい。.wav", "008_x.wav"], [6, 7]],
      ["文と番号が食い違うときは、番号を使わない", ["001_右腕が、重たい。.wav", "002_x.wav"], [6, -1]],
      ["関係のない名前", ["memo.wav", "録音.m4a", "2026-12-31.wav"], [-1, -1, -1]],
      ["同じ文が2つ", ["右腕が、重たい。 (1).wav", "右腕が、重たい。.wav"], [6, "重"]],
      ["左右・重い温かいを取り違えない", ["両脚が、温かい.wav", "左腕が、重たい.wav", "右腕が、温かい.wav", "お腹が、温かい.wav"], [11, 7, 9, 14]]
    ]) { const r = await run(names); ok(eq(r, want), "名前から当てる: " + label, r); }
    ok(eq(await P.F.evaluate(() => NKClips.match(["はい.wav", "003_はい.wav", "はいはい.wav"], ["息を吐きます。", "はい。"], 2).map((x) => x.i)), [1, -1, -1]), "3文字以下の文は、名前がその文だけのときに当てる（一部に入っているだけでは当てない）");
    // 「。」ごとに分かれて書き出されたもの
    const split = main.flatMap((t, i) => t.split("。").filter(Boolean).map((x) => [i, x + "。"]));
    for (const n of [9, 99]) { const r = await run(split.map(([i, x], j) => `${p3(j)}_キャラB_${cut(x, n)}.wav`)); ok(split.length > N && eq(r, split.map((x) => x[0])), "1つの文が「。」で分かれていたら、同じ文の続きにする（" + (n === 9 ? "途中で切れた名前" : "全部の名前") + "）", r); }
    await fin("m", P); await pc.close();
  },
  n: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), P = await start(pc);
    await P.show(); await P.put(A, 1, "前の.wav"); await P.add("キャラB"); await P.put(A, 1, "b0.wav");
    const pick = async (fs) => { const [fc] = await Promise.all([P.page.waitForEvent("filechooser"), P.page.click("#clipBulkOpen")]); await fc.setFiles(fs.map(([name, sec]) => ({ name, mimeType: "audio/wav", buffer: typeof sec === "number" ? wav(sec) : sec }))); await P.F.waitForSelector("#clipBulk"); };
    const sum = () => P.F.textContent("#bulkSum"), val = (n) => P.F.locator('#clipBulk select[aria-label^="' + n + '"]');
    await pick([["10_なぞ.wav", 0.5], ["1_始めます。.wav", 0.8], ["3_右腕が、重….wav", 1.5], ["2_落ち着いている。.wav", 1.2]]);
    ok(/「キャラB」の3文に付けます。1個は付けません。いま付いている1文の音声は置き換わります/.test(await sum()) && /^3文に付ける$/.test(await P.page.textContent("#bulkGo")), "付ける前に、何文に付くか・何文が置き換わるかが出る", await sum());
    ok(/どの文か分からなかったファイル/.test(await P.F.locator("#clipBulk .estep").first().textContent()) && await val("10_なぞ").inputValue() === "" && await P.F.isDisabled("#clipTabs .chip") && !(await P.F.isVisible("#clipErow")), "分からなかったファイルは、上にまとめて選んでもらう。その間は声を切り替えられない");
    await val("10_なぞ").selectOption({ label: D }); ok(/4文に付けます。いま/.test(await sum()), "選ぶと、すぐ数に入る", await sum());
    await val("10_なぞ").selectOption({ label: C }); ok(/3文に付けます/.test(await sum()) && /1文は、2つ以上のファイルを名前の順につなげます/.test(await sum()), "同じ文に2つ選ぶと、つなげると出る", await sum());
    ok(await P.F.evaluate(() => document.activeElement.id) !== "", "一覧に切り替わっても、選択の位置を見失わない");
    ok((await P.sets())["キャラB"].length === 1, "「付ける」を押すまでは、何も変わらない");
    await P.page.click("#bulkGo"); await waitFor(async () => /3文に音声を付けました/.test(await P.toast()));
    const d = await P.F.evaluate(async () => Object.fromEntries((await NKClips.all()).filter((c) => c.v).map((c) => [c.t, [c.name, Math.round(c.d * 10) / 10]])));
    ok(eq(d, { [A]: ["1_始めます。.wav", 0.8], [B]: ["2_落ち着いている。.wav", 1.2], [C]: ["3_右腕が、重….wav", 2.4] }) || (d[C][1] === 2.4 && d[A][1] === 0.8 && d[B][1] === 1.2), "まとめて付く。2つのものは間をあけてつながる（1.5＋0.4＋0.5秒）", d);
    ok(await P.F.evaluate(() => document.activeElement.id) === "clipBulkOpen", "付け終わると、選択は「まとめて選ぶ」に戻る", await P.F.evaluate(() => document.activeElement.id));
    ok(eq((await P.sets())["?"], ["前の.wav"]), "ほかの声の音声には触らない", await P.sets());
    await P.sync(); ok(live(drive).length === 5, "まとめて付けた音声も同期する（音声4つと名前1つ）", live(drive).length);
    await pick([["始めます.wav", 1], ["落ち着いている.wav", Buffer.from("だめなファイル")], ["右腕が、重たい.wav", 40], ["右腕が、重たい2.wav", 40]]);
    await val("右腕が、重たい2").selectOption({ label: C }); await P.page.click("#bulkGo"); await waitFor(async () => /付けられませんでした/.test(await P.toast()));
    ok(/^1文に音声を付けました。2文は付けられませんでした（右腕が、重たい\.wav： つなげると80秒になります.*落ち着いている\.wav： .*読み込めませんでした/.test(await P.toast()) && eq((await P.sets())["キャラB"].length, 3), "読めないもの・長すぎるものは理由を出し、ほかは付ける", await P.toast());
    ok(!/同期しました/.test(await P.note()), "まとめて付けたあとは、まだ同期していないと出る", await P.note());
    await pick([["始めます.wav", 2]]); await P.page.click("#bulkNo"); ok(await P.F.locator("#clipBulk").count() === 0 && await P.F.locator("#clipBody .crow").count() > 5 && await P.F.isVisible("#clipErow"), "「やめる」で元の一覧に戻る");
    await pick([["始めます.wav", 2]]); await P.page.click("#clipClose"); await P.show(); ok(await P.F.locator("#clipBulk").count() === 0, "途中で「とじる」と、選びかけは捨てる");
    await pick([['<img src=x onerror=alert()>.wav', 1]]); ok(!(await P.page.$("#clipBulk img")) && await P.F.isDisabled("#bulkGo"), "名前の記号はただの文字。付ける文が無ければ押せない");
    await P.page.setViewportSize({ width: 320, height: 640 }); ok(await P.F.evaluate(() => document.getElementById("clips").scrollWidth <= 320), "幅320pxでもはみ出さない"); await P.page.click("#bulkNo");
    // 途中で止める
    await P.F.evaluate(() => { const m = NKClips.make; NKClips.make = async (...a) => { await new Promise((r) => setTimeout(r, 500)); return m(...a); }; });
    await pick([["始めます.wav", 0.7], ["落ち着いている.wav", 0.7], ["右腕が、重たい.wav", 0.7]]); await P.page.click("#bulkGo"); await waitFor(async () => /（1 \/ 3文）/.test(await sum())); await P.page.click("#bulkNo");
    await waitFor(async () => /途中で止めました/.test(await P.toast())); ok(/2文に音声を付けました/.test(await P.toast()), "付けている途中でも止められ、そこまでの分は残る", await P.toast());
    P.errs.length = 0; await fin("n", P); await pc.close();
    // 誘導文は自由に書ける。記号の入った文でも、選ばれた文の表示が崩れない
    const odd = "とく$&べつ\"<b>の$$文。", o2 = JSON.parse(JSON.stringify(SHORT)); o2.steps[0].lines[0].say = odd;
    const pc2 = await device(null, { scope: null, seed: { "autogenic:script": JSON.stringify(o2) } }), R = await start(pc2); await R.show();
    const [fc2] = await Promise.all([R.page.waitForEvent("filechooser"), R.page.click("#clipBulkOpen")]); await fc2.setFiles([{ name: "とく$&べつ\"<b>の$$文.wav", mimeType: "audio/wav", buffer: wav(1) }]); await R.F.waitForSelector("#clipBulk");
    const got = await R.F.evaluate(() => { const e = document.querySelector("#clipBulk select"); return [e.options[e.selectedIndex].text, e.options.length, e.querySelectorAll("b").length]; });
    ok(got[0] === odd && got[2] === 0, "記号（$ や引用符）の入った文も、そのまま選ばれて出る", got);
    const sel = R.F.locator("#clipBulk select"); await sel.selectOption({ index: 0 }); await sel.selectOption({ label: odd }); ok(await sel.inputValue() === await R.F.evaluate((t) => NKClips.key(t), odd) && !(await R.F.isDisabled("#bulkGo")), "一度外して選び直しても、同じ文になる", await sel.inputValue());
    await R.page.click("#bulkGo"); await waitFor(async () => /1文に音声を付けました/.test(await R.toast())); ok(eq(Object.keys(await R.has()), [odd]), "その文に付く", await R.has());
    await fin("n（記号）", R); await pc2.close();
  }
  ,
  o: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), ph = await device(drive, { auto: false }), P = await start(pc), Q = await start(ph);
    const dump = (X) => X.F.evaluate(async () => JSON.stringify(await NKClips.dump())), back = async (X, d) => { await X.F.evaluate(async (t) => NKClips.restore(JSON.parse(t)), d); await sleep(150); };
    await P.show(); await P.put(A, 1, "a.wav"); await P.add("キャラB"); await P.put(A, 1, "b.wav"); await P.put(B, 1, "b2.wav"); await P.sync(); await Q.sync();
    const d = await dump(P);
    await P.page.click("#clipClear"); await waitFor(async () => !(await P.sets())["キャラB"]); await P.sync(); await Q.sync();
    ok(eq(Object.keys(await Q.sets()), ["?"]), "（前提）声ごと消したことが、両方に伝わっている", await Q.sets());
    await back(P, d); await P.page.reload(); await sleep(400); await P.sync(); await Q.sync();
    const want = { "キャラB": ["b.wav", "b2.wav"], "?": ["a.wav"] };
    ok(eq(await P.sets(), want), "この端末で消した声をバックアップから戻したら、同期しても消えない", await P.sets());
    ok(eq(await Q.sets(), want), "戻したことは、ほかの端末にも伝わる", await Q.sets());
    // ほかの端末で、もっと新しくしていたもの
    await Q.show(); await Q.tap("音声1", "clipTabs"); await Q.put(A, 1, "新しい.wav"); await Q.sync(); await back(P, d); await P.sync(); await Q.sync();
    ok(eq((await P.sets())["?"], ["新しい.wav"]) && eq((await Q.sets())["?"], ["新しい.wav"]), "ほかの端末で付け直した新しい音声は、古いバックアップで上書きしない", [await P.sets(), await Q.sets()]);
    // まとめて選ぶ一覧を出しているあいだに、その声がほかの端末で消された
    const pick = async (X) => { const [fc] = await Promise.all([X.page.waitForEvent("filechooser"), X.page.click("#clipBulkOpen")]); await fc.setFiles([{ name: "右腕が、重たい.wav", mimeType: "audio/wav", buffer: wav(1) }]); await X.F.waitForSelector("#clipBulk"); };
    await Q.tap("キャラB", "clipTabs"); await pick(Q);
    await P.show(); await P.tap("キャラB", "clipTabs"); await P.page.click("#clipClear"); await waitFor(async () => !(await P.sets())["キャラB"]); await P.sync(); await Q.sync();
    await waitFor(async () => (await Q.F.locator("#clipBulk").count()) === 0); ok(/ほかの端末で消されました/.test(await Q.toast()) && eq(await Q.chips("clipTabs"), ["音声1*"]), "まとめて選ぶ間にその声が消されたら、やめて知らせる", [await Q.toast(), await Q.chips("clipTabs")]);
    await fin("o", P, Q); await pc.close(); await ph.close();
    // 何も付けていない端末で一覧を出しているあいだに、ほかの端末の声だけが届いた（はじめの声は、まだ形が無い）
    const d2 = createFakeDrive(), p2 = await device(d2, { auto: false }), q2 = await device(d2, { auto: false }), M = await start(p2), N = await start(q2);
    await M.show(); await M.add("キャラB"); await M.put(A, 1, "b.wav"); await M.sync(); await N.show(); await pick(N); await N.sync(); await sleep(200);
    ok(/「音声1」の1文に付けます/.test(await N.F.textContent("#bulkSum")), "はじめて付ける途中でほかの声が届いても、続けられる", await N.F.textContent("#bulkSum"));
    await N.page.click("#bulkGo"); await waitFor(async () => /1文に音声を付けました/.test(await N.toast())); ok(eq(await N.sets(), { "キャラB": ["b.wav"], "?": ["右腕が、重たい.wav"] }), "届いた声とは別の声として付く", await N.sets());
    await fin("o（はじめて）", M, N); await p2.close(); await q2.close();
  }
  ,
  p: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), ph = await device(drive, { auto: false }), P = await start(pc), Q = await start(ph);
    await P.show(); await P.put(A, 1, "a.wav"); await P.add("キャラB"); await P.put(A, 1, "b.wav"); await P.sync(); await Q.sync();
    await P.tap("音声1", "clipTabs"); await P.act(A, "del"); await waitFor(async () => /外しました/.test(await P.toast()));
    ok(eq(await P.chips("clipTabs"), ["音声1*", "キャラB"]) && /端末の声で読みます/.test(await P.row(A).locator(".cs").textContent()), "名前の無い声の最後の1件を外しても、その声のまま", [await P.chips("clipTabs"), await P.row(A).locator(".cs").textContent()]);
    await P.put(A, 1, "付け直し.wav"); ok(eq(await P.sets(), { "音声1": ["付け直し.wav"], "キャラB": ["b.wav"] }), "続けて付けても、別の声の音声を上書きしない", await P.sets());
    await P.act(A, "del"); await waitFor(async () => (await P.sets())["音声1"].length === 0); await P.sync(); await Q.sync();
    ok(eq(await Q.chips(), ["端末の声", "音声1*", "キャラB"]), "ほかの端末でも、選んでいる声は変わらない", await Q.chips());
    await P.page.click("#clipClear"); await waitFor(async () => !("音声1" in (await P.sets()))); ok(eq(await P.chips("clipTabs"), ["キャラB*"]), "声ごと消したときは、並びからも消える", await P.chips("clipTabs"));
    await fin("p", P, Q); await pc.close(); await ph.close();
  },
  q: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), ph = await device(drive, { auto: false }), P = await start(pc), Q = await start(ph);
    // v63 のころに、それぞれの端末で別々の音声を付けていた
    await P.show(); for (const [t, n] of [[A, "pcA.wav"], [B, "pcB.wav"], [C, "pcC.wav"]]) await P.put(t, 1, n);
    await Q.show(); for (const [t, n] of [[A, "spA.wav"], [B, "spB.wav"]]) await Q.put(t, 2, n);
    await P.sync(); await Q.sync(); await P.sync();
    const want = { "音声1（2台目）": ["spA.wav", "spB.wav"], "?": ["pcA.wav", "pcB.wav", "pcC.wav"] };
    ok(eq(await P.sets(), want) && eq(await Q.sets(), want), "はじめての同期で同じ文に違う音声があったら、別の声に分けて、どちらも残す", [await P.sets(), await Q.sets()]);
    ok(eq(await Q.chips(), ["端末の声", "音声1", "音声1（2台目）*"]) && eq(await P.chips(), ["端末の声", "音声1*", "音声1（2台目）"]), "どちらの端末も、使う声はこれまでのまま", [await P.chips(), await Q.chips()]);
    ok(/分けました/.test(await Q.toast()), "分けたことを知らせる", await Q.toast());
    const u = ups(drive); await Q.sync(); await P.sync(); ok(ups(drive) === u && eq(await Q.sets(), want), "分けるのは、はじめの1回だけ", ups(drive) - u);
    await Q.page.reload(); await sleep(400); ok(eq(await Q.chips(), ["端末の声", "音声1", "音声1（2台目）*"]), "開き直しても同じ", await Q.chips());
    await fin("q", P, Q); await pc.close(); await ph.close();
    // ぶつからなければ、分けない。バックアップから戻しただけの端末も、分けない
    const d2 = createFakeDrive(), p2 = await device(d2, { auto: false }), q2 = await device(d2, { auto: false }), r2 = await device(d2, { auto: false }), M = await start(p2), N = await start(q2), O = await start(r2);
    await M.show(); await M.put(A, 1, "1.wav"); await N.show(); await N.put(B, 1, "2.wav"); await M.sync(); await N.sync();
    ok(eq(await N.sets(), { "?": ["1.wav", "2.wav"] }), "違う文に付けていただけなら、1つの声にまとまる", await N.sets());
    const old = await N.F.evaluate(async () => JSON.stringify(await NKClips.dump())); await N.put(A, 1, "3.wav"); await N.sync();
    await O.F.evaluate(async (t) => NKClips.restore(JSON.parse(t)), old); await O.page.reload(); await sleep(400); await O.sync();
    ok(eq(await O.sets(), { "?": ["2.wav", "3.wav"] }), "新しい端末にバックアップから戻して同期したときは、分けずに新しいほうになる", await O.sets());
    await fin("q（分けない）", M, N, O); await p2.close(); await q2.close(); await r2.close();
  },
  r: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), ph = await device(drive, { auto: false }), P = await start(pc), Q = await start(ph);
    const busy = (r) => r.fulfill({ status: 403, contentType: "application/json", body: '{"error":{"code":403,"message":"User Rate Limit Exceeded","errors":[{"reason":"userRateLimitExceeded"}]}}' });
    await P.show(); await P.add("キャラB"); await P.put(A, 1, "1.wav"); await P.put(B, 1, "2.wav"); await P.put(C, 1, "3.wav"); await P.put(D, 1, "4.wav");
    let n = 0, off = tap(drive, isVoicePost, (r, next) => (++n <= 2 ? busy(r) : next())); await P.sync(); off();
    ok(live(drive).length === 5 && /^☁ 同期しました/.test(await P.note()), "混み合っていると断られたら、少し待ってやり直す", [live(drive).length, await P.note()]);
    await P.put(A, 1, "5.wav"); off = tap(drive, isVoicePost, busy); await P.sync(); off();
    ok(/混み合っています/.test(await P.note()) && !/権限/.test(await P.note()), "続けて断られたら、混み合っていると出す（権限のせいにしない）", await P.note());
    await P.sync(); ok(live(drive).length === 5 && /^☁ 同期しました/.test(await P.note()), "次の同期で送り終える", await P.note());
    await pc.close(); await ph.close();
    // 届いている途中で、その声を消す（1件は前から届いていて、3件が届く途中）。声が1つだけ（音声をすべて外す）・2つ以上（声ごと消す）
    for (const two of [false, true]) {
      const d3 = createFakeDrive(), p3 = await device(d3, { auto: false }), q3 = await device(d3, { auto: false }), X = await start(p3), Y = await start(q3);
      await X.show(); await Y.show(); await X.add("キャラB"); await X.put(A, 1, "1.wav"); if (two) await Y.add("自分の声"); await X.sync(); await Y.sync(); if (two) await Y.tap("キャラB", "clipTabs");
      await X.put(B, 1, "2.wav"); await X.put(C, 1, "3.wav"); await X.put(D, 1, "4.wav"); await X.sync();
      let go, m = 0; const gate = new Promise((r) => { go = r; });
      off = tap(d3, (q) => q.method() === "GET" && /alt=media/.test(q.url()) && [...d3.files].some(([id, x]) => x.name.startsWith(PRE) && q.url().includes(id)), async (r, next) => { m++; await gate; return next(); });
      await Y.F.evaluate(() => document.getElementById("clipSyncNow").click()); await waitFor(async () => m >= 3, { timeout: 15000 });
      await Y.F.evaluate(() => document.getElementById("clipClear").click()); await waitFor(async () => Object.keys(await Y.has()).length === 0); go(); off(); await Y.idle(); await Y.sync(); await X.sync();
      const want = two ? { "自分の声": [] } : { "キャラB": [] };
      ok(eq(await Y.sets(), want) && eq(await X.sets(), want), (two ? "声が2つ以上: " : "声が1つ: ") + "届いている途中で消したら、残りが届いても戻ってこない", [await Y.sets(), await X.sets()]);
      await fin("r（途中で消す）", X, Y); await p3.close(); await q3.close();
    }
    // この端末の空きが足りず受け取れなくても、こちらの変更は送る
    const d2 = createFakeDrive(), p2 = await device(d2, { auto: false }), q2 = await device(d2, { auto: false }), M = await start(p2), N = await start(q2);
    await M.show(); await M.put(A, 1, "m.wav"); await M.sync(); await N.show(); await N.put(B, 1, "n.wav");
    await N.F.evaluate(() => { const put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (c) { if (c && c.name === "m.wav") throw new DOMException("x", "QuotaExceededError"); return put.apply(this, arguments); }; });
    await N.sync(); ok(/空き容量/.test(await N.note()) && live(d2).length === 2, "受け取る空きが無い端末でも、こちらの変更は送られる", [await N.note(), live(d2).length]);
    await M.sync(); ok(eq(await M.sets(), { "?": ["m.wav", "n.wav"] }), "ほかの端末に届く", await M.sets());
    await p2.close(); await q2.close();
  },
  s: async () => {
    const drive = createFakeDrive(), pc = await device(drive, { auto: false }), ph = await device(drive, { auto: false }), P = await start(pc), Q = await start(ph);
    await P.show(); await P.put(A, 1, "a.wav"); await P.add("キャラB"); await P.put(A, 2, "b.wav"); await P.put(D, 2, "b2.wav"); await P.sync(); await Q.sync();
    await P.F.click("#clipUse"); await P.tap("音声1", "clipTabs"); ok(!(await P.F.isChecked("#clipUse")) && eq(await P.chips(), ["端末の声*", "音声1", "キャラB"]), "「付けた音声を使う」を外したまま、中身だけ見くらべられる", await P.chips());
    // 練習の途中で、ほかの端末の音声が届く（ほかのタブでの取り込みも同じ道を通る）
    await Q.tap("キャラB"); await Q.F.evaluate(() => { window.__t.log.length = 0; }); await Q.page.click("#startBtn"); await Q.F.waitForFunction(() => window.__t.log.length >= 1);
    await Q.F.evaluate(async (k) => { const c = (await NKClips.all()).filter((x) => x.v); await NKClips.del(c.map((x) => x.k)); window.dispatchEvent(new StorageEvent("storage", { key: k })); }, MARK);
    await Q.F.waitForFunction(() => window.__t.log.length >= 5, null, { timeout: 15000 }); await Q.F.waitForFunction(() => document.getElementById("run").style.display !== "block", null, { timeout: 15000 });
    const log = await Q.F.evaluate(() => window.__t.log); ok(log[0] === "♪2.0" && log[3] === "♪2.0", "練習の途中で音声が変わっても、その回は始めたときの声のまま", log);
    await waitFor(async () => /まだ音声が付いていません/.test(await Q.page.textContent("#clipNow")), { timeout: 8000 }); ok(true, "終わってから、新しい中身になる");
    // 当て方の印
    const how = (n) => P.F.evaluate((x) => NKClips.match(x, ["気持ちが、とても落ち着いています。", "息を吐きます。", "気持ちが、とても落ち着いてきました。"], 3).map((y) => [y.i, y.how]), n);
    ok(eq(await how(["003_気持ちが、とても落ち….wav"]), [[2, ""]]), "出だしが同じ文は、番号で見分ける", await how(["003_気持ちが、とても落ち….wav"]));
    ok(eq(await how(["気持ちが、とても落ち….wav"]), [[0, "near"]]), "番号も無く決めきれないときは、確かめるよう印を付ける", await how(["気持ちが、とても落ち….wav"]));
    ok(eq(await how(["新規録音 2.m4a"]), [[1, "num"]]), "番号だけで当てたものには、そう出す", await how(["新規録音 2.m4a"]));
    const [fc] = await Promise.all([P.page.waitForEvent("filechooser"), P.page.click("#clipBulkOpen")]); await fc.setFiles([{ name: "新規録音 2.wav", mimeType: "audio/wav", buffer: wav(1) }]); await P.F.waitForSelector("#clipBulk");
    ok(/番号で振り分けました/.test(await P.F.textContent("#clipBulk")), "一覧にも、番号で振り分けたと出る");
    await fin("s", P, Q); await pc.close(); await ph.close();
  }
};
const names = Object.keys(S).filter((k) => !only.length || only.includes(k));
let i = 0;
const worker = async () => { while (i < names.length) { const k = names[i++]; try { await S[k](); } catch (e) { ok(false, k + ": 途中で止まった", String(e && e.stack || e).slice(0, 380)); } } };
await Promise.all(Array.from({ length: 4 }, worker));
await browser.close(); await srv.close();
done();
