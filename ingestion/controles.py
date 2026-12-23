"""Les contrôles d'une extraction ObSIS avant import.

Chaque contrôle reçoit l'extraction lue (tables en texte brut, sans conversion) et rend un ou
plusieurs « constats » : un dictionnaire avec un code, un libellé, une gravité (bloquant, attention
ou ok), des chiffres et au plus 5 exemples (identifiants ou numéros de ligne, jamais une valeur
suspecte recopiée en entier : un nom repéré ne doit pas finir dans le rapport).

| Contrôle                                  | Gravité                                  |
|-------------------------------------------|------------------------------------------|
| Fichiers présents, schéma exact, types    | bloquant                                 |
| Aucune donnée nominative, aucun texte libre| bloquant                                |
| Horodatages dans l'ordre                  | bloquant au-delà de 1 % des lignes       |
| Codes connus (centres, natures, communes) | bloquant au-delà de 0,5 %                |
| Doublons, références orphelines           | bloquant                                 |
| Volume du jour / 28 jours précédents      | attention sous la moitié                 |
| Délais aberrants (plus de 3 h, route nulle)| attention                               |
| Continuité (jour sans aucune intervention)| attention                                |
"""
import json
import re
import sys
from pathlib import Path

import pandas as pd

from .verdict import ATTENTION, BLOQUANT, RAS

RACINE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RACINE / "calcul"))
from format_obsis import (  # noqa: E402  (format partagé avec le calcul, défini une seule fois)
    CODES_FIXES, COLONNES_INTERDITES, FORMAT_HORODATAGE, NOMENCLATURES, TABLES, VERSION_FORMAT,
)

SEUIL_ORDRE = 0.01        # 1 % de lignes aux horodatages inversés
SEUIL_CODES = 0.005       # 0,5 % de codes inconnus
SEUIL_VOLUME = 0.5        # moins de la moitié du volume habituel
DELAI_MAX_S = 3 * 3600    # 3 heures

RE_EMPREINTE = re.compile(r"^[0-9a-f]{16,64}$")
RE_HORODATAGE = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")
RE_INSEE = re.compile(r"^(\d{5}|2[AB]\d{3})$")
RE_ENTIER = re.compile(r"^\d+$")
# Motifs de données nominatives : téléphone, courriel, adresse, « Prénom Nom ».
RE_TELEPHONE = r"(?:(?:\+33|0033|\b0)\s?[1-9](?:[\s.-]?\d{2}){4})"
RE_COURRIEL = r"[\w.+-]+@[\w-]+\.[\w.]+"
RE_ADRESSE = r"\b\d{1,4}\s*(?:bis|ter)?\s*,?\s*(?:rue|avenue|av\.|boulevard|bd|chemin|route|place|impasse|allée|allee|quai|cours|lotissement|lieu-dit)\b"
RE_NOM = r"^[A-ZÀ-Ý][a-zà-ÿ'-]+\s+[A-ZÀ-Ý][A-Za-zà-ÿ'-]+$"


def constat(code, libelle, gravite, nb=0, total=0, exemples=(), detail=""):
    return {"code": code, "libelle": libelle, "gravite": gravite, "nb": int(nb), "total": int(total),
            "taux": round(nb / total, 6) if total else 0.0, "exemples": [str(x) for x in list(exemples)[:5]],
            "detail": detail}


# ---------------------------------------------------------------------------------------------
# Lecture
# ---------------------------------------------------------------------------------------------

def lire_extraction(dossier):
    """Lit un dossier d'extraction en texte brut (aucune conversion : les contrôles portent sur ce
    qui est réellement écrit). Renvoie {"tables": {...}, "nomenclatures": {...}, "manifeste": {...},
    "manquants": [...]}"""
    dossier = Path(dossier)
    lu = {"tables": {}, "nomenclatures": {}, "manifeste": None, "manquants": []}
    for nom in TABLES:
        f = dossier / f"{nom}.csv"
        if f.exists():
            lu["tables"][nom] = pd.read_csv(f, dtype=str, keep_default_na=False, na_filter=False)
        else:
            lu["manquants"].append(f.name)
    for nom in NOMENCLATURES:
        f = dossier / f"nomenclature_{nom}.csv"
        if f.exists():
            lu["nomenclatures"][nom] = pd.read_csv(f, dtype=str, keep_default_na=False, na_filter=False)
        else:
            lu["manquants"].append(f.name)
    m = dossier / "manifeste.json"
    if m.exists():
        lu["manifeste"] = json.loads(m.read_text(encoding="utf-8"))
    else:
        lu["manquants"].append("manifeste.json")
    return lu


def en_date(serie):
    """Texte -> date (NaT pour une case vide ou illisible)."""
    return pd.to_datetime(serie.where(serie != ""), format=FORMAT_HORODATAGE, errors="coerce")


# ---------------------------------------------------------------------------------------------
# Contrôles bloquants
# ---------------------------------------------------------------------------------------------

def controle_fichiers(lu):
    if lu["manquants"]:
        return [constat("fichiers", "Fichiers attendus présents", BLOQUANT, len(lu["manquants"]),
                        len(TABLES) + len(NOMENCLATURES) + 1, lu["manquants"])]
    m = lu["manifeste"]
    if m.get("format") != VERSION_FORMAT:
        return [constat("fichiers", "Version du format", BLOQUANT, 1, 1, [str(m.get("format"))],
                        f"format attendu : {VERSION_FORMAT}")]
    return [constat("fichiers", "Fichiers attendus présents", RAS, 0, len(TABLES) + len(NOMENCLATURES) + 1)]


def controle_schema(lu):
    """Colonnes exactes (noms et ordre) et type de chaque case. Une colonne en plus est refusée :
    c'est par là qu'arriverait un champ de texte libre."""
    constats = []
    for nom, colonnes in TABLES.items():
        df = lu["tables"].get(nom)
        if df is None:
            continue
        if list(df.columns) != list(colonnes):
            en_trop = [c for c in df.columns if c not in colonnes]
            absentes = [c for c in colonnes if c not in df.columns]
            constats.append(constat("schema", f"Colonnes de la table {nom}", BLOQUANT, len(en_trop) + len(absentes) or 1,
                                    len(colonnes), [f"en trop : {c}" for c in en_trop] + [f"absente : {c}" for c in absentes]))
            continue
        fautes, exemples = 0, []
        for col, typ in colonnes.items():
            facultatif = typ.endswith("?")
            typ = typ.rstrip("?")
            s = df[col]
            vide = s == ""
            if typ == "empreinte":
                ok = s.str.match(RE_EMPREINTE)
            elif typ == "horodatage":
                ok = s.str.match(RE_HORODATAGE) & en_date(s).notna()
            elif typ == "entier":
                ok = s.str.match(RE_ENTIER)
            elif typ == "insee":
                ok = s.str.match(RE_INSEE)
            elif typ == "on":
                ok = s.isin(["O", "N"])
            else:   # code : la valeur est contrôlée par controle_codes (seuil de 0,5 %)
                ok = ~vide
            mauvais = ~(ok | (vide & facultatif))
            n = int(mauvais.sum())
            if n:
                fautes += n
                exemples += [f"{col}, ligne {i + 2}" for i in df.index[mauvais][:2]]
        constats.append(constat("schema", f"Types des cases, table {nom}", BLOQUANT if fautes else RAS,
                                fautes, len(df) * len(colonnes), exemples))
    for nom, colonnes in NOMENCLATURES.items():
        df = lu["nomenclatures"].get(nom)
        if df is not None and list(df.columns) != colonnes:
            constats.append(constat("schema", f"Colonnes de la nomenclature {nom}", BLOQUANT, 1, len(colonnes),
                                    [c for c in df.columns if c not in colonnes]))
    return constats


def controle_nominatif(lu):
    """Aucune donnée nominative ni texte libre : noms de colonnes interdits, puis recherche dans
    toutes les cases texte d'un téléphone, d'un courriel, d'une adresse ou d'un « Prénom Nom »."""
    constats = []
    interdites = []
    for groupe in ("tables", "nomenclatures"):
        for nom, df in lu[groupe].items():
            for col in df.columns:
                mots = re.split(r"[_\s]+", col.lower())
                if col.lower() in COLONNES_INTERDITES or (groupe == "tables" and any(m in COLONNES_INTERDITES for m in mots)):
                    if not (groupe == "nomenclatures" and col in sum(NOMENCLATURES.values(), [])):
                        interdites.append(f"{nom}.{col}")
    constats.append(constat("nominatif", "Aucune colonne nominative ou de texte libre", BLOQUANT if interdites else RAS,
                            len(interdites), sum(len(df.columns) for df in lu["tables"].values()), interdites))
    trouves, exemples, total = 0, [], 0
    motif = re.compile("|".join([RE_TELEPHONE, RE_COURRIEL, RE_ADRESSE]), re.IGNORECASE)
    for nom, df in lu["tables"].items():
        for col in df.columns:
            typ = TABLES.get(nom, {}).get(col, "").rstrip("?")
            if typ == "horodatage":
                continue   # une date ressemble parfois à un numéro : ce type est déjà contrôlé strictement
            s = df[col]
            total += len(s)
            if typ == "empreinte":
                # Une empreinte bien formée (hexadécimal) ne peut pas contenir de nom ; on ne cherche
                # que dans les valeurs mal formées (sinon « 0612345678… » en hexadécimal ferait un faux téléphone).
                s = s[~s.str.match(RE_EMPREINTE)]
            suspect = s.str.contains(motif, regex=True) | s.str.match(RE_NOM)
            n = int(suspect.sum())
            if n:
                trouves += n
                exemples += [f"{nom}.{col}, ligne {i + 2}" for i in s.index[suspect][:2]]
    constats.append(constat("nominatif", "Aucune valeur qui ressemble à un nom, un téléphone, un courriel ou une adresse",
                            BLOQUANT if trouves else RAS, trouves, total, exemples))
    return constats


def controle_ordre(lu):
    """Horodatages dans l'ordre logique (ex. départ après l'alerte). Bloquant au-delà de 1 % des lignes."""
    regles = {
        "appels": [("date_presentation", "date_arrivee"), ("date_decroche", "date_presentation"),
                   ("date_premiere_alerte", "date_decroche")],
        "interventions": [("date_premiere_alerte", "date_premier_appel"), ("date_premier_engin_sur_lieux", "date_premiere_alerte"),
                          ("date_fin", "date_premiere_alerte")],
        "engins_engages": [("date_depart", "date_alerte"), ("date_sur_lieux", "date_depart"), ("date_depart_lieux", "date_sur_lieux"),
                           ("date_arrivee_ch", "date_depart_lieux"), ("date_depart_ch", "date_arrivee_ch"),
                           ("date_retour_dispo", "date_sur_lieux"), ("date_fin", "date_alerte")],
        "agents_engages": [("date_depart", "date_alerte"), ("date_fin", "date_alerte")],
        "plannings": [("date_fin", "date_debut")],
    }
    constats = []
    for nom, paires in regles.items():
        df = lu["tables"].get(nom)
        if df is None or any(c not in df.columns for p in paires for c in p):
            continue
        faux = pd.Series(False, index=df.index)
        for apres, avant in paires:
            a, b = en_date(df[apres]), en_date(df[avant])
            faux |= (a < b) if not (nom == "plannings") else (a <= b)
        n = int(faux.sum())
        gravite = BLOQUANT if n > SEUIL_ORDRE * max(len(df), 1) else (ATTENTION if n else RAS)
        cle = df.columns[0]
        constats.append(constat("ordre", f"Horodatages dans l'ordre, table {nom}", gravite, n, len(df),
                                list(df.loc[faux, cle][:5]), "bloquant au-delà de 1 % des lignes"))
    return constats


def controle_codes(lu, communes_connues):
    """Codes connus : centres, natures, types d'engins (nomenclatures livrées), communes (référentiel
    public), listes fermées du format. Bloquant au-delà de 0,5 % des valeurs."""
    nomen = lu["nomenclatures"]
    connus = {
        "centre": set(nomen["centres"]["code_centre"]) if "centres" in nomen else set(),
        "nature": set(nomen["natures"]["code_nature"]) if "natures" in nomen else set(),
        "type_engin": set(nomen["types_engins"]["code_type"]) if "types_engins" in nomen else set(),
        **CODES_FIXES,
    }
    constats = []
    for nom, colonnes in TABLES.items():
        df = lu["tables"].get(nom)
        if df is None or list(df.columns) != list(colonnes):
            continue
        n, total, exemples = 0, 0, []
        for col, typ in colonnes.items():
            facultatif = typ.endswith("?")
            typ = typ.rstrip("?")
            if typ.startswith("code:"):
                liste = connus.get(typ[5:], set())
            elif typ == "insee":
                liste = communes_connues
            else:
                continue
            s = df[col]
            inconnu = ~s.isin(liste) & ~((s == "") & facultatif)
            k = int(inconnu.sum())
            n += k
            total += len(s)
            exemples += [f"{col} = {v}" for v in s[inconnu].unique()[:2]]
        gravite = BLOQUANT if n > SEUIL_CODES * max(total, 1) else (ATTENTION if n else RAS)
        constats.append(constat("codes", f"Codes connus, table {nom}", gravite, n, total, exemples,
                                "bloquant au-delà de 0,5 % des valeurs"))
    # Cohérence nature locale -> famille nationale.
    inter, nat = lu["tables"].get("interventions"), nomen.get("natures")
    if inter is not None and nat is not None and "nature_sdis" in inter.columns:
        famille = dict(zip(nat["code_nature"], nat["nature_dg"]))
        faux = inter["nature_sdis"].map(famille) != inter["nature_dg"]
        n = int(faux.sum())
        constats.append(constat("codes", "Nature locale cohérente avec la famille nationale",
                                BLOQUANT if n > SEUIL_CODES * len(inter) else (ATTENTION if n else RAS), n, len(inter),
                                list(inter.loc[faux, "id_intervention"][:5])))
    return constats


def controle_doublons(lu):
    """Même intervention, même appel, même engin ou même ligne d'agent deux fois : bloquant.
    Références orphelines (engin d'une intervention absente…) : bloquant au-delà de 0,5 %."""
    cles = {"appels": ["id_appel"], "interventions": ["id_intervention"], "engins_engages": ["id_engin_engage"],
            "agents_engages": ["id_agent", "id_engin_engage"], "plannings": ["id_agent", "date_debut"]}
    constats = []
    for nom, cle in cles.items():
        df = lu["tables"].get(nom)
        if df is None or any(c not in df.columns for c in cle):
            continue
        dbl = df.duplicated(subset=cle, keep="first")
        n = int(dbl.sum())
        constats.append(constat("doublons", f"Aucun doublon, table {nom}", BLOQUANT if n else RAS, n, len(df),
                                list(df.loc[dbl, cle[0]][:5])))
    t = lu["tables"]
    liens = [("engins_engages", "id_intervention", "interventions", "id_intervention"),
             ("agents_engages", "id_engin_engage", "engins_engages", "id_engin_engage")]
    for enfant, col, parent, col_p in liens:
        if enfant in t and parent in t and col in t[enfant].columns and col_p in t[parent].columns:
            orphelin = ~t[enfant][col].isin(set(t[parent][col_p]))
            n = int(orphelin.sum())
            constats.append(constat("doublons", f"Références de {enfant} vers {parent}",
                                    BLOQUANT if n > SEUIL_CODES * max(len(t[enfant]), 1) else (ATTENTION if n else RAS),
                                    n, len(t[enfant]), list(t[enfant].loc[orphelin, col][:5])))
    return constats


# ---------------------------------------------------------------------------------------------
# Contrôles « attention »
# ---------------------------------------------------------------------------------------------

def controle_volume(lu):
    """Volume de chaque jour comparé à la moyenne des 28 jours précédents : moins de la moitié,
    c'est le signe d'une extraction partielle (attention, pas un refus : un jour calme existe)."""
    df = lu["tables"].get("interventions")
    if df is None or "date_premier_appel" not in df.columns:
        return []
    jours = en_date(df["date_premier_appel"]).dt.normalize().value_counts().sort_index()
    if jours.empty:
        return [constat("volume", "Volume comparé aux 28 jours précédents", ATTENTION, 1, 1, ["aucune intervention"])]
    serie = jours.reindex(pd.date_range(jours.index.min(), jours.index.max(), freq="D"), fill_value=0)
    moyenne = serie.shift(1).rolling(28, min_periods=28).mean()
    faibles = serie[(moyenne.notna()) & (serie < SEUIL_VOLUME * moyenne)]
    dernier = serie.index[-1]
    return [constat("volume", "Volume de chaque jour comparé aux 28 jours précédents", ATTENTION if len(faibles) else RAS,
                    len(faibles), int(moyenne.notna().sum()), [d.strftime("%d/%m/%Y") for d in faibles.index],
                    f"dernier jour : {dernier.strftime('%d/%m/%Y')}, {int(serie.iloc[-1])} interventions")]


def controle_delais(lu):
    """Délais aberrants : départ plus de 3 h après l'alerte, trajet de 0 seconde ou de plus de 3 h."""
    df = lu["tables"].get("engins_engages")
    if df is None or "date_depart" not in df.columns:
        return []
    alerte, depart, lieux = en_date(df["date_alerte"]), en_date(df["date_depart"]), en_date(df["date_sur_lieux"])
    mob = (depart - alerte).dt.total_seconds()
    route = (lieux - depart).dt.total_seconds()
    aberrant = (mob > DELAI_MAX_S) | (route == 0) | (route > DELAI_MAX_S)
    n = int(aberrant.sum())
    return [constat("delais", "Délais plausibles (pas de route nulle, rien au-delà de 3 h)", ATTENTION if n else RAS,
                    n, int(depart.notna().sum()), list(df.loc[aberrant, "id_engin_engage"][:5]))]


def controle_continuite(lu):
    """Aucun jour sans intervention entre le premier et le dernier jour de l'extraction."""
    df = lu["tables"].get("interventions")
    if df is None or "date_premier_appel" not in df.columns or df.empty:
        return []
    jours = set(en_date(df["date_premier_appel"]).dt.normalize().dropna())
    tous = pd.date_range(min(jours), max(jours), freq="D")
    trous = [d for d in tous if d not in jours]
    return [constat("continuite", "Aucun jour manquant", ATTENTION if trous else RAS, len(trous), len(tous),
                    [d.strftime("%d/%m/%Y") for d in trous])]


def tous_les_controles(lu, communes_connues):
    """Lance tous les contrôles, dans l'ordre du tableau. Si des fichiers manquent,
    on s'arrête là : le reste n'aurait pas de sens."""
    constats = controle_fichiers(lu)
    if any(c["gravite"] == BLOQUANT for c in constats) and lu["manquants"]:
        return constats
    for f in (controle_schema, controle_nominatif, controle_ordre):
        constats += f(lu)
    constats += controle_codes(lu, communes_connues)
    for f in (controle_doublons, controle_volume, controle_delais, controle_continuite):
        constats += f(lu)
    return constats
