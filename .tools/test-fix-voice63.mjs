/* くつろぎ「読み上げの音声」（v63）の検証（配布には不要。要 playwright）
     node .tools/test-fix-voice63.mjs            … 全部
     node .tools/test-fix-voice63.mjs --root=DIR … 別の場所のファイルで
     node .tools/test-fix-voice63.mjs a c        … 一部だけ

   読み上げ（speechSynthesis）は偽物、マイクは Chromium の偽の機器（用意した WAV が流れる）、
   音声を流すところ（AudioContext）は本物。時計も本物なので、短い台本で確かめる。 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, launch, newDevice, makeChecker, collectErrors, waitFor, sleep, ROOT } from "./lib/harness.mjs";

const rootArg = process.argv.find((a) => a.startsWith("--root="));
const root = rootArg ? path.resolve(rootArg.slice(7)) : ROOT;
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const { ok, done } = makeChecker("test-fix-voice63");

/* ── 音を作る ── parts: [[秒, 大きさ], …]（大きさ 0 は無音） */
function wav(parts, { sr = 44100, ch = 1, hz = 220, noise = 0 } = {}) {
  const n = parts.reduce((a, p) => a + Math.round(p[0] * sr), 0), b = Buffer.alloc(44 + n * ch * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * ch * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(ch, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * ch * 2, 28); b.writeUInt16LE(ch * 2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * ch * 2, 40);
  let i = 0;
  for (const [sec, amp] of parts) for (let j = 0; j < Math.round(sec * sr); j++, i++) {
    const v = amp * Math.sin(2 * Math.PI * hz * i / sr) + noise * (Math.random() * 2 - 1);
    for (let c = 0; c < ch; c++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + (i * ch + c) * 2);
  }
  return b;
}
const wfile = (name, buf) => ({ name, mimeType: "audio/wav", buffer: buf });
const micWav = path.join(os.tmpdir(), "nk-voice63-mic.wav");
fs.writeFileSync(micWav, wav([[0.25, 0.3], [0.05, 0]], { sr: 48000 }));   // くり返し流れる

const CFG = { gateSeen: true, steps: { heavy: true }, hand: "R", pace: 1, bg: "", bgVol: 18, wake: false, advance: "time", stageMin: 0, vPitch: 1, vRate: 0.9 };
const SHORT = {
  steps: [{ id: "intro", name: "導入", always: true, lines: [{ say: "始めます。", hold: 0 }] }, { id: "calm", name: "背景公式", always: true, lines: [{ say: "落ち着いている。", hold: 0 }] },
          { id: "heavy", name: "重感", def: true, hand: true, lines: [{ say: "%A%腕が、重たい。", hold: 0 }, { say: "%A%腕が、重たい。", hold: 1, slow: true }, { say: "%B%腕が、重たい。", hold: 0 }] }],
  cancel: [{ say: "戻します。", hold: 0 }, { say: "目を開けます。", hold: 0 }], updatedAt: 1
};
/* 読み上げの偽物と、流れた音声の控え。T.log には、読み上げ（say）と音声（clip: 秒）を起きた順に残す */
function INIT(arg) {
  if (!sessionStorage.getItem("__seeded")) { for (const k in arg.seed) localStorage.setItem(k, arg.seed[k]); sessionStorage.setItem("__seeded", "1"); }
  let vis = "visible";
  Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get() { return vis; } });
  Object.defineProperty(Document.prototype, "hidden", { configurable: true, get() { return vis !== "visible"; } });
  window.__setVis = (v) => { vis = v; document.dispatchEvent(new Event("visibilitychange")); };
  const T = window.__t = { log: [], live: 0, tracks: [], role: [], stuck: false };
  let q = [], cur = null;
  window.SpeechSynthesisUtterance = function (t) { this.text = String(t); };
  const next = () => { if (cur || !q.length) return; const u = cur = q.shift(); if (u.onstart) u.onstart({}); u.t = setTimeout(() => { if (cur !== u) return; cur = null; if (u.onend) u.onend({}); next(); }, 120); };
  const ss = { get speaking() { return !!cur; }, get pending() { return !!q.length; }, getVoices: () => [{ name: "Test ja", lang: "ja-JP", voiceURI: "x", localService: true }],
    speak(u) { T.log.push({ say: u.text, at: performance.now() }); q.push(u); setTimeout(next, 0); },
    cancel() { const a = (cur ? [cur] : []).concat(q); if (cur) clearTimeout(cur.t); cur = null; q = []; a.forEach((u) => setTimeout(() => u.onerror && u.onerror({ error: "interrupted" }), 0)); } };
  if (!arg.noTts) Object.defineProperty(window, "speechSynthesis", { configurable: true, value: ss });
  else delete window.speechSynthesis, delete Window.prototype.speechSynthesis;
  const A = AudioContext.prototype, cs = BaseAudioContext.prototype.createBufferSource;
  A.createBufferSource = function () {
    const s = cs.call(this), st = s.start.bind(s), sp = s.stop.bind(s);
    s.start = (...a) => { T.log.push({ clip: Math.round(s.buffer.duration * 100) / 100, at: performance.now() }); T.live++; s.addEventListener("ended", () => T.live--); return st(...a); };
    s.stop = (...a) => { T.log.push({ stop: 1, at: performance.now() }); return sp(...a); };
    return s;
  };
  // 音の出口が止まったままの端末（電話のあとなど）
  const ct = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "currentTime").get;
  Object.defineProperty(A, "currentTime", { configurable: true, get() { return T.stuck ? 1 : ct.call(this); } });
  if (navigator.mediaDevices) {
    const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => { if (arg.deny) throw new DOMException("x", arg.deny); const s = await g(c); T.tracks.push(...s.getTracks()); return s; };
  }
  Object.defineProperty(navigator, "audioSession", { configurable: true, value: { set type(v) { T.role.push(v); } } });
  window.confirm = () => true;
}

const srv = await startServer(root);
const browser = await launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-audio-capture=" + micWav, "--autoplay-policy=user-gesture-required"] });

async function device(o = {}) {
  const seed = { "autogenic:cfg": JSON.stringify({ ...CFG, ...o.cfg }) };
  if (o.script !== null) seed["autogenic:script"] = JSON.stringify(o.script || SHORT);
  const ctx = await newDevice(browser, { contextOptions: { timezoneId: "Asia/Tokyo", viewport: o.viewport || { width: 390, height: 844 }, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"] } });
  await ctx.addInitScript(INIT, { seed, deny: o.deny || "", noTts: !!o.noTts });
  return ctx;
}
async function open(o = {}, ctx0 = null) {
  const ctx = ctx0 || await device(o);
  if (o.before) await o.before(ctx);
  const page = await ctx.newPage(), errs = collectErrors(page);
  await page.goto(srv.url + (o.path || "autogenic.html"));
  const P = { ctx, page, errs,
    row: (t) => page.locator("#clipBody .crow").filter({ has: page.locator(".ct", { hasText: new RegExp("^" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$") }) }),
    act: (t, a) => P.row(t).locator(`[data-act="${a}"]`).click(),
    st: (t) => P.row(t).locator(".cs").textContent(),
    toast: () => page.evaluate(() => document.getElementById("toast").style.display === "block" ? document.getElementById("toast").textContent : ""),
    log: () => page.evaluate(() => window.__t.log.map((x) => x.say || (x.clip ? "♪" + x.clip : "止"))),
    clear: () => page.evaluate(() => { window.__t.log.length = 0; }),
    show: async () => { await page.click("#clipOpen"); await page.waitForSelector("#clipBody .crow"); },
    put: async (t, f) => { const [fc] = await Promise.all([page.waitForEvent("filechooser"), P.act(t, "file")]); await fc.setFiles(f); await P.settle(); },
    settle: () => page.waitForFunction(() => !/読み込んでいます|準備をしています/.test(document.getElementById("clipBody").textContent)),
    quiet: () => page.waitForFunction(() => window.__t.live === 0 && !/■ 止める/.test(document.getElementById("clipBody").textContent)),
    db: () => page.evaluate(async () => (window.NKClips ? await NKClips.all() : []).map((c) => ({ t: c.t, d: c.d, sr: c.sr, src: c.src, name: c.name, n: c.pcm.byteLength }))),
    home: () => page.waitForFunction(() => document.getElementById("home").style.display !== "none" && document.getElementById("run").style.display !== "block", null, { timeout: 20000 })
  };
  await sleep(150);
  return P;
}
const fin = async (P, n) => { ok(!P.errs.length, n + ": 画面のエラーが出ていない", P.errs); await P.ctx.close(); };
const near = (a, b, e) => Math.abs(a - b) <= e;

const S = {
  /* 使わない人には何も増えない。一覧の数 */
  a: async () => {
    const P = await open({ script: null });
    await P.show();
    const r = await P.page.evaluate(() => ({ main: [...document.querySelectorAll("#clipBody > .estep .ct")].map((x) => x.textContent), extra: [...document.querySelectorAll("#clipExtra .ct")].map((x) => x.textContent), sum: document.getElementById("clipSum").textContent }));
    ok(r.main.length === 22 && new Set(r.main).size === 22 && /^22文のうち0文/.test(r.sum), "最初から入っている文は22個。同じ文は1回だけ並ぶ", [r.main.length, r.sum]);
    ok(r.extra.length === 9 && r.extra.some((x) => /^あお向けに寝て/.test(x)) && r.extra.some((x) => /^中断しました/.test(x)) && !r.extra.some((x) => r.main.includes(x)), "姿勢の案内・みじかく・試聴・知らせの文は「そのほか」に並ぶ（9文）", r.extra);
    ok(/9か所で使います/.test(await P.st("気持ちが、落ち着いている。")), "何か所で使う文かが分かる", await P.st("気持ちが、落ち着いている。"));
    await P.page.click("#clipCopy");
    await waitFor(async () => /コピーしました/.test(await P.toast()));
    const cb = await P.page.evaluate(() => navigator.clipboard.readText());
    ok(cb.split("\n").length === 22 && cb.startsWith("楽な姿勢を"), "文の一覧をコピーできる", cb.slice(0, 60));
    await P.act("両脚が、重たい。", "play");
    await waitFor(async () => (await P.log()).length > 0);
    ok((await P.log())[0] === "りょうあしが、重たい", "音声の無い文の「聞く」は、端末の声（読み替えも効く）", await P.log());
    const db = await P.page.evaluate(async () => [(await indexedDB.databases()).map((d) => d.name), localStorage.getItem("nk:voiceClipsAt")]);
    ok(!db[0].includes("nk-voice-clips") && !db[1], "音声を付けていない端末に、置き場を作らない", db);
    await fin(P, "a");
  },
  /* ファイルを付ける・直し方 */
  b: async () => {
    const P = await open();
    await P.show();
    await P.put("始めます。", wfile("はじめ.wav", wav([[1, 0], [1, 0.05], [1.5, 0]], { ch: 2 })));
    await waitFor(async () => /ファイル/.test(await P.st("始めます。")));
    let d = (await P.db())[0];
    ok(d && near(d.d, 1.45, 0.06) && d.sr === 24000 && d.src === "file" && d.name === "はじめ.wav" && d.n === Math.round(d.d * 24000) * 2, "前後の無音を落として、軽い形にして置く", d);
    const lv = await P.page.evaluate(async () => { const c = (await NKClips.all())[0], a = new Int16Array(c.pcm); let s = 0, n = 0, e = Math.max(Math.abs(a[0]), Math.abs(a[a.length - 1])); for (let i = 8000; i < 24000; i++) { s += (a[i] / 32768) ** 2; n++; } return [Math.sqrt(s / n), e]; });
    ok(near(lv[0], 0.12, 0.015) && lv[1] < 200, "小さい音も聞きやすい大きさにそろえ、切り口で鳴らない", lv);
    ok((await P.log()).some((x) => x === "♪" + Math.round(d.d * 100) / 100), "付けたら、そのまま流れて確かめられる", await P.log());
    await P.quiet();
    ok(/^5文のうち|^\d文のうち1文/.test(await P.page.textContent("#clipSum")), "いくつ付いているかが出る", await P.page.textContent("#clipSum"));
    await P.clear(); await P.act("始めます。", "play"); await sleep(250);
    ok(/止める/.test(await P.row("始めます。").locator('[data-act="play"]').textContent()), "聞いているあいだは「止める」になる");
    await P.act("始めます。", "play"); await sleep(50);
    ok((await P.log()).includes("止") && await P.page.evaluate(() => window.__t.role.at(-1)) === "auto", "途中で止められる。音の扱いも元に戻る", await P.log());
    for (const [name, f, re] of [["音でないファイル", { name: "x.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("abc".repeat(999)) }, /読み込めませんでした。mp3/], ["無音のファイル", wfile("s.wav", wav([[2, 0]])), /音が入っていませんでした/],
      ["61秒を超えるファイル", wfile("l.wav", wav([[70, 0.2]], { sr: 8000 })), /60秒までです（この音声は70秒）/], ["とても長いファイル", wfile("ll.wav", wav([[200, 0.2]], { sr: 8000 })), /60秒までです（この音声は200秒）/],
      ["空のファイル", wfile("e.wav", Buffer.alloc(0)), /中身の無い/]]) {
      await P.page.evaluate(() => { document.getElementById("toast").style.display = "none"; });
      await P.put("始めます。", f); await waitFor(async () => (await P.toast()) !== "").catch(() => {});
      ok(re.test(await P.toast()) && (await P.db())[0].name === "はじめ.wav", name + "は断り、前の音声を残す", await P.toast());
    }
    await P.put("始めます。", wfile("2.wav", wav([[0.8, 0.5]])));
    await waitFor(async () => /2\.wav/.test(await P.st("始めます。")));
    ok((await P.db()).length === 1, "付け直すと置き換わる");
    await P.quiet();
    await P.put("落ち着いている。", wfile('"><img src=x onerror=alert(1)>.wav', wav([[0.6, 0.5]])));
    await waitFor(async () => (await P.db()).length === 2);
    ok(!(await P.page.$("#clipBody img")), "ファイル名に記号があっても、ただの文字として出す");
    await P.quiet();
    await P.act("始めます。", "del"); await waitFor(async () => (await P.db()).length === 1);
    ok(/端末の声で読みます/.test(await P.st("始めます。")), "外すと、端末の声に戻る");
    await P.page.click("#clipClear"); await waitFor(async () => (await P.db()).length === 0); await waitFor(async () => /すべて外しました/.test(await P.toast()));   // 消し終えたあと
    await P.page.reload(); await sleep(300); await P.show();
    ok((await P.db()).length === 0 && /^6文のうち0文/.test(await P.page.textContent("#clipSum")) && !(await P.page.isVisible("#clipClear")), "すべて外すと、開き直しても付いていない", await P.page.textContent("#clipSum"));   // 「いつ外したか」は残る（v64。同期で伝えるため）
    await fin(P, "b");
  },
  /* 録音 */
  c: async () => {
    const P = await open();
    await P.show();
    await P.act("始めます。", "rec"); await P.page.waitForSelector("#clipT");
    ok(await P.page.locator('#clipBody [data-act="rec"]:not([disabled])').count() === 0, "録音中は、ほかの文のボタンを押せない");
    await sleep(1300);
    ok(Number(await P.page.textContent("#clipT")) >= 1, "録音の秒数が進む");
    await P.act("始めます。", "stop");
    await waitFor(async () => /録音・/.test(await P.st("始めます。")));
    let d = (await P.db())[0];
    ok(d && d.src === "rec" && d.d > 0.8 && d.d < 3 && d.sr === 24000, "録音した音声が付く", d);
    ok(await P.page.evaluate(() => window.__t.tracks.length === 1 && window.__t.tracks.every((t) => t.readyState === "ended")), "止めたらマイクを切る");
    await waitFor(async () => (await P.log()).some((x) => x[0] === "♪")); await P.quiet();
    const at = d.n;
    await P.act("始めます。", "rec"); await P.page.waitForSelector("#clipT"); await sleep(500); await P.act("始めます。", "drop"); await sleep(400);
    ok((await P.db())[0].n === at && /録音・/.test(await P.st("始めます。")) && await P.page.evaluate(() => window.__t.tracks.every((t) => t.readyState === "ended")), "「やめる」なら、前の音声を残す");
    await P.act("落ち着いている。", "rec"); await P.page.waitForSelector("#clipT"); await sleep(300);
    await P.page.evaluate(() => __setVis("hidden")); await sleep(300); await P.page.evaluate(() => __setVis("visible"));
    ok((await P.db()).length === 1 && /録音をやめました/.test(await P.toast()) && await P.page.evaluate(() => window.__t.tracks.every((t) => t.readyState === "ended")), "録音中に画面を離れたら、やめてマイクを切る", await P.toast());
    await P.act("落ち着いている。", "rec"); await P.page.waitForSelector("#clipT"); await P.page.click("#clipClose"); await sleep(300);
    ok((await P.db()).length === 1 && await P.page.evaluate(() => window.__t.tracks.every((t) => t.readyState === "ended")), "録音中に「とじる」でも、マイクを切る");
    await P.show();
    await P.act("落ち着いている。", "rec"); await P.page.waitForSelector("#clipT");
    await P.page.evaluate(() => window.__t.tracks.at(-1).stop()); await sleep(200);
    await P.page.evaluate(() => window.__t.tracks.at(-1).dispatchEvent(new Event("ended")));
    await waitFor(async () => /途中で止まりました|録音/.test(await P.toast()));
    ok((await P.db()).length === 1 && await P.page.locator("#clipT").count() === 0, "端末の都合で録音が切れたら、知らせて元に戻る", await P.toast());
    await fin(P, "c");
    for (const [n, re] of [["NotAllowedError", /許可がありません/], ["NotFoundError", /見つかりませんでした/]]) {
      const Q = await open({ deny: n });
      await Q.show(); await Q.act("始めます。", "rec"); await waitFor(async () => (await Q.toast()) !== "");
      ok(re.test(await Q.toast()) && await Q.row("始めます。").locator('[data-act="rec"]').isEnabled(), "マイクが使えないとき（" + n + "）は、理由を出して元に戻る", await Q.toast());
      await fin(Q, "c " + n);
    }
  },
  /* 練習で流れる */
  d: async () => {
    const P = await open();
    await P.show();
    await P.put("右腕が、重たい。", wfile("r.wav", wav([[2.4, 0.4]]))); await waitFor(async () => (await P.db()).length === 1);
    const plan = () => P.page.evaluate(() => { const m = /およそ (\d+):(\d+)/.exec(document.getElementById("planNote").textContent); return m[1] * 60 + Number(m[2]); }), p0 = await plan();
    await P.put("左腕が、重たい。", wfile("l.wav", wav([[8, 0.4]]))); await waitFor(async () => (await P.db()).length === 2);
    ok(near(await plan() - p0, 6.3, 1.1), "かかる時間の見積りも、音声の長さに合わせる", [p0, await plan()]);
    await P.page.click("#clipClose");
    const long = Math.round((await P.db()).find((x) => x.name === "l.wav").d * 100) / 100;
    const len = Math.round((await P.db()).find((x) => x.name === "r.wav").d * 100) / 100;
    ok(/^6文のうち2文は/.test(await P.page.textContent("#clipNow")) && /付けた音声で流れます/.test(await P.page.textContent("#clipNow")), "「声」の欄に、いくつ付いているかが出る", await P.page.textContent("#clipNow"));
    await P.clear(); await P.page.click("#startBtn");
    await P.page.waitForFunction(() => window.__t.log.some((x) => x.clip)); 
    ok(/右腕が、重たい/.test(await P.page.textContent("#line")), "音声の行でも、画面に文が出る");
    await P.home();
    const L = await P.page.evaluate(() => window.__t.log.filter((x) => !x.stop));
    const seq = L.map((x) => x.say || "♪" + x.clip);
    ok(JSON.stringify(seq) === JSON.stringify(["始めます", "落ち着いている", "♪" + len, "♪" + len, "♪" + long, "戻します", "目を開けます"]), "付けた文は音声で、ほかは端末の声で、順番どおり1回ずつ", seq);
    const g1 = L[3].at - L[2].at, g2 = L[4].at - L[3].at;
    ok(near(g1, len * 1000, 350) && near(g2, len * 1000 + 1000, 400), "音声が終わるのを待ってから、決めた沈黙を置いて次へ進む", [g1, g2, len]);
    ok(near(L[5].at - L[4].at, long * 1000, 400), "文の長さのわりに長い音声でも、途中で切らない", [L[5].at - L[4].at, long]);
    ok(await P.page.evaluate(() => window.__t.role[window.__t.role.length - 1]) === "playback", "iPhone の消音でも流れるように頼む");
    await sleep(2700);
    ok(await P.page.evaluate(() => window.__t.role.at(-1)) === "auto", "練習が終わったら元に戻す（マイクが使えるように）");
    ok(JSON.parse(await P.page.evaluate(() => localStorage.getItem("autogenic:v1") || "[]")).length === 1 || await P.page.isVisible("#recCard"), "練習はいつもどおり最後まで済む");
    await fin(P, "d");
  },
  /* 一時停止・やめる・切り替え */
  e: async () => {
    const P = await open({ script: { ...SHORT, steps: SHORT.steps.map((s) => s.id === "heavy" ? { ...s, lines: s.lines.slice(0, 1) } : s) } });
    await P.show();
    await P.put("右腕が、重たい。", wfile("r.wav", wav([[4, 0.4]]))); await waitFor(async () => (await P.db()).length === 1);
    await P.put("戻します。", wfile("m.wav", wav([[0.7, 0.4]]))); await waitFor(async () => (await P.db()).length === 2);
    await P.page.click("#clipClose");
    await P.clear(); await P.page.click("#startBtn"); await P.page.waitForFunction(() => window.__t.log.some((x) => x.clip)); await sleep(300);
    await P.page.click("#pauseBtn"); await sleep(150);
    ok(await P.page.evaluate(() => window.__t.live) === 0, "一時停止で、音声も止まる");
    const n0 = (await P.log()).length; await sleep(1500);
    ok((await P.log()).length === n0, "止めているあいだは、先へ進まない・端末の声にもならない", await P.log());
    await P.page.click("#pauseBtn"); await sleep(300);
    ok((await P.log()).filter((x) => x[0] === "♪").length === 2, "再開すると、その行の音声をはじめから", await P.log());
    await P.page.click("#stopBtn"); await sleep(200);
    const l = await P.log();
    ok(l.at(-1)[0] === "♪" && await P.page.evaluate(() => window.__t.live) === 1, "やめると前の音声は止まり、消去動作の音声だけが流れる", l);
    await P.home();
    // 使わない設定
    await P.page.evaluate(() => { const b = document.querySelector("#recCard .chip, #recCard button"); return !!b; });
    await P.show(); await P.page.uncheck("#clipUse"); await P.clear(); await P.act("右腕が、重たい。", "play"); await sleep(200);
    ok((await P.log())[0][0] === "♪", "使わない設定でも、一覧では付けた音声を聞ける", await P.log());
    await P.page.click("#clipClose"); await P.clear(); await P.page.click("#startBtn"); await P.home();
    ok(!(await P.log()).some((x) => x[0] === "♪") && (await P.log()).includes("みぎうでが、重たい") && /使わない設定/.test(await P.page.textContent("#clipNow")), "「付けた音声を使う」を外すと、すべて端末の声で読む", await P.log());
    await P.page.reload(); await sleep(300); await P.show();
    ok(!(await P.page.isChecked("#clipUse")) && (await P.db()).length === 2, "開き直しても、設定と音声が残る");
    await fin(P, "e");
  },
  /* 音の出口が止まっている・読み上げの無い端末・古い部品 */
  f: async () => {
    const P = await open();
    await P.show();
    await P.put("右腕が、重たい。", wfile("r.wav", wav([[0.7, 0.4]]))); await waitFor(async () => (await P.db()).length === 1); await P.quiet();
    await P.page.click("#clipClose");
    await P.page.evaluate(() => { const b = BaseAudioContext.prototype.createBufferSource, A = AudioContext.prototype, c = A.createBufferSource; A.createBufferSource = function () { const s = c.call(this); s.start = () => { window.__t.log.push({ clip: 9 }); }; return s; }; window.__t.stuck = true; });
    await P.clear(); await P.page.click("#startBtn"); await P.home();
    const l = (await P.log()).filter((x) => x !== "止");
    ok(JSON.stringify(l) === JSON.stringify(["始めます", "落ち着いている", "♪9", "みぎうでが、重たい", "♪9", "みぎうでが、重たい", "ひだりうでが、重たい", "戻します", "目を開けます"]), "音声が流れないときは、同じ文を端末の声で読む（抜けない・二重に進まない）", l);
    await fin(P, "f");
    const Q = await open({ noTts: true });
    await Q.show();
    await Q.put("右腕が、重たい。", wfile("r.wav", wav([[0.7, 0.4]]))); await waitFor(async () => (await Q.db()).length === 1);
    ok(await Q.row("始めます。").locator('[data-act="play"]').count() === 0, "読み上げの無い端末では、音声の無い文に「聞く」を出さない");
    await Q.page.click("#clipClose"); await Q.clear(); await Q.page.click("#startBtn");
    await Q.page.waitForFunction(() => window.__t.log.filter((x) => x.clip).length === 2, null, { timeout: 15000 });
    ok(true, "読み上げの無い端末でも、付けた音声は流れる");
    await fin(Q, "f2");
    const O = await open({ before: (ctx) => ctx.route("**/voice-clips.js", (r) => r.fulfill({ status: 200, contentType: "text/javascript", body: "" })) });
    await O.page.click("#startBtn"); await O.home();
    ok(!(await O.page.isVisible("#clipOpen")) && (await O.log()).length === 7, "部品が読めないときは、ボタンを出さず、これまでどおり読む", await O.log());
    await O.page.click("#edOpen");
    ok(!(await O.page.isVisible("#edClips")) && await O.page.locator("#edBody .cm").count() === 0, "編集画面も、これまでどおり");
    await fin(O, "f3");
  },
  /* 文を変えたとき・利き手・ほかのタブ */
  g: async () => {
    const P = await open();
    await P.page.click("#edOpen"); await P.page.click("#edClips"); await P.page.waitForSelector("#clipBody .crow");
    await P.put("始めます。", wfile("a.wav", wav([[0.6, 0.4]]))); await waitFor(async () => (await P.db()).length === 1); await P.quiet();
    await P.put("右腕が、重たい。", wfile("r.wav", wav([[0.6, 0.4]]))); await waitFor(async () => (await P.db()).length === 2); await P.quiet();
    await P.page.click("#clipClose");
    const marks = () => P.page.evaluate(() => [...document.querySelectorAll("#edBody .eline")].map((e) => e.querySelector(".cm").hidden ? 0 : 1).join(""));
    ok(await marks() === "1011000", "編集画面で、音声の付いた行に印が出る", await marks());
    const inp = P.page.locator("#edBody input.say").first();
    await inp.fill("始めます"); ok(await marks() === "1011000", "句読点だけの違いなら、そのまま使う", await marks());
    await inp.fill("では始めます。"); ok(await marks() === "0011000", "文を変えると、印が消える", await marks());
    await P.page.click("#edClips");
    ok(/いまの文に使っていない音声/.test(await P.page.textContent("#clipBody")) && await P.row("始めます。").locator('[data-act="del"]').textContent() === "消す" && /端末の声/.test(await P.st("では始めます。")), "使われなくなった音声は、消せるように分けて並べる");
    await P.page.click("#clipClose");
    await inp.fill("始めます。"); ok(await marks() === "1011000", "文を戻すと、また使う");
    // ほかのタブで付けた音声が届く（打っている途中の字はそのまま）
    await inp.fill("打っている途中"); await inp.focus();
    const Q = await open({}, P.ctx); await Q.show();
    await Q.put("左腕が、重たい。", wfile("l.wav", wav([[0.6, 0.4]]))); await waitFor(async () => (await Q.db()).length === 3);
    await waitFor(async () => await marks() === "0011100");
    ok(await inp.inputValue() === "打っている途中" && await P.page.evaluate(() => document.activeElement.classList.contains("say")), "ほかのタブで付けた音声が届いても、打っている行はそのまま");
    await P.page.click("#edClose"); await P.page.click('#handSeg [data-h="L"]'); await P.show();
    const s = await P.page.evaluate(() => [...document.querySelectorAll("#clipBody > .estep .ct")].map((x) => x.textContent));
    ok(s.indexOf("左腕が、重たい。") < s.indexOf("右腕が、重たい。") && /ファイル/.test(await P.st("左腕が、重たい。")) && /ファイル/.test(await P.st("右腕が、重たい。")), "左利きでは順番が入れ替わり、音声は文のとおりに付いたまま", s);
    await fin(P, "g");
  },
  /* 空きが足りない */
  h: async () => {
    const P = await open();
    await P.show();
    await P.page.evaluate(() => { const p = IDBObjectStore.prototype.put; window.__put = p; IDBObjectStore.prototype.put = function () { this.transaction.abort(); return p.apply(this, arguments); }; });
    await P.put("始めます。", wfile("a.wav", wav([[0.6, 0.4]]))); await waitFor(async () => /空き容量/.test(await P.toast()));
    ok(/端末の声で読みます/.test(await P.st("始めます。")) && await P.page.evaluate(() => localStorage.getItem("nk:voiceClipsAt")) === null, "置けなかったら知らせて、付いたことにしない", await P.toast());
    await P.page.evaluate(() => { IDBObjectStore.prototype.put = window.__put; const s = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === "nk:voiceClipsAt") throw new DOMException("x", "QuotaExceededError"); return s.call(this, k, v); }; });
    await P.page.evaluate(() => { document.getElementById("toast").style.display = "none"; });
    await P.put("始めます。", wfile("a.wav", wav([[0.6, 0.4]]))); await waitFor(async () => /空き容量/.test(await P.toast()));
    ok(/端末の声で読みます/.test(await P.st("始めます。")), "印が書けないときも、付いたことにしない（開き直すと消えるのを防ぐ）");
    await fin(P, "h");
  },
  /* 入口の中・バックアップで別の端末へ */
  i: async () => {
    const P = await open({ path: "index.html", viewport: { width: 390, height: 844 } });
    await P.page.click('.apptab[data-app="autogenic"]');
    const F = await waitFor(() => P.page.frames().find((f) => /autogenic\.html/.test(f.url())));
    await F.click("#clipOpen"); await F.waitForSelector("#clipBody .crow");
    const row = F.locator("#clipBody .crow").filter({ hasText: "始めます。" }).first();
    await row.locator('[data-act="rec"]').click(); await F.waitForSelector("#clipT"); await sleep(900); await row.locator('[data-act="stop"]').click();
    await waitFor(async () => /録音・/.test(await row.textContent()));
    ok(true, "入口（ホーム画面のアプリ）の中でも録音できる");
    const all = (f) => f.evaluate(async () => (await NKClips.all()).map((c) => [c.k, c.t, c.sr, c.d, c.src, c.pcm.byteLength, [...new Int16Array(c.pcm).subarray(3000, 3004)]]));
    const src = await all(F);
    await P.page.click("#knBackupBtn");
    const [dl] = await Promise.all([P.page.waitForEvent("download"), P.page.click("#knExport")]);
    const file = await dl.path(), obj = JSON.parse(fs.readFileSync(file, "utf8"));
    ok(obj.voiceClips.length === 1 && obj.voiceClips[0].t === "始めます。", "「まとめて書き出す」に音声が入る");
    ok(await F.evaluate((a) => NKClips.restore(a), [{ t: "", sr: 24000, b64: "AAA=" }, { t: "変な速さ", sr: 5, b64: "AAA=" }, { t: "空", sr: 24000, b64: "" }, { t: "長い", sr: 8000, b64: "A".repeat(1333336) }]) === 0 && await F.evaluate(() => NKClips.restore("x")) === 0, "使えない音声は、1件も入れない");
    await fin(P, "i");
    // 壊れたものを混ぜて、別の端末へ
    obj.voiceClips.push({ t: "壊れ", sr: 24000, b64: "@@@" }, null, { t: "", sr: 24000, b64: "AAA=" }, { t: "変な速さ", sr: 5, b64: "AAA=" }, { t: "奇数", sr: 24000, b64: "AAAA" });
    const Q = await open({ path: "index.html" });
    await Q.page.click("#knBackupBtn");
    await Q.page.setInputFiles("#knImport", { name: "b.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(obj)) });
    await Q.page.waitForEvent("load", { timeout: 15000 }); await sleep(500);
    const dst = await all(Q.page);
    ok(JSON.stringify(dst) === JSON.stringify(src), "別の端末で取り込むと、同じ音声が付く（壊れたものは飛ばす）", [src, dst]);
    await Q.page.click('.apptab[data-app="autogenic"]');
    const G = await waitFor(() => Q.page.frames().find((f) => /autogenic\.html/.test(f.url())));
    await waitFor(async () => /1文は、付けた音声/.test(await G.textContent("#clipNow").catch(() => "")));
    ok(true, "取り込んだ端末のくつろぎで使われる");
    await fin(Q, "i2");
  },
  /* みじかく・試聴・見え方 */
  j: async () => {
    const P = await open({ script: null, viewport: { width: 320, height: 640 } });
    await P.show();
    const over = () => P.page.evaluate(() => { const c = document.getElementById("clips"); return [c.scrollWidth - c.clientWidth, [...c.querySelectorAll("button:not([style*='none'])")].filter((b) => b.offsetHeight && b.offsetHeight < 36).length]; });
    ok((await over()).join() === "0,0", "幅320pxでもはみ出さない・ボタンが小さすぎない", await over());
    await P.put("気持ちが、落ち着いている。", wfile("とても長い名前の音声ファイルとても長い名前の音声ファイルabcdefghijklmnopqrstuvwxyz0123456789.wav", wav([[0.8, 0.4]]))); await waitFor(async () => (await P.db()).length === 1); await P.quiet();
    ok((await over())[0] === 0, "長いファイル名でもはみ出さない", await over());
    await P.page.click("#clipExtra summary");
    await P.put("両手を、ぎゅっと握って、ひらきます。", wfile("x.wav", wav([[0.9, 0.4]]))); await waitFor(async () => (await P.db()).length === 2); await P.quiet();
    ok(await P.page.evaluate(() => document.getElementById("clipExtra").open), "描き直しても「そのほか」は開いたまま");
    await P.page.click("#clipClose");
    ok(await P.page.evaluate(() => document.activeElement.id) === "clipOpen", "とじると、開いたボタンに戻る");
    await P.clear(); await P.page.click("#tryBtn");
    await P.page.waitForFunction(() => window.__t.log.filter((x) => x.clip).length >= 2, null, { timeout: 15000 });
    ok((await P.log()).slice(0, 1)[0][0] === "♪", "「試聴」でも音声が流れる", await P.log());
    await P.page.click("#stopBtn"); await sleep(200);
    ok(await P.page.evaluate(() => window.__t.live === 0 && window.__t.role.at(-1) === "auto"), "試聴をやめると、音声も止まる");
    await P.page.click("#edOpen");
    ok(await P.page.evaluate(() => { const c = document.getElementById("editor"); return c.scrollWidth - c.clientWidth; }) === 0, "編集画面も、印が付いてはみ出さない");
    await fin(P, "j");
  }
};
const errs = [];
await Promise.all(Object.keys(S).filter((k) => !only.length || only.includes(k)).map(async (k) => { try { await S[k](); } catch (e) { errs.push(k); ok(false, k + ": 途中で止まりました", String(e.stack || e).slice(0, 390)); } }));
await browser.close(); await srv.close();
done();
