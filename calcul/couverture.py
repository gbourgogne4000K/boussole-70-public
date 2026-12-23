"""Modèle de couverture : probabilité qu'un carreau habité soit atteint par un premier engin
en moins de 10, 15 ou 20 minutes, pour chaque demi-heure de la semaine et chaque mission.

Méthode :
  1. temps d'arrivée d'un centre = délai de départ (selon l'heure et le type de centre)
     + temps de route (matrices.npz) ;
  2. probabilité que le centre puisse armer l'engin (au moins n pompiers disponibles) :
     loi binomiale négative qui reproduit les deux chiffres du SDACR pour ce centre et cette
     demi-heure (effectif moyen disponible, part du temps à zéro). Pour les CPI, sans chiffre
     par centre, loi de Poisson sur l'hypothèse « une quarantaine disponibles par jour » ;
  1 bis. chaîne d'alerte : le premier appelé est le centre de 1er appel du plan de déploiement
     officiel (RO 2024, annexe 4) pour la commune du carreau et la mission ; à défaut (commune
     illisible, centre d'un autre département), le plus rapide des CI et CIP ;
  2 bis. calage des centres de volontaires (CI) sur leur taux réel de non-réponse 2025
     (SDACR p. 71) : la loi ci-dessus, tirée de l'effectif *inscrit* comme disponible, donne
     environ deux fois trop de « personne ne répond » (des volontaires non inscrits répondent
     au bip). On garde la forme heure par heure du SDACR et on décale seulement son niveau
     (décalage logistique propre à chaque centre), pour retrouver le taux publié ;
  3. centres supposés indépendants : P(atteint avant T) = 1 - produit des (1 - p_k) sur les
     centres qui arrivent avant T.

Sorties (calcul/sortie/) :
  - couverture.npz : pour chaque mission, p10/p15/p20 (créneau x carreau, en %, uint8)
                     et 'median' (minutes, 255 si plus de 45) ;
  - disponibilite_centres.csv : probabilité d'armer par centre, créneau, mission ;
  - synthese.csv : part de la population couverte par créneau et par mission.

Usage : .venv/bin/python -I calcul/couverture.py
"""
import csv
import json
import math
import re
import time

import numpy as np
from scipy.optimize import brentq
from scipy.sparse import csr_matrix
from scipy.stats import nbinom, poisson

from commun import PROPRE, RACINE, SORTIE, creneaux, lire_csv, normaliser
from verite import poids_creneaux

MINUTES = 46  # courbe de survie de 0 à 45 minutes


def p_au_moins(n, moyenne, p_zero):
    """Probabilité d'avoir au moins n pompiers disponibles, sachant la moyenne et P(0).

    Loi binomiale négative de paramètres (r, q) telle que moyenne = r(1-q)/q et P(0) = q^r.
    Si les données ont moins de zéros qu'une loi de Poisson de même moyenne (cas rare,
    effectif très stable), la binomiale négative ne peut pas les reproduire : on prend
    alors une Poisson, et on le signale dans la colonne 'loi'.
    """
    if moyenne <= 0 or p_zero >= 1:
        return 0.0, "nul"
    if p_zero <= 0:
        p_zero = 1e-4  # « 0,0 % » dans le SDACR : arrondi, pas une certitude
    if p_zero <= math.exp(-moyenne) + 1e-9:
        return float(poisson.sf(n - 1, moyenne)), "poisson"

    def ecart(log_r):
        r = math.exp(log_r)
        q = r / (r + moyenne)
        return r * math.log(q) - math.log(p_zero)

    log_r = brentq(ecart, -12, 12)
    r = math.exp(log_r)
    q = r / (r + moyenne)
    return float(nbinom.sf(n - 1, r, q)), "binomiale_negative"


def distribution(moyenne, p_zero, kmax=12):
    """P(au moins k pompiers disponibles) pour k = 1..kmax, même loi que p_au_moins().
    Sert au simulateur de départs : ce qui reste au centre quand un engin est parti."""
    return [p_au_moins(k, moyenne, p_zero)[0] for k in range(1, kmax + 1)]


def decaler(p, beta):
    """Décalage logistique : même forme heure par heure, niveau déplacé de beta."""
    p = np.clip(np.asarray(p, dtype=np.float64), 1e-6, 1 - 1e-6)
    return 1 / (1 + np.exp(-(np.log(p / (1 - p)) + beta)))


def calage_non_reponse(p_base, w, taux):
    """beta tel que la part du temps (pondérée par l'activité) sans équipage vaille le taux publié."""
    f = lambda b: float(w @ (1 - decaler(p_base, b))) - taux
    if f(-15) * f(15) > 0:
        return 0.0
    return brentq(f, -15, 15)


def voisin_retenu(nom):
    """Caserne d'un département voisin (OpenStreetMap) gardée comme renfort possible.

    On ne garde que les centres d'incendie et de secours nommés. On écarte les pompiers d'aéroport
    (SSLIA), les sites fermés (« Ancien »), les CPI voisins (ils ne partent pas hors de leur commune)
    et les casernes sans nom, dont on ne sait pas ce qu'elles sont (audit du 14/10/2026).
    """
    if re.search(r"SSLIA|ancien|premi[eè]re intervention|\bCPI\b|du Doubs$", nom, re.I):
        return False
    return bool(re.search(r"incendie et de secours|centre de secours|secours principal|\bCSP\b|\bCIS\b|pompiers? (de|du|d')", nom, re.I))


# Rôle de chaque centre dans la chaîne d'alerte (même codage que web/shared/scenario.ts) :
#   0 = centre d'intervention de volontaires (CI) : peut être premier appelé ;
#   3 = centre principal (CIP) : peut être premier appelé, et a une équipe de garde à certaines heures ;
#   1 = CPI : part en prompt secours EN MÊME TEMPS que le premier appelé, ne retarde personne ;
#   2 = caserne voisine : demandée par le CTA au département voisin, donc toujours en second appel.
ROLE = {"CI": 0, "CIP": 3, "CPI": 1, "VOISIN": 2}


def heure_min(h):
    hh, mm = h.split(":")
    return int(hh) * 60 + int(mm)


def main():
    t0 = time.time()
    hyp = json.load(open(RACINE / "calcul" / "hypotheses.json"))
    dd = {k: v["valeur"] for k, v in hyp["delai_depart_min"].items()}
    mat = np.load(SORTIE / "matrices.npz")
    departs = lire_csv(SORTIE / "points_depart.csv")
    carreaux = lire_csv(SORTIE / "carreaux.csv")
    pop = np.array([float(c["population"]) for c in carreaux])
    slots = creneaux()

    # --- Disponibilité publiée par le SDACR (28 centres) ------------------------------
    dispo, manquants = {}, []
    for x in lire_csv(PROPRE / "disponibilite_demi_heure.csv"):
        cle = (normaliser(x["centre"]), x["type_jour"], x["heure_debut"])
        if x["valeur"] == "":
            manquants.append((cle, x["indicateur"]))
            continue
        dispo.setdefault(cle, {})[x["indicateur"]] = float(x["valeur"])
    # Case illisible dans le PDF (ex. Combeaufontaine, 4 h en semaine) : moyenne des deux
    # demi-heures voisines, notée dans couverture_notes.json.
    for (centre, jour, h), ind in manquants:
        m = heure_min(h)
        voisins = [dispo.get((centre, jour, f"{(m + e) // 60 % 24:02d}:{(m + e) % 60:02d}"), {}).get(ind) for e in (-30, 30)]
        voisins = [v for v in voisins if v is not None]
        dispo.setdefault((centre, jour, h), {})[ind] = sum(voisins) / len(voisins)

    # --- CPI : moyenne disponible au prorata des effectifs 2026 ------------------------
    eff_cpi = {normaliser(x["centre"]): float(x["spv_2026"]) for x in lire_csv(PROPRE / "effectifs_spv_par_centre_2020_2026.csv")
               if x["type"] == "CPI" and x["spv_2026"].replace(".", "").isdigit()}
    cpi_vsav = {normaliser(x["centre"]) for x in lire_csv(PROPRE / "centres.csv") if x["ambulance_vsav_cpi"].startswith("oui")}
    cpi_actifs = [normaliser(d["nom"]) for d in departs if d["type"] == "CPI"]
    eff_moyen = np.mean(list(eff_cpi.values())) if eff_cpi else 10
    total_eff = sum(eff_cpi.get(k, eff_moyen) for k in cpi_actifs)
    moy_cpi = {k: hyp["cpi_disponibles_par_jour"]["valeur"] * eff_cpi.get(k, eff_moyen) / total_eff for k in cpi_actifs}
    cpi_sans_effectif = [k for k in cpi_actifs if k not in eff_cpi]

    # --- Plan de déploiement officiel : centre de 1er appel par commune et par colonne (sap, feu, div)
    index_nom = {d["nom"]: i for i, d in enumerate(departs) if d["type"] in ("CIP", "CI", "CPI")}
    plan = {x["code_insee"]: x for x in lire_csv(PROPRE / "plan_deploiement_officiel.csv")}
    insee_carreau = [c["code_insee"] for c in carreaux]

    garde = hyp["garde_professionnels"]
    penalite = hyp["penalite_second_appel_min"]["valeur"]

    def en_garde(nom, jour, h):
        regle = garde["Vesoul"] if normaliser(nom) == "vesoul" else garde["autres_cip"]
        return jour in regle["jours"] and heure_min(regle["debut"]) <= heure_min(h) < heure_min(regle["fin"])

    # --- Calage des CI sur leur non-réponse 2025 (SDACR p. 71), sur la base d'un VSAV à 3 ---
    w_act = poids_creneaux(hyp)
    publie_nr = {normaliser(x["centre"]): float(x["taux_non_assurees_pct"]) / 100
                 for x in lire_csv(PROPRE / "non_reponse_1er_appel_2025.csv")}
    n_vsav = hyp["missions"]["suap"]["effectif"]
    beta = {}
    for d in departs:
        k = normaliser(d["nom"])
        if d["type"] == "CI" and k in publie_nr:
            base = [p_au_moins(n_vsav, dispo[(k, j, h)]["effectif_moyen_disponible"], dispo[(k, j, h)]["pct_temps_effectif_nul"] / 100)[0]
                    for j, h in slots]
            beta[k] = calage_non_reponse(base, w_act, publie_nr[k])

    # --- Distribution des effectifs disponibles, par centre et créneau (simulateur de départs)
    distrib = {}
    for i, d in enumerate(departs):
        k = normaliser(d["nom"])
        if d["type"] in ("CIP", "CI"):
            distrib[i] = [decaler(distribution(dispo[(k, j, h)]["effectif_moyen_disponible"], dispo[(k, j, h)]["pct_temps_effectif_nul"] / 100),
                                  beta.get(k, 0.0)).tolist() for j, h in slots]
        elif d["type"] == "CPI":
            distrib[i] = [[float(poisson.sf(n - 1, moy_cpi[k])) for n in range(1, 13)] for _ in slots]
    json.dump({str(i): np.round(np.array(v), 5).tolist() for i, v in distrib.items()},
              open(SORTIE / "distribution_effectifs.json", "w"))

    # --- Pour chaque mission : vecteur (départ) de probabilité et de délai, par créneau --
    resultats, lignes_dispo, synthese = {}, [], []
    ids_utiles = {}
    for cle, mission in hyp["missions"].items():
        utiles = []
        for i, d in enumerate(departs):
            t = d["type"]
            k = normaliser(d["nom"])
            if t in ("CIP", "CI") and t in mission["centres"]:
                # Engin spécialisé (secours routier) : seuls les centres dotés.
                if "seulement" not in mission or d["nom"] in mission["seulement"]:
                    utiles.append(i)
            elif t == "CPI" and ("CPI" in mission["centres"] or ("CPI_VSAV" in mission["centres"] and k in cpi_vsav)):
                utiles.append(i)
            elif t == "VOISIN" and "VOISIN" in mission["centres"] and hyp["voisins"]["inclus"] and voisin_retenu(d["nom"]):
                utiles.append(i)
        utiles = np.array(utiles)
        ids_utiles[cle] = utiles
        role_u = np.array([ROLE[departs[i]["type"]] for i in utiles])
        # Premier appelé imposé par le plan, en position dans « utiles » (-1 : pas de plan utilisable).
        pos_u = {int(i): j for j, i in enumerate(utiles)}
        par_commune = {k: pos_u.get(index_nom.get(x[f"appel1_{mission['plan']}"], -1), -1) for k, x in plan.items()}
        premier_plan = np.array([par_commune.get(k, -1) for k in insee_carreau])
        route = mat[mission["profil"]][utiles].astype(np.float64)  # secondes
        route[route == 65535] = np.inf

        p_slot = np.zeros((len(slots), len(utiles)))
        d_slot = np.zeros((len(slots), len(utiles)))
        for s, (jour, h) in enumerate(slots):
            for j, i in enumerate(utiles):
                d = departs[i]
                k = normaliser(d["nom"])
                if d["type"] in ("CIP", "CI"):
                    x = dispo[(k, jour, h)]
                    p, loi = p_au_moins(mission["effectif"], x["effectif_moyen_disponible"], x["pct_temps_effectif_nul"] / 100)
                    if k in beta:
                        p, loi = float(decaler(p, beta[k])), loi + "_calee_non_reponse_2025"
                    delai = dd["garde_professionnels"] if d["type"] == "CIP" and en_garde(d["nom"], jour, h) else dd["astreinte_volontaires"]
                elif d["type"] == "CPI":
                    n = mission.get("effectif_cpi", mission["effectif"]) if "CPI" in mission["centres"] else mission["effectif"]
                    p, loi = float(poisson.sf(n - 1, moy_cpi[k])), "poisson_hypothese_cpi"
                    delai = dd["cpi"]
                else:
                    p, loi = hyp["voisins"]["probabilite_disponible"]["valeur"], "hypothese_voisin"
                    delai = dd["voisin"]
                p_slot[s, j], d_slot[s, j] = p, delai
                if d["type"] != "VOISIN":
                    lignes_dispo.append(dict(mission=cle, centre=d["nom"], type=d["type"], type_jour=jour, heure=h,
                                             p_armer=round(p, 4), delai_depart_min=delai, loi=loi))

        # Arrivée en minutes entières (arrondi supérieur), par configuration de délais.
        p10, p15, p20 = (np.zeros((len(slots), len(carreaux)), np.uint8) for _ in range(3))
        med = np.full((len(slots), len(carreaux)), 255, np.uint8)
        moy_temps = np.zeros(len(slots))
        cache = {}
        for s in range(len(slots)):
            cle_d = d_slot[s].tobytes()
            if cle_d not in cache:
                arr = np.ceil((route + d_slot[s][:, None] * 60) / 60)  # minutes
                # Chaîne d'alerte (SDACR 2026 p. 78, SIOP) :
                #  - le premier appelé est le centre de 1er appel du plan officiel ; à défaut, le plus
                #    rapide des centres du SDIS 70 qui peuvent l'être (CI, CIP) ;
                #  - s'il ne part pas, le CTA le constate puis engage en second appel les moyens les plus
                #    rapides, tous en même temps : ils arrivent avec la pénalité de second appel (calibrer.py) ;
                #  - si le premier appelé est un CIP avec son équipe de garde, son « échec » veut dire que
                #    l'engin est déjà dehors : le CTA le sait, le second appel part sans délai ;
                #  - les CPI partent en prompt secours avec le premier appelé : jamais de pénalité ;
                #  - les casernes voisines sont toujours en second appel : toujours la pénalité.
                eligible = (role_u == 0) | (role_u == 3)
                arr_elig = np.where(eligible[:, None], arr, np.inf)
                colonnes = np.arange(arr.shape[1])
                premier = np.argmin(arr_elig, axis=0)
                # Imposé seulement à moins de 45 min de route : au-delà, le navigateur ne connaît pas
                # le centre (candidats_<profil>.bin), et le plus rapide prend la place.
                impose = (premier_plan >= 0) & (route[np.maximum(premier_plan, 0), colonnes] <= 45 * 60)
                premier = np.where(impose, premier_plan, premier)
                arr_elig[premier[impose], colonnes[impose]] = arr[premier[impose], colonnes[impose]]
                a_un_premier = np.isfinite(arr_elig[premier, colonnes])
                premier_en_garde = a_un_premier & (role_u[premier] == 3) & (d_slot[s][premier] == dd["garde_professionnels"])
                pen_carreau = np.where(premier_en_garde, 0.0, penalite)
                ajout = np.where(eligible[:, None], pen_carreau[None, :], 0.0)
                ajout[role_u == 2, :] = penalite
                t_premier = arr[premier, colonnes].copy()
                arr = arr + ajout
                arr[premier[a_un_premier], colonnes[a_un_premier]] = t_premier[a_un_premier]
                src, car = np.nonzero(arr < MINUTES)
                minute = arr[src, car].astype(np.int64)
                # Matrice creuse : ligne = (carreau, minute), colonne = centre.
                cache[cle_d] = csr_matrix((np.ones(len(src)), (car * MINUTES + minute, src)),
                                          shape=(len(carreaux) * MINUTES, len(utiles)))
            m = cache[cle_d]
            log_survie = np.log1p(-np.clip(p_slot[s], 0, 0.999999))
            v = (m @ log_survie).reshape(len(carreaux), MINUTES).cumsum(axis=1)
            couvert = 1 - np.exp(v)  # P(premier engin arrivé avant la fin de la minute t)
            p10[s] = np.round(100 * couvert[:, 10]).astype(np.uint8)
            p15[s] = np.round(100 * couvert[:, 15]).astype(np.uint8)
            p20[s] = np.round(100 * couvert[:, 20]).astype(np.uint8)
            atteint = couvert >= 0.5
            premiere = np.argmax(atteint, axis=1)
            med[s] = np.where(atteint.any(axis=1), premiere, 255).astype(np.uint8)
            # Temps moyen d'arrivée, plafonné à 45 min : somme des probabilités de « pas encore ».
            moy_temps[s] = float(np.sum((1 - couvert).sum(axis=1) * pop) / pop.sum())
            synthese.append(dict(mission=cle, type_jour=slots[s][0], heure=slots[s][1],
                                 pop_10=round(float(couvert[:, 10] @ pop / pop.sum() * 100), 2),
                                 pop_15=round(float(couvert[:, 15] @ pop / pop.sum() * 100), 2),
                                 pop_20=round(float(couvert[:, 20] @ pop / pop.sum() * 100), 2),
                                 temps_moyen_min=round(moy_temps[s], 2)))
        resultats[f"{cle}_p10"], resultats[f"{cle}_p15"], resultats[f"{cle}_p20"] = p10, p15, p20
        # Entrées du modèle, réutilisées par le simulateur de scénarios du navigateur.
        resultats[f"{cle}_entree_p"] = p_slot.astype(np.float32)
        resultats[f"{cle}_entree_d"] = d_slot.astype(np.uint8)
        resultats[f"{cle}_entree_utiles"] = utiles.astype(np.int32)
        resultats[f"{cle}_entree_premier"] = premier_plan.astype(np.int32)
        resultats[f"{cle}_median"] = med
        print(f"{cle} : {len(utiles)} centres, {int((premier_plan >= 0).sum())} carreaux au premier appelé du plan, {len(cache)} configurations de délais ({time.time() - t0:.0f} s)")

    np.savez_compressed(SORTIE / "couverture.npz", **resultats)
    for nom, lignes in (("disponibilite_centres.csv", lignes_dispo), ("synthese.csv", synthese)):
        with open(SORTIE / nom, "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(lignes[0]))
            w.writeheader()
            w.writerows(lignes)
    json.dump({"cases_interpolees": [list(c) + [i] for c, i in manquants], "cpi_sans_effectif_publie": cpi_sans_effectif, "effectif_moyen_retenu": round(float(eff_moyen), 1),
               "calage_non_reponse_beta": {k: round(v, 3) for k, v in sorted(beta.items())}},
              open(SORTIE / "couverture_notes.json", "w"), ensure_ascii=False, indent=1)
    print(f"terminé en {time.time() - t0:.0f} s ; CPI sans effectif publié : {len(cpi_sans_effectif)}")


if __name__ == "__main__":
    main()
