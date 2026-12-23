"""Départ depuis un centre : temps depuis l'appel jusqu'à chaque adresse, et routes qui s'allument
au fil des minutes (« tache d'huile »).

Pour chacun des 88 centres actifs, un plus court chemin sur tout le réseau routier (même graphe
et mêmes vitesses que matrices.py) donne :
  - le temps de route vers chacune des 130 687 adresses de la Base Adresse Nationale (BAN) ;
  - le temps de route vers chaque carrefour, pour colorier les routes.

Sorties (web/public/donnees/departs/) :
  - routes.geojson : tronçons de route de la Haute-Saône (d'un carrefour à l'autre), avec
    l'index de leurs deux carrefours ;
  - adresses.bin   : Float32 lon, lat de chaque adresse (même ordre que adresses.json) ;
  - adresses.json  : libellés (numéro, voie, commune) ;
  - <centre>_<profil>.bin : Uint16 secondes vers chaque adresse, puis vers chaque carrefour
    (65535 = plus de 60 min) ;
  - meilleurs_<mission>.bin : pour chaque adresse, les 3 centres les plus rapides (index, secondes)
    parmi ceux que la mission engage (VSAV, FPT en poids lourd, ou tous pour le premier secours).

Usage : .venv/bin/python calcul/routes_et_adresses.py donnees/brut/telechargements/ban/adresses-70.csv.gz
"""
import csv
import gzip
import io
import json
import sys
import time

import numpy as np
import shapely
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from shapely.ops import unary_union

from commun import PROPRE, RACINE, SORTIE, lire_csv, normaliser
from matrices import NON_ATTEINT, VITESSE_ACCES_KMH, VITESSES, projeter

WEB = RACINE / "web" / "public" / "donnees" / "departs"
LIMITE_S = 3600


def main(chemin_ban):
    t0 = time.time()
    WEB.mkdir(parents=True, exist_ok=True)
    # Charger tout en mémoire une fois : r["lon"] sur un fichier .npz relit et décompresse le
    # tableau à chaque accès (piège : des centaines de milliers d'accès dans les boucles).
    r = dict(np.load(SORTIE / "reseau.npz"))
    types = list(r["types"])
    n = len(r["lon"])

    # Plus grande composante fortement connexe (comme matrices.py).
    un = csr_matrix((np.ones(len(r["de"])), (r["de"], r["vers"])), shape=(n, n))
    _, etiquette = connected_components(un, directed=True, connection="strong")
    garde = etiquette == np.bincount(etiquette).argmax()

    # Zone dessinée : la Haute-Saône élargie de 2 km (les routes au-delà n'aident pas à lire la carte).
    contour = unary_union([shapely.geometry.shape(f["geometry"]) for f in
                           json.load(open(PROPRE / "communes_70_contours.geojson"))["features"]]).buffer(0.025)
    # Contour simplifié et « préparé » : sans cela, le test sur 1,3 million de points dure plus de 10 minutes.
    contour = contour.simplify(0.002)
    shapely.prepare(contour)
    dans = shapely.contains_xy(contour, r["lon"], r["lat"]) & garde
    print(f"nœuds dans la zone : {dans.sum()} ({time.time() - t0:.0f} s)")

    # --- Tronçons de carrefour à carrefour (graphe non orienté) -------------------------
    a, b = r["de"], r["vers"]
    m = dans[a] & dans[b]
    paires = np.unique(np.sort(np.column_stack([a[m], b[m]]), axis=1), axis=0)
    voisins = [[] for _ in range(n)]
    for x, y in paires.tolist():
        voisins[x].append(y); voisins[y].append(x)
    degre = np.array([len(v) for v in voisins])
    carrefour = (degre != 2) & (degre > 0)
    vus = set()
    troncons = []
    for s in np.flatnonzero(carrefour):
        for v in voisins[s]:
            if (s, v) in vus:
                continue
            chemin = [s, v]
            vus.add((s, v)); vus.add((v, s))
            prec, cour = s, v
            while not carrefour[cour]:
                suiv = voisins[cour][0] if voisins[cour][0] != prec else voisins[cour][1]
                vus.add((cour, suiv)); vus.add((suiv, cour))
                prec, cour = cour, suiv
                chemin.append(cour)
                if cour == s:
                    break
            troncons.append(chemin)
    noeuds_bouts = np.unique([c[0] for c in troncons] + [c[-1] for c in troncons])
    pos_bout = {int(x): i for i, x in enumerate(noeuds_bouts)}
    features = []
    for k, c in enumerate(troncons):
        coords = [[round(float(r["lon"][i]), 5), round(float(r["lat"][i]), 5)] for i in c]
        # Simplification légère : on garde 1 point sur 3 au milieu des longs tronçons.
        if len(coords) > 6:
            coords = [coords[0]] + coords[1:-1:3] + [coords[-1]]
        features.append({"type": "Feature", "id": k, "properties": {"a": pos_bout[int(c[0])], "b": pos_bout[int(c[-1])]},
                         "geometry": {"type": "LineString", "coordinates": coords}})
    (WEB / "routes.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": features}, separators=(",", ":")))
    print(f"{len(troncons)} tronçons, {len(noeuds_bouts)} carrefours ({time.time() - t0:.0f} s)")

    # --- Adresses BAN --------------------------------------------------------------------
    lignes = list(csv.DictReader(io.TextIOWrapper(gzip.open(chemin_ban), encoding="utf-8"), delimiter=";"))
    lon = np.array([float(x["lon"]) for x in lignes]); lat = np.array([float(x["lat"]) for x in lignes])
    (WEB / "adresses.bin").write_bytes(np.column_stack([lon, lat]).astype(np.float32).tobytes())
    (WEB / "adresses.json").write_text(json.dumps(
        [[f"{x['numero']}{x['rep']}".strip() if x["numero"] != "99999" else "", x["nom_voie"], x["nom_commune"]] for x in lignes],
        ensure_ascii=False, separators=(",", ":")))
    idx_garde = np.flatnonzero(garde)
    arbre = cKDTree(projeter(r["lon"][idx_garde], r["lat"][idx_garde]))
    d, i = arbre.query(projeter(lon, lat))
    noeud_adr = idx_garde[i]
    acces_adr = d / (VITESSE_ACCES_KMH / 3.6)

    # --- Centres -------------------------------------------------------------------------
    departs = [x for x in lire_csv(SORTIE / "points_depart.csv") if x["type"] in ("CIP", "CI", "CPI")]
    centres_web = json.load(open(RACINE / "web" / "public" / "donnees" / "centres.json"))
    index_web = {c["id"]: k for k, c in enumerate(centres_web)}
    d_c, i_c = arbre.query(projeter(np.array([float(x["lon"]) for x in departs]), np.array([float(x["lat"]) for x in departs])))
    noeud_c = idx_garde[i_c]
    acces_c = d_c / (VITESSE_ACCES_KMH / 3.6)

    # Les 3 centres les plus rapides par adresse, pour chaque mission (même règle que la carte) :
    # secours à personne = centres avec VSAV (CIP, CI, 2 CPI dotés) en VL ; incendie = CIP et CI
    # en PL ; premier secours et opérations diverses = tous les centres en VL.
    cpi_vsav = {normaliser(x["centre"]) for x in lire_csv(PROPRE / "centres.csv") if x["ambulance_vsav_cpi"].startswith("oui")}
    hyp = json.load(open(RACINE / "calcul" / "hypotheses.json"))
    eligible = {
        "suap": ("vl", [x["type"] in ("CIP", "CI") or normaliser(x["nom"]) in cpi_vsav for x in departs]),
        "incendie": ("pl", [x["type"] in ("CIP", "CI") for x in departs]),
        "premier_secours": ("vl", [True for _ in departs]),
        "operations_diverses": ("vl", [True for _ in departs]),
        "feu_habitation": ("pl", [x["type"] in ("CIP", "CI") for x in departs]),
        "secours_routier": ("pl", [x["nom"] in hyp["missions"]["secours_routier"]["seulement"] for x in departs]),
    }
    top_id = {m: np.full((len(lignes), 3), NON_ATTEINT, dtype=np.uint16) for m in eligible}
    top_t = {m: np.full((len(lignes), 3), np.inf) for m in eligible}
    for k, nom in enumerate(("vl", "pl")):
        v = np.array([VITESSES[t][k] for t in types], dtype=np.float64) / 3.6
        g = csr_matrix((r["longueur"].astype(np.float64) / v[r["type"]], (r["de"], r["vers"])), shape=(n, n))
        for a0 in range(0, len(departs), 16):
            dist = dijkstra(g, directed=True, indices=noeud_c[a0:a0 + 16], limit=LIMITE_S)
            for j in range(dist.shape[0]):
                c = a0 + j
                t_adr = dist[j, noeud_adr] + acces_adr + acces_c[c]
                t_car = dist[j, noeuds_bouts] + acces_c[c]
                bloc = np.concatenate([t_adr, t_car])
                sortie = np.where(np.isfinite(bloc) & (bloc < LIMITE_S), np.round(bloc), NON_ATTEINT).astype(np.uint16)
                cle = index_web[departs[c]["id"]]
                (WEB / f"{cle}_{nom}.bin").write_bytes(sortie.tobytes())
                for mission, (profil, ok) in eligible.items():
                    if profil != nom or not ok[c]:
                        continue
                    tous = np.column_stack([top_t[mission], t_adr])
                    ids = np.column_stack([top_id[mission], np.full(len(lignes), cle, np.uint16)])
                    ordre = np.argsort(tous, axis=1)[:, :3]
                    top_t[mission] = np.take_along_axis(tous, ordre, axis=1)
                    top_id[mission] = np.take_along_axis(ids, ordre, axis=1)
            print(f"  {nom} : {min(a0 + 16, len(departs))}/{len(departs)} centres ({time.time() - t0:.0f} s)")
    for mission in eligible:
        meilleurs = np.empty((len(lignes), 3, 2), dtype=np.uint16)
        meilleurs[:, :, 0] = top_id[mission]
        t = top_t[mission]
        meilleurs[:, :, 1] = np.where(np.isfinite(t) & (t < LIMITE_S), np.round(t), NON_ATTEINT)
        (WEB / f"meilleurs_{mission}.bin").write_bytes(meilleurs.tobytes())
    json.dump({"adresses": len(lignes), "carrefours": int(len(noeuds_bouts)), "troncons": len(troncons),
               "source_adresses": "Base Adresse Nationale, adresses-70.csv.gz (adresse.data.gouv.fr)"},
              open(WEB / "meta.json", "w"), ensure_ascii=False)
    print(f"terminé en {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main(sys.argv[1])
