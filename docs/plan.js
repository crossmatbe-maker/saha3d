// Saha 3D — plan dosyası okuyucu (DXF). Tarayıcıda çalışır; dosya hiçbir yere gönderilmez.
// Çıktı: katman başına çizgi parçaları ve kapalı halkalar (çizim biriminde, plan merkezine göre).

const BIRIM = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 14: 0.1 };          // $INSUNITS -> metre
const carp = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const AYNA = [-1, 0, 0, 1, 0, 0];                                                   // ekstrüzyon (0,0,-1): OCS x ekseni ters

function metin(buf) {
  const u = new Uint8Array(buf);
  if (new TextDecoder('latin1').decode(u.subarray(0, 22)).startsWith('AutoCAD Binary DXF')) throw new Error('Bu dosya ikili (binary) DXF. CAD programında "Farklı Kaydet → AutoCAD 2013 DXF (ASCII)" seçin.');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u); } catch { return new TextDecoder('windows-1252').decode(u); }
}

function yay(p, q, b, out) {                                 // LWPOLYLINE "bulge": p'den q'ya yay, q dahil
  const dx = q[0] - p[0], dy = q[1] - p[1], c = Math.hypot(dx, dy);
  if (!c || Math.abs(b) < 1e-9) { out.push(q); return; }
  const th = 4 * Math.atan(b), r = c / (2 * Math.sin(th / 2)), h = r * Math.cos(th / 2);
  const cx = (p[0] + q[0]) / 2 - (dy / c) * h, cy = (p[1] + q[1]) / 2 + (dx / c) * h, a0 = Math.atan2(p[1] - cy, p[0] - cx), n = Math.max(2, Math.ceil(Math.abs(th) / (Math.PI / 24)));
  for (let k = 1; k < n; k++) { const a = a0 + (th * k) / n; out.push([cx + Math.abs(r) * Math.cos(a), cy + Math.abs(r) * Math.sin(a)]); }
  out.push(q);
}
function yayAci(cx, cy, r, a0, a1) {                         // derece, a0'dan a1'e (işaretli süpürme)
  const sw = ((a1 - a0) * Math.PI) / 180, n = Math.max(2, Math.ceil(Math.abs(sw) / (Math.PI / 24))), o = [];
  for (let k = 0; k <= n; k++) { const a = (a0 * Math.PI) / 180 + (sw * k) / n; o.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return o;
}
const kapali = (pts) => { const a = pts[0], b = pts[pts.length - 1]; return pts.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6 * (1 + Math.abs(a[0]) + Math.abs(a[1])); };

export function dxfCoz(text) {
  const L = text.split(/\r\n|\r|\n/), N = L.length - 1;
  let i = 0; while (i < N && L[i].trim() === '') i++;
  const header = {}, katTablo = {}, bloklar = {}, modeller = [];
  let bolum = '', blok = null, e = null, sonPoly = null;
  const bitir = () => {
    if (!e) return; const x = e; e = null;
    if (x.t === 'VERTEX') { if (sonPoly) sonPoly.v.push(x); return; }
    if (x.t === 'SEQEND') { sonPoly = null; return; }
    if (x.t === 'POLYLINE') { x.v = []; sonPoly = x; } else if (x.t !== 'ATTRIB') sonPoly = null;
    if (bolum === 'BLOCKS') { if (x.t === 'BLOCK') blok = { ad: '', bx: 0, by: 0, e: [], g: x.g }; else if (x.t === 'ENDBLK') { if (blok) { for (let k = 0; k < blok.g.length; k += 2) { const c = blok.g[k], v = blok.g[k + 1]; if (c === 2) blok.ad = v; else if (c === 10) blok.bx = +v; else if (c === 20) blok.by = +v; } bloklar[blok.ad.toUpperCase()] = blok; } blok = null; } else if (blok) blok.e.push(x); }
    else if (bolum === 'ENTITIES') modeller.push(x);
    else if (bolum === 'TABLES' && x.t === 'LAYER') { let ad = '', renk = 7, bay = 0; for (let k = 0; k < x.g.length; k += 2) { const c = x.g[k], v = x.g[k + 1]; if (c === 2) ad = v; else if (c === 62) renk = +v; else if (c === 70) bay = +v; } if (ad) katTablo[ad] = { kapali: renk < 0 || (bay & 1) === 1 }; }
  };
  let hDeg = '';
  for (; i < N; i += 2) {
    const c = parseInt(L[i], 10), v = L[i + 1]; if (Number.isNaN(c)) continue;
    if (c === 0) {
      bitir(); const t = v.trim().toUpperCase();
      if (t === 'SECTION') { bolum = '?'; continue; } if (t === 'ENDSEC') { bolum = ''; continue; } if (t === 'EOF') break;
      e = { t, g: [] }; continue;
    }
    if (bolum === '?' && c === 2) { bolum = v.trim().toUpperCase(); continue; }
    if (bolum === 'HEADER') { if (c === 9) hDeg = v.trim(); else if (hDeg && header[hDeg] === undefined) header[hDeg] = v.trim(); continue; }
    if (e) e.g.push(c, c === 2 || c === 8 || c === 1 ? v.trim() : v);
  }
  bitir();

  const kat = new Map();                                     // ad -> { cizgi: [[pts]], halka: [[pts]] }
  const K = (ad) => { let k = kat.get(ad); if (!k) kat.set(ad, (k = { yol: [] })); return k; };
  const sayac = { atlanan: {} };
  let taramaNo = 0;
  const yaz = (ad, pts, xf, kapat, grup = 0) => {
    if (pts.length < 2) return; const o = new Array(pts.length);
    for (let k = 0; k < pts.length; k++) { const p = pts[k]; o[k] = [xf[0] * p[0] + xf[2] * p[1] + xf[4], xf[1] * p[0] + xf[3] * p[1] + xf[5]]; }
    if (kapat && !kapali(o)) o.push(o[0].slice());
    for (const p of o) if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return;
    o.grup = grup; K(ad).yol.push(o);
  };
  const al = (g) => { const m = {}; for (let k = 0; k < g.length; k += 2) if (m[g[k]] === undefined) m[g[k]] = g[k + 1]; return m; };
  const tarama = (g, ad, xf) => {                           // HATCH sınır yolları
    let k = g.indexOf(91); while (k >= 0 && k % 2) k = g.indexOf(91, k + 1); if (k < 0) return;
    const n = +g[k + 1], no = ++taramaNo; k += 2;
    for (let y = 0; y < n && k < g.length; y++) {
      while (k < g.length && g[k] !== 92) { if (g[k] === 75) return; k += 2; } if (k >= g.length) return;
      const bay = +g[k + 1]; k += 2; const pts = []; let tamam = true;
      if (bay & 2) {
        let bulge = 0, nv = 0; while (k < g.length && g[k] !== 93) { if (g[k] === 72) bulge = +g[k + 1]; k += 2; } nv = +g[k + 1]; k += 2;
        const V = []; for (let s = 0; s < nv && k < g.length; s++) { const v = [0, 0, 0]; if (g[k] === 10) { v[0] = +g[k + 1]; k += 2; } if (g[k] === 20) { v[1] = +g[k + 1]; k += 2; } if (bulge && g[k] === 42) { v[2] = +g[k + 1]; k += 2; } V.push(v); }
        if (V.length) { pts.push([V[0][0], V[0][1]]); for (let s = 0; s < V.length; s++) { const a = V[s], b = V[(s + 1) % V.length]; yay([a[0], a[1]], [b[0], b[1]], a[2], pts); } }
      } else {
        while (k < g.length && g[k] !== 93) k += 2; const ne = +g[k + 1]; k += 2;
        for (let s = 0; s < ne && k < g.length && tamam; s++) {
          while (k < g.length && g[k] !== 72) k += 2; const tip = +g[k + 1]; k += 2; const m = {};
          const oku = (kodlar) => { for (const c of kodlar) { if (g[k] === c) { m[c] = +g[k + 1]; k += 2; } } };
          if (tip === 1) { oku([10, 20, 11, 21]); pts.push([m[10], m[20]], [m[11], m[21]]); }
          else if (tip === 2) { oku([10, 20, 40, 50, 51, 73]); const a = m[73] ? yayAci(m[10], m[20], m[40], m[50], m[51] < m[50] ? m[51] + 360 : m[51]) : yayAci(m[10], m[20], m[40], -m[50], -(m[51] < m[50] ? m[51] + 360 : m[51])); pts.push(...a); }
          else tamam = false;                                   // elips ve spline kenarlı tarama atlanır
        }
      }
      if (tamam && pts.length >= 3) yaz(ad, pts, xf, true, no); else if (!tamam) sayac.atlanan.HATCH = (sayac.atlanan.HATCH || 0) + 1;
    }
  };
  const ciz = (x, xf, ustKat, derin) => {
    const m = al(x.g); if (+m[67] === 1) return;             // kâğıt uzayı
    const ad = ustKat != null && (m[8] === '0' || m[8] === undefined) ? ustKat : m[8] || '0', ocs = +m[230] < 0 ? carp(xf, AYNA) : xf;
    switch (x.t) {
      case 'LINE': yaz(ad, [[+m[10], +m[20]], [+m[11], +m[21]]], xf); break;
      case 'LWPOLYLINE': { const V = []; let v = null; for (let k = 0; k < x.g.length; k += 2) { const c = x.g[k]; if (c === 10) { v = [+x.g[k + 1], 0, 0]; V.push(v); } else if (v && c === 20) v[1] = +x.g[k + 1]; else if (v && c === 42) v[2] = +x.g[k + 1]; }
        if (V.length < 2) break; const kap = (+m[70] & 1) === 1, pts = [[V[0][0], V[0][1]]]; for (let s = 0; s < V.length - (kap ? 0 : 1); s++) { const a = V[s], b = V[(s + 1) % V.length]; yay([a[0], a[1]], [b[0], b[1]], a[2], pts); } yaz(ad, pts, ocs, kap); break; }
      case 'POLYLINE': { if (+m[70] & 64) break; const V = (x.v || []).map((q) => { const n = al(q.g); return [+n[10] || 0, +n[20] || 0, +n[42] || 0, +n[70] || 0]; }).filter((q) => !(q[3] & 16));
        if (V.length < 2) break; const kap = (+m[70] & 1) === 1, pts = [[V[0][0], V[0][1]]]; for (let s = 0; s < V.length - (kap ? 0 : 1); s++) { const a = V[s], b = V[(s + 1) % V.length]; yay([a[0], a[1]], [b[0], b[1]], a[2], pts); } yaz(ad, pts, ocs, kap); break; }
      case 'ARC': yaz(ad, yayAci(+m[10], +m[20], +m[40], +m[50], +m[51] < +m[50] ? +m[51] + 360 : +m[51]), ocs); break;
      case 'CIRCLE': yaz(ad, yayAci(+m[10], +m[20], +m[40], 0, 360), ocs, true); break;
      case 'ELLIPSE': { const cx = +m[10], cy = +m[20], mx = +m[11], my = +m[21], r = +m[40] || 1, t0 = m[41] === undefined ? 0 : +m[41], t1 = m[42] === undefined ? 2 * Math.PI : +m[42], sw = t1 > t0 ? t1 - t0 : t1 - t0 + 2 * Math.PI, n = Math.max(8, Math.ceil(sw / (Math.PI / 24))), pts = [];
        for (let k = 0; k <= n; k++) { const t = t0 + (sw * k) / n; pts.push([cx + mx * Math.cos(t) - my * r * Math.sin(t), cy + my * Math.cos(t) + mx * r * Math.sin(t)]); } yaz(ad, pts, ocs); break; }
      case 'SPLINE': { const fit = [], ctl = []; let v = null; for (let k = 0; k < x.g.length; k += 2) { const c = x.g[k]; if (c === 10) { v = [+x.g[k + 1], 0]; ctl.push(v); } else if (c === 11) { v = [+x.g[k + 1], 0]; fit.push(v); } else if (v && (c === 20 || c === 21)) v[1] = +x.g[k + 1]; } yaz(ad, fit.length > 1 ? fit : ctl, xf, (+m[70] & 1) === 1); break; }
      case 'HATCH': tarama(x.g, ad, ocs); break;
      case 'INSERT': { const b = bloklar[String(m[2] || '').toUpperCase()]; if (!b || derin > 8) break;
        const a = ((+m[50] || 0) * Math.PI) / 180, sx = m[41] === undefined ? 1 : +m[41], sy = m[42] === undefined ? 1 : +m[42], co = Math.cos(a), si = Math.sin(a);
        const yer = carp(ocs, carp([co * sx, si * sx, -si * sy, co * sy, +m[10] || 0, +m[20] || 0], [1, 0, 0, 1, -b.bx, -b.by]));
        for (const y of b.e) ciz(y, yer, ad, derin + 1); break; }
      default: sayac.atlanan[x.t] = (sayac.atlanan[x.t] || 0) + 1;
    }
  };
  for (const x of modeller) ciz(x, [1, 0, 0, 1, 0, 0], null, 0);

  // merkez ve boyut: uzakta unutulmuş nesneler (0,0'daki çizgi gibi) hesabı bozmasın diye ortanca çevresindeki küme alınır
  const xs = [], ys = []; let nseg = 0;
  for (const k of kat.values()) for (const y of k.yol) nseg += y.length - 1;
  if (!nseg) throw new Error('DXF dosyasında çizgi bulunamadı (model uzayı boş).');
  const adim = Math.max(1, Math.floor(nseg / 200000));
  for (const k of kat.values()) for (const y of k.yol) for (let s = 0; s < y.length; s += adim) { xs.push(y[s][0]); ys.push(y[s][1]); }
  const yuz = (a, p) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
  const mx = yuz(xs, 0.5), my = yuz(ys, 0.5), uz = xs.map((x, k) => Math.hypot(x - mx, ys[k] - my)), sinir = 3 * yuz(uz, 0.9) + 1e-9;
  let x0 = 1e300, x1 = -1e300, y0 = 1e300, y1 = -1e300, uzak = 0;
  for (let k = 0; k < xs.length; k++) { if (uz[k] > sinir) { uzak++; continue; } x0 = Math.min(x0, xs[k]); x1 = Math.max(x1, xs[k]); y0 = Math.min(y0, ys[k]); y1 = Math.max(y1, ys[k]); }
  const o = [(x0 + x1) / 2, (y0 + y1) / 2], cap = Math.hypot(x1 - x0, y1 - y0);
  const ins = +header.$INSUNITS || 0; let birim = BIRIM[ins] || 0, birimKaynak = birim ? 'dosya' : 'tahmin';
  if (!birim || cap * birim < 8 || cap * birim > 6000) { birim = cap > 20000 ? 0.001 : cap > 2000 ? 0.01 : 1; birimKaynak = 'tahmin'; }
  const katmanlar = [...kat.entries()].map(([ad, k]) => {
    let n = 0; for (const y of k.yol) n += y.length - 1;
    const seg = new Float32Array(n * 4), halka = [], grup = []; let j = 0;
    for (const y of k.yol) { for (let s = 1; s < y.length; s++) { seg[j++] = y[s - 1][0] - o[0]; seg[j++] = y[s - 1][1] - o[1]; seg[j++] = y[s][0] - o[0]; seg[j++] = y[s][1] - o[1]; }
      if (kapali(y)) { const h = new Float32Array((y.length - 1) * 2); for (let s = 0; s < y.length - 1; s++) { h[2 * s] = y[s][0] - o[0]; h[2 * s + 1] = y[s][1] - o[1]; } halka.push(h); grup.push(y.grup); } }
    return { ad, n, seg, halka, grup, kapali: !!(katTablo[ad] && katTablo[ad].kapali) };
  }).filter((k) => k.n).sort((a, b) => b.n - a.n);
  return { o, cap, birim, birimKaynak, insunits: ins, katmanlar, nseg, uzak, atlanan: sayac.atlanan };
}

export async function dxfOku(file) {
  const ad = file.name || 'plan.dxf';
  if (/\.dwg$/i.test(ad)) throw new Error('DWG dosyası tarayıcıda açılamıyor. CAD programında "Farklı Kaydet → AutoCAD 2013 DXF" ile kaydedip o dosyayı yükleyin.');
  if (/\.pdf$/i.test(ad)) throw new Error('PDF\'te katman ve gerçek ölçü bilgisi yok; çizim ondan otomatik çıkarılamıyor. Planı DXF olarak yükleyin.');
  if (file.size > 80e6) throw new Error('Dosya 80 MB\'den büyük. Yalnızca vaziyet planını içeren daha küçük bir DXF kaydedin.');
  const p = dxfCoz(metin(await file.arrayBuffer())); p.ad = ad; return p;
}

// ---- Belçika Lambert 72 (EPSG:31370) -> Lambert 2008 (EPSG:3812)
const RAD = Math.PI / 180, dms = (d, m, s) => (d + m / 60 + s / 3600) * RAD;
function lcc(a, f, p1, p2, p0, l0, FE, FN) {
  const e = Math.sqrt(2 * f - f * f), m = (p) => Math.cos(p) / Math.sqrt(1 - e * e * Math.sin(p) ** 2), t = (p) => Math.tan(Math.PI / 4 - p / 2) / ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2);
  const n = (Math.log(m(p1)) - Math.log(m(p2))) / (Math.log(t(p1)) - Math.log(t(p2))), F = m(p1) / (n * t(p1) ** n), r0 = Math.abs(p0 - Math.PI / 2) < 1e-12 ? 0 : a * F * t(p0) ** n;
  return {
    ileri: (lat, lon) => { const r = a * F * t(lat) ** n, th = n * (lon - l0); return [FE + r * Math.sin(th), FN + r0 - r * Math.cos(th)]; },
    geri: (E, Nn) => { const dx = E - FE, dy = r0 - (Nn - FN), r = Math.sign(n) * Math.hypot(dx, dy), tt = (r / (a * F)) ** (1 / n), lon = Math.atan2(dx, dy) / n + l0; let lat = Math.PI / 2 - 2 * Math.atan(tt);
      for (let k = 0; k < 8; k++) lat = Math.PI / 2 - 2 * Math.atan(tt * ((1 - e * Math.sin(lat)) / (1 + e * Math.sin(lat))) ** (e / 2)); return [lat, lon]; },
  };
}
const L72 = lcc(6378388, 1 / 297, dms(49, 50, 0.00204), dms(51, 10, 0.00204), Math.PI / 2, dms(4, 22, 2.952), 150000.013, 5400088.438);
const L08 = lcc(6378137, 1 / 298.257222101, dms(49, 50, 0), dms(51, 10, 0), dms(50, 47, 52.134), dms(4, 21, 33.177), 649328, 665262);
export function l72to08(E, N) {
  const [lat, lon] = L72.geri(E, N), a = 6378388, f = 1 / 297, e2 = 2 * f - f * f, nu = a / Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
  const X = nu * Math.cos(lat) * Math.cos(lon), Y = nu * Math.cos(lat) * Math.sin(lon), Z = nu * (1 - e2) * Math.sin(lat);
  const s = 1 - 1.2747e-6, as = RAD / 3600, rx = 0.3366 * as, ry = -0.457 * as, rz = 1.8422 * as;        // konum vektörü dönüşümü (EPSG:15929 ters işaretli)
  const X2 = -106.8686 + s * (X - rz * Y + ry * Z), Y2 = 52.2978 + s * (rz * X + Y - rx * Z), Z2 = -103.7239 + s * (-ry * X + rx * Y + Z);
  const a2 = 6378137, f2 = 1 / 298.257222101, e22 = 2 * f2 - f2 * f2, p = Math.hypot(X2, Y2), lon2 = Math.atan2(Y2, X2); let lat2 = Math.atan2(Z2, p * (1 - e22));
  for (let k = 0; k < 6; k++) { const nu2 = a2 / Math.sqrt(1 - e22 * Math.sin(lat2) ** 2); lat2 = Math.atan2(Z2 + e22 * nu2 * Math.sin(lat2), p); }
  return L08.ileri(lat2, lon2);
}
// plan merkezi (metre) bir Belçika koordinat sistemine düşüyor mu? -> Lambert 2008'e çeviren işlev
export function koordinatSistemi(x, y, kokenL08, menzil = 3000) {
  const yakin = (p) => Math.hypot(p[0] - kokenL08[0], p[1] - kokenL08[1]) < menzil;
  if (yakin([x, y])) return { ad: 'Lambert 2008', cevir: (a, b) => [a, b] };
  if (x > 15000 && x < 310000 && y > 15000 && y < 250000 && yakin(l72to08(x, y))) return { ad: 'Lambert 72', cevir: l72to08 };
  return null;
}
