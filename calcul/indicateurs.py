"""Calcul des indicateurs par centre, zone et département, depuis l'extraction ObSIS ACCEPTÉE.

Entrée : calcul/sortie/base/courante/ (installée par `python -m ingestion`, qui a fait les contrôles
« tout ou rien ») + les séries publiques du SDACR (donnees/propre/) pour les chiffres « officiels ».
Sortie : web/public/donnees/indicateurs/*.json (ignoré par git), lus tels quels par l'écran
web/indicateurs/. Le navigateur ne calcule rien.

Chaque indicateur est défini dans calcul/catalogue_indicateurs.json ; la fonction qui le calcule
porte le nom indiqué dans le champ « fonction ». Les fonctions `mesures_*` rendent une ligne par
événement mesuré (une intervention, un engin, un couple intervention et centre…) avec au moins les
colonnes : id_intervention, famille, centre, date, valeur. L'agrégation (moyenne, médiane, taux…) et le
secret statistique sont faits ensuite, au même endroit pour tous (fonctions `cellule` et `masquer`).
Ces fonctions sont testées sur un petit jeu construit à la main (calcul/tests/test_indicateurs_dores.py).

Deux natures de chiffres, toujours séparées dans les fichiers produits :
  - « officiel » : séries publiques du SDACR 2026, avec la page source ;
  - « simule » (ou « reel » le jour où l'extraction vient du SDIS) : calculé depuis l'extraction.
La nature de l'extraction est lue dans son manifeste, jamais supposée.

Usage : .venv/bin/python calcul/indicateurs.py [dossier_extraction] [dossier_sortie]
"""
import json
import math
import shutil
import sys
import warnings
from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from commun import PROPRE, RACINE, SORTIE, lire_csv, normaliser
from format_obsis import FORMAT_HORODATAGE, NOMENCLATURES, TABLES

SEUIL_SECRET = 11
CATALOGUE = RACINE / "calcul" / "catalogue_indicateurs.json"
DEMI_HEURE = pd.Timedelta(minutes=30)
JOUR_DEBUT, JOUR_FIN = 14, 38   # « jour » = 7 h - 19 h (demi-heures 14 à 37), « nuit » = le reste
FAMILLES_DELAI = ("SSUAP", "INC")   # la « moyenne » du SDACR p. 70 réunit secours à personne et incendie
TYPES_RUPTURE = ("VSAV", "FPT")   # la rupture prévue porte sur les engins qui font la couverture
TYPES_REFERENCE = {"SSUAP": {"VSAV"}, "INC": {"FPT", "CCF"}, "AVP": {"VSR", "FPT"}}


# =============================================================================================
# Lecture
# =============================================================================================

def charger(dossier):
    """Lit une extraction (déjà contrôlée). Dates converties, cases vides -> NaT ou chaîne vide."""
    dossier = Path(dossier)
    t = {}
    for nom, colonnes in TABLES.items():
        df = pd.read_csv(dossier / f"{nom}.csv", dtype=str, keep_default_na=False)
        for col, typ in colonnes.items():
            if typ.rstrip("?") == "horodatage":
                df[col] = pd.to_datetime(df[col].where(df[col] != ""), format=FORMAT_HORODATAGE)
            elif typ == "entier":
                df[col] = df[col].astype(int)
        t[nom] = df
    for nom in NOMENCLATURES:
        t[f"nomenclature_{nom}"] = pd.read_csv(dossier / f"nomenclature_{nom}.csv", dtype=str, keep_default_na=False)
    tn = t["nomenclature_types_engins"]
    tn["armement_reglementaire"] = tn["armement_reglementaire"].astype(int)
    tn["armement_minimal"] = tn["armement_minimal"].astype(int)
    t["manifeste"] = json.loads((dossier / "manifeste.json").read_text(encoding="utf-8"))
    return t


def preparer(t):
    """Colonnes dérivées utiles à plusieurs indicateurs (famille, relevage, zone…). Idempotent."""
    if t.get("_prepare"):
        return t
    nat = t["nomenclature_natures"].set_index("code_nature")
    cen = t["nomenclature_centres"].set_index("code_centre")
    i = t["interventions"]
    i["famille"] = i["nature_dg"]
    i["relevage"] = i["nature_sdis"].map(nat["relevage"]).eq("O")
    i["carence"] = i["indicateur_carence"].eq("O")
    i["zone"] = i["centre_premier_appel"].map(cen["zone"]).fillna("")
    e = t["engins_engages"]
    arm = t["nomenclature_types_engins"].set_index("code_type")
    e["armement_reglementaire"] = e["type_engin"].map(arm["armement_reglementaire"])
    e["armement_minimal"] = e["type_engin"].map(arm["armement_minimal"])
    e["parti"] = e["date_depart"].notna()
    infos = i.set_index("id_intervention")[["famille", "date_premiere_alerte", "commune_insee", "centre_premier_appel"]]
    for col in infos.columns:
        e[f"inter_{col}"] = e["id_intervention"].map(infos[col])
    e["zone"] = e["centre"].map(cen["zone"]).fillna("")
    t["_prepare"] = True
    return t


def minutes(debut, fin):
    return (fin - debut).dt.total_seconds() / 60


# =============================================================================================
# Secret statistique : UNE seule fonction
# =============================================================================================

def masquer(valeur, n_suap, seuil=SEUIL_SECRET):
    """Toute case qui repose sur moins de 11 interventions de secours à personne s'affiche « < 11 »
   . Une case sans aucun secours à personne n'est pas concernée par la règle."""
    if 0 < n_suap < seuil:
        return f"< {seuil}"
    return valeur


def arrondi(v, d=2):
    if v is None or (isinstance(v, float) and (math.isnan(v) or math.isinf(v))):
        return None
    return round(float(v), d)


def cellule(m, stat, d=2):
    """Agrège un tableau de mesures en une case {v, n}, secret statistique appliqué.
    stat : moyenne, mediane, p90, taux (part de vrai, en %), compte (nombre de lignes), somme."""
    n = len(m)
    n_suap = int(m.loc[m["famille"] == "SSUAP", "id_intervention"].nunique()) if n else 0
    if n == 0:
        v = 0 if stat in ("compte", "somme") else None
    elif stat == "moyenne":
        v = arrondi(m["valeur"].mean(), d)
    elif stat == "mediane":
        v = arrondi(m["valeur"].median(), d)
    elif stat == "p90":
        v = arrondi(m["valeur"].quantile(0.9), d)
    elif stat == "taux":
        v = arrondi(100 * m["valeur"].astype(float).mean(), d)
    elif stat == "compte":
        v = n
    elif stat == "somme":
        v = arrondi(m["valeur"].sum(), d)
    else:
        raise ValueError(stat)
    return {"v": masquer(v, n_suap), "n": masquer(n, n_suap)}


# =============================================================================================
# Délais
# =============================================================================================

def mesures_decroche(t):
    """Délai de décroché (secondes) : présentation -> décroché, pour chaque appel décroché."""
    a = t["appels"]
    a = a[a["date_decroche"].notna()]
    return pd.DataFrame({"id_intervention": a["id_intervention"], "famille": "", "centre": "", "zone": "",
                         "date": a["date_presentation"],
                         "valeur": (a["date_decroche"] - a["date_presentation"]).dt.total_seconds()})


def premiers_appels(t):
    """Premier appel de chaque intervention (le plus tôt présenté parmi les « primo »)."""
    a = t["appels"]
    a = a[(a["primo_appel"] == "O") & (a["id_intervention"] != "")]
    return a.sort_values("date_presentation").drop_duplicates("id_intervention")


def mesures_traitement(t):
    """Traitement de l'alerte (secondes) : décroché du premier appel -> première alerte."""
    preparer(t)
    a = premiers_appels(t)
    a = a[a["date_decroche"].notna() & a["date_premiere_alerte"].notna()]
    fam = t["interventions"].set_index("id_intervention")["famille"]
    return pd.DataFrame({"id_intervention": a["id_intervention"], "famille": a["id_intervention"].map(fam),
                         "centre": "", "zone": "", "date": a["date_premiere_alerte"],
                         "valeur": (a["date_premiere_alerte"] - a["date_decroche"]).dt.total_seconds()})


def mesures_delai_depart(t):
    """Délai de départ (minutes), par couple intervention et centre : première alerte du centre ->
    départ de son premier engin. Seuls les couples où le centre est parti sont mesurés."""
    preparer(t)
    e = t["engins_engages"]
    g = e.groupby(["id_intervention", "centre"], as_index=False).agg(
        alerte=("date_alerte", "min"), depart=("date_depart", "min"), famille=("inter_famille", "first"), zone=("zone", "first"))
    g = g[g["depart"].notna()]
    return pd.DataFrame({"id_intervention": g["id_intervention"], "famille": g["famille"], "centre": g["centre"],
                         "zone": g["zone"], "date": g["alerte"], "valeur": minutes(g["alerte"], g["depart"])})


def premier_arrive(t):
    """Pour chaque intervention, l'engin arrivé le premier sur les lieux."""
    preparer(t)
    e = t["engins_engages"]
    e = e[e["date_sur_lieux"].notna()]
    return e.sort_values(["date_sur_lieux", "date_depart"]).drop_duplicates("id_intervention")


def mesures_acheminement(t):
    """Délai d'acheminement (minutes) du premier engin arrivé : son départ -> son arrivée."""
    p = premier_arrive(t)
    return pd.DataFrame({"id_intervention": p["id_intervention"], "famille": p["inter_famille"], "centre": p["centre"],
                         "zone": p["zone"], "date": p["date_alerte"], "valeur": minutes(p["date_depart"], p["date_sur_lieux"])})


def mesures_delai_intervention(t):
    """Délai d'intervention (minutes) : présentation du premier appel -> arrivée du premier engin.
    Rangé au centre de 1er appel du lieu (son secteur)."""
    preparer(t)
    i = t["interventions"]
    a = premiers_appels(t).set_index("id_intervention")["date_presentation"]
    i = i[i["date_premier_engin_sur_lieux"].notna() & i["id_intervention"].isin(a.index)]
    debut = i["id_intervention"].map(a)
    return pd.DataFrame({"id_intervention": i["id_intervention"], "famille": i["famille"], "centre": i["centre_premier_appel"],
                         "zone": i["zone"], "date": i["date_premiere_alerte"], "valeur": minutes(debut, i["date_premier_engin_sur_lieux"])})


def mesures_alerte_arrivee(t):
    """Délai sur zone (minutes) : première alerte -> premier engin sur les lieux (prompt secours
    compris), rangé au centre de 1er appel. C'est le délai du SDACR p. 70."""
    preparer(t)
    i = t["interventions"]
    i = i[i["date_premier_engin_sur_lieux"].notna()]
    return pd.DataFrame({"id_intervention": i["id_intervention"], "famille": i["famille"], "centre": i["centre_premier_appel"],
                         "zone": i["zone"], "date": i["date_premiere_alerte"],
                         "valeur": minutes(i["date_premiere_alerte"], i["date_premier_engin_sur_lieux"])})


def bassins_communes():
    """Bassin de risque de chaque commune (SDACR p. 69-70) : RI si 1 500 habitants ou plus, ou
    200 hab./km² ou plus, ou agglomération de Vesoul ; RM de 1 000 à 1 499 ; RF en dessous."""
    communes = lire_csv(PROPRE / "communes_70.csv")
    epci_vesoul = next(c["code_epci"] for c in communes if c["nom"] == "Vesoul")
    res = {}
    for c in communes:
        pop, dens = int(c["population"]), float(c["densite_hab_km2"] or 0)
        if pop >= 1500 or dens >= 200 or c["code_epci"] == epci_vesoul:
            res[c["code_insee"]] = "RI"
        elif pop >= 1000:
            res[c["code_insee"]] = "RM"
        else:
            res[c["code_insee"]] = "RF"
    return res


def delais_cibles():
    """Délai de référence (minutes) par bassin et famille (SDACR p. 70, option A : engin seul)."""
    cible = {}
    for o in lire_csv(PROPRE / "objectifs_delais_bassins.csv"):
        b, mission, moyen, option = o["bassin_risque"], o["mission"], o["moyen"], o["option"]
        if option not in ("seul",) and not option.startswith("option A"):
            continue
        fam = {"secours_a_personne": "SSUAP", "incendie": "INC", "secours_routier": "AVP"}.get(mission)
        if fam == "SSUAP" and moyen != "VSAV" or fam == "INC" and moyen != "engin pompe" or fam is None:
            continue
        cible[(b, fam)] = float(o["delai_max_min"])
    return cible


def perimetre_delais(t):
    """Interventions comptées dans le seuil de tolérance du SDACR (p. 70) : incendies, accidents,
    secours à personne, hors carences et relevages."""
    preparer(t)
    i = t["interventions"]
    return i[i["famille"].isin(["SSUAP", "INC", "AVP"]) & ~i["carence"] & ~i["relevage"]]


def mesures_hors_delai(t, bassins=None, cibles=None):
    """Hors délai (vrai/faux) : délai alerte -> premier engin au-delà du délai de référence du bassin
    de la commune. Une intervention sans aucune arrivée compte hors délai."""
    bassins = bassins if bassins is not None else bassins_communes()
    cibles = cibles if cibles is not None else delais_cibles()
    i = perimetre_delais(t)
    cible = pd.Series([cibles.get((bassins.get(c, "RF"), f)) for c, f in zip(i["commune_insee"], i["famille"])], index=i.index)
    delai = minutes(i["date_premiere_alerte"], i["date_premier_engin_sur_lieux"])
    return pd.DataFrame({"id_intervention": i["id_intervention"], "famille": i["famille"], "centre": i["centre_premier_appel"],
                         "zone": i["zone"], "date": i["date_premiere_alerte"], "valeur": ~(delai <= cible)})


def mesures_atteinte(t, bassins=None, cibles=None):
    """Objectif atteint (vrai/faux) : l'engin de référence de la nature arrive dans le délai de
    référence AVEC au moins son armement réglementaire (délai ET effectif, sur le modèle allemand)."""
    bassins = bassins if bassins is not None else bassins_communes()
    cibles = cibles if cibles is not None else delais_cibles()
    i = perimetre_delais(t)
    e = t["engins_engages"]
    complet = e[e["date_sur_lieux"].notna() & (e["effectif_depart"] >= e["armement_reglementaire"])]
    complet = complet[[ty in TYPES_REFERENCE.get(f, set()) for ty, f in zip(complet["type_engin"], complet["inter_famille"])]]
    arrivee = complet.groupby("id_intervention")["date_sur_lieux"].min()
    delai = minutes(i["date_premiere_alerte"], i["id_intervention"].map(arrivee))
    cible = pd.Series([cibles.get((bassins.get(c, "RF"), f)) for c, f in zip(i["commune_insee"], i["famille"])], index=i.index)
    return pd.DataFrame({"id_intervention": i["id_intervention"], "famille": i["famille"], "centre": i["centre_premier_appel"],
                         "zone": i["zone"], "date": i["date_premiere_alerte"], "valeur": delai <= cible})


# =============================================================================================
# Réponse des centres
# =============================================================================================

def mesures_depart_incomplet(t):
    """Départ incomplet (vrai/faux) pour chaque engin parti : effectif < armement réglementaire."""
    preparer(t)
    e = t["engins_engages"]
    e = e[e["parti"]]
    return pd.DataFrame({"id_intervention": e["id_intervention"], "famille": e["inter_famille"], "centre": e["centre"],
                         "zone": e["zone"], "date": e["date_alerte"], "valeur": e["effectif_depart"] < e["armement_reglementaire"]})


def mesures_depart_non_assure(t):
    """Départ non assuré (vrai/faux) pour chaque engin alerté : pas de date de départ."""
    preparer(t)
    e = t["engins_engages"]
    return pd.DataFrame({"id_intervention": e["id_intervention"], "famille": e["inter_famille"], "centre": e["centre"],
                         "zone": e["zone"], "date": e["date_alerte"], "valeur": ~e["parti"]})


def mesures_non_reponse(t):
    """Non-réponse en 1er appel (vrai/faux) pour chaque intervention du secteur d'un centre (hors
    opérations diverses et relevages, comme le SDACR p. 71) : aucun engin de ce centre n'est parti."""
    preparer(t)
    i = t["interventions"]
    i = i[(i["famille"] != "OD") & ~i["relevage"] & (i["centre_premier_appel"] != "HORS70")]
    e = t["engins_engages"]
    partis = set(zip(e.loc[e["parti"], "id_intervention"], e.loc[e["parti"], "centre"]))
    nr = [(x, c) not in partis for x, c in zip(i["id_intervention"], i["centre_premier_appel"])]
    return pd.DataFrame({"id_intervention": i["id_intervention"], "famille": i["famille"], "centre": i["centre_premier_appel"],
                         "zone": i["zone"], "date": i["date_premiere_alerte"], "valeur": nr})


def mesures_premier_arrive_cpi(t):
    """Premier arrivé (vrai/faux) : pour chaque intervention de la commune d'un CPI qui a eu une
    arrivée, l'engin arrivé le premier vient-il de ce CPI ?"""
    preparer(t)
    cen = t["nomenclature_centres"]
    cpi = cen[(cen["type"] == "CPI") & (cen["code_insee"] != "")]
    p = premier_arrive(t).set_index("id_intervention")["centre"]
    i = t["interventions"]
    lignes = []
    for code, insee, zone in zip(cpi["code_centre"], cpi["code_insee"], cpi["zone"]):
        sel = i[(i["commune_insee"] == insee) & i["id_intervention"].isin(p.index)]
        lignes.append(pd.DataFrame({"id_intervention": sel["id_intervention"], "famille": sel["famille"], "centre": code,
                                    "zone": zone, "date": sel["date_premiere_alerte"],
                                    "valeur": sel["id_intervention"].map(p) == code}))
    return pd.concat(lignes, ignore_index=True) if lignes else pd.DataFrame(columns=["id_intervention", "famille", "centre", "zone", "date", "valeur"])


def voisins_remplacants(t, code, _cache={}):
    """Quand le centre ne part pas sur son secteur, quels centres arrivent à sa place ?
    Pour chaque voisin : nombre de remplacements et délai moyen alerte -> arrivée."""
    if _cache.get("t") is not t:
        # Calcul commun à tous les centres, fait une seule fois par extraction.
        nr = mesures_non_reponse(t)
        nr = nr[nr["valeur"]]
        p = premier_arrive(t).set_index("id_intervention")
        i = t["interventions"].set_index("id_intervention")
        nr = nr[nr["id_intervention"].isin(p.index)]
        ids = nr["id_intervention"]
        _cache.update(t=t, df=pd.DataFrame({
            "id_intervention": ids.to_numpy(), "famille": nr["famille"].to_numpy(), "centre": nr["centre"].to_numpy(),
            "voisin": ids.map(p["centre"]).to_numpy(),
            "valeur": ((ids.map(i["date_premier_engin_sur_lieux"]) - ids.map(i["date_premiere_alerte"])).dt.total_seconds() / 60).to_numpy()}))
    df = _cache["df"]
    df = df[df["centre"] == code]
    res = []
    for v, g in df.groupby("voisin"):
        c = cellule(g, "moyenne", 1)
        res.append({"code": v, "remplacements": c["n"], "delai_moyen": c["v"], "_tri": len(g)})
    res.sort(key=lambda r: -r["_tri"])
    for r in res:
        del r["_tri"]
    return res


# =============================================================================================
# Activité
# =============================================================================================

def comptes_activite(t, quoi):
    """Une ligne par intervention marquée carence (quoi='carences') ou relevage (quoi='relevages'),
    ou par intervention (quoi='interventions'), rangée au centre de 1er appel."""
    preparer(t)
    i = t["interventions"]
    if quoi == "carences":
        i = i[i["carence"]]
    elif quoi == "relevages":
        i = i[i["relevage"]]
    return pd.DataFrame({"id_intervention": i["id_intervention"], "famille": i["famille"], "centre": i["centre_premier_appel"],
                         "zone": i["zone"], "date": i["date_premiere_alerte"], "valeur": 1})


def mesures_duree_engagement(t):
    """Durée d'engagement (minutes) de chaque engin parti : alerte -> retour disponible."""
    preparer(t)
    e = t["engins_engages"]
    e = e[e["parti"] & e["date_retour_dispo"].notna()]
    return pd.DataFrame({"id_intervention": e["id_intervention"], "famille": e["inter_famille"], "centre": e["centre"],
                         "zone": e["zone"], "date": e["date_alerte"], "valeur": minutes(e["date_alerte"], e["date_retour_dispo"])})


# =============================================================================================
# Disponibilité (plannings)
# =============================================================================================

def effectif_declare(t, debut, fin):
    """Effectif déclaré disponible de chaque centre, demi-heure par demi-heure, de `debut` à `fin`.
    Un agent compte dans une demi-heure s'il est déclaré au milieu de celle-ci (garde ou astreinte).
    Renvoie (dict centre -> tableau numpy, liste des instants de début de chaque demi-heure)."""
    p = t["plannings"]
    n = int((fin - debut) / DEMI_HEURE)
    decal = DEMI_HEURE / 2
    s0 = np.ceil(((p["date_debut"] - debut - decal) / DEMI_HEURE).to_numpy(dtype=float)).clip(0, n).astype(int)
    s1 = np.ceil(((p["date_fin"] - debut - decal) / DEMI_HEURE).to_numpy(dtype=float)).clip(0, n).astype(int)
    res = {}
    centres = p["centre"].to_numpy()
    for c in np.unique(centres):
        m = centres == c
        diff = np.zeros(n + 1, dtype=int)
        np.add.at(diff, s0[m], 1)
        np.add.at(diff, s1[m], -1)
        res[c] = np.cumsum(diff)[:n]
    instants = pd.date_range(debut, periods=n, freq="30min")
    return res, instants


def types_engins_par_centre(t):
    """Types d'engins de chaque centre, déduits de ce qu'il a engagé (l'extraction ObSIS ne contient
    pas l'inventaire des engins)."""
    e = t["engins_engages"]
    return {c: set(g) for c, g in e.groupby("centre")["type_engin"]}


def armable(compte, minimal):
    """Vrai pour chaque demi-heure où l'effectif déclaré atteint l'armement minimal."""
    return compte >= minimal


def ruptures_prevues(t, extraction, jours=7):
    """Créneaux à venir (après l'extraction, sur `jours` jours) où l'effectif déjà déclaré est
    inférieur à l'armement minimal d'un engin du centre. Créneaux consécutifs regroupés."""
    preparer(t)
    debut = pd.Timestamp(extraction).ceil("30min")
    fin = debut + pd.Timedelta(days=jours)
    comptes, instants = effectif_declare(t, debut, fin)
    arm = t["nomenclature_types_engins"].set_index("code_type")["armement_minimal"]
    types = types_engins_par_centre(t)
    cen = t["nomenclature_centres"].set_index("code_centre")
    res = []
    for c in sorted(set(types) & set(cen.index)):
        if cen.at[c, "type"] == "HORS70":
            continue
        compte = comptes.get(c, np.zeros(len(instants), dtype=int))
        for ty in TYPES_RUPTURE:
            if ty not in types[c]:
                continue
            manque = ~armable(compte, int(arm[ty]))
            k = 0
            while k < len(manque):
                if manque[k]:
                    j = k
                    while j < len(manque) and manque[j]:
                        j += 1
                    res.append({"centre": c, "type_engin": ty, "debut": instants[k], "fin": instants[j - 1] + DEMI_HEURE,
                                "creneaux": j - k, "declares_min": int(compte[k:j].min()), "armement_minimal": int(arm[ty]),
                                "horizon": "J+1" if instants[k] < debut + pd.Timedelta(days=1) else "J+7"})
                    k = j
                else:
                    k += 1
    return res


def heures_par_agent(t, debut, fin):
    """Heures déclarées par agent et par centre sur la période (garde et total), plannings coupés aux
    bornes de la période."""
    p = t["plannings"]
    d = p["date_debut"].clip(lower=debut, upper=fin)
    f = p["date_fin"].clip(lower=debut, upper=fin)
    h = (f - d).dt.total_seconds() / 3600
    df = pd.DataFrame({"id_agent": p["id_agent"], "centre": p["centre"], "statut": p["statut"], "heures": h,
                       "garde": h.where(p["type_disponibilite"] == "GARDE", 0.0)})
    return df.groupby(["id_agent", "centre", "statut"], as_index=False)[["heures", "garde"]].sum()


TRANCHES = [(0, 200), (200, 400), (400, 600), (600, 800), (800, 1000), (1000, None)]


def equite(heures):
    """Grille de l'enquête IGA-IGSC 2023, sur les volontaires (SPV) : répartition par tranches de
    200 h, part des heures assurée par les 10 % les plus présents, nombre au-dessus de 600 h (garde
    postée, et toutes disponibilités). `heures` : une ligne par volontaire (colonnes heures, garde)."""
    h = heures["heures"].to_numpy(dtype=float)
    g = heures["garde"].to_numpy(dtype=float)
    n, total = len(h), h.sum()
    tranches = []
    for bas, haut in TRANCHES:
        sel = (h >= bas) & (h < haut if haut is not None else True)
        tranches.append({"de": bas, "a": haut, "volontaires": int(sel.sum()),
                         "part_volontaires": arrondi(100 * sel.sum() / n, 1) if n else None,
                         "part_heures": arrondi(100 * h[sel].sum() / total, 1) if total else None})
    k = max(1, math.ceil(n / 10)) if n else 0
    top = np.sort(h)[::-1][:k].sum() if n else 0
    return {"volontaires": n, "heures_total": arrondi(total, 0), "mediane_heures": arrondi(np.median(h), 0) if n else None,
            "part_top10": arrondi(100 * top / total, 1) if total else None,
            "plus_de_600h_garde": int((g > 600).sum()), "plus_de_600h_total": int((h > 600).sum()), "tranches": tranches}


# =============================================================================================
# Séries officielles (SDACR 2026)
# =============================================================================================

def officiel():
    """Séries publiques du SDACR 2026, telles qu'extraites dans donnees/propre/ (avec leur page)."""
    o = {"delais": {}, "activite": {}, "carences": {}, "relevages": {}, "non_reponse": {}, "dispo": {}, "eor": {}, "spv": {}}
    for d in lire_csv(PROPRE / "delais_2021_2025.csv"):
        o["delais"].setdefault(d["mission"], []).append({"annee": int(d["annee"]), "valeur": float(d["delai_moyen_arrivee_1er_engin"])})
    for a in lire_csv(PROPRE / "activite_sdis70_2021_2025.csv"):
        o["activite"].setdefault(a["type"], []).append({"annee": int(a["annee"]), "valeur": int(a["interventions"])})
    o["carences"] = [{"annee": int(c["annee"]), "valeur": int(c["carences"])} for c in lire_csv(PROPRE / "carences_ambulancieres_2021_2025.csv")]
    o["relevages"] = [{"annee": int(c["annee"]), "valeur": int(c["relevages"])} for c in lire_csv(PROPRE / "relevages_2021_2025.csv")]
    for n in lire_csv(PROPRE / "non_reponse_1er_appel_2025.csv"):
        o["non_reponse"][normaliser(n["centre"])] = {"sollicitations": int(n["operations_secteur"]), "non_assurees": int(n["operations_non_assurees"]),
                                                      "taux": float(n["taux_non_assurees_pct"])}
    for d in lire_csv(PROPRE / "disponibilite_demi_heure.csv"):
        h = int(d["heure_debut"][:2]) * 2 + (d["heure_debut"][3:] == "30")
        cle = o["dispo"].setdefault(d["code_sdacr"], {})
        serie = cle.setdefault(f"{d['indicateur']}|{d['type_jour']}", [None] * 48)
        serie[h] = float(d["valeur"]) if d["valeur"] else None
        o["eor"][d["code_sdacr"]] = int(d["eor"])
    for s in lire_csv(PROPRE / "effectifs_spv_par_centre_2020_2026.csv"):
        o["spv"][normaliser(s["centre"])] = {"2020": int(s["spv_2020"]) if s["spv_2020"] else None,
                                            "2026": int(s["spv_2026"]) if s["spv_2026"] else None, "page": s["page_source"]}
    return o


def cherche(dico, nom):
    """Rapproche un nom de centre de l'extraction d'une clé normalisée du SDACR."""
    k = normaliser(nom)
    if k in dico:
        return dico[k]
    return next((v for c, v in dico.items() if c.startswith(k[:8]) or k.startswith(c[:8])), None)


def potentiel_officiel(o, codes_cis):
    """Potentiel de jour et de nuit publié : somme sur les 28 centres de l'effectif moyen disponible
    (SDACR p. 75-76), semaine et week-end pondérés 5/7 et 2/7."""
    res = {}
    for nom, sel in (("jour", range(JOUR_DEBUT, JOUR_FIN)), ("nuit", [h for h in range(48) if not JOUR_DEBUT <= h < JOUR_FIN])):
        total = 0.0
        for c in codes_cis:
            d = o["dispo"].get(c)
            if not d:
                continue
            sem = [v for h, v in enumerate(d["effectif_moyen_disponible|semaine"]) if h in sel and v is not None]
            we = [v for h, v in enumerate(d["effectif_moyen_disponible|week-end"]) if h in sel and v is not None]
            total += (5 * np.mean(sem) + 2 * np.mean(we)) / 7
        res[nom] = arrondi(total, 1)
    return res


# =============================================================================================
# Assemblage des fichiers de l'écran
# =============================================================================================

def par_mois(m, stat, d=2):
    """Une case par mois de la période (clé « AAAA-MM »)."""
    if m.empty:
        return {}
    mois = m["mois"] if "mois" in m else m["date"].dt.strftime("%Y-%m")
    return {k: cellule(g, stat, d) for k, g in m.groupby(mois)}


def libelle_date(d):
    return pd.Timestamp(d).strftime("%d/%m/%Y à %H h %M")


def calculer(t, rapport_import=None, maintenant=None):
    """Calcule tout ce que l'écran affiche. Renvoie {nom de fichier: contenu JSON}."""
    # Une moyenne sur une case vide (ex. un jour de la semaine absent d'une période courte) vaut
    # « pas de valeur » (null dans le JSON) : l'avertissement de numpy n'apporte rien.
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        return _calculer(t, rapport_import, maintenant)


def _calculer(t, rapport_import=None, maintenant=None):
    preparer(t)
    man = t["manifeste"]
    nature = man.get("nature", "simule")
    debut = pd.Timestamp(man["periode_debut"])
    fin = pd.Timestamp(man["periode_fin"])
    extraction = pd.Timestamp(man["date_extraction"])
    cen = t["nomenclature_centres"]
    centres = cen[cen["type"] != "HORS70"].copy()
    cis = centres[centres["type"].isin(["CIP", "CI"])]["code_centre"].tolist()
    o = officiel()
    arm = t["nomenclature_types_engins"].set_index("code_type")["armement_minimal"]
    types = types_engins_par_centre(t)
    catalogue = json.loads(CATALOGUE.read_text(encoding="utf-8"))
    obj = {i["id"]: i["objectif"] for i in catalogue["indicateurs"]}

    bassins, cibles = bassins_communes(), delais_cibles()
    M = {
        "delai_depart": (mesures_delai_depart(t), "mediane"),
        "delai_depart_p90": (mesures_delai_depart(t), "p90"),
        "acheminement": (mesures_acheminement(t), "moyenne"),
        "delai_intervention": (mesures_delai_intervention(t), "moyenne"),
        "alerte_arrivee": (mesures_alerte_arrivee(t), "moyenne"),
        "hors_delai": (mesures_hors_delai(t, bassins, cibles), "taux"),
        "taux_atteinte": (mesures_atteinte(t, bassins, cibles), "taux"),
        "depart_incomplet": (mesures_depart_incomplet(t), "taux"),
        "depart_non_assure": (mesures_depart_non_assure(t), "taux"),
        "non_reponse": (mesures_non_reponse(t), "taux"),
        "carences": (comptes_activite(t, "carences"), "compte"),
        "relevages": (comptes_activite(t, "relevages"), "compte"),
        "interventions": (comptes_activite(t, "interventions"), "compte"),
        "duree_engagement": (mesures_duree_engagement(t), "moyenne"),
    }
    # Le délai sur zone du SDACR (p. 70) réunit secours à personne et incendie.
    aa = M["alerte_arrivee"][0]
    M["delai_sur_zone"] = (aa[aa["famille"].isin(FAMILLES_DELAI)].copy(), "moyenne")
    for m, _stat in M.values():
        m["mois"] = m["date"].dt.strftime("%Y-%m")
    # Mesures regroupées par centre et par zone une fois pour toutes (sinon le calcul est très lent).
    vide = {cle: m.iloc[0:0] for cle, (m, _s) in M.items()}
    par_centre = {cle: dict(tuple(m.groupby("centre"))) for cle, (m, _s) in M.items()}
    par_zone = {cle: dict(tuple(m.groupby("zone"))) for cle, (m, _s) in M.items()}
    premier_cpi = mesures_premier_arrive_cpi(t)
    dec, trait = mesures_decroche(t), mesures_traitement(t)

    # Plannings de la période : effectif déclaré par demi-heure.
    comptes, instants = effectif_declare(t, debut, fin)
    jour_sem = instants.dayofweek.to_numpy()
    demi = (instants.hour * 2 + instants.minute // 30).to_numpy()
    weekend = jour_sem >= 5
    est_jour = (demi >= JOUR_DEBUT) & (demi < JOUR_FIN)
    mois_slot = instants.strftime("%Y-%m").to_numpy()
    zero = np.zeros(len(instants), dtype=int)

    def dispo_centre(c):
        cpt = comptes.get(c, zero)
        r = {"poj_jour": arrondi(cpt[est_jour].mean(), 1), "poj_nuit": arrondi(cpt[~est_jour].mean(), 1)}
        for ty in ("VSAV", "FPT", "VPS"):
            if ty in types.get(c, set()):
                r[f"armable_{ty.lower()}"] = arrondi(100 * armable(cpt, int(arm[ty])).mean(), 1)
        return r

    heures = heures_par_agent(t, debut, fin)
    spv = heures[heures["statut"] == "SPV"]

    nom_centre = dict(zip(cen["code_centre"], cen["nom"]))
    meta = {
        "nature": nature,
        "libelle_nature": "DONNÉES SIMULÉES" if nature == "simule" else "Données réelles du SDIS",
        "source": man.get("source", ""),
        "source_sga": man.get("source_sga", ""),
        "periode_debut": debut.strftime("%d/%m/%Y"),
        "periode_fin": (fin - pd.Timedelta(seconds=1)).strftime("%d/%m/%Y"),
        "date_extraction": extraction.isoformat(),
        "date_extraction_libelle": libelle_date(extraction),
        "calcule_le": (maintenant or datetime.now()).isoformat(timespec="seconds"),
        "seuil_secret": SEUIL_SECRET,
        "version_catalogue": catalogue["version"],
        "import": None if rapport_import is None else {
            "verdict": rapport_import.get("verdict"), "statut": rapport_import.get("statut"),
            "date": rapport_import.get("debut"), "bloquants": rapport_import.get("bloquants"),
            "attentions": rapport_import.get("attentions"), "fichier": rapport_import.get("fichier"),
            "constats": [{"libelle": c["libelle"], "gravite": c["gravite"], "nb": c["nb"], "total": c["total"]}
                         for c in rapport_import.get("constats", []) if c["gravite"] != "ok"]},
        "sources_officielles": "SDACR 2026 du SDIS 70 (document du 18/06/2026)",
    }

    # --- Département : les 8 tuiles ----------------------------------------------------------
    mois_liste = sorted(set(mois_slot))

    def serie_mensuelle(cle):
        m, stat = M[cle]
        pm = par_mois(m, stat)
        return [{"mois": k, **pm.get(k, {"v": None, "n": 0})} for k in mois_liste]

    def potentiel_mois(jour):
        total = sum((comptes.get(c, zero) for c in cis), zero)
        sel = est_jour if jour else ~est_jour
        return [{"mois": k, "v": arrondi(total[sel & (mois_slot == k)].mean(), 1), "n": None} for k in mois_liste]

    pot_off = potentiel_officiel(o, cis)
    eor_total = sum(o["eor"].get(c, 0) for c in cis)
    total_cis = sum((comptes.get(c, zero) for c in cis), zero)
    nr_off = sum(v["non_assurees"] for v in o["non_reponse"].values()), sum(v["sollicitations"] for v in o["non_reponse"].values())
    annee = int(extraction.year if extraction.month > 1 else extraction.year - 1)
    # « annee » : la dernière année complète couverte (2025 pour le jeu simulé).
    tuiles = [
        {"id": "delai_sur_zone", "nom": "Délai sur zone", "unite": "min", "sens": "plus_bas_mieux", "catalogue": "delai_alerte_arrivee",
         "aide": "Moyenne de l'alerte à l'arrivée du 1er engin, secours à personne et incendie",
         "simule": {"serie": serie_mensuelle("delai_sur_zone"), "annee": cellule(*M["delai_sur_zone"])},
         "officiel": {"serie": o["delais"]["moyenne"], "source": "SDACR 2026, p. 70"},
         "objectif": obj["delai_alerte_arrivee"]},
        {"id": "hors_delai", "nom": "Hors délai", "unite": "%", "sens": "plus_bas_mieux", "catalogue": "hors_delai",
         "aide": "Part des interventions arrivées après le délai de référence du bassin",
         "simule": {"serie": serie_mensuelle("hors_delai"), "annee": cellule(*M["hors_delai"])},
         "officiel": None, "officiel_note": "Non publié en chiffre ; SDACR p. 71 : « proche des 15 % »",
         "objectif": obj["hors_delai"]},
        {"id": "non_reponse", "nom": "Non-réponse 1er appel", "unite": "%", "sens": "plus_bas_mieux", "catalogue": "non_reponse",
         "aide": "Interventions où le centre du secteur n'est pas parti",
         "simule": {"serie": serie_mensuelle("non_reponse"), "annee": cellule(*M["non_reponse"])},
         "officiel": {"serie": [{"annee": 2025, "valeur": arrondi(100 * nr_off[0] / nr_off[1], 1)}], "source": "SDACR 2026, p. 71 (1 076 sur 15 620)"},
         "objectif": None},
        {"id": "depart_incomplet", "nom": "Départs incomplets", "unite": "%", "sens": "plus_bas_mieux", "catalogue": "depart_incomplet",
         "aide": "Engins partis sous leur armement réglementaire",
         "simule": {"serie": serie_mensuelle("depart_incomplet"), "annee": cellule(*M["depart_incomplet"])},
         "officiel": None, "officiel_note": "Non publié par le SDIS 70", "objectif": None},
        {"id": "potentiel_jour", "nom": "Potentiel de jour", "unite": "pompiers", "sens": "plus_haut_mieux", "catalogue": "poj_realise",
         "aide": "Pompiers déclarés disponibles en moyenne, 7 h - 19 h, 28 centres du corps départemental",
         "simule": {"serie": potentiel_mois(True), "annee": {"v": arrondi(total_cis[est_jour].mean(), 1), "n": None}},
         "officiel": {"serie": [{"annee": 2025, "valeur": pot_off["jour"]}], "source": "SDACR 2026, p. 75-76 (somme des effectifs moyens)"},
         "objectif": {"valeur": eor_total, "nature": "objectif", "libelle": f"somme des EOR des 28 centres : {eor_total} (SDACR p. 75)"}},
        {"id": "potentiel_nuit", "nom": "Potentiel de nuit", "unite": "pompiers", "sens": "plus_haut_mieux", "catalogue": "poj_realise",
         "aide": "Pompiers déclarés disponibles en moyenne, 19 h - 7 h, 28 centres du corps départemental",
         "simule": {"serie": potentiel_mois(False), "annee": {"v": arrondi(total_cis[~est_jour].mean(), 1), "n": None}},
         "officiel": {"serie": [{"annee": 2025, "valeur": pot_off["nuit"]}], "source": "SDACR 2026, p. 75-76 (somme des effectifs moyens)"},
         "objectif": {"valeur": eor_total, "nature": "objectif", "libelle": f"somme des EOR des 28 centres : {eor_total} (SDACR p. 75)"}},
        {"id": "carences", "nom": "Carences", "unite": "interventions", "sens": "plus_bas_mieux", "catalogue": "carences",
         "aide": "Carences ambulancières : le SDIS remplace un transporteur privé",
         "simule": {"serie": serie_mensuelle("carences"), "annee": cellule(*M["carences"])},
         "officiel": {"serie": o["carences"], "source": "SDACR 2026, p. 101"},
         "objectif": {**obj["carences"], "valeur_mensuelle": arrondi(obj["carences"]["valeur"] / 12, 0)}},
        {"id": "relevages", "nom": "Relevages", "unite": "interventions", "sens": "plus_bas_mieux", "catalogue": "relevages",
         "aide": "Relevages de personnes, en hausse de 81\u00a0% en cinq ans (SDACR p. 102)",
         "simule": {"serie": serie_mensuelle("relevages"), "annee": cellule(*M["relevages"])},
         "officiel": {"serie": o["relevages"], "source": "SDACR 2026, p. 102"}, "objectif": None},
    ]
    # Délai de départ médian du département, demi-heure par demi-heure (l'indicateur central).
    md = M["delai_depart"][0]
    jj = (md["date"].dt.dayofweek >= 5).to_numpy()
    hh = (md["date"].dt.hour * 2 + md["date"].dt.minute // 30).to_numpy()
    depart_48 = {nomj: [cellule(md[(jj == w) & (hh == h)], "mediane", 2)["v"] for h in range(48)]
                 for nomj, w in (("semaine", False), ("week-end", True))}
    departement = {
        "annee": annee, "tuiles": tuiles, "delai_depart_48": depart_48,
        "autres": {
            "delai_decroche_s": cellule(dec.assign(famille=""), "moyenne", 1),
            "traitement_alerte_s": cellule(trait, "moyenne", 0),
            "traitement_alerte_p90_s": cellule(trait, "p90", 0),
            "delai_depart_min": cellule(*M["delai_depart"]),
            "delai_depart_p90_min": cellule(*M["delai_depart_p90"]),
            "acheminement_min": cellule(*M["acheminement"]),
            "delai_intervention_min": cellule(*M["delai_intervention"]),
            "taux_atteinte_pct": cellule(*M["taux_atteinte"]),
            "depart_non_assure_pct": cellule(*M["depart_non_assure"]),
            "duree_engagement_min": cellule(*M["duree_engagement"]),
            "interventions": cellule(*M["interventions"]),
            "alerte_arrivee_par_famille": {f: cellule(aa[aa["famille"] == f], "moyenne") for f in ("SSUAP", "INC", "AVP", "OD", "RTN")},
        },
        "officiel_delais": o["delais"], "officiel_activite": o["activite"],
    }

    # --- Centres : classement et fiches --------------------------------------------------------
    def chiffres(groupes, cle_groupe):
        """Toutes les cases d'un périmètre (centre ou zone) pour l'année."""
        return {cle: cellule(groupes[cle].get(cle_groupe, vide[cle]), stat) for cle, (_m, stat) in M.items()}

    liste, fiches = [], {}
    for c, nom, typ, zone, insee in zip(centres["code_centre"], centres["nom"], centres["type"], centres["zone"], centres["code_insee"]):
        ch = chiffres(par_centre, c)
        ch["premier_arrive_cpi"] = cellule(premier_cpi[premier_cpi["centre"] == c], "taux") if typ == "CPI" else None
        h_c = spv[spv["centre"] == c]
        eq = equite(h_c)
        ch.update({k: {"v": v, "n": None} for k, v in dispo_centre(c).items()})
        ch["equite_top10"] = {"v": eq["part_top10"], "n": eq["volontaires"]}
        nr_o = cherche(o["non_reponse"], nom)
        spv_o = cherche(o["spv"], nom)
        off = {"non_reponse": None if nr_o is None else {**nr_o, "source": "SDACR 2026, p. 71"},
               "spv": None if spv_o is None else {**spv_o, "source": f"SDACR 2026, p. {spv_o['page']}"},
               "eor": o["eor"].get(c),
               "dispo": None if c not in o["dispo"] else {**o["dispo"][c], "source": "SDACR 2026, p. 75-77"}}
        liste.append({"code": c, "nom": nom, "type": typ, "zone": zone, "chiffres": ch,
                      "officiel": {"non_reponse": None if nr_o is None else nr_o["taux"],
                                   "effectif_moyen": None if c not in o["dispo"] else arrondi(np.nanmean(
                                       [v for k, s in o["dispo"][c].items() if k.startswith("effectif") for v in s if v is not None]), 1)}})
        # Heatmaps : disponibilité déclarée par jour de la semaine et demi-heure ; délai de départ
        # médian par type de jour et demi-heure (secret statistique appliqué case par case).
        cpt = comptes.get(c, zero)
        dispo_7x48 = [[arrondi(cpt[(jour_sem == j) & (demi == h)].mean(), 1) for h in range(48)] for j in range(7)]
        md = par_centre["delai_depart"].get(c, vide["delai_depart"])
        dd = md["date"]
        jj = (dd.dt.dayofweek >= 5).to_numpy()
        hh = (dd.dt.hour * 2 + dd.dt.minute // 30).to_numpy()
        depart_2x48 = [[cellule(md[(jj == bool(w)) & (hh == h)], "mediane", 1) for h in range(48)] for w in (0, 1)]
        # Même chose par tranches de 2 heures : moins de cases masquées pour les petits centres.
        depart_2x12 = [[cellule(md[(jj == bool(w)) & (hh // 4 == b)], "mediane", 1) for b in range(12)] for w in (0, 1)]
        armable_courbes = {}
        for ty in ("VSAV", "FPT", "VPS"):
            if ty in types.get(c, set()):
                a = armable(cpt, int(arm[ty]))
                armable_courbes[ty] = {"semaine": [arrondi(100 * a[(~weekend) & (demi == h)].mean(), 1) for h in range(48)],
                                       "week-end": [arrondi(100 * a[weekend & (demi == h)].mean(), 1) for h in range(48)]}
        evolution = []
        for k in mois_liste:
            ligne = {"mois": k}
            for cle in ("delai_depart", "non_reponse", "depart_incomplet", "alerte_arrivee"):
                m = par_centre[cle].get(c, vide[cle])
                ligne[cle] = cellule(m[m["mois"] == k], M[cle][1], 1)
            ligne["poj_jour"] = arrondi(cpt[est_jour & (mois_slot == k)].mean(), 1)
            ligne["poj_nuit"] = arrondi(cpt[~est_jour & (mois_slot == k)].mean(), 1)
            evolution.append(ligne)
        voisins = voisins_remplacants(t, c)
        for v in voisins:
            v["nom"] = nom_centre.get(v["code"], v["code"])
        fiches[c] = {"code": c, "nom": nom, "type": typ, "zone": zone, "commune": insee, "engins": sorted(types.get(c, [])),
                     "chiffres": ch, "officiel": off, "dispo_7x48": dispo_7x48, "depart_2x48": depart_2x48, "depart_2x12": depart_2x12,
                     "armable": armable_courbes, "evolution": evolution, "voisins": voisins[:6], "equite": eq}

    # --- Zones (les compagnies du SDIS ne sont pas publiées : zones de la carte p. 50) ---------
    zones = []
    for z in sorted(set(centres["zone"]) - {"", "hors"}):
        codes = centres.loc[centres["zone"] == z, "code_centre"].tolist()
        ch = chiffres(par_zone, z)
        total = sum((comptes.get(c, zero) for c in codes), zero)
        cis_z = [c for c in codes if c in cis]
        vsav = [c for c in cis_z if "VSAV" in types.get(c, set())]
        # Disponibilité jour et nuit, semaine et week-end (présentation du service du Hampshire).
        grille = {}
        for wnom, wsel in (("semaine", ~weekend), ("week-end", weekend)):
            for jnom, jsel in (("jour", est_jour), ("nuit", ~est_jour)):
                sel = wsel & jsel
                part = np.mean([armable(comptes.get(c, zero), int(arm["VSAV"]))[sel].mean() for c in vsav]) if vsav else None
                grille[f"{wnom}|{jnom}"] = {"poj": arrondi(total[sel].mean(), 1), "vsav_armable": arrondi(100 * part, 1) if part is not None else None}
        evolution = []
        for k in mois_liste:
            ligne = {"mois": k}
            for cle in ("delai_sur_zone", "non_reponse", "hors_delai", "depart_incomplet"):
                m = par_zone[cle].get(z, vide[cle])
                ligne[cle] = cellule(m[m["mois"] == k], M[cle][1], 1)
            evolution.append(ligne)
        zones.append({"zone": z, "nom": f"Zone {z}", "centres": codes, "chiffres": ch, "grille": grille, "evolution": evolution,
                      "equite": equite(spv[spv["centre"].isin(codes)].groupby("id_agent", as_index=False)[["heures", "garde"]].sum())})

    # --- Ruptures à venir ----------------------------------------------------------------------
    ruptures = ruptures_prevues(t, extraction)
    rupt = {"date_extraction": extraction.isoformat(), "horizon_jours": 7,
            "resume": {"J+1": sum(r["horizon"] == "J+1" for r in ruptures), "J+7": len(ruptures),
                       "centres_J+1": len({r["centre"] for r in ruptures if r["horizon"] == "J+1"}),
                       "centres_J+7": len({r["centre"] for r in ruptures})},
            "ruptures": [{**r, "nom": nom_centre.get(r["centre"], r["centre"]), "debut": r["debut"].isoformat(), "fin": r["fin"].isoformat()}
                         for r in ruptures]}

    # --- Équité ----------------------------------------------------------------------------------
    eq_dep = equite(spv.groupby("id_agent", as_index=False)[["heures", "garde"]].sum())
    eq_centres = [{"code": c["code"], "nom": c["nom"], "type": c["type"], **{k: v for k, v in fiches[c["code"]]["equite"].items() if k != "tranches"}}
                  for c in liste]

    return {
        "meta.json": meta,
        "catalogue.json": catalogue,
        "departement.json": departement,
        "centres.json": {"annee": annee, "centres": liste},
        "zones.json": {"zones": zones, "note": "Les compagnies du SDIS 70 ne sont pas publiées. Zones « est » et « ouest » "
                       "de la carte du SDACR p. 50 (non légendée) ; chaque CPI suit le centre auquel il est rattaché (sdis70.fr)."},
        "ruptures.json": rupt,
        "equite.json": {"departement": eq_dep, "centres": eq_centres},
        **{f"centre/{c}.json": f for c, f in fiches.items()},
    }


def nettoyer_json(x):
    """Rend tout sérialisable (numpy, NaN -> null)."""
    if isinstance(x, dict):
        return {str(k): nettoyer_json(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [nettoyer_json(v) for v in x]
    if isinstance(x, (np.integer,)):
        return int(x)
    if isinstance(x, (np.floating, float)):
        return None if math.isnan(float(x)) or math.isinf(float(x)) else float(x)
    if isinstance(x, (np.bool_,)):
        return bool(x)
    if isinstance(x, (pd.Timestamp, datetime)):
        return x.isoformat()
    return x


def ecrire(fichiers, sortie):
    """Écrit les fichiers dans un dossier neuf, puis le met en place d'un coup (l'écran ne voit
    jamais un mélange d'ancien et de nouveau)."""
    sortie = Path(sortie)
    tmp = sortie.with_name(sortie.name + ".nouveau")
    if tmp.exists():
        shutil.rmtree(tmp)
    for nom, contenu in fichiers.items():
        f = tmp / nom
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(nettoyer_json(contenu), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    ancien = sortie.with_name(sortie.name + ".ancien")
    if ancien.exists():
        shutil.rmtree(ancien)
    if sortie.exists():
        sortie.rename(ancien)
    tmp.rename(sortie)
    if ancien.exists():
        shutil.rmtree(ancien)


def main():
    base = SORTIE / "base"
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else base / "courante"
    sortie = Path(sys.argv[2]) if len(sys.argv) > 2 else RACINE / "web" / "public" / "donnees" / "indicateurs"
    if not source.exists():
        sys.exit(f"Aucune extraction acceptée dans {source} : lancer d'abord « python -m ingestion <extraction> ».")
    rapport = base / "dernier_rapport.json"
    rapport = json.loads(rapport.read_text(encoding="utf-8")) if rapport.exists() else None
    t = charger(source)
    fichiers = calculer(t, rapport)
    ecrire(fichiers, sortie)
    print(f"{len(fichiers)} fichiers écrits dans {sortie}")


if __name__ == "__main__":
    main()
