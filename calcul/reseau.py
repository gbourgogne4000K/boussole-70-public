"""Construit le graphe routier de la Haute-Saône (plus 30 km autour) à partir d'OpenStreetMap.

Entrée  : un ou plusieurs extraits .osm.pbf de Geofabrik (chemins en arguments).
Sortie  : calcul/sortie/reseau.npz avec, pour chaque tronçon orienté, le nœud de départ,
          le nœud d'arrivée, la longueur en mètres et le type de route ; plus les coordonnées
          des nœuds. Sortie aussi calcul/sortie/casernes_osm.csv : toutes les casernes OSM
          de la zone, y compris celles des départements voisins (entraide).

Pourquoi pas OSRM : ni Docker sur le PC ni sur le serveur calcul. Un plus court chemin
(Dijkstra de scipy) sur ce graphe suffit pour ~650 points de départ, et tout reste lisible.

Usage : .venv/bin/python -I calcul/reseau.py donnees/brut/telechargements/geofabrik/*.pbf
"""
import csv
import math
import sys
from pathlib import Path

import numpy as np
import osmium

RACINE = Path(__file__).resolve().parent.parent
SORTIE = RACINE / "calcul" / "sortie"

# Emprise : Haute-Saône (environ 5,35 à 6,85 E ; 47,25 à 48,05 N) élargie d'environ 30 km.
LON_MIN, LON_MAX = 4.95, 7.25
LAT_MIN, LAT_MAX = 46.98, 48.32

# Types de routes retenus. Les chemins (track), sentiers et pistes cyclables sont exclus :
# un engin de secours ne les emprunte pas pour un calcul de couverture.
TYPES = [
    "motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link",
    "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified",
    "residential", "living_street", "service", "road",
]
CODE_TYPE = {t: i for i, t in enumerate(TYPES)}


def dans_emprise(lon, lat):
    return LON_MIN <= lon <= LON_MAX and LAT_MIN <= lat <= LAT_MAX


def distance_m(lon1, lat1, lon2, lat2):
    """Distance à vol d'oiseau (haversine), en mètres."""
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


class Lecteur(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.id_noeud = {}        # identifiant OSM -> index local
        self.lon, self.lat = [], []
        self.de, self.vers, self.longueur, self.type = [], [], [], []
        self.casernes = {}

    def _index(self, n):
        i = self.id_noeud.get(n.ref)
        if i is None:
            i = len(self.lon)
            self.id_noeud[n.ref] = i
            self.lon.append(n.lon)
            self.lat.append(n.lat)
        return i

    def node(self, n):
        if n.tags.get("amenity") == "fire_station" and dans_emprise(n.location.lon, n.location.lat):
            self.casernes[f"node/{n.id}"] = (n.tags.get("name", ""), n.location.lon, n.location.lat)

    def way(self, w):
        if w.tags.get("amenity") == "fire_station":
            pts = [(n.lon, n.lat) for n in w.nodes if n.location.valid()]
            if pts:
                lon = sum(p[0] for p in pts) / len(pts)
                lat = sum(p[1] for p in pts) / len(pts)
                if dans_emprise(lon, lat):
                    self.casernes[f"way/{w.id}"] = (w.tags.get("name", ""), lon, lat)
        hw = w.tags.get("highway")
        if hw not in CODE_TYPE:
            return
        if w.tags.get("access") in ("no", "private") or w.tags.get("area") == "yes":
            return
        # Les voies de service (parkings, allées privées) gonflent le graphe sans utilité,
        # sauf si elles sont nommées (desserte d'un hameau, d'une zone d'activité).
        if hw == "service" and "name" not in w.tags:
            return
        noeuds = [n for n in w.nodes if n.location.valid()]
        if len(noeuds) < 2:
            return
        if not any(dans_emprise(n.lon, n.lat) for n in noeuds):
            return
        sens = w.tags.get("oneway")
        sens_unique = sens in ("yes", "1", "true") or hw in ("motorway", "motorway_link") \
            or w.tags.get("junction") == "roundabout"
        inverse = sens == "-1"
        code = CODE_TYPE[hw]
        for a, b in zip(noeuds, noeuds[1:]):
            ia, ib = self._index(a), self._index(b)
            d = distance_m(a.lon, a.lat, b.lon, b.lat)
            if inverse:
                ia, ib = ib, ia
            self.de.append(ia); self.vers.append(ib); self.longueur.append(d); self.type.append(code)
            if not (sens_unique or inverse):
                self.de.append(ib); self.vers.append(ia); self.longueur.append(d); self.type.append(code)


def main(fichiers):
    SORTIE.mkdir(parents=True, exist_ok=True)
    lecteur = Lecteur()
    for f in fichiers:
        print(f"lecture {f}")
        # locations=True : osmium résout les coordonnées des nœuds de chaque voie.
        lecteur.apply_file(f, locations=True, idx="flex_mem")
    # Un même tronçon peut venir de deux extraits (zones qui se chevauchent) : dédoublonnage.
    de = np.array(lecteur.de, dtype=np.int32)
    vers = np.array(lecteur.vers, dtype=np.int32)
    cle = de.astype(np.int64) * (1 << 31) + vers
    _, garde = np.unique(cle, return_index=True)
    np.savez_compressed(
        SORTIE / "reseau.npz",
        lon=np.array(lecteur.lon), lat=np.array(lecteur.lat),
        de=de[garde], vers=vers[garde],
        longueur=np.array(lecteur.longueur, dtype=np.float32)[garde],
        type=np.array(lecteur.type, dtype=np.int8)[garde],
        types=np.array(TYPES),
    )
    with open(SORTIE / "casernes_osm.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["osm_id", "nom", "lon", "lat"])
        for k, (nom, lon, lat) in sorted(lecteur.casernes.items()):
            w.writerow([k, nom, f"{lon:.6f}", f"{lat:.6f}"])
    print(f"{len(lecteur.lon)} nœuds, {len(garde)} tronçons orientés, {len(lecteur.casernes)} casernes")


if __name__ == "__main__":
    main(sys.argv[1:])
