// Bangun data Radar Saham untuk semua emiten BEI:
//   site2/data.json            ringkasan hasil penyaringan (format summary-v1) + profil sektor BEI
//   site2/tf/<tf>/bNN.json     deret harga per kelompok (64 kelompok) untuk grafik & hitung ulang
// Pemakaian: node build_all.js <yahoo.json.gz> <bei_summary.json> <folder-keluaran> [nama.json]
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const E = require('./engine.js');
const [yPath, bPath, out] = process.argv.slice(2);
const rd = (p) => { const b = fs.readFileSync(p); return JSON.parse(p.endsWith('.gz') ? zlib.gunzipSync(b) : b); };
const Y = rd(yPath), B = rd(bPath);
const NB = 64;
const bucketOf = (t) => { let h = 0; for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % NB; };
const cum = (a) => { let x = 0; return a.map(v => (x += v)); };
const r2 = (x) => x == null || !isFinite(x) ? null : Math.round(x * 100) / 100;

// Profil & frekuensi BEI (ringkasan: indeks kamus sektor + agregat frekuensi/volume 20 hari)
const NAMES = Object.assign({}, process.argv[5] ? rd(process.argv[5]) : {}, Y.names || {});
const CUTOFF = process.env.CUTOFF || null; // tanggal candle harian terakhir yang sudah final (YYYY-MM-DD)
function cutDaily(j) {
  if (!CUTOFF) return j;
  let m = 0, n = 0;
  for (let i = 0; i < j.t.length; i++) { m += j.t[i]; if (new Date(m * 60000).toISOString().slice(0, 10) <= CUTOFF) n = i + 1; else break; }
  if (n === j.t.length) return j;
  const o = {}; for (const k of ['t', 'o', 'h', 'l', 'c', 'v']) o[k] = j[k].slice(0, n); return o;
}
const META = {}, FAGG = {};
const D = B.meta.dict;
for (const row of B.rows) {
  const [k, idx, agg] = row.split(':');
  const [s, ss, i, si] = idx.split(',').map(Number);
  META[k] = { n: (NAMES[k] || k).replace(/^Perusahaan Perseroan \(Persero\)\s+PT\s+/i, '').replace(/^PT\.?\s+/i, '').replace(/\s+/g, ' ').trim(), s: D.s[s], ss: D.ss[ss], i: D.i[i], si: D.si[si] };
  const [fl, fm, vl, vm, cnt] = agg.split(',').map(x => x === '' ? null : Number(x));
  FAGG[k] = { fl, fm, vl, vm, cnt };
}
// Riwayat frekuensi & volume (lot) harian BEI: process.env.FREQ = berkas {dates, codes, F, V}
if (!process.env.FREQ) throw new Error('Set FREQ=<berkas riwayat frekuensi BEI>');
const H = rd(process.env.FREQ);
const FQd = H.dates;
const FQdates = FQd.map(d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`);
const HIDX = new Map(H.codes.map((c, i) => [c, i]));
const fqArrays = (t) => {
  const k = HIDX.get(t); if (k == null) return [null, null];
  const f = H.F.map(row => row == null || row[k] == null ? null : row[k]);
  const v = H.V.map(row => row == null || row[k] == null ? null : row[k]);
  return f.some(x => x != null) ? [f, v] : [null, null];
};

function decode1d(j) {
  const m = cum(j.t), o = cum(j.o), h = cum(j.h), l = cum(j.l), c = cum(j.c), v = cum(j.v);
  const s = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (let i = 0; i < m.length; i++) {
    s.t.push(new Date(m[i] * 60000).toISOString().slice(0, 10));
    s.o.push(o[i] / 100); s.h.push(h[i] / 100); s.l.push(l[i] / 100); s.c.push(c[i] / 100); s.v.push(v[i] * 100);
  }
  return s;
}

const R = {}, buckets = { '1d': {}, '1wk': {}, '1h': {}, '15m': {} };
let maxDate = '';
for (const [t, j0] of Object.entries(Y['1d'])) {
  if (!META[t]) continue;
  const j = cutDaily(j0); if (!j.t.length) continue;
  const s = decode1d(j);
  const [f, fv] = fqArrays(t);
  const pos = new Map(FQdates.map((d, i) => [d, i]));
  if (f) {
    s.fq = s.t.map(d => { const i = pos.get(d); return i == null ? null : f[i]; });
    s.iv = s.t.map(d => { const i = pos.get(d); return i == null || fv[i] == null ? null : fv[i] * 100; });
  }
  const n = s.c.length;
  const last = s.t[n - 1]; if (last > maxDate) maxDate = last;
  const x = { c: s.c[n - 1], d: last, b: n };
  if (n > 1) { x.ch = r2((s.c[n - 1] / s.c[n - 2] - 1) * 100); x.ca = r2(s.c[n - 1] - s.c[n - 2]); }
  if (n >= E.DEFAULTS.emaLen + 5) {
    const a = E.analyze(s, E.DEFAULTS);
    Object.assign(x, { s: a.status, di: r2(a.dist), e: r2(a.ema), sl: r2(a.slope), r: r2(a.rsi), v: r2(a.volRatio), sc: a.score });
    if (a.prz) { const Z = a.prz; x.pz = { n: Z.name, b: Z.bull ? 1 : 0, lo: r2(Z.lo), hi: r2(Z.hi), dd: s.t[Z.dIdx], ps: r2(Z.pos), sl: r2(Z.stop), t1: r2(Z.t1), t2: r2(Z.t2) }; }
    if (a.idea) { const I = a.idea; x.id = { n: I.name, sc: I.score, en: r2(I.entry), sl: r2(I.stop), t1: r2(I.t1), t2: r2(I.t2), r1: r2(I.rr1), r2: r2(I.rr2), lo: r2(I.lo), hi: r2(I.hi), dd: s.t[I.dIdx], w: I.why, rp: r2(I.riskPct) }; }
    if (a.faChg != null) x.fc = r2(a.faChg);
    if (a.pxChg != null) x.pc = r2(a.pxChg);
    if (a.lotPerTrade != null) x.lp = r2(a.lotPerTrade);
    if (a.touchAge != null) x.ta = a.touchAge;
    const dv = {};
    for (const k of ['regular', 'hidden', 'bear', 'hbear']) if (a.div[k]) dv[k] = a.div[k].confirmed ? 1 : 0;
    if (Object.keys(dv).length) x.dv = dv;
  } else { x.s = 'nodata'; x.sc = -1; x.r = null; }
  R[t] = x;
  const b = bucketOf(t);
  (buckets['1d'][b] ||= {})[t] = f ? { ...j, f, fv } : j;
}
for (const tf of ['1wk', '1h', '15m']) for (const [t, j] of Object.entries(Y[tf] || {})) { if (R[t]) (buckets[tf][bucketOf(t)] ||= {})[t] = j; }

const meta = {}; for (const t of Object.keys(R)) meta[t] = META[t];
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'data.json'), JSON.stringify({ fmt: 'summary-v1', generated: new Date().toISOString(), source: 'Yahoo Finance & BEI', asof: maxDate, hasFreq: FQd.length > 0, buckets: NB, meta, R }));
let files = 1, bytes = fs.statSync(path.join(out, 'data.json')).size;
for (const [tf, bs] of Object.entries(buckets)) {
  const dir = path.join(out, 'tf', tf); fs.mkdirSync(dir, { recursive: true });
  for (let b = 0; b < NB; b++) {
    const body = tf === '1d' ? { FQd: FQdates, S: bs[b] || {} } : { S: bs[b] || {} };
    const p = path.join(dir, `b${String(b).padStart(2, '0')}.json`);
    fs.writeFileSync(p, JSON.stringify(body)); files++; bytes += fs.statSync(p).size;
  }
}
const cnt = (f) => Object.values(R).filter(f).length;
console.log(JSON.stringify({ saham: Object.keys(R).length, tanpaProfil: Object.keys(Y['1d']).filter(t => !META[t]).length, profilTanpaHarga: Object.keys(META).filter(t => !R[t]).length,
  asof: maxDate, hariFrekuensi: FQd.length, berkas: files, MB: +(bytes / 1e6).toFixed(1),
  sentuh: cnt(x => x.s === 'touch'), tradeIdea: cnt(x => x.id), przBull: cnt(x => x.pz && x.pz.b), przBear: cnt(x => x.pz && !x.pz.b), bull: cnt(x => x.dv && x.dv.regular != null), hbull: cnt(x => x.dv && x.dv.hidden != null), bear: cnt(x => x.dv && x.dv.bear != null), hbear: cnt(x => x.dv && x.dv.hbear != null) }));
console.log(Object.entries(R).filter(([t, x]) => x.id).sort((a, b) => b[1].id.sc - a[1].id.sc).map(([t, x]) => `${t} ${x.id.n} sc${x.id.sc} en${x.id.en} sl${x.id.sl} t1${x.id.t1} t2${x.id.t2} rr${x.id.r1}/${x.id.r2} D${x.id.dd} ${x.id.w.join('+')}`).join('\n'));
