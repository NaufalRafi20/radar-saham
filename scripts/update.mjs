// Radar Saham: ambil data harga (Yahoo Finance) dan profil sektor emiten (BEI), lalu bangun situs di folder site/.
// Dijalankan oleh GitHub Actions tiap hari bursa; bisa juga manual: node scripts/update.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const P = (...a) => path.join(ROOT, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
fs.mkdirSync(P('work'), { recursive: true });
fs.mkdirSync(P('cache'), { recursive: true });

// Waktu WIB: candle hari ini dianggap final setelah 16.15 WIB
const wib = new Date(Date.now() + 7 * 3600e3);
const todayWIB = wib.toISOString().slice(0, 10);
const closed = wib.getUTCHours() * 60 + wib.getUTCMinutes() >= 16 * 60 + 15;

// ---------- BEI ----------
async function idx(pathq) {
  for (let k = 0; k < 5; k++) {
    try {
      const r = await fetch('https://www.idx.co.id' + pathq, { headers: { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://www.idx.co.id/id/perusahaan-tercatat/profil-perusahaan-tercatat/' }, signal: AbortSignal.timeout(30000) });
      if (r.status === 429) { await sleep(20000 * (k + 1)); continue; }
      if (!r.ok) { log('BEI', r.status, pathq); if (r.status === 403) return null; await sleep(5000); continue; }
      return await r.json();
    } catch (e) { log('BEI galat', e.message); await sleep(5000); }
  }
  return null;
}

// Profil emiten → kamus sektor (format bei_summary untuk build_all.js)
let bei, names = {};
const prof = await idx('/primary/ListedCompany/GetCompanyProfiles?emitenType=s&start=0&length=9999');
if (prof && Array.isArray(prof.data) && prof.data.length > 500) {
  const dict = { s: [], ss: [], i: [], si: [] };
  const ix = (k, v) => { v = v || ''; let j = dict[k].indexOf(v); if (j < 0) { dict[k].push(v); j = dict[k].length - 1; } return j; };
  const rows = prof.data.map((x) => { names[x.KodeEmiten] = x.NamaEmiten; return `${x.KodeEmiten}:${ix('s', x.Sektor)},${ix('ss', x.SubSektor)},${ix('i', x.Industri)},${ix('si', x.SubIndustri)}:,,,,0`; });
  bei = { meta: { dict }, rows };
  fs.writeFileSync(P('state', 'bei_fallback.json'), JSON.stringify(bei));
  fs.writeFileSync(P('state', 'names_fallback.json'), JSON.stringify(names));
  log('Profil BEI:', rows.length, 'emiten');
} else {
  bei = JSON.parse(fs.readFileSync(P('state', 'bei_fallback.json')));
  names = JSON.parse(fs.readFileSync(P('state', 'names_fallback.json')));
  log('Profil BEI tidak bisa diambil, memakai salinan terakhir:', bei.rows.length, 'emiten');
}
fs.writeFileSync(P('work', 'bei.json'), JSON.stringify(bei));
fs.writeFileSync(P('work', 'names.json'), JSON.stringify(names));
const CODES = bei.rows.map((r) => r.split(':')[0]);

// ---------- Yahoo Finance ----------
const TFS = [['1d', '2y'], ['1wk', '10y'], ['1h', '1y'], ['15m', '60d']];
const dl = (a) => { let p = 0; return a.map((x) => { const d = x - p; p = x; return d; }); };
function enc(tf, j) {
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r || !r.timestamp) return null;
  const q = r.indicators.quote[0], rows = new Map();
  for (let i = 0; i < r.timestamp.length; i++) {
    const c = q.close[i]; if (c == null || !(c > 0)) continue;
    let o = q.open[i], h = q.high[i], l = q.low[i];
    o = o > 0 ? o : c; h = h > 0 ? h : c; l = l > 0 ? l : c;
    let m = Math.round(r.timestamp[i] / 60) + 420; // menit jam dinding WIB
    if (tf === '1d') m = Math.floor(m / 1440) * 1440;
    else if (tf === '1wk') { const d = Math.floor(m / 1440); m = (d - (new Date(d * 86400000).getUTCDay() + 6) % 7) * 1440; }
    rows.set(m, [Math.round(o * 100), Math.round(Math.max(h, o, c) * 100), Math.round(Math.min(l, o, c) * 100), Math.round(c * 100), Math.round((q.volume[i] || 0) / 100)]);
  }
  const ms = [...rows.keys()].sort((a, b) => a - b);
  if (!ms.length) return null;
  return { t: dl(ms), o: dl(ms.map((m) => rows.get(m)[0])), h: dl(ms.map((m) => rows.get(m)[1])), l: dl(ms.map((m) => rows.get(m)[2])), c: dl(ms.map((m) => rows.get(m)[3])), v: dl(ms.map((m) => rows.get(m)[4])) };
}
const Y = { '1d': {}, '1wk': {}, '1h': {}, '15m': {}, names };
const fail = { '1d': [], '1wk': [], '1h': [], '15m': [] };
const jobs = []; for (const [tf, range] of TFS) for (const t of CODES) jobs.push([tf, range, t]);
let next = 0, done = 0, limited = 0;
async function worker(w) {
  while (next < jobs.length) {
    const [tf, range, t] = jobs[next++];
    let ok = false;
    for (let a = 0; a < 4 && !ok; a++) {
      const host = (a + w) % 2 ? 'query2' : 'query1';
      try {
        const r = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${t}.JK?range=${range}&interval=${tf}&includePrePost=false`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
        if (r.status === 429) { limited++; await sleep(15000 * (a + 1)); continue; }
        if (r.status === 404) break;
        if (!r.ok) { await sleep(3000); continue; }
        const e = enc(tf, await r.json());
        if (e) { Y[tf][t] = e; ok = true; } else break;
      } catch { await sleep(3000); }
    }
    if (!ok) fail[tf].push(t);
    if (++done % 500 === 0) log(`Yahoo ${done}/${jobs.length}, kena batas ${limited}×`);
  }
}
await Promise.all([0, 1, 2, 3, 4].map(worker));
// IHSG (indeks komposit, ^JKSE) untuk menu grafik IHSG
const IH = {};
for (const [tf, range] of TFS) {
  for (let a = 0; a < 5 && !IH[tf]; a++) {
    try {
      const r = await fetch(`https://query${a % 2 + 1}.finance.yahoo.com/v8/finance/chart/%5EJKSE?range=${range}&interval=${tf}&includePrePost=false`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      if (r.status === 429) { await sleep(15000 * (a + 1)); continue; }
      if (!r.ok) { await sleep(3000); continue; }
      const e = enc(tf, await r.json()); if (e) IH[tf] = e;
    } catch { await sleep(3000); }
  }
}
Y.ihsg = IH;
log('IHSG timeframe tersedia:', Object.keys(IH).join(', ') || 'tidak ada');
log('Yahoo gagal per timeframe:', JSON.stringify(Object.fromEntries(Object.entries(fail).map(([k, v]) => [k, v.length]))));

// Data yang gagal diambil hari ini diisi dari salinan sebelumnya (cache GitHub Actions)
const cacheFile = P('cache', 'yahoo.json.gz');
if (fs.existsSync(cacheFile)) {
  const old = JSON.parse(zlib.gunzipSync(fs.readFileSync(cacheFile)));
  let filled = 0;
  for (const tf of Object.keys(fail)) for (const t of fail[tf]) if (old[tf] && old[tf][t]) { Y[tf][t] = old[tf][t]; filled++; }
  for (const tf of ['1d', '1wk', '1h', '15m']) if (!Y.ihsg[tf] && old.ihsg && old.ihsg[tf]) { Y.ihsg[tf] = old.ihsg[tf]; filled++; }
  log('Diisi dari salinan sebelumnya:', filled);
}
if (Object.keys(Y['1d']).length < 500) throw new Error('Data harian Yahoo terlalu sedikit; situs tidak diperbarui.');
const gz = zlib.gzipSync(JSON.stringify(Y));
fs.writeFileSync(P('work', 'yahoo.json.gz'), gz);
fs.writeFileSync(cacheFile, gz);

// ---------- Tanggal candle harian terakhir yang final ----------
const cum = (a) => { let x = 0; return a.map((v) => (x += v)); };
const dayCount = new Map();
for (const j of Object.values(Y['1d'])) for (const m of cum(j.t).slice(-15)) { const d = new Date(m * 60000).toISOString().slice(0, 10); dayCount.set(d, (dayCount.get(d) || 0) + 1); }
const tradeDays = [...dayCount].filter(([, n]) => n > 300).map(([d]) => d).sort();
const finalDays = tradeDays.filter((d) => d < todayWIB || (d === todayWIB && closed));
const CUTOFF = finalDays[finalDays.length - 1];
log('Candle harian final terakhir:', CUTOFF, closed ? '(bursa sudah tutup)' : '(bursa belum tutup, candle hari ini diabaikan)');

// ---------- Bangun situs ----------
fs.rmSync(P('site'), { recursive: true, force: true });
execFileSync('node', [P('scripts', 'build_all.js'), P('work', 'yahoo.json.gz'), P('work', 'bei.json'), P('site'), P('work', 'names.json')],
  { stdio: 'inherit', env: { ...process.env, CUTOFF } });
fs.copyFileSync(P('index.html'), P('site', 'index.html'));
if (fs.existsSync(P('tesis.json'))) fs.copyFileSync(P('tesis.json'), P('site', 'tesis.json'));
// ihsg.json: deret IHSG untuk menu IHSG (candle harian dipotong di tanggal final yang sama dengan saham)
{
  const out = {};
  for (const [tf, j] of Object.entries(Y.ihsg || {})) {
    if (tf !== '1d' || !CUTOFF) { out[tf] = j; continue; }
    const m = cum(j.t); let n = 0;
    for (let i = 0; i < m.length; i++) { if (new Date(m[i] * 60000).toISOString().slice(0, 10) <= CUTOFF) n = i + 1; else break; }
    out[tf] = Object.fromEntries(['t', 'o', 'h', 'l', 'c', 'v'].map((k) => [k, j[k].slice(0, n)]));
  }
  fs.writeFileSync(P('site', 'ihsg.json'), JSON.stringify({ fmt: 'ihsg-v1', generated: new Date().toISOString(), symbol: '^JKSE', asof: CUTOFF, tf: out }));
}
// Catatan pembaruan: juga menjaga jadwal GitHub Actions tetap aktif (jadwal dimatikan bila repositori 60 hari tanpa commit)
const SR = JSON.parse(fs.readFileSync(P('site', 'data.json'))).R;
const ringkas = (f) => Object.entries(SR).filter(([, x]) => f(x));
fs.writeFileSync(P('state', 'last_update.json'), JSON.stringify({
  waktu: new Date().toISOString(), candleTerakhir: CUTOFF,
  yahooGagal: Object.fromEntries(Object.entries(fail).map(([k, v]) => [k, v.length])),
  tradeIdea: ringkas((x) => x.id).sort((a, b) => b[1].id.sc - a[1].id.sc).map(([t, x]) => ({ kode: t, pola: x.id.n, skor: x.id.sc, harga: x.c, ubah: x.ch, prz: [x.id.lo, x.id.hi], stop: x.id.sl, target1: x.id.t1, target2: x.id.t2, rr: [x.id.r1, x.id.r2], divergensi: x.id.w })),
  przArea: ringkas((x) => x.pz).map(([t, x]) => ({ kode: t, arah: x.pz.b ? 'bullish' : 'bearish', pola: x.pz.n, prz: [x.pz.lo, x.pz.hi], harga: x.c, ubah: x.ch, titikD: x.pz.dd }))
}, null, 1));
fs.writeFileSync(P('site', '.nojekyll'), '');
log('Selesai.');
