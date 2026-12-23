#!/usr/bin/env python3
"""Sites d'urgence (SU, SUP, SMUR, antenne SMUR, SAMU) du 70 et des départements limitrophes.

Usage : python3 -I extraire_urgences.py <etalab-cs1100503 autorisations.csv> <etalab-cs1100507 établissements géolocalisés.csv> <sortie.csv>

Autorisations FINESS (activité 14 « Médecine d'urgence »), jointes aux établissements géolocalisés
par le numéro FINESS de l'établissement (colonne 12 du fichier des autorisations).
"""
import csv, math, sys

DEPTS = {"70", "25", "21", "39", "52", "88", "90"}


def l93_vers_wgs84(x, y):
    a, e = 6378137.0, 0.0818191910428158
    lon0 = math.radians(3.0)
    phi1, phi2, phi0 = math.radians(44.0), math.radians(49.0), math.radians(46.5)
    m = lambda p: math.cos(p) / math.sqrt(1 - (e * math.sin(p)) ** 2)
    t = lambda p: math.tan(math.pi / 4 - p / 2) / ((1 - e * math.sin(p)) / (1 + e * math.sin(p))) ** (e / 2)
    n = (math.log(m(phi1)) - math.log(m(phi2))) / (math.log(t(phi1)) - math.log(t(phi2)))
    F = m(phi1) / (n * t(phi1) ** n)
    r0 = a * F * t(phi0) ** n
    dx, dy = x - 700000.0, r0 - (y - 6600000.0)
    r = math.copysign(math.hypot(dx, dy), n)
    tt = (r / (a * F)) ** (1 / n)
    lam = math.atan2(dx, dy) / n + lon0
    phi = math.pi / 2 - 2 * math.atan(tt)
    for _ in range(10):
        phi = math.pi / 2 - 2 * math.atan(tt * ((1 - e * math.sin(phi)) / (1 + e * math.sin(phi))) ** (e / 2))
    return math.degrees(phi), math.degrees(lam)


etab, geo = {}, {}
with open(sys.argv[2], encoding="utf-8", errors="replace") as f:
    for r in csv.reader(f, delimiter=";"):
        if r[0] == "structureet":
            etab[r[1]] = r
        elif r[0] == "geolocalisation":
            geo[r[1]] = r
rows = []
with open(sys.argv[1], encoding="utf-8", errors="replace") as f:
    for r in csv.reader(f, delimiter=";"):
        if r[0] != "activiteoffresoin" or r[3] != "14":
            continue
        et = r[11]
        e = etab.get(et)
        if not e or e[13] not in DEPTS:
            continue
        g = geo.get(et)
        lat = lon = ""
        if g and g[2]:
            lat, lon = (round(v, 6) for v in l93_vers_wgs84(float(g[2]), float(g[3])))
        rows.append([et, r[12], e[13], e[15], r[5], r[6], r[10], r[19], r[20], lat, lon])
rows.sort(key=lambda x: (x[2], x[3], x[4]))
with open(sys.argv[3], "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["finess_et", "site", "departement", "commune_cp", "modalite_code", "modalite",
                "date_autorisation", "date_mise_en_oeuvre", "date_fin_validite", "lat", "lon"])
    w.writerows(rows)
print(len(rows), "autorisations d'urgence")
