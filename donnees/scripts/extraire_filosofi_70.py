#!/usr/bin/env python3
"""Carreaux Filosofi 200 m (INSEE, millésime 2021) situés en Haute-Saône.

Usage : python3 -I extraire_filosofi_70.py <dossier_pyarrow> <carreaux-200m-met-3035-2021.parquet>
                                           <communes70_contours.geojson> <sortie.csv>

<dossier_pyarrow> : dossier où pyarrow est installé (pip --target), ajouté au chemin d'import.
Le centre de chaque carreau (EPSG:3035, LAEA Europe) est converti en WGS84 (formules EPSG,
ellipsoïde GRS80) puis rattaché à la commune dont le contour le contient. Les carreaux dont le centre
tombe hors du 70 sont écartés (un carreau en bordure peut donc manquer ou déborder de 100 m).
Les valeurs INSEE sont des effectifs lissés/imputés (décimales) : ne pas les arrondir avant somme.
"""
import csv
import json
import math
import sys

sys.path.insert(0, sys.argv[1])
import pyarrow.parquet as pq  # noqa: E402

A, E2 = 6378137.0, 0.00669438002290
E = math.sqrt(E2)
LAT0, LON0, FE, FN = math.radians(52), math.radians(10), 4321000.0, 3210000.0


def q(phi):
    s = math.sin(phi)
    return (1 - E2) * (s / (1 - E2 * s * s) - (1 / (2 * E)) * math.log((1 - E * s) / (1 + E * s)))


QP, Q0 = q(math.pi / 2), q(LAT0)
RQ = A * math.sqrt(QP / 2)
B0 = math.asin(Q0 / QP)
D = A * (math.cos(LAT0) / math.sqrt(1 - E2 * math.sin(LAT0) ** 2)) / (RQ * math.cos(B0))


def avant(lat, lon):
    b = math.asin(q(math.radians(lat)) / QP)
    l = math.radians(lon)
    B = RQ * math.sqrt(2 / (1 + math.sin(B0) * math.sin(b) + math.cos(B0) * math.cos(b) * math.cos(l - LON0)))
    x = FE + B * D * math.cos(b) * math.sin(l - LON0)
    y = FN + (B / D) * (math.cos(B0) * math.sin(b) - math.sin(B0) * math.cos(b) * math.cos(l - LON0))
    return x, y


def inverse(x, y):
    dx, dy = x - FE, y - FN
    rho = math.hypot(dx / D, D * dy)
    c = 2 * math.asin(rho / (2 * RQ))
    b = math.asin(math.cos(c) * math.sin(B0) + (D * dy * math.sin(c) * math.cos(B0)) / rho)
    lon = LON0 + math.atan2(dx * math.sin(c), D * rho * math.cos(B0) * math.cos(c) - D * D * dy * math.sin(B0) * math.sin(c))
    e4, e6 = E2 * E2, E2 ** 3
    lat = (b + (E2 / 3 + 31 * e4 / 180 + 517 * e6 / 5040) * math.sin(2 * b)
           + (23 * e4 / 360 + 251 * e6 / 3780) * math.sin(4 * b) + (761 * e6 / 45360) * math.sin(6 * b))
    return math.degrees(lat), math.degrees(lon)


communes = json.load(open(sys.argv[3], encoding="utf-8"))["features"]
polys = []
for f in communes:
    g = f["geometry"]
    for p in ([g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]):
        xs = [c[0] for c in p[0]]
        ys = [c[1] for c in p[0]]
        polys.append((min(xs), min(ys), max(xs), max(ys), p, f["properties"]["code"]))


def ray(r, x, y):
    ins = False
    for (x1, y1), (x2, y2) in zip(r, r[1:] + r[:1]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            ins = not ins
    return ins


def commune(lon, lat):
    for x0, y0, x1, y1, p, code in polys:
        if x0 <= lon <= x1 and y0 <= lat <= y1 and ray(p[0], lon, lat) and not any(ray(h, lon, lat) for h in p[1:]):
            return code
    return None


coins = [avant(la, lo) for la in (47.20, 48.10) for lo in (5.30, 6.90)]
xmin, xmax = min(c[0] for c in coins) - 2000, max(c[0] for c in coins) + 2000
ymin, ymax = min(c[1] for c in coins) - 2000, max(c[1] for c in coins) + 2000

pf = pq.ParquetFile(sys.argv[2])
cols = [n for n in pf.schema_arrow.names if n not in ("bbox", "geometry")]
n = 0
with open(sys.argv[4], "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["idcar_200m", "x_centre_3035", "y_centre_3035", "lat", "lon", "code_insee"] + cols[1:])
    for i in range(pf.num_row_groups):
        for r in pf.read_row_group(i, columns=cols + ["bbox"]).to_pylist():
            bb = r["bbox"]
            cx, cy = (bb["xmin"] + bb["xmax"]) / 2, (bb["ymin"] + bb["ymax"]) / 2
            if not (xmin <= cx <= xmax and ymin <= cy <= ymax):
                continue
            lat, lon = inverse(cx, cy)
            code = commune(lon, lat)
            if code:
                w.writerow([r["idcar_200m"], cx, cy, round(lat, 6), round(lon, 6), code] + [r[c] for c in cols[1:]])
                n += 1
print(n, "carreaux dans le 70")
