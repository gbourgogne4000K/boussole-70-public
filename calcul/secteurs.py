"""Quel centre doit couvrir quelle commune ? Secteurs de premier appel déduits.

Le découpage officiel commune par commune n'est pas publié ; sdis70.fr donne seulement, pour 26 des
28 centres du corps départemental, le nombre de communes et la population de leur secteur.
On déduit trois rattachements, parmi les 28 centres du corps départemental (CIP et CI : ce sont eux
qui ont un secteur de premier appel ; les CPI défendent leur commune et sont engagés en prompt secours) :

  1. « proximité »   : le centre au plus court temps de route (VL), moyenne pondérée par la
                       population des carreaux de la commune ;
  2. « délai réel »  : route + délai de départ du centre en semaine à 14 h (les centres de garde
                       partent en 2 min, les volontaires en 8) ; c'est l'heure la plus difficile ;
  3. « fiabilité »   : pour le centre retenu en 2, sa probabilité d'armer un VSAV en semaine à 14 h
                       (SDACR p. 75-77) ; en dessous de 50 %, un second centre est indiqué.
Pour chaque commune : le CPI de la commune s'il existe (sinon le plus proche), qui peut arriver
en premier en prompt secours.

Sorties :
  - analyses/secteurs-premier-appel-deduits.csv (une ligne par commune) ;
  - analyses/SECTEURS-DEDUITS.md (synthèse par centre, comparaison avec sdis70.fr, points d'attention) ;
  - web/public/donnees/secteurs.json (pour la carte).
Usage : .venv/bin/python calcul/secteurs.py
"""
import csv
import json
from collections import defaultdict
from datetime import date

import numpy as np

from commun import PROPRE, RACINE, SORTIE, lire_csv, normaliser

ANALYSES = RACINE / "analyses"
CRENEAU_14H_SEMAINE = 28  # index : semaine, 14:00


def main():
    ANALYSES.mkdir(exist_ok=True)
    departs = lire_csv(SORTIE / "points_depart.csv")
    carreaux = lire_csv(SORTIE / "carreaux.csv")
    vl = np.load(SORTIE / "matrices.npz")["vl"].astype(float)
    vl[vl == 65535] = np.inf
    cov = np.load(SORTIE / "couverture.npz")
    hyp = json.load(open(RACINE / "calcul" / "hypotheses.json"))
    communes = {c["code_insee"]: c for c in lire_csv(PROPRE / "communes_70.csv")}

    corps = [i for i, d in enumerate(departs) if d["type"] in ("CIP", "CI")]
    cpi = [i for i, d in enumerate(departs) if d["type"] == "CPI"]
    pop = np.array([float(c["population"]) for c in carreaux])

    # Délai de départ et probabilité d'armer (VSAV) à 14 h en semaine, tels que la carte les utilise.
    utiles = list(cov["suap_entree_utiles"])
    d14 = {int(u): float(cov["suap_entree_d"][CRENEAU_14H_SEMAINE, k]) for k, u in enumerate(utiles)}
    p14 = {int(u): float(cov["suap_entree_p"][CRENEAU_14H_SEMAINE, k]) for k, u in enumerate(utiles)}

    # Temps de route moyen (pondéré par la population) de chaque centre vers chaque commune.
    codes = sorted(communes)
    idx = defaultdict(list)
    for j, c in enumerate(carreaux):
        idx[c["code_insee"]].append(j)
    lignes = []
    for code in codes:
        js = idx.get(code)
        if js:
            w = pop[js] / max(pop[js].sum(), 1e-9)
            t_corps = (vl[np.ix_(corps, js)] * w).sum(axis=1)
            t_cpi = (vl[np.ix_(cpi, js)] * w).sum(axis=1)
            source_pos = "carreaux INSEE"
        else:
            # Commune sans carreau habité publié : on prend le carreau le plus proche de la mairie.
            m = communes[code]
            lon = np.array([float(c["lon"]) for c in carreaux]); lat = np.array([float(c["lat"]) for c in carreaux])
            j = int(np.argmin((lon - float(m["mairie_lon"])) ** 2 + (lat - float(m["mairie_lat"])) ** 2))
            t_corps, t_cpi = vl[corps, j], vl[cpi, j]
            source_pos = "carreau le plus proche de la mairie"
        o_prox = np.argsort(t_corps)
        reel = t_corps + np.array([d14[i] * 60 for i in corps])
        o_reel = np.argsort(reel)
        c1, c2 = corps[o_reel[0]], corps[o_reel[1]]
        prox = corps[o_prox[0]]
        cpi_commune = next((i for i in cpi if departs[i]["code_insee"] == code), None)
        cpi_proche = cpi[int(np.argmin(t_cpi))]
        lignes.append({
            "code_insee": code, "commune": communes[code]["nom"], "population": int(communes[code]["population"]),
            "centre_proximite": departs[prox]["nom"], "route_proximite_min": round(t_corps[o_prox[0]] / 60, 1),
            "centre_delai_reel_14h": departs[c1]["nom"], "arrivee_14h_min": round(reel[o_reel[0]] / 60, 1),
            "dispo_vsav_14h_pct": round(100 * p14.get(c1, 0)),
            "second_centre_14h": departs[c2]["nom"], "arrivee_second_min": round(reel[o_reel[1]] / 60, 1),
            "cpi_de_la_commune": departs[cpi_commune]["nom"] if cpi_commune is not None else "",
            "cpi_le_plus_proche": departs[cpi_proche]["nom"], "route_cpi_min": round(float(t_cpi.min()) / 60, 1),
            "difference_proximite_delai": "oui" if prox != c1 else "",
            "attention_14h": "centre peu disponible à 14 h : prévoir le second" if p14.get(c1, 0) < 0.5 else "",
            "position": source_pos,
        })

    with open(ANALYSES / "secteurs-premier-appel-deduits.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(lignes[0]))
        w.writeheader(); w.writerows(lignes)

    # --- Synthèse par centre et comparaison avec sdis70.fr --------------------------------
    site = {normaliser(x["centre"]): x for x in lire_csv(PROPRE / "sdis70_site_centres.csv")}
    noms_corps = sorted({departs[i]["nom"] for i in corps})
    def du_site(nom):
        k = normaliser(nom)
        return site.get(k) or next((v for s, v in site.items() if k.startswith(s)), None)
    par_centre = []
    for nom in noms_corps:
        prox = [l for l in lignes if l["centre_proximite"] == nom]
        reel = [l for l in lignes if l["centre_delai_reel_14h"] == nom]
        s = du_site(nom)
        par_centre.append({"centre": nom, "n_prox": len(prox), "n_reel": len(reel),
                           "pop_reel": sum(l["population"] for l in reel),
                           "n_site": int(s["communes_1er_appel"]) if s and s["communes_1er_appel"] else None,
                           "pop_site": int(s["population_secteur_1er_appel"]) if s and s["population_secteur_1er_appel"] else None,
                           "dispo": round(100 * p14.get(next(i for i in corps if departs[i]["nom"] == nom), 0))})

    differents = [l for l in lignes if l["difference_proximite_delai"]]
    fragiles = [l for l in lignes if l["attention_14h"]]
    lents = sorted(lignes, key=lambda l: -l["arrivee_14h_min"])[:15]
    fmt = lambda v: f"{v:,}".replace(",", " ") if isinstance(v, int) else (str(v).replace(".", ",") if v is not None else "non publié")
    md = [f"# Quel centre doit couvrir quelle commune ? Secteurs de premier appel déduits", "",
          f"Calcul du {date.today().strftime('%d/%m/%Y')}, sur données publiques (`calcul/secteurs.py`). Liste complète des 536 communes : "
          "[secteurs-premier-appel-deduits.csv](secteurs-premier-appel-deduits.csv).", "",
          "## Ce qu'il faut savoir", "",
          "- **Le découpage officiel n'est pas publié.** sdis70.fr ne donne, pour 26 des 28 centres, que le nombre de communes et la "
          "population de leur secteur. Ce document est donc une **proposition déduite** des temps de trajet, à comparer au découpage réel du SDIS.",
          "- **Seuls les 28 centres du corps départemental** (5 centres principaux et 23 centres de volontaires) ont un secteur. Les CPI "
          "défendent leur commune et partent en prompt secours ; ils sont indiqués à part pour chaque commune.",
          "- **Deux façons de rattacher une commune** :",
          "  - par **proximité** : le centre au plus court temps de route ;",
          "  - par **délai réel en semaine à 14 h** : route + délai de départ (2 min pour une équipe de garde, 8 min pour des volontaires d'astreinte). "
          "C'est l'heure la plus difficile pour les volontaires.",
          f"- **Résultat** : les deux méthodes donnent le même centre pour {536 - len(differents)} communes sur 536. Les {len(differents)} autres "
          "sont des communes où un centre de professionnels plus lointain arrive avant le centre de volontaires le plus proche.",
          f"- **{len(fragiles)} communes** ont pour centre le plus rapide un centre qui, en semaine à 14 h, a moins d'une chance sur deux "
          "d'avoir un équipage de VSAV (SDACR p. 75-77). Pour elles, le second centre compte autant que le premier.", "",
          "## Par centre", "",
          "| Centre | Communes (délai réel) | Communes (sdis70.fr) | Habitants (délai réel) | VSAV dispo à 14 h |",
          "|---|---|---|---|---|"]
    for c in sorted(par_centre, key=lambda x: x["centre"]):
        md.append(f"| {c['centre']} | {c['n_reel']} (proximité : {c['n_prox']}) | {fmt(c['n_site'])} | {fmt(c['pop_reel'])} | {c['dispo']} % |")
    md += ["", "Lecture : un écart avec sdis70.fr signale soit un découpage historique (limites de canton, routes non prises "
           "en compte), soit un rattachement à revoir. Les populations du site sont plus anciennes (leur somme dépasse la population actuelle).", "",
           "## Les 15 communes les plus longues à atteindre (semaine 14 h, si le centre a l'équipage)", "",
           "| Commune | Centre le plus rapide | Arrivée après l'alerte | Second centre | CPI de la commune |", "|---|---|---|---|---|"]
    for l in lents:
        md.append(f"| {l['commune']} | {l['centre_delai_reel_14h']} | {fmt(l['arrivee_14h_min'])} min | {l['second_centre_14h']} ({fmt(l['arrivee_second_min'])} min) | {l['cpi_de_la_commune'] or 'aucun'} |")
    md += ["", "## Communes où le centre le plus rapide n'est pas le plus proche", "",
           "| Commune | Le plus proche | Le plus rapide à 14 h | Arrivée |", "|---|---|---|---|"]
    for l in sorted(differents, key=lambda l: l["commune"])[:60]:
        md.append(f"| {l['commune']} | {l['centre_proximite']} | {l['centre_delai_reel_14h']} | {fmt(l['arrivee_14h_min'])} min |")
    if len(differents) > 60:
        md.append(f"\n... et {len(differents) - 60} autres dans le fichier CSV.")
    md += ["", "## Limites", "",
           "- Temps de route : modèle OpenStreetMap (écran Méthode de la carte), pas encore calé sur les temps réels du SDIS.",
           "- Délais de départ : hypothèses publiques (2 / 8 min), à remplacer par les délais mesurés de chaque centre.",
           "- Le rattachement réel tient aussi compte de l'entraide avec les départements voisins, non traitée ici.",
           "- Secteurs déduits commune entière : une commune étendue peut être mieux servie en partie par un autre centre."]
    (ANALYSES / "SECTEURS-DEDUITS.md").write_text("\n".join(md) + "\n", encoding="utf-8")

    centres_web = json.load(open(RACINE / "web" / "public" / "donnees" / "centres.json"))
    index_web = {c["nom"]: k for k, c in enumerate(centres_web)}
    json.dump({l["code_insee"]: {"proximite": index_web[l["centre_proximite"]], "reel": index_web[l["centre_delai_reel_14h"]],
                                 "second": index_web[l["second_centre_14h"]], "arrivee": l["arrivee_14h_min"], "dispo": l["dispo_vsav_14h_pct"]}
               for l in lignes}, open(RACINE / "web" / "public" / "donnees" / "secteurs.json", "w"))
    # Contours des secteurs (communes fusionnées) et position de l'étiquette, pour la carte.
    from shapely.geometry import mapping, shape
    from shapely.ops import unary_union
    geo = {f["properties"]["code"]: shape(f["geometry"]) for f in json.load(open(PROPRE / "communes_70_contours.geojson"))["features"]}
    # Secteurs officiels : 1er appel en secours à personne du plan de déploiement (RO 2024, annexe 4,
    # calcul/plan_officiel.py) ; un centre d'un autre département garde son nom lu, ex. « ROUGEMONT (25) ».
    officiel = {x["code_insee"]: x["appel1_sap"] or x["appel1_sap_lu"] for x in lire_csv(PROPRE / "plan_deploiement_officiel.csv")}
    rattachements = {"reel": {l["code_insee"]: l["centre_delai_reel_14h"] for l in lignes},
                     "proximite": {l["code_insee"]: l["centre_proximite"] for l in lignes},
                     "officiel": {k: v for k, v in officiel.items() if v}}
    for cle, par_commune in rattachements.items():
        groupes = defaultdict(list)
        for insee, nom in par_commune.items():
            if insee in geo:
                groupes[nom].append(geo[insee])
        feats = []
        for nom, gs in groupes.items():
            poly = unary_union(gs).simplify(0.0008, preserve_topology=True)
            pt = poly.representative_point()
            feats.append({"type": "Feature", "properties": {"nom": nom, "communes": len(gs)}, "geometry": mapping(poly)})
            feats.append({"type": "Feature", "properties": {"nom": f"{nom} ({len(gs)})", "etiquette": True}, "geometry": mapping(pt)})
        (RACINE / "web" / "public" / "donnees" / f"secteurs_{cle}.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}))

    print(f"{len(lignes)} communes ; {len(differents)} différences proximité / délai ; {len(fragiles)} centres peu disponibles à 14 h")


if __name__ == "__main__":
    main()
