"""Plan de déploiement officiel (RO 2024, annexe 4) : fichier propre, et comparaison aux secteurs déduits.

Le règlement opérationnel du SDIS 70 (arrêté n°70-2024-07-15-00006, version consolidée au
15 juillet 2024) donne, commune par commune, le centre de 1er appel par mission (SAP, FEU, DIV),
le 2e appel (SAP, FEU) et le CPI conventionné. Le tableau a été extrait par OCR sur calcul
(donnees/brut/ro-2024/plan-de-deploiement.csv) : noms de centres bruités, 248 lignes sans code
INSEE. La plupart sont des hameaux, que l'on ignore ; mais 39 communes n'ont que ces lignes-là, parce
que leur article est à la fin (« BARRE (LA) ») ou que leur nom est mal lu : insee_rattrape() les retrouve.

1. Chaque nom lu est rattaché à un centre du modèle (calcul/sortie/points_depart.csv) : CI, CIP
   ou CPI. Les centres des départements voisins ne sont pas rattachés : leurs casernes n'ont
   presque jamais de nom dans OpenStreetMap. La colonne « _lu » garde la lecture brute.
2. Le 1er appel SAP officiel est comparé aux deux rattachements de calcul/secteurs.py.

Sorties :
  - donnees/propre/plan_deploiement_officiel.csv (une ligne par commune lisible), lu par
    couverture.py, secteurs.py et exporter_web.py ;
  - analyses/plan-officiel-vs-deduit.csv et analyses/PLAN-OFFICIEL-VS-DEDUIT.md.
Usage : .venv/bin/python calcul/plan_officiel.py (après reseau.py, avant couverture.py)
"""
import csv
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import date

from commun import PROPRE, RACINE, SORTIE, lire_csv

PLAN = RACINE / "donnees/brut/ro-2024/plan-de-deploiement.csv"
DEDUITS = RACINE / "analyses/secteurs-premier-appel-deduits.csv"
COLONNES = ("appel1_sap", "appel1_feu", "appel1_div", "appel2_sap", "appel2_feu", "cpi_conventionne")

# Lectures OCR et appellations que la règle générale ne rattache pas.
ALIAS = {"RIVESDEIOGNON": "RIVEDELOGNON", "LANTEME": "LANTERNE", "ROCHEREPASSAVANTLA": "PASSAVANTLAROCHERE",
         "RIZ": "RIOZ", "DAMPIERRELINOTTE": "DAMPIERRESURLINOTTE", "VARS": "VARSECUELLE",
         "RADDONBREUCHOTE": "RADDONBREUCHOTTE", "BEAUMOTTE": "BEAUMOTTECIREY", "CIREY": "BEAUMOTTECIREY",
         "CITERSDAMBENOIT": "CINOVILLAGES"}  # CPI des Cinq Villages, installé à Citers


def cle(nom):
    """Clé d'un nom de centre : le nom entre parenthèses s'il y en a un (« RAZE (Les Combes) » est le
    CPI des Combes), sans article, accents ni séparateurs ; OCR « Q » lu pour « O »."""
    s = unicodedata.normalize("NFD", nom or "").encode("ascii", "ignore").decode().upper()
    s = re.sub(r"MODIFIE PAR.*|DE DEPLOIEMENT", "", s)
    dedans = re.search(r"\(([^)]*[A-Z]{3}[^)]*)\)", s)
    if dedans and not re.fullmatch(r"\s*(LES|LE|LA)\s*", dedans.group(1)):
        s = dedans.group(1)
    s = re.sub(r"\((LES|LE|LA)\)", "", s)
    s = re.sub(r"^\s*(LES|LE|LA)\s+", "", s)
    s = re.sub(r"[^A-Z0-9]", "", s).replace("Q", "O").replace("SAINT", "ST")
    return ALIAS.get(s, s)


def meme_centre(a, b):
    """Le plan abrège (FAUCOGNEY, SERVANCE) : un préfixe commun de 6 lettres suffit."""
    return bool(a and b) and (a.startswith(b[:6]) or b.startswith(a[:6]))


def rattacher(lu, centres):
    """Nom du centre du modèle (CI, CIP, CPI) correspondant à une lecture du plan, ou ''."""
    if not lu or re.search(r"\(\d\d\)|CODIS|SANS CPI", lu, re.I):
        return ""  # autre département, ou « commune sans CPI »
    k = cle(lu.split("|")[0])
    trouves = [nom for nom, kc in centres if meme_centre(k, kc)]
    return trouves[0] if len(trouves) == 1 else next((nom for nom, kc in centres if kc == k), "")


# Communes dont le nom est abrégé, recomposé ou mal lu dans le plan (clé de commune -> code INSEE).
COMMUNES = {"BEAUJEUSTVALLIERPIERREJUXOUIT": "70058", "PIERREJUXOUITBEAUJEUSTVALLIER": "70058", "BETAUCOOURT": "70066",
            "BUFFIGNECOOURT": "70106", "MONTSEUGNYBROYEAUBIGNEY": "70101", "MONTBLEUSEETRELLESLA": "70222",
            "GEZIERFONTELENAY": "70268", "MAILLERONCOURTCHARRETTE": "70322", "RECOLOGNELESRAY": "70440",
            "ROCHELINOTTESORANSCORDIERS": "70449", "ROCHELINOTTESORANSICORDIERS": "70449", "STREMY": "70472",
            "MAIZELAVILLENEUVEBELLENOYE": "70558", "VILLENEUVEBELLENOYEMAIZELA": "70558"}


def cle_commune(nom):
    """« BARRE (LA) » et « La Barre » donnent la même clé, article compris."""
    s = unicodedata.normalize("NFD", (nom or "").replace("œ", "oe").replace("Œ", "OE"))
    s = s.encode("ascii", "ignore").decode().upper()
    m = re.fullmatch(r"\s*(.*?)\s*\((LES|LE|LA)\)\s*", s)
    if m:
        s = f"{m.group(2)} {m.group(1)}"
    s = re.sub(r"\bET\b", " ", s)
    return re.sub(r"[^A-Z0-9]", "", re.sub(r"\bSAINT\b", "ST", s)).replace("Q", "O")


def insee_rattrape(nom, codes):
    """Code INSEE d'une ligne du plan sans code, ou '' (hameau, autre département)."""
    k = cle_commune(nom)
    return COMMUNES.get(k) or codes.get(k, "")


def fichier_propre():
    departs = lire_csv(SORTIE / "points_depart.csv")
    centres = [(d["nom"], cle(d["nom"])) for d in departs if d["type"] in ("CI", "CIP", "CPI")]
    lignes = defaultdict(list)
    noms = {}
    for r in csv.DictReader(open(PLAN, encoding="utf-8"), delimiter=";"):
        if r["insee"]:
            lignes[r["insee"]].append(r)
            noms[r["insee"]] = r["commune_officielle"]
    # Deuxième passe : communes sans aucune ligne codée.
    officielles = {x["code_insee"]: x["nom"] for x in lire_csv(PROPRE / "communes_70.csv")}
    codes = {cle_commune(n): c for c, n in officielles.items() if c not in lignes}
    rattrapees = set()
    for r in csv.DictReader(open(PLAN, encoding="utf-8"), delimiter=";"):
        c = "" if r["insee"] else insee_rattrape(r["commune_base"], codes)
        if c and (c in rattrapees or c not in lignes):
            rattrapees.add(c)
            lignes[c].append(r)
            noms[c] = officielles[c]
    print(f"communes rattrapées : {len(rattrapees)} ; toujours absentes : "
          + ", ".join(n for c, n in officielles.items() if c not in lignes))
    sortie, non_rattaches = [], Counter()
    for insee in sorted(lignes):
        ligne = {"code_insee": insee, "commune": noms[insee]}
        for col in COLONNES:
            # Une commune peut avoir plusieurs lignes (hameaux) : on garde la lecture la plus fréquente.
            lus = Counter(r[col].strip() for r in lignes[insee] if r[col].strip())
            lu = lus.most_common(1)[0][0] if lus else ""
            ligne[col] = rattacher(lu, centres)
            ligne[col + "_lu"] = lu
            if lu and not ligne[col]:
                non_rattaches[lu] += 1
        sortie.append(ligne)
    with open(PROPRE / "plan_deploiement_officiel.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(sortie[0]))
        w.writeheader()
        w.writerows(sortie)
    print(f"plan officiel : {len(sortie)} communes ; lectures non rattachées (autre département, illisible) :")
    print("  " + ", ".join(f"{k} ({v})" for k, v in non_rattaches.most_common()))
    return {l["code_insee"]: l for l in sortie}


def comparer(plan):
    deduits = {r["code_insee"]: r for r in csv.DictReader(open(DEDUITS, encoding="utf-8"))}
    cis = {r["centre_delai_reel_14h"] for r in deduits.values()} | {r["centre_proximite"] for r in deduits.values()}
    lignes, bilan, ecarts = [], Counter(), Counter()
    for insee, d in sorted(deduits.items()):
        if insee not in plan or not plan[insee]["appel1_sap_lu"]:
            bilan["plan illisible (OCR)"] += 1
            continue
        off = plan[insee]["appel1_sap"]
        prox, reel = d["centre_proximite"], d["centre_delai_reel_14h"]
        if off not in cis:
            verdict = "1er appel hors CIS (CPI ou autre département)"
        elif off == reel and off == prox:
            verdict = "accord des deux méthodes"
        elif off == reel:
            verdict = "accord délai réel seulement"
        elif off == prox:
            verdict = "accord proximité seulement"
        else:
            verdict = "désaccord"
            ecarts[(reel, off)] += 1
        bilan[verdict] += 1
        lignes.append({"code_insee": insee, "commune": d["commune"], "population": d["population"],
                       "premier_appel_officiel": off or plan[insee]["appel1_sap_lu"], "deduit_proximite": prox,
                       "deduit_delai_reel_14h": reel, "verdict": verdict})

    with open(RACINE / "analyses/plan-officiel-vs-deduit.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(lignes[0]))
        w.writeheader()
        w.writerows(lignes)

    hors = ("plan", "1er appel hors")
    compares = sum(v for k, v in bilan.items() if not k.startswith(hors))
    L = ["# Secteurs déduits face au plan de déploiement officiel", "",
         f"Calcul du {date.today():%d/%m/%Y} (`calcul/plan_officiel.py`). Source officielle : règlement opérationnel "
         "du SDIS 70, annexe 4, version consolidée au 15/07/2024 (`donnees/brut/ro-2024/`). Détail par commune : "
         "[plan-officiel-vs-deduit.csv](plan-officiel-vs-deduit.csv).", "",
         "On compare le centre de 1er appel en secours à personne (SAP) aux deux rattachements déduits le 14/10/2026 "
         "([SECTEURS-DEDUITS.md](SECTEURS-DEDUITS.md)). Depuis le 21/10/2026, la carte utilise le plan officiel.", "",
         "| Résultat | Communes | Part des communes comparées |", "|---|---|---|"]
    for k, v in bilan.most_common():
        L.append(f"| {k} | {v} | {'' if k.startswith(hors) else f'{100 * v / compares:.1f} %'} |")
    L += ["", "## Désaccords les plus fréquents", "", "| Déduit (délai réel à 14 h) | Officiel | Communes |", "|---|---|---|"]
    L += [f"| {a} | {b} | {n} |" for (a, b), n in ecarts.most_common(25)]
    L += ["", "## Limites", "",
          "- Le plan est lu par OCR : quelques noms de centres restent mal lus, et les communes sans ligne lisible "
          "ne sont pas comparées.",
          "- Le plan donne un 1er appel par mission ; seul le SAP est comparé ici.", ""]
    (RACINE / "analyses/PLAN-OFFICIEL-VS-DEDUIT.md").write_text("\n".join(L), encoding="utf-8")
    print("\n".join(L[7:7 + len(bilan) + 2]))


if __name__ == "__main__":
    comparer(fichier_propre())
