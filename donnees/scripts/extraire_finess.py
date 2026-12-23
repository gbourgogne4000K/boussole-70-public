#!/usr/bin/env python3
"""Établissements sanitaires (FINESS géolocalisé) du 70 et des départements limitrophes.

Usage : python3 -I extraire_finess.py <etalab-cs1100507-stock-*.csv> <sortie.csv>

Garde les catégories agrégées sanitaires utiles à la carte (hôpitaux, cliniques, maisons de santé)
dans les départements 70, 25, 21, 39, 52, 88, 90. Coordonnées converties de Lambert-93 (EPSG:2154)
en WGS84 par la formule inverse de la projection conique conforme (sans bibliothèque externe).
La présence d'un service d'urgences N'EST PAS dans FINESS établissements (voir les autorisations
d'activités de soins, base séparée).
"""
import csv
import math
import sys

DEPTS = {"70", "25", "21", "39", "52", "88", "90"}
AGREGATS = {
    "1101": "CHR/CHU", "1102": "Centre hospitalier", "1106": "Hôpital local",
    "1107": "Clinique SSR privée", "1108": "Établissement de soins pluridisciplinaire",
    "1109": "Clinique MCO", "1103": "CHS santé mentale", "2103": "Maison de santé / CPTS",
}
# Catégories gardées dans l'agrégat 2103 : seulement 603 (maison de santé), pas les CPTS.


def l93_vers_wgs84(x, y):
    """Lambert-93 -> (lat, lon) en degrés, ellipsoïde GRS80 (écart < 1 m avec RGF93 ~ WGS84)."""
    a, e = 6378137.0, 0.0818191910428158
    lon0 = math.radians(3.0)
    phi1, phi2, phi0 = math.radians(44.0), math.radians(49.0), math.radians(46.5)
    x0, y0 = 700000.0, 6600000.0

    def m(p):
        return math.cos(p) / math.sqrt(1 - (e * math.sin(p)) ** 2)

    def t(p):
        return math.tan(math.pi / 4 - p / 2) / ((1 - e * math.sin(p)) / (1 + e * math.sin(p))) ** (e / 2)

    n = (math.log(m(phi1)) - math.log(m(phi2))) / (math.log(t(phi1)) - math.log(t(phi2)))
    F = m(phi1) / (n * t(phi1) ** n)
    r0 = a * F * t(phi0) ** n
    dx, dy = x - x0, r0 - (y - y0)
    r = math.copysign(math.hypot(dx, dy), n)
    tt = (r / (a * F)) ** (1 / n)
    lam = math.atan2(dx, dy) / n + lon0
    phi = math.pi / 2 - 2 * math.atan(tt)
    for _ in range(10):
        phi = math.pi / 2 - 2 * math.atan(tt * ((1 - e * math.sin(phi)) / (1 + e * math.sin(phi))) ** (e / 2))
    return math.degrees(phi), math.degrees(lam)


etab, geo = {}, {}
with open(sys.argv[1], encoding="utf-8", errors="replace") as f:
    for row in csv.reader(f, delimiter=";"):
        if row[0] == "structureet" and row[13] in DEPTS and row[20] in AGREGATS:
            if row[20] == "2103" and row[18] != "603":
                continue
            etab[row[1]] = row
        elif row[0] == "geolocalisation":
            geo[row[1]] = row

with open(sys.argv[2], "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["finess_et", "finess_ej", "raison_sociale", "raison_sociale_longue", "adresse", "commune_cp",
                "departement", "categorie_code", "categorie", "agregat_code", "agregat", "lat", "lon",
                "x_l93", "y_l93", "source_geo", "date_geo"])
    n = 0
    for k, r in sorted(etab.items(), key=lambda kv: (kv[1][13], kv[1][15])):
        g = geo.get(k)
        lat = lon = ""
        if g and g[2] and g[3]:
            lat, lon = (round(v, 6) for v in l93_vers_wgs84(float(g[2]), float(g[3])))
        adr = " ".join(x for x in (r[7], r[8], r[9], r[10]) if x)
        w.writerow([k, r[2], r[3], r[4], adr, r[15], r[13], r[18], r[19], r[20], AGREGATS[r[20]],
                    lat, lon, g[2] if g else "", g[3] if g else "", g[4] if g else "", g[5] if g else ""])
        n += 1
print(n, "établissements")
