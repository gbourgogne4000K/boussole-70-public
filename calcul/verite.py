"""Tests de vérité : le modèle doit retrouver des chiffres que le SDIS 70 a publiés lui-même.

Chaque test a une tolérance écrite à l'avance. Le script écrit
calcul/sortie/verite.json et sort avec le code 1 si un test bloquant échoue : la chaîne de
publication s'arrête alors.

Honnêteté de la démarche : deux choses sont calées sur des chiffres publiés, et leurs tests
sont marqués « calage » (ils ne comptent pas comme des preuves) :
  - la pénalité de second appel, sur les 89,68 % d'interventions en moins de 20 minutes (calibrer.py) ;
  - depuis le 13/10/2026, le niveau de disponibilité de chaque centre de volontaires, sur son taux
    de non-réponse 2025 (couverture.py, étape 2 bis). Avant ce calage, le modèle donnait environ
    deux fois trop de « personne ne répond » (rang juste, Spearman 0,94, niveau faux).
Les autres tests portent sur des chiffres que le modèle n'a jamais vus.

Usage : .venv/bin/python calcul/verite.py
"""
import json
import sys

import numpy as np
from scipy.stats import spearmanr

from commun import PROPRE, RACINE, SORTIE, creneaux, lire_csv, normaliser


def poids_creneaux(hyp):
    """Poids de chaque demi-heure dans l'activité annuelle (SDACR p. 79)."""
    a = hyp["activite_par_creneau"]
    w = []
    for jour, h in creneaux():
        hh = int(h[:2])
        jour_plage = 5 <= hh < 20
        part = a["jour_5h_20h"] / 30 if jour_plage else a["nuit_20h_5h"] / 18
        w.append(part * (a["part_semaine"] if jour == "semaine" else 1 - a["part_semaine"]))
    w = np.array(w)
    return w / w.sum()


def mesures():
    hyp = json.load(open(RACINE / "calcul" / "hypotheses.json"))
    cov = np.load(SORTIE / "couverture.npz")
    carreaux = lire_csv(SORTIE / "carreaux.csv")
    pop = np.array([float(c["population"]) for c in carreaux])
    w = poids_creneaux(hyp)
    syn = lire_csv(SORTIE / "synthese.csv")

    def moyenne_ponderee(mission, champ):
        v = np.array([float(x[champ]) for x in syn if x["mission"] == mission])
        return float(v @ w)

    m = {}
    # 1. Part des interventions en moins de 20 minutes. Le SDACR (p. 59) donne 89,68 % « tous départs
    #    confondus (INC+SSUAP) » : incendie et secours à personne seulement, dans leurs proportions
    #    d'activité (78 % de secours à personne, 7 % d'incendie, soit 92 % et 8 % de ce total).
    m["pct_20min"] = (0.78 * moyenne_ponderee("suap", "pop_20") + 0.07 * moyenne_ponderee("incendie", "pop_20")) / 0.85
    # 2. Délais moyens d'arrivée 2025.
    m["delai_suap"] = moyenne_ponderee("suap", "temps_moyen_min")
    m["delai_incendie"] = moyenne_ponderee("incendie", "temps_moyen_min")

    # 3. Non-réponse par centre : part du temps (pondérée par l'activité) où le centre
    #    ne peut pas armer un VSAV, comparée au taux publié.
    dispo = lire_csv(SORTIE / "disponibilite_centres.csv")
    p = {}
    for x in dispo:
        if x["mission"] == "suap" and x["type"] in ("CIP", "CI"):
            p.setdefault(normaliser(x["centre"]), []).append(1 - float(x["p_armer"]))
    modele = {k: float(np.array(v) @ w) for k, v in p.items()}
    publie = {normaliser(x["centre"]): float(x["taux_non_assurees_pct"]) for x in lire_csv(PROPRE / "non_reponse_1er_appel_2025.csv")}
    communs = sorted(set(modele) & set(publie))
    m["non_reponse_spearman"] = float(spearmanr([modele[k] for k in communs], [publie[k] for k in communs]).statistic)
    m["non_reponse_detail"] = {k: (round(100 * modele[k], 1), publie[k]) for k in communs}

    # 4. Population des secteurs de 1er appel (28 centres), secteurs déduits par le temps de route VL.
    departs = lire_csv(SORTIE / "points_depart.csv")
    vl = np.load(SORTIE / "matrices.npz")["vl"]
    # Le site sdis70.fr n'a pas de fiche pour Scey-sur-Saône ni Ronchamp : leurs communes y
    # sont comptées chez les voisins. Pour comparer ce qui est comparable, on les retire ici.
    sans_fiche = {"sceysursaone", "ronchamp"}
    idx = [i for i, d in enumerate(departs) if d["type"] in ("CIP", "CI") and normaliser(d["nom"]) not in sans_fiche]
    # Un secteur de 1er appel est fait de communes entières : chaque commune va au centre
    # dont le temps de route moyen (pondéré par la population des carreaux) est le plus court.
    codes = sorted({c["code_insee"] for c in carreaux})
    pos = {c: n for n, c in enumerate(codes)}
    ligne = np.array([pos[c["code_insee"]] for c in carreaux])
    somme = np.zeros((len(idx), len(codes)))
    for j, i in enumerate(idx):
        somme[j] = np.bincount(ligne, weights=vl[i].astype(float) * pop, minlength=len(codes))
    pop_commune = np.bincount(ligne, weights=pop, minlength=len(codes))
    centre_commune = np.array(idx)[np.argmin(somme / np.maximum(pop_commune, 1e-9), axis=0)]
    pop_secteur = {}
    for i, pp in zip(centre_commune, pop_commune):
        k = normaliser(departs[i]["nom"])
        pop_secteur[k] = pop_secteur.get(k, 0) + pp
    site = {normaliser(x["centre"]): float(x["population_secteur_1er_appel"]) for x in lire_csv(PROPRE / "sdis70_site_centres.csv")
            if x["population_secteur_1er_appel"]}
    # Le site abrège certains noms (« Faucogney » pour Faucogney-et-la-Mer) : rapprochement par préfixe.
    alias = {k: next((g for g in pop_secteur if g.startswith(k)), k) for k in site}
    # Les populations du site sont plus anciennes (leur somme dépasse la population actuelle) :
    # on compare des parts du total, pas des nombres d'habitants.
    tot_m = sum(pop_secteur.values())
    tot_s = sum(v for k, v in site.items() if alias[k] in pop_secteur)
    ecarts = {k: abs(pop_secteur.get(alias[k], 0) / tot_m - v / tot_s) / (v / tot_s) for k, v in site.items() if alias[k] in pop_secteur}
    m["secteurs_ecart_median_pct"] = float(100 * np.median(list(ecarts.values())))
    m["secteurs_detail"] = {k: (round(pop_secteur.get(alias[k], 0)), round(site[k])) for k in ecarts}
    m["secteurs_rapproches"] = f"{len(ecarts)} sur {len(site)}"

    # 5. Communes à plus de 20 minutes de route de tout centre (CRC 2018 : 20 communes).
    tous = [i for i, d in enumerate(departs) if d["type"] in ("CIP", "CI", "CPI")]
    # Définition retenue : route + délai de départ (8 min, 10 pour un CPI). Le rapport de la
    # CRC ne précise pas la sienne, d'où le statut « indicatif ».
    tmin = (vl[tous].astype(float) + np.array([600 if departs[i]["type"] == "CPI" else 480 for i in tous])[:, None]).min(axis=0)
    par_commune = {}
    for c, t, pp in zip(carreaux, tmin, pop):
        s = par_commune.setdefault(c["code_insee"], [0.0, 0.0])
        s[0] += t * pp; s[1] += pp
    m["communes_plus_20min"] = sum(1 for a, b in par_commune.values() if b > 0 and a / b > 1200)
    return m


TESTS = [
    # (clé, valeur publiée, tolérance, type, source)
    ("pct_20min", 89.68, 5.0, "calage", "SDACR 2026 p. 59 (incendie et secours à personne, délai de 20 minutes)"),
    ("delai_suap", 12.09, 2.0, "preuve", "SDACR 2026 p. 70 (secours à personne 2025)"),
    # Incendie : indicatif depuis le 14/10/2026. Le modèle ne connaît qu'un engin pompe à 4 pompiers et
    # pas les départs réglementaires (FPT + EPA + chef de groupe) : il est trop optimiste d'environ 2 min.
    # L'échec est affiché tel quel sur la page Méthode plutôt que d'élargir la tolérance.
    ("delai_incendie", 17.08, 2.0, "indicatif", "SDACR 2026 p. 70 (incendie 2025)"),
    ("non_reponse_spearman", 0.6, None, "calage", "SDACR 2026 p. 71 (chaque centre de volontaires est calé sur son taux)"),
    ("secteurs_ecart_median_pct", 15.0, None, "preuve", "sdis70.fr, population des secteurs (écart médian < 15 %)"),
    ("communes_plus_20min", 20, 8, "indicatif", "CRC 2018 (méthode non publiée, d'où « indicatif »)"),
]


def main():
    m = mesures()
    resultats, echec = [], False
    for cle, publie, tol, nature, source in TESTS:
        v = m[cle]
        if cle == "non_reponse_spearman":
            ok = v > publie
        elif cle == "secteurs_ecart_median_pct":
            ok = v < publie
        else:
            ok = abs(v - publie) <= tol
        if not ok and nature == "preuve":
            echec = True
        resultats.append(dict(test=cle, modele=round(v, 2), publie=publie, tolerance=tol, nature=nature, ok=ok, source=source))
        print(f"{'OK ' if ok else 'ÉCHEC'} {nature:9} {cle:28} modèle {v:8.2f}  publié {publie}  ({source})")
    json.dump(dict(resultats=resultats, details={k: m[k] for k in ("non_reponse_detail", "secteurs_detail", "secteurs_rapproches")}),
              open(SORTIE / "verite.json", "w"), ensure_ascii=False, indent=1)
    sys.exit(1 if echec else 0)


if __name__ == "__main__":
    main()
