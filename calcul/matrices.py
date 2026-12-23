"""Matrices de temps de route : chaque point de départ -> chaque carreau habité de 200 m.

Points de départ :
  - les centres actifs du SDIS 70 (centres_geo.csv) ;
  - les casernes OSM hors Haute-Saône dans un rayon d'environ 30 km (entraide des voisins) ;
  - les 536 mairies de Haute-Saône, comme sites possibles pour le simulateur de scénarios.

Deux profils de vitesse :
  - VL : véhicule léger et VSAV ;
  - PL : poids lourd (FPT, CCF), plus lent sur le réseau secondaire (méthode du SDIS 71,
    environ 25 % d'écart).

Les vitesses sont des hypothèses de départ, affichées dans l'écran « Méthode ». Elles seront
calées sur les temps réels du SDIS si ses données arrivent.

Sorties (calcul/sortie/) :
  - points_depart.csv : id, type, nom, code_insee, lon, lat ;
  - carreaux.csv      : idcar, lon, lat, code_insee, population, plus de 65 ans ;
  - matrices.npz      : vl et pl, uint16 en secondes (65535 = non atteint en 60 min).

Usage : .venv/bin/python -I calcul/matrices.py
"""
import csv
import json
import time
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from shapely.geometry import Point, shape
from shapely.ops import unary_union
from shapely.prepared import prep

RACINE = Path(__file__).resolve().parent.parent
PROPRE = RACINE / "donnees" / "propre"
SORTIE = RACINE / "calcul" / "sortie"

# Vitesses en km/h, par type de route OSM (ordre de reseau.TYPES).
VITESSES = {
    #                 VL   PL
    "motorway":      (110, 90),
    "motorway_link": (60, 50),
    "trunk":         (90, 80),
    "trunk_link":    (50, 40),
    "primary":       (80, 70),
    "primary_link":  (45, 35),
    "secondary":     (72, 55),
    "secondary_link": (40, 30),
    "tertiary":      (62, 47),
    "tertiary_link": (35, 28),
    "unclassified":  (50, 38),
    "residential":   (32, 25),
    "living_street": (15, 12),
    "service":       (20, 16),
    "road":          (40, 30),
}
# Trajet hors réseau, entre le point (caserne, centre du carreau) et la route la plus proche.
VITESSE_ACCES_KMH = 25
LIMITE_S = 3600
NON_ATTEINT = 65535


def lire_csv(nom):
    with open(PROPRE / nom, newline="") as f:
        return list(csv.DictReader(f))


def projeter(lon, lat):
    """Projection plate locale (mètres) suffisante pour chercher le voisin le plus proche."""
    lat0 = np.radians(47.6)
    return np.column_stack([np.radians(lon) * 6371000 * np.cos(lat0), np.radians(lat) * 6371000])


def main():
    t0 = time.time()
    r = np.load(SORTIE / "reseau.npz")
    types = list(r["types"])
    n = len(r["lon"])

    # --- Points de départ ---------------------------------------------------------------
    contour70 = prep(unary_union([shape(f["geometry"]) for f in
                                  json.load(open(PROPRE / "communes_70_contours.geojson"))["features"]]))
    departs = []
    for c in lire_csv("centres_geo.csv"):
        if c["statut"] != "actif":
            continue
        departs.append(dict(id=f"c70:{c['centre']}", type=c["type"], nom=c["centre"],
                            code_insee=c["code_insee"], lon=float(c["lon"]), lat=float(c["lat"])))
    deja = projeter(np.array([d["lon"] for d in departs]), np.array([d["lat"] for d in departs]))
    arbre_70 = cKDTree(deja)
    for c in csv.DictReader(open(SORTIE / "casernes_osm.csv")):
        lon, lat = float(c["lon"]), float(c["lat"])
        if contour70.contains(Point(lon, lat)):
            continue  # déjà dans la liste officielle (ou caserne en doublon d'OSM)
        dist, _ = arbre_70.query(projeter(np.array([lon]), np.array([lat]))[0])
        if dist < 500:
            continue
        departs.append(dict(id=f"voisin:{c['osm_id']}", type="VOISIN", nom=c["nom"] or "Caserne voisine",
                            code_insee="", lon=lon, lat=lat))
    for c in lire_csv("communes_70.csv"):
        departs.append(dict(id=f"mairie:{c['code_insee']}", type="MAIRIE", nom=c["nom"],
                            code_insee=c["code_insee"], lon=float(c["mairie_lon"]), lat=float(c["mairie_lat"])))

    # --- Carreaux ---------------------------------------------------------------------
    carreaux = []
    for c in lire_csv("filosofi_200m_2021_70.csv"):
        carreaux.append(dict(idcar=c["idcar_200m"], lon=float(c["lon"]), lat=float(c["lat"]),
                             code_insee=c["code_insee"], population=float(c["ind"]),
                             plus65=float(c["ind_65_79"]) + float(c["ind_80p"])))

    # --- Graphe : on ne garde que la plus grande composante fortement connexe -----------
    # (sinon un carreau rattaché à un bout de route isolé serait « non atteint » à tort).
    un = csr_matrix((np.ones(len(r["de"])), (r["de"], r["vers"])), shape=(n, n))
    _, etiquette = connected_components(un, directed=True, connection="strong")
    principale = np.bincount(etiquette).argmax()
    garde = np.flatnonzero(etiquette == principale)
    print(f"composante principale : {len(garde)} nœuds sur {n}")
    xy = projeter(r["lon"], r["lat"])
    arbre = cKDTree(xy[garde])

    def accrocher(points):
        d, i = arbre.query(projeter(np.array([p["lon"] for p in points]), np.array([p["lat"] for p in points])))
        return garde[i], d / (VITESSE_ACCES_KMH / 3.6)

    noeud_dep, acces_dep = accrocher(departs)
    noeud_car, acces_car = accrocher(carreaux)

    sortie = {}
    for k, nom in enumerate(("vl", "pl")):
        v = np.array([VITESSES[t][k] for t in types], dtype=np.float64) / 3.6
        poids = r["longueur"].astype(np.float64) / v[r["type"]]
        g = csr_matrix((poids, (r["de"], r["vers"])), shape=(n, n))
        m = np.full((len(departs), len(carreaux)), NON_ATTEINT, dtype=np.uint16)
        uniques, inverse = np.unique(noeud_dep, return_inverse=True)
        lot = 24
        for a in range(0, len(uniques), lot):
            dist = dijkstra(g, directed=True, indices=uniques[a:a + lot], limit=LIMITE_S)
            vers_car = dist[:, noeud_car] + acces_car[None, :]
            for j, u in enumerate(range(a, min(a + lot, len(uniques)))):
                for i in np.flatnonzero(inverse == u):
                    t = vers_car[j] + acces_dep[i]
                    ok = np.isfinite(t) & (t < LIMITE_S)
                    m[i, ok] = np.round(t[ok]).astype(np.uint16)
            print(f"  {nom} : {min(a + lot, len(uniques))}/{len(uniques)} départs ({time.time() - t0:.0f} s)")
        sortie[nom] = m

    np.savez_compressed(SORTIE / "matrices.npz", **sortie)
    with open(SORTIE / "points_depart.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["id", "type", "nom", "code_insee", "lon", "lat", "acces_s"])
        w.writeheader()
        for d, a in zip(departs, acces_dep):
            w.writerow({**d, "acces_s": round(float(a))})
    with open(SORTIE / "carreaux.csv", "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["idcar", "lon", "lat", "code_insee", "population", "plus65", "acces_s"])
        w.writeheader()
        for c, a in zip(carreaux, acces_car):
            w.writerow({**c, "acces_s": round(float(a))})
    print(f"{len(departs)} départs x {len(carreaux)} carreaux, {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
