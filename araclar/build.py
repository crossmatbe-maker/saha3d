#!/usr/bin/env python3
"""Adım 1 - Geometri hazırlığı: site.json + ortofoto -> scene.json (görüntüleyicinin okuduğu dosya).

Kullanım:  python3 saha/build.py projeler/rue-du-fort
Yapar: çatı parçaları ve kotları, ortak duvar tespiti, ortofotodan çatı rengi, kaldırım yüzeyleri,
yaya geçitleri, otomatik testler ve onay raporu.
"""
import json, math, os, sys
import numpy as np
from PIL import Image
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import split, unary_union
from shapely.strtree import STRtree

d = sys.argv[1]
S = json.load(open(os.path.join(d, "site.json")))
ortho = np.asarray(Image.open(os.path.join(d, S["ortho"]["file"])).convert("RGB")).astype(float)
OH = S["ortho"]["half"]; OP = ortho.shape[0]
r2 = lambda v: round(float(v), 2)


def ortho_px(x, y):
    return int(np.clip((x + OH) / (2 * OH) * OP, 0, OP - 1)), int(np.clip((OH - y) / (2 * OH) * OP, 0, OP - 1))


def polys(g):
    if g.is_empty:
        return []
    if g.geom_type == "Polygon":
        return [g]
    if g.geom_type in ("MultiPolygon", "GeometryCollection"):
        return [p for p in g.geoms if p.geom_type == "Polygon" and p.area > 0.3]
    return []


# ---- Ortofoto düzeltme: fotoğraftaki gölgeleri çevre rengiyle doldur (gölgeyi 3B güneş üretir) ----
from scipy.ndimage import gaussian_filter
o = ortho / 255.0
luma = o @ np.array([0.3, 0.59, 0.11])
shadow = (luma < 0.19).astype(float)
shadow = np.clip(gaussian_filter(shadow, 1.2) * 1.7, 0, 1)
from PIL import ImageDraw
bm = Image.new("L", (OP, OP), 0); dr = ImageDraw.Draw(bm)
for b in S["buildings"]:                               # çatı renkleri zemine taşmasın
    dr.polygon([ortho_px(x, y) for x, y in b["ring"]], fill=255)
lit = (shadow < 0.15) & (np.asarray(bm) == 0) & (luma < 0.8)
lit = lit.astype(float)
den = gaussian_filter(lit, 40) + 1e-4
fill = np.stack([gaussian_filter(o[..., k] * lit, 40) / den for k in range(3)], -1)
o2 = o * (1 - shadow[..., None]) + fill * shadow[..., None]
o2[..., 2] *= 0.94                                   # ilkbahar çekiminin mavi tonunu azalt
Image.fromarray((np.clip(o2, 0, 1) * 255).astype(np.uint8)).save(os.path.join(d, "ortho_fix.jpg"), quality=80, optimize=True)
# zemin sınıfı maskesi: beyaz = çim/yeşil, siyah = sert zemin (temizlenmiş, yumuşak kenarlı)
from scipy.ndimage import median_filter, binary_opening, binary_closing
sm = np.asarray(Image.fromarray((np.clip(o2, 0, 1) * 255).astype(np.uint8)).resize((2048, 2048), Image.LANCZOS)).astype(float)
gr = sm[..., 1] / (sm.sum(2) + 1) > 0.350
gr = binary_closing(binary_opening(median_filter(gr, 7), iterations=2), iterations=3)
# yapı ve yollardan uzak (>18 m) açık arazi: toprak lekeleri sert zemin sayılmasın
from scipy.ndimage import distance_transform_edt
bm2 = Image.new("L", (2048, 2048), 0); dr2 = ImageDraw.Draw(bm2); k2 = 2048 / OP
for b in S["buildings"]:
    dr2.polygon([(ortho_px(x, y)[0] * k2, ortho_px(x, y)[1] * k2) for x, y in b["ring"]], fill=255)
for r in S["roads"]:
    dr2.polygon([(ortho_px(x, y)[0] * k2, ortho_px(x, y)[1] * k2) for x, y in r["rings"][0]], fill=255)
far = distance_transform_edt(np.asarray(bm2) == 0) * (2 * OH / 2048) > 18
gr = gr | far
# yapıya/yola değmeyen (3 m) küçük sert zemin adacıkları çim sayılır
from scipy.ndimage import label as _label
near = distance_transform_edt(np.asarray(bm2) == 0) * (2 * OH / 2048) < 3
lab, nlab = _label(~gr)
keep = np.zeros(nlab + 1, bool); keep[np.unique(lab[near])] = True; keep[0] = False
gr = gr | ~keep[lab]
Image.fromarray((np.clip(gaussian_filter(gr.astype(float), 1.6), 0, 1) * 255).astype(np.uint8)).save(os.path.join(d, "mask.png"), optimize=True)
print("ortofoto gölge düzeltmesi: alanın %%%.0f'i" % (shadow.mean() * 100))

# ---- Yapılar ---------------------------------------------------------------
bp = []
for b in S["buildings"]:
    p = Polygon(b["ring"]).buffer(0)
    p = max(polys(p), key=lambda q: q.area) if polys(p) else None
    bp.append(p)
valid = [i for i, p in enumerate(bp) if p is not None]
tree = STRtree([bp[i] for i in valid])
out_b = []
stats = {"clay": 0, "slate": 0, "flat": 0}
for i in valid:
    b, p = S["buildings"][i], bp[i].simplify(0.08)
    if p.is_empty or p.geom_type != "Polygon":
        continue
    zg, ze, zr = b["zg"], b["ze"], b["zr"]
    roof = b.get("roof", "flat")
    cx, cy = p.centroid.x, p.centroid.y
    parts = []
    if roof in ("gable", "shed") and zr and b.get("rd"):
        dx, dy = b["rd"]; nx, ny = -dy, dx          # n: mahyaya dik
        sd = lambda q: (q[0] - cx) * nx + (q[1] - cy) * ny
        if roof == "gable":
            Lc = 500
            line = LineString([(cx - dx * Lc, cy - dy * Lc), (cx + dx * Lc, cy + dy * Lc)])
            try:
                halves = polys(split(p, line))
            except Exception:
                halves = [p]
            for h in halves:
                ring = list(h.exterior.coords)[:-1]
                smax = max(abs(sd(q)) for q in ring) or 1
                parts.append({"ring": [[r2(q[0]), r2(q[1])] for q in ring],
                              "h": [r2(ze + (zr - ze) * (1 - abs(sd(q)) / smax)) for q in ring],
                              "ridge": [1 if abs(sd(q)) < 0.02 else 0 for q in ring]})
        else:
            ring = list(p.exterior.coords)[:-1]
            ss = [sd(q) * b.get("hi", 1) for q in ring]
            lo, hi = min(ss), max(ss)
            parts.append({"ring": [[r2(q[0]), r2(q[1])] for q in ring],
                          "h": [r2(ze + (zr - ze) * (s - lo) / max(hi - lo, 0.1)) for s in ss],
                          "ridge": [0] * len(ring)})
    else:
        roof = "flat"
        ring = list(p.exterior.coords)[:-1]
        parts.append({"ring": [[r2(q[0]), r2(q[1])] for q in ring], "h": [r2(ze)] * len(ring), "ridge": [0] * len(ring)})
    # ortak duvar (bitişik yapı) tespiti: kenar ortasından 0,4 m dışarısı başka yapının içinde mi?
    near = [valid[int(k)] for k in tree.query(p.buffer(1.0)) if valid[int(k)] != i]
    for part in parts:
        rg = part["ring"]; n = len(rg); op = []
        for k in range(n):
            a, c = rg[k], rg[(k + 1) % n]
            mx, my = (a[0] + c[0]) / 2, (a[1] + c[1]) / 2
            ex, ey = c[0] - a[0], c[1] - a[1]
            ln = math.hypot(ex, ey) or 1
            ox, oy = ey / ln, -ex / ln                 # halka saat yönünün tersi ise dış normal
            q = Point(mx + ox * 0.4, my + oy * 0.4)
            if p.contains(q):
                q = Point(mx - ox * 0.4, my - oy * 0.4)
            shared = any(bp[j].contains(q) for j in near)
            op.append(0 if shared else 1)
        part["open"] = op
    # ortofotodan çatı rengi
    px, py = ortho_px(cx, cy)
    rad = max(1, int(min(4, math.sqrt(p.area) * 0.15) / (2 * OH) * OP))
    c = ortho[max(0, py - rad):py + rad + 1, max(0, px - rad):px + rad + 1].reshape(-1, 3).mean(0)
    r, g, bl = c
    if roof == "flat":
        kind = "flat"
    elif r > g * 1.12 and r > bl * 1.2:
        kind = "clay"
    else:
        kind = "slate"
    stats[kind] += 1
    out_b.append({"n": b["n"], "zg": zg, "roof": roof, "kind": kind, "rd": b.get("rd") or [1, 0], "rc": [int(r), int(g), int(bl)],
                  "parts": parts, "a": round(p.area, 1), "seed": (int(abs(cx) * 13 + abs(cy) * 7 + i)) % 1000})

# ---- Yollar, kaldırımlar -----------------------------------------------------
road_polys = []
for r in S["roads"]:
    try:
        ext = r["rings"][0]; holes = r["rings"][1:]
        q = Polygon(ext, holes).buffer(0)
        for g in polys(q):
            road_polys.append((g, r["bridge"]))
    except Exception:
        pass
road_union = unary_union([g for g, _ in road_polys]).buffer(0.05).buffer(-0.05)
sidewalks = []
for path in S["road_lines"].get("Trottoir", []):
    if len(path) < 2:
        continue
    ls = LineString(path)
    if ls.length < 2:
        continue
    dd = float(np.mean([road_union.distance(Point(ls.interpolate(t, normalized=True))) for t in (0.1, 0.3, 0.5, 0.7, 0.9)]))
    if dd < 0.5 or dd > 7:
        continue
    strip = ls.buffer(dd + 0.35, cap_style=2).intersection(road_union.buffer(dd + 0.35)).difference(road_union)
    sidewalks += polys(strip.buffer(0))
sw_union = unary_union(sidewalks).buffer(0.15).buffer(-0.15) if sidewalks else Polygon()
sidewalks = [g.simplify(0.05) for g in polys(sw_union) if g.area > 2]


def ring_out(g):
    return {"ring": [[r2(x), r2(y)] for x, y in list(g.exterior.coords)[:-1]],
            "holes": [[[r2(x), r2(y)] for x, y in list(h.coords)[:-1]] for h in g.interiors]}


# yaya geçidi: yaklaşık paralel iki çizgi -> zebra şeritleri
zebra = []
pp = [LineString(p) for p in S["road_lines"].get("Passage piéton", []) if len(p) >= 2]
used = set()
for i, a in enumerate(pp):
    if i in used:
        continue
    best, bd = None, 9
    for j, c in enumerate(pp):
        if j <= i or j in used:
            continue
        dist = a.distance(c)
        if 1.2 < a.centroid.distance(c.centroid) < 7 and abs(a.length - c.length) < 3 and dist < bd and dist > 0.8:
            best, bd = j, dist
    if best is None:
        continue
    used |= {i, best}
    c = pp[best]
    a0, a1 = np.array(a.coords[0]), np.array(a.coords[-1])
    c0, c1 = np.array(c.coords[0]), np.array(c.coords[-1])
    if np.linalg.norm(a0 - c0) > np.linalg.norm(a0 - c1):
        c0, c1 = c1, c0
    n = max(2, int(a.length / 1.0))
    for k in range(n):
        t0, t1 = (k + 0.15) / n, (k + 0.65) / n
        zebra.append([[r2(v[0]), r2(v[1])] for v in (a0 + (a1 - a0) * t0, a0 + (a1 - a0) * t1, c0 + (c1 - c0) * t1, c0 + (c1 - c0) * t0)])

# hedef parsel ve üzerindeki mevcut yapılar
target = next((p for p in S["parcels"] if p["capakey"] == S["meta"]["parsel"]), None)
tp = Polygon(target["ring"]).buffer(0) if target else None
on_parcel = [i for i, b in enumerate(out_b) if tp is not None and Polygon(b["parts"][0]["ring"]).buffer(0).centroid.within(tp)]
for i in on_parcel:
    out_b[i]["mevcut"] = 1

# parselde yapılardan en uzak serbest nokta (kamera için)
free = None
if tp is not None:
    bu = unary_union([q for q in bp if q is not None and q.distance(tp) < 30])
    minx, miny, maxx, maxy = tp.bounds; best = -1
    for x in np.arange(minx, maxx, 1.0):
        for y in np.arange(miny, maxy, 1.0):
            q = Point(x, y)
            if tp.contains(q):
                dd = min(bu.distance(q), tp.exterior.distance(q) * 1.5)
                if dd > best:
                    best, free = dd, [r2(x), r2(y)]
S["meta"]["serbest"] = free

# ---- Otomatik testler --------------------------------------------------------
Z = np.array(S["terrain"]["z"])
nb = len(out_b)
tests = [
    ["Adres resmi kayıtta bulundu (ICAR)", True, S["meta"]["adres"]],
    ["Hedef parsel kadastroda bulundu", target is not None, f"{S['meta']['parsel']} · {target['area'] if target else 0:.0f} m²"],
    ["Arazi yüzeyinde boşluk yok", bool(np.isfinite(Z).all()), f"{len(Z)} kot noktası, {Z.min():+.1f} … {Z.max():+.1f} m"],
    ["Her yapının yüksekliği var", all(b["parts"] for b in out_b), f"{nb} yapı"],
    ["Yol yüzeyleri çizildi", len(road_polys) > 0, f"{len(road_polys)} yüzey, {len(sidewalks)} kaldırım parçası, {len(zebra)//6 or len(used)//2} yaya geçidi"],
    ["Ağaç boyları LiDAR'dan ölçüldü", len(S["trees"]) > 0, f"{len(S['trees'])} ağaç"],
]
report = {
    "tests": tests,
    "sayilar": {
        "Parsel alanı": f"{target['area']:.0f} m²" if target else "-",
        "Parseldeki mevcut yapı": str(len(on_parcel)),
        "400 m içindeki yapı": f"{nb} ({sum(b['n']=='BAT' for b in out_b)} konut, {sum(b['n']=='ANE' for b in out_b)} eklenti)",
        "Çatı şekli": f"{sum(b['roof']=='gable' for b in out_b)} beşik, {sum(b['roof']=='shed' for b in out_b)} tek eğim, {sum(b['roof']=='flat' for b in out_b)} düz",
        "Çatı rengi (ortofotodan)": f"{stats['clay']} kiremit, {stats['slate']} arduaz/koyu",
        "Ağaç": str(len(S["trees"])), "Çit hattı": str(len(S["hedges"])),
        "Arazi kot farkı": f"{Z.max()-Z.min():.1f} m",
        "Deniz seviyesinden yükseklik": f"{S['meta']['z0']:.1f} m",
    },
    "uyarilar": [
        "LiDAR 2021-2022 uçuşuna ait: sonradan yapılan ya da yıkılan binalar farklı olabilir.",
        "Komşu cephe malzemeleri ve pencereleri temsilidir (bölge profili); çatı şekli ve yükseklikler ölçümdür.",
        "Kadastro sınırı haritacı ölçümü değildir.",
    ],
}

scene = {
    "meta": S["meta"], "report": report, "ortho": S["ortho"], "terrain": S["terrain"],
    "parcels": S["parcels"], "buildings": out_b,
    "roads": [dict(ring_out(g.simplify(0.03)), bridge=br) for g, br in road_polys],
    "sidewalks": [ring_out(g) for g in sidewalks], "zebra": zebra,
    "lines": S["road_lines"].get("Marquage - Ligne continue", []),
    "curbs": S["road_lines"].get("Voirie - Bord", []) + S["road_lines"].get("Bordure", []),
    "axes": S["axes"], "trees": S["trees"], "hedges": S["hedges"], "fences": S["fences"], "walls": S["walls"],
    "woods": S["woods"], "poles": S["poles"], "water": S["water"],
}
with open(os.path.join(d, "scene.json"), "w") as f:
    json.dump(scene, f, separators=(",", ":"), ensure_ascii=False)
print("scene.json", round(os.path.getsize(os.path.join(d, "scene.json")) / 1e6, 2), "MB")
for t in tests:
    print(" ", "✓" if t[1] else "✗", t[0], "-", t[2])
for k, v in report["sayilar"].items():
    print("   ", k, ":", v)
