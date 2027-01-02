/* ============================================================
   読み上げの音声の部品（v63）— くつろぎの文ごとに、自分で用意した音声を付けるときに使う

   ・録音も、選んだ音声ファイルも、ここで同じ形（モノラル・16ビットの生の音）に直してから置く。
     録音の形式は端末ごとに違い（Android は webm、iPhone は mp4）、そのまま置くと、バックアップで
     ほかの端末へ移したときに鳴らせないことがあるため。前後の無音を落とし、大きさもそろえる
   ・置き場は IndexedDB の nk-voice-clips。「まとめて書き出す」にも入る（index.html の knBuildBackup が dump を呼ぶ）
   ・同期をつないでいれば、Drive の、アプリ専用の置き場（appDataFolder。マイドライブには出ない）を通して、
     ほかの端末とそろえる（v64。下の K.sync）
   ・どの文の音声かは、文そのものを鍵にして覚える。句読点と空白の違いは同じ文とみなす
   ・音声は「声」ごとに分けて持てる（v64。キャラごとなど）。はじめの声の id は空で、鍵は文だけ（v63 のまま）。
     足した声は、鍵の前に id を付ける。声の名前も、同じ置き場に1件として置く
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

/* ── 声（v64）── */
const SEP = "\u0001";                                  // 声の id と文の境目（打てない字）
/** 声 v の、文 t の鍵 */
K.id = (v, t) => (v ? v + SEP : "") + K.key(t);
/** 声 v の名前の鍵 */
K.nameKey = v => SEP + v;
K.NAME_MAX = 20;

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

/** 分かれている音声を、少し間をあけて1つにつなぐ */
K.join = cs => {
  if (cs.length === 1) return cs[0];
  const sr = cs[0].sr, gap = Math.round(sr * 0.4), n = cs.reduce((a, c) => a + (c.pcm.byteLength >> 1) + gap, -gap), out = new Int16Array(n);
  if (n / sr > K.MAX_SEC + 0.5) throw err("つなげると" + Math.round(n / sr) + "秒になります（1つの文に付けられるのは" + K.MAX_SEC + "秒まで）");
  let at = 0;
  cs.forEach(c => { out.set(new Int16Array(c.pcm), at); at += (c.pcm.byteLength >> 1) + gap; });
  return { sr, d: n / sr, pcm: out.buffer };
};

/* ── ファイル名から、どの文の音声かを当てる（v64。まとめて選ぶとき）──
   音声を作るアプリの付ける名前は決まっていないので、次の順に見る。外れても、付ける前の一覧で直せる。
   1. 番号（一覧の順）。名前に文も入っていれば、どれも番号の文と合うときだけ使う
   2. 名前に入っている文。途中で切れた文（「右腕が、重…」）でもよい。長く合うほうを選ぶ
   3. 1つの文が「。」で分けて作られている（前のファイルの文の続き）→ 同じ文につなぐ
   names は名前の順に並べて渡す。texts は文（はじめの main 個が、番号の付く文）。
   返り値は names と同じ並びの [{ i: 文の番号（分からなければ -1）, how }]。how … "num" 番号だけで当てた・
   "near" 似た文がほかにもあり、名前では決めきれない・"dup" 同じ文のファイルがほかにもある（当てていない） */
K.match = (names, texts, main) => {
  const MIN = 4, PART = 3, files = names.map(n => {
    const b = String(n).normalize("NFKC").replace(/\.[^.]*$/, ""), s = b.replace(/(\s*\(\d+\)|\s*-\s*コピー)+$/, "");   // 2つ目に付く「 (1)」「 - コピー」は文ではない
    return { ks: s.split(/[_|\-]/).concat(s).map(K.key), nums: (b.match(/\d+/g) || []).map(Number) };
  });
  const keys = texts.map(K.key), parts = texts.map(t => String(t).split("。").map(K.key).filter(Boolean));
  /** 名前と文の合いぐあい。合った字数の2倍（文がまるごと入っていれば +1）。合わなければ 0 */
  const fit = (f, k, min) => Math.max(...f.ks.map(x => {
    if (x === k || (k.length >= min && x.includes(k))) return k.length * 2 + 1;   // 短い文は、名前がその文だけのとき
    for (let n = Math.min(k.length, x.length); n >= min; n--) if (x.endsWith(k.slice(0, n))) return n * 2;
    return 0;
  }));
  const num = [f => f.nums[0], f => f.nums[f.nums.length - 1]].find(get => {
    const v = files.map(get);
    return v.every(x => x >= 1 && x <= main) && new Set(v).size === v.length
      && files.every((f, a) => fit(f, keys[v[a] - 1], PART) || !parts.some(q => q.some(k => fit(f, k, PART))));
  });
  if (num) return files.map(f => ({ i: num(f) - 1, how: fit(f, keys[num(f) - 1], PART) ? "" : "num" }));
  const out = files.map(() => ({ i: -1, dup: false, p: 0 })), used = new Set(), cand = [];
  files.forEach((f, a) => keys.forEach((k, i) => { const p = fit(f, k, MIN); if (p) cand.push({ a, i, p }); }));
  cand.sort((x, y) => y.p - x.p || x.i - y.i || x.a - y.a);   // よく合うものから決める。同じなら一覧の上の文
  cand.forEach(c => {
    const o = out[c.a];
    if (o.i >= 0 || o.dup) return;
    if (!used.has(c.i)) { o.i = c.i; o.p = c.p; used.add(c.i); } else if (c.p % 2) o.dup = true;   // 2つ目。似たほかの文には回さない
  });
  let cur = -1, next = 0;
  files.forEach((f, a) => {
    const o = out[a], k = cur >= 0 && parts[cur][next], p = k ? fit(f, k, PART) : 0;
    if (o.dup) return;                                     // 同じものの2つ目。つなぐと、2回読んでしまう
    if (p && (o.i < 0 || o.i >= main) && p >= o.p) { if (o.i >= 0) used.delete(o.i); o.i = cur; o.sure = true; next++; return; }
    // 前半だけで、そのほかの文と同じになることがある（「…ひらきます。」と「…ひらきます。何度か…」）。次のファイルが続きなら、長いほう
    if (o.i >= main && files[a + 1]) {
      const i = parts.findIndex((q, j) => j < main && q.length > 1 && !used.has(j) && fit(f, q[0], MIN) % 2 && fit(files[a + 1], q[1], PART));
      if (i >= 0) { used.delete(o.i); used.add(i); o.i = i; o.sure = true; }
    }
    cur = o.i; next = 1;
  });
  const near = (o, a) => o.i >= 0 && !o.sure && cand.some(c => c.a === a && c.i !== o.i && c.p >> 1 === o.p >> 1 && !used.has(c.i));
  return out.map((o, a) => ({ i: o.i, how: o.i < 0 && o.dup ? "dup" : near(o, a) ? "near" : "" }));
};

/* ── 端末の中の置き場 ──────────────────────────
   MARK は「置き場がある」の印。変えるたびに書き換えるので、ほかのタブは storage の知らせで読み直せる。
   外したときは、消すかわりに「いつ外したか」だけを同じ鍵で残す（v64。{ k, at, del:1 }）。残さないと、
   次の同期で、Drive にある音声がまた付いてしまう。 */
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
const voiceOf = k => k[0] === SEP ? k.slice(1) : k.slice(0, Math.max(0, k.indexOf(SEP)));   // 鍵 → 声の id
const named = c => !!c && typeof c.k === "string" && c.k[0] === SEP && typeof c.name === "string" && !!c.name && !c.del;
const rows = async () => has() ? await run("readonly", s => s.getAll()) || [] : [];
/** 置いてあるもの { clips: [{ k:鍵, v:声, s:文の鍵, t:文, sr, d:秒, pcm, src:'rec'|'file', name, at }], names: { 声: 名前 } } */
K.load = async () => {
  const a = await rows(), names = Object.create(null);
  a.filter(named).forEach(c => { names[c.k.slice(1)] = c.name; });
  return { names, clips: a.filter(good).map(c => { const i = c.k.indexOf(SEP); c.v = i < 0 ? "" : c.k.slice(0, i); c.s = c.k.slice(i + 1); return c; }) };
};
K.all = async () => (await K.load()).clips;
/** 書き込む。how:
 *   "mine" … この端末で付けた・外した。前のものより必ず新しい時刻にする（時計がずれた端末で付けたものにも負けないように）
 *   "sync" … ほかの端末のもの。こちらのほうが新しければ書かない（送り受けの間に、この端末で付け直した・外したとき）
 *   "back" … バックアップから戻したもの。時刻もそのまま入れる。ただし、この端末で外してあったものは新しい時刻にする
 *            （そのままだと、次の同期で、Drive に残る「外した」に負けて、戻した音声がまた消える）
 *  書いた数を返す。入らなければ、画面に出せる文を持つ例外 */
const write = async (list, how) => {
  // 印が書けないと、次に開いたときに音声が見えない。初めてのときは先に書いて、書けることを確かめる
  const first = !has();
  if (first && !mark(stamp())) throw err(FULL);
  let n = 0;
  try {
    await run("readwrite", s => {
      list.forEach(c => {
        const q = s.get(c.k);
        q.onsuccess = () => {
          const old = (q.result && +q.result.at) || 0;
          if (how === "sync" && old >= c.at) return;
          if (how === "mine" || (how === "back" && old && q.result.del)) c.at = Math.max(Date.now(), old + 1);
          try { s.put(c); n++; } catch (e) { try { s.transaction.abort(); } catch (e2) {} }
        };
      });
    });
  } catch (e) { if (first) mark(""); throw err(FULL); }
  if (n) mark(stamp());
  // 空きが足りなくなったときに、ブラウザがまとめて消す対象から外してもらう（断られても困らない）
  try { if (n && navigator.storage && navigator.storage.persist) navigator.storage.persist().then(null, () => {}); } catch (e) {}
  return n;
};
/** 付ける（同じ文の前の音声は置き換わる） */
K.put = list => write(list, "mine");
const newVoice = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 5).padEnd(3, "0");   // 足した順に並ぶ
/** 声に名前を付ける。v を省くと、新しい声を足す。声の id を返す */
K.name = async (name, v) => {
  if (v === undefined) v = newVoice();
  await write([{ k: K.nameKey(v), name: String(name).trim().slice(0, K.NAME_MAX) }], "mine");
  return v;
};
/** 外す（音声でも、声の名前でも） */
K.del = keys => write(keys.map(k => ({ k, del: 1 })), "mine");
/** その声の音声をすべて消す。keep でなければ、声の名前も。同期で届いている途中のものも、届いたら消す（dropped。K.sync） */
K.drop = async (v, keep) => {
  dropped[v] = Date.now();
  if (!keep) dropped[K.nameKey(v)] = Date.now();
  const ks = (await rows()).filter(c => c && c.k && !c.del && voiceOf(c.k) === v && !(keep && named(c))).map(c => c.k);
  return ks.length ? K.del(ks) : 0;
};
const dropped = Object.create(null);   // このページで消した声（音声は声の id、名前は名前の鍵）→ いつ

/* ── まとめて書き出す・取り込む ── */
const toB64 = buf => { const u = new Uint8Array(buf); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); };
const fromB64 = b => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; };
K.dump = async () => (await rows()).filter(c => good(c) || named(c)).map(c => Object.assign(head(c), good(c) ? { b64: toB64(c.pcm) } : {}));
/** 音のほかに、外へ出すもの。v は声（はじめの声なら付けない）。声の名前なら set が付く */
const head = c => {
  const v = voiceOf(c.k);
  return Object.assign(named(c) ? { set: 1, name: c.name, at: c.at } : { t: c.t, sr: c.sr, src: c.src, name: c.name, at: c.at }, v ? { v } : {});
};
/** 外から来たもの（バックアップ・Drive）の形を確かめる。使えなければ null */
const clean = (x, pcm) => {
  const v = x.v === undefined ? "" : String(x.v);
  if (!/^[0-9a-z]{0,16}$/.test(v)) return null;
  if (x.set) { const c = { k: K.nameKey(v), name: String(x.name || "").trim().slice(0, K.NAME_MAX), at: +x.at || Date.now() }; return named(c) ? c : null; }
  const c = { k: K.id(v, x.t), t: String(x.t), sr: +x.sr, d: (pcm.byteLength >> 1) / +x.sr, pcm,
              src: x.src === "rec" ? "rec" : "file", name: String(x.name || ""), at: +x.at || Date.now() };
  return K.key(x.t) && good(c) && pcm.byteLength % 2 === 0 && c.d <= K.MAX_SEC + 1 ? c : null;
};
/** dump の中身を足す（同じ文のものは置き換える）。壊れたものは飛ばす。入れた数を返す */
K.restore = async list => {
  const ok = [];
  (Array.isArray(list) ? list : []).forEach(x => { try { const c = clean(x, x.set ? null : fromB64(x.b64)); if (c) ok.push(c); } catch (e) {} });
  if (!has()) joined(true);                                 // 何も無い端末に戻した。もとの端末の続きなので、はじめての同期でも分けない
  if (ok.length) await write(ok, "back");
  return ok.length;
};

/* ── ほかの端末とそろえる（v64）────────────────────
   音声1つ（声の名前も1つ）を、Drive の appDataFolder の1ファイルにする。名前は nk-voice-（鍵のハッシュ）。
   appProperties に at（付けた時刻）、外したものは del を付ける（中身は無いのと同じ）。
   ・同じ文のものは、at の新しいほうを使う。「外した」も同じように比べるので、外したことも伝わる
   ・ファイルは書き換えない。変えるたびに新しく作ってから、前のものを消す。途中で切れても、時刻と中身が食い違わない
   ・送り受けは1つずつ済むので、途中で切れても、次の同期で残りから続く */
const PRE = "nk-voice-", MIME = "application/octet-stream";
const hash = async k => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(k))).subarray(0, 16),
  b => b.toString(16).padStart(2, "0")).join("");
/** 中身の形: 見出しの長さ（4バイト）・見出し（JSON）・音 */
const pack = c => {
  const h = new TextEncoder().encode(JSON.stringify(head(c))), n = new DataView(new ArrayBuffer(4));
  n.setUint32(0, h.length, true);
  return new Blob([n.buffer, h].concat(c.pcm || []), { type: MIME });
};
const unpack = b => { const n = new DataView(b).getUint32(0, true); return clean(JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))), b.slice(4 + n)); };
const sent = Object.create(null);   // このページで送ったばかりのもの。作った直後のファイルは、一覧にすぐ出ないことがある
const broken = Object.create(null); // 読めなかったファイル（このページでは取り直さない）
/** この端末で、音声を同期したことがあるか */
const JOIN = "nk:voiceClipsJoined";
const joined = set => { try { if (set) localStorage.setItem(JOIN, "1"); return !!localStorage.getItem(JOIN); } catch (e) { return true; } };
/** はじめての同期。v63 までは端末ごとに別々の音声を持てたので、同じ文に違う音声が付いていることがある。そのまま混ぜると
 *  片方が消えるので、この端末の「はじめの声」の音声を、別の声に移してから混ぜる。移したら、その声の id を返す */
const apart = async best => {
  if (joined()) return "";
  const list = await rows(), own = list.filter(c => good(c) && voiceOf(c.k) === "");
  let clash = false;
  for (const c of own) { const r = best[await hash(c.k)]; if (r && (r.del ? r.at > c.at : r.at !== c.at)) clash = true; }
  if (!clash) { joined(true); return ""; }
  const v = newVoice(), key = K.nameKey(""), nm = list.find(c => c.k === key && named(c));
  const name = { k: K.nameKey(v), name: (nm ? nm.name : "音声1").slice(0, K.NAME_MAX - 5) + "（2台目）", at: Date.now() };
  await run("readwrite", s => { own.forEach(c => { s.delete(c.k); s.put(Object.assign({}, c, { k: v + SEP + c.k })); }); s.delete(key); s.put(name); });
  mark(stamp()); joined(true);
  return v;
};
const wait = ms => new Promise(ok => setTimeout(ok, ms));
const crowded = e => !!e && (e.status === 429 || (e.status === 403 && /rateLimit/i.test(e.reason || "")));
/** 3つずつ進める。混み合っていると言われたら、少し待ってやり直す。
 *  電波・ログイン・空きの問題なら、そこでやめる（残りも同じことになる） */
const each = async (list, fn) => {
  let i = 0, bad = null, stop = false;
  const go = async () => {
    while (i < list.length && !stop) {
      const x = list[i++];
      try { for (let t = 0; ; t++) { try { await fn(x); break; } catch (e) { if (!crowded(e) || t > 2 || stop) throw e; await wait(1000 * 2 ** t + Math.random() * 500); } } }
      catch (e) { const s = e && e.status; bad = bad || e; if (!s || s === 401 || s === 403 || s === 429 || s >= 500) stop = true; }
    }
  };
  await Promise.all([go(), go(), go()]);
  if (bad) throw bad;
};
/** そろえる。step(済んだ数, 全部の数) は進むたびに呼ぶ。moved(声の id, 名前) は、この端末の音声を別の声に分けたときに呼ぶ。
 *  返り値 { got:付いた音声の数, gone:外れた音声の数 } */
K.sync = (tok, step, moved) => {
  const D = window.NKSync.drive, res = { got: 0, gone: 0 }, voice = k => k[0] !== SEP;
  return D.withLock("nk-voice", async () => {
    const files = (await D.list(tok, { q: "name contains '" + PRE + "' and trashed=false", space: "appDataFolder", fields: "id,name,appProperties" }))
      .map(f => ({ id: f.id, h: String(f.name || "").slice(PRE.length), at: +(f.appProperties || {}).at, del: !!(f.appProperties || {}).del, pre: String(f.name || "").startsWith(PRE) }))
      .filter(f => f.pre && /^[0-9a-f]{32}$/.test(f.h) && f.at > 0);
    for (const h in sent) if (Date.now() - sent[h].t < 600000 && !files.some(f => f.id === sent[h].id)) files.push(Object.assign({ mem: 1 }, sent[h]));
    const best = Object.create(null), old = [];
    const drop = f => { if (!f.mem) old.push(f.id); };     // 一覧にあるものだけ。無いものは、もうほかの端末が片付けたか、次の一覧に出る
    files.forEach(f => {                                   // 2台が同時に送ると、同じ文のものが2つできる。どの端末でも同じほうを残す
      const b = best[f.h];
      if (b && (b.at > f.at || (b.at === f.at && b.id < f.id))) { drop(f); return; }
      if (b) drop(b);
      best[f.h] = f;
    });
    const t0 = Date.now(), v = await apart(best);
    if (v && moved) moved(v);
    const mine = Object.create(null), pull = [], push = [];
    for (const c of await rows()) {
      if (!c || !c.k || !(c.del || good(c) || named(c))) continue;
      const h = await hash(c.k), r = best[h], at = +c.at || 1;
      mine[h] = 1;
      if (r && r.at > at) pull.push({ r, k: c.k });
      else if ((!r || r.at < at) && !(c.del && (!r || r.del))) push.push({ r, h, k: c.k });   // 送っていないものを外しただけなら、伝えることは無い
    }
    for (const h in best) if (!mine[h] && !best[h].del && !broken[best[h].id]) pull.push({ r: best[h] });
    const all = pull.length + push.length;
    let n = 0;
    const next = () => { n++; if (step) step(n, all); };
    if (all && step) step(0, all);
    let full = null;
    const pulled = each(pull, async x => {
      if (x.r.del) { const w = await write([{ k: x.k, at: x.r.at, del: 1 }], "sync"); if (voice(x.k)) res.gone += w; }
      else if (!broken[x.r.id]) {
        let b = null, c = null;
        try { b = await bufOf(await D.download(tok, x.r.id, "blob")); } catch (e) { if (e && e.status === 404) return; throw e; }   // ほかの端末が、いま付け直した
        try { c = unpack(b); } catch (e) {}
        if (!c || (await hash(c.k)) !== x.r.h) broken[x.r.id] = 1;
        else {
          c.at = x.r.at;
          const w = await write([c], "sync");
          if (dropped[voice(c.k) ? voiceOf(c.k) : c.k] >= t0) await K.del([c.k]);   // 受けている間に、その声を消していた（前に消した声に、あとから届いたものは残す）
          else if (voice(c.k)) res.got += w;               // 足すのは待ったあと（3つ並べて進めるので）
        }
      }
      next();
    });
    await pulled.catch(e => { if (!(e && e.nk)) throw e; full = e; });   // この端末の空きが足りないだけなら、こちらの変更は送る
    await each(push, async x => {
      const c = await run("readonly", s => s.get(x.k));    // 送る直前のもの（一覧を待つ間に付け直したかもしれない）
      if (!c || (c.del && (!x.r || x.r.del))) return;
      const at = +c.at || 1, p = { at: String(at) };
      if (c.del) p.del = "1";
      const r = await D.upload(tok, { name: PRE + x.h, space: "appDataFolder", mime: MIME, appProperties: p, content: c.del ? "0" : pack(c) });
      if (r && r.id) { sent[x.h] = { id: r.id, h: x.h, at, del: !!c.del, t: Date.now() }; if (x.r) drop(x.r); }
      next();
    });
    await each(old, id => D.remove(tok, id).catch(() => {}));   // 消せなければ、次の同期でまた消す
    if (full) throw full;
    return res;
  });
};
window.NKClips = K;
})();
