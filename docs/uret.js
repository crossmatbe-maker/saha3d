// Saha 3D - adresten saha verisi üretimi (tamamı tarayıcıda).
// Kaynak: Service public de Wallonie (geoservices.wallonie.be) - ICAR adres, CADMAP kadastro, PICC topoğrafya, LiDAR MNS/MNT.
// Koordinatlar Lambert 2008 (EPSG:3812); sahne yerel eksende: x = doğu, y = kuzey, adres noktası (0,0).
/* global jsts, Delaunator */
const A = 'https://geoservices.wallonie.be/arcgis/rest/services';
const PICC = `${A}/TOPOGRAPHIE/PICC_VDIFF/MapServer`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (v) => Math.round(v * 100) / 100;

async function get(url, params, tries = 4) {
  const u = `${url}?${new URLSearchParams(params)}`;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      if (d.error) throw new Error(d.error.message || 'servis hatası');
      return d;
    } catch (e) {
      if (i >= tries - 1) throw new Error(`Harita servisine ulaşılamadı (${e.message}).`);
      await sleep(1500 * (i + 1));
    }
  }
}

async function query(url, { where = '1=1', bbox = null, fields = '*', z = true, sr = 3812 } = {}) {
  const out = [];
  for (let off = 0; ;) {
    const p = { where, outFields: fields, outSR: sr, f: 'json', returnZ: z ? 'true' : 'false', resultOffset: off, resultRecordCount: 1000, orderByFields: 'OBJECTID' };
    if (bbox) Object.assign(p, { geometry: bbox.map((v) => v.toFixed(2)).join(','), geometryType: 'esriGeometryEnvelope', inSR: 3812, spatialRel: 'esriSpatialRelIntersects' });
    const d = await get(`${url}/query`, p);
    const fs = d.features || [];
    out.push(...fs);
    if (fs.length < 1000 && !d.exceededTransferLimit) return out;
    off += fs.length;
  }
}

async function identify(service, x, y) {
  try {
    const d = await get(`${A}/RELIEF/${service}/MapServer/identify`, {
      geometry: `${x.toFixed(2)},${y.toFixed(2)}`, geometryType: 'esriGeometryPoint', sr: 3812, tolerance: 1,
      mapExtent: `${x - 20},${y - 20},${x + 20},${y + 20}`, imageDisplay: '80,80,96', returnGeometry: 'false', f: 'json' }, 3);
    const v = parseFloat(d.results[0].attributes['Stretch.Pixel Value']);
    return Number.isFinite(v) ? v : null;
  } catch { return null; }
}

async function pool(items, fn, n, tick) {
  const out = new Array(items.length); let k = 0, done = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (k < items.length) { const i = k++; out[i] = await fn(items[i]); done++; if (tick && done % 20 === 0) tick(done / items.length); }
  }));
  return out;
}

// ---- küçük geometri yardımcıları
const area = (r) => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return Math.abs(s / 2); };
const inside = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; } return c; };
const segDist = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)); return Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y); };
const ringDist = (r, x, y) => { let d = 1e9; for (let i = 0, j = r.length - 1; i < r.length; j = i++) d = Math.min(d, segDist(x, y, r[j], r[i])); return d; };
const pathLen = (p) => { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; };
const alongPath = (p, d) => { for (let i = 1; i < p.length; i++) { const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (d <= l || i === p.length - 1) { const t = l ? Math.min(1, d / l) : 0; return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t]; } d -= l; } return p[0]; };
const rng = (seed) => { let s = seed; return () => ((s = (s * 16807 + 11) % 2147483647) / 2147483647); };

export function adresCoz(t) {
  const m = /^\s*(.+?)[\s,]+(\d+\s?[A-Za-z]?)\s*[,\s]\s*(?:B-?\s*)?(?:(\d{4})\s+)?(.+?)\s*$/.exec(t || '');
  if (!m) throw new Error('Adres anlaşılamadı. Örnek: Rue Neuve 17, 4710 Lontzen');
  return { rue: m[1], numero: m[2].replace(/\s/g, ''), cp: m[3] || null, commune: m[4] };
}

export async function uret(adresMetni, log, R = 400) {
  const q = (t) => t.replace(/'/g, "''");
  // 1.1 Konum ---------------------------------------------------------------
  const a = adresCoz(adresMetni);
  const yer = `(${a.cp ? `CODE_POSTAL='${a.cp}' OR ` : ''}UPPER(COM_NM)=UPPER('${q(a.commune)}') OR UPPER(COM_NM_ALT)=UPPER('${q(a.commune)}') OR UPPER(ZONE_ADRES)=UPPER('${q(a.commune)}'))`;   // posta kodu veya belediye: alt bölgenin kodu farklı olabilir (Herstal 4040, Vottem 4041)
  const U = `${A}/DONNEES_BASE/ICAR_ADR_PT/MapServer/1`;
  const where = `(UPPER(RUE_NM)=UPPER('${q(a.rue)}') OR UPPER(RUE_NM_ALT)=UPPER('${q(a.rue)}')) AND ${yer} AND ADR_NUMERO='${q(a.numero)}'`;
  log('Adres resmi kayıtta aranıyor…', 0.02);
  const fs = await query(U, { where, z: false });
  if (!fs.length) {
    const alt = await query(U, { where: `${yer} AND ADR_NUMERO='${q(a.numero)}'`, z: false, fields: 'RUE_NM,RUE_NM_ALT' });
    const ad = [...new Set(alt.map((f) => f.attributes.RUE_NM + (f.attributes.RUE_NM_ALT && f.attributes.RUE_NM_ALT !== f.attributes.RUE_NM ? ` / ${f.attributes.RUE_NM_ALT}` : '')))].sort();
    throw new Error(ad.length ? `Adres resmi kayıtta bulunamadı. Bu yerde bu kapı numarası olan sokaklar: ${ad.slice(0, 60).join('; ')}`
      : 'Adres resmi kayıtta bulunamadı (şimdilik yalnızca Valonya). Posta kodunu ve belediye adını kontrol edin.');
  }
  if (a.cp) fs.sort((p, r) => (r.attributes.CODE_POSTAL === a.cp) - (p.attributes.CODE_POSTAL === a.cp));      // yazılan posta kodu varsa o öne
  const at = fs[0].attributes, E0 = fs[0].geometry.x, N0 = fs[0].geometry.y;
  const ll = (await query(U, { where: `OBJECTID=${at.OBJECTID}`, z: false, sr: 4326, fields: 'OBJECTID' }))[0].geometry;
  const adres = `${at.RUE_NM} ${at.ADR_NUMERO}, ${at.CODE_POSTAL} ${at.ZONE_ADRES || at.COM_NM}`;
  log(`1.1 Konum bulundu: ${adres}`, 0.05);
  const bb = [E0 - R, N0 - R, E0 + R, N0 + R];
  const L = (x, y) => [r2(x - E0), r2(y - N0)];
  const inCircle = (x, y) => Math.hypot(x - E0, y - N0) <= R;

  // 1.2 Parsel + PICC katmanları (paralel) ------------------------------------
  const [pf, rPoly, rLine, rAxis, ocPt, ocLn, ocPl, eqPt, eqLn, hyPl, rlLn] = await Promise.all([
    query(`${A}/PLAN_REGLEMENT/CADMAP_PARCELLES/MapServer/0`, { bbox: [E0 - 150, N0 - 150, E0 + 150, N0 + 150], fields: 'CAPAKEY', z: false }),
    query(`${PICC}/24`, { bbox: bb, fields: 'NATUR_CODE,NIVEAU' }),
    query(`${PICC}/20`, { bbox: bb, fields: 'NATUR_DESC' }),
    query(`${PICC}/21`, { bbox: bb, fields: 'NATUR_DESC,RUE_NOM1' }),
    query(`${PICC}/14`, { bbox: bb, fields: 'NATUR_CODE' }),
    query(`${PICC}/15`, { bbox: bb, fields: 'NATUR_CODE' }),
    query(`${PICC}/17`, { bbox: bb, fields: 'NATUR_CODE' }),
    query(`${PICC}/4`, { bbox: bb, fields: 'NATUR_CODE' }),
    query(`${PICC}/5`, { bbox: bb, fields: 'NATUR_CODE' }),
    query(`${PICC}/30`, { bbox: bb, fields: 'NATUR_CODE' }),
    query(`${PICC}/32`, { bbox: bb, fields: 'NATUR_CODE' }),
  ]);
  const parcels = []; let target = null;
  for (const f of pf) {
    const rr = f.geometry && f.geometry.rings; if (!rr || !rr.length) continue;
    const ring = rr[0].map((p) => L(p[0], p[1]));
    parcels.push({ capakey: f.attributes.CAPAKEY, ring, area: Math.round(area(ring) * 10) / 10 });
    if (inside(ring, 0, 0) && !rr.slice(1).some((h) => inside(h.map((p) => L(p[0], p[1])), 0, 0))) target = f.attributes.CAPAKEY;
  }
  if (!target && parcels.length) target = parcels.reduce((b, p) => (ringDist(p.ring, 0, 0) < ringDist(b.ring, 0, 0) ? p : b)).capakey;
  log(`1.2 Kadastro: ${parcels.length} parsel, hedef ${target || 'bulunamadı'}`, 0.12);

  const ground = [];                                   // [E, N, z] zemin kot noktaları
  const addG = (pts) => { for (const p of pts) if (p.length > 2 && p[2]) ground.push([p[0], p[1], p[2]]); };

  // 1.4 Yollar ----------------------------------------------------------------
  const roadsRaw = [], ovaHam = [];
  for (const f of rPoly) {
    const rr = f.geometry && f.geometry.rings; if (!rr || !rr.length) continue;
    const bridge = !!(f.attributes.NIVEAU) || f.attributes.NATUR_CODE === 'OVA';
    if (!bridge) rr.forEach(addG);
    let duz = null;
    if (bridge) { ovaHam.push(rr[0].map((p) => [p[0], p[1]]));          // tabliye kotu: köşe kotlarına uydurulan düzlem (yerel koordinat, mutlak z)
      const P = rr[0].filter((p) => p.length > 2 && p[2]); if (P.length >= 3) { const k = enKucukKare(P.map((p) => [1, p[0] - E0, p[1] - N0]), P.map((p) => p[2])); const zo = P.reduce((s, p) => s + p[2], 0) / P.length;
        duz = k && Math.hypot(k[1], k[2]) < 0.12 ? k : [zo, 0, 0]; } }
    roadsRaw.push({ bridge, duz, ust: bridge && f.attributes.NIVEAU !== 0, rings: rr.map((r) => r.map((p) => L(p[0], p[1]))) });
  }
  const roadLines = {};
  for (const f of rLine) for (const pa of (f.geometry && f.geometry.paths) || []) (roadLines[f.attributes.NATUR_DESC] ||= []).push(pa.map((p) => L(p[0], p[1])));
  const axes = rAxis.flatMap((f) => ((f.geometry && f.geometry.paths) || []).map((pa) => ({ name: f.attributes.RUE_NOM1, n: f.attributes.NATUR_DESC, path: pa.map((p) => L(p[0], p[1])) })));
  log(`1.4 Yollar: ${roadsRaw.length} yüzey, ${(roadLines.Trottoir || []).length} kaldırım çizgisi`, 0.16);

  // 1.5 Bitki ve çevre öğeleri --------------------------------------------------
  let trees = [];
  for (const f of ocPt) { const g = f.geometry; if (!g) continue; trees.push([g.x, g.y, g.z || null, 'tek']); if (g.z) ground.push([g.x, g.y, g.z]); }
  const hedges = [], fences = [], walls = [], woods = [];
  for (const f of ocLn) for (const pa of (f.geometry && f.geometry.paths) || []) {
    addG(pa);
    if (f.attributes.NATUR_CODE === 'HAI') hedges.push(pa.map((p) => L(p[0], p[1])));
    else if (f.attributes.NATUR_CODE === 'RAB') {                       // ağaç sırası: 8 m arayla
      const len = pathLen(pa), n = Math.max(2, Math.floor(len / 8) + 1);
      for (let i = 0; i < n; i++) { const p = alongPath(pa, len * i / (n - 1)); trees.push([p[0], p[1], null, 'sira']); }
    }
  }
  const rnd = rng(7);
  for (const f of ocPl) {
    const r = f.geometry && f.geometry.rings && f.geometry.rings[0]; if (!r) continue;
    addG(r);
    if (!['BOS', 'FOE'].includes(f.attributes.NATUR_CODE)) continue;
    woods.push(r.map((p) => L(p[0], p[1])));
    let x0 = 1e12, y0 = 1e12, x1 = -1e12, y1 = -1e12; for (const p of r) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const tries = Math.min(6000, Math.round((x1 - x0) * (y1 - y0) / 45));     // ~6,5 m aralık
    for (let k = 0; k < tries; k++) { const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0); if (inCircle(x, y) && inside(r, x, y)) trees.push([x, y, null, 'koru']); }
  }
  for (const f of eqLn) for (const pa of (f.geometry && f.geometry.paths) || []) {
    const c = f.attributes.NATUR_CODE, path = pa.map((p) => L(p[0], p[1]));
    if (c === 'CTR' || c === 'PAL') fences.push(path); else if (c === 'MUA' || c === 'MUG') walls.push(path);
  }
  const poles = eqPt.filter((f) => f.attributes.NATUR_CODE === 'POT' && f.geometry).map((f) => L(f.geometry.x, f.geometry.y));
  const water = hyPl.filter((f) => f.geometry && f.geometry.rings && f.geometry.rings[0]).map((f) => f.geometry.rings[0].map((p) => L(p[0], p[1])));
  for (const f of rlLn) ((f.geometry && f.geometry.paths) || []).forEach(addG);

  trees = trees.filter((t) => inCircle(t[0], t[1]));
  if (trees.length > 1400) { const k = trees.length / 1400; trees = trees.filter((t, i) => t[3] !== 'koru' || Math.floor(i / k) !== Math.floor((i - 1) / k)); }
  log(`1.5 Ağaçlar: ${trees.length}; boyları LiDAR'dan ölçülüyor…`, 0.2);
  const tp = trees.map((t) => [t[0], t[1]]);
  const zs = await cokluKot('WALLONIE_MNS_2021_2022', tp, (k) => log(null, 0.2 + 0.25 * k));
  const zt = await cokluKot('WALLONIE_MNT_2021_2022', tp, (k) => log(null, 0.45 + 0.25 * k));
  const outTrees = [];
  trees.forEach((t, i) => {
    const g = zt[i] ?? t[2]; let h = zs[i] != null && g != null ? zs[i] - g : null;
    if (g != null) ground.push([t[0], t[1], g]);
    if (h == null || h < 2) { if (t[3] === 'koru') return; h = h == null ? 5 : Math.max(h, 3); }
    outTrees.push([...L(t[0], t[1]), Math.round(Math.min(h, 32) * 10) / 10, t[3]]);
  });

  // 1.3 Arazi -----------------------------------------------------------------
  const gp = [], gk = new Set(), ekle = (x, y) => { const k = `${Math.round(x * 2)},${Math.round(y * 2)}`; if (!gk.has(k)) { gk.add(k); gp.push([r2(x), r2(y)]); } };
  for (let y = bb[1] - 40; y <= bb[3] + 40.5; y += 10) for (let x = bb[0] - 40; x <= bb[2] + 40.5; x += 10) ekle(x, y);
  const ovaKutu = ovaHam.map((r) => { let x0 = 1e12, y0 = 1e12, x1 = -1e12, y1 = -1e12; for (const p of r) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } return [x0, y0, x1, y1]; });
  const hucre = 2.5, gX0 = bb[0] - 40, gY0 = bb[1] - 40;
  for (const [x0, y0, x1, y1] of ovaKutu) for (let y = gY0 + Math.ceil((y0 - 30 - gY0) / hucre) * hucre; y <= y1 + 30; y += hucre) for (let x = gX0 + Math.ceil((x0 - 30 - gX0) / hucre) * hucre; x <= x1 + 30; x += hucre) if (x >= gX0 && y >= gY0 && x <= bb[2] + 40 && y <= bb[3] + 40) ekle(x, y);
  log(`1.3 Arazi: ${ground.length} kot noktası + ${gp.length} LiDAR zemin ölçümü…`, 0.7);
  const gz = await cokluKot('WALLONIE_MNT_2021_2022', gp, (k) => log(null, 0.7 + 0.22 * k));
  // köprü ve altgeçit çevresinde resmi çizgi kotları üst tabliyeye ait olabilir: orada yalnız LiDAR zemini kullanılır
  const ovaYakin = (x, y, d) => ovaKutu.some((b, k) => x > b[0] - d && x < b[2] + d && y > b[1] - d && y < b[3] + d && (inside(ovaHam[k], x, y) || ringDist(ovaHam[k], x, y) < d));
  if (ovaHam.length) { const tut = ground.filter((g) => !ovaYakin(g[0], g[1], 6)); ground.length = 0; ground.push(...tut); }
  gp.forEach((p, i) => { if (gz[i] != null && gz[i] > -100) ground.push([p[0], p[1], gz[i]]); });
  const seen = new Map();
  for (const g of ground) if (Number.isFinite(g[2])) seen.set(`${Math.round(g[0] * 5)},${Math.round(g[1] * 5)}`, g);
  const G = [...seen.values()];
  if (G.length < 10) throw new Error('Bu alan için yükseklik verisi alınamadı.');
  const cell = hucre, nx = Math.floor((2 * R + 80) / cell) + 1, X0 = bb[0] - 40, Y0 = bb[1] - 40;
  let Z = new Float64Array(nx * nx).fill(NaN);
  const tri = Delaunator.from(G, (p) => p[0], (p) => p[1]).triangles;
  for (let t = 0; t < tri.length; t += 3) {
    const p = G[tri[t]], b = G[tri[t + 1]], c = G[tri[t + 2]];
    const det = (b[1] - c[1]) * (p[0] - c[0]) + (c[0] - b[0]) * (p[1] - c[1]); if (Math.abs(det) < 1e-9) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(p[0], b[0], c[0]) - X0) / cell)), i1 = Math.min(nx - 1, Math.floor((Math.max(p[0], b[0], c[0]) - X0) / cell));
    const j0 = Math.max(0, Math.ceil((Math.min(p[1], b[1], c[1]) - Y0) / cell)), j1 = Math.min(nx - 1, Math.floor((Math.max(p[1], b[1], c[1]) - Y0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = X0 + i * cell, y = Y0 + j * cell;
      const u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (y - c[1])) / det, v = ((c[1] - p[1]) * (x - c[0]) + (p[0] - c[0]) * (y - c[1])) / det, w = 1 - u - v;
      if (u >= -1e-6 && v >= -1e-6 && w >= -1e-6) Z[j * nx + i] = u * p[2] + v * b[2] + w * c[2];
    }
  }
  for (let pass = 0; pass < nx && Z.some(Number.isNaN); pass++) {        // boş düğümleri komşudan doldur
    const N = Z.slice();
    for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) if (Number.isNaN(Z[j * nx + i])) {
      let s = 0, k = 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const v = Z[(j + dj) * nx + i + di]; if (i + di >= 0 && i + di < nx && j + dj >= 0 && j + dj < nx && !Number.isNaN(v)) { s += v; k++; } }
      if (k) N[j * nx + i] = s / k;
    }
    Z = N;
  }
  { const ker = [0.0219, 0.2285, 0.4992, 0.2285, 0.0219];              // gauss; genelde 4 geçiş (yaklaşık 4 m), köprü çevresinde tek geçiş ki yarma ve dolgu silinmesin
    const gec = (S) => { for (const [sx, sy] of [[1, 0], [0, 1]]) { const N = new Float64Array(nx * nx);
      for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) { let s = 0; for (let k = -2; k <= 2; k++) { const ii = Math.min(nx - 1, Math.max(0, i + k * sx)), jj = Math.min(nx - 1, Math.max(0, j + k * sy)); s += S[jj * nx + ii] * ker[k + 2]; } N[j * nx + i] = s; }
      S = N; } return S; };
    const hafif = gec(Z); let guclu = hafif; for (let k = 0; k < 3; k++) guclu = gec(guclu);
    Z = guclu;
    if (ovaHam.length) for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) { const x = X0 + i * cell, y = Y0 + j * cell; if (!ovaYakin(x, y, 45)) continue;
      const w = ovaYakin(x, y, 25) ? 1 : 0.5; Z[j * nx + i] = hafif[j * nx + i] * w + guclu[j * nx + i] * (1 - w); } }
  const ci = Math.round((E0 - X0) / cell), cj = Math.round((N0 - Y0) / cell), z0 = Z[cj * nx + ci];
  let zmin = 1e9, zmax = -1e9; for (const v of Z) { zmin = Math.min(zmin, v); zmax = Math.max(zmax, v); }
  log('Yol ve kaldırım yüzeyleri hazırlanıyor…', 0.93);
  await sleep(30);

  // ---- Yol, kaldırım, yaya geçidi geometrisi (JSTS) ----------------------------
  const gf = new jsts.geom.GeometryFactory(), C = (p) => new jsts.geom.Coordinate(p[0], p[1]);
  const lring = (r) => { const c = r.map(C); if (c.length && !c[0].equals2D(c[c.length - 1])) c.push(C(r[0])); return gf.createLinearRing(c); };
  const polys = (g) => { const o = []; if (!g || g.isEmpty()) return o; for (let i = 0; i < g.getNumGeometries(); i++) { const q = g.getGeometryN(i); if (q.getGeometryType() === 'Polygon' && q.getArea() > 0.3) o.push(q); } return o; };
  const coords = (ls) => ls.getCoordinates().slice(0, -1).map((c) => [r2(c.x), r2(c.y)]);
  const sarea = (r) => { let v = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) v += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return v; };
  const yon = (r, ccw) => ((sarea(r) > 0) === ccw ? r : r.slice().reverse());      // dış halka saat yönü tersine, delikler saat yönünde
  const ringOut = (g) => ({ ring: yon(coords(g.getExteriorRing()), true), holes: Array.from({ length: g.getNumInteriorRing() }, (_, i) => yon(coords(g.getInteriorRingN(i)), false)) });
  const simp = (g, d) => jsts.simplify.DouglasPeuckerSimplifier.simplify(g, d);
  const roadPolys = [];
  for (const r of roadsRaw) {
    try { const rr = r.rings.filter((x) => x.length >= 4); if (!rr.length) continue;
      for (const g of polys(gf.createPolygon(lring(rr[0]), rr.slice(1).map(lring)).buffer(0))) roadPolys.push([g, r.bridge, r.duz, r.ust]); } catch (e) { console.warn('yol', e && e.message); }
  }
  let sidewalks = [];
  if (roadPolys.length) {
    try {
      const roadUnion = gf.createGeometryCollection(roadPolys.map((x) => x[0])).union().buffer(0.05).buffer(-0.05);
      const flat = new jsts.operation.buffer.BufferParameters(); flat.setEndCapStyle(jsts.operation.buffer.BufferParameters.CAP_FLAT);
      const strips = [];
      for (const path of roadLines.Trottoir || []) {
        if (path.length < 2 || pathLen(path) < 2) continue;
        try {
          const ls = gf.createLineString(path.map(C)), len = pathLen(path), e = ls.getEnvelopeInternal();
          const local = roadUnion.intersection(gf.toGeometry(new jsts.geom.Envelope(e.getMinX() - 12, e.getMaxX() + 12, e.getMinY() - 12, e.getMaxY() + 12)));
          if (local.isEmpty()) continue;
          let dd = 0; for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) dd += local.distance(gf.createPoint(C(alongPath(path, len * t)))) / 5;
          if (dd < 0.5 || dd > 7) continue;
          const strip = jsts.operation.buffer.BufferOp.bufferOp(ls, dd + 0.35, flat).intersection(local.buffer(dd + 0.35)).difference(local);
          strips.push(...polys(strip.buffer(0)));
        } catch (e) { console.warn('kaldirim parca', e && e.message); }
      }
      if (strips.length) sidewalks = polys(gf.createGeometryCollection(strips).union().buffer(0.15).buffer(-0.15)).filter((g) => g.getArea() > 2).map((g) => simp(g, 0.05)).filter((g) => g.getGeometryType() === 'Polygon');
    } catch (e) { console.warn('kaldirim', e && e.message, e && e.stack); sidewalks = []; }
  }
  const zebra = []; let crossings = 0;
  { const pp = (roadLines['Passage piéton'] || []).filter((p) => p.length >= 2), used = new Set();
    const mid = (p) => alongPath(p, pathLen(p) / 2), dmin = (p, q) => Math.min(...p.map((v) => Math.min(...q.slice(1).map((w, i) => segDist(v[0], v[1], q[i], w)))));
    pp.forEach((p, i) => {
      if (used.has(i)) return; let best = -1, bd = 9;
      pp.forEach((c, j) => { if (j <= i || used.has(j)) return; const dc = Math.hypot(mid(p)[0] - mid(c)[0], mid(p)[1] - mid(c)[1]), d = Math.min(dmin(p, c), dmin(c, p));
        if (dc > 1.2 && dc < 7 && Math.abs(pathLen(p) - pathLen(c)) < 3 && d < bd && d > 0.8) { best = j; bd = d; } });
      if (best < 0) return; used.add(i); used.add(best); crossings++;
      const c = pp[best], a0 = p[0], a1 = p[p.length - 1]; let c0 = c[0], c1 = c[c.length - 1];
      if (Math.hypot(a0[0] - c0[0], a0[1] - c0[1]) > Math.hypot(a0[0] - c1[0], a0[1] - c1[1])) [c0, c1] = [c1, c0];
      const n = Math.max(2, Math.floor(pathLen(p) / 1)), mix = (u, v, t) => [r2(u[0] + (v[0] - u[0]) * t), r2(u[1] + (v[1] - u[1]) * t)];
      for (let k = 0; k < n; k++) { const t0 = (k + 0.15) / n, t1 = (k + 0.65) / n; zebra.push([mix(a0, a1, t0), mix(a0, a1, t1), mix(c0, c1, t1), mix(c0, c1, t0)]); }
    }); }

  // hedef parsel: sınırdan en uzak serbest nokta (kamera için)
  if (!target) { target = 'adres-noktasi'; parcels.push({ capakey: target, ring: [[-8, -8], [8, -8], [8, 8], [-8, 8]], area: 256 }); }   // kadastro yoksa adres çevresi
  const tgt = parcels.find((p) => p.capakey === target); let free = null;
  if (tgt) { let best = -1, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of tgt.ring) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const st = Math.max(1, (x1 - x0) / 60, (y1 - y0) / 60);
    for (let x = x0; x < x1; x += st) for (let y = y0; y < y1; y += st) if (inside(tgt.ring, x, y)) { const d = ringDist(tgt.ring, x, y); if (d > best) { best = d; free = [r2(x), r2(y)]; } } }

  const half = R + 40;
  const tests = [
    ['Adres resmi kayıtta bulundu (ICAR)', true, adres],
    ['Hedef parsel kadastroda bulundu', !!tgt, tgt ? `${target} · ${Math.round(tgt.area)} m²` : '-'],
    ['Arazi yüzeyinde boşluk yok', !Z.some(Number.isNaN), `${Z.length} kot noktası, ${(zmin - z0).toFixed(1)} … +${(zmax - z0).toFixed(1)} m`],
    ['Yol yüzeyleri çizildi', roadPolys.length > 0, `${roadPolys.length} yüzey, ${sidewalks.length} kaldırım parçası, ${crossings} yaya geçidi`],
    ["Ağaç boyları LiDAR'dan ölçüldü", outTrees.length > 0, `${outTrees.length} ağaç`],
  ];
  return {
    meta: { adres, origin: [r2(E0), r2(N0)], adim: 1, lat: +ll.y.toFixed(6), lon: +ll.x.toFixed(6), z0: r2(z0), radius: R, parsel: target || '', serbest: free,
      uretim: new Date().toISOString().slice(0, 10), kaynak: 'Service public de Wallonie - ICAR, CADMAP, PICC, LiDAR MNS/MNT 2021-2022, ORTHO' },
    report: { tests,
      sayilar: { 'Parsel alanı': tgt ? `${Math.round(tgt.area)} m²` : '-', 'Ağaç': String(outTrees.length), 'Çit hattı': String(hedges.length),
        'Arazi kot farkı': `${(zmax - zmin).toFixed(1)} m`, 'Deniz seviyesinden yükseklik': `${z0.toFixed(1)} m` },
      uyarilar: ['LiDAR 2021-2022 uçuşuna ait: sonradan değişen arazi ve ağaçlar farklı olabilir.', 'Mevcut yapılar sade blok olarak gösterilir, çatı biçimi LiDAR ölçümüne uydurulur. Çit, bahçe duvarı, sokak lambası ve ağaçlar son aşamada eklenecek; yol ve kaldırım dışındaki her yer çim gösterilir.', 'Kadastro sınırı haritacı ölçümü değildir.'] },
    ortho: { half, url: `${A}/IMAGERIE/ORTHO_LAST/MapServer/export?${new URLSearchParams({ bbox: [E0 - half, N0 - half, E0 + half, N0 + half].map((v) => v.toFixed(2)).join(','), bboxSR: 3812, imageSR: 3812, size: '2048,2048', format: 'jpg', f: 'image' })}` },
    terrain: { x0: r2(X0 - E0), y0: r2(Y0 - N0), cell, n: nx, z: Array.from(Z, (v) => r2(v - z0)) },
    parcels, buildings: [],
    roads: roadPolys.map(([g, bridge, duz, ust]) => ({ ...ringOut(g), bridge, ...(duz ? { duz: [r2(duz[0] - z0), +duz[1].toFixed(4), +duz[2].toFixed(4)], ust } : {}) })),
    sidewalks: sidewalks.map(ringOut), zebra,
    lines: roadLines['Marquage - Ligne continue'] || [], curbs: [...(roadLines['Voirie - Bord'] || []), ...(roadLines.Bordure || [])],
    axes, trees: outTrees, hedges, fences, walls, woods, poles, water,
  };
}

// ---- kayıt: üretilen her model bu tarayıcıda saklanır ve ana sayfada listelenir ----
const anahtar = (t) => t.trim().toLowerCase().replace(/\s+/g, ' ');
function db() { return new Promise((ok, no) => { const r = indexedDB.open('saha3d', 2); r.onupgradeneeded = () => { for (const n of ['sahne', 'onizleme']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
const istek = (r) => new Promise((ok) => { r.onsuccess = () => ok(r.result ?? null); r.onerror = () => ok(null); });
async function oku(depo, k) { try { return await istek((await db()).transaction(depo).objectStore(depo).get(k)); } catch { return null; } }
async function yaz(depo, k, v) { try { const d = await db(); await new Promise((ok) => { const t = d.transaction(depo, 'readwrite'); t.objectStore(depo).put(v, k); t.oncomplete = ok; t.onerror = ok; t.onabort = ok; }); } catch { /* kayıt yoksa da çalışır */ } }
async function sil(k) { try { const d = await db(); await new Promise((ok) => { const t = d.transaction(['sahne', 'onizleme'], 'readwrite'); t.objectStore('sahne').delete(k); t.objectStore('onizleme').delete(k); t.oncomplete = ok; t.onerror = ok; }); } catch { /* yok */ } }
async function kayitlar() {
  try {
    const d = await db(), t = d.transaction(['sahne', 'onizleme']);
    const [ks, vs, pk, pv] = await Promise.all([istek(t.objectStore('sahne').getAllKeys()), istek(t.objectStore('sahne').getAll()), istek(t.objectStore('onizleme').getAllKeys()), istek(t.objectStore('onizleme').getAll())]);
    const res = new Map((pk || []).map((k, i) => [k, pv[i]]));
    return (ks || []).map((k, i) => ({ k, m: vs[i].meta, alan: vs[i].meta.arsa && vs[i].meta.arsa.length > 1 ? `${vs[i].meta.arsaAlan} m² (${vs[i].meta.arsa.length} parsel)` : vs[i].report && vs[i].report.sayilar['Parsel alanı'], resim: res.get(k) || null }))
      .sort((a, b) => (b.m.kayit || b.m.uretim || '').localeCompare(a.m.kayit || a.m.uretim || ''));
  } catch { return []; }
}

// ---- Adım 2: mevcut yapılar düz blok olarak (taban izi + gerçek yükseklik) ----------
export async function bloklarUret(D, log) {
  const R = D.meta.radius || 400;
  if (!D.meta.origin) {                                  // eski kayıtlarda köken yok: adres yeniden sorgulanır
    const a = adresCoz(D.meta.yazilan || D.meta.adres.replace(/\s*\(.*\)$/, '')), q = (t) => t.replace(/'/g, "''");
    const yer = `(${a.cp ? `CODE_POSTAL='${a.cp}' OR ` : ''}UPPER(COM_NM)=UPPER('${q(a.commune)}') OR UPPER(COM_NM_ALT)=UPPER('${q(a.commune)}') OR UPPER(ZONE_ADRES)=UPPER('${q(a.commune)}'))`;   // posta kodu veya belediye: alt bölgenin kodu farklı olabilir (Herstal 4040, Vottem 4041)
    const fs = await query(`${A}/DONNEES_BASE/ICAR_ADR_PT/MapServer/1`, { where: `(UPPER(RUE_NM)=UPPER('${q(a.rue)}') OR UPPER(RUE_NM_ALT)=UPPER('${q(a.rue)}')) AND ${yer} AND ADR_NUMERO='${q(a.numero)}'`, z: false, fields: 'OBJECTID,CODE_POSTAL' });
    if (a.cp) fs.sort((p, r) => (r.attributes.CODE_POSTAL === a.cp) - (p.attributes.CODE_POSTAL === a.cp));
    if (!fs.length) throw new Error('Adres yeniden bulunamadı; modeli "Yeniden çek" ile yenileyin.');
    D.meta.origin = [fs[0].geometry.x, fs[0].geometry.y];
  }
  const [E0, N0] = D.meta.origin, z0 = D.meta.z0, bb = [E0 - R, N0 - R, E0 + R, N0 + R];
  log('Yapı izleri ve saçak yükseklikleri çekiliyor…', 0.05);
  const [bPoly, bLine] = await Promise.all([query(`${PICC}/11`, { bbox: bb, fields: 'NATUR_CODE' }), query(`${PICC}/9`, { bbox: bb, fields: 'NATUR_DESC' })]);
  // saçak çizgileri: 20 m'lik ızgarada dizinle
  const cellOf = (x, y) => `${Math.floor(x / 20)},${Math.floor(y / 20)}`, grid = new Map(), lines = [];
  for (const f of bLine) { const d = (f.attributes.NATUR_DESC || '').toLowerCase(); if (!/corniche|bord|toit/.test(d)) continue;
    for (const pa of (f.geometry && f.geometry.paths) || []) { const zs = pa.filter((p) => p.length > 2 && p[2]).map((p) => p[2]); if (!zs.length || pa.length < 2) continue;
      const pts = []; for (let i = 0; i < pa.length; i++) { pts.push([pa[i][0] - E0, pa[i][1] - N0]); if (i) pts.push([(pa[i][0] + pa[i - 1][0]) / 2 - E0, (pa[i][1] + pa[i - 1][1]) / 2 - N0]); }
      const id = lines.push({ pts, zs }) - 1; for (const k of new Set(pts.map((p) => cellOf(p[0], p[1])))) (grid.get(k) || grid.set(k, []).get(k)).push(id); } }
  const med = (v) => { const s = v.slice().sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  const out = [];
  for (const f of bPoly) {
    const rr = f.geometry && f.geometry.rings && f.geometry.rings[0]; if (!rr || rr.length < 4) continue;
    let ring = rr.map((p) => [r2(p[0] - E0), r2(p[1] - N0)]); if (ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring = ring.slice(0, -1);
    const ar = area(ring); if (ar < 4 || !ring.some((p) => Math.hypot(p[0], p[1]) <= R)) continue;
    const zs = rr.filter((p) => p.length > 2 && p[2]).map((p) => p[2]);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of ring) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const cand = new Set(); for (let i = Math.floor((x0 - 1) / 20); i <= Math.floor((x1 + 1) / 20); i++) for (let j = Math.floor((y0 - 1) / 20); j <= Math.floor((y1 + 1) / 20); j++) for (const id of grid.get(`${i},${j}`) || []) cand.add(id);
    const eave = []; for (const id of cand) { const l = lines[id]; let k = 0; for (const p of l.pts) if (inside(ring, p[0], p[1]) || ringDist(ring, p[0], p[1]) < 0.6) k++; if (k >= 0.6 * l.pts.length) eave.push(...l.zs); }
    let cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; if (!inside(ring, cx, cy)) { cx = (ring[0][0] + ring[1][0] + ring[2][0]) / 3; cy = (ring[0][1] + ring[1][1] + ring[2][1]) / 3; }
    out.push({ n: f.attributes.NATUR_CODE, ring, zg: zs.length ? med(zs) : null, ze: eave.length ? med(eave) : null, c: [cx, cy], a: Math.round(ar) });
  }
  const need = out.filter((b) => b.ze == null || b.zg == null);
  log(`${out.length} yapı bulundu; ${need.length} tanesinin yüksekliği LiDAR'dan ölçülüyor…`, 0.3);
  const np = need.map((b) => [b.c[0] + E0, b.c[1] + N0]);
  const mns = await cokluKot('WALLONIE_MNS_2021_2022', np, (k) => log(null, 0.3 + 0.33 * k));
  const mnt = await cokluKot('WALLONIE_MNT_2021_2022', np, (k) => log(null, 0.63 + 0.33 * k));
  need.forEach((b, i) => { if (b.zg == null) b.zg = mnt[i]; if (b.ze == null && mns[i] != null && b.zg != null) { b.ze = Math.max(mns[i], b.zg + 2.2); b.lidar = 1; } });
  const tgt = D.parcels.find((p) => p.capakey === D.meta.parsel);
  D.bloklar = out.filter((b) => b.zg != null && b.ze != null).map((b) => ({ n: b.n, ring: b.ring, a: b.a, zg: r2(b.zg - z0), h: r2(Math.min(45, Math.max(2.2, b.ze - b.zg))), ...(b.lidar ? { lidar: 1 } : {}), ...(tgt && inside(tgt.ring, b.c[0], b.c[1]) ? { mevcut: 1 } : {}) }));
  log(`${D.bloklar.length} blok hazır.`, 1);
  return D.bloklar;
}
// ---- Adım 3: çatılar. Resmi haritada mahya çizgisi yoktur; biçim LiDAR yüzey modelinden (50 cm) uydurulur.
async function identifyCok(service, pts) {
  const body = new URLSearchParams({ geometry: JSON.stringify({ points: pts, spatialReference: { wkid: 3812 } }), geometryType: 'esriGeometryMultipoint', sr: 3812, tolerance: 1,
    mapExtent: `${pts[0][0] - 400},${pts[0][1] - 400},${pts[0][0] + 400},${pts[0][1] + 400}`, imageDisplay: '1600,1600,96', returnGeometry: 'false', f: 'json' });
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${A}/RELIEF/${service}/MapServer/identify`, { method: 'POST', body, signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json(); if (!d.results || d.results.length !== pts.length) throw new Error('eksik yanıt');
      return d.results.map((x) => { const v = parseFloat(x.attributes['Stretch.Pixel Value']); return Number.isFinite(v) ? v : null; });
    } catch { await new Promise((s) => setTimeout(s, 700 * (i + 1))); }
  }
  return pts.map(() => null);
}
async function cokluKot(service, pts, tick) {            // çok noktanın kotu: 250'lik paketler, 5 eşzamanlı istek
  if (!pts.length) return [];
  const pk = []; for (let k = 0; k < pts.length; k += 250) pk.push(pts.slice(k, k + 250).map((p) => [r2(p[0]), r2(p[1])])); let b = 0;
  return (await pool(pk, async (q) => { const z = await identifyCok(service, q); if (tick) tick(++b / pk.length); return z; }, 5)).flat().map((v) => (v != null && v > -100 ? v : null));
}
export function enKucukDikdortgen(ring) {                       // en küçük alanlı çevreleyen dikdörtgen
  let best = null;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const dx = ring[i][0] - ring[j][0], dy = ring[i][1] - ring[j][1], l = Math.hypot(dx, dy); if (l < 0.5) continue;
    const ux = dx / l, uy = dy / l; let a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
    for (const p of ring) { const a = p[0] * ux + p[1] * uy, b = -p[0] * uy + p[1] * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    const ar = (a1 - a0) * (b1 - b0);
    if (!best || ar < best.ar) { const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2; best = { ar, c: [ca * ux - cb * uy, ca * uy + cb * ux], u: [ux, uy], v: [-uy, ux], L: (a1 - a0) / 2, W: (b1 - b0) / 2 }; }
  }
  if (best && best.W > best.L) best = { ...best, u: best.v, v: [-best.u[0], -best.u[1]], L: best.W, W: best.L };
  return best;
}
function enKucukKare(X, z, keep) {                       // doğrusal en küçük kareler (normal denklemler, Gauss)
  const n = X[0].length, M = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  for (let i = 0; i < z.length; i++) { if (keep && !keep[i]) continue; for (let a = 0; a < n; a++) { M[a][n] += X[i][a] * z[i]; for (let b = 0; b < n; b++) M[a][b] += X[i][a] * X[i][b]; } }
  for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; if (Math.abs(M[p][c]) < 1e-9) return null; [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; } }
  return M.map((r, i) => r[n] / r[i]);
}
function uydur(X, z) {                                   // sağlam uydurma: bir kez aykırıları at, yeniden uydur; maliyet kırpılmış karesel hata
  let k = enKucukKare(X, z); if (!k) return null;
  const res = (kk) => z.map((v, i) => v - X[i].reduce((s, x, a) => s + x * kk[a], 0));
  const keep = res(k).map((e) => Math.abs(e) < 1.2); if (keep.filter(Boolean).length >= Math.max(X[0].length + 2, 0.6 * z.length)) k = enKucukKare(X, z, keep) || k;
  return { k, cost: res(k).reduce((s, e) => s + Math.min(e * e, 2.25), 0) / z.length };
}
export async function catilarUret(D, log) {
  const [E0, N0] = D.meta.origin, z0 = D.meta.z0, isler = [];
  for (const b of D.bloklar) {
    delete b.cati; if (b.a < 30) continue;
    const o = enKucukDikdortgen(b.ring); if (!o || o.W < 1.6) continue;
    let adim = Math.min(3, Math.max(0.8, Math.sqrt(b.a / 40))), S = [];
    for (let dene = 0; dene < 3; dene++, adim *= 1.3) { S = [];
      for (let t = -o.L + adim / 2; t < o.L; t += adim) for (let d = -o.W + adim / 2; d < o.W; d += adim) { const x = o.c[0] + o.u[0] * t + o.v[0] * d, y = o.c[1] + o.u[1] * t + o.v[1] * d; if (inside(b.ring, x, y) && ringDist(b.ring, x, y) >= 0.7) S.push([t, d, x, y]); }
      if (S.length <= 64) break; }
    if (S.length >= 8) isler.push({ b, o, S });
  }
  // yakın binalar aynı istekte: 40 m'lik hücre sırasına göre diz, ~240 noktalık paketler
  isler.sort((p, q) => (Math.floor(p.o.c[0] / 40) - Math.floor(q.o.c[0] / 40)) || (p.o.c[1] - q.o.c[1]));
  const paket = []; let cur = [];
  for (const w of isler) { if (cur.length && cur.reduce((s, x) => s + x.S.length, 0) + w.S.length > 240) { paket.push(cur); cur = []; } cur.push(w); } if (cur.length) paket.push(cur);
  log(`${isler.length} binanın çatısı LiDAR'dan ölçülüyor…`, 0.03); let bitti = 0;
  await pool(paket, async (pk) => { const zs = await identifyCok('WALLONIE_MNS_2021_2022', pk.flatMap((w) => w.S.map((s) => [r2(s[2] + E0), r2(s[3] + N0)]))); let i = 0; for (const w of pk) w.z = w.S.map(() => { const v = zs[i++]; return v == null ? null : v - z0; }); log(null, 0.03 + 0.94 * (++bitti / paket.length)); }, 5);
  const say = { besik: 0, kirma: 0, tek: 0, duz: 0, belirsiz: 0, kucuk: D.bloklar.length - isler.length };
  for (const { b, o, S, z } of isler) {
    const ok = S.map((s, i) => i).filter((i) => z[i] != null); if (ok.length < 8) { say.belirsiz++; continue; }
    const zz = ok.map((i) => z[i]), T = ok.map((i) => S[i][0]), Dd = ok.map((i) => S[i][1]), zt = b.zg + b.h;
    const duz = uydur(zz.map(() => [1]), zz);
    const aday = [
      ['besik', uydur(Dd.map((d) => [1, o.W - Math.abs(d)]), zz), o.W],
      ['besik2', uydur(T.map((t) => [1, o.L - Math.abs(t)]), zz), o.L],
      ['kirma', uydur(T.map((t, i) => [1, Math.min(o.W - Math.abs(Dd[i]), o.L - Math.abs(t))]), zz), o.W],
      ['tek', uydur(T.map((t, i) => [1, t, Dd[i]]), zz), 0],
    ].filter(([ad, f, yari]) => { if (!f) return false; const [a, s, q] = f.k;
      if (ad === 'tek') { const eg = Math.hypot(s, q), fark = 2 * (Math.abs(s) * o.L + Math.abs(q) * o.W); return eg >= 0.07 && eg <= 1 && fark >= 0.8 && a - fark / 2 > b.zg + 1.5; }
      return s >= 0.18 && s <= 2.2 && s * yari >= 0.8 && s * yari <= 10 && a > b.zg + 1.5 && Math.abs(a - zt) < 2.5; });
    for (const c of aday) if (c[0] === 'kirma') c[1].cost *= 1.12;              // kırma ancak belirgin biçimde daha iyiyse
    aday.sort((p, q) => p[1].cost - q[1].cost);
    const en = aday[0];
    if (en && en[1].cost < 0.6 * duz.cost && Math.sqrt(en[1].cost) < 0.75) {
      const [ad, f] = en, [a, s, q] = f.k, c = o.c, pl = (A, bx, by) => [r2(A - bx * c[0] - by * c[1]), +bx.toFixed(4), +by.toFixed(4)];   // z = A + bx·(x−cx) + by·(y−cy)
      const yan = [pl(a + s * o.W, -s * o.v[0], -s * o.v[1]), pl(a + s * o.W, s * o.v[0], s * o.v[1])], uc = [pl(a + s * o.L, -s * o.u[0], -s * o.u[1]), pl(a + s * o.L, s * o.u[0], s * o.u[1])];
      if (ad === 'besik') { b.cati = { t: 'b', p: yan }; say.besik++; } else if (ad === 'besik2') { b.cati = { t: 'b', p: uc }; say.besik++; }
      else if (ad === 'kirma') { b.cati = { t: 'k', p: [...yan, ...uc] }; say.kirma++; }
      else { b.cati = { t: 't', p: [pl(a, s * o.u[0] + q * o.v[0], s * o.u[1] + q * o.v[1])] }; say.tek++; }
    } else if (Math.sqrt(duz.cost) < 0.6) say.duz++; else say.belirsiz++;
  }
  D.meta.cati = say;
  log('Çatılar hazır.', 1);
  return say;
}
export const kayitGuncelle = (D) => (acik ? yaz('sahne', acik, D) : null);
let acik = null;                                    // açık modelin kayıt anahtarı
export const onizlemeKaydet = (dataUrl) => (acik ? yaz('onizleme', acik, dataUrl) : null);

// Ana sayfayı ve adres formunu yönetir; sahne verisi hazır olunca çözülür.
export function sahaHazir() {
  const $ = (id) => document.getElementById(id);
  const ekran = $('baslangic'), ana = $('ana'), form = $('adresForm'), inp = $('adresIn'), go = $('adresGo'), err = $('adresErr'), bar = $('adresBar'), durum = $('adresDurum'), kutu = $('kayitlar');
  const hata = (t) => { err.textContent = t; err.hidden = !t; };
  const goster = (formMu) => { ana.hidden = formMu; form.hidden = !formMu; if (formMu) inp.focus(); };
  return new Promise((bitti) => {
    const calistir = async (metin, yenile) => {
      goster(true); hata(''); inp.value = metin; inp.disabled = go.disabled = $('adresYenile').disabled = true; go.textContent = 'Üretiliyor…'; $('adresIlerleme').hidden = false;
      try {
        const k = anahtar(metin); let D = yenile ? null : await oku('sahne', k);
        if (D) { durum.textContent = 'Kayıtlı model açılıyor…'; bar.style.width = '100%'; }
        else {
          const lg = (a, b) => (t, f) => { if (t) durum.textContent = t; if (f != null) bar.style.width = `${Math.round((a + (b - a) * f) * 100)}%`; };
          D = await uret(metin, lg(0, 0.6)); await bloklarUret(D, lg(0.6, 0.8)); await catilarUret(D, lg(0.8, 1)); D.meta.adim = 1;
          D.meta.yazilan = metin; D.meta.kayit = new Date().toISOString();
          await yaz('sahne', k, D);
        }
        acik = k;
        if (decodeURIComponent(location.hash.slice(1)) !== metin) history.replaceState(null, '', `#${encodeURIComponent(metin)}`);
        durum.textContent = '3B model kuruluyor…'; bar.style.width = '100%';
        await sleep(40); ekran.hidden = true; bitti(D);
      } catch (e) {
        hata(e.message || String(e)); inp.disabled = go.disabled = $('adresYenile').disabled = false; go.textContent = 'Modeli oluştur'; $('adresIlerleme').hidden = true; inp.focus();
      }
    };
    const listele = async () => {
      const L = await kayitlar(); kutu.replaceChildren(); $('bos').hidden = L.length > 0; $('kayitBaslik').hidden = !L.length;
      for (const x of L) {
        const li = document.createElement('li'), ac = document.createElement('button'), x2 = document.createElement('button');
        ac.type = 'button'; ac.className = 'kart';
        const im = document.createElement(x.resim ? 'img' : 'span'); im.className = 'resim'; if (x.resim) { im.src = x.resim; im.alt = ''; }
        const b = document.createElement('b'); b.textContent = x.m.adres;
        const s = document.createElement('small'); s.textContent = [`Adım ${[2, 3].includes(x.m.adim) ? x.m.adim : 1}`, x.alan && `Parsel ${x.alan}`, (x.m.kayit || x.m.uretim || '').slice(0, 10).split('-').reverse().join('.')].filter(Boolean).join(' · ');
        ac.append(im, b, s); ac.addEventListener('click', () => calistir(x.m.yazilan || x.k));
        x2.type = 'button'; x2.className = 'sil'; x2.textContent = 'Sil'; x2.setAttribute('aria-label', `${x.m.adres} modelini sil`);
        x2.addEventListener('click', async () => { if (confirm(`"${x.m.adres}" kaydı silinsin mi?`)) { await sil(x.k); listele(); } });
        li.append(ac, x2); kutu.append(li);
      }
    };
    $('yeniBtn').addEventListener('click', () => { hata(''); inp.value = ''; goster(true); });
    $('adresGeri').addEventListener('click', () => { goster(false); listele(); });
    form.addEventListener('submit', (e) => { e.preventDefault(); if (inp.value.trim()) calistir(inp.value.trim(), e.submitter && e.submitter.id === 'adresYenile'); });
    const h = decodeURIComponent(location.hash.slice(1));
    if (h) calistir(h); else { goster(false); listele(); }
  });
}
