/* ============================================================
   気になり帳「行きたい場所」と、日記帳「行った場所」（v61・v62）
     node .tools/test-fix-places61.mjs         … 全部（30秒ほど。節ごとに並べて動かす）
     node .tools/test-fix-places61.mjs u k2    … 名前に含む節だけ

   画面の中の「今日」は 2026-12-24（木）の正午に固定する。取り込むファイルは、ここで作った見本。
   u1 部品: 場所の番号・リンク・CSV・時刻      u2 部品: ZIP・タイムラインの3つの形・切れたファイル・大きいファイル
   k1 気になり帳: 取り込み（重複・タグ・取り消し・前に消した場所）   k2 一覧: 行った・行った日・足す・探す・タイムラインとの突き合わせ
   k3 2台（見本の Drive で同期）: 別々に取り込んでも1つ・「行った」が残る・消したものは戻らない    k4 違うファイル・スマホの幅
   d1 日記帳: その日に行った場所・名前を付ける・本文に入れる・まとめて書く   d2 記録の一覧・読み直し・全部消す・別のタブ・Drive へ送らない
   d3 ロック中・スマホの幅    s1 スマホの「共有」から
   u3 k5 k6 d4 s2 … 見直しで見つけた間違い（v62）
   ============================================================ */
process.env.TZ = "Asia/Tokyo";
import zlib from "node:zlib";
import { ROOT, startServer, launch, newDevice, collectErrors, makeChecker, sleep, waitFor } from "./lib/harness.mjs";
import { createFakeDrive } from "./lib/fake-drive.mjs";

const ONLY = process.argv.slice(2);
const checker = makeChecker("test-fix-places61");
const server = await startServer(process.env.PLACES_ROOT || ROOT);
const BASE = server.url;
const browser = await launch();
const T = "2026-12-24", NOON = Date.parse(T + "T12:00:00+09:00");
const AU = "https://www.googleapis.com/auth/", SCOPE = ["drive.file", "drive.appdata", "calendar.events"].map((x) => AU + x).join(" ");
const until = async (fn, ms = 8000) => { try { await waitFor(fn, { timeout: ms }); return true; } catch (e) { return false; } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ── 見本のファイル ─────────────────────────────── */
const file = (name, body, mimeType = "application/octet-stream") => ({ name, mimeType, buffer: Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body)) });
/** ZIP。store: 圧縮しない / dd: 大きさを後ろに書く形（Takeout はこの形のことがある） */
function zip(entries, { store = false, dd = true, z64 = false } = {}) {
  const parts = [], dir = []; let at = 0;
  for (const [name, body] of entries) {
    const n = Buffer.from(name), raw = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === "string" ? body : JSON.stringify(body)), c = store ? raw : zlib.deflateRawSync(raw), crc = zlib.crc32 ? zlib.crc32(raw) : 0;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x800 | (dd ? 8 : 0), 6); l.writeUInt16LE(store ? 0 : 8, 8);
    if (!dd) { l.writeUInt32LE(crc, 14); l.writeUInt32LE(c.length, 18); l.writeUInt32LE(raw.length, 22); }
    l.writeUInt16LE(n.length, 26);
    const x = z64 ? Buffer.alloc(28) : Buffer.alloc(0);
    if (z64) { x.writeUInt16LE(1, 0); x.writeUInt16LE(24, 2); x.writeBigUInt64LE(BigInt(raw.length), 4); x.writeBigUInt64LE(BigInt(c.length), 12); x.writeBigUInt64LE(BigInt(at), 20); }
    const d = Buffer.alloc(46); d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(0x800 | (dd ? 8 : 0), 8); d.writeUInt16LE(store ? 0 : 8, 10); d.writeUInt32LE(crc, 16);
    d.writeUInt32LE(z64 ? 0xffffffff : c.length, 20); d.writeUInt32LE(z64 ? 0xffffffff : raw.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt16LE(x.length, 30); d.writeUInt32LE(z64 ? 0xffffffff : at, 42);
    const t = dd ? Buffer.alloc(16) : Buffer.alloc(0);
    if (dd) { t.writeUInt32LE(0x08074b50, 0); t.writeUInt32LE(crc, 4); t.writeUInt32LE(c.length, 8); t.writeUInt32LE(raw.length, 12); }
    parts.push(l, n, c, t); dir.push(d, n, x); at += l.length + n.length + c.length + t.length;
  }
  const cd = Buffer.concat(dir), tail = [];
  if (z64) {
    const e = Buffer.alloc(56); e.writeUInt32LE(0x06064b50, 0); e.writeBigUInt64LE(44n, 4); e.writeBigUInt64LE(BigInt(entries.length), 24); e.writeBigUInt64LE(BigInt(entries.length), 32); e.writeBigUInt64LE(BigInt(cd.length), 40); e.writeBigUInt64LE(BigInt(at), 48);
    const q = Buffer.alloc(20); q.writeUInt32LE(0x07064b50, 0); q.writeBigUInt64LE(BigInt(at + cd.length), 8); q.writeUInt32LE(1, 16);
    tail.push(e, q);
  }
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(z64 ? 0xffff : entries.length, 8); e.writeUInt16LE(z64 ? 0xffff : entries.length, 10); e.writeUInt32LE(z64 ? 0xffffffff : cd.length, 12); e.writeUInt32LE(z64 ? 0xffffffff : at, 16);
  return Buffer.concat([...parts, cd, ...tail, e]);
}
/** 場所の番号（2つの数）から、保存した場所のリンクと、タイムラインの placeId を作る */
const A = 0x60188bbd9009ec09n;
const link = (cid, name) => `https://www.google.com/maps/place/${encodeURIComponent(name)}/data=!4m2!3m1!1s0x${A.toString(16)}:0x${cid.toString(16)}`;
const placeId = (cid) => { const b = Buffer.alloc(20); b[0] = 10; b[1] = 18; b[2] = 9; b.writeBigUInt64LE(A, 3); b[11] = 17; b.writeBigUInt64LE(cid, 12); return b.toString("base64url"); };
const TOWER = 0x481a93f0d2a409ddn, SUSHI = 0x3d4c1a2b9f00aa11n, CAFE = 0xf77c49ba34ed3811n, HOME = 0x1122334455667788n, SALON = 0x99aabbccddeeff01n, OFFICE = 0x0a0b0c0d0e0f1011n;
const WANT = "タイトル,メモ,URL,タグ,コメント\r\n,,,,\r\n"
  + `東京タワー,夜景がきれい,${link(TOWER, "東京タワー")},,\r\n`
  + `"寿司処 ""はま"", 本店","予約がいる\n2週間前から",${link(SUSHI, "寿司処")},,おすすめ\r\n`
  + "ドロップされたピン,,\"https://www.google.com/maps/search/35.6581,139.7017\",,\r\n";
const KYOTO = `京都で行く所\n\nTitle,Note,URL,Tags,Comment\n喫茶ソワレ,,${link(CAFE, "喫茶ソワレ")},"喫茶,雨の日",\n東京タワー,,${link(TOWER, "東京タワー")},,\n`;
const PICS = "Title,Note,URL,Comment\n猫の写真,,https://www.google.com/imgres?imgurl=x,\n記事,,https://example.com/a,\n";
const takeout = () => zip([["Takeout/保存済み/行ってみたい.csv", WANT], ["Takeout/保存済み/京都.csv", KYOTO], ["Takeout/保存済み/お気に入りの画像.csv", PICS], ["Takeout/archive_browser.html", "<html>"]]);

const D = (d, hm) => `${d}T${hm}:00.000+09:00`;
const droid = (a, b, cid, ty = "UNKNOWN", o = {}) => ({ startTime: a, endTime: b, startTimeTimezoneUtcOffsetMinutes: 540, endTimeTimezoneUtcOffsetMinutes: 540, visit: { hierarchyLevel: 0, probability: 0.8, topCandidate: { placeId: placeId(cid), semanticType: ty, probability: 0.6, placeLocation: { latLng: "35.6586°, 139.7454°" } }, ...o } });
const ANDROID = { semanticSegments: [
  { startTime: D(T, "08:00"), endTime: D(T, "10:00"), timelinePath: [{ point: "35.1°, 139.1°", time: D(T, "08:14") }] },
  droid(D("2026-12-23", "19:00"), D(T, "09:20"), HOME, "HOME"),
  droid(D(T, "10:05"), D(T, "11:20"), TOWER),
  droid(D(T, "13:00"), D(T, "14:10"), SALON),
  { startTime: D(T, "14:10"), endTime: D(T, "14:40"), activity: { start: { latLng: "35.1°, 139.1°" }, end: { latLng: "35.2°, 139.2°" }, topCandidate: { type: "IN_TRAIN" } } },
  droid(D(T, "22:30"), D("2026-12-25", "01:15"), SUSHI),
  droid(D("2026-12-10", "09:00"), D("2026-12-10", "18:00"), OFFICE, "INFERRED_WORK"),
  droid(D("2026-12-10", "19:00"), D("2026-12-10", "20:00"), SALON)
], rawSignals: [{ position: { LatLng: "35.1°, 139.1°", timestamp: D(T, "08:00"), source: "}{][\"\\" } }], userLocationProfile: { frequentPlaces: [{ placeId: placeId(HOME), placeLocation: "35.1°, 139.1°", label: "HOME" }] } };

const memo = (id, title, o = {}) => ({ id, title, body: "", category: "行きたい", tags: [], links: [], date: null, attachments: [], done: false, pinned: false, createdAt: 1, updatedAt: 2, ...o });
const notes = (memos, notebooks = []) => ({ "kininari:data:v2": { memos, notebooks }, "kininari:note:viewV45": "1" });
const entry = (date, content = "あ") => ({ id: "e" + date, date, title: "題", content, contentFormat: "html", tags: [], createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" });
const login = (exp = NOON + 3600e3) => ({ "shared:gd:cid": "test-client", "shared:gd:token": { token: "fake." + Buffer.from(SCOPE).toString("base64"), exp, scope: SCOPE } });

async function device(values = {}, { contextOptions = {}, drive = createFakeDrive(), now = NOON } = {}) {
  const ctx = await newDevice(browser, { drive, contextOptions: { viewport: { width: 1300, height: 900 }, timezoneId: "Asia/Tokyo", ...contextOptions } });
  ctx.drive = drive;
  ctx.setDefaultTimeout(8000);
  if (now) await ctx.clock.setFixedTime(now);
  await ctx.route(/\/__blank\.html$/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>blank</title>" }));
  const p = await ctx.newPage();
  await p.goto(BASE + "__blank.html");
  await p.evaluate((o) => { for (const k in o) localStorage.setItem(k, typeof o[k] === "string" ? o[k] : JSON.stringify(o[k])); }, values);
  await p.close();
  return ctx;
}
async function open(ctx, page, answer = () => true) {
  const p = await ctx.newPage();
  p.errs = collectErrors(p); p.asked = [];
  p.on("dialog", (d) => { p.asked.push(d.message()); (answer(d.message()) ? d.accept() : d.dismiss()).catch(() => {}); });
  await p.goto(BASE + page);
  if (page.startsWith("diary")) await p.waitForFunction(() => document.querySelector("#calendarDays .calendar-day") && window.NKPlaces);
  else if (page.startsWith("kininari")) await p.waitForSelector('button[aria-label="行きたい場所"]');
  return p;
}
const data = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("kininari:data:v2")));
const wish = async (p) => (await data(p)).memos.filter((m) => m.category === "行きたい");
const text = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.innerText.replace(/\s+/g, " ").trim()), sel);
const openList = async (p) => { await p.click('button[aria-label="行きたい場所"]'); await p.waitForSelector(".modal.pl"); };
const pick = async (p, f) => { await p.click(".pl-open"); await p.setInputFiles(".pl-imp input[type=file]", f); };
const btn = (p, t) => p.locator(".modal.pl button", { hasText: t }).first();
const day = async (p, ds) => { await p.evaluate((d) => goDay(d), ds); await sleep(120); };
const plan = (p) => p.evaluate(() => { const o = {}; document.querySelectorAll("#dayPlan .dp-g").forEach((g) => { o[g.querySelector(".dp-l").textContent] = [...g.querySelectorAll(".dp-i")].map((b) => b.textContent); }); return o; });
const loadTl = async (p, f) => { await p.evaluate(() => openPlaces()); await p.setInputFiles("#placesFile", f); await until(async () => (await p.textContent("#placesMsg")) !== ""); return p.textContent("#placesMsg"); };

const sections = [];
const section = (name, fn) => { if (!ONLY.length || ONLY.some((o) => name.startsWith(o))) sections.push([name, fn]); };

section("u1 部品: 場所の番号・リンク・CSV・時刻", async (ok) => {
  const ctx = await device(), p = await open(ctx, "diary.html");
  const r = await p.evaluate(({ l, id }) => {
    const P = NKPlaces, k = (u) => P.key(u);
    return {
      sydney: [P.keyOfId("ChIJN1t_tDeuEmsRUsoyG83frY4"), k("https://maps.google.com/?cid=10281119596374313554"), k("https://www.google.com/maps/place/?q=place_id:ChIJN1t_tDeuEmsRUsoyG83frY4")],
      pair: [k(l), P.keyOfId(id)],
      full: k("https://www.google.co.jp/maps/place/%E6%9D%B1%E4%BA%AC/@35.6,139.7,17z/data=!3m1!4b1!4m5!3m4!1s0x60188bbd9009ec09:0x481a93f0d2a409dd!8m2"),
      pin: k("https://www.google.com/maps/search/35.6581,139.7017"), short: [k("https://maps.app.goo.gl/AbC12?g_st=ac"), k("https://goo.gl/maps/Xy9")],
      none: [k("https://example.com/maps/place/x"), k("https://www.google.com/search?q=1,2"), k("javascript:alert(1)"), k(""), k("https://www.google.com/maps"), k("https://maps.google.com.evil.example/?cid=1"), P.keyOfId("GhIJQWDl0CIeQUARxks3icF8U8A"), P.keyOfId("!!")],
      map: ["https://maps.app.goo.gl/a", "https://www.google.co.jp/maps?q=x", "https://maps.google.co.jp/?q=x"].map(P.isMap), notMap: ["https://goo.gl/abc", "https://www.google.com/mapsx", "ftp://maps.google.com/"].map(P.isMap),
      csv: P.csv('\uFEFFa,"b,1","c""q"""\r\n"x\ny",,z'),
      wall: [P.wall("2026-12-24T10:05:00.000+09:00"), P.wall("2026-12-24T10:05:00.000+09:00", -300), P.wall("2026-12-24T01:05:00Z"), P.wall("1782000000000"), P.wall("きのう"), P.wall(undefined)],
      ll: [P.latLng("35.1°, 139.1°"), P.latLng("geo:35.1,-139.1"), P.latLng("0,0"), P.latLng("東京"), P.latLng("95,10")]
    };
  }, { l: link(CAFE, "喫茶"), id: placeId(CAFE) });
  ok(new Set(r.sydney).size === 1 && r.sydney[0] === "c:8eaddfcd1b32ca52", "placeId と cid が、同じ場所の番号になる（Google の公開の例）", r.sydney);
  ok(r.pair[0] === r.pair[1] && r.pair[0] === "c:" + CAFE.toString(16), "保存した場所のリンクと、タイムラインの placeId が同じ番号になる", r.pair);
  ok(r.full === "c:481a93f0d2a409dd", "アドレス欄の長いリンクも読める", r.full);
  ok(r.pin === "g:35.65810,139.70170" && same(r.short, ["s:AbC12", "s:Xy9"]), "ピンの緯度経度・短縮リンク", [r.pin, r.short]);
  ok(r.none.every((v) => v === ""), "場所ではないリンクは空", r.none);
  ok(r.map.every(Boolean) && !r.notMap.some(Boolean), "Googleマップのリンクかどうか", [r.map, r.notMap]);
  ok(same(r.csv, [["a", "b,1", 'c"q"'], ["x\ny", "", "z"]]), "CSV（引用符・改行・カンマ・BOM）", r.csv);
  ok(same(r.wall, ["2026-12-24 10:05", "2026-12-23 20:05", "2026-12-24 10:05", "2026-06-21 09:00", "", ""]), "時刻（その場所の時差・この端末の時刻）", r.wall);
  ok(same(r.ll, [[35.1, 139.1], [35.1, -139.1], null, null, null]), "緯度経度", r.ll);
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("u2 部品: ZIP・タイムラインの3つの形・大きいファイル", async (ok) => {
  const ctx = await device(), p = await open(ctx, "diary.html");
  const run = (kind, files) => p.evaluate(async ({ kind, files }) => {
    const fs = files.map((f) => new File([Uint8Array.from(atob(f.b), (c) => c.charCodeAt(0))], f.n));
    try { return await NKPlaces[kind](fs); } catch (e) { return { err: NKPlaces.message(e) }; }
  }, { kind, files: files.map((f) => ({ n: f.name, b: f.buffer.toString("base64") })) });
  for (const [label, o] of [["ふつう", { dd: false }], ["大きさを後ろに書く形", {}], ["圧縮なし", { store: true }], ["ZIP64", { z64: true }]]) {
    const r = await run("readSaved", [file("a.zip", zip([["Takeout/保存済み/行ってみたい.csv", WANT], ["x/", ""], ["Takeout/保存済み/京都.csv", KYOTO]], o))]);
    ok(!r.err && same(r.lists.map((l) => [l.name, l.want, l.items.length]), [["行ってみたい", true, 3], ["京都", false, 2]]), "ZIP: " + label, r.err || r.lists);
  }
  const s = await run("readSaved", [file("t.zip", takeout())]);
  ok(s.lists.length === 2 && s.notMap === 1, "地図ではないリストは除く", [s.lists.length, s.notMap]);
  ok(same(s.lists[0].items[1], { t: '寿司処 "はま", 本店', u: link(SUSHI, "寿司処"), n: "予約がいる\n2週間前から\nおすすめ", tags: [], k: "c:" + SUSHI.toString(16) }), "題名・メモ・コメント", s.lists[0].items[1]);
  ok(same(s.lists[1].items[0].tags, ["喫茶", "雨の日"]), "説明の行が上にあるリストと、タグ", s.lists[1].items[0]);
  const sj = Buffer.from([0x83, 0x5e, 0x83, 0x43, 0x83, 0x67, 0x83, 0x8b]);   // 「タイトル」（Shift_JIS）
  const x = await run("readSaved", [file("Want to go (1).csv", Buffer.concat([sj, Buffer.from(",URL\r\n"), sj, Buffer.from(",https://maps.google.com/?cid=5\r\n")]))]);
  ok(x.lists && x.lists[0].name === "Want to go" && x.lists[0].want && x.lists[0].items[0].t === "タイトル", "Excel で保存し直した CSV（Shift_JIS）", x);
  const star = await run("readSaved", [file("保存した場所.json", { type: "FeatureCollection", features: [
    { geometry: { coordinates: [139.7, 35.6] }, properties: { google_maps_url: "http://maps.google.com/?cid=123", location: { name: "スター", address: "東京都港区" } } },
    { geometry: { coordinates: [135.7, 35.0] }, properties: { Title: "旧い形", "Google Maps URL": "http://maps.google.com/?q=35.0,135.7&ftid=0x1:0xabc", Location: { Address: "京都" } } },
    { geometry: { coordinates: [0, 0] }, properties: {} }] })]);
  ok(same(star.lists[0].items.map((i) => [i.t, i.k, i.n]), [["スター", "c:7b", "東京都港区"], ["旧い形", "c:abc", "京都"]]), "スター付きの場所（JSON）", star.lists);

  const a = await run("readTimeline", [file("Timeline.json", ANDROID)]);
  ok(a.count === 6 && a.files[0].from === "2026-12-10 09:00" && a.files[0].to === T + " 22:30", "Android の形（訪れた場所だけ）", [a.count, a.files && a.files[0].from, a.files && a.files[0].to]);
  ok(a.places["c:" + HOME.toString(16)].ty === "home" && a.places["c:" + OFFICE.toString(16)].ty === "work", "自宅・職場の印", a.places);
  const ios = await run("readTimeline", [file("location-history.json", [
    { endTime: "2026-12-24T17:04:26.999+09:00", startTime: "2026-12-24T15:48:56.000+09:00", visit: { hierarchyLevel: "0", topCandidate: { probability: "0.78", semanticType: "Unknown", placeID: placeId(CAFE), placeLocation: "geo:35.1,139.1" }, probability: "0.71" } },
    { endTime: "2026-12-24T22:00:00.000Z", startTime: "2026-12-24T20:00:00.000Z", timelinePath: [{ point: "geo:27.7,-97.3", durationMinutesOffsetFromStartTime: "49" }] },
    { endTime: "2026-12-25T07:00:00.000+09:00", startTime: "2026-12-24T18:00:00.000+09:00", visit: { topCandidate: { semanticType: "Inferred Home", placeID: placeId(HOME), placeLocation: "geo:35.2,139.2" } } }])]);
  ok(ios.count === 2 && same(ios.files[0].visits[0], { a: T + " 15:48", b: T + " 17:04", p: "c:" + CAFE.toString(16) }) && ios.places["c:" + HOME.toString(16)].ty === "home", "iPhone の形", ios);
  const old = { timelineObjects: [{ activitySegment: { duration: { startTimestamp: "2020-01-05T00:00:00Z" } } },
    { placeVisit: { location: { latitudeE7: 356586000, longitudeE7: 1397454000, placeId: placeId(TOWER), name: "東京タワー", address: "港区", semanticType: "TYPE_UNKNOWN" }, duration: { startTimestamp: "2020-01-05T01:00:00Z", endTimestamp: "2020-01-05T02:30:00.123Z" }, childVisits: [{ location: { placeId: "x" }, duration: {} }] } }] };
  const z = await run("readTimeline", [file("takeout.zip", zip([["Takeout/ロケーション履歴/Semantic Location History/2020/2020_JANUARY.json", old], ["Takeout/ロケーション履歴/Records.json", "{\"locations\":[" ], ["Takeout/保存済み/行ってみたい.csv", WANT]]))]);
  ok(z.count === 1 && z.files[0].visits[0].a === "2020-01-05 10:00" && z.places["c:" + TOWER.toString(16)].n === "東京タワー", "前の書き出し（Takeout）の形。店の名前も入る", z);

  const cut = await run("readTimeline", [file("Timeline.json", JSON.stringify(ANDROID).slice(0, 900))]);
  ok(/途中で切れています/.test(cut.err || ""), "途中で切れたファイル", cut);
  const bad = await run("readTimeline", [file("a.json", "これは違う")]);
  ok(/タイムラインのファイルではない/.test(bad.err || ""), "違うファイル", bad);
  const badZip = await run("readTimeline", [file("a.zip", takeout().subarray(0, 400))]);
  ok(/ZIP が途中で切れています/.test(badZip.err || ""), "切れた ZIP", badZip);
  // 位置の生の記録で大きくなったファイル（約40MB）。画面の中で作って読ませる
  const big = await p.evaluate(async (v) => {
    const sig = JSON.stringify({ position: { LatLng: "35.1°, 139.1°", accuracyMeters: 13, altitudeMeters: 58.3, source: "WIFI", timestamp: "2026-12-24T08:00:00.000+09:00", speedMetersPerSecond: 0 } });
    const chunk = Array(10000).fill(sig).join(",\n"), visits = Array.from({ length: 3000 }, (_, i) => { const d = new Date(Date.UTC(2018, 0, 1 + i)).toISOString().slice(0, 10); return JSON.stringify({ ...v, startTime: d + "T10:00:00.000+09:00", endTime: d + "T11:00:00.000+09:00" }); }).join(",");
    const f = new File(['{"semanticSegments":[', visits, '],"rawSignals":[', ...Array(24).fill(0).map((_, i) => (i ? "," : "") + chunk), "]}"], "Timeline.json");
    const t = performance.now(), parts = [], r = await NKPlaces.readTimeline([f], (x) => parts.push(x));
    return { mb: f.size / 1e6, ms: performance.now() - t, n: r.count, parts: parts.length, last: parts[parts.length - 1] };
  }, ANDROID.semanticSegments[2]);
  ok(big.mb > 35 && big.n === 3000 && big.ms < 15000 && big.last <= 1, "大きいファイルも読める", big);
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("k1 気になり帳: 取り込み", async (ok) => {
  const ctx = await device(notes([memo("m1", "喫茶 ソワレ"), memo("m2", "東京のタワー", { links: [link(TOWER, "東京タワー")] }), memo("m3", "ふつうのメモ", { category: "メモ" })]));
  const p = await open(ctx, "kininari.html");
  await openList(p);
  ok(same(await text(p, ".pl-t"), ["喫茶 ソワレ", "東京のタワー"]), "分類が「行きたい」のメモが並ぶ", await text(p, ".pl-t"));
  await pick(p, file("takeout-20261224.zip", takeout(), "application/zip"));
  await p.waitForSelector(".pl-plan");
  ok(same(await p.$$eval(".pl-list input", (e) => e.map((x) => x.checked)), [true, false]), "「行ってみたい」だけにチェックが入っている");
  ok(/新しい場所 2・もうある場所 1/.test(await p.textContent(".pl-plan")), "もうある場所（リンクが同じ）は数えない", await p.textContent(".pl-plan"));
  await p.locator(".pl-list", { hasText: "京都" }).locator("input").check();
  ok(/新しい場所 2・もうある場所 2/.test(await p.textContent(".pl-plan")), "題名が同じもの（空白の違い）も、もうある", await p.textContent(".pl-plan"));
  ok((await wish(p)).length === 2, "押すまでは足さない");
  await btn(p, "2か所を取り込む").click();
  await until(async () => (await wish(p)).length === 4);
  let d = await data(p);
  const sushi = d.memos.find((m) => /寿司処/.test(m.title)), folder = d.notebooks.find((f) => f.name === "行きたい場所");
  ok(folder && sushi.notebookId === folder.id && sushi.category === "行きたい" && !sushi.done, "フォルダ「行きたい場所」に入る", [folder, sushi]);
  ok(same(sushi.links, [link(SUSHI, "寿司処")]) && /予約がいる<br>2週間前から<br>おすすめ/.test(sushi.body), "リンクとメモの文", sushi);
  ok(sushi.id === "gp-c_" + SUSHI.toString(16) && sushi.updatedAt === 1, "id は場所の番号から決まる", [sushi.id, sushi.updatedAt]);
  ok(same(d.memos.find((m) => m.id === "m1").links, [link(CAFE, "喫茶ソワレ")]), "題名で見つけたメモには、地図のリンクを足す", d.memos.find((m) => m.id === "m1"));
  ok(d.memos.find((m) => m.id === "m2").title === "東京のタワー" && d.memos.length === 5, "もうある場所の題名は変えない", d.memos.length);
  ok(same(await text(p, ".pl-t"), ["寿司処 \"はま\", 本店", "ドロップされたピン", "喫茶 ソワレ", "東京のタワー"]), "ファイルの順に並ぶ", await text(p, ".pl-t"));
  // もう一度
  await pick(p, file("a.zip", takeout())); await p.waitForSelector(".pl-plan");
  await p.locator(".pl-list", { hasText: "京都" }).locator("input").check();
  ok(/新しい場所 0・もうある場所 4/.test(await p.textContent(".pl-plan")) && await btn(p, "新しい場所はありません").isDisabled(), "もう一度取り込んでも増えない", await p.textContent(".pl-plan"));
  await btn(p, "やめる").click();
  // 取り消す
  await p.locator(".toast button", { hasText: "取り消す" }).click();
  await until(async () => (await wish(p)).length === 2);
  d = await data(p);
  ok(d.memos.length === 3 && d.notebooks.length === 0, "取り消すと、作ったフォルダごと元に戻る", [d.memos.length, d.notebooks]);
  // 前に消した場所
  await pick(p, file("行ってみたい.csv", WANT, "text/csv")); await p.waitForSelector(".pl-plan");
  ok(/新しい場所 0/.test(await p.textContent(".pl-plan")) && (await text(p, ".pl-list")).some((t) => /前に消した 2か所も入れる/.test(t)), "前に消した場所は、勝手に戻さない（CSV を直接選んでも読める）", await text(p, ".pl-list"));
  await p.locator(".pl-list", { hasText: "前に消した" }).locator("input").check();
  await btn(p, "2か所を取り込む").click();
  await until(async () => (await wish(p)).length === 4);
  ok(await p.evaluate(() => !JSON.parse(localStorage.getItem("kininari:deleted:v1") || "[]").some((t) => /^gp-/.test(t.id))), "選べば戻せて、消した記録も片付く");
  // 別のリストだけを、タグ付きで
  await p.evaluate(() => { const o = JSON.parse(localStorage.getItem("kininari:data:v2")); o.memos = o.memos.filter((m) => m.id !== "m1" && m.id !== "m2"); o.notebooks[0].name = "旅先"; localStorage.setItem("kininari:data:v2", JSON.stringify(o)); });
  await p.reload(); await p.waitForSelector('button[aria-label="行きたい場所"]'); await openList(p);
  await pick(p, file("京都.csv", KYOTO)); await p.waitForSelector(".pl-plan");
  await btn(p, "2か所を取り込む").click(); await until(async () => (await wish(p)).length === 4);
  const cafe = (await wish(p)).find((m) => m.title === "喫茶ソワレ");
  ok(same(cafe.tags, ["京都", "喫茶", "雨の日"]), "リストの名前とタグが付く", cafe.tags);
  const nb = (await data(p)).notebooks;
  ok(nb.length === 1 && nb[0].name === "旅先" && cafe.notebookId === nb[0].id, "フォルダの名前を変えてあっても、同じフォルダに入る", nb);
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("k2 気になり帳: 一覧", async (ok) => {
  const many = Array.from({ length: 70 }, (_, i) => memo("x" + i, "場所" + i, { createdAt: 1000 - i }));
  const ctx = await device(notes([memo("t", "東京タワー", { links: [link(TOWER, "東京タワー")], createdAt: 5000 }), memo("s", "寿司", { links: [link(SUSHI, "寿司")], createdAt: 4000, tags: ["夜"], body: "<div>予約がいる</div>" }),
    memo("p", "予定あり", { date: "2026-12-30", time: "10:00" }), memo("o", "前に行った", { done: true }), memo("bad", "あぶないリンク", { links: ["javascript:alert(1)"], createdAt: 3999 }), ...many]));
  const p = await open(ctx, "kininari.html");
  await openList(p);
  ok(same((await text(p, ".pl-t")).slice(0, 4), ["予定あり", "東京タワー", "寿司", "あぶないリンク"]), "予定のあるものが先、あとは新しい順", (await text(p, ".pl-t")).slice(0, 4));
  ok(same(await text(p, ".pl-tabs button"), ["まだ74", "行った1"]) || same(await text(p, ".pl-tabs button"), ["まだ 74", "行った 1"]), "件数", await text(p, ".pl-tabs button"));
  ok((await text(p, ".pl-item")).length === 60, "多いときは60か所まで"); await btn(p, "ほか14か所を見る").click(); ok((await text(p, ".pl-item")).length === 74, "続きを見る");
  const href = await p.$$eval(".pl-map", (e) => e.map((a) => a.getAttribute("href")));
  ok(href[1] === link(TOWER, "東京タワー") && href[3] === "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent("あぶないリンク"), "地図のリンク（無ければ題名で探す）", href.slice(0, 4));
  await p.fill(".pl-find input", "予約 すし"); ok((await text(p, ".pl-t")).length === 0, "検索（全部の言葉に合うもの）");
  await p.fill(".pl-find input", "寿司 予約"); ok(same(await text(p, ".pl-t"), ["寿司"]), "メモの文でも探せる", await text(p, ".pl-t"));
  await p.fill(".pl-find input", ""); await p.selectOption(".pl-find select", "夜"); ok(same(await text(p, ".pl-t"), ["寿司"]), "タグで絞る"); await p.selectOption(".pl-find select", "");
  // 行った
  await p.click('input[aria-label="「東京タワー」に行った"]');
  ok(await until(async () => { const m = (await wish(p)).find((x) => x.id === "t"); return m.done && m.doneAt >= NOON && m.updatedAt >= NOON; }), "チェックで「行った」になり、日時が付く", (await wish(p)).find((x) => x.id === "t"));
  await p.locator(".pl-tabs button", { hasText: "行った" }).click();
  ok(same(await text(p, ".pl-t"), ["東京タワー", "前に行った"]), "行った順に並ぶ", await text(p, ".pl-t"));
  ok(same(await p.$$eval(".pl-day input", (e) => e.map((x) => x.value)), [T, ""]), "行った日が出る（記録のないものは空）");
  await p.fill(".pl-item:first-child .pl-day input", "2026-11-03");
  ok(await until(async () => (await wish(p)).find((x) => x.id === "t").doneAt === Date.parse("2026-11-03T12:00:00+09:00")), "行った日を直せる", (await wish(p)).find((x) => x.id === "t").doneAt);
  await p.fill(".pl-item:first-child .pl-day input", "2027-01-05"); await sleep(150);
  ok((await wish(p)).find((x) => x.id === "t").doneAt === Date.parse("2026-11-03T12:00:00+09:00"), "先の日にはできない");
  await p.click('input[aria-label="「東京タワー」に行った"]');
  ok(await until(async () => { const m = (await wish(p)).find((x) => x.id === "t"); return !m.done && !("doneAt" in m); }), "「まだ」に戻せる");
  // 足す
  await p.locator(".pl-tabs button", { hasText: "まだ" }).click();
  await p.fill(".pl-add input", "箱根 https://maps.app.goo.gl/Hako1"); await p.keyboard.press("Enter");
  ok(await until(async () => (await wish(p)).some((m) => m.title === "箱根" && m.links[0] === "https://maps.app.goo.gl/Hako1" && m.updatedAt >= NOON)), "名前とリンクで足せる", (await wish(p))[0]);
  await p.fill(".pl-add input", link(CAFE, "喫茶ソワレ")); await btn(p, "足す").click();
  ok(await until(async () => (await wish(p)).some((m) => m.title === "喫茶ソワレ")), "長いリンクだけなら、リンクの中の名前を使う");
  const n = (await wish(p)).length;
  await p.fill(".pl-add input", "箱根"); await p.keyboard.press("Enter"); await sleep(150);
  ok((await wish(p)).length === n && /もう一覧にあります/.test((await text(p, ".toast")).join()), "同じ場所は足さない", await text(p, ".toast"));
  await p.evaluate(() => { const i = document.querySelector(".pl-add input"), dt = new DataTransfer(); dt.setData("text/plain", "草津温泉\n群馬県草津町\nhttps://maps.app.goo.gl/Kusatsu"); i.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); });
  ok(await until(async () => (await wish(p)).some((m) => m.title === "草津温泉" && /群馬県草津町/.test(m.body))), "共有の文を貼ると、名前と住所を分けて足す", (await wish(p))[0]);
  await p.locator(".pl-t", { hasText: "草津温泉" }).click();
  ok(await until(async () => await p.isVisible(".nv-ov") && !(await p.isVisible(".modal.pl"))), "題名を押すと、メモが開く");
  ok(p.errs.length === 0, "エラーなし", p.errs);
  // タイムラインとの突き合わせ
  const d = await open(ctx, "diary.html"); const say = await loadTl(d, file("Timeline.json", ANDROID));
  ok(/6回分の記録を読み込みました/.test(say) && /行きたい場所のうち 2か所に、行った記録があります/.test(say), "日記帳で読み込むと、行きたい場所に行った記録があると分かる", say);
  const q = await open(ctx, "kininari.html"); await openList(q);
  ok(await until(async () => (await text(q, ".pl-banner")).some((t) => /2か所あります/.test(t))), "気になり帳にも出る", await text(q, ".pl-banner"));
  ok(same(await text(q, ".pl-seen"), ["12/24 の記録あり → 行った", "12/24 の記録あり → 行った"]), "行った日も出る", await text(q, ".pl-seen"));
  await btn(q, "まとめて「行った」にする").click();
  ok(await until(async () => { const m = await wish(q), g = (id) => m.find((x) => x.id === id); return g("t").doneAt === Date.parse(T + "T10:05:00+09:00") && g("s").doneAt === Date.parse(T + "T22:30:00+09:00"); }), "まとめて「行った」にすると、その日時になる", (await wish(q)).filter((m) => m.doneAt));
  ok(!(await q.$(".pl-banner")), "終わったら、知らせは消える");
  ok(q.errs.length === 0, "エラーなし", q.errs);
  await ctx.close();
});

section("k3 2台で別々に取り込む（見本の Drive で同期）", async (ok) => {
  const drive = createFakeDrive(), base = { ...login(Date.now() + 3600e3), "kininari:gd:linked": "1", "kininari:data:v2": { memos: [], notebooks: [] }, "kininari:note:viewV45": "1" };
  const a = await device({ ...base, "shared:nksync:auto": "0" }, { drive, now: 0 }), b = await device({ ...base, "shared:nksync:auto": "0" }, { drive, now: 0 });
  const pa = await open(a, "kininari.html"), pb = await open(b, "kininari.html");
  const auto = (p, v) => p.evaluate((x) => { const old = localStorage.getItem("shared:nksync:auto"); localStorage.setItem("shared:nksync:auto", x); window.dispatchEvent(new StorageEvent("storage", { key: "shared:nksync:auto", oldValue: old, newValue: x, storageArea: localStorage })); }, v);
  const cloud = () => { const f = drive.byName("kininari-data.json")[0]; return f ? drive.json(f.id) : { memos: [], notebooks: [] }; };
  const imp = async (p) => { await openList(p); await pick(p, file("行ってみたい.csv", WANT)); await p.waitForSelector(".pl-plan"); await btn(p, "3か所を取り込む").click(); await until(async () => (await wish(p)).length === 3); };
  const sushi = "gp-c_" + SUSHI.toString(16), tower = "gp-c_" + TOWER.toString(16);
  // つなぐ前に2台とも取り込む。a は東京タワーに行ったあと送る。b が取り込むのは、a が「行った」にしたあと（取り込んだ時刻は b の方が新しい）
  await imp(pa);
  await pa.click('input[aria-label="「東京タワー」に行った"]'); await until(async () => (await wish(pa)).some((m) => m.done));
  await sleep(20); await imp(pb);
  await auto(pa, "1");
  ok(await until(() => cloud().memos.some((m) => m.id === tower && m.done), 15000), "取り込んだ場所と「行った」を Drive へ送る", cloud().memos.map((m) => [m.id, m.done]));
  await auto(pb, "1");
  ok(await until(async () => (await wish(pb)).some((m) => m.id === tower && m.done), 15000), "あとからつないだ端末にも「行った」が届く（取り込んだだけの方が勝たない）", (await wish(pb)).map((m) => [m.id, m.done]));
  await sleep(300);
  const d = await data(pb);
  ok(d.memos.length === 3 && d.notebooks.filter((f) => f.name === "行きたい場所").length === 1 && d.memos.every((m) => m.notebookId === d.notebooks[0].id), "同じ場所もフォルダも二重にならない", [d.memos.map((m) => m.id), d.notebooks.map((f) => [f.id, f.name])]);
  // b で寿司を消すと a からも消え、a でもう一度取り込んでも戻らない
  await pb.locator(".pl-t", { hasText: "寿司処" }).click(); await pb.click(".nv-ov .np-more");
  await pb.click('.np-menu button:has-text("削除")');
  ok(await until(() => cloud().memos.length === 2, 15000), "消したことを Drive へ送る", [cloud().memos.map((m) => m.id), cloud().deleted]);
  await pa.reload(); await pa.waitForSelector('button[aria-label="行きたい場所"]');
  ok(await until(async () => (await wish(pa)).length === 2, 15000), "ほかの端末で消した場所は、こちらからも消える", (await wish(pa)).map((m) => m.id));
  await openList(pa); await pick(pa, file("行ってみたい.csv", WANT)); await pa.waitForSelector(".pl-plan");
  ok(/新しい場所 0・もうある場所 2/.test(await pa.textContent(".pl-plan")), "ほかの端末で消した場所も「前に消した」になる", await pa.textContent(".pl-plan"));
  ok(pa.errs.length + pb.errs.length === 0, "エラーなし", [pa.errs, pb.errs]);
  await a.close(); await b.close();
});

section("k4 違うファイル・スマホの幅", async (ok) => {
  const ctx = await device(notes([memo("t", "とても長い名前の場所".repeat(6), { links: [link(TOWER, "東京タワー")], tags: ["とても長いタグの名前です", "夜"], body: "<div>" + "長いメモ".repeat(30) + "</div>" }), memo("d", "行った場所", { done: true, doneAt: NOON }), ...Array.from({ length: 9 }, (_, i) => memo("x" + i, "場所" + i))]), { contextOptions: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true } });
  const p = await open(ctx, "kininari.html");
  const wide = () => p.evaluate(() => [document.documentElement.scrollWidth, innerWidth, [...document.querySelectorAll(".modal.pl *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); }).length]);
  const head = await p.evaluate(() => { const r = [...document.querySelectorAll(".head-right > *")].map((e) => e.getBoundingClientRect()).filter((x) => x.width); return [Math.max(...r.map((x) => x.right)), innerWidth, document.documentElement.scrollWidth]; });
  ok(head[0] <= head[1] && head[2] <= head[1], "見出しのボタンが、せまい画面からはみ出さない", head);
  await openList(p);
  let w = await wide(); ok(w[0] <= w[1] && w[2] === 0, "一覧が横にはみ出さない", w);
  await pick(p, file("Timeline.json", ANDROID)); await p.waitForSelector(".pl-imp .err");
  ok(/これはタイムラインのファイルです/.test(await p.textContent(".pl-imp .err")), "タイムラインを選んだら、日記帳で読み込むよう案内する");
  await p.setInputFiles(".pl-imp input[type=file]", file("画像.csv", PICS)); await until(async () => /場所はありませんでした/.test(await p.textContent(".pl-imp .err")));
  ok(/場所はありませんでした/.test(await p.textContent(".pl-imp .err")), "地図の場所が無いファイル", await p.textContent(".pl-imp .err"));
  await p.setInputFiles(".pl-imp input[type=file]", file("x.bin", Buffer.from([1, 2, 3]))); await until(async () => /見つかりませんでした/.test(await p.textContent(".pl-imp .err")));
  ok(/見つかりませんでした/.test(await p.textContent(".pl-imp .err")), "関係ないファイル");
  await p.setInputFiles(".pl-imp input[type=file]", file("t.zip", takeout())); await p.waitForSelector(".pl-plan");
  w = await wide(); ok(w[0] <= w[1] && w[2] === 0, "取り込みの画面も横にはみ出さない", w);
  await btn(p, "やめる").click(); await p.locator(".pl-tabs button", { hasText: "行った" }).click();
  w = await wide(); ok(w[0] <= w[1] && w[2] === 0, "行った日の欄も横にはみ出さない", w);
  await p.keyboard.press("Escape"); ok(await until(async () => !(await p.$(".modal.pl"))), "Esc で閉じる");
  // 分類で絞ったときの入口
  await p.evaluate(() => localStorage.setItem("kininari:note:view", '"card"')); await p.reload(); await p.waitForSelector(".filters .f");
  await p.locator(".filters .f", { hasText: "行きたい" }).click(); await p.click(".pl-link"); ok(await p.isVisible(".modal.pl"), "分類「行きたい」で絞ると、一覧への入口が出る");
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("d1 日記帳: その日に行った場所", async (ok) => {
  const ctx = await device({ ...notes([memo("s", "寿司処はま", { links: [link(SUSHI, "寿司")] }), memo("t", "東京タワー", { links: [link(TOWER, "東京タワー")], done: true, doneAt: Date.parse(T + "T21:00:00+09:00") })]), diaryEntries: [entry(T)] });
  const p = await open(ctx, "diary.html");
  await day(p, T);
  ok(!("行った場所" in await plan(p)), "取り込む前は出ない", await plan(p));
  ok(await p.evaluate(async () => !(await indexedDB.databases()).some((d) => d.name === "nk-timeline")), "取り込むまで、置き場を作らない");
  await loadTl(p, file("Timeline.json", ANDROID)); await p.evaluate(() => closeModal("placesModal"));
  let g = await plan(p);
  ok(same(g["行った場所"], ["📍 13:00〜14:10 名前のない場所 ✎", "📍 22:30〜 寿司処はま"]), "行った場所と時刻。自宅は出さず、気になり帳の題名を名前にする", g);
  ok(same(g["終えたこと"], ["✓ 10:05〜11:20 東京タワー"]), "同じ日に「行った」にした場所は、1行にまとめる", g["終えたこと"]);
  await day(p, "2026-12-25"); g = await plan(p);
  ok(same(g["行った場所"], ["📍 〜1:15 寿司処はま"]), "日をまたいだ場所は、次の日にも出る（日記の無い日でも出る）", g);
  await day(p, "2026-12-10"); g = await plan(p);
  ok(same(g["行った場所"], ["📍 9:00〜18:00 職場", "📍 19:00〜20:00 名前のない場所 ✎"]), "職場", g);
  const mid = await p.evaluate((h) => { const v = { a: "2026-12-01 21:00", b: "2026-12-02 00:00", p: h }, m = NKPlaces.byDay({ visits: [v] }); return [[...m.keys()], tlClock(v, "2026-12-01")]; }, "c:1");
  ok(same(mid, [["2026-12-01"], "21:00〜24:00"]), "ちょうど0時に出た場所は、次の日には出さない", mid);
  // 名前を付ける
  await day(p, T);
  await p.click(".dp-i.ask");
  ok(/12月24日 13:00〜14:10（この場所の記録は全部で2回）/.test(await p.textContent("#placeNameInfo")), "名前を付ける画面に、日時と回数が出る", await p.textContent("#placeNameInfo"));
  const href = await p.getAttribute("#placeNameMap", "href");
  ok(href === `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("35.6586,139.7454")}&query_place_id=${placeId(SALON)}`, "地図でその場所を開ける", href);
  await p.fill("#placeNameInput", "  いつもの 美容室 "); await p.keyboard.press("Enter");
  ok(await until(async () => (await plan(p))["行った場所"][0] === "📍 13:00〜14:10 いつもの 美容室"), "名前が出る", await plan(p));
  await day(p, "2026-12-10"); ok((await plan(p))["行った場所"][1] === "📍 19:00〜20:00 いつもの 美容室", "前に行った日にも、同じ名前が出る");
  // 本文に入れる
  await day(p, T);
  await p.locator(".dp-i", { hasText: "美容室" }).click();
  const body = () => p.evaluate(() => document.querySelector("#editorSection [contenteditable]").innerText);
  ok(/📍 13:00〜14:10 いつもの 美容室/.test(await body()), "押すと本文に入る", await body());
  // 出さない
  await p.evaluate(() => openPlaceName("c:" + "3d4c1a2b9f00aa11", "2026-12-24")); await p.check("#placeNameHide"); await p.click("#placeNameModal .btn-primary");
  ok(await until(async () => same((await plan(p))["行った場所"], ["📍 13:00〜14:10 いつもの 美容室"])), "「出さない」にした場所は出ない", await plan(p));
  await p.reload(); await p.waitForFunction(() => window.NKPlaces && document.querySelector("#calendarDays .calendar-day")); await day(p, T);
  ok(await until(async () => same((await plan(p))["行った場所"], ["📍 13:00〜14:10 いつもの 美容室"])), "開き直しても残っている", await plan(p));
  // まとめて書く（名前のない場所は入れない）
  await p.evaluate(() => tlRename("c:99aabbccddeeff01", "", false)); await day(p, "2026-12-10");
  await p.click(".dp-all"); await sleep(300);
  const t = await body(); ok(/📍 9:00〜18:00 職場/.test(t) && !/名前のない場所/.test(t), "まとめて書くときは、名前のない場所を入れない", t);
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("d2 日記帳: 記録の一覧", async (ok) => {
  const ctx = await device({ ...login(), "diary:gcalOff": "1", ...notes([]), diaryEntries: [entry(T)] });
  const p = await open(ctx, "diary.html"), other = await open(ctx, "diary.html"); await day(other, T);
  await p.click("text=📍 行った場所の記録");
  ok(await p.isVisible("#placesHow p") && !(await p.isVisible("#placesHave")) && !(await p.isVisible("#placesClear")), "記録が無ければ、書き出し方が開いている");
  await loadTl(p, file("Timeline.json", ANDROID));
  ok(/2026\/12\/10 〜 2026\/12\/24・5か所・6回/.test(await p.textContent("#placesSum")), "期間と件数", await p.textContent("#placesSum"));
  ok(same(await text(p, ".pc-i summary"), ["名前のない場所 1回・2026/12/24", "名前のない場所 2回・2026/12/24", "名前のない場所 1回・2026/12/24", "自宅日記には出しません 1回・2026/12/23", "職場 1回・2026/12/10"]), "最近行った順", await text(p, ".pc-i summary"));
  await p.selectOption("#placesSort", "count"); ok((await text(p, ".pc-i summary"))[0] === "名前のない場所 2回・2026/12/24", "回数の多い順");
  await p.check("#placesNoName"); ok((await text(p, ".pc-i summary")).length === 3, "名前なしだけ"); await p.uncheck("#placesNoName");
  await p.fill("#placesQ", "職場"); ok((await text(p, ".pc-i summary")).length === 1, "検索"); await p.fill("#placesQ", "");
  const salon = '.pc-i[data-k="c:99aabbccddeeff01"]';
  await p.click(salon + " summary"); await p.waitForSelector(salon + " .pc-d");
  ok(same(await text(p, salon + " .pc-days button"), ["2026/12/24", "2026/12/10"]), "行った日が並ぶ", await text(p, salon + " .pc-days button"));
  await p.fill(salon + " .pc-input", "美容室"); await p.click(salon + " [data-save]");
  ok(await until(async () => (await text(p, salon + " .pc-n"))[0] === "美容室" && await p.isVisible(salon + " .pc-d")), "名前を付けられて、開いたまま", await text(p, salon));
  ok(await until(async () => ((await plan(other))["行った場所"] || []).some((s) => /美容室/.test(s))), "別のタブの日記にも出る", await plan(other));
  await p.check(salon + " [data-hide]"); ok(await until(async () => /日記には出しません/.test((await text(p, salon + " .pc-n"))[0])), "日記に出さない、も選べる");
  await p.uncheck(salon + " [data-hide]"); await until(async () => !/日記には出しません/.test((await text(p, salon + " .pc-n"))[0]));
  await p.click(salon + ' [data-d="2026-12-10"]'); await sleep(200);
  ok(!(await p.isVisible("#placesModal")) && (await plan(p))["行った場所"].length === 2, "日を押すと、その日が開く", await plan(p));
  // 新しい書き出しで、同じ期間を入れ替える
  const next = { semanticSegments: [droid(D(T, "10:05"), D(T, "11:30"), CAFE), droid(D("2026-12-26", "10:00"), D("2026-12-26", "11:00"), SALON)] };
  await loadTl(p, file("Timeline.json", next));
  const r = await p.evaluate(async () => { const d = await NKPlaces.load(); return [d.visits.map((v) => v.a), Object.keys(d.places).length, d.names]; });
  ok(same(r[0], ["2026-12-10 09:00", "2026-12-10 19:00", "2026-12-23 19:00", T + " 10:05", "2026-12-26 10:00"]), "新しいファイルの期間だけ入れ替え、前の分は残る", r[0]);
  ok(r[2]["c:99aabbccddeeff01"].n === "美容室", "付けた名前は残る", r[2]);
  // 違うファイル
  ok(/「保存した場所」のファイルです/.test(await loadTl(p, file("行ってみたい.csv", WANT))), "保存した場所のファイルなら、気になり帳を案内する");
  ok(/途中で切れています/.test(await (async () => { await p.setInputFiles("#placesFile", file("t.json", '{"semanticSegments":[')); await until(async () => /切れて/.test(await p.textContent("#placesMsg"))); return p.textContent("#placesMsg"); })()), "切れたファイルでは、いまの記録を変えない");
  ok((await p.evaluate(async () => (await NKPlaces.load()).visits.length)) === 5, "記録はそのまま");
  // どこへも送らない
  const sent = JSON.stringify(ctx.drive.files ? [...(ctx.drive.files.values ? ctx.drive.files.values() : ctx.drive.files)] : []);
  const ls = await p.evaluate(() => JSON.stringify(localStorage));
  ok(!/美容室|139\.7454|99aabbccddeeff01/.test(sent) && !/美容室|139\.7454/.test(ls), "Drive にも、書き出しに入る置き場（localStorage）にも入れない");
  // 全部消す
  await p.click("#placesClear");
  ok(await until(async () => await p.evaluate(() => !localStorage.getItem("nk:timelineAt"))) && /全部消しますか/.test(p.asked.join()), "確かめてから、全部消す", p.asked);
  ok(await until(async () => !((await plan(other))["行った場所"])), "別のタブからも消える", await plan(other));
  ok((await p.evaluate(async () => { localStorage.setItem("nk:timelineAt", "1"); const d = await NKPlaces.load(); localStorage.removeItem("nk:timelineAt"); return d; })) === null, "中身も残っていない");
  ok(p.errs.length + other.errs.length === 0, "エラーなし", [p.errs, other.errs]);
  await ctx.close();
});

section("d3 ロック中・スマホの幅", async (ok) => {
  const ctx = await device({ ...notes([]), diaryEntries: [entry(T)] }, { contextOptions: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true } });
  const p = await open(ctx, "diary.html");
  await loadTl(p, file("Timeline.json", ANDROID));
  await p.click('.pc-i[data-k="c:99aabbccddeeff01"] summary');
  const wide = () => p.evaluate(() => [document.documentElement.scrollWidth, innerWidth, [...document.querySelectorAll(".modal.active *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => e.className)]);
  let w = await wide(); ok(w[0] <= w[1] && w[2].length === 0, "一覧が横にはみ出さない", w);
  await p.evaluate(() => closeModal("placesModal")); await day(p, T); await p.click(".dp-i.ask");
  w = await wide(); ok(w[0] <= w[1] && w[2].length === 0, "名前を付ける画面も横にはみ出さない", w);
  await p.click("text=やめる"); ok((await plan(p))["行った場所"].filter((s) => /名前のない/.test(s)).length === 3, "やめたら変わらない", await plan(p));
  // ロック中
  const enc = await p.evaluate(() => { appLocked = true; try { renderEditor(); renderDayPlan(); openPlaces(); } catch (e) { return String(e); } return [!!document.getElementById("dayPlan"), document.getElementById("placesModal").classList.contains("active"), document.getElementById("unlockModal").classList.contains("active")]; });
  ok(same(enc, [false, false, true]), "ロック中は、日記にも一覧にも出さない", enc);
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("s1 スマホの「共有」から", async (ok) => {
  const ctx = await device(notes([]));
  const share = async (q) => { const p = await ctx.newPage(); p.errs = collectErrors(p); await p.goto(BASE + "index.html?" + new URLSearchParams(q)); const f = await (await p.waitForSelector("#frame-kininari")).contentFrame(); await f.waitForSelector(".toast"); const r = [(await text(f, ".toast"))[0], (await data(f)).memos, (await data(f)).notebooks]; const e = p.errs; await p.close(); return [...r, e]; };
  let r = await share({ title: "東京タワー", text: "東京タワー\n東京都港区芝公園4丁目2-8\nhttps://maps.app.goo.gl/Abc123" });
  const m = r[1].find((x) => x.title === "東京タワー");
  ok(m && m.category === "行きたい" && same(m.links, ["https://maps.app.goo.gl/Abc123"]) && /芝公園/.test(m.body) && !/東京タワー/.test(m.body), "Googleマップの共有が「行きたい」に入る", m);
  ok(r[2].some((f) => f.name === "行きたい場所" && f.id === m.notebookId), "フォルダ「行きたい場所」に入る", r[2]);
  r = await share({ text: "東京タワー https://maps.app.goo.gl/Zzz999" });
  ok(/もう追加してあります/.test(r[0]) && r[1].filter((x) => x.title === "東京タワー").length === 1, "同じ場所をもう一度共有しても増えない", r[0]);
  r = await share({ text: "https://maps.app.goo.gl/Only1" });
  ok(r[1].some((x) => x.title === "名前のない場所" && x.category === "行きたい"), "名前が無くても入る", r[1].map((x) => x.title));
  r = await share({ title: "ニュース", url: "https://example.com/a" });
  ok(r[1].some((x) => x.title === "ニュース" && x.category === "メモ" && !x.notebookId), "地図でないページは、これまでどおり「メモ」に入る", r[1].map((x) => [x.title, x.category]));
  ok(r[3].length === 0, "エラーなし", r[3]);
  // あとから書き出しで取り込んでも、共有で入れた場所と二重にならない
  const p = await open(ctx, "kininari.html"); await openList(p); await pick(p, file("行ってみたい.csv", WANT)); await p.waitForSelector(".pl-plan");
  ok(/新しい場所 2・もうある場所 1/.test(await p.textContent(".pl-plan")), "共有で入れた場所は「もうある」になる", await p.textContent(".pl-plan"));
  await btn(p, "2か所を取り込む").click(); await until(async () => (await wish(p)).length === 4);
  ok(same((await wish(p)).find((x) => x.title === "東京タワー").links, ["https://maps.app.goo.gl/Abc123", link(TOWER, "東京タワー")]), "共有の短いリンクに、場所の番号の入ったリンクを足す（タイムラインと突き合わせられるように）");
  await ctx.close();
});

section("u3 部品: 見直し（v62）", async (ok) => {
  const ctx = await device(), p = await open(ctx, "diary.html");
  const r = await p.evaluate(({ a, b }) => ({
    dir: NKPlaces.key("https://www.google.com/maps/dir/a/b/data=!4m2!1m1!1s0x1:0xabc!1m1!1s0x1:0xdef"),
    wall: [NKPlaces.wall("2026-12-24T10:05:00", 540), NKPlaces.wall("2026-12-24T10:05:00.123", -300)],
    one: [[a], [a, "https://maps.app.goo.gl/x1"], [a, b], ["https://maps.app.goo.gl/x1", "https://maps.app.goo.gl/x2"], [a, a, "https://example.com/"], []].map((l) => NKPlaces.keysOf ? NKPlaces.keysOf(l) : null)
  }), { a: link(CAFE, "喫茶"), b: link(SUSHI, "寿司") });
  ok(r.dir === "", "道順のリンクは、出発地を場所とみなさない", r.dir);
  ok(same(r.wall, ["2026-12-24 10:05", "2026-12-24 10:05"]), "時差の書いていない時刻は、そのまま読む", r.wall);
  const c = "c:" + CAFE.toString(16);
  ok(same(r.one, [[c], [c, "s:x1"], [], [], [c], []]), "1つの場所のメモだけ、場所の鍵を持つ（いくつもの場所のリンクがあるメモは持たない）", r.one);
  const run = (files) => p.evaluate(async (files) => {
    const read = []; const fs = files.map((f) => new File([Uint8Array.from(atob(f.b), (c) => c.charCodeAt(0))], f.n)), dec = TextDecoder.prototype.decode;
    let n = 0; TextDecoder.prototype.decode = function (b, o) { n += b ? b.byteLength : 0; return dec.call(this, b, o); };
    try { return { ...(await NKPlaces.readSaved(fs)), n }; } catch (e) { return { err: String(e) }; } finally { TextDecoder.prototype.decode = dec; }
  }, files.map((f) => ({ n: f.name, b: f.buffer.toString("base64") })));
  const noHead = await run([file("行きたい.csv", `名称,リンク\n東京タワー,${link(TOWER, "東京タワー")}\n`)]);
  ok(noHead.lists && noHead.lists.length === 1 && noHead.lists[0].items.length === 1, "見出しに URL の無い CSV でも、見出しの行を場所にしない", noHead.lists && noHead.lists[0].items);
  const big = await run([file("t.zip", zip([["Takeout/Google フォト/a.mp4", Buffer.alloc(3e6, 65)], ["Takeout/ドライブ/メモ", Buffer.alloc(3e6, 66)], ["Takeout/保存済み/行ってみたい.csv", WANT]]))]);
  ok(big.lists && big.lists.length === 1 && big.n < 200000, "全部入りの ZIP でも、写真や動画の中身は読まない", [big.lists && big.lists.length, big.n]);
  await ctx.close();
});

section("k5 気になり帳: 同じ名前・いくつもの場所のメモ（v62）", async (ok) => {
  const B1 = 0x1111111111111111n, B2 = 0x2222222222222222n;
  const ctx = await device(notes([memo("s", "スターバックス"), memo("trip", "京都旅行の計画", { links: [link(CAFE, "喫茶"), link(SUSHI, "寿司")] }), memo("n", "東京の地図", { category: "メモ", links: [link(TOWER, "東京タワー")] })]));
  const p = await open(ctx, "kininari.html"); await openList(p);
  const csv = "Title,Note,URL\n" + [["スターバックス", B1], ["スターバックス", B2], ["喫茶ソワレ", CAFE], ["東京タワー", TOWER]].map(([t, c]) => `${t},,${link(c, t)}`).join("\n");
  await pick(p, file("行ってみたい.csv", csv)); await p.waitForSelector(".pl-plan");
  ok(/新しい場所 3・もうある場所 1/.test(await p.textContent(".pl-plan")), "同じ名前の別の店・まとめのメモにある場所・ほかの分類のメモにある場所も、足せる", await p.textContent(".pl-plan"));
  await p.locator(".pl-imp .btn.solid").click(); await until(async () => (await wish(p)).length === 5);
  const w = await wish(p), star = w.filter((m) => m.title === "スターバックス").map((m) => m.links.length === 1 && m.links[0]).sort();
  ok(same(star, [link(B1, "スターバックス"), link(B2, "スターバックス")]), "同じ名前の店が、2つとも残る", star);
  ok(w.find((m) => m.id === "trip").links.length === 2, "まとめのメモには、手を付けない");
  await pick(p, file("行ってみたい.csv", csv)); await p.waitForSelector(".pl-plan");
  ok(/新しい場所 0・もうある場所 4/.test(await p.textContent(".pl-plan")), "もう一度取り込んでも増えない", await p.textContent(".pl-plan"));
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("k6 気になり帳: 日付を打つ・まだに戻す・カード表示（v62）", async (ok) => {
  const ctx = await device({ ...notes([memo("t", "東京タワー", { links: [link(TOWER, "東京タワー")] }), memo("a", "A", { done: true, doneAt: NOON - 864e5 }), memo("b", "B", { done: true, doneAt: NOON - 2 * 864e5 })]), "kininari:note:view": '"card"' }, { contextOptions: { locale: "en-US" } });
  const d = await open(ctx, "diary.html"); await loadTl(d, file("Timeline.json", ANDROID)); await d.close();
  const p = await open(ctx, "kininari.html"); await openList(p);
  await until(async () => !!(await p.$(".pl-banner")));
  await btn(p, "まとめて「行った」にする").click(); await until(async () => (await wish(p)).find((m) => m.id === "t").done);
  await p.locator(".pl-tabs button", { hasText: "行った" }).click();
  await p.click('input[aria-label="「東京タワー」に行った"]'); await until(async () => !(await wish(p)).find((m) => m.id === "t").done);
  await sleep(100);
  ok(!(await p.$(".pl-banner")), "「まだ」に戻した場所を、同じ記録でまたすすめない", await text(p, ".pl-banner"));
  await p.reload(); await p.waitForSelector('button[aria-label="行きたい場所"]'); await openList(p); await sleep(400);
  ok(!(await p.$(".pl-banner")) && !(await p.$(".pl-seen")), "開き直しても、すすめない", await text(p, ".pl-seen"));
  await p.locator(".pl-tabs button", { hasText: "行った" }).click();
  const at = async (id) => new Date((await wish(p)).find((m) => m.id === id).doneAt + 9 * 3600e3).toISOString().slice(0, 10);
  await p.locator(".pl-item", { hasText: /^B/ }).locator("input[type=date]").click({ position: { x: 8, y: 8 } });
  await p.keyboard.type("11032025", { delay: 40 }); await p.keyboard.press("Tab");
  await until(async () => (await at("b")) === "2025-11-03", 2500);
  ok((await at("b")) === "2025-11-03", "行った日を、キーボードで打てる", await at("b"));
  await p.locator(".pl-item", { hasText: /^A/ }).locator("input[type=date]").fill("2026-10-10"); await p.keyboard.press("Escape");
  ok(await until(async () => (await at("a")) === "2026-10-10", 2500), "直してすぐ Esc で閉じても、日付が残る", await at("a"));
  await openList(p); await p.locator(".pl-t", { hasText: "東京タワー" }).click();
  ok(await until(async () => p.isVisible(".nv-ov")), "カード表示からも、題名を押すとメモが開く");
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
});

section("d4 日記帳: 見直し（v62）", async (ok) => {
  const ctx = await device({ ...notes([memo("trip", "京都旅行の計画", { links: [link(CAFE, "喫茶"), link(SALON, "美容室")] })]), diaryEntries: [entry(T)] });
  const p = await open(ctx, "diary.html"); await day(p, T);
  await loadTl(p, file("Timeline.json", ANDROID));
  ok(same((await plan(p))["行った場所"][1], "📍 13:00〜14:10 名前のない場所 ✎"), "いくつもの場所のメモの題名を、場所の名前にしない", await plan(p));
  // 名前を打ってから「出さない」を押しても、打った名前が消えない
  const salon = '.pc-i[data-k="c:99aabbccddeeff01"]', home = `.pc-i[data-k="c:${HOME.toString(16)}"]`;
  await p.click(salon + " summary"); await p.fill(salon + " .pc-input", "美容室"); await p.check(salon + " [data-hide]");
  await until(async () => /日記には出しません/.test((await text(p, salon + " .pc-n"))[0]));
  ok(/^美容室/.test((await text(p, salon + " .pc-n"))[0]), "名前を打ってから「日記に出さない」を押しても、名前が残る", await text(p, salon + " .pc-n"));
  // Google が自宅とみなした場所も、日記に出せる
  await p.click(home + " summary");
  const box = await p.waitForSelector(home + " [data-hide]", { timeout: 2000 }).catch(() => null);
  ok(!!box && await box.isChecked(), "自宅は、はじめは「日記に出さない」");
  if (box) {
    await box.uncheck();
    ok(await until(async () => ((await plan(p))["行った場所"] || []).some((x) => /〜9:20 自宅/.test(x))), "チェックを外すと、自宅も出せる", await plan(p));
    await p.check(home + " [data-hide]"); ok(await until(async () => !((await plan(p))["行った場所"] || []).some((x) => /自宅/.test(x))), "また出さないようにもできる", await plan(p));
  }
  // ほかのタブで暗号化されてロックになったら、開いていた一覧を閉じる
  await p.evaluate(() => { appLocked = true; window.dispatchEvent(new StorageEvent("storage", { key: "nk:timelineAt" })); });
  ok(await until(async () => !(await p.isVisible("#placesModal")), 2500), "ロックになったら、一覧を閉じる");
  ok(p.errs.length === 0, "エラーなし", p.errs);
  await ctx.close();
  // 端末の置き場がいっぱい
  const full = await device({ diaryEntries: [entry(T)] }), q = await open(full, "diary.html");
  await q.evaluate(() => { let n = 1 << 20, i = 0; while (n) { try { localStorage.setItem("fill" + i++, "x".repeat(n)); } catch (e) { n >>= 1; } } });
  const say = await loadTl(q, file("Timeline.json", ANDROID)); await q.reload(); await q.waitForFunction(() => window.NKPlaces && document.querySelector("#calendarDays .calendar-day")); await sleep(300);
  const kept = await q.evaluate(() => !!tl);
  ok(kept === /読み込みました/.test(say), "置き場がいっぱいで残せないときは、「読み込みました」と言わない", [say, kept]);
  await full.close();
});

section("s2 名前の付かない共有（v62）", async (ok) => {
  const ctx = await device(notes([]));
  const share = async (q) => { const p = await ctx.newPage(); await p.goto(BASE + "index.html?" + new URLSearchParams(q)); const f = await (await p.waitForSelector("#frame-kininari")).contentFrame(); await f.waitForSelector(".toast"); const r = await data(f); await p.close(); return r.memos; };
  await share({ text: "https://maps.app.goo.gl/One1" });
  let m = await share({ text: "https://maps.app.goo.gl/Two2" });
  ok(m.filter((x) => x.title === "名前のない場所").length === 2, "名前の無い別の場所を続けて共有しても、2つとも残る", m.map((x) => [x.title, x.links]));
  m = await share({ text: "https://maps.app.goo.gl/Two2" });
  ok(m.length === 2, "同じリンクなら増えない", m.length);
  await share({ text: "ドロップされたピン\nhttps://maps.app.goo.gl/Pin1" }); m = await share({ text: "ドロップされたピン\nhttps://maps.app.goo.gl/Pin2" });
  ok(m.filter((x) => x.title === "ドロップされたピン").length === 2, "ピンの場所も、別のものは2つとも残る", m.map((x) => x.title));
  await ctx.close();
});

/* 節どうしは端末が別なので、並べて動かす。結果は節ごとにまとめて出す */
const queue = sections.slice();
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let s; (s = queue.shift());) {
    const out = [], ok = (cond, label, extra) => { out.push([cond, label, extra]); return !!cond; };
    try { await s[1](ok); } catch (e) { ok(false, "途中で止まった", String(e && e.stack || e).split("\n").slice(0, 5).join(" | ")); }
    console.log("\n■ " + s[0]);
    out.forEach((a) => checker.ok(...a));
  }
}));
await browser.close();
await server.close();
checker.done();
