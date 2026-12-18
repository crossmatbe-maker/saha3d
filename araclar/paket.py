#!/usr/bin/env python3
"""Portal klasörünü hazırlar: kütüphane dokularını web için küçültür, three.js ve proje verisini kopyalar.
Kullanım: python3 saha/paket.py projeler/rue-du-fort [projeler/baska ...]"""
import json, os, shutil, sys
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
P = os.path.join(ROOT, "portal")
os.makedirs(P + "/tex", exist_ok=True); os.makedirs(P + "/lib/addons/controls", exist_ok=True)
names = {"asphalt_02": "asfalt", "leafy_grass": "cim", "red_brick_03": "tugla", "clay_roof_tiles_02": "kiremit",
         "roof_slates_02": "arduaz", "concrete_pavement": "parke", "white_plaster_02": "siva", "bark_brown_02": "kabuk"}
avg = {}
for src, dst in names.items():
    for s in ("d", "n"):
        im = Image.open(f"{ROOT}/kutuphane/doku/{src}_{s}.jpg").convert("RGB")
        if s == "d":
            a = (np.asarray(im).astype(float) / 255) ** 2.2
            avg[dst] = [round(float(v), 4) for v in a.reshape(-1, 3).mean(0)]   # lineer ortalama renk
        im.save(f"{P}/tex/{dst}_{s}.jpg", quality=80 if s == "d" else 76, optimize=True)
sky = Image.open(f"{ROOT}/kutuphane/gok/sky_tm.jpg").convert("RGB").resize((4096, 2048), Image.LANCZOS)
sky.save(f"{P}/tex/gok.jpg", quality=86, optimize=True)
g = np.asarray(sky.resize((512, 256))).astype(float).sum(2)
iy, ix = np.unravel_index(np.argmax(g), g.shape)
horizon = np.asarray(sky.resize((512, 256))).astype(float)[124:128].reshape(-1, 3).mean(0)
if os.path.exists(f"{ROOT}/vendor"): shutil.copy(f"{ROOT}/vendor/package/build/three.module.min.js", P + "/lib/three.module.min.js")
if os.path.exists(f"{ROOT}/vendor"): shutil.copy(f"{ROOT}/vendor/package/examples/jsm/controls/OrbitControls.js", P + "/lib/addons/controls/OrbitControls.js")
sites = []
for d in sys.argv[1:]:
    key = os.path.basename(d.rstrip("/"))
    os.makedirs(f"{P}/data/{key}", exist_ok=True)
    shutil.copy(f"{d}/scene.json", f"{P}/data/{key}/scene.json")
    shutil.copy(f"{d}/ortho_fix.jpg" if os.path.exists(f"{d}/ortho_fix.jpg") else f"{d}/ortho.jpg", f"{P}/data/{key}/ortho.jpg")
    shutil.copy(f"{d}/mask.png", f"{P}/data/{key}/mask.png")
    sites.append({"key": key, "adres": json.load(open(f"{d}/scene.json"))["meta"]["adres"]})
json.dump({"sites": sites, "avg": avg, "sky": {"sunU": round(ix / 512, 4), "sunV": round(1 - iy / 256, 4),
           "horizon": [int(v) for v in horizon]}}, open(P + "/data/index.json", "w"), ensure_ascii=False)
print("portal hazır:", sites, "gök güneşi u,v =", ix / 512, 1 - iy / 256, "ufuk", horizon)
