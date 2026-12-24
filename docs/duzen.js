// Saha 3D — saha düzeni: plan katmanlarından zemin yüzeyleri (araç yolu, klinker, teras, çim) ve hatlar (çit, duvar, zemin çizgisi).
// Girdi ve çıktı metre cinsinden, plan merkezine göre, dönmemiş koordinatlardır. Genel `jsts` kullanır.

export const ROLLER = [['gizli', 'Gizle'], ['cizgi', 'Çizgi'], ['bina', 'Bina'], ['yol', 'Yol / otopark'], ['klinker', 'Klinker yol'], ['teras', 'Teras'], ['cim', 'Çim'], ['cit', 'Tel çit'], ['bitki', 'Bitki çit'], ['duvar', 'Bahçe duvarı'], ['isaret', 'Zemin çizgisi']];
export const ALAN = ['yol', 'klinker', 'teras', 'cim'], HAT = ['cit', 'bitki', 'duvar', 'isaret'];
export const HAT_BOY = { cit: 1.5, bitki: 1.6, duvar: 1.2 };          // vaziyet planında yükseklik yok: başlangıç değeri, panelden değişir

const BINA_AD = /b[aâ]t|build|bina|gebouw|maison|habitation|logement|woning|immeuble|mur/i, BINA_DEGIL = /exist|voisin|cot|text|hach|axe|dim|parc|limit|cl[oô]t/i, DIS = /exist|voisin|cotation|text|axe|dim|limit|terrassem/i;
export function rolTahmin(ad) {                             // katman adından ilk rol (Fransızca, Felemenkçe, İngilizce, Türkçe)
  if (!DIS.test(ad)) {
    if (/marquage|marking|signalis/i.test(ad)) return 'isaret';
    if (/muret|mur.{0,4}(sout|cl[oô])|sout[eè]nement|keermuur|bah[cç]e.?duvar/i.test(ad)) return 'duvar';
    if (/haie|haag|hedge/i.test(ad)) return 'bitki';
    if (/cl[oô]ture|grillage|fence|afsluiting|omheining|(^|[^a-zçğıöşü])[cç]it([^a-zçğıöşü]|$)/i.test(ad)) return 'cit';
    if (/terras/i.test(ad)) return 'teras';
    if (/pav[eé]|klinker|clinker|dolomie|dallage|trottoir|sentier|chemin|voetpad/i.test(ad)) return 'klinker';
    if (/voirie|parking|stationn|carport|acc[eè]s|all[eé]e|asfalt|asphalt|oprit|chauss|driveway|otopark|enrob/i.test(ad)) return 'yol';
    if (/pelouse|gazon|gras|lawn|espaces?.?vert|jardin|tuin|verdur|(^|[^a-z])[cç]im([^a-z]|$)/i.test(ad)) return 'cim';
  }
  return BINA_AD.test(ad) && !BINA_DEGIL.test(ad) ? 'bina' : 'cizgi';
}

const EK = 0.03, SINIR = 25000;                             // açık uçlar 3 cm uzatılır (küçük çizim boşlukları kapansın)
const alanR = (r) => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return Math.abs(s / 2); };
const cevre = (r) => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += Math.hypot(r[i][0] - r[j][0], r[i][1] - r[j][1]); return s; };
export const icte = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
export const yuzde = (f, x, y) => icte(f.ring, x, y) && !f.holes.some((h) => icte(h, x, y));

function segler(k, u) {                                     // katman -> [[x0,y0,x1,y1]] metre, tekrarsız
  const o = [], var_ = new Set(), R = (v) => Math.round(v * u * 1000) / 1000;
  for (let i = 0; i < k.seg.length; i += 4) { const s = [R(k.seg[i]), R(k.seg[i + 1]), R(k.seg[i + 2]), R(k.seg[i + 3])]; if (s[0] === s[2] && s[1] === s[3]) continue;
    const t = s[0] < s[2] || (s[0] === s[2] && s[1] < s[3]) ? s.join() : [s[2], s[3], s[0], s[1]].join(); if (var_.has(t)) continue; var_.add(t); o.push(s); }
  return o;
}
function yuzler(gf, segs) {                                 // çizgileri düğümle, kapalı yüzleri bul
  if (!segs.length) return []; const C = (x, y) => new jsts.geom.Coordinate(x, y), say = new Map(), T = 0.02, kume = new Map();
  const tut = (x, y) => { const i = Math.floor(x / T), j = Math.floor(y / T); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of kume.get(`${i + a},${j + b}`) || []) if (Math.hypot(q[0] - x, q[1] - y) < T) return q; const q = [x, y], an = `${i},${j}`; kume.has(an) ? kume.get(an).push(q) : kume.set(an, [q]); return q; };
  const L = segs.map((s) => [tut(s[0], s[1]), tut(s[2], s[3])]).filter(([a, b]) => a !== b);
  for (const [a, b] of L) { say.set(a, (say.get(a) || 0) + 1); say.set(b, (say.get(b) || 0) + 1); }
  const ls = L.map(([a, b]) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = ((b[0] - a[0]) / l) * EK, uy = ((b[1] - a[1]) / l) * EK, A = say.get(a) === 1 ? [a[0] - ux, a[1] - uy] : a, B = say.get(b) === 1 ? [b[0] + ux, b[1] + uy] : b; return gf.createLineString([C(A[0], A[1]), C(B[0], B[1])]); });
  try { const pz = new jsts.operation.polygonize.Polygonizer(), o = []; pz.add(gf.createGeometryCollection(ls).union()); for (const it = pz.getPolygons().iterator(); it.hasNext();) { const g = it.next(); if (g.getArea() > 0.02) o.push(g); } return o; } catch (e) { console.warn('yuzler', e); return []; }
}
const halkaG = (gf, h, u) => { const cs = []; for (let i = 0; i < h.length; i += 2) cs.push(new jsts.geom.Coordinate(Math.round(h[i] * u * 1000) / 1000, Math.round(h[i + 1] * u * 1000) / 1000)); if (cs.length < 3) return null; cs.push(cs[0]); try { const g = gf.createPolygon(gf.createLinearRing(cs)).buffer(0); return g.isEmpty() ? null : g; } catch { return null; } };
const cokgenler = (g) => { const o = []; for (let i = 0; g && i < g.getNumGeometries(); i++) { const q = g.getGeometryN(i); if (q.getExteriorRing && !q.isEmpty()) o.push(q); } return o; };
const cik = (q) => { const r = (l) => l.getCoordinates().slice(0, -1).map((c) => [c.x, c.y]), holes = []; for (let i = 0; i < q.getNumInteriorRing(); i++) { const h = r(q.getInteriorRingN(i)); if (alanR(h) > 0.05) holes.push(h); } return { ring: r(q.getExteriorRing()), holes, a: q.getArea() }; };
const guvenli = (f, a, b) => { try { return a[f](b); } catch { try { return a.buffer(0.001)[f](b.buffer(0.001)); } catch { return a; } } };
const birlik = (gf, L) => { if (!L.length) return null; try { return gf.createGeometryCollection(L).union(); } catch { return L.reduce((a, b) => (a ? guvenli('union', a, b) : b), null); } };
class Izgara {                                              // "bu nokta şu çizgilerden birinin üstünde mi?"
  constructor(segs) { this.m = new Map(); for (const s of segs) { const n = Math.max(1, Math.ceil(Math.hypot(s[2] - s[0], s[3] - s[1]))), g = new Set(); for (let i = 0; i <= n; i++) { const x = Math.floor((s[0] + ((s[2] - s[0]) * i) / n) / 2), y = Math.floor((s[1] + ((s[3] - s[1]) * i) / n) / 2); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) g.add(`${x + a},${y + b}`); } for (const k of g) this.m.has(k) ? this.m.get(k).push(s) : this.m.set(k, [s]); } }
  ustunde(x, y, tol) { for (const s of this.m.get(`${Math.floor(x / 2)},${Math.floor(y / 2)}`) || []) { const dx = s[2] - s[0], dy = s[3] - s[1], t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / (dx * dx + dy * dy))); if (Math.hypot(s[0] + dx * t - x, s[1] + dy * t - y) < tol) return true; } return false; }
}
function pay(f, iz) { let t = 0, o = 0; for (const r of [f.ring, ...f.holes]) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const l = Math.hypot(r[i][0] - r[j][0], r[i][1] - r[j][1]); t += l; if (iz.ustunde((r[i][0] + r[j][0]) / 2, (r[i][1] + r[j][1]) / 2, 0.02)) o += l; } return t ? o / t : 0; }

// P: { birim, katmanlar:[{ad, rol, seg, halka, grup?}], boya:[[x, y, rol|'bos']] }, binalar: [[ [x,y].. ]..]
export function duzenCoz(P, binalar) {
  const gf = new jsts.geom.GeometryFactory(), u = P.birim, S = new Map(), sonuc = { alan: {}, hat: {}, kalin: {}, hatBoy: {}, atom: [], bos: [], buyuk: false };
  const seg = (k) => { let s = S.get(k); if (!s) S.set(k, (s = segler(k, u))); return s; };
  const kat = (rol) => P.katmanlar.filter((k) => k.rol === rol), acik = P.katmanlar.filter((k) => k.rol !== 'gizli'), alanVar = ALAN.some((r) => kat(r).length) || (P.boya || []).length > 0;
  // 1) bütün görünen çizgilerin böldüğü en küçük kapalı alanlar
  let hepsi = []; const toplam = acik.reduce((t, k) => t + k.n, 0);
  if (toplam <= SINIR) for (const k of acik) hepsi = hepsi.concat(seg(k)); else { sonuc.buyuk = true; for (const k of acik) if (k.rol !== 'cizgi' && hepsi.length + k.n <= SINIR) hepsi = hepsi.concat(seg(k)); }
  const atomG = yuzler(gf, hepsi); sonuc.atom = atomG.map(cik);
  const binaG = birlik(gf, binalar.map((r) => { const cs = r.map((p) => new jsts.geom.Coordinate(p[0], p[1])); cs.push(cs[0]); try { return gf.createPolygon(gf.createLinearRing(cs)).buffer(0); } catch { return null; } }).filter(Boolean));
  // 2) alan rolleri: kendi içinde kapanan çizgiler + sınırının en az yarısı o role ait olan alanlar
  let parca = [];
  if (alanVar) for (const rol of ALAN) {
    const L = [], K = kat(rol); if (!K.length) { sonuc.alan[rol] = []; continue; }
    let own = []; const delik = [];
    for (const k of K) { const once = L.length, s = seg(k), gr = new Map();
      k.halka.forEach((h, i) => { const g = halkaG(gf, h, u); if (!g) return; const n = k.grup ? k.grup[i] : 0; if (n) gr.has(n) ? gr.get(n).push(g) : gr.set(n, [g]); else L.push(g); });
      for (const G of gr.values()) { let d = null; for (const g of G) d = d ? guvenli('symDifference', d, g) : g; const b = birlik(gf, G), x = guvenli('difference', b, d); L.push(d); if (!x.isEmpty() && x.getArea() > 0.05) delik.push(x); }   // tarama: iç içe sınırlar delik demektir
      if (s.length <= SINIR) { L.push(...yuzler(gf, s)); own = own.concat(s); }
      if (own.length) { const iz = new Izgara(s); sonuc.atom.forEach((f, i) => { if (pay(f, iz) >= 0.5) L.push(atomG[i]); }); }
      if (L.length === once) sonuc.bos.push(k.ad); }
    let g = birlik(gf, L); for (const d of delik) g = g && guvenli('difference', g, d);
    for (const q of cokgenler(g)) parca.push({ rol, g: q });
  }
  // 3) küçük alan büyüğün üstüne gelir (araç yolundaki yeşil ada gibi); binalar her zaman öncelikli
  parca.sort((a, b) => a.g.getArea() - b.g.getArea()); let dolu = binaG; const son = Object.fromEntries(ALAN.map((r) => [r, []]));
  for (const p of parca.slice(0, 600)) { const g = dolu ? guvenli('difference', p.g, dolu) : p.g; if (g.isEmpty()) continue; son[p.rol].push(...cokgenler(g)); dolu = dolu ? guvenli('union', dolu, g) : g; }
  const G = Object.fromEntries(ALAN.map((r) => [r, birlik(gf, son[r])]));
  // 4) elle boyanan alanlar
  for (const [x, y, rol] of P.boya || []) { let en = -1; sonuc.atom.forEach((f, i) => { if (yuzde(f, x, y) && (en < 0 || f.a < sonuc.atom[en].a)) en = i; }); if (en < 0) continue;
    let g = atomG[en]; for (const r of ALAN) if (G[r]) G[r] = guvenli('difference', G[r], g);
    if (rol !== 'bos') { if (binaG) g = guvenli('difference', g, binaG); G[rol] = G[rol] ? guvenli('union', G[rol], g) : g; } }
  for (const r of ALAN) sonuc.alan[r] = cokgenler(G[r]).filter((q) => q.getArea() > 0.3).map(cik);
  // 5) hatlar: çift çizgiyle çizilmiş ince şerit kendi kalınlığıyla, tek çizgi hat olarak
  for (const rol of HAT) { sonuc.hat[rol] = []; sonuc.kalin[rol] = [];
    for (const k of kat(rol)) { const s = seg(k), boy = k.boy || HAT_BOY[rol] || 0; let ince = [];
      if (rol !== 'isaret' && s.length <= SINIR) ince = yuzler(gf, s).map(cik).filter((f) => !f.holes.length ? (2 * f.a) / cevre(f.ring) < 0.8 && f.a > 0.05 : (2 * f.a) / (cevre(f.ring) + f.holes.reduce((t, h) => t + cevre(h), 0)) < 0.8);
      const kenar = []; for (const f of ince) { sonuc.kalin[rol].push({ ...f, boy }); for (const r of [f.ring, ...f.holes]) for (let i = 0, j = r.length - 1; i < r.length; j = i++) kenar.push([r[j][0], r[j][1], r[i][0], r[i][1]]); }
      const iz = ince.length ? new Izgara(kenar) : null;
      for (const q of s) { if (iz && iz.ustunde((q[0] + q[2]) / 2, (q[1] + q[3]) / 2, 0.02)) continue; sonuc.hat[rol].push([[q[0], q[1]], [q[2], q[3]], boy]); } } }
  return sonuc;
}
