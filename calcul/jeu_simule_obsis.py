"""Jeu de données SIMULÉ de l'année 2025 au format ObSIS (calcul/format_obsis.py).

À quoi il sert :
  1. montrer des écrans d'indicateurs réalistes tant que le SDIS n'a pas ouvert ses données ;
  2. faire tourner toute la chaîne (contrôles d'import, calcul, écrans) exactement comme elle tournera
     sur l'extraction réelle : le jour venu, on remplace ce dossier par l'extraction du SDIS.

AUCUNE donnée réelle : tout est tiré au sort, avec une graine fixe (le même jeu à chaque fois), puis
calé sur les chiffres publiés par le SDIS 70 (SDACR 2026) :
  - nombre d'interventions 2025 par type (p. 68) : 18 848, dont 14 793 secours à personne ;
  - carences ambulancières (p. 101) : 1 774 ; relevages (p. 102) : 1 196 ;
  - opérations non assurées en 1er appel, centre par centre (p. 71) : reproduites exactement ;
  - effectif disponible par demi-heure, semaine et week-end (p. 75-77) : il sert à fabriquer les
    plannings des 28 centres du corps départemental (même moyenne, même part du temps à zéro) ;
  - délai moyen d'arrivée du 1er engin 2025 (p. 70) : 12,09 min en secours à personne, 17,08 en incendie ;
  - durée moyenne d'engagement par type (p. 69).
Pour les CPI, aucune disponibilité n'est publiée par CPI : on reprend l'hypothèse de la carte
(« une quarantaine de pompiers de CPI disponibles chaque jour », SDACR p. 78, au prorata des effectifs).

Ce qui n'est PAS dans le jeu : aucun nom, aucune adresse, aucun texte libre, aucune victime.
Les lieux sont ramenés à la commune. Les agents sont des empreintes (sel de simulation, sans lien
avec une personne). La colonne source_sga vaut « simulation ».

Usage : .venv/bin/python calcul/jeu_simule_obsis.py [dossier_sortie] [--graine 70] [--jours 365]
        (par défaut : calcul/sortie/obsis_simule/, ignoré par git)
"""
import argparse
import csv
import hashlib
import json
import math
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
from scipy import stats

from commun import PROPRE, RACINE, SORTIE, lire_csv, normaliser
from format_obsis import FORMAT_HORODATAGE, NOMENCLATURES, TABLES, VERSION_FORMAT

DEBUT = datetime(2025, 1, 1)                 # premier instant simulé
EXTRACTION = datetime(2026, 1, 1, 4, 0, 0)   # instant de l'extraction (« données au 01/01/2026, 4 h »)
HORIZON_PLANNINGS_J = 7                       # plannings déclarés à l'avance, après l'extraction
SEL = "sel-de-simulation-boussole-70"         # le vrai sel reste au SDIS ; celui-ci ne protège rien
SOURCE = "simulation"

# Chiffres publics de calage (SDACR 2026). Lus dans donnees/propre/ quand ils y sont.
CIBLE_DELAI_MIN = {"SSUAP": 12.09, "INC": 17.08}   # p. 70, année 2025

# Engins par type de centre (hypothèse de la carte, calcul/hypotheses.json : VSAV CIP 3, CI 1 ; FPT CIP 2, CI 1).
ENGINS = {
    "CIP": {"VSAV": 3, "FPT": 2, "VSR": 1, "CCF": 1, "VTU": 1},
    "CI": {"VSAV": 1, "FPT": 1, "CCF": 1, "VTU": 1},
    "CPI": {"VPS": 1},
    "CPI_VSAV": {"VSAV": 1, "VPS": 1},   # Melisey et Plancher-les-Mines (SDACR p. 60 et 99)
}
TYPES_ENGINS = [
    # code, libellé, armement réglementaire, armement minimal (départ possible, pas forcément nominal)
    ("VSAV", "Véhicule de secours et d'assistance aux victimes", 3, 3),
    ("FPT", "Fourgon pompe-tonne", 6, 4),
    ("VSR", "Véhicule de secours routier", 3, 3),
    ("CCF", "Camion-citerne feux de forêts", 4, 3),
    ("VTU", "Véhicule tous usages", 2, 2),
    ("VPS", "Véhicule de premier secours (CPI)", 2, 2),
]
ARMEMENT = {c: (r, m) for c, _, r, m in TYPES_ENGINS}

# Natures locales (codes inventés pour la simulation, rangés dans les familles nationales DGSCGC).
NATURES = [
    # code, libellé, famille DG, relevage (O/N), durée moyenne d'engagement en minutes (SDACR p. 69, 2025)
    ("SAP-MAL", "Malaise, détresse", "SSUAP", "N", 102),
    ("SAP-TRA", "Traumatisme, chute", "SSUAP", "N", 102),
    ("SAP-AUT", "Autre secours à personne", "SSUAP", "N", 102),
    ("SAP-CAR", "Carence ambulancière", "SSUAP", "N", 102),
    ("SAP-REL", "Relevage de personne", "SSUAP", "O", 57),
    ("INC-BAT", "Feu de bâtiment", "INC", "N", 193),
    ("INC-CHE", "Feu de cheminée", "INC", "N", 113),
    ("INC-VEH", "Feu de véhicule ou de poubelle", "INC", "N", 81),
    ("INC-VEG", "Feu de végétaux", "INC", "N", 98),
    ("INC-AUT", "Autre incendie", "INC", "N", 75),
    ("AVP-VEH", "Accident de la circulation", "AVP", "N", 109),
    ("OD-ANI", "Animal", "OD", "N", 69),
    ("OD-EAU", "Inondation, fuite d'eau", "OD", "N", 69),
    ("OD-AUT", "Autre opération diverse", "OD", "N", 69),
    ("RTN-AUT", "Risque technologique ou naturel", "RTN", "N", 75),
]
NATURE = {c: (lib, dg, rel, d) for c, lib, dg, rel, d in NATURES}
PARTS_NATURE = {
    "SSUAP": {"SAP-MAL": 0.45, "SAP-TRA": 0.30, "SAP-AUT": 0.25},
    "INC": {"INC-BAT": 0.28, "INC-CHE": 0.08, "INC-VEH": 0.27, "INC-VEG": 0.25, "INC-AUT": 0.12},
    "AVP": {"AVP-VEH": 1.0},
    "OD": {"OD-ANI": 0.30, "OD-EAU": 0.25, "OD-AUT": 0.45},
    "RTN": {"RTN-AUT": 1.0},
}

# Profils horaires (poids relatifs par heure, de 0 h à 23 h). Forme usuelle de l'activité des SDIS ;
# les carences sont surtout le soir (SDACR p. 101 : « activité soutenue en soirée »).
PROFIL_HEURE = {
    "SSUAP": [2.0, 1.6, 1.4, 1.2, 1.1, 1.2, 1.8, 2.8, 3.8, 4.6, 5.0, 5.2, 5.2, 5.0, 4.9, 4.8, 4.9, 5.0, 5.0, 4.7, 4.2, 3.6, 3.0, 2.5],
    "SAP-CAR": [2.0, 1.5, 1.2, 1.0, 1.0, 1.0, 1.2, 1.6, 2.0, 2.4, 2.6, 2.8, 2.8, 2.8, 3.0, 3.2, 3.6, 4.4, 5.6, 6.4, 6.6, 6.0, 4.6, 3.0],
    "INC": [2.4, 2.0, 1.7, 1.4, 1.2, 1.1, 1.3, 1.8, 2.4, 3.0, 3.4, 3.8, 4.2, 4.6, 4.9, 5.0, 4.9, 4.7, 4.5, 4.2, 3.8, 3.4, 3.0, 2.7],
    "AVP": [1.4, 1.0, 0.8, 0.7, 0.8, 1.4, 3.0, 4.6, 4.4, 3.4, 3.2, 3.6, 4.0, 3.6, 3.6, 4.0, 4.8, 5.6, 5.6, 4.6, 3.4, 2.6, 2.2, 1.8],
    "OD": [1.0, 0.8, 0.6, 0.6, 0.6, 0.8, 1.6, 3.0, 4.4, 5.2, 5.6, 5.6, 5.0, 5.0, 5.2, 5.4, 5.4, 5.0, 4.4, 3.6, 2.8, 2.2, 1.6, 1.2],
}


# ---------------------------------------------------------------------------------------------
# Outils
# ---------------------------------------------------------------------------------------------

def empreinte(*parties):
    """Identifiant pseudonymisé : SHA-256 salé, tronqué à 16 caractères hexadécimaux (comme ObSIS)."""
    return hashlib.sha256("|".join([SEL, *map(str, parties)]).encode()).hexdigest()[:16]


def horodatage(secondes):
    """Secondes depuis DEBUT -> texte « AAAA-MM-JJ HH:MM:SS » ; None -> case vide."""
    if secondes is None or (isinstance(secondes, float) and math.isnan(secondes)):
        return ""
    return (DEBUT + timedelta(seconds=round(secondes))).strftime(FORMAT_HORODATAGE)


def est_weekend(jour_index):
    return (DEBUT + timedelta(days=int(jour_index))).weekday() >= 5


def loi_effectif(moyenne, p_zero):
    """Loi du nombre de pompiers disponibles qui reproduit la moyenne ET la part du temps à zéro
    publiées (même méthode que la carte) : binomiale négative si la part à zéro dépasse celle d'une
    loi de Poisson de même moyenne, Poisson sinon. Renvoie une loi scipy (avec .ppf)."""
    if moyenne <= 0.01:
        return stats.poisson(0.01)
    p_zero = min(max(p_zero, 0.0), 0.95)
    if p_zero <= math.exp(-moyenne) + 1e-4:
        return stats.poisson(moyenne)
    # P(0) = (r / (r + m))^r décroît quand r grandit : recherche par dichotomie sur log(r).
    bas, haut = 1e-3, 1e4
    for _ in range(80):
        r = math.sqrt(bas * haut)
        p0 = math.exp(r * math.log(r / (r + moyenne)))
        if p0 > p_zero:
            bas = r
        else:
            haut = r
    r = math.sqrt(bas * haut)
    return stats.nbinom(r, r / (r + moyenne))


def distance_km(lat1, lon1, lat2, lon2):
    p = math.pi / 180
    a = 0.5 - math.cos((lat2 - lat1) * p) / 2 + math.cos(lat1 * p) * math.cos(lat2 * p) * (1 - math.cos((lon2 - lon1) * p)) / 2
    return 12742 * math.asin(math.sqrt(a))


# ---------------------------------------------------------------------------------------------
# 1. Référentiel : centres, zones, engins, communes et temps de route
# ---------------------------------------------------------------------------------------------

def charger_referentiel():
    centres_csv = [c for c in lire_csv(PROPRE / "centres.csv") if c["statut"] == "actif"]
    geo = {normaliser(g["centre"]): g for g in lire_csv(PROPRE / "centres_geo.csv")}
    dispo = lire_csv(PROPRE / "disponibilite_demi_heure.csv")
    codes_sdacr = {normaliser(d["centre"]): d["code_sdacr"] for d in dispo}
    secteurs = lire_csv(RACINE / "analyses" / "secteurs-premier-appel-deduits.csv")
    communes = {c["code_insee"]: c for c in lire_csv(PROPRE / "communes_70.csv")}

    # Codes des centres : celui du SDACR pour les 28 CIS, un code construit pour les CPI.
    centres, pris = {}, set(codes_sdacr.values())
    for c in centres_csv:
        k = normaliser(c["centre"])
        if c["type"] in ("CIP", "CI"):
            code = codes_sdacr[k]
        else:
            base = "P" + k[:4].upper()
            code, i = base, 2
            while code in pris:
                code, i = f"{base}{i}", i + 1
        pris.add(code)
        zone = c["zone_carte_p50"].split(" ")[0] if c["zone_carte_p50"] else ""
        g = geo[k]
        centres[code] = {"code": code, "nom": c["centre"], "type": c["type"], "zone": zone, "cle": k,
                         "code_insee": c["code_insee"], "lat": float(g["lat"]), "lon": float(g["lon"]),
                         "rattachement": c["centre_rattachement_cpi_sdis70fr"],
                         "vsav_cpi": bool(c["ambulance_vsav_cpi"])}
    par_cle = {v["cle"]: code for code, v in centres.items()}

    # Zone des CPI : celle de leur centre de rattachement (sdis70.fr) ; à défaut, celle du centre de
    # premier appel de leur commune. Ces zones (carte p. 50) remplacent les compagnies, non publiées.
    sect_commune = {s["code_insee"]: s for s in secteurs}
    for v in centres.values():
        if v["type"] != "CPI":
            continue
        r = normaliser(v["rattachement"]) if v["rattachement"] else ""
        cible = next((code for cle, code in par_cle.items() if r and (cle.startswith(r) or r.startswith(cle))
                      and centres[code]["type"] != "CPI"), None)
        if cible is None:
            s = sect_commune.get(v["code_insee"])
            cible = par_cle.get(normaliser(s["centre_proximite"])) if s else None
        v["zone"] = centres[cible]["zone"] if cible else "est"
    centres["HORS70"] = {"code": "HORS70", "nom": "Centre d'un département voisin", "type": "HORS70",
                         "zone": "hors", "cle": "hors70", "code_insee": "", "lat": None, "lon": None,
                         "rattachement": "", "vsav_cpi": False}

    for v in centres.values():
        if v["type"] == "CPI":
            v["engins"] = dict(ENGINS["CPI_VSAV" if v["vsav_cpi"] else "CPI"])
        elif v["type"] in ("CIP", "CI"):
            v["engins"] = dict(ENGINS[v["type"]])
        else:
            v["engins"] = {"VSAV": 9, "FPT": 9, "VTU": 9}

    # Secteurs : chaque commune a un centre de 1er appel (secteurs déduits, analyses/), un second
    # centre, et son CPI éventuel. Melisey et Plancher-les-Mines (CPI dotés d'un VSAV, présents dans
    # le tableau p. 71) prennent les communes dont ils sont plus proches que le centre déduit.
    temps = {}   # (commune, code centre) -> minutes de route connues
    info = {}
    for s in secteurs:
        ci = s["code_insee"]
        prem = par_cle[normaliser(s["centre_proximite"])]
        temps[(ci, prem)] = float(s["route_proximite_min"])
        reel = par_cle[normaliser(s["centre_delai_reel_14h"])]
        sec = par_cle[normaliser(s["second_centre_14h"])]
        d14 = lambda code: 2.0 if centres[code]["type"] == "CIP" else 8.0  # délai de départ retenu à 14 h
        temps.setdefault((ci, reel), max(1.0, float(s["arrivee_14h_min"]) - d14(reel)))
        temps.setdefault((ci, sec), max(1.0, float(s["arrivee_second_min"]) - d14(sec)))
        cpi = par_cle.get(normaliser(s["cpi_de_la_commune"])) if s["cpi_de_la_commune"] else None
        proche = par_cle.get(normaliser(s["cpi_le_plus_proche"]))
        if proche:
            temps[(ci, proche)] = float(s["route_cpi_min"])
        secours = [c for c in (reel, sec) if c != prem] or [sec]
        info[ci] = {"premier": prem, "secours": secours, "cpi": cpi, "cpi_proche": proche,
                    "population": max(int(s["population"]), 1)}
        if proche and centres[proche]["vsav_cpi"] and float(s["route_cpi_min"]) < float(s["route_proximite_min"]):
            info[ci]["secours"] = [prem] + [c for c in secours if c != prem]
            info[ci]["premier"] = proche
    # Communes du bord du département (les 4 % les plus loin de tout centre) : 1er appel hors département
    # pour une partie de leurs interventions (SDACR p. 85 : secteurs extérieurs du 25, 21, 52, 88, 90).
    loin = sorted(info, key=lambda ci: -temps[(ci, par_cle[normaliser(sect_commune[ci]["centre_proximite"])])])
    bord = set(loin[: max(1, len(loin) // 25)])

    def route(ci, code):
        """Temps de route (min) d'un centre vers une commune : valeur du modèle de la carte si connue,
        sinon distance à vol d'oiseau x 1,3 à 65 km/h."""
        if (ci, code) in temps:
            return temps[(ci, code)]
        c, m = centres[code], communes[ci]
        if c["lat"] is None:
            return 12.0
        d = distance_km(c["lat"], c["lon"], float(m["mairie_lat"]), float(m["mairie_lon"]))
        return 1.5 + d * 1.3 / 65 * 60

    return centres, info, bord, route, communes


# ---------------------------------------------------------------------------------------------
# 2. Plannings : disponibilités déclarées, par agent et par demi-heure
# ---------------------------------------------------------------------------------------------

def garde_pro(centre, slot):
    """Garde postée de professionnels (calcul/hypotheses.json, SDACR p. 40) : Vesoul jour et nuit,
    autres CIP en semaine de 7 h à 18 h."""
    if centre["type"] != "CIP":
        return False
    if centre["code"] == "VESO":
        return True
    jour, h = divmod(slot, 48)
    return (not est_weekend(jour)) and 14 <= h < 36


def construire_effectifs(centres, rng):
    """Liste des agents de chaque centre (empreintes), avec statut, grade et « propension » à se
    déclarer disponible (loi gamma : quelques volontaires portent une grande part des heures, comme
    dans l'enquête IGA-IGSC 2023)."""
    spv = {normaliser(e["centre"]): int(e["spv_2026"]) for e in lire_csv(PROPRE / "effectifs_spv_par_centre_2020_2026.csv") if e["spv_2026"]}
    spp = {normaliser(e["centre"]): int(e["spp"]) for e in lire_csv(PROPRE / "cip_spp_sollicitations_2025.csv")}
    agents = {}
    for code, c in centres.items():
        if c["type"] == "HORS70":
            continue
        n_spv = spv.get(c["cle"]) or next((v for k, v in spv.items() if k.startswith(c["cle"]) or c["cle"].startswith(k)), 8)
        n_spp = spp.get(c["cle"], 0)
        liste = []
        for i in range(n_spv + n_spp):
            statut = "SPP" if i < n_spp else "SPV"
            grade = rng.choice(["HDR", "SOFF", "OFF"], p=[0.6, 0.3, 0.1])
            liste.append({"id": empreinte("agent", code, i), "statut": statut, "grade": str(grade),
                          "propension": float(rng.gamma(0.7, 1.0)) + 0.02})
        agents[code] = liste
    return agents


def profils_disponibilite(centres):
    """Moyenne et part à zéro, par centre, type de jour et demi-heure. CIS : SDACR p. 75-77.
    CPI : 40 pompiers disponibles en moyenne sur l'ensemble des CPI, au prorata des effectifs, moins de
    jour en semaine (hypothèse, comme la carte)."""
    lignes = lire_csv(PROPRE / "disponibilite_demi_heure.csv")
    prof = defaultdict(lambda: {"semaine": [None] * 48, "week-end": [None] * 48})
    zero = defaultdict(lambda: {"semaine": [None] * 48, "week-end": [None] * 48})
    for l in lignes:
        h = int(l["heure_debut"][:2]) * 2 + (l["heure_debut"][3:] == "30")
        cible = prof if l["indicateur"] == "effectif_moyen_disponible" else zero
        cible[normaliser(l["centre"])][l["type_jour"]][h] = float(l["valeur"]) if l["valeur"] else None
    # Case illisible dans le PDF (Combeaufontaine, semaine, 4 h) : moyenne des deux voisines.
    for d in (prof, zero):
        for v in d.values():
            for j in v.values():
                for h in range(48):
                    if j[h] is None:
                        j[h] = (j[h - 1] + j[(h + 1) % 48]) / 2
    spv = {normaliser(e["centre"]): int(e["spv_2026"]) for e in lire_csv(PROPRE / "effectifs_spv_par_centre_2020_2026.csv") if e["spv_2026"]}
    cpi = [c for c in centres.values() if c["type"] == "CPI"]
    eff = {c["code"]: spv.get(c["cle"]) or next((v for k, v in spv.items() if k.startswith(c["cle"]) or c["cle"].startswith(k)), 8) for c in cpi}
    total = sum(eff.values())
    # Forme jour/nuit des CPI : creux de jour en semaine (les volontaires travaillent).
    forme = {"semaine": [1.35 if (h < 14 or h >= 38) else 0.55 for h in range(48)],
             "week-end": [1.15] * 48}
    moy_forme = (5 * sum(forme["semaine"]) + 2 * sum(forme["week-end"])) / (7 * 48)
    resultat = {}
    for code, c in centres.items():
        if c["type"] in ("CIP", "CI"):
            resultat[code] = {j: [(prof[c["cle"]][j][h], zero[c["cle"]][j][h] / 100) for h in range(48)] for j in ("semaine", "week-end")}
        elif c["type"] == "CPI":
            m = 40 * eff[code] / total
            resultat[code] = {}
            for j in ("semaine", "week-end"):
                vals = []
                for h in range(48):
                    mh = m * forme[j][h] / moy_forme
                    vals.append((mh, (1.2 / (1.2 + mh)) ** 1.2))   # binomiale négative de paramètre r = 1,2
                resultat[code][j] = vals
    return resultat


def generer_plannings(centres, agents, profils, n_jours, rng):
    """Fabrique les créneaux de disponibilité déclarée de chaque agent.

    1. Effectif disponible de chaque demi-heure : tiré dans la loi qui reproduit la moyenne et la part
       à zéro du SDACR, avec une corrélation dans le temps (processus AR(1) transformé par quantile :
       chaque demi-heure garde exactement sa loi, mais une journée creuse reste creuse plusieurs heures).
    2. Attribution aux agents : quand l'effectif monte, des agents se déclarent (tirés selon leur
       propension) ; quand il baisse, des agents se retirent (de préférence ceux déclarés depuis
       longtemps). Chaque présence continue devient une ligne de planning (début, fin).
    Renvoie les lignes de planning et, par centre, l'effectif déclaré de chaque demi-heure."""
    n_slots = n_jours * 48
    rho = 0.975
    lignes, compte = [], {}
    for code, c in centres.items():
        if code not in profils:
            continue
        liste = agents[code]
        n_ag = len(liste)
        z = np.empty(n_slots)
        z[0] = rng.standard_normal()
        bruit = rng.standard_normal(n_slots) * math.sqrt(1 - rho * rho)
        for s in range(1, n_slots):
            z[s] = rho * z[s - 1] + bruit[s]
        u = np.clip(stats.norm.cdf(z), 1e-9, 1 - 1e-9)
        n = np.zeros(n_slots, dtype=int)
        weekend = np.array([est_weekend(s // 48) for s in range(n_slots)])
        demi_heure = np.arange(n_slots) % 48
        for j, masque_jour in (("semaine", ~weekend), ("week-end", weekend)):
            for h in range(48):
                sel = masque_jour & (demi_heure == h)
                n[sel] = loi_effectif(*profils[code][j][h]).ppf(u[sel]).astype(int)
        n = np.minimum(n, n_ag)
        compte[code] = n

        prop = np.array([a["propension"] for a in liste])
        est_spp = np.array([a["statut"] == "SPP" for a in liste])
        present = {}  # indice agent -> créneau de début
        garde_avant = None
        for s in range(n_slots + 1):
            garde = garde_pro(c, s) if s < n_slots else None
            # Changement de régime (début ou fin de garde) ou fin de période : on clôt les présences
            # en cours, puis on les rouvre avec le bon type de disponibilité.
            if garde != garde_avant and garde_avant is not None:
                for i, debut in present.items():
                    lignes.append((liste[i], code, "GARDE" if garde_avant else "ASTREINTE", debut, s))
                present = {i: s for i in present}
            if s == n_slots:
                break
            garde_avant = garde
            poids = prop * np.where(est_spp, 12.0 if garde else 0.04, 1.0)
            cible = n[s]
            while len(present) < cible:
                libres = np.array([i for i in range(n_ag) if i not in present])
                p = poids[libres] / poids[libres].sum()
                present[int(rng.choice(libres, p=p))] = s
            while len(present) > cible:
                ids = np.array(list(present))
                duree = np.array([s - present[i] + 1 for i in ids], dtype=float)
                p = duree / poids[ids]
                p /= p.sum()
                i = int(rng.choice(ids, p=p))
                lignes.append((liste[i], code, "GARDE" if garde else "ASTREINTE", present.pop(i), s))
    return lignes, compte


# ---------------------------------------------------------------------------------------------
# 3. Interventions, appels, engins et agents engagés
# ---------------------------------------------------------------------------------------------

def tirer_instants(rng, n, famille, n_jours, ete=False):
    """n instants (secondes depuis DEBUT), triés, selon le profil horaire de la famille."""
    profil = np.array(PROFIL_HEURE.get(famille, PROFIL_HEURE["SSUAP"]), dtype=float)
    poids_jour = np.ones(n_jours)
    if ete:  # feux de végétaux : surtout de juin à septembre
        for d in range(n_jours):
            mois = (DEBUT + timedelta(days=d)).month
            poids_jour[d] = 3.5 if mois in (6, 7, 8, 9) else 0.6
    jours = rng.choice(n_jours, size=n, p=poids_jour / poids_jour.sum())
    heures = rng.choice(24, size=n, p=profil / profil.sum())
    return np.sort(jours * 86400 + heures * 3600 + rng.uniform(0, 3600, size=n))


def generer(dossier, graine=70, n_jours=365):
    """Écrit le jeu simulé complet dans `dossier`. Renvoie un petit résumé (pour les tests)."""
    rng = np.random.default_rng(graine)
    dossier = Path(dossier)
    dossier.mkdir(parents=True, exist_ok=True)
    centres, info, bord, route, communes = charger_referentiel()
    agents = construire_effectifs(centres, rng)
    profils = profils_disponibilite(centres)
    jours_plannings = n_jours + 1 + HORIZON_PLANNINGS_J   # l'année, le jour de l'extraction, puis 7 jours
    plannings, compte = generer_plannings(centres, agents, profils, jours_plannings, rng)
    echelle = n_jours / 365   # jeu raccourci (tests) : volumes réduits au prorata

    # --- Volumes publics 2025 --------------------------------------------------------------
    activite = {(a["type"], a["annee"]): int(a["interventions"]) for a in lire_csv(PROPRE / "activite_sdis70_2021_2025.csv")}
    carences = {c["annee"]: int(c["carences"]) for c in lire_csv(PROPRE / "carences_ambulancieres_2021_2025.csv")}
    relevages = {c["annee"]: int(c["relevages"]) for c in lire_csv(PROPRE / "relevages_2021_2025.csv")}
    nr = lire_csv(PROPRE / "non_reponse_1er_appel_2025.csv")
    par_cle = {v["cle"]: code for code, v in centres.items()}
    code_nr = lambda nom: par_cle.get(normaliser(nom)) or next(code for cle, code in par_cle.items() if cle.startswith(normaliser(nom)[:8]))
    solli = {code_nr(l["centre"]): int(l["operations_secteur"]) for l in nr}
    non_assurees = {code_nr(l["centre"]): int(l["operations_non_assurees"]) for l in nr}
    ar = lambda v: int(round(v * echelle))
    n_type = {t: ar(activite[(t, "2025")]) for t in ("INC", "AVP", "SSUAP", "OD")}
    n_type["RTN"] = ar(activite[("RTNc", "2025")])
    n_rel, n_car = ar(relevages["2025"]), ar(carences["2025"])

    # Natures : relevages et carences exacts, le reste du SSUAP réparti selon PARTS_NATURE.
    def natures_de(famille, n):
        if famille == "SSUAP":
            base = ["SAP-REL"] * n_rel + ["SAP-CAR"] * n_car
            reste = n - len(base)
        else:
            base, reste = [], n
        codes = list(PARTS_NATURE[famille])
        p = np.array(list(PARTS_NATURE[famille].values()))
        return base + list(rng.choice(codes, size=reste, p=p / p.sum()))

    # Toutes les interventions, chacune avec son instant d'appel, sa nature et sa famille.
    inters = []
    for fam in ("SSUAP", "INC", "AVP", "OD", "RTN"):
        nat = natures_de(fam, n_type[fam])
        rng.shuffle(nat)
        for code_nat in sorted(set(nat)):
            k = sum(1 for x in nat if x == code_nat)
            prof = "SAP-CAR" if code_nat == "SAP-CAR" else ("SSUAP" if fam in ("SSUAP", "RTN") else fam)
            for t in tirer_instants(rng, k, prof, n_jours, ete=(code_nat == "INC-VEG")):
                inters.append({"t": float(t), "nature": code_nat, "famille": fam})

    # --- Centre de 1er appel ----------------------------------------------------------------
    # Interventions comptées au tableau p. 71 : tout sauf opérations diverses et relevages.
    # Chaque centre reçoit exactement le nombre publié ; le reste va au 1er appel hors département.
    comptees = [i for i in inters if i["famille"] != "OD" and i["nature"] != "SAP-REL"]
    autres = [i for i in inters if not (i["famille"] != "OD" and i["nature"] != "SAP-REL")]
    rng.shuffle(comptees)
    quotas = {c: ar(v) for c, v in solli.items()}
    secteur = defaultdict(list)
    for ci, v in info.items():
        secteur[v["premier"]].append(ci)
    k = 0
    for code, q in quotas.items():
        comm = secteur[code]
        pop = np.array([info[ci]["population"] for ci in comm], dtype=float)
        for i in comptees[k:k + q]:
            i["centre_pa"] = code
            i["commune"] = str(rng.choice(comm, p=pop / pop.sum()))
        k += q
    bord_l = sorted(bord)
    pop_bord = np.array([info[ci]["population"] for ci in bord_l], dtype=float)
    for i in comptees[k:]:
        i["centre_pa"] = "HORS70"
        i["commune"] = str(rng.choice(bord_l, p=pop_bord / pop_bord.sum()))
    toutes = sorted(info)
    pop_tout = np.array([info[ci]["population"] for ci in toutes], dtype=float)
    for i in autres:
        i["commune"] = str(rng.choice(toutes, p=pop_tout / pop_tout.sum()))
        i["centre_pa"] = info[i["commune"]]["premier"]
    inters.sort(key=lambda i: i["t"])

    # --- Opérations non assurées par le centre de 1er appel (p. 71, nombre exact par centre) ---
    # Tirage pondéré : plus probable quand peu de pompiers sont déclarés à cette demi-heure, et quand
    # le centre est déjà parti sur une autre intervention dans l'heure et demie qui précède.
    for code, q in non_assurees.items():
        q = ar(q)
        liste = [i for i in comptees if i["centre_pa"] == code]
        if not liste or q == 0:
            continue
        t = np.array([i["t"] for i in liste])
        slots = np.minimum((t // 1800).astype(int), len(compte[code]) - 1)
        n_decl = compte[code][slots]
        recent = np.searchsorted(np.sort(t), t) - np.searchsorted(np.sort(t), t - 5400)
        poids = (1.0 / (0.6 + n_decl)) ** 2 * (1 + 2.0 * recent)
        choisis = rng.choice(len(liste), size=min(q, len(liste)), replace=False, p=poids / poids.sum())
        for j in choisis:
            liste[j]["non_assuree"] = True

    # --- Déroulé de chaque intervention -----------------------------------------------------
    blocs = defaultdict(lambda: ([], [], []))   # centre -> (agents, débuts, fins) des plannings, en créneaux
    for ag, code, _type, d, f in plannings:
        b = blocs[code]
        b[0].append(ag["id"]); b[1].append(d); b[2].append(f)
    blocs = {code: (np.array(a), np.array(d), np.array(f)) for code, (a, d, f) in blocs.items()}
    occupe = {}  # agent -> fin d'engagement (secondes)
    index_agents = {code: {a["id"]: a for a in liste} for code, liste in agents.items()}

    def declares(code, t):
        """Agents du centre déclarés disponibles à l'instant t et pas déjà engagés."""
        if code not in blocs:
            return []
        a, d, f = blocs[code]
        s = int(t // 1800)
        ids = a[(d <= s) & (f > s)]
        return [x for x in ids if occupe.get(x, -1) < t]

    def delai_depart(code, t, n_libres, besoin):
        """Délai alerte -> départ (minutes), tiré dans une loi log-normale. Garde postée : 2 min.
        Volontaires : 6,5 min de médiane, plus la nuit, plus en journée de semaine, plus quand l'effectif
        déclaré est juste. CPI : 8,5 min de médiane."""
        c = centres[code]
        s = int(t // 1800)
        jour, h = divmod(s, 48)
        if c["type"] == "HORS70":
            med = 4.0
        elif garde_pro(c, s):
            med = 2.0
        else:
            med = 8.5 if c["type"] == "CPI" else 6.5
            if h < 12:
                med += 1.0
            if not est_weekend(jour) and 16 <= h < 36:
                med += 1.5
            if n_libres < besoin:
                med += 2.0
        return float(np.exp(np.log(med) + 0.35 * rng.standard_normal()))

    def duree(nature):
        moy = NATURE[nature][3]
        sigma = 0.45
        return float(np.exp(np.log(moy) - sigma * sigma / 2 + sigma * rng.standard_normal()))

    engins, agents_eng, appels = [], [], []
    n_eng = 0

    def engager(inter, code, type_engin, t_alerte, part=True, force_libres=None):
        """Ajoute un engin engagé (et ses agents). Les temps de route restent « bruts » : ils sont
        recalés plus bas sur le délai moyen publié (p. 70)."""
        nonlocal n_eng
        n_eng += 1
        e = {"id": empreinte("engin", n_eng), "inter": inter, "centre": code, "type": type_engin,
             "alerte": t_alerte, "part": part}
        regl, mini = ARMEMENT[type_engin]
        if not part:
            e["fin"] = t_alerte + float(rng.uniform(120, 360))
            e["effectif"] = 0
            engins.append(e)
            return e
        libres = declares(code, t_alerte) if force_libres is None else force_libres
        # Des volontaires non déclarés répondent aussi au bip (constat du calage de la carte).
        renforts = 0 if centres[code]["type"] == "HORS70" else int(rng.poisson(1.2))
        reserve = len(libres) + renforts
        eff = min(regl, max(reserve, mini))
        if reserve < mini and rng.random() < 0.25:
            eff = max(2, mini - 1)   # départ en dessous de l'armement minimal (prompt secours)
        if type_engin == "FPT" and eff == regl and rng.random() < 0.45:
            eff = int(rng.choice([4, 5]))   # FPT souvent à 4 ou 5 (mode dégradé courant)
        e["effectif"] = eff
        e["dep"] = delai_depart(code, t_alerte, len(libres), mini)
        rt = route(inter["commune"], code) if code != "HORS70" else 0.7 * route(inter["commune"], info[inter["commune"]]["premier"])
        if type_engin in ("FPT", "CCF"):
            rt *= 1.15   # poids lourd plus lent
        e["route"] = rt * float(np.exp(0.25 * rng.standard_normal()))
        e["duree"] = duree(inter["nature"])
        e["transport"] = type_engin == "VSAV" and NATURE[inter["nature"]][1] == "SSUAP" and inter["nature"] != "SAP-REL" and rng.random() < 0.65
        engins.append(e)
        # Agents engagés : d'abord les déclarés disponibles, puis des volontaires non déclarés.
        if code in agents:
            choix = list(libres)
            rng.shuffle(choix)
            autres_ids = [a["id"] for a in agents[code] if a["id"] not in set(choix) and occupe.get(a["id"], -1) < t_alerte]
            rng.shuffle(autres_ids)
            equipe = (choix + autres_ids)[:eff]
            fin_estimee = t_alerte + e["duree"] * 60
            for k_ag, ida in enumerate(sorted(equipe, key=lambda x: {"OFF": 0, "SOFF": 1, "HDR": 2}[index_agents[code][x]["grade"]])):
                occupe[ida] = fin_estimee
                agents_eng.append({"agent": ida, "engin": e, "centre": code, "fonction": "CA" if k_ag == 0 else ("COND" if k_ag == 1 else "EQ")})
        return e

    for n_i, inter in enumerate(inters):
        inter["id"] = empreinte("intervention", n_i)
        fam, nat = inter["famille"], inter["nature"]
        # Appel : présentation, décroché, traitement, première alerte (secondes).
        t0 = inter["t"]
        presentation = t0 + float(rng.uniform(0, 4))
        decroche = presentation + float(np.exp(np.log(9) + 0.6 * rng.standard_normal()))
        traitement = float(np.exp(np.log(125) + 0.35 * rng.standard_normal()))
        alerte = decroche + traitement
        inter["alerte"] = alerte
        faisceau = rng.choice(["18", "112", "15"], p=[0.25, 0.15, 0.60] if fam == "SSUAP" else [0.6, 0.35, 0.05])
        appels.append({"id": empreinte("appel", n_i, 0), "inter": inter["id"], "faisceau": str(faisceau), "primo": "O",
                       "arrivee": t0, "presentation": presentation, "decroche": decroche, "alerte": alerte,
                       "raccroche": decroche + float(rng.uniform(60, 300))})
        for k_ap in range(int(rng.poisson(0.18))):   # appels suivants pour la même intervention
            a2 = t0 + float(rng.uniform(30, 900))
            appels.append({"id": empreinte("appel", n_i, k_ap + 1), "inter": inter["id"], "faisceau": str(faisceau), "primo": "N",
                           "arrivee": a2, "presentation": a2 + 2, "decroche": a2 + 2 + float(rng.uniform(3, 25)), "alerte": None,
                           "raccroche": a2 + float(rng.uniform(40, 150))})

        pa = inter["centre_pa"]
        ci = inter["commune"]
        secours = [c for c in info[ci]["secours"] if c != pa] or [info[ci]["premier"]]
        cpi = info[ci]["cpi"]
        principal = {"SSUAP": "VSAV", "INC": "CCF" if nat == "INC-VEG" and rng.random() < 0.5 else "FPT",
                     "AVP": "VSAV", "OD": "VTU", "RTN": "VTU"}[fam]

        def type_pour(code, voulu):
            """Le centre a-t-il ce type d'engin ? Sinon l'équivalent le plus proche."""
            eng = centres[code]["engins"]
            if voulu in eng:
                return voulu
            for alt in {"CCF": ["FPT"], "VSR": ["FPT"], "VTU": ["VPS", "FPT", "VSAV"], "VSAV": ["VPS"], "FPT": ["VPS"]}.get(voulu, []):
                if alt in eng:
                    return alt
            return list(eng)[0]

        # Relevages et opérations diverses : un CPI peut les assurer seul (SDACR p. 71).
        if (nat == "SAP-REL" or fam == "OD") and cpi and len(declares(cpi, alerte)) >= 1 and rng.random() < 0.4:
            engager(inter, cpi, "VPS", alerte)
            continue

        if inter.get("non_assuree"):
            if rng.random() < 0.6:
                # Le centre est alerté mais ne part pas (défaut) ; le CTA alerte le suivant.
                engager(inter, pa, type_pour(pa, principal), alerte, part=False)
                t_suivant = alerte + 60 * float(np.exp(np.log(4.5) + 0.3 * rng.standard_normal()))
            else:
                # Le centre est déjà engagé ou connu indisponible : le CTA alerte directement le suivant.
                t_suivant = alerte
            remplacant = secours[0] if rng.random() < 0.75 or len(secours) == 1 else secours[1]
            engager(inter, remplacant, type_pour(remplacant, principal), t_suivant)
        elif pa == "HORS70":
            engager(inter, "HORS70", principal if principal in ("VSAV", "FPT", "VTU") else "FPT", alerte)
        else:
            engager(inter, pa, type_pour(pa, principal), alerte)

        # Engins complémentaires.
        if fam == "AVP":
            # Le centre du secteur n'envoie pas d'appui s'il n'a pas assuré le départ.
            appui = pa if pa != "HORS70" and "VSR" in centres[pa]["engins"] and not inter.get("non_assuree") else secours[0]
            engager(inter, appui, type_pour(appui, "VSR"), alerte)
        if nat == "INC-BAT" and rng.random() < 0.6:
            engager(inter, secours[0], type_pour(secours[0], "FPT"), alerte + float(rng.uniform(0, 240)))
        # Prompt secours du CPI de la commune (secours à personne urgent, accident, incendie).
        if cpi and nat not in ("SAP-REL", "SAP-CAR") and fam in ("SSUAP", "AVP", "INC") and not (cpi == pa and inter.get("non_assuree")):
            libres = declares(cpi, alerte)
            if len(libres) >= 1 and rng.random() < 0.55:
                engager(inter, cpi, "VPS", alerte, force_libres=libres)

    # --- Recalage des temps de route sur le délai moyen publié (SDACR p. 70) ----------------
    # Délai alerte -> arrivée du 1er engin = min sur les engins partis de (décalage d'alerte + départ
    # + k x route). On cherche k, par famille, pour retrouver exactement la moyenne publiée.
    par_inter = defaultdict(list)
    for e in engins:
        if e["part"]:
            par_inter[e["inter"]["id"]].append(e)

    def moyenne(famille, k):
        vals = []
        for inter in inters:
            if inter["famille"] != famille or inter["id"] not in par_inter:
                continue
            vals.append(min((e["alerte"] - inter["alerte"]) / 60 + e["dep"] + k * e["route"] for e in par_inter[inter["id"]]))
        return float(np.mean(vals)) if vals else 0.0

    facteurs = {}
    for famille, cible in CIBLE_DELAI_MIN.items():
        bas, haut = 0.3, 4.0
        for _ in range(40):
            k = (bas + haut) / 2
            if moyenne(famille, k) < cible:
                bas = k
            else:
                haut = k
        facteurs[famille] = (bas + haut) / 2
    for e in engins:
        if e["part"]:
            e["route"] *= facteurs.get(e["inter"]["famille"], facteurs["SSUAP"])

    # --- Horodatages finaux des engins et des interventions ---------------------------------
    for e in engins:
        if not e["part"]:
            continue
        a = e["alerte"]
        e["depart"] = a + e["dep"] * 60
        e["sur_lieux"] = e["depart"] + e["route"] * 60
        reste = max(10.0, e["duree"] - (e["sur_lieux"] - a) / 60) * 60
        if e["transport"]:
            e["depart_lieux"] = e["sur_lieux"] + 0.30 * reste
            e["arrivee_ch"] = e["depart_lieux"] + 0.20 * reste
            e["depart_ch"] = e["arrivee_ch"] + 0.25 * reste
            e["retour"] = e["depart_ch"] + 0.25 * reste
        else:
            e["depart_lieux"] = e["sur_lieux"] + 0.70 * reste
            e["retour"] = e["depart_lieux"] + 0.30 * reste
        e["fin"] = e["retour"] + float(rng.uniform(0, 600))
    for inter in inters:
        partis = par_inter.get(inter["id"], [])
        inter["sur_lieux"] = min((e["sur_lieux"] for e in partis), default=None)
    fin_par_inter = defaultdict(float)
    for e in engins:
        fin_par_inter[e["inter"]["id"]] = max(fin_par_inter[e["inter"]["id"]], e["fin"])
    for inter in inters:
        inter["fin"] = fin_par_inter.get(inter["id"], inter["alerte"] + 600)

    # --- Écriture ----------------------------------------------------------------------------
    limite = (EXTRACTION - DEBUT).total_seconds()
    ecrire(dossier, "appels", [
        [a["id"], a["inter"], SOURCE, a["faisceau"], a["primo"], horodatage(a["arrivee"]), horodatage(a["presentation"]),
         horodatage(a["decroche"]), horodatage(a["alerte"]), horodatage(a["raccroche"])] for a in appels])
    ecrire(dossier, "interventions", [
        [i["id"], SOURCE, i["commune"], i["centre_pa"], i["nature"], NATURE[i["nature"]][1],
         "O" if i["nature"] == "SAP-CAR" else "N", horodatage(i["t"]), horodatage(i["alerte"]),
         horodatage(i["sur_lieux"]), horodatage(i["fin"])] for i in inters])
    ecrire(dossier, "engins_engages", [
        [e["id"], e["inter"]["id"], SOURCE, e["centre"], e["type"], horodatage(e["alerte"]),
         horodatage(e.get("depart")), horodatage(e.get("sur_lieux")), horodatage(e.get("depart_lieux")),
         horodatage(e.get("arrivee_ch")), horodatage(e.get("depart_ch")), horodatage(e.get("retour")),
         horodatage(e["fin"]), e["effectif"]] for e in engins])
    ecrire(dossier, "agents_engages", [
        [x["agent"], x["engin"]["id"], SOURCE, x["centre"], index_agents[x["centre"]][x["agent"]]["statut"],
         index_agents[x["centre"]][x["agent"]]["grade"], x["fonction"], horodatage(x["engin"]["alerte"]),
         horodatage(x["engin"].get("depart")), horodatage(x["engin"].get("retour", x["engin"]["fin"]))] for x in agents_eng])
    # Plannings : tout ce qui précède l'extraction ; après, seulement ce qui est déjà déclaré
    # (moins on regarde loin, plus les volontaires ont déjà saisi : 95 % à J+1, 65 % à J+7).
    lignes_pl = []
    for ag, code, typ, d, f in plannings:
        if f <= d:
            continue   # présence de durée nulle (changement de régime à la même demi-heure)
        debut_s, fin_s = d * 1800, f * 1800
        if debut_s >= limite:
            jours_apres = (debut_s - limite) / 86400
            if rng.random() > 0.95 - 0.045 * jours_apres:
                continue
        lignes_pl.append([ag["id"], SOURCE, code, ag["statut"], ag["grade"], typ, horodatage(debut_s), horodatage(fin_s)])
    lignes_pl.sort(key=lambda l: (l[2], l[6], l[0]))
    ecrire(dossier, "plannings", lignes_pl)

    # Nomenclatures.
    with open(dossier / "nomenclature_centres.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(NOMENCLATURES["centres"])
        for code, c in sorted(centres.items()):
            w.writerow([code, c["nom"], c["type"], c["zone"], c["code_insee"]])
    with open(dossier / "nomenclature_natures.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(NOMENCLATURES["natures"])
        for code, lib, dg, rel, _d in NATURES:
            w.writerow([code, lib, dg, rel])
    with open(dossier / "nomenclature_types_engins.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(NOMENCLATURES["types_engins"])
        for row in TYPES_ENGINS:
            w.writerow(row)

    fin_periode = DEBUT + timedelta(days=n_jours)
    manifeste = {
        "format": VERSION_FORMAT,
        "nature": "simule",
        "source": "Jeu simulé Boussole 70 (calcul/jeu_simule_obsis.py), calé sur le SDACR 2026 du SDIS 70",
        "source_sga": SOURCE,
        "graine": graine,
        "periode_debut": DEBUT.strftime(FORMAT_HORODATAGE),
        "periode_fin": fin_periode.strftime(FORMAT_HORODATAGE),
        "date_extraction": (EXTRACTION if n_jours == 365 else fin_periode + timedelta(hours=4)).strftime(FORMAT_HORODATAGE),
        "plannings_jusqu_au": (DEBUT + timedelta(days=jours_plannings)).strftime(FORMAT_HORODATAGE),
        "facteurs_route": {k: round(v, 4) for k, v in facteurs.items()},
        "genere_le": datetime.now().strftime(FORMAT_HORODATAGE),
    }
    (dossier / "manifeste.json").write_text(json.dumps(manifeste, ensure_ascii=False, indent=2), encoding="utf-8")
    resume = {"interventions": len(inters), "engins": len(engins), "agents_engages": len(agents_eng),
              "appels": len(appels), "plannings": len(lignes_pl), "facteurs_route": facteurs}
    return resume


def ecrire(dossier, table, lignes):
    with open(Path(dossier) / f"{table}.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(list(TABLES[table]))
        w.writerows(lignes)


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    p.add_argument("dossier", nargs="?", default=str(SORTIE / "obsis_simule"))
    p.add_argument("--graine", type=int, default=70)
    p.add_argument("--jours", type=int, default=365)
    a = p.parse_args()
    r = generer(a.dossier, a.graine, a.jours)
    print(json.dumps(r, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
