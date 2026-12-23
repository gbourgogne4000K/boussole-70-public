"""Réseau routier de la simulation d'intervention : le navigateur y calcule lui-même les itinéraires
(Dijkstra) et y fait rouler les engins.

Différences avec reseau.py (qui sert la carte de couverture) :
  - contraintes physiques tirées d'OpenStreetMap :
      * poids lourd (FPT, 19 t, 3,5 m de haut, 2,55 m de large) : voies interdites si maxweight < 19,
        maxheight < 3,5, maxwidth < 2,55, hgv=no, portique de hauteur (barrier=height_restrictor) ;
      * tous engins : plots, blocs, barrières cyclistes, chaînes (infranchissables) ;
        barrières et portails (+60 s : il faut ouvrir) ; passage à niveau (+20 s) ; feu (+5 s) ;
        stop (+3 s) ; ralentisseur (+2 s en VL, +4 s en PL) ; gué (+60 s) ;
      * voie non revêtue : vitesse x 0,6 (VL) ou x 0,5 (PL) ; pente déclarée > 10 % : PL x 0,7 ;
      * emergency=yes ouvre une voie fermée au public (access=no) ;
  - graphe contracté : un nœud = un carrefour, un centre ou le point d'accès d'une adresse ;
    une arête = la route entre deux de ces nœuds, avec sa géométrie et les contraintes rencontrées.
Les pentes non déclarées dans OSM ne sont pas prises en compte (pas de modèle d'altitude) : limite affichée.

Sorties (web/public/donnees/simulation/) :
  - graphe.bin : en-tête Uint32 [nb_noeuds, nb_aretes, nb_points], puis
      Float32 [nb_noeuds x 2] lon, lat ;
      Int32 de, vers ; Uint16 t_vl, t_pl, t_pl_libre (secondes, 65535 = interdit) ;
      Uint8 passages à niveau, feux, ralentisseurs, barrières, gués, restriction PL (0/1) ;
      Uint16 mètres non revêtus ; Uint32 début de la géométrie ; Float32 points (lon, lat)
    (une arête par sens de circulation autorisé ; t_pl_libre = poids lourd sans ses interdictions,
    pour mesurer le détour imposé) ;
  - acces.bin : Int32 nœud d'accès de chaque adresse BAN (même ordre que departs/adresses.json),
    puis Uint16 secondes à pied d'engin entre la route et l'adresse ;
  - centres.json : nœud d'accès de chaque centre (index de centres.json de la carte).

Usage : .venv/bin/python calcul/reseau_simulation.py <ban.csv.gz> <extraits .pbf...>
"""
import csv
import gzip
import io
import json
import math
import struct
import sys
import time

import numpy as np
import osmium
import shapely
from scipy.spatial import cKDTree
from shapely.ops import unary_union

from commun import PROPRE, RACINE, lire_csv
from matrices import VITESSES, projeter

WEB = RACINE / "web" / "public" / "donnees" / "simulation"
TYPES = list(VITESSES)
INTERDIT = 65535
VITESSE_ACCES_KMH = 25

# Emprise : Haute-Saône élargie d'environ 8 km.
LON_MIN, LON_MAX, LAT_MIN, LAT_MAX = 5.25, 6.95, 47.18, 48.12

PENALITE_NOEUD = {  # (VL, PL) en secondes ; None = infranchissable
    ("barrier", "bollard"): (None, None), ("barrier", "block"): (None, None),
    ("barrier", "cycle_barrier"): (None, None), ("barrier", "chain"): (None, None),
    ("barrier", "jersey_barrier"): (None, None), ("barrier", "log"): (None, None),
    ("barrier", "turnstile"): (None, None), ("barrier", "full-height_turnstile"): (None, None),
    ("barrier", "stile"): (None, None), ("barrier", "kissing_gate"): (None, None),
    ("barrier", "motorcycle_barrier"): (None, None), ("barrier", "bus_trap"): (None, None),
    ("barrier", "height_restrictor"): (0, None),
    ("barrier", "gate"): (60, 60), ("barrier", "lift_gate"): (60, 60), ("barrier", "swing_gate"): (60, 60),
    ("barrier", "sliding_gate"): (60, 60), ("barrier", "bump_gate"): (30, 30), ("barrier", "toll_booth"): (20, 20),
    ("railway", "level_crossing"): (20, 20), ("railway", "crossing"): (20, 20),
    ("highway", "traffic_signals"): (5, 5), ("highway", "stop"): (3, 3),
    ("ford", "yes"): (60, 60),
}
CALMING = (2, 4)


def nombre(v):
    try:
        return float(str(v).replace(",", ".").split()[0].rstrip("tm"))
    except (ValueError, IndexError):
        return None


class Lecteur(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.ids = {}
        self.lon, self.lat = [], []
        self.seg = []  # (a, b, longueur, type, sens(0 deux sens, 1 a->b), facteur_vl, facteur_pl, pl_interdit)
        self.tags_noeud = {}  # id OSM -> (pen_vl, pen_pl, genre)

    def idx(self, n):
        i = self.ids.get(n.ref)
        if i is None:
            i = len(self.lon); self.ids[n.ref] = i
            self.lon.append(n.lon); self.lat.append(n.lat)
        return i

    def node(self, n):
        if not (LON_MIN <= n.location.lon <= LON_MAX and LAT_MIN <= n.location.lat <= LAT_MAX):
            return
        for (k, v), pen in PENALITE_NOEUD.items():
            if n.tags.get(k) == v:
                self.tags_noeud[n.id] = (*pen, f"{k}={v}")
                return
        if "traffic_calming" in n.tags and n.tags["traffic_calming"] != "no":
            self.tags_noeud[n.id] = (*CALMING, "traffic_calming")

    def way(self, w):
        hw = w.tags.get("highway")
        if hw not in VITESSES:
            return
        urgence = w.tags.get("emergency") in ("yes", "designated")
        if not urgence and (w.tags.get("access") in ("no", "private") or w.tags.get("motor_vehicle") in ("no", "private")):
            return
        if hw == "service" and "name" not in w.tags and not urgence:
            return
        noeuds = [n for n in w.nodes if n.location.valid()]
        if len(noeuds) < 2 or not any(LON_MIN <= n.lon <= LON_MAX and LAT_MIN <= n.lat <= LAT_MAX for n in noeuds):
            return
        sens = w.tags.get("oneway")
        unique = sens in ("yes", "1", "true") or hw in ("motorway", "motorway_link") or w.tags.get("junction") == "roundabout"
        inverse = sens == "-1"
        non_revetue = w.tags.get("surface") in ("unpaved", "gravel", "dirt", "grass", "ground", "compacted", "fine_gravel", "earth", "mud", "sand")
        f_vl = 0.6 if non_revetue else 1.0
        f_pl = 0.5 if non_revetue else 1.0
        pente = nombre(w.tags.get("incline", "").replace("%", "")) if w.tags.get("incline") not in ("up", "down", None) else None
        if pente is not None and abs(pente) > 10:
            f_pl *= 0.7
        mw, mh, mwi = nombre(w.tags.get("maxweight")), nombre(w.tags.get("maxheight")), nombre(w.tags.get("maxwidth"))
        pl_interdit = (mw is not None and mw < 19) or (mh is not None and mh < 3.5) or (mwi is not None and mwi < 2.55) \
            or w.tags.get("hgv") == "no"
        code = TYPES.index(hw)
        for a, b in zip(noeuds, noeuds[1:]):
            ia, ib = self.idx(a), self.idx(b)
            if inverse:
                ia, ib = ib, ia
            d = 2 * 6371000 * math.asin(math.sqrt(math.sin(math.radians(b.lat - a.lat) / 2) ** 2 + math.cos(math.radians(a.lat))
                                                  * math.cos(math.radians(b.lat)) * math.sin(math.radians(b.lon - a.lon) / 2) ** 2))
            self.seg.append((ia, ib, d, code, 1 if (unique or inverse) else 0, f_vl, f_pl, pl_interdit, non_revetue))


def main(ban, fichiers):
    t0 = time.time()
    WEB.mkdir(parents=True, exist_ok=True)
    L = Lecteur()
    for f in fichiers:
        L.apply_file(f, locations=True, idx="flex_mem")
        print(f"lu {f} ({time.time() - t0:.0f} s)")
    n = len(L.lon)
    lon, lat = np.array(L.lon), np.array(L.lat)
    S = np.array([s[:4] for s in L.seg], dtype=np.float64)
    a, b, longueur, typ = S[:, 0].astype(np.int64), S[:, 1].astype(np.int64), S[:, 2], S[:, 3].astype(int)
    sens_unique = np.array([s[4] for s in L.seg], bool)
    f_vl = np.array([s[5] for s in L.seg]); f_pl = np.array([s[6] for s in L.seg])
    pl_int = np.array([s[7] for s in L.seg], bool); nonrev = np.array([s[8] for s in L.seg], bool)
    v_vl = np.array([VITESSES[t][0] for t in TYPES])[typ] / 3.6 * f_vl
    v_pl = np.array([VITESSES[t][1] for t in TYPES])[typ] / 3.6 * f_pl
    t_vl, t_pl = longueur / v_vl, longueur / v_pl

    # Pénalités de nœud (indexées en local).
    inv = {v: k for k, v in L.ids.items()}
    pen_vl = np.zeros(n); pen_pl = np.zeros(n); genre = {}
    for osm_id, (pv, pp, g) in L.tags_noeud.items():
        i = L.ids.get(osm_id)
        if i is None:
            continue
        pen_vl[i] = np.inf if pv is None else pv
        pen_pl[i] = np.inf if pp is None else pp
        genre[i] = g

    # --- Nœuds à garder : carrefours, centres, accès des adresses ----------------------
    contour = unary_union([shapely.geometry.shape(f["geometry"]) for f in
                           json.load(open(PROPRE / "communes_70_contours.geojson"))["features"]]).buffer(0.08).simplify(0.002)
    shapely.prepare(contour)
    dans = shapely.contains_xy(contour, lon, lat)
    m = dans[a] & dans[b]
    a, b, longueur, t_vl, t_pl, sens_unique, pl_int, nonrev = a[m], b[m], longueur[m], t_vl[m], t_pl[m], sens_unique[m], pl_int[m], nonrev[m]
    voisins = {}
    for x, y in zip(a.tolist(), b.tolist()):
        voisins.setdefault(x, set()).add(y); voisins.setdefault(y, set()).add(x)
    utiles = np.array(sorted(voisins))
    arbre = cKDTree(projeter(lon[utiles], lat[utiles]))

    lignes = list(csv.DictReader(io.TextIOWrapper(gzip.open(ban), encoding="utf-8"), delimiter=";"))
    alon = np.array([float(x["lon"]) for x in lignes]); alat = np.array([float(x["lat"]) for x in lignes])
    d_adr, i_adr = arbre.query(projeter(alon, alat))
    noeud_adr = utiles[i_adr]
    centres_web = json.load(open(RACINE / "web" / "public" / "donnees" / "centres.json"))
    nos = [(k, c) for k, c in enumerate(centres_web) if c["type"] in ("CIP", "CI", "CPI")]
    d_c, i_c = arbre.query(projeter(np.array([c["lon"] for _, c in nos]), np.array([c["lat"] for _, c in nos])))
    noeud_c = utiles[i_c]

    force = set(noeud_adr.tolist()) | set(noeud_c.tolist())
    garde = {x for x, v in voisins.items() if len(v) != 2} | force
    print(f"nœuds gardés : {len(garde)} sur {len(voisins)} ({time.time() - t0:.0f} s)")

    # Segments indexés par paire orientée pour parcourir les chaînes.
    seg = {}
    for k in range(len(a)):
        x, y = int(a[k]), int(b[k])
        info = (t_vl[k], t_pl[k], pl_int[k], nonrev[k], longueur[k])
        seg[(x, y)] = info
        if not sens_unique[k]:
            seg.setdefault((y, x), info)

    # --- Contraction : de chaque nœud gardé, suivre chaque voisin jusqu'au nœud gardé suivant -
    pos = {x: i for i, x in enumerate(sorted(garde))}
    aretes = []
    points = []
    for s in sorted(garde):
        for v in voisins[s]:
            chemin = [s, v]
            prec, cour = s, v
            while cour not in garde:
                suiv = next(iter(voisins[cour] - {prec}), None)
                if suiv is None:
                    break
                prec, cour = cour, suiv
                chemin.append(cour)
                if cour == s:
                    break
            if chemin[-1] not in garde:
                continue
            # Sens s -> fin : cumuler temps et contraintes ; interdit si un segment manque dans ce sens.
            tv = tp = tpl = 0.0
            plat = feux = ral = barr = gue = 0
            restr = False
            nonrev_m = 0.0
            ok = True
            for x, y in zip(chemin, chemin[1:]):
                info = seg.get((x, y))
                if info is None:
                    ok = False; break
                sv, sp, pi, nr, lg = info
                tv += sv; tpl += sp
                tp = np.inf if (pi or tp == np.inf) else tp + sp
                restr |= bool(pi)
                if nr:
                    nonrev_m += lg
                if True:  # pénalité du nœud d'arrivée de chaque segment (le nœud de départ est compté par le segment précédent)
                    g = genre.get(y)
                    if g:
                        tv += pen_vl[y]; tpl += 0 if pen_pl[y] == np.inf else pen_pl[y]
                        tp = np.inf if pen_pl[y] == np.inf or tp == np.inf else tp + pen_pl[y]
                        if pen_pl[y] == np.inf and pen_vl[y] != np.inf:
                            restr = True
                        if g.startswith("railway"): plat += 1
                        elif g == "highway=traffic_signals": feux += 1
                        elif g == "traffic_calming": ral += 1
                        elif g == "ford=yes": gue += 1
                        elif g.startswith("barrier"): barr += 1
            if not ok or chemin[0] == chemin[-1]:
                continue
            q = lambda t: INTERDIT if not np.isfinite(t) or t >= INTERDIT else int(round(t))
            geom = chemin if len(chemin) <= 6 else [chemin[0]] + chemin[1:-1:2] + [chemin[-1]]
            aretes.append((pos[chemin[0]], pos[chemin[-1]], q(tv), q(tp), q(tpl), min(plat, 255), min(feux, 255),
                           min(ral, 255), min(barr, 255), min(gue, 255), int(restr), min(int(nonrev_m), 65535), len(points)))
            points.extend(geom)
    print(f"{len(aretes)} arêtes orientées, {len(points)} points de géométrie ({time.time() - t0:.0f} s)")

    ordre = sorted(garde)
    E = np.array(aretes, dtype=np.int64)
    with open(WEB / "graphe.bin", "wb") as f:
        f.write(struct.pack("<3I", len(ordre), len(aretes), len(points)))
        f.write(np.column_stack([lon[ordre], lat[ordre]]).astype(np.float32).tobytes())
        f.write(E[:, 0].astype(np.int32).tobytes()); f.write(E[:, 1].astype(np.int32).tobytes())
        for j in (2, 3, 4):
            f.write(E[:, j].astype(np.uint16).tobytes())
        for j in (5, 6, 7, 8, 9, 10):
            f.write(E[:, j].astype(np.uint8).tobytes())
        f.write(E[:, 11].astype(np.uint16).tobytes())
        f.write(E[:, 12].astype(np.uint32).tobytes())
        f.write(np.column_stack([lon[points], lat[points]]).astype(np.float32).tobytes())
    with open(WEB / "acces.bin", "wb") as f:
        f.write(np.array([pos[int(x)] for x in noeud_adr], np.int32).tobytes())
        f.write(np.round(d_adr / (VITESSE_ACCES_KMH / 3.6)).clip(0, 65534).astype(np.uint16).tobytes())
    json.dump({str(k): {"noeud": pos[int(nd)], "acces_s": round(float(d) / (VITESSE_ACCES_KMH / 3.6))}
               for (k, _), nd, d in zip(nos, noeud_c, d_c)}, open(WEB / "centres.json", "w"))
    # --- Routes à dessiner pour la tache d'huile : tronçons de carrefour à carrefour (et centres),
    # dans la Haute-Saône élargie de 2 km, avec les numéros de nœuds du graphe de simulation.
    zone = unary_union([shapely.geometry.shape(f["geometry"]) for f in
                        json.load(open(PROPRE / "communes_70_contours.geojson"))["features"]]).buffer(0.025).simplify(0.002)
    shapely.prepare(zone)
    bouts = ({x for x, v in voisins.items() if len(v) != 2} | set(noeud_c.tolist())) & garde
    vus, features = set(), []
    for s0 in sorted(bouts):
        if not shapely.contains_xy(zone, lon[s0], lat[s0]):
            continue
        for v in voisins[s0]:
            if (s0, v) in vus:
                continue
            chemin = [s0, v]; vus.add((s0, v)); vus.add((v, s0))
            prec, cour = s0, v
            while cour not in bouts:
                suiv = next(iter(voisins[cour] - {prec}), None)
                if suiv is None:
                    break
                vus.add((cour, suiv)); vus.add((suiv, cour))
                prec, cour = cour, suiv
                chemin.append(cour)
            if cour not in garde or chemin[0] == chemin[-1]:
                continue
            geom = chemin if len(chemin) <= 6 else [chemin[0]] + chemin[1:-1:3] + [chemin[-1]]
            features.append({"type": "Feature", "id": len(features), "properties": {"a": pos[chemin[0]], "b": pos[cour]},
                             "geometry": {"type": "LineString", "coordinates": [[round(float(lon[i]), 5), round(float(lat[i]), 5)] for i in geom]}})
    (WEB / "routes.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
    print(f"routes dessinées : {len(features)} tronçons")

    stats = {"noeuds": len(ordre), "aretes": len(aretes), "points": len(points),
             "aretes_restriction_pl": int(E[:, 10].sum()), "aretes_interdites_pl": int((E[:, 3] == INTERDIT).sum()),
             "passages_a_niveau": int(E[:, 5].sum()), "feux": int(E[:, 6].sum()), "barrieres": int(E[:, 8].sum())}
    json.dump(stats, open(WEB / "meta.json", "w"), ensure_ascii=False)
    print(stats, f"{time.time() - t0:.0f} s")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:])
