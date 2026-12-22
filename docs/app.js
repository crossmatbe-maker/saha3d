// Saha Modeli - Adım 1 görüntüleyicisi.
// Sahne verisi uret.js ile adresten, tarayıcıda üretilir -> arazi, yollar, ağaçlar, gökyüzü.
// Yerel eksenler: x = doğu, y = kuzey, z = yukarı.  three.js: (x, z, -y).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const msg = (t) => { $('loadmsg').textContent = t; };
const rnd = (seed) => { let s = seed * 9301 + 49297; return () => ((s = (s * 16807 + 11) % 2147483647) / 2147483647); };

// ---------------------------------------------------------------- veri
import { sahaHazir, onizlemeKaydet, bloklarUret, catilarUret, kayitGuncelle, enKucukDikdortgen } from './uret.js?v=16';
const index = await (await fetch('./data/index.json?v=16')).json();
const D0 = await sahaHazir();           // adres ekranı; veri hazır olunca devam eder (D0 = kayıttaki asıl veri)
let adimAcik = 1;                       // 1 = saha, 2 = proje kütlesi
const proje = () => (D0.proje ||= { bloklar: [], mevcut: false });
const D = { ...D0, report: structuredClone(D0.report) };   // çizim kopyası: aşağıda sadeleştirilir, kayıt bozulmaz
msg('3B MODEL KURULUYOR');
// Adım 1'de çit, bahçe duvarı ve tel çit çizilmez (kullanıcı kararı); veri kayıtta durur.
const CIZ_SINIR = false;
if (!CIZ_SINIR) { D.hedges = []; D.fences = []; D.walls = []; delete D.report.sayilar['Çit hattı']; }
const CIZ_LAMBA = false;                // sokak lambaları ve direkler de çizilmez
if (!CIZ_LAMBA) D.poles = [];
const CIZ_BITKI = false;                // ağaçlar ve yakındaki ot öbekleri son aşamada eklenecek; veri kayıtta durur
if (!CIZ_BITKI) { D.trees = []; delete D.report.sayilar['Ağaç']; D.report.tests = D.report.tests.filter((t) => !/^Ağaç/.test(t[0])); }
document.getElementById('bAdres').addEventListener('click', () => { history.replaceState(null, '', location.pathname + location.search); location.reload(); });
const AVG = index.avg;

const T = D.terrain;
function hAt(x, y) {                       // arazi kotu (çift doğrusal)
  const fx = Math.min(Math.max((x - T.x0) / T.cell, 0), T.n - 1.001), fy = Math.min(Math.max((y - T.y0) / T.cell, 0), T.n - 1.001);
  const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j, z = T.z, n = T.n;
  return (z[j * n + i] * (1 - u) + z[j * n + i + 1] * u) * (1 - v) + (z[(j + 1) * n + i] * (1 - u) + z[(j + 1) * n + i + 1] * u) * v;
}

// ---------------------------------------------------------------- sahne
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.82;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.3, 9000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.497; controls.minDistance = 1.5; controls.maxDistance = 1400;

const loader = new THREE.TextureLoader();
const maxAniso = renderer.capabilities.getMaxAnisotropy();
function tex(name, srgb = true, rep = true) {
  return new Promise((ok) => loader.load(name, (t) => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso; ok(t);
  }));
}
msg('DOKULAR YÜKLENİYOR');
const names = ['asfalt', 'cim', 'tugla', 'kiremit', 'arduaz', 'parke', 'siva', 'kabuk'];
const TX = {};
await Promise.all(names.flatMap((n) => [tex(`./tex/${n}_d.jpg?v=16`).then((t) => (TX[n] = t)), tex(`./tex/${n}_n.jpg?v=16`, false).then((t) => (TX[n + 'N'] = t))]));
const duz = (c) => { const k = document.createElement('canvas'); k.width = k.height = 4; const g = k.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 4, 4); const t = new THREE.CanvasTexture(k); t.colorSpace = THREE.SRGBColorSpace; return t; };
const orthoTex = await new Promise((ok) => loader.load(D.ortho.url, (t) => { t.colorSpace = THREE.SRGBColorSpace; ok(t); }, undefined, () => ok(duz('#5c6650'))));   // yalnızca geniş alan tonu için
const maskTex = duz('#fff');
const skyTex = await tex('./tex/gok.jpg', true, false);
skyTex.mapping = THREE.EquirectangularReflectionMapping;
scene.background = skyTex;
scene.environment = new THREE.PMREMGenerator(renderer).fromEquirectangular(skyTex).texture;
const horizon = new THREE.Color().setRGB(index.sky.horizon[0] / 255, index.sky.horizon[1] / 255, index.sky.horizon[2] / 255, THREE.SRGBColorSpace);
scene.fog = new THREE.FogExp2(horizon.clone(), 0.00085);

const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06;
const sc = sun.shadow.camera; sc.near = 10; sc.far = 900;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xe2ebf5, 0x8d8a78, 0.9);
scene.add(hemi);

msg('ARAZİ KURULUYOR');
const grassTint = { value: new THREE.Vector3(1, 1, 1) };
const clayList = [];                       // [mesh, asıl malzeme] - gri maket için
const add = (mesh, cast = true, recv = true) => { mesh.castShadow = cast; mesh.receiveShadow = recv; scene.add(mesh); clayList.push([mesh, mesh.material]); return mesh; };

// ---------------------------------------------------------------- arazi
{
  const n = T.n, pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), idx = [];
  const OH = D.ortho.half;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = T.x0 + i * T.cell, y = T.y0 + j * T.cell, k = j * n + i;
    pos.set([x, T.z[k], -y], k * 3); uv.set([(x + OH) / (2 * OH), (y + OH) / (2 * OH)], k * 2);
  }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; idx.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.MeshStandardMaterial({ map: orthoTex, roughness: 1, metalness: 0 });
  m.onBeforeCompile = (s) => {                 // ortofoto rengi + yakında çim/parke dokusu
    s.uniforms.tG = { value: TX.cim }; s.uniforms.tP = { value: TX.parke }; s.uniforms.tM = { value: maskTex };
    s.uniforms.uGrass = grassTint; s.uniforms.aG = { value: new THREE.Vector3(...AVG.cim) }; s.uniforms.aP = { value: new THREE.Vector3(...AVG.parke) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;uniform sampler2D tG;uniform sampler2D tP;uniform sampler2D tM;uniform vec3 aG;uniform vec3 aP;uniform vec3 uGrass;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 o=diffuseColor.rgb;
        vec3 ob=texture2D(map,vMapUv,5.0).rgb;                 // çok geniş alan tonu: fotoğraf ayrıntısı yok
        float isG=1.0;   // Adım 1 (yapısız): yol ve kaldırım dışındaki her yer çim
        float macro=0.82+0.36*texture2D(tG,vWP.xz*0.0061+0.17).g/aG.g*0.5;     // büyük ölçekli ton değişimi
        vec3 dg=mix(texture2D(tG,vWP.xz*0.33).rgb,texture2D(tG,vWP.xz*0.047+0.3).rgb,0.4);
        vec3 dp=mix(texture2D(tP,vWP.xz*0.45).rgb,texture2D(tP,vWP.xz*0.06+0.2).rgb,0.3);
        vec3 tg=mix(ob,vec3(0.075,0.15,0.028),0.9)*uGrass*macro;
        vec3 tp=mix(ob,vec3(0.34,0.33,0.31),0.7);
        vec3 near=mix(dp*(tp/aP),dg*(tg/aG),isG);
        float k=1.0;
        diffuseColor.rgb=mix(o,near,k);`);
  };
  add(new THREE.Mesh(g, m), false, true);
  // uzak zemin: ufka kadar tek renk, sis içinde kaybolur
  let s = 0; for (let i = 0; i < n; i++) s += T.z[i] + T.z[(n - 1) * n + i] + T.z[i * n] + T.z[i * n + n - 1];
  const far = new THREE.Mesh(new THREE.RingGeometry(T.cell * (n - 1) * 0.498, 9000, 64, 1), new THREE.MeshStandardMaterial({ color: 0x40673a, roughness: 1 }));
  far.rotation.x = -Math.PI / 2; far.position.y = s / (4 * n) - 0.3; add(far, false, false);
  const inner = new THREE.Mesh(new THREE.PlaneGeometry(2600, 2600), far.material);
  inner.rotation.x = -Math.PI / 2; inner.position.y = T.z.reduce((m, v) => Math.min(m, v), 1e9) - 1.5; add(inner, false, false);
}

// ---------------------------------------------------------------- yardımcılar
class Soup {                                  // üçgen biriktirici
  constructor() { this.p = []; this.u = []; this.c = []; }
  tri(a, b, c, ua, ub, uc, col) { this.p.push(...a, ...b, ...c); this.u.push(...ua, ...ub, ...uc); if (col) this.c.push(...col, ...col, ...col); }
  quad(a, b, c, d, ua, ub, uc, ud, col) { this.tri(a, b, c, ua, ub, uc, col); this.tri(a, c, d, ua, uc, ud, col); }
  quad2(a, b, c, d, ua, ub, uc, ud, cb, ct) { this.p.push(...a, ...b, ...c, ...a, ...c, ...d); this.u.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud); this.c.push(...cb, ...cb, ...ct, ...cb, ...ct, ...ct); }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    if (this.c.length) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeVertexNormals(); return g;
  }
}
const P3 = (x, y, z) => [x, z, -y];
function triangulate(ring, holes = []) {
  const c = ring.map((p) => new THREE.Vector2(p[0], p[1])), h = holes.map((r) => r.map((p) => new THREE.Vector2(p[0], p[1])));
  return { pts: [...ring, ...holes.flat()], tris: THREE.ShapeUtils.triangulateShape(c, h) };
}
const BOL = Math.max(2.5, T.cell * 0.8);                // yüzey üçgenlerinin en uzun kenarı: arazi ızgarasıyla uyumlu
function drape(soup, poly, off, scale, col, skirt = 0) {     // çokgeni araziye serer
  const { pts, tris } = triangulate(poly.ring, poly.holes || []);
  // köprü tabliyesi: araziye inmez, iki ucundaki kotlar arasında düz uzanır
  let zf = (x, y) => hAt(x, y) + off;
  if (poly.duz) { const k = poly.duz; zf = (x, y) => Math.max(hAt(x, y) + (poly.ust ? 0.6 : 0), k[0] + k[1] * x + k[2] * y) + off + (poly.ust ? 0.1 : 0.02); if (poly.ust) skirt = Math.max(skirt, 0.9); }
  else if (poly.bridge) { let best = null; const r = poly.ring;       // eski kayıt: iki uç arasındaki düz tabliye
    for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const d = Math.hypot(r[i][0] - r[j][0], r[i][1] - r[j][1]); if (!best || d > best.d) best = { d, a: r[i], b: r[j] }; }
    const ux = (best.b[0] - best.a[0]) / best.d, uy = (best.b[1] - best.a[1]) / best.d, tOf = (p) => ((p[0] - best.a[0]) * ux + (p[1] - best.a[1]) * uy) / best.d;
    const uc = (lo, hi) => { const v = r.filter((p) => { const t = tOf(p); return t >= lo && t <= hi; }).map((p) => hAt(p[0], p[1])); return v.reduce((s, x) => s + x, 0) / v.length; };
    const z0 = uc(-1, 0.12), z1 = uc(0.88, 2); zf = (x, y) => Math.max(hAt(x, y), z0 + (z1 - z0) * Math.min(1, Math.max(0, tOf([x, y])))) + off + 0.1; skirt = Math.max(skirt, 0.9); }
  const yay = (A, B, C) => {                                // arazi 5 m'lik ızgara: uzun üçgenler bölünmezse yüzey araziye gömülür
    const ab = Math.hypot(A[0] - B[0], A[1] - B[1]), bc = Math.hypot(B[0] - C[0], B[1] - C[1]), ca = Math.hypot(C[0] - A[0], C[1] - A[1]), m = Math.max(ab, bc, ca);
    if (m > BOL) { if (m === ab) { const M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]; yay(A, M, C); yay(M, B, C); } else if (m === bc) { const M = [(B[0] + C[0]) / 2, (B[1] + C[1]) / 2]; yay(A, B, M); yay(A, M, C); } else { const M = [(C[0] + A[0]) / 2, (C[1] + A[1]) / 2]; yay(A, B, M); yay(M, B, C); } return; }
    const q = [A, B, C], v = q.map((p) => P3(p[0], p[1], zf(p[0], p[1]))), u = q.map((p) => [p[0] * scale, p[1] * scale]);
    const n = (v[1][0] - v[0][0]) * (v[2][2] - v[0][2]) - (v[1][2] - v[0][2]) * (v[2][0] - v[0][0]);
    n < 0 ? soup.tri(v[0], v[1], v[2], u[0], u[1], u[2], col) : soup.tri(v[0], v[2], v[1], u[0], u[2], u[1], col);
  };
  for (const t of tris) yay(pts[t[0]], pts[t[1]], pts[t[2]]);
  if (skirt) for (const r of [poly.ring, ...(poly.holes || [])]) for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], za = zf(a[0], a[1]), zb = zf(b[0], b[1]), l = Math.hypot(b[0] - a[0], b[1] - a[1]) * scale;
    const A = P3(a[0], a[1], za), B = P3(b[0], b[1], zb), A0 = P3(a[0], a[1], za - skirt), B0 = P3(b[0], b[1], zb - skirt);
    soup.quad(A, B, B0, A0, [0, 0], [l, 0], [l, 0.1], [0, 0.1], col); soup.quad(B, A, A0, B0, [l, 0], [0, 0], [0, 0.1], [l, 0.1], col);
  }
}
function ribbon(soup, path, w, h, off, uScale, col, top = true) {   // çit, duvar: araziyi izleyen şerit kutu
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
    if (l < 0.05) continue;
    const nx = (-dy / l) * w / 2, ny = (dx / l) * w / 2, za = hAt(a[0], a[1]) + off, zb = hAt(b[0], b[1]) + off, u = l * uScale, v = h * uScale;
    const q = (sx, p, z) => P3(p[0] + nx * sx, p[1] + ny * sx, z);
    for (const s of [1, -1]) {
      const A = q(s, a, za - 0.3), B = q(s, b, zb - 0.3), C = q(s, b, zb + h), E = q(s, a, za + h);
      s > 0 ? soup.quad(A, B, C, E, [0, 0], [u, 0], [u, v], [0, v], col) : soup.quad(B, A, E, C, [u, 0], [0, 0], [0, v], [u, v], col);
    }
    if (top && w > 0.05) soup.quad(q(1, a, za + h), q(1, b, zb + h), q(-1, b, zb + h), q(-1, a, za + h), [0, 0], [u, 0], [u, w * uScale], [0, w * uScale], col);
  }
}
const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, ...o });

// ---------------------------------------------------------------- yollar
msg('YOLLAR ÇİZİLİYOR');
{
  TX.asfalt.repeat.set(1, 1);
  const road = new Soup(); for (const r of D.roads) drape(road, r, 0.05, 1 / 3.2);
  const mr = std({ map: TX.asfalt, normalMap: TX.asfaltN, color: 0xffffff, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  mr.onBeforeCompile = (sh) => {
    sh.uniforms.tO = { value: orthoTex }; sh.uniforms.aA = { value: new THREE.Vector3(...AVG.asfalt) }; sh.uniforms.oh = { value: D.ortho.half };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;uniform sampler2D tO;uniform vec3 aA;uniform float oh;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float big=0.96+0.08*texture2D(map,vWP.xz*0.013+0.37).g/aA.g*0.5;      // çok hafif geniş ton farkı, karo deseni görünmesin
        diffuseColor.rgb=diffuseColor.rgb/aA*vec3(0.098,0.098,0.102)*big;`);
  };
  add(new THREE.Mesh(road.geo(), mr), false, true);
  const sw = new Soup(); for (const r of D.sidewalks) drape(sw, r, 0.14, 0.45, null, 0.2);
  const pc = new THREE.Color().setRGB(0.36 / AVG.parke[0], 0.35 / AVG.parke[1], 0.33 / AVG.parke[2]);
  const curb = new Soup(); for (const l of D.curbs || []) ribbon(curb, l, 0.16, 0.15, 0.0, 1, null, true);
  add(new THREE.Mesh(curb.geo(), std({ color: 0xa9a8a2, roughness: 0.85 })), false, true);
  add(new THREE.Mesh(sw.geo(), std({ map: TX.parke, normalMap: TX.parkeN, color: pc, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })), false, true);
  const mk = new Soup();
  for (const z of D.zebra) drape(mk, { ring: z }, 0.075, 1);
  for (const l of D.lines) ribbon(mk, l, 0.14, 0.0, 0.08, 1, null, true);
  add(new THREE.Mesh(mk.geo(), std({ color: 0xe9e7df, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })), false, true);
  if (D.water.length) { const w = new Soup(); for (const r of D.water) drape(w, { ring: r }, 0.04, 1); add(new THREE.Mesh(w.geo(), std({ color: 0x3f5f6a, roughness: 0.08, metalness: 0.2 })), false, true); }
}

// ---------------------------------------------------------------- pencere atlası
const ATLAS = 5;                                 // 0,1 beyaz doğrama · 2,3 antrasit · 4 kapı   (0 ve 2 gece ışık yakar)
function windowAtlas(emissive) {
  const c = document.createElement('canvas'); c.width = 256 * ATLAS; c.height = 256; const g = c.getContext('2d');
  for (let i = 0; i < ATLAS; i++) {
    const x = i * 256, r = rnd(i + 3);
    if (emissive) {
      g.fillStyle = '#000'; g.fillRect(x, 0, 256, 256);
      if (i === 0 || i === 2) { const gr = g.createLinearGradient(x, 0, x, 256); gr.addColorStop(0, '#ffd9a0'); gr.addColorStop(1, '#f2a85a'); g.fillStyle = gr; g.fillRect(x + 22, 22, 212, 212); g.fillStyle = '#000'; g.fillRect(x + 122, 22, 12, 212); }
      continue;
    }
    const frame = i < 2 ? '#e9e7e0' : '#2a2e31';
    if (i === 4) {                                  // kapı
      g.fillStyle = '#23272a'; g.fillRect(x, 0, 256, 256); g.fillStyle = '#2f3438'; g.fillRect(x + 14, 10, 228, 246);
      g.fillStyle = '#15181a'; g.fillRect(x + 150, 30, 60, 150); g.fillStyle = '#b9bcbd'; g.fillRect(x + 36, 120, 10, 70); continue;
    }
    g.fillStyle = frame; g.fillRect(x, 0, 256, 256);
    const gr = g.createLinearGradient(x, 0, x + 256, 256); gr.addColorStop(0, '#3b4a55'); gr.addColorStop(0.45, '#1c252b'); gr.addColorStop(1, '#2b3840');
    g.fillStyle = gr; g.fillRect(x + 20, 20, 216, 216);
    g.fillStyle = 'rgba(235,232,222,' + (0.25 + r() * 0.35) + ')';   // perde
    g.fillRect(x + 20, 20, 40 + r() * 50, 216); if (i % 2) g.fillRect(x + 236 - 60, 20, 60, 216);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x + 20, 20, 216, 9); g.fillRect(x + 20, 20, 7, 216);   // pencere içi gölgesi
    g.fillStyle = frame; g.fillRect(x + 122, 20, 12, 216);
    g.fillStyle = i < 2 ? '#d5d2c9' : '#1d2022'; g.fillRect(x, 244, 256, 12);                          // denizlik
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t;
}
const winMat = std({ map: windowAtlas(false), emissiveMap: windowAtlas(true), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.18, envMapIntensity: 1.4 });

const CIZ_YAPI = false;
// ---------------------------------------------------------------- yapılar (komşular: gerçekçi ama sade)
msg('KOMŞU YAPILAR KURULUYOR');
{
  const S = { tugla: new Soup(), siva: new Soup(), kiremit: new Soup(), arduaz: new Soup(), duz: new Soup(), pencere: new Soup(), detay: new Soup() };
  const PLINTH = [0.13, 0.13, 0.14], FWHITE = [0.78, 0.78, 0.75], FDARK = [0.035, 0.04, 0.045];
  const lin = (hex) => new THREE.Color(hex).toArray();
  const BRICK = ['#b8755c', '#a4604a', '#c08568', '#96553f', '#ad6e52', '#8c5a48', '#b98f73'].map(lin);
  const DARKB = ['#6e5a50', '#7b6a60', '#5e5450'].map(lin);
  const PLAST = ['#efece4', '#e6dfd0', '#d9d6ce', '#f4f1ea', '#cfc8ba', '#e9dcc4'].map(lin);
  const CLAY = lin('#a65a3d'), SLATE = lin('#4d5158');
  const WS = 1 / 2.4;                          // duvar dokusu: 2,4 m'de bir tekrar
  // Adım 1'de yapılar çizilmez (kullanıcı kararı); veri scene.json'da durur.
  for (const b of (CIZ_YAPI ? D.buildings : [])) {
    const r = rnd(b.seed + 1), house = b.n !== 'ANE' && b.n !== 'CPE';
    let wall, col; const pick = r();
    const pPl = b.roof === 'flat' && house ? 0.5 : house ? 0.2 : 0.3;
    if (pick < pPl) { wall = S.siva; col = PLAST[Math.floor(r() * PLAST.length)]; }
    else if (pick < pPl + 0.13) { wall = S.tugla; col = DARKB[Math.floor(r() * DARKB.length)]; }
    else { wall = S.tugla; col = BRICK[Math.floor(r() * BRICK.length)]; }
    col = wall === S.siva ? col : col.map((v, i) => Math.min(4, v / AVG.tugla[i]));   // hedef renk / doku ortalaması
    const roofS = b.kind === 'clay' ? S.kiremit : b.kind === 'slate' ? S.arduaz : S.duz;
    const jit = 0.85 + r() * 0.3, tgt = b.kind === 'clay' ? CLAY : SLATE, av = b.kind === 'clay' ? AVG.kiremit : AVG.arduaz;
    const rc = b.kind === 'flat' ? [jit, jit, jit] : tgt.map((v, i) => Math.min(4, v * jit / av[i]));
    const [dx, dy] = b.rd, darkFrame = wall === S.siva ? r() < 0.75 : r() < 0.3;
    let doorDone = !house, best = null;
    if (house) for (const part of b.parts) part.ring.forEach((a, k) => {           // kapı: en uzun açık kenar
      const c = part.ring[(k + 1) % part.ring.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (part.open[k] && !(part.ridge[k] && part.ridge[(k + 1) % part.ring.length]) && (!best || l > best.l)) best = { part, k, l };
    });
    if (b.roof === 'gable' && house && r() < 0.65) {                         // baca
      const p0 = b.parts[0], ks = p0.ring.map((_, k) => k).filter((k) => p0.ridge[k] && p0.ridge[(k + 1) % p0.ring.length]);
      if (ks.length) {
        const a = p0.ring[ks[0]], c = p0.ring[(ks[0] + 1) % p0.ring.length], t = 0.2 + r() * 0.6, zr = p0.h[ks[0]], hw = 0.3;
        const cx = a[0] + (c[0] - a[0]) * t - dy * 0.7, cy = a[1] + (c[1] - a[1]) * t + dx * 0.7, z0 = zr - 1.2, z1 = zr + 0.85;
        const cr = [[cx - hw, cy - hw], [cx + hw, cy - hw], [cx + hw, cy + hw], [cx - hw, cy + hw]], bc = lin('#9a6450').map((v, i) => v / AVG.tugla[i]);
        for (let k = 0; k < 4; k++) { const p = cr[k], q = cr[(k + 1) % 4]; S.tugla.quad(P3(p[0], p[1], z0), P3(q[0], q[1], z0), P3(q[0], q[1], z1), P3(p[0], p[1], z1), [0, 0], [0.25, 0], [0.25, 0.8], [0, 0.8], bc); }
        S.detay.quad(P3(cr[0][0], cr[0][1], z1), P3(cr[1][0], cr[1][1], z1), P3(cr[2][0], cr[2][1], z1), P3(cr[3][0], cr[3][1], z1), [0, 0], [1, 0], [1, 1], [0, 1], FDARK);
      }
    }
    for (const part of b.parts) {
      const rg = part.ring, n = rg.length;
      let area = 0; for (let k = 0; k < n; k++) { const a = rg[k], c = rg[(k + 1) % n]; area += a[0] * c[1] - c[0] * a[1]; }
      const ccw = area > 0;
      // çatı
      const { tris } = triangulate(rg);
      for (const t of tris) {
        const v = t.map((i) => P3(rg[i][0], rg[i][1], part.h[i] + 0.02)), u = t.map((i) => [(rg[i][0] * dx + rg[i][1] * dy) / 1.1, (-rg[i][0] * dy + rg[i][1] * dx) / 0.9]);
        const nn = (v[1][0] - v[0][0]) * (v[2][2] - v[0][2]) - (v[1][2] - v[0][2]) * (v[2][0] - v[0][0]);
        nn < 0 ? roofS.tri(v[0], v[1], v[2], u[0], u[1], u[2], rc) : roofS.tri(v[0], v[2], v[1], u[0], u[2], u[1], rc);
      }
      // duvarlar
      for (let k = 0; k < n; k++) {
        const k2 = (k + 1) % n; if (part.ridge[k] && part.ridge[k2]) continue;      // bölme çizgisi: duvar yok
        const a = rg[k], c = rg[k2], ha = part.h[k], hc = part.h[k2], l = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (l < 0.03) continue;
        const z0 = Math.min(hAt(a[0], a[1]), hAt(c[0], c[1]), b.zg) - 0.6;
        const A = P3(a[0], a[1], z0), B = P3(c[0], c[1], z0), C = P3(c[0], c[1], hc), E = P3(a[0], a[1], ha);
        const uv = [[0, z0 * WS], [l * WS, z0 * WS], [l * WS, hc * WS], [0, ha * WS]];
        const cb = col.map((v) => v * 0.7);
        ccw ? wall.quad2(A, B, C, E, ...uv, cb, col) : wall.quad2(B, A, E, C, uv[1], uv[0], uv[3], uv[2], cb, col);
        const ex = (c[0] - a[0]) / l, ey = (c[1] - a[1]) / l, ox = ccw ? ey : -ey, oy = ccw ? -ex : ex;
        const band = (off, zA0, zA1, zC0, zC1, bc) => {                      // duvarın önünde ince şerit
          const q = (p, z) => P3(p[0] + ox * off, p[1] + oy * off, z), Q = [q(a, zA0), q(c, zC0), q(c, zC1), q(a, zA1)], U = [[0, 0], [1, 0], [1, 1], [0, 1]];
          ccw ? S.detay.quad(Q[0], Q[1], Q[2], Q[3], ...U, bc) : S.detay.quad(Q[1], Q[0], Q[3], Q[2], U[1], U[0], U[3], U[2], bc);
        };
        if (part.open[k] && l > 0.8) {
          const ga = hAt(a[0], a[1]), gc = hAt(c[0], c[1]);
          if (house) band(0.02, ga - 0.4, ga + 0.42, gc - 0.4, gc + 0.42, PLINTH);                       // su basman
          if (Math.abs(ha - hc) < 0.06) band(0.07, ha - 0.2, ha + 0.04, hc - 0.2, hc + 0.04, darkFrame ? FDARK : FWHITE);   // saçak / harpuşta
        }
        // pencereler
        if (!house || !part.open[k] || l < 3.0) continue;
        const base = Math.max(hAt(a[0], a[1]), hAt(c[0], c[1])) + 0.15, top = Math.min(ha, hc), floors = Math.max(1, Math.min(4, Math.round((top - base) / 2.9)));
        const cnt = Math.max(1, Math.floor((l - 0.9) / 2.5)), gap = l / cnt;
        const isDoorEdge = !doorDone && best && best.part === part && best.k === k, doorAt = isDoorEdge ? Math.floor(r() * cnt) : -1;
        if (isDoorEdge) doorDone = true;
        for (let f = 0; f < floors; f++) for (let w = 0; w < cnt; w++) {
          const door = f === 0 && w === doorAt, ww = door ? 1.0 : Math.min(1.25, gap * 0.5), wh = door ? 2.1 : f === 0 ? 1.5 : 1.3;
          const zb = door ? base - 0.1 : base + f * 2.9 + (f === 0 ? 0.85 : 0.95), zt = zb + wh;
          if (zt > top - 0.25) continue;
          const t0 = gap * (w + 0.5) - ww / 2, t1 = t0 + ww, tile = door ? 4 : (darkFrame ? 2 : 0) + (r() < 0.5 ? 0 : 1);
          const q = (t, z) => P3(a[0] + ex * t + ox * 0.035, a[1] + ey * t + oy * 0.035, z);
          const u0 = tile / ATLAS + 0.002, u1 = (tile + 1) / ATLAS - 0.002;
          const Q = [q(t0, zb), q(t1, zb), q(t1, zt), q(t0, zt)], U = [[u0, 0], [u1, 0], [u1, 1], [u0, 1]];
          ccw ? S.pencere.quad(Q[0], Q[1], Q[2], Q[3], ...U) : S.pencere.quad(Q[1], Q[0], Q[3], Q[2], U[1], U[0], U[3], U[2]);
        }
      }
    }
  }
  const vc = { vertexColors: true };
  add(new THREE.Mesh(S.tugla.geo(), std({ map: TX.tugla, normalMap: TX.tuglaN, ...vc })));
  add(new THREE.Mesh(S.siva.geo(), std({ normalMap: TX.sivaN, normalScale: new THREE.Vector2(0.5, 0.5), ...vc, roughness: 0.95 })));
  add(new THREE.Mesh(S.kiremit.geo(), std({ map: TX.kiremit, normalMap: TX.kiremitN, ...vc, roughness: 0.8 })));
  add(new THREE.Mesh(S.arduaz.geo(), std({ map: TX.arduaz, normalMap: TX.arduazN, ...vc, roughness: 0.7 })));
  add(new THREE.Mesh(S.duz.geo(), std({ map: TX.asfalt, normalMap: TX.asfaltN, color: 0xa2a4a6, ...vc, roughness: 0.95 })));
  add(new THREE.Mesh(S.detay.geo(), std({ ...vc, roughness: 0.7 })));
  add(new THREE.Mesh(S.pencere.geo(), winMat), false, true);
}

// ---------------------------------------------------------------- bitki örtüsü
msg('AĞAÇLAR DİKİLİYOR');
function leafTexture(opaque) {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'), r = rnd(opaque ? 5 : 11);
  if (opaque) { g.fillStyle = '#1f2f14'; g.fillRect(0, 0, 256, 256); }
  const leaf = (x, y, s, l) => {
    g.save(); g.translate(x, y); g.rotate(r() * 6.28);
    g.fillStyle = `hsl(${82 + r() * 30},${36 + r() * 24}%,${l}%)`;
    g.beginPath(); g.moveTo(-s, 0); g.quadraticCurveTo(0, -s * 0.62, s, 0); g.quadraticCurveTo(0, s * 0.62, -s, 0); g.fill();
    g.restore();
  };
  if (opaque) { for (let i = 0; i < 2600; i++) leaf(r() * 256, r() * 256, 3.5 + r() * 4, 20 + r() * 30 * r() + (i / 2600) * 14); }
  else for (let pass = 0; pass < 2; pass++) for (let b = 0; b < 11; b++) {            // dallar boyunca küçük yapraklar
    const a = r() * 6.28, len = 55 + r() * 60, bend = (r() - 0.5) * 0.8;
    if (!pass) { g.strokeStyle = '#3a2f22'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + Math.cos(a) * len, 128 + Math.sin(a) * len); g.stroke(); }
    for (let t = 0.12; t < 1; t += 0.045) {
      const aa = a + bend * t, x = 128 + Math.cos(aa) * len * t, y = 128 + Math.sin(aa) * len * t, w = 16 * (1 - t * 0.35);
      leaf(x + (r() - 0.5) * w, y + (r() - 0.5) * w, 5 + r() * 5, (pass ? 34 : 22) + r() * 24);
    }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  if (opaque) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
const leafTex = leafTexture(false);
const leafMat = new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.45, side: THREE.DoubleSide, vertexColors: true, roughness: 0.85 });
const trunkMat = std({ map: TX.kabuk, normalMap: TX.kabukN, color: 0x8a7d70 });
function treeVariant(seed, shape) {               // birim boyda (h = 1) ağaç: gövde + yaprak kartları
  const r = rnd(seed), P = [], N = [], U = [], C = [], I = [];
  const cy = shape.cy, rx = shape.rx, ry = shape.ry, lobes = [];
  for (let i = 0; i < 7; i++) lobes.push([(r() - 0.5) * rx * 1.1, cy + (r() - 0.35) * ry * 1.0, (r() - 0.5) * rx * 1.1, 0.5 + r() * 0.5]);
  const cards = 340;
  for (let i = 0; i < cards; i++) {
    const L = lobes[i % lobes.length], th = r() * 6.283, ph = Math.acos(2 * r() - 1), rad = (0.55 + 0.45 * Math.cbrt(r())) * L[3];
    const d = [Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)];
    const c = [L[0] + d[0] * rad * rx * 0.62, L[1] + d[1] * rad * ry * 0.62, L[2] + d[2] * rad * rx * 0.62];
    if (c[1] < shape.cy - ry * 0.95) c[1] = shape.cy - ry * 0.95 + r() * 0.05;
    const s = shape.card * (0.75 + r() * 0.6);
    // kart düzlemi: dışa bakan yönün etrafında rastgele eğik
    const nrm = new THREE.Vector3(c[0], (c[1] - cy) * 0.8, c[2]).normalize();
    const a = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), t1 = new THREE.Vector3().crossVectors(nrm, a).normalize();
    const face = nrm.clone().lerp(a, 0.55).normalize(), t2 = new THREE.Vector3().crossVectors(face, t1).normalize();
    const shade = 0.42 + 0.58 * Math.min(1, Math.max(0, (c[1] - (cy - ry)) / (2 * ry) * 0.75 + Math.hypot(c[0], c[2]) / rx * 0.45));
    const hue = 0.92 + r() * 0.16, b0 = P.length / 3;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      P.push(c[0] + (t1.x * sx + t2.x * sy) * s, c[1] + (t1.y * sx + t2.y * sy) * s, c[2] + (t1.z * sx + t2.z * sy) * s);
      N.push(nrm.x, nrm.y * 0.6 + 0.4, nrm.z); U.push((sx + 1) / 2, (sy + 1) / 2); C.push(shade * hue, shade, shade * (2 - hue) * 0.9);
    }
    I.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
  }
  const leaves = new THREE.BufferGeometry();
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); leaves.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  leaves.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); leaves.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); leaves.setIndex(I);
  const th = shape.cy - shape.ry * 0.35, trunk = new THREE.CylinderGeometry(0.012, 0.03, th, 7, 1, true); trunk.translate(0, th / 2, 0);
  trunk.attributes.uv.array.forEach((v, i, arr) => { arr[i] = i % 2 ? v * 4 : v * 1.5; });
  return { leaves, trunk };
}
const SHAPES = [{ cy: 0.62, rx: 0.34, ry: 0.36, card: 0.105 }, { cy: 0.66, rx: 0.27, ry: 0.33, card: 0.095 }, { cy: 0.58, rx: 0.40, ry: 0.34, card: 0.11 }, { cy: 0.60, rx: 0.22, ry: 0.40, card: 0.088 }];
const leafMeshes = [], lin2 = (hex) => new THREE.Color(hex).toArray();
{
  const variants = SHAPES.map((s, i) => treeVariant(21 + i * 7, s)), groups = variants.map(() => []);
  D.trees.forEach((t, i) => groups[(i * 7 + Math.floor(t[2])) % variants.length].push(t));
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  variants.forEach((v, vi) => {
    const list = groups[vi]; if (!list.length) return;
    const lm = new THREE.InstancedMesh(v.leaves, leafMat, list.length), tm = new THREE.InstancedMesh(v.trunk, trunkMat, list.length), r = rnd(vi + 90);
    list.forEach((t, i) => {
      const h = Math.max(3, t[2]), w = h * (0.85 + r() * 0.4) * (h > 16 ? 0.8 : 1);
      Q.setFromAxisAngle(up, r() * 6.283);
      M.compose(new THREE.Vector3(t[0], hAt(t[0], t[1]) - 0.1, -t[1]), Q, new THREE.Vector3(w, h, w));
      lm.setMatrixAt(i, M); tm.setMatrixAt(i, M);
      const k = 0.8 + r() * 0.35; lm.setColorAt(i, col.setRGB(k * (0.9 + r() * 0.25), k, k * (0.75 + r() * 0.3)));
    });
    lm.frustumCulled = tm.frustumCulled = false;
    add(lm); add(tm); leafMeshes.push(lm);
  });
  // çitler, duvarlar, direkler
  const hedge = new Soup(), hr = rnd(4);
  for (const p of D.hedges) { const k = 0.75 + hr() * 0.4; ribbon(hedge, p, 0.7 + hr() * 0.3, 1.1 + hr() * 0.8, 0, 1 / 0.55, [k, k * 1.05, k * 0.85]); }
  const hedgeTex = leafTexture(true);
  add(new THREE.Mesh(hedge.geo(), std({ map: hedgeTex, vertexColors: true, roughness: 0.95 })));
  const shell = new Soup(), sr = rnd(4);                                  // dış kabuk: kenarları yumuşatan yapraklar
  for (const p of D.hedges) { const k = 0.75 + sr() * 0.4, w = 0.7 + sr() * 0.3, h = 1.1 + sr() * 0.8; ribbon(shell, p, w + 0.22, h + 0.11, 0, 1 / 1.3, [k * 1.15, k * 1.2, k]); }
  add(new THREE.Mesh(shell.geo(), new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.4, side: THREE.DoubleSide, vertexColors: true, roughness: 0.9 })), false, true).userData.noClay = true;
  const wall = new Soup(); for (const p of D.walls) ribbon(wall, p, 0.22, 0.75, 0, 1 / 2.4, lin2('#a4735c').map((v, i) => v / AVG.tugla[i]));
  add(new THREE.Mesh(wall.geo(), std({ map: TX.tugla, normalMap: TX.tuglaN, vertexColors: true })));
  // tel/ahşap çit: yarı saydam ızgara dokulu tek yüzey
  const fc = document.createElement('canvas'); fc.width = fc.height = 128; const fg = fc.getContext('2d');
  fg.strokeStyle = '#2f3a31'; fg.lineWidth = 1.3; for (let i = 0; i <= 128; i += 11) { fg.beginPath(); fg.moveTo(i, 0); fg.lineTo(i, 128); fg.moveTo(0, i); fg.lineTo(128, i); fg.stroke(); }
  fg.fillStyle = '#2f3a31'; fg.fillRect(0, 0, 7, 128); fg.fillRect(0, 122, 128, 6);
  const ft = new THREE.CanvasTexture(fc); ft.wrapS = ft.wrapT = THREE.RepeatWrapping; ft.colorSpace = THREE.SRGBColorSpace; ft.anisotropy = maxAniso;
  const fence = new Soup(); for (const p of D.fences) ribbon(fence, p, 0.0, 1.2, 0, 1 / 1.2, null, false);
  add(new THREE.Mesh(fence.geo(), new THREE.MeshStandardMaterial({ map: ft, transparent: true, opacity: 0.85, alphaTest: 0.08, side: THREE.DoubleSide, depthWrite: false, roughness: 0.6 })), false, false).userData.noClay = true;
  
  if (D.poles.length) {
    const pg = new THREE.CylinderGeometry(0.07, 0.1, 8, 6); pg.translate(0, 4, 0);
    const pm = new THREE.InstancedMesh(pg, std({ color: 0x6b6f6c, roughness: 0.6, metalness: 0.3 }), D.poles.length);
    D.poles.forEach((p, i) => pm.setMatrixAt(i, M.makeTranslation(p[0], hAt(p[0], p[1]), -p[1])));
    add(pm, true, false);
  }
}

// ---------------------------------------------------------------- sokak lambaları (yola yakın direkler)
const lampGlow = new THREE.MeshBasicMaterial({ color: 0xffc98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
const lampBulb = new THREE.MeshStandardMaterial({ color: 0xe8e4da, emissive: 0xffd29a, emissiveIntensity: 0, roughness: 0.4 });
{
  const lamps = [];
  for (const p of D.poles) {
    let best = null;
    for (const a of D.axes) for (let i = 0; i < a.path.length - 1; i++) {
      const u = a.path[i], v = a.path[i + 1], dx = v[0] - u[0], dy = v[1] - u[1], l2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - u[0]) * dx + (p[1] - u[1]) * dy) / l2));
      const x = u[0] + dx * t, y = u[1] + dy * t, d = Math.hypot(x - p[0], y - p[1]); if (!best || d < best.d) best = { x, y, d };
    }
    if (best && best.d < 9 && best.d > 0.5 && !lamps.some((q) => Math.hypot(q.p[0] - p[0], q.p[1] - p[1]) < 22)) lamps.push({ p, dir: [(best.x - p[0]) / best.d, (best.y - p[1]) / best.d], d: best.d });
  }
  const arm = new Soup(), M = new THREE.Matrix4();
  const head = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.06, 0.14), lampBulb, lamps.length);
  const disc = new THREE.CircleGeometry(1, 28); disc.rotateX(-Math.PI / 2);
  { const c = disc.attributes.position, col = []; for (let i = 0; i < c.count; i++) { const k = i === 0 ? 1 : 0; col.push(k, k, k); } disc.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); }
  lampGlow.vertexColors = true;
  const pool = new THREE.InstancedMesh(disc, lampGlow, lamps.length);
  lamps.forEach((L, i) => {
    const reach = Math.min(1.0, L.d * 0.5), hx = L.p[0] + L.dir[0] * reach, hy = L.p[1] + L.dir[1] * reach, z = hAt(L.p[0], L.p[1]) + 7.9;
    ribbon(arm, [[L.p[0], L.p[1]], [hx, hy]], 0.07, 0.07, 7.9, 1, [0.4, 0.42, 0.42]);
    M.makeRotationY(Math.atan2(L.dir[1], L.dir[0])); M.setPosition(hx, z - 0.02, -hy); head.setMatrixAt(i, M);
    M.makeScale(9, 1, 9); M.setPosition(hx + L.dir[0] * 1.5, hAt(hx, hy) + 0.2, -(hy + L.dir[1] * 1.5)); pool.setMatrixAt(i, M);
  });
  if (lamps.length) { add(new THREE.Mesh(arm.geo(), std({ vertexColors: true, roughness: 0.6 })), false, false); scene.add(head, pool); pool.renderOrder = 3; }
}

// ---------------------------------------------------------------- yakın plan çim (kamerayı izler)
const tuft = (() => {
  const N = 14000, RAD = 34, c = document.createElement('canvas'); c.width = 128; c.height = 64; const g = c.getContext('2d'), r = rnd(31);
  for (let i = 0; i < 70; i++) {
    const x = 6 + r() * 116, h = 22 + r() * 40, lean = (r() - 0.5) * 22;
    g.strokeStyle = `hsl(${78 + r() * 26},${40 + r() * 20}%,${26 + r() * 22}%)`; g.lineWidth = 1.2 + r() * 1.6;
    g.beginPath(); g.moveTo(x, 64); g.quadraticCurveTo(x + lean * 0.3, 64 - h * 0.6, x + lean, 64 - h); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  const P = [], U = [], Nn = [], C = [], I = [];
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI / 3, dx = Math.cos(a) * 0.5, dz = Math.sin(a) * 0.5, b0 = P.length / 3;
    P.push(-dx, 0, -dz, dx, 0, dz, dx, 1, dz, -dx, 1, -dz); U.push(0, 0, 1, 0, 1, 1, 0, 1);
    Nn.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0); C.push(0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 1.15, 1.15, 1.15, 1.15, 1.15, 1.15); I.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); geo.setIndex(I);
  const mat = new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.35, side: THREE.DoubleSide, vertexColors: true, roughness: 1 });
  const mesh = new THREE.InstancedMesh(geo, mat, N); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.count = 0; scene.add(mesh);
  // ortofotodan "çim mi?" maskesi
  const S = 1536, oc = document.createElement('canvas'); oc.width = oc.height = S; const og = oc.getContext('2d', { willReadFrequently: true });
  og.drawImage(maskTex.image, 0, 0, S, S); const px = og.getImageData(0, 0, S, S).data, OH = D.ortho.half;
  const blocked = new Uint8Array(S * S); { const bc = document.createElement('canvas'); bc.width = bc.height = S; const bg = bc.getContext('2d');
    const poly = (ring, grow) => { bg.beginPath(); ring.forEach((p, i) => { const x = (p[0] + OH) / (2 * OH) * S, y = (OH - p[1]) / (2 * OH) * S; i ? bg.lineTo(x, y) : bg.moveTo(x, y); }); bg.closePath(); bg.fill(); if (grow) bg.stroke(); };
    bg.fillStyle = bg.strokeStyle = '#fff'; bg.lineWidth = 1.5;
    if (CIZ_YAPI) for (const b of D.buildings) for (const p of b.parts) poly(p.ring, true); for (const r of D.roads) poly(r.ring, true); for (const r of D.sidewalks) poly(r.ring, true);
    const bd = bg.getImageData(0, 0, S, S).data; for (let i = 0; i < S * S; i++) blocked[i] = bd[i * 4] > 40 ? 1 : 0; }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color(), last = new THREE.Vector2(1e9, 1e9);
  const hash = (i, j, k) => { const v = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
  return { mat, update(cam) {
    const gy = hAt(cam.position.x, -cam.position.z); if (!CIZ_BITKI || cam.position.y - gy > 45) { mesh.count = 0; last.set(1e9, 1e9); return; }
    const f = new THREE.Vector3(); cam.getWorldDirection(f); const cx = cam.position.x + f.x * RAD * 0.55, cy = -(cam.position.z + f.z * RAD * 0.55);
    if (Math.hypot(cx - last.x, cy - last.y) < 3) return; last.set(cx, cy);
    const cell = 0.56, i0 = Math.floor((cx - RAD) / cell), j0 = Math.floor((cy - RAD) / cell), n = Math.ceil(2 * RAD / cell); let k = 0;
    for (let j = j0; j < j0 + n && k < N; j++) for (let i = i0; i < i0 + n && k < N; i++) {
      const x = (i + hash(i, j, 1)) * cell, y = (j + hash(i, j, 2)) * cell, d = Math.hypot(x - cx, y - cy); if (d > RAD) continue;
      const u = Math.floor((x + OH) / (2 * OH) * S), v = Math.floor((OH - y) / (2 * OH) * S); if (u < 0 || v < 0 || u >= S || v >= S) continue;
      if (blocked[v * S + u] || px[(v * S + u) * 4] < 150) continue;
      const fade = 1 - Math.max(0, (d - RAD * 0.7) / (RAD * 0.3)), h = (0.16 + hash(i, j, 3) * 0.2) * (0.5 + 0.5 * fade), w = 0.45 + hash(i, j, 4) * 0.35;
      Q.setFromAxisAngle(up, hash(i, j, 5) * 6.283); M.compose(new THREE.Vector3(x, hAt(x, y) - 0.02, -y), Q, new THREE.Vector3(w, h, w)); mesh.setMatrixAt(k, M);
      const t = 0.8 + hash(i, j, 6) * 0.4; mesh.setColorAt(k, col.setRGB(0.5 * t, 0.62 * t, 0.26 * t)); k++;
    }
    mesh.count = k; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  } };
})();

// ---------------------------------------------------------------- parseller
const target = D.parcels.find((p) => p.capakey === D.meta.parsel);
const cen = (() => { let x = 0, y = 0; for (const p of target.ring) { x += p[0]; y += p[1]; } return [x / target.ring.length, y / target.ring.length]; })();
const overlay = new THREE.Group(); scene.add(overlay);
const cadastre = new THREE.Group(); cadastre.visible = false; scene.add(cadastre);
const icinde = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; } return c; };
const arsaKeys = () => (D0.meta.arsa && D0.meta.arsa.length ? D0.meta.arsa : [D0.meta.parsel]);
const arsaParseller = () => { const k = arsaKeys(); return D.parcels.filter((p) => k.includes(p.capakey)); };
const arsaAlan = () => Math.round(arsaParseller().reduce((s, p) => s + p.area, 0));
const arsadaMi = (b) => { const r = b.ring; let x = 0, y = 0; for (const p of r) { x += p[0]; y += p[1]; } x /= r.length; y /= r.length; return arsaParseller().some((p) => icinde(p.ring, x, y)); };
let arsaDis = [];                                        // proje arsasının dış sınır halkaları
function arsaCiz() {                                     // proje arsası: seçili parsellerin dolgusu ve ortak dış sınırı
  for (const m of overlay.children.slice()) { overlay.remove(m); m.geometry.dispose(); }
  const sec = arsaParseller(), fill = new Soup(); for (const p of sec) drape(fill, { ring: p.ring }, 0.22, 1);
  overlay.add(new THREE.Mesh(fill.geo(), new THREE.MeshBasicMaterial({ color: 0xd9793f, transparent: true, opacity: 0.22, depthWrite: false })));
  let rings = sec.map((p) => p.ring);
  if (sec.length > 1) try { const gf = new jsts.geom.GeometryFactory(), C = (x, y) => new jsts.geom.Coordinate(x, y);
    const u = gf.createGeometryCollection(sec.map((p) => gf.createPolygon(gf.createLinearRing([...p.ring, p.ring[0]].map((q) => C(q[0], q[1]))), []).buffer(0.05))).union(); rings = [];
    for (let n = 0; n < u.getNumGeometries(); n++) { const g = u.getGeometryN(n); if (g.getExteriorRing) rings.push(g.getExteriorRing().getCoordinates().slice(0, -1).map((c) => [c.x, c.y])); }
  } catch (e) { console.warn('arsa birleşimi', e && e.message); }
  arsaDis = rings;
  const edge = new Soup(); for (const r of rings) ribbon(edge, [...r, r[0]], 0.28, 0.0, 0.3, 1, null, true);
  overlay.add(new THREE.Mesh(edge.geo(), new THREE.MeshBasicMaterial({ color: 0xf2a560 })));
  const hayalet = new THREE.Mesh(edge.geo(), new THREE.MeshBasicMaterial({ color: 0xf2a560, depthTest: false, transparent: true, opacity: 0.22 })); hayalet.userData.hayalet = true; hayalet.visible = adimAcik !== 3; overlay.add(hayalet);   // cephe adımında sınır çizgisi binanın önünden geçmesin
}
arsaCiz();
{
  const pts = [];
  for (const p of D.parcels) for (let i = 0; i < p.ring.length; i++) { const a = p.ring[i], b = p.ring[(i + 1) % p.ring.length]; pts.push(a[0], hAt(a[0], a[1]) + 0.35, -a[1], b[0], hAt(b[0], b[1]) + 0.35, -b[1]); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  cadastre.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xfff4d6, transparent: true, opacity: 0.85, depthTest: false })));
}

// ---------------------------------------------------------------- güneş, mevsim, saat
const SEASON = { ilkbahar: { doy: 105, tz: 2, leaf: [0.95, 1.12, 0.7], cut: 0.45, grass: 1.05 }, yaz: { doy: 172, tz: 2, leaf: [1, 1, 1], cut: 0.45, grass: 1 },
  sonbahar: { doy: 288, tz: 2, leaf: [1.75, 1.0, 0.35], cut: 0.5, grass: 0.95 }, kis: { doy: 355, tz: 1, leaf: [1.1, 0.85, 0.55], cut: 0.8, grass: 0.85 } };
function sunPos(doy, hour, tz) {
  const rad = Math.PI / 180, la = D.meta.lat * rad, decl = 23.44 * rad * Math.sin(2 * Math.PI * (284 + doy) / 365), B = 2 * Math.PI * (doy - 81) / 364;
  const eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B), H = ((hour - tz + D.meta.lon / 15 + eot / 60) - 12) * 15 * rad;
  return { el: Math.asin(Math.sin(la) * Math.sin(decl) + Math.cos(la) * Math.cos(decl) * Math.cos(H)), az: Math.atan2(-Math.sin(H), Math.tan(decl) * Math.cos(la) - Math.sin(la) * Math.cos(H)) };
}
const sunDir = new THREE.Vector3(), skyTheta = (index.sky.sunU - 0.5) * 2 * Math.PI, dayFog = horizon.clone(), nightFog = new THREE.Color(0x0b1220), duskFog = new THREE.Color(0xc9967a);
function applySun() {
  const s = SEASON[$('season').value], h = +$('hour').value, { az, el } = sunPos(s.doy, h, s.tz);
  $('time').textContent = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  const day = THREE.MathUtils.smoothstep(el, -0.1, 0.12), low = 1 - THREE.MathUtils.smoothstep(el, 0.0, 0.45);
  sun.intensity = 2.9 * THREE.MathUtils.smoothstep(el, -0.02, 0.2);
  sun.color.setRGB(1, 0.93 - low * 0.28, 0.84 - low * 0.5);
  hemi.intensity = 0.08 + 0.85 * day; scene.environmentIntensity = 0.06 + 0.9 * day;
  scene.backgroundIntensity = 0.025 + 0.975 * day;
  const rot = skyTheta - Math.atan2(sunDir.z, sunDir.x);                 // gökyüzündeki güneşi gerçek yöne çevir
  scene.backgroundRotation.set(0, rot, 0); scene.environmentRotation.set(0, rot, 0);
  scene.fog.color.copy(nightFog).lerp(dayFog, day).lerp(duskFog, low * day * 0.35);
  winMat.emissiveIntensity = (1 - day) * 1.6; lampGlow.opacity = (1 - day) * 0.55; lampBulb.emissiveIntensity = (1 - day) * 6;
  grassTint.value.setScalar(s.grass); if (s === SEASON.kis) grassTint.value.set(0.95, 0.85, 0.7);
  renderer.toneMappingExposure = 0.82 + (1 - day) * 0.5;
  leafMat.color.setRGB(...s.leaf); leafMat.alphaTest = s.cut; tuft.mat.color.setRGB(s.grass, s.grass, s.grass);
}
function placeShadow() {                       // gölge kutusu bakılan yeri izler
  const t = controls.target, dist = camera.position.distanceTo(t), ext = THREE.MathUtils.clamp(dist * 1.1, 70, 420);
  sc.left = sc.bottom = -ext; sc.right = sc.top = ext; sc.updateProjectionMatrix();
  sun.target.position.copy(t); sun.position.copy(t).addScaledVector(sunDir.y > 0.02 ? sunDir : new THREE.Vector3(sunDir.x, 0.02, sunDir.z).normalize(), 450);
}
$('season').onchange = applySun; $('hour').oninput = applySun;

// ---------------------------------------------------------------- kamera görünümleri
let nearest = null;                             // parsele en yakın yol ekseni noktası
for (const a of D.axes) for (let i = 0; i < a.path.length - 1; i++) {
  const p = a.path[i], q = a.path[i + 1], dx = q[0] - p[0], dy = q[1] - p[1], l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((cen[0] - p[0]) * dx + (cen[1] - p[1]) * dy) / l2)), x = p[0] + dx * t, y = p[1] + dy * t, d = Math.hypot(x - cen[0], y - cen[1]);
  if (!nearest || d < nearest.d) nearest = { x, y, d, tx: dx / Math.sqrt(l2), ty: dy / Math.sqrt(l2), name: a.name };
}
const out = nearest ? [(nearest.x - cen[0]) / nearest.d, (nearest.y - cen[1]) / nearest.d] : [0, 1];
const V = (x, y, z) => new THREE.Vector3(x, z, -y), gz = hAt(cen[0], cen[1]);
const free = D.meta.serbest || cen, fz = hAt(free[0], free[1]);
const street = nearest ? [nearest.x + out[0] * 4.5 + nearest.tx * 15, nearest.y + out[1] * 4.5 + nearest.ty * 15] : [cen[0], cen[1] + 30];
const VIEWS = {
  sokak: [V(street[0], street[1], hAt(street[0], street[1]) + 1.65), V((cen[0] + free[0]) / 2, (cen[1] + free[1]) / 2, gz + 3.0)],
  parsel: [V(free[0], free[1], fz + 1.65), V(free[0] + (nearest ? nearest.x - free[0] : 0) * 3, free[1] + (nearest ? nearest.y - free[1] : 30) * 3, fz + 2.0)],
  kus: [V(cen[0] + out[0] * 62 + out[1] * 30, cen[1] + out[1] * 62 - out[0] * 30, gz + 58), V(cen[0], cen[1], gz + 2)],
  mahalle: [V(cen[0] + out[0] * 360, cen[1] + out[1] * 360, gz + 120), V(cen[0], cen[1], gz + 10)],
  plan: [V(cen[0], cen[1] - 2, gz + 330), V(cen[0], cen[1], gz)],
  arsa: [V(cen[0], cen[1] - 1, gz + 130), V(cen[0], cen[1], gz)],
};
let fly = null;
function go(name, instant) {
  const [p, t] = VIEWS[name];
  document.querySelectorAll('nav [data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  if (instant) { camera.position.copy(p); controls.target.copy(t); return; }
  fly = { p0: camera.position.clone(), t0: controls.target.clone(), p, t, k: 0 };
}
document.querySelectorAll('nav [data-view]').forEach((b) => (b.onclick = () => go(b.dataset.view)));
controls.addEventListener('start', () => { fly = null; $('hint').style.opacity = 0; });

// ---------------------------------------------------------------- arayüz
const clay = new THREE.MeshStandardMaterial({ color: 0xd9d6cf, roughness: 0.95 });
const clayLeaf = new THREE.MeshStandardMaterial({ color: 0xc9c9c0, alphaMap: leafTex, alphaTest: 0.2, side: THREE.DoubleSide, roughness: 1 });
const toggle = (id, fn) => { const b = $(id); b.onclick = () => { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); fn(on); }; };
toggle('tKadastro', (on) => (cadastre.visible = on));
toggle('tKil', (on) => { for (const [m, orig] of clayList) { m.material = on ? (leafMeshes.includes(m) ? clayLeaf : m.userData.noClay ? orig : clay) : orig; } });
toggle('tPanel', (on) => ($('report').hidden = !on));
{
  const R = D.report, m = D.meta, s = R.sayilar;
  $('title').textContent = m.adres.split(',')[0]; $('subtitle').textContent = 'ADIM 1';
  $('adres').textContent = `${m.adres} · ${m.lat.toFixed(5)}° K, ${m.lon.toFixed(5)}° D`;
  window.__panelAdim = () => {                              // tek adım: saha + çatılı bloklar + proje arsası
    const B = D0.bloklar || [], c = D0.meta.cati || {}, kopru = D.roads.filter((r) => r.bridge && r.ust !== false).length;
    const st = [['Konum', 'bulundu'], ['Arazi', `kot farkı ${s['Arazi kot farkı']}`], ['Yollar', `${D.roads.length} yüzey · ${D.sidewalks.length} kaldırım`], ['Köprü ve üstgeçit', kopru || 'yok'],
      ['Mevcut yapılar', `${B.length} blok`], ['Çatılar', `${c.besik ?? '–'} beşik · ${c.kirma ?? '–'} kırma · ${c.tek ?? '–'} tek eğimli`], ['Düz bırakılan', `${(c.duz ?? 0) + (c.belirsiz ?? 0) + (c.kucuk ?? 0)} (${c.belirsiz ?? '–'} belirsiz)`],
      ...arsaParseller().map((p) => [`Parsel ${p.capakey}`, `${Math.round(p.area)} m²`]), ['Proje arsası', `${arsaKeys().length} parsel · ${arsaAlan()} m²`], ['Arsadaki mevcut yapı', `${B.filter(arsadaMi).length} · bej`]];
    if (adimAcik >= 2) { const P = proje().bloklar.map(projeBlok), taban = P.reduce((t, b) => t + b.a, 0), insaat = P.reduce((t, b, i) => t + b.a * proje().bloklar[i].kat, 0);
      st.push(...P.map((b, i) => [`Proje bloğu ${i + 1}`, `${b.en} × ${b.boy} m · ${proje().bloklar[i].kat} kat · ${b.disarida ? 'ARSA DIŞINA TAŞIYOR' : CATI_AD[proje().bloklar[i].cati]}`]),
        ['Proje taban alanı', P.length ? `${Math.round(taban)} m² · arsanın %${Math.round(100 * taban / Math.max(1, arsaAlan()))}'i` : 'henüz çizilmedi'], ['Toplam kat alanı', P.length ? `${Math.round(insaat)} m²` : '–'], ['Proje kütlesi', 'temsilidir']);
      if (adimAcik === 3) st.push(['Cephe ayrıntıları', `${cepheSay.pencere} pencere · ${cepheSay.kapi} kapı · ${cepheSay.sagir} sağır duvar`], ['Pencere düzeni', 'temsilidir']); }
    $('adimBaslik').textContent = `Adım ${adimAcik}`;
    $('steps').innerHTML = st.map(([x, y]) => `<li>${x}<span>${y}</span></li>`).join('');
  };
  window.__panelAdim();
  $('tests').innerHTML = R.tests.map(([a, ok, d]) => `<li class="${ok ? '' : 'fail'}">${a}<small>${d}</small></li>`).join('');
  $('nums').innerHTML = Object.entries(s).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  R.uyarilar = R.uyarilar.map((w) => (/^Bu adımda binalar/.test(w) ? 'Mevcut yapılar sade blok olarak gösterilir, çatı biçimi LiDAR ölçümüne uydurulur. Çit, bahçe duvarı, sokak lambası ve ağaçlar son aşamada eklenecek; yol ve kaldırım dışındaki her yer çim gösterilir.' : w));
  $('warn').innerHTML = R.uyarilar.map((w) => `<li>${w}</li>`).join('');
  $('src').textContent = `Kaynak: ${m.kaynak}. Üretim: ${m.uretim}.`;
  window.__pinYaz = () => { const n = arsaKeys().length, pb = proje().bloklar; if (adimAcik >= 2 && pb.length) { $('pinT').textContent = 'Proje · temsilidir'; $('pinS').textContent = `${pb.length} blok · ${Math.round(pb.map(projeBlok).reduce((t, b) => t + b.a, 0))} m² taban`; return; }
    $('pinT').textContent = n > 1 ? 'Proje arsası' : 'Hedef parsel'; $('pinS').textContent = n > 1 ? `${n} parsel · ${arsaAlan()} m²` : `${m.parsel.split('/')[0].slice(-5)} · ${s['Parsel alanı']}`; };
  window.__pinYaz();
  $('pin').hidden = false; $('pin').onclick = () => go('kus');
  if (innerWidth < 860) { $('report').hidden = true; $('tPanel').setAttribute('aria-pressed', 'false'); }
}

// ---------------------------------------------------------------- döngü
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
applySun(); go('sokak', true);
const pinPos = V(cen[0], cen[1], gz + 0.5), tmp = new THREE.Vector3();
renderer.setAnimationLoop(() => {
  if (fly) {
    fly.k = Math.min(1, fly.k + 0.022); const e = fly.k * fly.k * (3 - 2 * fly.k);
    camera.position.lerpVectors(fly.p0, fly.p, e); controls.target.lerpVectors(fly.t0, fly.t, e); if (fly.k >= 1) fly = null;
  }
  controls.update();
  const g = hAt(camera.position.x, -camera.position.z) + 0.6; if (camera.position.y < g) camera.position.y = g;   // yerin altına inme
  placeShadow(); tuft.update(camera);
  renderer.render(scene, camera);
  tmp.copy(pinPos).project(camera);
  const pin = $('pin'), vis = tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1;
  pin.style.display = vis ? '' : 'none';
  if (vis) { pin.style.left = `${(tmp.x + 1) / 2 * innerWidth}px`; pin.style.top = `${(1 - tmp.y) / 2 * innerHeight}px`; }
});
$('loading').style.opacity = 0; setTimeout(() => $('loading').remove(), 600);
setTimeout(() => onizle(), 3500);                          // ana sayfadaki kart için küçük görüntü
// ---------------------------------------------------------------- Adım 2: bloklar
let blokMesh = null, projeMesh = null;
const kaldir = (m) => { scene.remove(m); const ci = clayList.findIndex((c) => c[0] === m); if (ci >= 0) clayList.splice(ci, 1); m.traverse((o) => o.geometry && o.geometry.dispose()); };
function bloklariKur() {                                 // Adım 2'de arsadaki mevcut yapılar (istenmedikçe) gösterilmez
  if (blokMesh) kaldir(blokMesh); const gizle = adimAcik >= 2 && !proje().mevcut;
  blokMesh = blokKur(D0.bloklar.filter((b) => !(gizle && arsadaMi(b))), true);
}
// ---- Adım 2: proje kütlesi (temsili; plana dayanmaz)
const KAT_H = 3.0, EGIM = 0.7, CATI_AD = { duz: 'düz çatı', besik: 'beşik çatı', kirma: 'kırma çatı' };
const alanR = (r) => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return Math.abs(s / 2); };
function projeBlok(pb) {                                 // çizilen taban izi + kat sayısı + çatı tipi -> blok
  const r = pb.ring, o = enKucukDikdortgen(r), zg = Math.max(...r.map((p) => hAt(p[0], p[1]))) + 0.15, h = pb.kat * KAT_H, ars = arsaParseller();
  const b = { ring: r, zg, h, n: 'PRJ', proje: 1, pb, detay: adimAcik === 3, a: alanR(r), en: o ? (2 * o.W).toFixed(1) : '–', boy: o ? (2 * o.L).toFixed(1) : '–', disarida: r.some((p) => !ars.some((q) => icinde(q.ring, p[0], p[1]))) };
  if (pb.cati !== 'duz' && o) { const t = zg + h, c = o.c, s = EGIM, pl = (A, bx, by) => [A - bx * c[0] - by * c[1], bx, by];
    const yan = [pl(t + s * o.W, -s * o.v[0], -s * o.v[1]), pl(t + s * o.W, s * o.v[0], s * o.v[1])], uc = [pl(t + s * o.L, -s * o.u[0], -s * o.u[1]), pl(t + s * o.L, s * o.u[0], s * o.u[1])];
    b.cati = { p: pb.cati === 'kirma' ? [...yan, ...uc] : pb.yon === 'kisa' ? uc : yan }; }
  return b;
}
function projeListe() {
  const L = proje().bloklar; $('pMevcut').checked = !!proje().mevcut; $('pBos').hidden = L.length > 0;
  $('pListe').innerHTML = L.map((pb, i) => { const b = projeBlok(pb);
    return `<li data-i="${i}"><b>Blok ${i + 1}</b><small>${b.en} × ${b.boy} m · ${Math.round(b.a)} m² · saçak ${(pb.kat * KAT_H).toFixed(1)} m${b.disarida ? ' · <em>arsa dışına taşıyor</em>' : ''}</small>
      <span><select data-k="kat" aria-label="Kat sayısı">${[1, 2, 3, 4, 5, 6].map((k) => `<option value="${k}"${k === pb.kat ? ' selected' : ''}>${k} kat</option>`).join('')}</select>
      <select data-k="cati" aria-label="Çatı">${Object.entries({ besik: 'Beşik', kirma: 'Kırma', duz: 'Düz' }).map(([k, v]) => `<option value="${k}"${k === pb.cati ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <button data-k="yon" title="Mahya yönünü çevir"${pb.cati === 'besik' ? '' : ' disabled'}>Mahya ↔</button>${adimAcik === 3 ? '<button data-k="on" title="Kapının olduğu cepheyi değiştir">Ön cephe ↻</button>' : ''}<button data-k="sil">Sil</button></span></li>`; }).join('');
}
let sonProje = [];
function projeKur(kaydet) {
  if (projeMesh) { kaldir(projeMesh); projeMesh = null; }
  const L = proje().bloklar; cepheSay = { pencere: 0, kapi: 0, sagir: 0 }; sonProje = L.map(projeBlok);
  if (adimAcik >= 2 && L.length) projeMesh = blokKur(sonProje, true);
  projeListe(); window.__pinYaz(); window.__panelAdim(); if (kaydet) { kayitGuncelle(D0); setTimeout(onizle, 600); }
}
const onizle = () => { try { renderer.render(scene, camera); const k = document.createElement('canvas'); k.width = 480; k.height = 300;
  const w = canvas.width, h = canvas.height, sw = Math.min(w, h * 1.6), sh = sw / 1.6;
  k.getContext('2d').drawImage(canvas, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, 480, 300); onizlemeKaydet(k.toDataURL('image/jpeg', 0.8)); } catch { /* resimsiz kalır */ } };
function blokKur(list, catili) {
  const so = new Soup(), cam = new Soup(), U = [0, 0], col = (b) => (b.proje ? [0.98, 0.8, 0.55] : arsadaMi(b) ? [0.93, 0.74, 0.5] : b.n === 'ANE' ? [0.8, 0.79, 0.76] : [0.93, 0.92, 0.89]), CATI = [0.4, 0.39, 0.39], CATI_M = [0.62, 0.44, 0.27];
  for (const b of list) {
    let r = b.ring, sa = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) sa += r[j][0] * r[i][1] - r[i][0] * r[j][1];
    if (sa < 0) r = r.slice().reverse();                                  // saat yönü tersine
    let zb = 1e9; for (const p of r) zb = Math.min(zb, hAt(p[0], p[1])); zb = Math.min(zb, b.zg) - 0.4; const zt = b.zg + b.h, c = col(b);
    const P = catili && b.cati ? b.cati.p : null;
    if (!P) {
      for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; so.quad(P3(p[0], p[1], zb), P3(q[0], q[1], zb), P3(q[0], q[1], zt), P3(p[0], p[1], zt), U, U, U, U, c); }
      for (const t of THREE.ShapeUtils.triangulateShape(r.map((p) => new THREE.Vector2(p[0], p[1])), [])) so.tri(P3(r[t[0]][0], r[t[0]][1], zt), P3(r[t[1]][0], r[t[1]][1], zt), P3(r[t[2]][0], r[t[2]][1], zt), U, U, U, b.proje ? [0.17, 0.2, 0.2] : c);
      if (b.detay) cephe(so, cam, b, r, zt);
      continue;
    }
    // çatı = düzlemlerin alt zarfı
    const zk = (k, x, y) => P[k][0] + P[k][1] * x + P[k][2] * y, zmin = (x, y) => { let m = 1e9; for (let k = 0; k < P.length; k++) m = Math.min(m, zk(k, x, y)); return Math.max(m, b.zg + 1.5); };
    for (let i = 0; i < r.length; i++) {                                 // duvarlar: çatı çizgisine kadar, düzlem değişim noktalarında bölünür
      const p = r[i], q = r[(i + 1) % r.length], ts = [0, 1];
      for (let k = 0; k < P.length; k++) for (let m = k + 1; m < P.length; m++) { const f0 = zk(k, p[0], p[1]) - zk(m, p[0], p[1]), f1 = zk(k, q[0], q[1]) - zk(m, q[0], q[1]); if (f0 * f1 < 0) ts.push(f0 / (f0 - f1)); }
      ts.sort((x, y) => x - y);
      for (let k = 1; k < ts.length; k++) { if (ts[k] - ts[k - 1] < 1e-4) continue; const A = [p[0] + (q[0] - p[0]) * ts[k - 1], p[1] + (q[1] - p[1]) * ts[k - 1]], B = [p[0] + (q[0] - p[0]) * ts[k], p[1] + (q[1] - p[1]) * ts[k]];
        so.quad(P3(A[0], A[1], zb), P3(B[0], B[1], zb), P3(B[0], B[1], zmin(B[0], B[1])), P3(A[0], A[1], zmin(A[0], A[1])), U, U, U, U, c); }
    }
    const cc = b.proje ? [0.17, 0.2, 0.2] : arsadaMi(b) ? CATI_M : CATI, rc = b.detay ? otele(r, 0.4) : r;     // ayrıntılı projede çatı 40 cm saçak yapar
    if (b.detay) { const zr = (x, y) => { let m = 1e9; for (let k = 0; k < P.length; k++) m = Math.min(m, zk(k, x, y)); return m; };
      for (let i = 0; i < rc.length; i++) { const p = rc[i], q = rc[(i + 1) % rc.length], ts = [0, 1];       // saçak alın tahtası
        for (let k = 0; k < P.length; k++) for (let m = k + 1; m < P.length; m++) { const f0 = zk(k, p[0], p[1]) - zk(m, p[0], p[1]), f1 = zk(k, q[0], q[1]) - zk(m, q[0], q[1]); if (f0 * f1 < 0) ts.push(f0 / (f0 - f1)); }
        ts.sort((x, y) => x - y);
        for (let k = 1; k < ts.length; k++) { if (ts[k] - ts[k - 1] < 1e-4) continue; const A = [p[0] + (q[0] - p[0]) * ts[k - 1], p[1] + (q[1] - p[1]) * ts[k - 1]], B = [p[0] + (q[0] - p[0]) * ts[k], p[1] + (q[1] - p[1]) * ts[k]], za = zr(A[0], A[1]), zb2 = zr(B[0], B[1]);
          so.quad(P3(A[0], A[1], za - 0.2), P3(B[0], B[1], zb2 - 0.2), P3(B[0], B[1], zb2), P3(A[0], A[1], za), U, U, U, U, [0.12, 0.14, 0.14]); } }
      cephe(so, cam, b, r, zt); }
    for (let k = 0; k < P.length; k++) {                                 // her düzlemin en alçak olduğu bölge: yarı düzlemlerle kırp
      let poly = rc;
      for (let m = 0; m < P.length && poly.length >= 3; m++) { if (m === k) continue; const f = (pt) => zk(k, pt[0], pt[1]) - zk(m, pt[0], pt[1]), out = [];
        for (let i = 0; i < poly.length; i++) { const a = poly[i], d = poly[(i + 1) % poly.length], fa = f(a), fd = f(d); if (fa <= 0) out.push(a); if ((fa < 0 && fd > 0) || (fa > 0 && fd < 0)) { const t = fa / (fa - fd); out.push([a[0] + (d[0] - a[0]) * t, a[1] + (d[1] - a[1]) * t]); } }
        poly = out; }
      if (poly.length < 3) continue;
      for (const t of THREE.ShapeUtils.triangulateShape(poly.map((p) => new THREE.Vector2(p[0], p[1])), [])) { const v = t.map((n) => P3(poly[n][0], poly[n][1], Math.max(zk(k, poly[n][0], poly[n][1]), b.zg + 1.5))); so.tri(v[0], v[1], v[2], U, U, U, cc); }
    }
  }
  const g = so.geo(); g.computeVertexNormals();
  const mesh = add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true, side: THREE.DoubleSide })));
  if (cam.p.length) { const cm = new THREE.Mesh(cam.geo(), new THREE.MeshStandardMaterial({ color: 0x1f2d36, roughness: 0.1, metalness: 0.75, side: THREE.DoubleSide })); cm.receiveShadow = true; mesh.add(cm); }
  return mesh;
}
function otele(r, d) {                                   // saat yönü tersine halkayı dışa doğru d kadar öteler (gönye birleşim)
  const n = r.length, N = r.map((p, i) => { const q = r[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[1] - p[1]) / l, -(q[0] - p[0]) / l]; });
  return r.map((p, i) => { const a = N[(i + n - 1) % n], b = N[i], k = Math.max(0.25, 1 + a[0] * b[0] + a[1] * b[1]); return [p[0] + d * (a[0] + b[0]) / k, p[1] + d * (a[1] + b[1]) / k]; });
}
// ---- Adım 3: cephe ayrıntıları (temsili; plana dayanmaz). Pencereler kat ve cephe genişliğine göre dizilir.
let cepheSay = { pencere: 0, kapi: 0, sagir: 0 };
function cephe(so, cam, b, r, zt) {
  const U = [0, 0], pb = b.pb, n = r.length, KAT = 3.0, R_CERCEVE = [0.13, 0.14, 0.15], R_DENIZLIK = [0.74, 0.73, 0.7], R_SUBASMAN = [0.52, 0.51, 0.49], R_KUSAK = [0.88, 0.71, 0.48], R_KAPI = [0.2, 0.24, 0.23];
  let cx = 0, cy = 0; for (const p of r) { cx += p[0] / n; cy += p[1] / n; }
  const E = r.map((p, i) => { const q = r[(i + 1) % n], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1e-6, t = [(q[0] - p[0]) / L, (q[1] - p[1]) / L]; return { p, L, t, n: [t[1], -t[0]] }; });
  const sd = [street[0] - cx, street[1] - cy], sl = Math.hypot(sd[0], sd[1]) || 1;
  let on = pb.on; if (on == null || !E[on] || E[on].L < 2) { on = 0; let best = -9; E.forEach((e, i) => { if (e.L < 2) return; const s = (e.n[0] * sd[0] + e.n[1] * sd[1]) / sl + Math.min(e.L, 12) * 0.01; if (s > best) { best = s; on = i; } }); }
  b.onKenar = on; b.kenarL = E.map((e) => e.L);
  const nk = (e, u, off) => [e.p[0] + e.t[0] * u + e.n[0] * off, e.p[1] + e.t[1] * u + e.n[1] * off];
  const panel = (S, e, u0, u1, z0, z1, off, col) => { const A = nk(e, u0, off), B = nk(e, u1, off); S.quad(P3(A[0], A[1], z0), P3(B[0], B[1], z0), P3(B[0], B[1], z1), P3(A[0], A[1], z1), U, U, U, U, col); };
  const raf = (e, u0, u1, z, off, col) => { const A = nk(e, u0, 0), B = nk(e, u1, 0), C = nk(e, u1, off), Dd = nk(e, u0, off); so.quad(P3(A[0], A[1], z), P3(B[0], B[1], z), P3(C[0], C[1], z), P3(Dd[0], Dd[1], z), U, U, U, U, col); };
  const sinir = (x, y) => { let d = 1e9; for (const h of arsaDis) for (let i = 0, j = h.length - 1; i < h.length; j = i++) { const a = h[j], c = h[i], dx = c[0] - a[0], dy = c[1] - a[1], l = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)); d = Math.min(d, Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y)); } return d; };
  const pencere = (e, uc, w, z, h, denizlik) => { cepheSay.pencere++;
    panel(so, e, uc - w / 2 - 0.06, uc + w / 2 + 0.06, z - 0.06, z + h + 0.06, 0.03, R_CERCEVE); panel(cam, e, uc - w / 2, uc + w / 2, z, z + h, 0.045, null);
    if (w > 1.0) panel(so, e, uc - 0.025, uc + 0.025, z, z + h, 0.055, R_CERCEVE);
    if (denizlik) { panel(so, e, uc - w / 2 - 0.12, uc + w / 2 + 0.12, z - 0.12, z - 0.06, 0.07, R_DENIZLIK); raf(e, uc - w / 2 - 0.12, uc + w / 2 + 0.12, z - 0.06, 0.07, R_DENIZLIK); } };
  const kapi = (e, uc, z) => { cepheSay.kapi++; const w = 1.0, h = 2.15;
    panel(so, e, uc - w / 2 - 0.06, uc + w / 2 + 0.06, z, z + h + 0.06, 0.03, R_CERCEVE); panel(so, e, uc - w / 2, uc + w / 2, z + 0.04, z + h, 0.045, R_KAPI);
    panel(cam, e, uc + w / 2 - 0.3, uc + w / 2 - 0.12, z + 0.5, z + 1.9, 0.055, null);
    panel(so, e, uc - w / 2 - 0.15, uc + w / 2 + 0.15, z - 0.4, z + 0.04, 0.3, R_DENIZLIK); raf(e, uc - w / 2 - 0.15, uc + w / 2 + 0.15, z + 0.04, 0.3, R_DENIZLIK); };
  E.forEach((e, i) => {
    if (e.L < 0.3) return;
    panel(so, e, 0, e.L, b.zg - 4, b.zg + 0.45, 0.02, R_SUBASMAN);                                   // subasman
    for (let k = 1; k < pb.kat; k++) panel(so, e, 0, e.L, b.zg + k * KAT - 0.06, b.zg + k * KAT + 0.06, 0.015, R_KUSAK);   // kat kuşağı
    if (!b.cati) panel(so, e, 0, e.L, zt - 0.14, zt + 0.06, 0.03, R_CERCEVE);                          // düz çatı harpuştası
    if (e.L < 2) return;
    const onMu = i === on, m = nk(e, e.L / 2, 0.1);
    if (!onMu && sinir(m[0], m[1]) < 1.9) { cepheSay.sagir++; return; }                               // sınıra 1,9 m'den yakın yan/arka duvar: sağır
    const arka = !onMu && e.n[0] * E[on].n[0] + e.n[1] * E[on].n[1] < -0.7;
    let ns = Math.max(1, Math.floor((e.L - 0.6) / 2.2)); if (onMu && ns === 1 && e.L >= 4.2) ns = 2;
    const slot = e.L / ns, w = Math.max(0.6, Math.min(1.3, slot - 0.9));
    for (let k = 0; k < pb.kat; k++) { const z0 = b.zg + k * KAT;
      for (let s = 0; s < ns; s++) { const uc = (s + 0.5) * slot;
        if (k === 0 && onMu && s === Math.floor((ns - 1) / 2)) { kapi(e, uc, z0); continue; }
        if (k === 0 && arka && s === Math.floor(ns / 2) && slot >= 2.6) { pencere(e, uc, Math.min(2.0, slot - 0.6), z0 + 0.05, 2.15, false); continue; }
        pencere(e, uc, w, z0 + 0.9, 1.45, true); } }
  });
}
let arsaModu = false;
const arsaDurum = () => { const d = $('adimDurum'); d.hidden = false; d.textContent = `Arsaya eklenecek parsellere tıklayın · ${arsaKeys().length} parsel · ${arsaAlan()} m²`; };
{                                                        // eski kayıtlarda blok ve çatı yoksa burada tamamlanır
  const d = $('adimDurum');
  try {
    if (!D0.bloklar || !D0.meta.cati) { d.hidden = false; const lg = (t) => { if (t) d.textContent = t; };
      if (!D0.bloklar) await bloklarUret(D0, lg); if (!D0.meta.cati) await catilarUret(D0, lg); D0.meta.adim = 1; await kayitGuncelle(D0); }
    bloklariKur(); d.hidden = true;
  } catch (e) { d.hidden = false; d.textContent = e.message || String(e); setTimeout(() => { d.hidden = true; }, 6000); }
  if (![1, 2, 3].includes(D0.meta.adim)) { D0.meta.adim = 1; kayitGuncelle(D0); }
  window.__panelAdim(); placeShadow && placeShadow();
}
toggle('tArsa', (on) => { arsaModu = on; if (on) cizBitir(); $('pin').style.pointerEvents = on ? 'none' : '';
  if (on) { cadastre.visible = true; $('tKadastro').setAttribute('aria-pressed', 'true'); arsaDurum(); go('arsa'); } else $('adimDurum').hidden = true; });
// ---- çizim: proje taban izi. Dikdörtgen = 3 tık (ön cephe iki ucu + derinlik); serbest = köşe köşe, ilk köşeye tıklayınca kapanır
let ciz = null;
const cizGeo = new THREE.BufferGeometry(), cizLine = new THREE.Line(cizGeo, new THREE.LineBasicMaterial({ color: 0xff7a2a, depthTest: false, transparent: true }));
cizLine.renderOrder = 20; cizLine.frustumCulled = false; cizLine.visible = false; scene.add(cizLine);
const yuv = (v) => Math.round(v * 10) / 10;
function dikRing(A, B, C) {                              // ölçüler 10 cm'ye yuvarlanır
  const dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy); if (l < 0.3) return null;
  const ux = dx / l, uy = dy / l, w = Math.max(0.5, yuv(l)), B2 = [A[0] + ux * w, A[1] + uy * w], nx = -uy, ny = ux;
  if (!C) return { ring: [A, B2], w, d: 0 };
  const ham = (C[0] - A[0]) * nx + (C[1] - A[1]) * ny, d = Math.max(0.5, yuv(Math.abs(ham))) * (ham < 0 ? -1 : 1);
  return { ring: [A, B2, [B2[0] + nx * d, B2[1] + ny * d], [A[0] + nx * d, A[1] + ny * d]], w, d: Math.abs(d) };
}
function cizGoster() {
  const d = $('adimDurum'); let yol = [], yazi = '';
  if (ciz) { const p = ciz.pts, c = ciz.imlec; d.hidden = false;
    if (ciz.tip === 'dik') {
      if (!p.length) yazi = 'Dikdörtgen: ön cephenin ilk köşesine tıklayın';
      else if (p.length === 1) { const r = c && dikRing(p[0], c); yol = r ? r.ring : []; yazi = `Ön cephenin diğer köşesine tıklayın${r ? ` · ${r.w.toFixed(1)} m` : ''}`; }
      else { const r = c && dikRing(p[0], p[1], c); yol = r ? [...r.ring, r.ring[0]] : p; yazi = `Derinliği verip tıklayın${r ? ` · ${r.w.toFixed(1)} × ${r.d.toFixed(1)} m · ${Math.round(r.w * r.d)} m²` : ''}`; }
    } else { yol = c ? [...p, c] : p.slice(); if (p.length >= 3) yol.push(p[0]);
      yazi = !p.length ? 'Serbest biçim: ilk köşeye tıklayın' : `Köşe ekleyin${c ? ` · kenar ${Math.hypot(c[0] - p[p.length - 1][0], c[1] - p[p.length - 1][1]).toFixed(1)} m` : ''}${p.length >= 3 ? ' · ilk köşeye tıklayınca veya Enter ile kapanır' : ''}`; }
    d.textContent = `${yazi} · Esc: vazgeç`; }
  const v = []; for (const q of yol) v.push(q[0], hAt(q[0], q[1]) + 0.45, -q[1]);
  cizGeo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); cizLine.visible = yol.length > 1;
}
function cizBasla(tip) { if (arsaModu) $('tArsa').click(); ciz = { tip, pts: [], imlec: null }; $('pin').style.pointerEvents = 'none'; canvas.style.cursor = 'crosshair'; go('arsa'); cizGoster(); }
function cizBitir(ring) {
  if (!ciz) return; ciz = null; canvas.style.cursor = ''; $('pin').style.pointerEvents = ''; $('adimDurum').hidden = true; cizGoster();
  if (ring && ring.length >= 3 && alanR(ring) >= 4) { proje().bloklar.push({ ring: ring.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100]), kat: 2, cati: 'besik', yon: 'uzun' }); projeKur(true); }
}
addEventListener('keydown', (e) => { if (!ciz) return; if (e.key === 'Escape') cizBitir(); else if (e.key === 'Enter' && ciz.tip === 'serbest') cizBitir(ciz.pts); });
// zemine tıklama: çizim köşesi veya arsa parseli
{
  let bas = null; const ray = new THREE.Raycaster(), v2 = new THREE.Vector2();
  const zemin = (e, bina) => {
    const r = canvas.getBoundingClientRect(); v2.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(v2, camera);
    const o = ray.ray.origin, dr = ray.ray.direction; let hit = null, tMax = 1500;
    if (bina && blokMesh && blokMesh.visible) { const h = ray.intersectObject(blokMesh, false)[0]; if (h) { tMax = h.distance; hit = [h.point.x - dr.x * 0.3, -(h.point.z - dr.z * 0.3)]; } }   // binaya tıklandıysa binanın parseli
    for (let t = 0; t < tMax; t += 0.25) { const x = o.x + dr.x * t, y = o.y + dr.y * t, z = o.z + dr.z * t; if (y <= hAt(x, -z)) { hit = [x, -z]; break; } }
    return hit;
  };
  canvas.addEventListener('pointerdown', (e) => { bas = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointermove', (e) => { if (ciz && e.buttons === 0) { ciz.imlec = zemin(e, false); cizGoster(); } });
  canvas.addEventListener('pointerup', (e) => {
    if ((!arsaModu && !ciz) || !bas || Math.hypot(e.clientX - bas[0], e.clientY - bas[1]) > 5 || e.button !== 0) return;
    if (ciz) { const h = zemin(e, false); if (!h) return; const p = ciz.pts;
      if (ciz.tip === 'dik') { if (p.length === 2) { const r = dikRing(p[0], p[1], h); if (r) cizBitir(r.ring); return; } if (p.length === 1) { const r = dikRing(p[0], h); if (!r) return; p.push(r.ring[1]); } else p.push(h); }
      else if (p.length >= 3 && Math.hypot(h[0] - p[0][0], h[1] - p[0][1]) < Math.max(0.8, camera.position.distanceTo(controls.target) * 0.012)) { cizBitir(p); return; } else p.push(h);
      ciz.imlec = h; cizGoster(); return; }
    const hit = zemin(e, true); if (!hit) return;
    const p = D.parcels.find((q) => icinde(q.ring, hit[0], hit[1])); if (!p || p.capakey === D0.meta.parsel) { arsaDurum(); return; }
    const k = arsaKeys().slice(), i = k.indexOf(p.capakey); if (i >= 0) k.splice(i, 1); else k.push(p.capakey);
    D0.meta.arsa = k; D0.meta.arsaAlan = arsaAlan(); kayitGuncelle(D0);
    arsaCiz(); bloklariKur(); projeKur(); arsaDurum();
    setTimeout(onizle, 600);
  });
}
// ---- adım geçişi
function adimSec(n) {
  adimAcik = n; if (n === 1) cizBitir();
  [1, 2, 3].forEach((k) => $('adim' + k).setAttribute('aria-pressed', n === k));
  $('subtitle').textContent = `ADIM ${n}`; $('proje').hidden = n < 2; $('pBaslik').textContent = n === 3 ? 'Adım 3 · Cephe' : 'Adım 2 · Proje';
  overlay.children.forEach((m) => { if (m.userData.hayalet) m.visible = n !== 3; });
  bloklariKur(); projeKur();
  if (D0.meta.adim !== n) { D0.meta.adim = n; kayitGuncelle(D0); }
  placeShadow && placeShadow(); setTimeout(onizle, 600);
}
[1, 2, 3].forEach((k) => $('adim' + k).addEventListener('click', () => adimSec(k)));
$('pDik').onclick = () => cizBasla('dik'); $('pSerbest').onclick = () => cizBasla('serbest');
$('pMevcut').onchange = (e) => { proje().mevcut = e.target.checked; bloklariKur(); kayitGuncelle(D0); setTimeout(onizle, 600); };
$('pListe').addEventListener('change', (e) => { const li = e.target.closest('li'), k = e.target.dataset.k; if (!li || !k) return; const pb = proje().bloklar[+li.dataset.i]; pb[k] = k === 'kat' ? +e.target.value : e.target.value; projeKur(true); });
$('pListe').addEventListener('click', (e) => { const li = e.target.closest('li'), k = e.target.dataset.k; if (!li || !['sil', 'yon', 'on'].includes(k)) return; const L = proje().bloklar, i = +li.dataset.i;
  if (k === 'sil') L.splice(i, 1); else if (k === 'yon') L[i].yon = L[i].yon === 'kisa' ? 'uzun' : 'kisa';
  else { const sb = sonProje[i], kl = (sb && sb.kenarL) || []; let j = sb && sb.onKenar != null ? sb.onKenar : 0; for (let t = 0; t < kl.length; t++) { j = (j + 1) % kl.length; if (kl[j] >= 2) break; } L[i].on = j; }
  projeKur(true); });
if (D0.meta.adim >= 2) adimSec(D0.meta.adim);
window.__ready = true; window.__dbg = { D, D0, scene, sun, renderer, camera, controls, idle: () => !fly };
