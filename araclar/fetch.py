#!/usr/bin/env python3
"""Adım 1 - Saha verisi: adres -> resmi Valonya verisinden saha dosyası (site.json + ortofoto).

Kullanım:  python3 saha/fetch.py "Rue du Fort" 3 Ans --out projeler/rue-du-fort
Kaynak: Service public de Wallonie (geoservices.wallonie.be): ICAR adres, CADMAP kadastro,
PICC topografya (3B), LiDAR MNS/MNT 2021-2022, ortofoto.
"""
import argparse, io, json, math, os, sys, time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
from PIL import Image
from pyproj import Transformer
from scipy.interpolate import LinearNDInterpolator, NearestNDInterpolator
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union

A = "https://geoservices.wallonie.be/arcgis/rest/services"
PICC = f"{A}/TOPOGRAPHIE/PICC_VDIFF/MapServer"
S = requests.Session()
S.headers["User-Agent"] = "saha-model/0.1"


def get(url, params, tries=4, raw=False):
    for i in range(tries):
        try:
            r = S.get(url, params=params, timeout=90)
            r.raise_for_status()
            if raw:
                return r.content
            d = r.json()
            if "error" in d:
                raise RuntimeError(d["error"])
            return d
        except Exception as e:  # ağ hatasında tekrar dene
            if i == tries - 1:
                raise
            time.sleep(1.5 * (i + 1))


def query(url, where="1=1", bbox=None, fields="*", z=True):
    """Sayfalı ArcGIS sorgusu (Lambert 2008, EPSG:3812)."""
    out, off = [], 0
    while True:
        p = {"where": where, "outFields": fields, "outSR": 3812, "f": "json",
             "returnZ": "true" if z else "false", "resultOffset": off, "resultRecordCount": 1000,
             "orderByFields": "OBJECTID"}
        if bbox:
            p.update(geometry=",".join(f"{v:.2f}" for v in bbox), geometryType="esriGeometryEnvelope",
                     inSR=3812, spatialRel="esriSpatialRelIntersects")
        d = get(url + "/query", p)
        fs = d.get("features", [])
        out += fs
        if len(fs) < 1000 and not d.get("exceededTransferLimit"):
            return out
        off += len(fs)


def identify(service, x, y):
    d = get(f"{A}/RELIEF/{service}/MapServer/identify", {
        "geometry": f"{x:.2f},{y:.2f}", "geometryType": "esriGeometryPoint", "sr": 3812, "tolerance": 1,
        "mapExtent": f"{x-20},{y-20},{x+20},{y+20}", "imageDisplay": "80,80,96",
        "returnGeometry": "false", "f": "json"})
    try:
        return float(d["results"][0]["attributes"]["Stretch.Pixel Value"])
    except Exception:
        return None


def identify_many(service, pts, workers=8):
    with ThreadPoolExecutor(workers) as ex:
        return list(ex.map(lambda p: identify(service, p[0], p[1]), pts))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("rue", nargs="?"); ap.add_argument("numero", nargs="?"); ap.add_argument("commune", nargs="?")
    ap.add_argument("--adres", help='serbest metin: "Rue Neuve 17, 4710 Lontzen"')
    ap.add_argument("--out", required=True)
    ap.add_argument("--radius", type=float, default=400)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    R = a.radius
    log = lambda *m: print(*m, flush=True)

    # 1.1 Konum ---------------------------------------------------------------
    cp = None
    if a.adres:
        import re
        m = re.match(r"^\s*(.+?)[\s,]+(\d+\s?[A-Za-z]?)\s*[,\s]\s*(?:B-?\s*)?(?:(\d{4})\s+)?(.+?)\s*$", a.adres)
        if not m:
            sys.exit('Adres anlaşılamadı. Örnek: "Rue Neuve 17, 4710 Lontzen"')
        a.rue, a.numero, cp, a.commune = m.group(1), m.group(2).replace(" ", ""), m.group(3), m.group(4)
    q = lambda t: t.replace("'", "''")
    rue = q(a.rue)
    yer = f"CODE_POSTAL='{cp}'" if cp else f"(UPPER(COM_NM)=UPPER('{q(a.commune)}') OR UPPER(COM_NM_ALT)=UPPER('{q(a.commune)}'))"
    U = f"{A}/DONNEES_BASE/ICAR_ADR_PT/MapServer/1"
    fs = query(U, where=f"(UPPER(RUE_NM)=UPPER('{rue}') OR UPPER(RUE_NM_ALT)=UPPER('{rue}')) AND {yer} AND ADR_NUMERO='{q(a.numero)}'", z=False)
    if not fs:
        alt = query(U, where=f"{yer} AND ADR_NUMERO='{q(a.numero)}'", z=False)
        ad = sorted({f"{f['attributes']['RUE_NM']}" + (f" / {f['attributes']['RUE_NM_ALT']}" if f['attributes'].get('RUE_NM_ALT') not in (None, f['attributes']['RUE_NM']) else "") for f in alt})
        if ad:
            sys.exit("Adres resmi kayıtta bulunamadı. Bu yerde bu kapı numarası olan sokaklar: " + "; ".join(ad[:60]))
        sys.exit("Adres resmi kayıtta bulunamadı (yalnızca Valonya destekleniyor). Posta kodunu ve belediye adını kontrol edin.")
    at = fs[0]["attributes"]
    E0, N0 = fs[0]["geometry"]["x"], fs[0]["geometry"]["y"]
    lon, lat = Transformer.from_crs(3812, 4326, always_xy=True).transform(E0, N0)
    log(f"1.1 Konum: {at['RUE_NM']} {at['ADR_NUMERO']}, {at['CODE_POSTAL']} {at['ZONE_ADRES']} -> E{E0:.1f} N{N0:.1f}  ({lat:.5f},{lon:.5f})")
    bb = (E0 - R, N0 - R, E0 + R, N0 + R)
    circle = Point(E0, N0).buffer(R)
    L = lambda x, y: [round(x - E0, 2), round(y - N0, 2)]

    def rings(g):
        return g.get("rings") or []

    # 1.2 Parsel --------------------------------------------------------------
    pf = query(f"{A}/PLAN_REGLEMENT/CADMAP_PARCELLES/MapServer/0", bbox=(E0 - 150, N0 - 150, E0 + 150, N0 + 150),
               fields="CAPAKEY,NOM_COMMUNE,DIV_NOM,SECT", z=False)
    parcels, target = [], None
    for f in pf:
        rr = rings(f["geometry"])
        if not rr:
            continue
        poly = Polygon([(p[0], p[1]) for p in rr[0]])
        p = {"capakey": f["attributes"]["CAPAKEY"], "ring": [L(q[0], q[1]) for q in rr[0]], "area": round(poly.area, 1)}
        parcels.append(p)
        if poly.buffer(0).contains(Point(E0, N0)):
            target = p["capakey"]
            div = f["attributes"]
    if target is None and parcels:  # adres noktası parsel dışında: en yakını
        target = min(parcels, key=lambda p: Polygon(p["ring"]).distance(Point(0, 0)))["capakey"]
    log(f"1.2 Parsel: {len(parcels)} parsel, hedef {target}")

    # PICC katmanları -----------------------------------------------------------
    b_poly = query(f"{PICC}/11", bbox=bb, fields="NATUR_CODE,NATUR_DESC,TYPE_DESC")
    b_line = query(f"{PICC}/9", bbox=bb, fields="NATUR_CODE,NATUR_DESC")
    r_poly = query(f"{PICC}/24", bbox=bb, fields="NATUR_CODE,NATUR_DESC,TYPE_DESC,NIVEAU")
    r_line = query(f"{PICC}/20", bbox=bb, fields="NATUR_CODE,NATUR_DESC")
    r_axis = query(f"{PICC}/21", bbox=bb, fields="NATUR_DESC,RUE_NOM1")
    oc_pt = query(f"{PICC}/14", bbox=bb, fields="NATUR_CODE")
    oc_ln = query(f"{PICC}/15", bbox=bb, fields="NATUR_CODE")
    oc_pl = query(f"{PICC}/17", bbox=bb, fields="NATUR_CODE,NATUR_DESC")
    eq_pt = query(f"{PICC}/4", bbox=bb, fields="NATUR_CODE")
    eq_ln = query(f"{PICC}/5", bbox=bb, fields="NATUR_CODE")
    hy_pl = query(f"{PICC}/30", bbox=bb, fields="NATUR_CODE,NATUR_DESC")
    rl_ln = query(f"{PICC}/32", bbox=bb, fields="NATUR_CODE")
    log(f"    PICC: {len(b_poly)} yapı izi, {len(b_line)} yapı çizgisi, {len(r_poly)} yol yüzeyi, {len(r_line)} yol çizgisi, "
        f"{len(oc_pt)} ağaç, {len(oc_ln)} çit/ağaç sırası, {len(oc_pl)} koruluk, {len(eq_ln)} duvar/çit")

    ground = []  # (E, N, z) zemin kot noktaları

    # 1.4 Yollar --------------------------------------------------------------
    roads = []
    for f in r_poly:
        if (f["attributes"].get("NIVEAU") or 0) not in (0, None) or f["attributes"]["NATUR_CODE"] == "OVA":
            bridge = True
        else:
            bridge = False
        rr = rings(f["geometry"])
        if not rr:
            continue
        if not bridge:
            for r in rr:
                ground += [(p[0], p[1], p[2]) for p in r if len(p) > 2 and p[2]]
        roads.append({"n": f["attributes"]["NATUR_CODE"], "bridge": bridge,
                      "rings": [[L(p[0], p[1]) for p in r] for r in rr]})
    road_lines = {}
    for f in r_line:
        for pa in f["geometry"].get("paths", []):
            road_lines.setdefault(f["attributes"]["NATUR_DESC"], []).append([L(p[0], p[1]) for p in pa])
    axes = [{"name": f["attributes"].get("RUE_NOM1"), "n": f["attributes"]["NATUR_DESC"],
             "path": [L(p[0], p[1]) for p in pa]} for f in r_axis for pa in f["geometry"].get("paths", [])]
    log("1.4 Yollar:", len(roads), "yüzey;", {k: len(v) for k, v in road_lines.items()})

    # 1.6 Yapılar -------------------------------------------------------------
    line_geo = []
    for f in b_line:
        for pa in f["geometry"].get("paths", []):
            if len(pa) >= 2:
                line_geo.append((f["attributes"]["NATUR_DESC"], LineString([(p[0], p[1]) for p in pa]),
                                 [p[2] for p in pa if len(p) > 2]))
    from shapely.strtree import STRtree
    tree = STRtree([g for _, g, _ in line_geo]) if line_geo else None
    buildings = []
    for f in b_poly:
        rr = rings(f["geometry"])
        if not rr:
            continue
        ext = [(p[0], p[1]) for p in rr[0]]
        try:
            poly = Polygon(ext).buffer(0)
        except Exception:
            continue
        if poly.is_empty or poly.area < 4 or not poly.intersects(circle):
            continue
        zs = [p[2] for p in rr[0] if len(p) > 2 and p[2]]
        zg = float(np.median(zs)) if zs else None
        eave, ridge, ridges = [], [], []
        if tree is not None:
            pb = poly.buffer(0.6)
            for i in tree.query(pb):
                nat, g, lz = line_geo[int(i)]
                if not lz or g.length < 0.3:
                    continue
                inter = g.intersection(pb)
                if inter.length < 0.6 * g.length:
                    continue
                low = nat.lower()
                if "fa" in low and "te" in low:  # Faîte = mahya
                    ridge += lz
                    ridges.append([L(*c) for c in g.coords])
                elif "corniche" in low or "bord" in low or "toit" in low:
                    eave += lz
        b = {"n": f["attributes"]["NATUR_CODE"], "ring": [L(*p) for p in ext], "zg": zg,
             "ze": float(np.median(eave)) if eave else None,
             "zr": float(np.max(ridge)) if ridge else None, "ridges": ridges,
             "c": [poly.representative_point().x, poly.representative_point().y], "area": round(poly.area, 1)}
        if "construction" in (f["attributes"].get("TYPE_DESC") or "").lower():
            b["wip"] = True
        buildings.append(b)
    log(f"1.6 Yapılar: {len(buildings)}; saçak kotu olan {sum(b['ze'] is not None for b in buildings)}, mahyası olan {sum(b['zr'] is not None for b in buildings)}")
    log("    yapı çizgi türleri:", sorted({n for n, _, _ in line_geo}))

    # LiDAR ile eksik yükseklikleri tamamla (MNS = yüzey, MNT = zemin)
    need = [b for b in buildings if b["ze"] is None or b["zg"] is None]
    if need:
        mns = identify_many("WALLONIE_MNS_2021_2022", [b["c"] for b in need])
        mnt = identify_many("WALLONIE_MNT_2021_2022", [b["c"] for b in need])
        for b, s, t in zip(need, mns, mnt):
            if b["zg"] is None:
                b["zg"] = t
            if b["ze"] is None and s is not None and b["zg"] is not None:
                b["ze"] = max(s, b["zg"] + 2.2)
                b["lidar"] = True
    # Çatı şekli: ev ve büyük eklentilerde LiDAR yüzeyini 5 noktada ölç (merkez, uzun eksen, kısa eksen)
    roofed = [b for b in buildings if (b["n"] != "ANE" and b["area"] > 25) or b["area"] > 45]
    samples = []
    for b in roofed:
        poly = Polygon(b["ring"])
        mrr = list(poly.minimum_rotated_rectangle.exterior.coords)
        e1 = np.subtract(mrr[1], mrr[0]); e2 = np.subtract(mrr[2], mrr[1])
        if np.hypot(*e1) < np.hypot(*e2):
            e1, e2 = e2, e1
        c = np.mean(mrr[:4], axis=0)
        b["_ax"] = (e1, e2, c)
        for k, v in ((0, 0), (0.3, 0), (-0.3, 0), (0, 0.3), (0, -0.3)):
            q = c + e1 * k + e2 * v
            samples.append((q[0] + E0, q[1] + N0))
    log(f"    çatı şekli için LiDAR: {len(roofed)} yapı, {len(samples)} ölçüm...")
    sz = identify_many("WALLONIE_MNS_2021_2022", samples)
    for i, b in enumerate(roofed):
        v = sz[i * 5:i * 5 + 5]
        e1, e2, c = b.pop("_ax")
        if any(x is None for x in v) or b["zg"] is None:
            continue
        cen, la, lb, sa, sb = v
        top = max(v)
        eave = b["ze"] if b["ze"] is not None else min(v)
        if top - eave < 0.8 or top - b["zg"] > 30:
            b["roof"] = "flat"
            if b["ze"] is None:
                b["ze"] = float(np.median(v))
            continue
        along = abs(cen - (la + lb) / 2)      # uzun eksen boyunca değişim
        across = cen - (sa + sb) / 2          # kısa eksen boyunca düşüş
        b["zr"] = float(top)
        if across > 0.35 and across > along:
            b["roof"] = "gable"; d = e1
        elif (cen - (la + lb) / 2) > 0.35:
            b["roof"] = "gable"; d = e2       # mahya kısa eksen yönünde
        elif abs(sa - sb) > 0.8:
            b["roof"] = "shed"; d = e1; b["hi"] = 1 if sa > sb else -1
        else:
            b["roof"] = "gable"; d = e1
        b["rd"] = [round(float(d[0] / np.hypot(*d)), 3), round(float(d[1] / np.hypot(*d)), 3)]
    for b in buildings:
        b.pop("c")
        if b["zg"] is None:
            b["zg"] = 0.0
        if b["ze"] is None:
            b["ze"] = b["zg"] + (3.0 if b["n"] != "BAT" else 6.0)
        if b["ze"] < b["zg"] + 1.8:
            b["ze"] = b["zg"] + 2.2
        if b["zr"] is not None and b["zr"] < b["ze"] + 0.3:
            b["zr"] = None; b["roof"] = "flat"

    # 1.5 / 1.6 Bitki ve çevre öğeleri ------------------------------------------
    trees = []
    for f in oc_pt:
        g = f["geometry"]
        trees.append([g["x"], g["y"], g.get("z"), "tek"])
        if g.get("z"):
            ground.append((g["x"], g["y"], g["z"]))
    hedges, fences, walls = [], [], []
    for f in oc_ln:
        for pa in f["geometry"].get("paths", []):
            ls = LineString([(p[0], p[1]) for p in pa])
            ground += [(p[0], p[1], p[2]) for p in pa if len(p) > 2 and p[2]]
            if f["attributes"]["NATUR_CODE"] == "HAI":
                hedges.append([L(p[0], p[1]) for p in pa])
            elif f["attributes"]["NATUR_CODE"] == "RAB":  # ağaç sırası: 8 m arayla
                n = max(2, int(ls.length // 8) + 1)
                for i in range(n):
                    q = ls.interpolate(i / (n - 1), normalized=True)
                    trees.append([q.x, q.y, None, "sira"])
    woods = []
    rng = np.random.default_rng(7)
    for f in oc_pl:
        for r in rings(f["geometry"])[:1]:
            poly = Polygon([(p[0], p[1]) for p in r]).buffer(0)
            if poly.is_empty:
                continue
            ground += [(p[0], p[1], p[2]) for p in r if len(p) > 2 and p[2]]
            if f["attributes"]["NATUR_CODE"] in ("BOS", "FOE"):
                woods.append([L(p[0], p[1]) for p in r])
                clip = poly.intersection(circle)
                n = int(clip.area / 45)  # ~6,5 m aralık
                minx, miny, maxx, maxy = poly.bounds
                k = 0
                while k < n:
                    q = Point(rng.uniform(minx, maxx), rng.uniform(miny, maxy))
                    if clip.contains(q):
                        trees.append([q.x, q.y, None, "koru"]); k += 1
    for f in eq_ln:
        c = f["attributes"]["NATUR_CODE"]
        for pa in f["geometry"].get("paths", []):
            path = [L(p[0], p[1]) for p in pa]
            if c in ("CTR", "PAL"):
                fences.append(path)
            elif c in ("MUA", "MUG"):
                walls.append(path)
    poles = [L(f["geometry"]["x"], f["geometry"]["y"]) for f in eq_pt if f["attributes"]["NATUR_CODE"] == "POT"]
    water = [[L(p[0], p[1]) for p in r] for f in hy_pl for r in rings(f["geometry"])[:1]]
    for f in rl_ln:
        for pa in f["geometry"].get("paths", []):
            ground += [(p[0], p[1], p[2]) for p in pa if len(p) > 2 and p[2]]
    for b in buildings:
        pass
    for f in b_poly:
        for r in rings(f["geometry"])[:1]:
            ground += [(p[0], p[1], p[2]) for p in r[:1] if len(p) > 2 and p[2]]

    trees = [t for t in trees if circle.contains(Point(t[0], t[1]))]
    log(f"1.6 Ağaçlar: {len(trees)} (tek {sum(t[3]=='tek' for t in trees)}, sıra {sum(t[3]=='sira' for t in trees)}, koruluk {sum(t[3]=='koru' for t in trees)}); LiDAR'dan boy ölçülüyor...")
    pts = [(t[0], t[1]) for t in trees]
    s = identify_many("WALLONIE_MNS_2021_2022", pts)
    g = identify_many("WALLONIE_MNT_2021_2022", pts)
    out_trees = []
    for t, zs, zt in zip(trees, s, g):
        if zt is None:
            zt = t[2]
        h = (zs - zt) if (zs is not None and zt is not None) else None
        if zt is not None:
            ground.append((t[0], t[1], zt))
        if h is None or h < 2.0:
            if t[3] == "koru":
                continue  # korulukta açıklık
            h = 5.0 if h is None else max(h, 3.0)
        out_trees.append(L(t[0], t[1]) + [round(min(h, 32.0), 1), t[3]])

    # 1.3 Arazi ---------------------------------------------------------------
    step = 40.0  # açık arazide LiDAR zemin ızgarası
    gx = np.arange(bb[0] - 40, bb[2] + 41, step); gy = np.arange(bb[1] - 40, bb[3] + 41, step)
    gp = [(x, y) for y in gy for x in gx]
    log(f"1.3 Arazi: {len(ground)} PICC kot noktası + {len(gp)} LiDAR MNT noktası")
    gz = identify_many("WALLONIE_MNT_2021_2022", gp)
    ground += [(p[0], p[1], z) for p, z in zip(gp, gz) if z is not None]
    G = np.array(ground)
    G = G[np.isfinite(G).all(1)]
    # uç değerleri at (köprü vb.)
    cell = 5.0
    nx = int((2 * R + 80) / cell) + 1
    xs = (bb[0] - 40) + np.arange(nx) * cell; ys = (bb[1] - 40) + np.arange(nx) * cell
    XX, YY = np.meshgrid(xs, ys)
    lin = LinearNDInterpolator(G[:, :2], G[:, 2]); near = NearestNDInterpolator(G[:, :2], G[:, 2])
    Z = lin(XX, YY); m = np.isnan(Z); Z[m] = near(XX[m], YY[m])
    from scipy.ndimage import gaussian_filter
    Z = gaussian_filter(Z, 0.8)
    z0 = float(near(E0, N0))
    log(f"    kot aralığı {Z.min():.1f} .. {Z.max():.1f} m, adreste {z0:.2f} m")

    # Ortofoto ------------------------------------------------------------------
    half = R + 40
    obb = (E0 - half, N0 - half, E0 + half, N0 + half)
    info = get(f"{A}/IMAGERIE/ORTHO_LAST/MapServer", {"f": "json"})
    def ortho(b, px, name, q):
        raw = get(f"{A}/IMAGERIE/ORTHO_LAST/MapServer/export", {
            "bbox": ",".join(f"{v:.2f}" for v in b), "bboxSR": 3812, "imageSR": 3812, "size": f"{px},{px}",
            "format": "jpg", "f": "image"}, raw=True)
        im = Image.open(io.BytesIO(raw)).convert("RGB")
        im.save(os.path.join(a.out, name), quality=q, optimize=True)
        return im
    ortho(obb, 4096, "ortho.jpg", 78)
    log("    ortofoto kaydedildi:", info.get("mapName") or info.get("documentInfo", {}).get("Title"))

    site = {
        "meta": {
            "adres": f"{at['RUE_NM']} {at['ADR_NUMERO']}, {at['CODE_POSTAL']} {at['ZONE_ADRES']} ({at['COM_NM']})",
            "origin_lambert2008": [round(E0, 2), round(N0, 2)], "z0": round(z0, 2),
            "lat": round(lat, 6), "lon": round(lon, 6), "radius": R,
            "parsel": target, "uretim": time.strftime("%Y-%m-%d"),
            "kaynak": "Service public de Wallonie - ICAR, CADMAP, PICC, LiDAR MNS/MNT 2021-2022, ORTHO_LAST",
            "ortho_title": info.get("documentInfo", {}).get("Title", ""),
        },
        "ortho": {"file": "ortho.jpg", "half": half},
        "terrain": {"x0": round(float(xs[0] - E0), 2), "y0": round(float(ys[0] - N0), 2), "cell": cell, "n": nx,
                    "z": [round(float(v - z0), 2) for v in Z.ravel()]},
        "parcels": parcels,
        "buildings": [{"n": b["n"], "ring": b["ring"], "zg": round(b["zg"] - z0, 2), "ze": round(b["ze"] - z0, 2),
                       "zr": None if b["zr"] is None else round(b["zr"] - z0, 2),
                       "roof": b.get("roof", "flat"), **({"rd": b["rd"]} if b.get("rd") else {}), **({"hi": b["hi"]} if b.get("hi") else {}),
                       **({"wip": 1} if b.get("wip") else {}), **({"lidar": 1} if b.get("lidar") else {})}
                      for b in buildings],
        "roads": roads, "road_lines": road_lines, "axes": axes,
        "trees": out_trees, "hedges": hedges, "fences": fences, "walls": walls, "woods": woods,
        "poles": poles, "water": water,
    }
    with open(os.path.join(a.out, "site.json"), "w") as f:
        json.dump(site, f, separators=(",", ":"), ensure_ascii=False)
    log("Tamam:", os.path.join(a.out, "site.json"), f"{os.path.getsize(os.path.join(a.out,'site.json'))/1e6:.2f} MB")


if __name__ == "__main__":
    main()
