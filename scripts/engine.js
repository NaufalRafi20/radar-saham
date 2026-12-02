/* ===== Mesin screener: EMA, RSI (Wilder), pivot, divergensi, sentuhan EMA ===== */
const Engine = (() => {
  function ema(src, n) {
    const out = new Array(src.length).fill(null);
    if (src.length < n) return out;
    let s = 0;
    for (let i = 0; i < n; i++) s += src[i];
    out[n - 1] = s / n;
    const k = 2 / (n + 1);
    for (let i = n; i < src.length; i++) out[i] = src[i] * k + out[i - 1] * (1 - k);
    return out;
  }

  // RSI Wilder (RMA dengan benih SMA), sama dengan ta.rsi di TradingView
  function rsi(src, n) {
    const out = new Array(src.length).fill(null);
    if (src.length <= n) return out;
    let g = 0, l = 0;
    for (let i = 1; i <= n; i++) {
      const d = src[i] - src[i - 1];
      if (d > 0) g += d; else l -= d;
    }
    let ag = g / n, al = l / n;
    out[n] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    for (let i = n + 1; i < src.length; i++) {
      const d = src[i] - src[i - 1];
      ag = (ag * (n - 1) + Math.max(d, 0)) / n;
      al = (al * (n - 1) + Math.max(-d, 0)) / n;
      out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
    return out;
  }

  // Pivot low: lebih rendah dari L bar di kiri dan tidak ditembus R bar di kanan.
  // Pivot "sementara" = sisi kanan belum lengkap R bar.
  function pivotLows(low, L, R, allowProvisional) {
    const res = [];
    const n = low.length;
    for (let i = L; i < n; i++) {
      let ok = true;
      for (let j = i - L; j < i; j++) if (low[j] <= low[i]) { ok = false; break; }
      if (!ok) continue;
      const rEnd = Math.min(n - 1, i + R);
      for (let j = i + 1; j <= rEnd; j++) if (low[j] < low[i]) { ok = false; break; }
      if (!ok) continue;
      const confirmed = i + R <= n - 1;
      if (!confirmed && !allowProvisional) continue;
      res.push({ i, confirmed });
    }
    return res;
  }

  // Garis pandang: tidak ada low/RSI di antara dua pivot yang memotong garis penghubungnya
  function lineOfSight(low, r, a, b) {
    for (let j = a + 1; j < b; j++) {
      const t = (j - a) / (b - a);
      if (low[j] < low[a] + (low[b] - low[a]) * t) return false;
      if (r[j] == null || r[j] < r[a] + (r[b] - r[a]) * t - 1) return false;
    }
    return true;
  }

  function findDivergence(low, r, piv, p) {
    const n = low.length;
    const out = { regular: null, hidden: null };
    if (piv.length < 2) return out;
    const p2 = piv[piv.length - 1];
    if (n - 1 - p2.i > p.recency || r[p2.i] == null) return out;
    for (let k = piv.length - 2; k >= 0; k--) {
      const p1 = piv[k];
      const gap = p2.i - p1.i;
      if (gap < p.minGap) continue;
      if (gap > p.maxGap) break;
      if (r[p1.i] == null) break;
      const dP = low[p2.i] - low[p1.i];
      const dR = r[p2.i] - r[p1.i];
      let type = null;
      if (dP < 0 && dR >= p.minRsiDiff) type = 'regular';
      else if (dP > 0 && -dR >= p.minRsiDiff) type = 'hidden';
      if (!type || out[type]) continue;
      if (!lineOfSight(low, r, p1.i, p2.i)) continue;
      out[type] = {
        type, i1: p1.i, i2: p2.i,
        low1: low[p1.i], low2: low[p2.i],
        rsi1: r[p1.i], rsi2: r[p2.i],
        confirmed: p2.confirmed, age: n - 1 - p2.i
      };
    }
    return out;
  }

  // Pivot high: lebih tinggi dari L bar di kiri dan tidak dilampaui R bar di kanan.
  function pivotHighs(high, L, R, allowProvisional) {
    const res = [];
    const n = high.length;
    for (let i = L; i < n; i++) {
      let ok = true;
      for (let j = i - L; j < i; j++) if (high[j] >= high[i]) { ok = false; break; }
      if (!ok) continue;
      const rEnd = Math.min(n - 1, i + R);
      for (let j = i + 1; j <= rEnd; j++) if (high[j] > high[i]) { ok = false; break; }
      if (!ok) continue;
      const confirmed = i + R <= n - 1;
      if (!confirmed && !allowProvisional) continue;
      res.push({ i, confirmed });
    }
    return res;
  }

  // Garis pandang untuk puncak: tidak ada high/RSI di antara dua pivot yang menembus garis penghubungnya
  function lineOfSightHigh(high, r, a, b) {
    for (let j = a + 1; j < b; j++) {
      const t = (j - a) / (b - a);
      if (high[j] > high[a] + (high[b] - high[a]) * t) return false;
      if (r[j] == null || r[j] > r[a] + (r[b] - r[a]) * t + 1) return false;
    }
    return true;
  }

  // Bearish: high lebih tinggi + RSI lebih rendah. Hidden bearish: high lebih rendah + RSI lebih tinggi.
  function findBearDivergence(high, r, piv, p) {
    const n = high.length;
    const out = { bear: null, hbear: null };
    if (piv.length < 2) return out;
    const p2 = piv[piv.length - 1];
    if (n - 1 - p2.i > p.recency || r[p2.i] == null) return out;
    for (let k = piv.length - 2; k >= 0; k--) {
      const p1 = piv[k];
      const gap = p2.i - p1.i;
      if (gap < p.minGap) continue;
      if (gap > p.maxGap) break;
      if (r[p1.i] == null) break;
      const dP = high[p2.i] - high[p1.i];
      const dR = r[p2.i] - r[p1.i];
      let type = null;
      if (dP > 0 && -dR >= p.minRsiDiff) type = 'bear';
      else if (dP < 0 && dR >= p.minRsiDiff) type = 'hbear';
      if (!type || out[type]) continue;
      if (!lineOfSightHigh(high, r, p1.i, p2.i)) continue;
      out[type] = {
        type, i1: p1.i, i2: p2.i,
        hi1: high[p1.i], hi2: high[p2.i],
        rsi1: r[p1.i], rsi2: r[p2.i],
        confirmed: p2.confirmed, age: n - 1 - p2.i
      };
    }
    return out;
  }

  function emaState(c, l, e, p) {
    const n = c.length, last = n - 1;
    if (n === 0 || e[last] == null) return { status: 'nodata' };
    const tol = p.tol / 100;
    const dist = (c[last] / e[last] - 1) * 100;
    const slope = last - 20 >= 0 && e[last - 20] != null ? (e[last] / e[last - 20] - 1) * 100 : null;

    // Datang dari atas: mayoritas penutupan di atas EMA dan pernah berjarak >= approachPct
    function fromAbove(i) {
      const a = Math.max(0, i - p.lookback);
      let above = 0, cnt = 0, maxD = -Infinity;
      for (let j = a; j < i; j++) {
        if (e[j] == null) continue;
        cnt++;
        const d = (c[j] / e[j] - 1) * 100;
        if (d > 0) above++;
        if (d > maxD) maxD = d;
      }
      return cnt >= p.lookback * 0.8 && above / cnt >= 0.7 && maxD >= p.approachPct;
    }

    let touchIdx = -1;
    for (let i = last; i >= Math.max(0, last - p.touchWindow + 1); i--) {
      if (e[i] == null) continue;
      const touched = l[i] <= e[i] * (1 + tol) && c[i] >= e[i] * (1 - tol);
      if (touched && fromAbove(i)) { touchIdx = i; break; }
    }

    let status;
    if (touchIdx >= 0) status = c[last] < e[last] * (1 - tol) ? 'break' : 'touch';
    else if (dist > 0 && dist <= p.nearPct && fromAbove(last + 1) && last >= 5 && c[last] < c[last - 5]) status = 'near';
    else if (dist > 0) status = 'above';
    else status = 'below';

    return { status, dist, slope, ema: e[last], touchIdx, touchAge: touchIdx >= 0 ? last - touchIdx : null };
  }

  const DEFAULTS = {
    emaLen: 200, rsiLen: 10,
    tol: 1.5, touchWindow: 3, lookback: 20, approachPct: 3, nearPct: 3,
    pivL: 5, pivR: 2, minGap: 5, maxGap: 60, recency: 10, minRsiDiff: 1, provisional: true,
    macdFast: 12, macdSlow: 26, macdSig: 9,
    przAge: 20, przTol: 3, przMaxWidth: 15
  };

  // MACD: EMA cepat − EMA lambat, garis sinyal = EMA dari MACD, histogram = MACD − sinyal
  function macd(c, fast, slow, sig) {
    const ef = ema(c, fast), es = ema(c, slow);
    const m = c.map((_, i) => ef[i] != null && es[i] != null ? ef[i] - es[i] : null);
    const first = m.findIndex((v) => v != null);
    const sg = new Array(c.length).fill(null);
    if (first >= 0) { const e2 = ema(m.slice(first), sig); for (let i = 0; i < e2.length; i++) sg[first + i] = e2[i]; }
    const h = m.map((v, i) => v != null && sg[i] != null ? v - sg[i] : null);
    return { m, s: sg, h };
  }
  // Perubahan tren (%) sepanjang jendela dari regresi linear, relatif terhadap rata-ratanya
  function trendPct(a, from, to) {
    const xs = [], ys = [];
    for (let i = from; i <= to; i++) if (a[i] != null && isFinite(a[i])) { xs.push(i); ys.push(a[i]); }
    if (xs.length < Math.max(3, Math.ceil((to - from + 1) * 0.8))) return null;
    const n = xs.length, mx = xs.reduce((p, q) => p + q, 0) / n, my = ys.reduce((p, q) => p + q, 0) / n;
    let sxy = 0, sxx = 0;
    for (let k = 0; k < n; k++) { sxy += (xs[k] - mx) * (ys[k] - my); sxx += (xs[k] - mx) ** 2; }
    if (!sxx || !my) return null;
    return (sxy / sxx) * (to - from) / my * 100;
  }

  /* ===== Harmonic pattern (XABCD) & Potential Reversal Zone ===== */
  // Rasio Fibonacci tiap pola (Carney). ab = AB/XA, bc = BC/AB, cd = CD/BC, xd = AD/XA (target xdT).
  const HARM = {
    'Gartley':   { ab: [0.55, 0.68],  bc: [0.382, 0.886], cd: [1.13, 1.618], xd: [0.76, 0.81], xdT: 0.786 },
    'Bat':       { ab: [0.382, 0.50], bc: [0.382, 0.886], cd: [1.618, 2.618], xd: [0.86, 0.91], xdT: 0.886 },
    'Alt Bat':   { ab: [0.30, 0.382], bc: [0.382, 0.886], cd: [2.0, 3.618],  xd: [1.10, 1.16], xdT: 1.13 },
    'Butterfly': { ab: [0.76, 0.81],  bc: [0.382, 0.886], cd: [1.618, 2.618], xd: [1.24, 1.42], xdT: 1.27 },
    'Crab':      { ab: [0.382, 0.618], bc: [0.382, 0.886], cd: [2.24, 3.618], xd: [1.58, 1.66], xdT: 1.618 },
    'Deep Crab': { ab: [0.86, 0.91],  bc: [0.382, 0.886], cd: [2.0, 3.618],  xd: [1.58, 1.66], xdT: 1.618 },
    'Cypher':    { ab: [0.382, 0.618], xc: [1.13, 1.414], xd: [0.76, 0.81], xdT: 0.786 }
  };
  const HARM_SLACK = 0.02;
  const inR = (v, [lo, hi], sl = HARM_SLACK) => v >= lo - sl && v <= hi + sl;

  // Zigzag dari high/low: titik balik dikonfirmasi setelah harga berbalik ≥ dev; titik terakhir sementara
  function zigzag(s, dev) {
    const n = s.c.length, piv = [];
    if (n < 3) return piv;
    let trend = 0, hi = 0, lo = 0, ei = 0;
    for (let i = 1; i < n; i++) {
      if (trend === 0) {
        if (s.h[i] > s.h[hi]) hi = i;
        if (s.l[i] < s.l[lo]) lo = i;
        if (hi > lo && s.h[hi] >= s.l[lo] * (1 + dev)) { piv.push({ i: lo, p: s.l[lo], hi: false }); trend = 1; ei = hi; }
        else if (lo > hi && s.l[lo] <= s.h[hi] * (1 - dev)) { piv.push({ i: hi, p: s.h[hi], hi: true }); trend = -1; ei = lo; }
      } else if (trend === 1) {
        if (s.h[i] >= s.h[ei]) ei = i;
        else if (s.l[i] <= s.h[ei] * (1 - dev)) { piv.push({ i: ei, p: s.h[ei], hi: true }); trend = -1; ei = i; }
      } else {
        if (s.l[i] <= s.l[ei]) ei = i;
        else if (s.h[i] >= s.l[ei] * (1 + dev)) { piv.push({ i: ei, p: s.l[ei], hi: false }); trend = 1; ei = i; }
      }
    }
    if (trend !== 0) piv.push({ i: ei, p: trend === 1 ? s.h[ei] : s.l[ei], hi: trend === 1, prov: true });
    return piv;
  }

  // Cocokkan X, A, B, C (dan D bila ada) dengan semua pola; kembalikan yang galatnya terkecil
  function harmMatch(X, A, B, C, D) {
    const bull = !X.hi, sg = bull ? 1 : -1;
    if (A.hi === X.hi || B.hi !== X.hi || C.hi === X.hi || (D && D.hi !== X.hi)) return null;
    const XA = Math.abs(A.p - X.p), AB = Math.abs(A.p - B.p), BC = Math.abs(C.p - B.p);
    if (!XA || !AB || !BC) return null;
    if (sg * (A.p - X.p) <= 0 || sg * (A.p - B.p) <= 0 || sg * (C.p - B.p) <= 0) return null;
    const ab = AB / XA, bc = BC / AB;
    let best = null;
    for (const [name, P] of Object.entries(HARM)) {
      if (!inR(ab, P.ab)) continue;
      let lo, hi, ratios = { ab, bc };
      const xdLv = (r) => A.p - sg * r * XA;
      if (P.xc) {
        // Cypher: C melampaui A (ekstensi XA 1,13–1,414), D = 0,786 retracement XC
        const xc = sg * (C.p - X.p) / XA;
        if (!inR(xc, P.xc)) continue;
        const XC = Math.abs(C.p - X.p), lv = (r) => C.p - sg * r * XC;
        [lo, hi] = [lv(P.xd[0]), lv(P.xd[1])].sort((u, v) => u - v);
        ratios = { ab, xc };
      } else {
        if (!inR(bc, P.bc) || sg * (A.p - C.p) <= 0) continue;
        const xz = [xdLv(P.xd[0]), xdLv(P.xd[1])].sort((u, v) => u - v);
        const cz = [C.p - sg * P.cd[0] * BC, C.p - sg * P.cd[1] * BC].sort((u, v) => u - v);
        lo = Math.max(xz[0], cz[0]); hi = Math.min(xz[1], cz[1]);
        if (lo > hi) continue; // proyeksi BC tidak bertemu retracement XA: geometri tidak konsisten
      }
      const tol = 0.03 * XA;
      let err = P.xc ? Math.abs(ratios.xc - (P.xc[0] + P.xc[1]) / 2) : Math.abs(bc - 0.618) * 0.3;
      err += Math.abs(ab - (P.ab[0] + P.ab[1]) / 2);
      if (D) {
        if (D.p < lo - tol || D.p > hi + tol) continue;
        const xd = P.xc ? Math.abs(C.p - D.p) / Math.abs(C.p - X.p) : Math.abs(A.p - D.p) / XA;
        ratios.xd = xd; ratios.cd = Math.abs(C.p - D.p) / BC;
        err += Math.abs(xd - P.xdT) * 2;
      }
      if (!best || err < best.err) best = { name, bull, err, lo, hi, ratios };
    }
    return best;
  }

  // Cari pola harmonik pada beberapa skala zigzag. Hasil: maks. 2 pola selesai + 1 pola yang sedang menuju PRZ
  const harmCache = new WeakMap();
  function computeHarmonics(s) {
    if (harmCache.has(s)) return harmCache.get(s);
    const n = s.c.length;
    let rp = 0, k = 0;
    for (let i = Math.max(1, n - 150); i < n; i++) { rp += (s.h[i] - s.l[i]) / s.c[i - 1]; k++; }
    rp = k ? rp / k : 0.02;
    const found = new Map();
    for (const m of [2.5, 4, 6]) {
      const piv = zigzag(s, Math.max(0.006, rp * m));
      // Pola selesai: D adalah titik balik (titik terakhir boleh sementara)
      for (let j = 4; j < piv.length; j++) {
        const [X, A, B, C, D] = piv.slice(j - 4, j + 1);
        const h = harmMatch(X, A, B, C, D);
        if (!h) continue;
        const key = 'D' + D.i;
        if (!found.has(key) || found.get(key).err > h.err) found.set(key, { ...h, pts: [X, A, B, C, D], done: true, scale: m });
      }
      // Pola berjalan: C sudah terkonfirmasi, kaki C→D sedang berlangsung dan belum sampai PRZ
      if (piv.length >= 5 && piv[piv.length - 1].prov) {
        const [X, A, B, C] = piv.slice(-5, -1), E = piv[piv.length - 1];
        const h = harmMatch(X, A, B, C, null);
        if (h) {
          const reached = h.bull ? E.p <= h.hi : E.p >= h.lo;
          const mid = (h.lo + h.hi) / 2, prog = Math.abs(C.p - E.p) / Math.abs(C.p - mid);
          // C masih baru (≤ 40 bar) dan kaki C→D sudah berjalan ≥ 25% menuju PRZ
          if (!reached && n - 1 - C.i <= 40 && prog >= 0.25) {
            const key = 'C' + C.i;
            if (!found.has(key) || found.get(key).err > h.err) found.set(key, { ...h, pts: [X, A, B, C], done: false, scale: m, ext: E });
          }
        }
      }
    }
    const all = [...found.values()];
    // Status pola selesai: dibandingkan dengan harga setelah D
    for (const h of all) {
      if (!h.done) { h.status = 'Menuju PRZ'; continue; }
      const D = h.pts[4], A = h.pts[1], XA = Math.abs(A.p - h.pts[0].p), AD = Math.abs(A.p - D.p);
      h.t1 = D.p + (h.bull ? 1 : -1) * 0.382 * AD; h.t2 = D.p + (h.bull ? 1 : -1) * 0.618 * AD;
      h.stop = h.bull ? h.lo - 0.05 * XA : h.hi + 0.05 * XA;
      const px = s.c[n - 1];
      let st = px >= h.lo && px <= h.hi ? 'Di PRZ' : 'Aktif';
      for (let i = D.i + 1; i < n; i++) {
        if (h.bull ? s.l[i] < h.stop : s.h[i] > h.stop) { st = 'Batal'; break; }
        if (h.bull ? s.h[i] >= h.t2 : s.l[i] <= h.t2) { st = 'Target 2 tercapai'; break; }
        if (h.bull ? s.h[i] >= h.t1 : s.l[i] <= h.t1) st = 'Target 1 tercapai';
      }
      h.status = st;
    }
    // Pilih: pola berjalan terbaru + dua pola selesai terbaru yang tidak saling tumpang tindih
    const done = all.filter(h => h.done && h.pts[4].i >= n - 100).sort((a, b) => b.pts[4].i - a.pts[4].i);
    const pick = [];
    for (const h of done) { if (pick.length >= 2) break; if (pick.every(q => h.pts[4].i < q.pts[0].i || h.pts[0].i > q.pts[4].i)) pick.push(h); }
    const live = all.filter(h => !h.done).sort((a, b) => b.pts[3].i - a.pts[3].i || a.err - b.err)[0];
    const out = live ? [live, ...pick.filter(h => h.pts[4].i < live.pts[0].i || h.pts[4].i > live.pts[3].i)] : pick;
    out.all = all; // semua pola yang ditemukan (untuk trade idea), out sendiri untuk tampilan
    harmCache.set(s, out);
    return out;
  }

  // ===== Trade idea beli: harga di PRZ bullish (PRZ Area) + bullish atau hidden bullish divergence aktif =====
  function tradeIdea(s, prz, div) {
    if (!prz || !prz.bull) return null;
    const dvs = [div.regular, div.hidden].filter(Boolean);
    if (!dvs.length) return null;
    const n = s.c.length - 1, c = s.c[n];
    const why = [];
    let sc = 60;
    if (div.regular) { sc += 15; why.push('div'); }
    if (div.hidden) { sc += div.regular ? 5 : 10; why.push('hdiv'); }
    if (dvs.some(d => d.confirmed)) sc += 5;
    sc += Math.round(10 * Math.max(0, Math.min(1, 1 - prz.pos)));  // makin dekat batas bawah PRZ makin tinggi
    const risk = c - prz.stop;
    return { name: prz.name, score: Math.min(100, sc), entry: c, stop: prz.stop, t1: prz.t1, t2: prz.t2,
      rr1: risk > 0 ? (prz.t1 - c) / risk : null, rr2: risk > 0 ? (prz.t2 - c) / risk : null,
      lo: prz.lo, hi: prz.hi, dIdx: prz.dIdx, why, riskPct: risk / c * 100 };
  }

  // ===== PRZ Area: harga penutupan terakhir berada di dalam PRZ pola harmonik yang baru selesai =====
  function przArea(s, p) {
    const n = s.c.length - 1, c = s.c[n];
    let best = null;
    for (const h of computeHarmonics(s).all) {
      if (!h.done || h.status === 'Batal') continue;
      const D = h.pts[4];
      if (n - D.i > p.przAge) continue;
      if (h.hi / h.lo - 1 > p.przMaxWidth / 100) continue;       // PRZ terlalu lebar bukan zona yang berguna
      // Di dalam PRZ, atau baru memantul sedikit (≤ przTol %) ke arah pembalikan
      if (h.bull ? (c < h.lo || c > h.hi * (1 + p.przTol / 100)) : (c > h.hi || c < h.lo * (1 - p.przTol / 100))) continue;
      const pos = h.hi > h.lo ? (c - h.lo) / (h.hi - h.lo) : 0.5; // 0 = batas bawah, 1 = batas atas (>1 / <0 = baru memantul keluar)
      const cand = { name: h.name, bull: h.bull, lo: h.lo, hi: h.hi, dIdx: D.i, age: n - D.i, pos, stop: h.stop, t1: h.t1, t2: h.t2, err: h.err };
      // utamakan pola bullish, lalu D terbaru, lalu rasio paling rapi
      if (!best || (cand.bull && !best.bull) || (cand.bull === best.bull && (cand.dIdx > best.dIdx || (cand.dIdx === best.dIdx && cand.err < best.err)))) best = cand;
    }
    return best;
  }

  function analyze(s, p) {
    const { c, l } = s;
    const e = ema(c, p.emaLen);
    const r = rsi(c, p.rsiLen);
    const piv = pivotLows(l, p.pivL, p.pivR, p.provisional);
    const div = findDivergence(l, r, piv, p);
    const bdiv = findBearDivergence(s.h, r, pivotHighs(s.h, p.pivL, p.pivR, p.provisional), p);
    div.bear = bdiv.bear; div.hbear = bdiv.hbear;
    const st = emaState(c, l, e, p);
    const last = c.length - 1;

    let score = 0;
    if (st.status === 'touch') score += 3;
    else if (st.status === 'near') score += 1.5;
    const d = div.regular || div.hidden;
    if (div.regular) score += 2.5;
    if (div.hidden) score += 2.5;
    if (div.regular && div.hidden) score -= 2;
    // Konfluensi: pivot kedua divergensi berada di zona EMA
    let confluence = false;
    for (const x of [div.regular, div.hidden]) {
      if (x && e[x.i2] != null && Math.abs(x.low2 / e[x.i2] - 1) * 100 <= p.tol * 2) confluence = true;
    }
    if (confluence) score += 1.5;
    if (st.slope != null && st.slope > 0) score += 0.5;
    if (d && d.confirmed) score += 0.5;

    let volRatio = null;
    if (s.v && last >= 20) {
      let sv = 0;
      for (let j = last - 20; j < last; j++) sv += s.v[j] || 0;
      if (sv > 0 && s.v[last] > 0) volRatio = s.v[last] / (sv / 20);
    }
    // MACD: nilai terakhir dan persilangan terakhir garis MACD dengan garis sinyal
    const md = macd(c, p.macdFast, p.macdSlow, p.macdSig);
    let macdCross = null;
    for (let i = last; i > 0 && i > last - 60; i--) {
      if (md.h[i] == null || md.h[i - 1] == null) break;
      if ((md.h[i] > 0) !== (md.h[i - 1] > 0)) { macdCross = { up: md.h[i] > 0, age: last - i }; break; }
    }
    const prz = s.o ? przArea(s, p) : null;
    const idea = prz ? tradeIdea(s, prz, div) : null;
    return {
      close: c[last], rsi: r[last], date: s.t[last], bars: c.length, volRatio,
      macd: md.m[last], macdSig: md.s[last], macdHist: md.h[last], macdCross, idea, prz,
      ...st, div, confluence, score: Math.round(score * 10) / 10,
      series: { e, r, md }
    };
  }

  // ===== Data contoh sintetis (deterministik) =====
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  function synth(seed, knots, noise) {
    const rand = rng(seed);
    const pts = [];
    for (let k = 0; k < knots.length - 1; k++) {
      const [x0, y0] = knots[k], [x1, y1] = knots[k + 1];
      for (let x = x0; x < x1; x++) {
        const t = (x - x0) / (x1 - x0);
        const ease = 0.5 - 0.5 * Math.cos(Math.PI * t);
        pts.push(y0 + (y1 - y0) * ease);
      }
    }
    pts.push(knots[knots.length - 1][1]);
    const t = [], o = [], h = [], l = [], c = [], v = [];
    const d = new Date(Date.UTC(2025, 3, 1));
    let prev = pts[0];
    for (let i = 0; i < pts.length; i++) {
      do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
      const base = pts[i] * (1 + (rand() - 0.5) * noise);
      const op = prev * (1 + (rand() - 0.5) * noise * 0.6);
      const cl = base;
      const hi = Math.max(op, cl) * (1 + rand() * noise * 0.7);
      const lo = Math.min(op, cl) * (1 - rand() * noise * 0.7);
      t.push(d.toISOString().slice(0, 10));
      o.push(+op.toFixed(0)); h.push(+hi.toFixed(0)); l.push(+lo.toFixed(0)); c.push(+cl.toFixed(0));
      v.push(Math.round(5e6 + rand() * 2e7));
      prev = cl;
    }
    return { t, o, h, l, c, v };
  }

  function demoDataset() {
    const S = {};
    // Koreksi ke EMA200 + hidden bullish divergence (setup lengkap)
    S.DEMO1 = synth(118725, [[0, 1000], [230, 1900], [290, 2050], [311, 1803], [324, 1932], [337, 1828], [338, 1845]], 0.0136);
    // Koreksi ke EMA200 + bullish divergence reguler (setup lengkap)
    S.DEMO2 = synth(454778, [[0, 4000], [240, 6800], [290, 7100], [317, 6483], [326, 6697], [332, 6348], [335, 6459]], 0.0075);
    // Tren turun dengan divergensi reguler, di bawah EMA200
    S.DEMO3 = synth(2, [[0, 3000], [200, 2600], [300, 1900], [365, 1700]], 0.012);
    // Mendekati EMA200 dari atas
    S.DEMO4 = synth(93, [[0, 800], [250, 1400], [320, 1560], [362, 1440]], 0.025);
    // Tren naik kuat, jauh di atas EMA200
    S.DEMO5 = synth(1, [[0, 500], [200, 700], [360, 1150]], 0.012);
    // Menyentuh EMA200 tanpa divergensi
    S.DEMO6 = synth(777418, [[0, 9000], [240, 12500], [300, 13200], [349, 12244], [351, 12350]], 0.0133);
    // Sudah jatuh di bawah EMA200
    S.DEMO7 = synth(79, [[0, 2200], [260, 3100], [310, 3150], [350, 2650], [362, 2600]], 0.01);
    // Mendekati EMA200 + hidden bullish divergence (siaga)
    S.DEMO8 = synth(827963, [[0, 1500], [250, 2500], [290, 2700], [328, 2429], [335, 2507], [341, 2467], [343, 2465]], 0.0172);
    return { generated: new Date().toISOString(), source: 'Data contoh sintetis', demo: true, series: S };
  }

  return { ema, rsi, pivotLows, pivotHighs, findDivergence, findBearDivergence, emaState, analyze, macd, trendPct, computeHarmonics, zigzag, harmMatch, HARM, DEFAULTS, demoDataset };
})();
if (typeof module !== 'undefined') module.exports = Engine;
