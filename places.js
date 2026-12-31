/* ============================================================
   場所の部品（v61）— 気になり帳の「行きたい場所」と、日記帳の「行った場所」で使う

   Google からは自動で読めないので、どちらも書き出したファイルを選んで取り込む。
   ・保存した場所 … Google データ エクスポート（takeout.google.com）の「保存済み」。リストごとの CSV が
     ZIP に入って届く。ZIP のまま選べる。スター付きの場所は JSON（FeatureCollection）
   ・タイムライン … スマホから書き出した JSON。形は3とおりある
       Android … { semanticSegments:[{ startTime, endTime, visit:{ topCandidate:{ placeId, semanticType, placeLocation:{latLng} } } }] }
       iPhone  … [{ startTime, endTime, visit:{ topCandidate:{ placeID, semanticType, placeLocation:"geo:緯度,経度" } } }]
       前の書き出し（Takeout）… { timelineObjects:[{ placeVisit:{ location:{ placeId, name, … }, duration:{…} } }] }
     移動した経路は読まない。訪れた場所と時刻だけを残す

   ★タイムラインの記録は、自宅の場所や毎日の行動がそのまま入っている。この端末の中（IndexedDB の nk-timeline）にだけ置き、
     Drive にも「まとめて書き出す」にも入れない。どこへも送らない。
   読み込んだだけでは何もしない（置き場も、取り込むまで作らない）。
   ============================================================ */
(function () {
"use strict";
const P = {};

/* ── 場所の見分け ──────────────────────────────
   同じ場所かどうかは、Google の場所の番号（cid）で比べる。保存した場所のリンクには 0x…:0x… の形、タイムラインには
   placeId（ChIJ…）の形で入っているが、placeId は同じ2つの数を詰めたものなので、ほどけば同じ番号になる。
   鍵の形: c:番号（16進）／g:緯度,経度（ピンを置いただけの場所）／s:短縮リンクの文字 */
const hex = v => { try { return BigInt(v).toString(16); } catch (e) { return ""; } };
const RE_LL = /^\s*(?:geo:)?\s*(-?\d+(?:\.\d+)?)\s*°?\s*,\s*(-?\d+(?:\.\d+)?)/;
/** 緯度と経度。「35.1°, 139.1°」「geo:35.1,139.1」「35.1,139.1」。読めなければ null */
P.latLng = v => {
  const m = RE_LL.exec(String(v == null ? "" : v));
  if (!m) return null;
  const la = Number(m[1]), lo = Number(m[2]);
  return Math.abs(la) <= 90 && Math.abs(lo) <= 180 && (la || lo) ? [la, lo] : null;
};
const llKey = (ll, digits) => ll ? "g:" + ll[0].toFixed(digits) + "," + ll[1].toFixed(digits) : "";
/** placeId（ChIJ…）→ c:番号。ほかの形の placeId は "" */
P.keyOfId = id => {
  let b = "";
  try { b = atob(String(id || "").replace(/-/g, "+").replace(/_/g, "/")); } catch (e) { return ""; }
  if (b.length !== 20 || b.charCodeAt(0) !== 10 || b.charCodeAt(1) !== 18 || b.charCodeAt(2) !== 9 || b.charCodeAt(11) !== 17) return "";
  let h = "0x";
  for (let i = 19; i >= 12; i--) h += b.charCodeAt(i).toString(16).padStart(2, "0");
  return "c:" + hex(h);
};
const parseUrl = u => { try { const o = new URL(String(u || "").trim()); return /^https?:$/.test(o.protocol) ? o : null; } catch (e) { return null; } };
/** Google マップのリンクか */
P.isMap = u => {
  const o = parseUrl(u);
  if (!o) return false;
  const h = o.hostname.toLowerCase();
  if (h === "maps.app.goo.gl") return true;
  if (h === "goo.gl") return /^\/maps\//.test(o.pathname);
  if (/^maps\.google\.[a-z.]{2,6}$/.test(h)) return true;
  return /^(www\.)?google\.[a-z.]{2,6}$/.test(h) && /^\/maps(\/|$)/.test(o.pathname);
};
/** リンク → 場所の鍵。場所が分からないリンクは "" */
P.key = u => {
  if (!P.isMap(u)) return "";
  const o = parseUrl(u);
  if (/^\/maps\/dir(\/|$)/.test(o.pathname)) return "";    // 道順。出発地と行き先が入っていて、どこの場所とも決められない
  let s = o.href;
  try { s = decodeURIComponent(s); } catch (e) {}
  let m = /0x[0-9a-f]+:(0x[0-9a-f]+)/i.exec(s);
  if (m && hex(m[1]) && hex(m[1]) !== "0") return "c:" + hex(m[1]);
  m = /[?&]cid=(\d+)/.exec(s);
  if (m) return "c:" + hex(m[1]);
  m = /(?:query_place_id=|place_id:)([\w-]+)/.exec(s);
  if (m && P.keyOfId(m[1])) return P.keyOfId(m[1]);
  if (/goo\.gl$/i.test(o.hostname)) { m = /([\w-]+)\/?$/.exec(o.pathname); return m ? "s:" + m[1] : ""; }
  m = /\/maps\/(?:search|place)\/([^/?]+)/.exec(s) || /[?&](?:q|query)=([^&]+)/.exec(s);
  const ll = m && P.latLng(m[1].replace(/\+/g, ""));
  return ll ? llKey(ll, 5) : "";
};
/** メモのリンク → 場所の鍵。いくつもの場所のリンクがあるメモ（旅行の計画など）は、どこか1つの場所とはみなさない（v62） */
P.keysOf = links => {
  const ks = [...new Set((links || []).map(P.key).filter(Boolean))], short = ks.filter(k => k[0] === "s").length;
  return short > 1 || ks.length - short > 1 ? [] : ks;
};
/** 題名で比べるときの形（全角・半角、大文字・小文字、空白の違いを無くす） */
P.norm = t => String(t == null ? "" : t).normalize("NFKC").toLowerCase().replace(/\s+/g, "");
P.searchUrl = t => "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(t);

/* ── ファイルを開く（ZIP は中身を1つずつ） ────────────────────── */
const err = (msg, code) => { const e = new Error(msg); e.nk = true; if (code) e.code = code; return e; };
P.message = e => e && e.nk ? e.message : "ファイルを読めませんでした。もう一度書き出して、お試しください";
async function zipList(blob) {
  const view = async (a, n) => new DataView(await blob.slice(a, a + n).arrayBuffer());
  const u64 = (d, p) => Number(d.getBigUint64(p, true));
  const from = Math.max(0, blob.size - 66000), tail = await view(from, 66000);
  let p = tail.byteLength - 22;
  while (p >= 0 && tail.getUint32(p, true) !== 0x06054b50) p--;
  if (p < 0) throw err("ZIP が途中で切れています。もう一度ダウンロードしてください");
  let count = tail.getUint16(p + 10, true), size = tail.getUint32(p + 12, true), off = tail.getUint32(p + 16, true);
  if ((count === 0xffff || size === 0xffffffff || off === 0xffffffff) && p >= 20 && tail.getUint32(p - 20, true) === 0x07064b50) {
    const d = await view(u64(tail, p - 12), 56);        // 大きい ZIP（ZIP64）
    count = u64(d, 32); size = u64(d, 40); off = u64(d, 48);
  }
  const d = await view(off, size), out = [];
  for (let i = 0, q = 0; i < count && q + 46 <= d.byteLength && d.getUint32(q, true) === 0x02014b50; i++) {
    const nl = d.getUint16(q + 28, true), xl = d.getUint16(q + 30, true), cl = d.getUint16(q + 32, true);
    let csize = d.getUint32(q + 20, true), usize = d.getUint32(q + 24, true), at = d.getUint32(q + 42, true);
    for (let x = q + 46 + nl, end = x + xl; x + 4 <= end; x += 4 + d.getUint16(x + 2, true)) {
      if (d.getUint16(x, true) !== 1) continue;
      let y = x + 4;
      if (usize === 0xffffffff) { usize = u64(d, y); y += 8; }
      if (csize === 0xffffffff) { csize = u64(d, y); y += 8; }
      if (at === 0xffffffff) at = u64(d, y);
      break;
    }
    const name = new TextDecoder().decode(new Uint8Array(d.buffer, d.byteOffset + q + 46, nl));
    const locked = d.getUint16(q + 8, true) & 1, method = d.getUint16(q + 10, true);
    if (!/\/$/.test(name) && !locked && (method === 0 || method === 8)) out.push({ name, size: usize, zip: true, async stream() {
      const h = await view(at, 30), a = at + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      const raw = blob.slice(a, a + csize).stream();
      if (!method) return raw;
      let ds;
      try { ds = new DecompressionStream("deflate-raw"); } catch (e) { throw err("このブラウザでは ZIP を開けません。ZIP を解凍して、中のファイルを選んでください"); }
      return raw.pipeThrough(ds);
    } });
    q += 46 + nl + xl + cl;
  }
  return out;
}
/** 選んだファイルを、中身の一覧 [{ name, size, stream() }] にする */
P.open = async files => {
  const out = [];
  for (const f of files) {
    const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
    if (head[0] === 0x50 && head[1] === 0x4b && head[2] < 9) out.push(...await zipList(f));
    else out.push({ name: f.name || "", size: f.size, stream: async () => f.stream() });
  }
  return out;
};
async function bytes(entry) { return new Uint8Array(await new Response(await entry.stream()).arrayBuffer()); }
/** 文字にする。Excel で保存し直した CSV は Shift_JIS のことがある */
async function text(entry) {
  const b = await bytes(entry);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch (e) { return new TextDecoder("shift_jis").decode(b); }
}
async function headText(entry, n = 65536) {
  const r = (await entry.stream()).getReader(), dec = new TextDecoder();
  let s = "";
  while (s.length < n) { const { done, value } = await r.read(); if (done) break; s += dec.decode(value, { stream: true }); }
  r.cancel().catch(() => {});
  return s;
}
const isTimeline = s => /"(semanticSegments|timelineObjects|rawSignals|timelinePath|placeVisit)"/.test(s) || (/"visit"/.test(s) && /"startTime"/.test(s));

/* ── 保存した場所 ────────────────────────────── */
P.csv = s => {
  const rows = [];
  let row = [], c = "", q = false;
  s = String(s).replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch !== '"') c += ch;
      else if (s[i + 1] === '"') { c += '"'; i++; }
      else q = false;
    } else if (ch === '"' && c === "") q = true;
    else if (ch === ",") { row.push(c); c = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(c); rows.push(row); row = []; c = "";
    } else c += ch;
  }
  if (c || row.length) { row.push(c); rows.push(row); }
  return rows;
};
/** いつもの「行ってみたい」リストか（行きたい場所として取り込むのに、名前をタグに付けるまでもないもの） */
P.isWant = name => /^(行ってみたい|行きたい|want to go)/i.test(String(name || "").trim());
const cell = (r, i) => i >= 0 && typeof r[i] === "string" ? r[i].trim() : "";
function savedCsv(name, s) {
  const rows = P.csv(s);
  // 見出しの行。リストに説明を付けていると、その上に説明の行が入る。言葉は Google の表示言語で変わる
  let at = rows.slice(0, 12).findIndex(r => r.some(v => /^url$/i.test(v.trim())));
  const head = at >= 0 ? rows[at].map(v => v.trim().toLowerCase()) : [];
  const col = re => head.findIndex(v => re.test(v));
  const link = r => r.findIndex(v => /^https?:\/\//i.test(v.trim()));
  if (at < 0) {
    at = rows.findIndex(r => link(r) >= 0) - 1;          // 見出しが読めないときは、リンクのある最初の行から（その前は見出しや説明）
    if (at < -1) return null;
  }
  const iu = col(/^url$/), it = Math.max(0, col(/^(title|name|タイトル|名前|名称)$/)), inote = col(/^(note|notes|メモ|ノート)$/), ic = col(/^(comment|comments|コメント)$/), ig = col(/^(tag|tags|タグ)$/);
  const items = [];
  let maps = 0, other = 0;
  rows.slice(at + 1).forEach(r => {
    const u = cell(r, iu >= 0 ? iu : link(r)), t = cell(r, it);
    if (!u && !t) return;
    if (u && !P.isMap(u)) { other++; return; }          // 地図ではないもの（保存した画像・ページなど）
    if (u) maps++;
    items.push({ t: /^https?:/i.test(t) ? "" : t, u, n: [cell(r, inote), cell(r, ic)].filter(Boolean).join("\n"), tags: cell(r, ig).split(/[,、]/).map(v => v.trim()).filter(Boolean) });
  });
  return { name: name.replace(/^.*[\\/]/, "").replace(/\.csv$/i, "").replace(/\s*\(\d+\)$/, "").trim() || "リスト", items: maps ? items : [], other: maps ? other : other + items.length };
}
function savedJson(name, o) {
  if (!o || !Array.isArray(o.features)) return null;
  const items = [];
  o.features.forEach(f => {
    const p = f && f.properties || {}, l = p.location || p.Location || {};
    let u = String(p.google_maps_url || p["Google Maps URL"] || "").trim();
    const c = f && f.geometry && Array.isArray(f.geometry.coordinates) ? f.geometry.coordinates : [];
    const ll = P.latLng(c[1] + "," + c[0]);
    if (!P.isMap(u)) u = ll ? P.searchUrl(ll.join(",")) : "";
    const t = String(l.name || l["Business Name"] || p.Title || p.name || "").trim(), a = String(l.address || l.Address || "").trim();
    if (u || t) items.push({ t: t || a, u, n: [t ? a : "", String(p.Comment || "").trim()].filter(Boolean).join("\n"), tags: [] });
  });
  return { name: name.replace(/^.*[\\/]/, "").replace(/\.(geo)?json$/i, "").replace(/\s*\(\d+\)$/, "").trim() || "保存した場所", items, other: 0 };
}
/** 保存した場所を読む。返り値: { lists:[{ name, want, items:[{ t:題名, u:リンク, n:メモ, tags, k:鍵 }] }], notMap:地図ではないリストの数, timeline:タイムラインのファイルだった } */
P.readSaved = async files => {
  const lists = [];
  let notMap = 0, timeline = false;
  for (const e of await P.open(files)) {
    const nm = e.name.toLowerCase();
    if (e.zip && !/\.(csv|json|geojson)$/.test(nm)) continue;      // 全部入りの ZIP には、写真や動画も入っている
    if (/\.(html?|pdf|png|jpe?g|txt|ics|vcf)$/.test(nm)) continue;
    let got = null;
    const h = await headText(e, 4096);
    if (/^\s*[[{]/.test(h.replace(/^\uFEFF/, ""))) {
      if (isTimeline(await headText(e))) { timeline = true; continue; }
      if (e.size > 60e6) continue;
      try { got = savedJson(e.name, JSON.parse((await text(e)).replace(/^\uFEFF/, ""))); } catch (x) { if (x.nk) throw x; }
    } else if (e.size < 60e6) got = savedCsv(e.name, await text(e));
    if (!got) continue;
    if (!got.items.length) { if (got.other) notMap++; continue; }
    got.items.forEach(o => { o.k = P.key(o.u); });
    lists.push({ name: got.name, want: P.isWant(got.name), items: got.items });
  }
  return { lists, notMap, timeline };
};

/* ── タイムライン ──────────────────────────────
   Android の書き出しは、位置の生の記録も入っていて 100MB を超えることがある。丸ごと JSON.parse すると、スマホでは
   メモリが足りずに落ちる。少しずつ読み、並びの中の { … } を1つずつ切り出して、訪れた場所のものだけを解く。 */
P.scan = async (stream, size, want, onObj, onPart) => {
  const reader = stream.getReader(), dec = new TextDecoder();
  let depth = 0, base = 0, inStr = false, escd = false, list = false, on = false, parts = [], read = 0, seen = false, shown = performance.now();
  for (;;) {
    const { done, value } = await reader.read();
    const s = done ? dec.decode() : dec.decode(value, { stream: true });
    let from = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (inStr) {
        if (escd) escd = false;
        else if (c === 92) escd = true;
        else if (c === 34) inStr = false;
        continue;
      }
      if (c === 34) { inStr = true; if (!seen) throw err("タイムラインのファイルではないようです"); }
      else if (c === 123 || c === 91) {                 // { [
        if (!seen) { seen = true; base = c === 91 ? 1 : 2; list = c === 91; }
        else if (depth === 1 && base === 2) list = c === 91;
        if (c === 123 && depth === base && list) { on = true; from = i; parts = []; }
        depth++;
      } else if (c === 125 || c === 93) {               // } ]
        depth--;
        if (on && depth === base) {
          parts.push(s.slice(from, i + 1)); on = false;
          const t = parts.join(""); parts = [];
          if (want.test(t)) { let o = null; try { o = JSON.parse(t); } catch (e) {} if (o) onObj(o); }
        }
      } else if (!seen && c > 32 && c !== 0xfeff) throw err("タイムラインのファイルではないようです");
    }
    if (on) parts.push(s.slice(from));
    if (done) break;
    read += value.length;
    if (onPart && performance.now() - shown > 80) {            // 進み具合を描かせる
      onPart(size ? Math.min(1, read / size) : 0);
      await new Promise(r => setTimeout(r));
      shown = performance.now();
    }
  }
  if (!seen || depth || inStr) throw err("ファイルが途中で切れています。もう一度書き出してください");
};
const two = n => String(n).padStart(2, "0");
/** その場所での日付と時刻「2026-12-24 10:05」。off: その場所の時差（分）。無ければ、書いてある時差か、この端末の時刻で読む */
P.wall = (s, off) => {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(String(s || ""));
  const has = typeof off === "number" && isFinite(off);
  if (m && (!m[3] || !has && m[3] !== "Z")) return m[1] + " " + m[2];
  const t = m ? Date.parse(s) : /^\d{12,14}$/.test(String(s)) ? Number(s) : NaN;
  if (isNaN(t)) return "";
  if (has) return new Date(t + off * 60000).toISOString().slice(0, 16).replace("T", " ");
  const d = new Date(t);
  return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()) + " " + two(d.getHours()) + ":" + two(d.getMinutes());
};
function visitOf(o) {
  let a, b, c, ll, timeless = false;
  if (o.placeVisit) {
    const v = o.placeVisit, d = v.duration || {};
    c = v.location || {};
    a = P.wall(d.startTimestamp || d.startTimestampMs); b = P.wall(d.endTimestamp || d.endTimestampMs);
    ll = P.latLng(c.latitudeE7 / 1e7 + "," + c.longitudeE7 / 1e7);
  } else {
    const v = o.visit || {};
    c = v.topCandidate || {};
    a = P.wall(o.startTime, o.startTimeTimezoneUtcOffsetMinutes); b = P.wall(o.endTime, o.endTimeTimezoneUtcOffsetMinutes);
    const l = c.placeLocation;
    ll = P.latLng(l && typeof l === "object" ? l.latLng : l);
    timeless = v.isTimelessVisit === true || v.isTimelessVisit === "true";
  }
  const id = String(c.placeId || c.placeID || "");
  const k = P.keyOfId(id) || (id ? "p:" + id : llKey(ll, 4));
  if (!a || !k) return null;
  const v = { a, b: b && b > a ? b : a, p: k };
  if (timeless) v.x = 1;
  const pl = {}, ty = String(c.semanticType || "");
  if (id) pl.id = id;
  if (ll) { pl.la = ll[0]; pl.lo = ll[1]; }
  if (/home/i.test(ty)) pl.ty = "home"; else if (/work/i.test(ty)) pl.ty = "work";
  const n = String(c.name || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (n) pl.n = n;
  return { v, pl };
}
/** タイムラインを読む。返り値: { files:[{ from, to, visits }], places, count, saved:保存した場所のファイルだった } */
P.readTimeline = async (files, onPart) => {
  const got = { files: [], places: {}, count: 0, saved: false }, list = [];
  for (const e of await P.open(files)) {
    if (/\.csv$/i.test(e.name)) { got.saved = true; continue; }
    if (e.zip && !/\.json$/i.test(e.name)) continue;
    // 前の書き出しには、位置の生の記録（とても大きい）と、直した跡の記録も入っている。訪れた場所は無いので読まない
    if (!/\.json$/i.test(e.name) && /\.\w{1,5}$/.test(e.name) || /(^|\/)(records|settings|timeline edits)\.json$/i.test(e.name)) continue;
    list.push(e);
  }
  const total = list.reduce((n, e) => n + (e.size || 0), 0) || 1;
  let done = 0, bad = null;
  for (const e of list) {
    const f = { from: "", to: "", visits: [] }, seen = new Set();
    let geo = false;
    try {
      const h = await headText(e, 2048);
      if (/"FeatureCollection"/.test(h)) { got.saved = geo = true; }
      else await P.scan(await e.stream(), e.size, /"(visit|placeVisit)"/, o => {
        const r = visitOf(o);
        if (!r || seen.has(r.v.a + r.v.p)) return;
        seen.add(r.v.a + r.v.p);
        f.visits.push(r.v);
        if (!f.from || r.v.a < f.from) f.from = r.v.a;
        if (r.v.a > f.to) f.to = r.v.a;
        const p = got.places[r.v.p];
        got.places[r.v.p] = p ? { ...p, ...r.pl, ty: p.ty || r.pl.ty } : r.pl;
      }, onPart && (x => onPart((done + x * (e.size || 0)) / total)));
    } catch (x) { if (list.length === 1) throw x; bad = x; continue; }
    done += e.size || 0;
    if (!geo && f.visits.length) { got.files.push(f); got.count += f.visits.length; }
  }
  if (bad && !got.files.length) throw bad;
  return got;
};
/** 前に取り込んだ分に足す。新しいファイルにある期間は、丸ごと入れ替える（Google の側で直した場所が、前のまま残らないように） */
P.merge = (old, got) => {
  let visits = old && old.visits || [];
  got.files.forEach(f => { visits = visits.filter(v => v.a < f.from || v.a > f.to).concat(f.visits); });
  visits = visits.slice().sort((p, q) => p.a < q.a ? -1 : p.a > q.a ? 1 : 0);
  const all = { ...(old && old.places) }, places = {}, names = { ...(old && old.names) };
  Object.keys(got.places).forEach(k => { const g = got.places[k], o = all[k] || {}; all[k] = { ...o, ...g, ty: g.ty || o.ty, n: g.n || o.n }; });
  visits.forEach(v => { places[v.p] = places[v.p] || all[v.p] || {}; });
  return { v: 1, at: Date.now(), visits, places, names };
};
const nextDay = d => { const p = d.split("-").map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + 1)).toISOString().slice(0, 10); };
/** 日付 → その日にいた訪問（始まりの順） */
P.byDay = data => {
  const m = new Map();
  (data && data.visits || []).forEach(v => {
    const last = v.b.slice(0, 10);
    for (let d = v.a.slice(0, 10), n = 0; d <= last && n < 62; d = nextDay(d), n++) {
      if (n && d === last && v.b.slice(11) === "00:00") break;   // 0時ちょうどに出た日には入れない
      if (m.has(d)) m.get(d).push(v); else m.set(d, [v]);
    }
  });
  return m;
};
P.mapUrl = pl => {
  if (!pl) return "";
  const id = /^ChIJ[\w-]+$/.test(pl.id || "") ? pl.id : "", ll = typeof pl.la === "number" && typeof pl.lo === "number" ? pl.la + "," + pl.lo : "";
  if (!id && !ll) return "";
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(ll || id) + (id ? "&query_place_id=" + id : "");
};

/* ── 端末の中の置き場 ──────────────────────────
   MARK は「取り込んである」の印。無ければ置き場を開かない（使わない人の端末に、空の置き場を作らない）。
   変えるたびに書き換えるので、ほかのタブは storage の知らせで読み直せる。 */
P.MARK = "nk:timelineAt";
const DB = "nk-timeline", STORE = "kv";
const has = () => { try { return !!localStorage.getItem(P.MARK); } catch (e) { return false; } };
P.has = has;
const openDb = () => new Promise((ok, ng) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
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
const mark = v => { try { if (v) localStorage.setItem(P.MARK, v); else localStorage.removeItem(P.MARK); return true; } catch (e) { return false; } };
const stamp = () => Date.now() + "-" + Math.random().toString(36).slice(2, 7).padEnd(5, "0");   // 続けて保存しても、必ず前と違う値にする（同じ値だとほかのタブに伝わらない）
const FULL = "この端末に保存できませんでした。空き容量を確かめて、もう一度お試しください";
/** 取り込んだ記録 { visits:[{ a:着いた, b:出た, p:場所の鍵, x:時刻なし }], places:{ 鍵:{ id, la, lo, ty:'home'|'work', n } }, names:{ 鍵:{ n:付けた名前, h:出さない } } }。無ければ null */
P.load = async () => {
  if (!has()) return null;
  const o = await run("readonly", s => s.get("main"));
  return o && Array.isArray(o.visits) ? { ...o, places: o.places || {}, names: o.names || {} } : null;
};
P.save = async data => {
  // 印が書けないと、次に開いたときに記録が見えない。初めてのときは先に書いて、書けることを確かめる（v62）
  const first = !has();
  if (first && !mark(stamp())) throw err(FULL);
  try { await run("readwrite", s => s.put(data, "main")); }
  catch (e) { if (first) mark(""); throw err(FULL); }
  mark(stamp());
};
P.clear = async () => { await run("readwrite", s => s.clear()); mark(""); try { localStorage.removeItem(SKIP); } catch (e) {} };
/** 「まだ」に戻した場所を、同じ記録でまたすすめないための控え: メモの id → そのときの最後の記録（v62） */
const SKIP = "nk:placeSkip";
P.skips = () => { try { const o = JSON.parse(localStorage.getItem(SKIP) || "{}"); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; } };
P.setSkip = (id, at) => { const o = P.skips(); if (at) o[id] = at; else if (id in o) delete o[id]; else return; try { localStorage.setItem(SKIP, JSON.stringify(o)); } catch (e) {} };
/** 場所の名前。付けた名前 → 自宅・職場 → saved（気になり帳の題名） → ファイルにあった名前 → "" */
P.nameOf = (data, k, saved) => {
  const n = data.names[k], p = data.places[k] || {};
  return n && n.n || (p.ty === "home" ? "自宅" : p.ty === "work" ? "職場" : "") || saved && saved.get(k) || p.n || "";
};
window.NKPlaces = P;
})();
