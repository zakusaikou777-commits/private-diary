/* ============================================================
   読み上げの音声の部品（v63）— くつろぎの文ごとに、自分で用意した音声を付けるときに使う

   ・録音も、選んだ音声ファイルも、ここで同じ形（モノラル・16ビットの生の音）に直してから置く。
     録音の形式は端末ごとに違い（Android は webm、iPhone は mp4）、そのまま置くと、バックアップで
     ほかの端末へ移したときに鳴らせないことがあるため。前後の無音を落とし、大きさもそろえる
   ・置き場は IndexedDB の nk-voice-clips。この端末の中だけで、Drive の同期では送らない。
     「まとめて書き出す」には入る（index.html の knBuildBackup が dump を呼ぶ）
   ・どの文の音声かは、文そのものを鍵にして覚える。句読点と空白の違いは同じ文とみなす
   読み込んだだけでは何もしない（使わない人の端末に、空の置き場を作らない）。
   ============================================================ */
(function () {
"use strict";
const K = {};
const SR = 24000;                 // 話し声には十分（1秒およそ48KB）
const MAX_BYTES = 20 * 1048576;   // 選べるファイルの大きさ
const MAX_LOAD = 180;             // これより長いファイルは読まない（秒）。ほどくと、メモリをたくさん使うため
K.MAX_SEC = 60;                   // 1つの文に付けられる長さ（秒）
const err = m => Object.assign(new Error(m), { nk: true });   // nk … そのまま画面に出してよい文
const FULL = "この端末に保存できませんでした。空き容量を確かめて、もう一度お試しください";

/** 文 → 鍵。読点を足した・全角半角を変えた、だけなら同じ文とみなす */
K.key = t => String(t == null ? "" : t).normalize("NFKC").replace(/[\s、。,.!?・…「」]/g, "");

/* ── 音をそろえる ────────────────────────────── */
const bufOf = b => b.arrayBuffer ? b.arrayBuffer()
  : new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ng(r.error); r.readAsArrayBuffer(b); });
/** ファイルの長さ（秒）。分からなければ 0 */
const lengthOf = blob => new Promise(ok => {
  const a = new Audio(), u = URL.createObjectURL(blob);
  const end = v => { clearTimeout(t); a.onloadedmetadata = a.onerror = null; a.removeAttribute("src"); URL.revokeObjectURL(u); ok(v); };
  const t = setTimeout(() => end(0), 4000);
  a.preload = "metadata";
  a.onloadedmetadata = () => end(isFinite(a.duration) ? a.duration : 0);
  a.onerror = () => end(0);
  a.src = u;
});
const decode = (buf, bad) => {
  const O = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let cx = null;
  for (const r of [SR, 44100]) { try { cx = new O(1, 1, r); break; } catch (e) {} }   // 古い iPhone は 24000 を受け付けない
  if (!cx) throw err("この端末では、音声を読み込めません");
  return new Promise((ok, ng) => {
    const no = () => ng(err(bad));
    try { const p = cx.decodeAudioData(buf, ok, no); if (p && p.then) p.then(ok, no); } catch (e) { no(); }
  });
};
/** 左右の音を1つにまとめる */
const mono = a => {
  const out = new Float32Array(a.length), ch = a.numberOfChannels;
  for (let c = 0; c < ch; c++) { const d = a.getChannelData(c); for (let i = 0; i < d.length; i++) out[i] += d[i] / ch; }
  return out;
};
/** 前後の無音を落とし、大きさをそろえて、16ビットにする。rec … 録音（ボタンに触れた音も落とす） */
const shape = (f, sr, rec) => {
  const W = Math.round(sr / 100), n = Math.floor(f.length / W);   // 10ミリ秒ごとに見る
  if (n < 10) throw err("音声が短すぎます");
  let mean = 0;
  for (let i = 0; i < f.length; i++) mean += f[i];
  mean /= f.length;
  const lv = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let i = j * W; i < (j + 1) * W; i++) { const x = f[i] - mean; s += x * x; }
    lv[j] = Math.sqrt(s / W);
  }
  const sorted = Float32Array.from(lv).sort();
  const top = sorted[n - 10], floor = sorted[Math.floor(n * 0.2)];   // 一瞬の大きな音に引きずられないよう、10番目に大きいところを見る
  if (top < 0.002) throw err("音が入っていませんでした。マイクやファイルを確かめて、もう一度お試しください");
  const th = Math.max(top * 0.04, Math.min(floor * 2.5, top * 0.2));
  const seg = [];                                                   // 音のある所 [始まり, 終わり)
  for (let j = 0; j < n; j++) {
    if (lv[j] <= th) continue;
    const q = seg[seg.length - 1];
    if (q && j - q[1] <= 15) q[1] = j + 1; else seg.push([j, j + 1]);
  }
  if (rec) {                                                        // 始めと終わりの、ぽつんとした短い音（画面を押した音など）
    const tap = q => q[1] - q[0] < 8;
    while (seg.length > 1 && tap(seg[seg.length - 1])) seg.pop();
    while (seg.length > 1 && tap(seg[0])) seg.shift();
  }
  const from = Math.max(0, Math.round(seg[0][0] * W - sr * 0.15));
  const to = Math.min(f.length, Math.round(seg[seg.length - 1][1] * W + sr * 0.3));
  let sq = 0, cnt = 0, peak = 0;
  seg.forEach(q => { for (let j = q[0]; j < q[1]; j++) if (lv[j] > th) { sq += lv[j] * lv[j]; cnt++; } });
  for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(f[i] - mean));
  const gain = Math.min(0.12 / Math.sqrt(sq / cnt), 0.95 / peak, 15);
  const len = to - from, fade = Math.min(Math.round(sr * 0.008), len >> 1), out = new Int16Array(len);
  for (let i = 0; i < len; i++) {
    const edge = Math.min(1, (i + 1) / fade, (len - i) / fade);     // 切り口で「プツッ」と鳴らないように
    out[i] = Math.max(-1, Math.min(1, (f[from + i] - mean) * gain * edge)) * 32767;
  }
  return out;
};
/** 録音・音声ファイル → { sr, d:秒, pcm }。使えないときは、画面に出せる文を持つ例外 */
K.make = async (blob, opt) => {
  const rec = !!(opt && opt.rec);
  if (!blob || !blob.size) throw err(rec ? "録音できていませんでした。もう一度お試しください" : "中身の無いファイルです");
  if (blob.size > MAX_BYTES) throw err("ファイルが大きすぎます（20MBまで）。1つの文だけの音声を選んでください");
  const long = s => err("1つの文に付けられる音声は" + K.MAX_SEC + "秒までです（この音声は" + Math.round(s) + "秒）");
  if (!rec && blob.size > 1048576) { const s = await lengthOf(blob); if (s > MAX_LOAD) throw long(s); }
  const a = await decode(await bufOf(blob), rec ? "録音を読み込めませんでした。もう一度お試しください"
    : "この音声は読み込めませんでした。mp3・m4a・wav などの音声ファイルを選んでください");
  if (a.duration > MAX_LOAD) throw long(a.duration);
  const pcm = shape(mono(a), a.sampleRate, rec), d = pcm.length / a.sampleRate;
  if (d > K.MAX_SEC + 0.5) throw long(d);
  return { sr: a.sampleRate, d, pcm: pcm.buffer };
};

/* ── 端末の中の置き場 ──────────────────────────
   MARK は「音声がある」の印。変えるたびに書き換えるので、ほかのタブは storage の知らせで読み直せる。 */
K.MARK = "nk:voiceClipsAt";
const DB = "nk-voice-clips", STORE = "clips";
const has = () => { try { return !!localStorage.getItem(K.MARK); } catch (e) { return false; } };
const mark = v => { try { if (v) localStorage.setItem(K.MARK, v); else localStorage.removeItem(K.MARK); return true; } catch (e) { return false; } };
const stamp = () => Date.now() + "-" + Math.random().toString(36).slice(2, 7).padEnd(5, "0");   // 必ず前と違う値にする（同じ値だと伝わらない）
const openDb = () => new Promise((ok, ng) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: "k" }); };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
  r.onerror = () => ng(r.error);
  r.onblocked = () => ng(new Error("IDB_BLOCKED"));
});
const run = async (mode, fn) => {
  const db = await openDb();
  try {
    return await new Promise((ok, ng) => {
      const tx = db.transaction(STORE, mode), rq = fn(tx.objectStore(STORE));
      tx.oncomplete = () => ok(rq && rq.result);
      tx.onerror = tx.onabort = () => ng(tx.error || new Error("IDB"));
    });
  } finally { db.close(); }
};
const good = c => !!c && typeof c.k === "string" && !!c.k && c.pcm instanceof ArrayBuffer && c.pcm.byteLength > 1 && c.sr >= 8000 && c.sr <= 96000;
/** 置いてある音声 [{ k:鍵, t:文, sr, d:秒, pcm, src:'rec'|'file', name, at }] */
K.all = async () => has() ? (await run("readonly", s => s.getAll()) || []).filter(good) : [];
/** 置く（同じ文の前の音声は置き換わる）。入らなければ、画面に出せる文を持つ例外 */
K.put = async list => {
  // 印が書けないと、次に開いたときに音声が見えない。初めてのときは先に書いて、書けることを確かめる
  const first = !has();
  if (first && !mark(stamp())) throw err(FULL);
  try { await run("readwrite", s => { list.forEach(c => s.put(c)); }); }
  catch (e) { if (first) mark(""); throw err(FULL); }
  mark(stamp());
  // 空きが足りなくなったときに、ブラウザがまとめて消す対象から外してもらう（断られても困らない）
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(null, () => {}); } catch (e) {}
};
K.del = async keys => { await run("readwrite", s => { keys.forEach(k => s.delete(k)); }); mark((await run("readonly", s => s.count())) ? stamp() : ""); };

/* ── まとめて書き出す・取り込む ── */
const toB64 = buf => { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
const fromB64 = b => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; };
K.dump = async () => (await K.all()).map(c => ({ t: c.t, sr: c.sr, src: c.src, name: c.name, at: c.at, b64: toB64(c.pcm) }));
/** dump の中身を足す（同じ文のものは置き換える）。壊れたものは飛ばす。入れた数を返す */
K.restore = async list => {
  const ok = [];
  (Array.isArray(list) ? list : []).forEach(x => {
    try {
      const pcm = fromB64(x.b64), c = { k: K.key(x.t), t: String(x.t), sr: +x.sr, d: (pcm.byteLength >> 1) / +x.sr, pcm,
                                        src: x.src === "rec" ? "rec" : "file", name: String(x.name || ""), at: +x.at || Date.now() };
      if (good(c) && pcm.byteLength % 2 === 0 && c.d <= K.MAX_SEC + 1) ok.push(c);
    } catch (e) {}
  });
  if (ok.length) await K.put(ok);
  return ok.length;
};
window.NKClips = K;
})();
