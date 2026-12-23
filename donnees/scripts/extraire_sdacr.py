#!/usr/bin/env python3
"""Extraction des tableaux chiffrés du SDACR 2026 (document de travail du 18/06/2026) du SDIS 70.

Usage : python3 -I extraire_sdacr.py <dossier_texte_par_page> <dossier_sortie>

<dossier_texte_par_page> contient pNNN.txt, produits par `pdftotext -layout -f N -l N`.
Chaque CSV écrit porte une colonne `page_source` (numéro de page du PDF, 1 à 204).
Les tableaux qui sont des images dans le PDF (p. 50, 68, 70) sont transcrits à la main
plus bas, après lecture du rendu PNG à 200-300 dpi ; ils sont marqués `transcription visuelle`.
"""
import csv
import re
import sys
from pathlib import Path

TXT = Path(sys.argv[1])
OUT = Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)


def page(n):
    return (TXT / f"p{n:03d}.txt").read_text(encoding="utf-8")


def nombre(s):
    """'5,9' -> 5.9 ; '1 295' -> 1295 ; '<' ou vide -> None."""
    s = s.strip().replace(" ", "").replace(" ", "").replace("%", "").replace("+", "")
    if not s or not re.fullmatch(r"-?\d+(,\d+|\.\d+)?", s):
        return None
    v = float(s.replace(",", "."))
    return int(v) if v.is_integer() and "," not in s and "." not in s else v


def ecrire(nom, entetes, lignes):
    with open(OUT / nom, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(entetes)
        w.writerows(lignes)
    print(f"{nom}: {len(lignes)} lignes")


# Abréviations des tableaux de disponibilité (p. 75-77) -> nom canonique du centre.
ABR = {
    "AUTR": "Autrey-lès-Gray", "CHEY": "Champagney", "CHLI": "Champlitte",
    "COMB": "Combeaufontaine", "DAMP": "Dampierre-sur-Salon", "FAUC": "Faucogney-et-la-Mer",
    "FOUG": "Fougerolles", "FRET": "Fretigney", "GRAY": "Gray", "GY": "Gy",
    "HERI": "Héricourt", "JUSS": "Jussey", "LACO": "Lavoncourt",
    "LOUP": "Saint-Loup-sur-Semouse", "LURE": "Lure", "LUXE": "Luxeuil-les-Bains",
    "MARN": "Marnay", "MONT": "Montbozon", "PASS": "Passavant-la-Rochère",
    "PORT": "Port-sur-Saône", "REMY": "Saint-Rémy-en-Comté", "RIOZ": "Rioz",
    "RONC": "Ronchamp", "SCEY": "Scey-sur-Saône", "SERV": "Servance-Miellin",
    "VALA": "Valay", "VESO": "Vesoul", "VILL": "Villersexel",
}

# Noms en capitales du SDACR -> nom canonique.
NOMS = {
    "AUTREY LES GRAY": "Autrey-lès-Gray", "AUTREY": "Autrey-lès-Gray",
    "CHAMPAGNEY": "Champagney", "CHAMPLITTE": "Champlitte",
    "COMBEAUFONTAINE": "Combeaufontaine", "DAMPIERRE SUR SALON": "Dampierre-sur-Salon",
    "DAMPIERRE/SALON": "Dampierre-sur-Salon", "FAUCOGNEY": "Faucogney-et-la-Mer",
    "FOUGEROLLES": "Fougerolles", "FRETIGNEY": "Fretigney", "GRAY": "Gray", "GY": "Gy",
    "HERICOURT": "Héricourt", "JUSSEY": "Jussey", "LAVONCOURT": "Lavoncourt",
    "LURE": "Lure", "LUXEUIL LES BAINS": "Luxeuil-les-Bains", "LUXEUIL": "Luxeuil-les-Bains",
    "MARNAY": "Marnay", "MELISEY": "Melisey", "MONTBOZON": "Montbozon",
    "PASSAVANT LA R.": "Passavant-la-Rochère", "PASSAVANT": "Passavant-la-Rochère",
    "PASSAVANT LA ROCHERE": "Passavant-la-Rochère", "PLANCHER LES MINES": "Plancher-les-Mines",
    "PORT SUR SAONE": "Port-sur-Saône", "RIOZ": "Rioz", "RONCHAMP": "Ronchamp",
    "SAINT REMY": "Saint-Rémy-en-Comté", "ST-REMY": "Saint-Rémy-en-Comté",
    "SCEY SUR SAONE": "Scey-sur-Saône", "SERVANCE": "Servance-Miellin",
    "ST LOUP SUR SEMOUSE": "Saint-Loup-sur-Semouse", "SAINT LOUP SUR SEMOUSE": "Saint-Loup-sur-Semouse",
    "ST-LOUP SUR SEMOUSE": "Saint-Loup-sur-Semouse", "VALAY": "Valay", "VESOUL": "Vesoul",
    "VILLERSEXEL": "Villersexel",
}


def canon(nom):
    nom = re.sub(r"\s+", " ", nom.strip())
    return NOMS.get(nom, nom)


# ---------------------------------------------------------------- 1. disponibilité p. 75-77
def tableau_demi_heure(texte, titre, est_pct):
    """Renvoie {heure: [28 valeurs]} et la liste EOR pour le tableau qui suit `titre`."""
    lignes = texte.splitlines()
    i = next(k for k, l in enumerate(lignes) if titre in l)
    eor, entete, data = None, None, {}
    for l in lignes[i + 1:]:
        s = l.strip()
        if s.startswith("EOR"):
            eor = [int(x) for x in s.split()[1:]]
        elif s.startswith("Tranche"):
            # Les en-têtes collés (« COMBDAMP », « MARNMONT ») sont redécoupés.
            entete = re.findall(r"AUTR|CHEY|CHLI|COMB|DAMP|FAUC|FOUG|FRET|GRAY|GY|HERI|JUSS|LACO|LOUP|LURE|LUXE|MARN|MONT|PASS|PORT|REMY|RIOZ|RONC|SCEY|SERV|VALA|VESO|VILL", s)
        elif re.match(r"^\d{1,2}:\d{2}\s", s):
            h, *vals = s.split()
            if len(vals) != 28:
                raise SystemExit(f"{titre} {h}: {len(vals)} valeurs au lieu de 28")
            data[h] = vals
            if h == "23:30":
                break
    assert entete and len(entete) == 28, entete
    return entete, eor, data


lignes = []
src = [
    (75, "Effectif moyen en semaine", "semaine", "effectif_moyen_disponible", "sapeurs-pompiers (moyenne 2025)"),
    (76, "Effectif moyen en week-end", "week-end", "effectif_moyen_disponible", "sapeurs-pompiers (moyenne 2025)"),
    (77, "% du temps en semaine", "semaine", "pct_temps_effectif_nul", "% du temps (2025)"),
    (77, "% du temps en week-end", "week-end", "pct_temps_effectif_nul", "% du temps (2025)"),
]
eor_ref = None
for p, titre, jour, indic, unite in src:
    entete, eor, data = tableau_demi_heure(page(p), titre, indic.startswith("pct"))
    if eor:
        eor_ref = dict(zip(entete, eor))
    for h, vals in data.items():
        hh, mm = h.split(":")
        for abr, v in zip(entete, vals):
            val = nombre(v)
            note = "" if val is not None else f"valeur illisible dans le PDF ('{v}')"
            lignes.append([ABR[abr], abr, jour, f"{int(hh):02d}:{mm}", indic,
                           "" if val is None else val, unite, eor_ref[abr], p, note])
ecrire("disponibilite_demi_heure.csv",
       ["centre", "code_sdacr", "type_jour", "heure_debut", "indicateur", "valeur", "unite",
        "eor", "page_source", "note"], lignes)

# ---------------------------------------------------------------- 2. non-réponse p. 71
lignes = []
for l in page(71).splitlines():
    m = re.match(r"^([A-Z][A-Z .'-]+?)\s{2,}(\d[\d ]*?)\s{2,}(\d[\d ]*?)\s{2,}(\d[\d ]*?)\s{2,}(\d+,\d)\s*$", l)
    if m:
        c = canon(m.group(1))
        sol, ass, non, pct = (nombre(m.group(k)) for k in range(2, 6))
        assert sol == ass + non, (c, sol, ass, non)
        lignes.append([c, sol, ass, non, pct, 71])
assert len(lignes) == 30, len(lignes)
ecrire("non_reponse_1er_appel_2025.csv",
       ["centre", "operations_secteur", "operations_assurees", "operations_non_assurees",
        "taux_non_assurees_pct", "page_source"], lignes)

# ---------------------------------------------------------------- 3. délais p. 70
lignes = []
for l in page(70).splitlines():
    m = re.match(r"^\s*(SSUAP|INC|Moyenne)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*$", l)
    if m:
        lib = {"SSUAP": "secours_a_personne", "INC": "incendie", "Moyenne": "moyenne"}[m.group(1)]
        for an, v in zip(range(2021, 2026), m.groups()[1:]):
            lignes.append([lib, an, float(v), "minutes", 70])
assert len(lignes) == 15
ecrire("delais_2021_2025.csv",
       ["mission", "annee", "delai_moyen_arrivee_1er_engin", "unite", "page_source"], lignes)

# Objectifs de délai par bassin de risque (p. 70, tableau image, transcription visuelle).
# Deux options en RM et RF : soit VSAV 20 min, soit lot de premiers secours 20 min puis VSAV 25 min ;
# soit engin pompe 20 min, soit véhicule de première intervention 20 min puis engin pompe 25 min.
obj = [
    ("RI", "secours_a_personne", "VSAV", 12, "seul"),
    ("RI", "secours_routier", "moyen de secours routier", 20, "seul"),
    ("RI", "incendie", "engin pompe", 15, "seul"),
    ("RI", "incendie", "échelle aérienne", 20, "seul"),
    ("RM", "secours_a_personne", "VSAV", 20, "option A : VSAV seul"),
    ("RM", "secours_a_personne", "lot de premiers secours", 20, "option B"),
    ("RM", "secours_a_personne", "VSAV", 25, "option B : après lot de premiers secours"),
    ("RM", "secours_routier", "moyen de secours routier", 25, "seul"),
    ("RM", "incendie", "engin pompe", 20, "option A : engin pompe seul"),
    ("RM", "incendie", "véhicule de première intervention", 20, "option B"),
    ("RM", "incendie", "engin pompe", 25, "option B : après véhicule de première intervention"),
    ("RM", "incendie", "échelle aérienne", 30, "seul"),
    ("RF", "secours_a_personne", "VSAV", 20, "option A : VSAV seul"),
    ("RF", "secours_a_personne", "lot de premiers secours", 20, "option B"),
    ("RF", "secours_a_personne", "VSAV", 25, "option B : après lot de premiers secours"),
    ("RF", "secours_routier", "moyen de secours routier", 30, "seul"),
    ("RF", "incendie", "engin pompe", 20, "option A : engin pompe seul"),
    ("RF", "incendie", "véhicule de première intervention", 20, "option B"),
    ("RF", "incendie", "engin pompe", 25, "option B : après véhicule de première intervention"),
    ("RF", "incendie", "échelle aérienne", 50, "seul"),
    ("RI", "operations_diverses", "VTU", 30, "cellule fusionnée RI-RM-RF"),
    ("RM", "operations_diverses", "VTU", 30, "cellule fusionnée RI-RM-RF"),
    ("RF", "operations_diverses", "VTU", 30, "cellule fusionnée RI-RM-RF"),
]
ecrire("objectifs_delais_bassins.csv",
       ["bassin_risque", "mission", "moyen", "delai_max_min", "option", "page_source", "methode"],
       [list(o[:4]) + [o[4], 70, "transcription visuelle"] for o in obj])

# ---------------------------------------------------------------- 4. effectifs SPV par engagement p. 29-30, 51
lignes = []
for p, typ in ((29, "CIP"), (30, "CI"), (51, "CPI")):
    for l in page(p).splitlines():
        m = re.match(r"^\s*([A-Z][A-ZÂÉÈ' ()/-]+?)(\*?)\s{2,}(\d+)?\s+(\d+)?\s+([+-]?\s?\d+)\s*#?\s*$", l)
        if not m or m.group(1).startswith(("TOTAL", "EFFECTIF", "Effectif")):
            continue
        nom = m.group(1).strip()
        # Ligne Ronchamp p. 30 : pas de valeur 2020 (« 17 + 17 »).
        a, b = m.group(3), m.group(4)
        if a and not b and m.group(5).replace(" ", "").lstrip("+-") == a and typ != "CPI":
            a, b = None, a
        if typ == "CPI" and m.group(2):
            b = None  # CPI dissous : pas d'effectif 2026
        if typ == "CPI" and a and not b and not m.group(2):
            b, a = a, None
        lignes.append([canon(nom) if typ != "CPI" else nom.title(), typ,
                       a or "", b or "", m.group(5).replace(" ", ""),
                       "dissous entre 2020 et 2026" if m.group(2) else "", p])
ecrire("effectifs_spv_par_centre_2020_2026.csv",
       ["centre", "type", "spv_2020", "spv_2026", "variation", "note", "page_source"], lignes)

# ---------------------------------------------------------------- 5. effectifs par strate (grades) p. 31-34, 52-53
lignes = []
for p, an, statut in ((31, 2020, "SPV"), (32, 2026, "SPV"), (52, 2020, "SPV"), (53, 2026, "SPV"),
                      (33, 2020, "SPP"), (34, 2026, "SPP")):
    for l in page(p).splitlines():
        l2 = re.sub(r"^\s*(CIP|CI|CPI)\s+", "", l)
        if statut == "SPV":
            m = re.match(r"^\s*([A-Z][A-ZÉ' ()/.-]+?)\s{2,}(NC|\d+)\s+(NC|\d+)\s+(NC|\d+)\s+(NC|\d+)\s+(\d+)\s+(NC|\d+)\s+(NC|\d+)\s+(\d+)\s*$", l2)
            if m:
                g = m.groups()
                nomc = canon(g[0]) if p in (31, 32) else g[0].strip().title()
                lignes.append([nomc, an, statut, *[x if x != "NC" else "" for x in g[1:]], p])
        else:
            m = re.match(r"^\s*([A-Z][A-ZÉ' -]+?)\s{2,}(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$", l2)
            if m and m.group(1).strip() not in ("TOTAL",):
                g = m.groups()
                lignes.append([canon(g[0]), an, statut, *g[1:], "", "", "", p])
ecrire("effectifs_par_grade_2020_2026.csv",
       ["centre", "annee", "statut", "hdr", "sgt", "adj", "off", "total", "sssm_med", "sssm_ispv",
        "sssm_total", "page_source"], lignes)

# ---------------------------------------------------------------- 6. SPP et sollicitations des CIP p. 37
lignes = []
for l in page(37).splitlines():
    m = re.match(r"^\s*(GRAY|HERICOURT|LURE|LUXEUIL|VESOUL)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$", l)
    if m:
        lignes.append([canon(m.group(1)), *m.groups()[1:], 37])
ecrire("cip_spp_sollicitations_2025.csv",
       ["centre", "spp", "spp_shr", "spp_g11", "spp_service_historique", "spp_g24", "eor",
        "sollicitations_operationnelles_2025", "page_source"], lignes)

# ---------------------------------------------------------------- 7. activité départementale p. 68 (image) et durées p. 69
act = {"INC": [1449, 1469, 1351, 1262, 1319], "AVP": [849, 836, 911, 1000, 1107],
       "SSUAP": [14613, 16529, 14239, 14675, 14793], "OD": [1693, 1121, 1521, 1714, 1442],
       "RTNc": [42, 164, 448, 207, 187], "Total": [18646, 20119, 18470, 18858, 18848]}
for k in range(5):
    assert sum(act[t][k] for t in ("INC", "AVP", "SSUAP", "OD", "RTNc")) == act["Total"][k]
ecrire("activite_sdis70_2021_2025.csv", ["type", "annee", "interventions", "page_source", "methode"],
       [[t, 2021 + k, v[k], 68, "transcription visuelle (tableau image)"] for t, v in act.items() for k in range(5)])

lignes = []
for l in page(69).splitlines():
    m = re.match(r"^\s*(?:Secours à|Incendies|personne)?\s*([A-Za-zÀ-ÿ/' ]+?)\s{2,}(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s*$", l)
    if m:
        for an, v in zip((2019, 2021, 2022, 2023, 2024, 2025), m.groups()[1:7]):
            lignes.append([m.group(1).strip(), an, int(v), "minutes", 69])
ecrire("duree_interventions_2019_2025.csv",
       ["type_mission", "annee", "duree_moyenne", "unite", "page_source"], lignes)

# ---------------------------------------------------------------- 8. destinations p. 103, VISU p. 104
lignes = []
for l in page(103).splitlines():
    for m in re.finditer(r"(Vesoul|Gray|N\.F\.C\.|Besançon|Lure|Luxeuil|Autres|MSP|Relais)\s+(\d+)\s+([\d,]+)%", l):
        lignes.append([m.group(1), int(m.group(2)), float(m.group(3).replace(",", ".")), 103])
ecrire("destinations_victimes_2025.csv",
       ["destination", "victimes_transportees_2025", "part_pct", "page_source"], lignes)

lignes = []
for l in page(104).splitlines():
    m = re.match(r"^\s*VISU (\S.*?)\s{2,}(\d+)\s+(\d+)\s*$", l)
    if m:
        lignes.append([m.group(1), int(m.group(2)), int(m.group(3)), 104])
ecrire("visu_sorties_2024_2025.csv", ["secteur_visu", "sorties_2024", "sorties_2025", "page_source"], lignes)

# ---------------------------------------------------------------- 9. CPI conventionnés p. 50 (image)
conv = [("Saulnot", "2025-05-28"), ("La Rive de l'Ognon", "2025-06-02"), ("Froideconche", "2025-06-10"),
        ("Plancher-les-Mines", "2025-07-01"), ("Seveux", "2025-07-01"), ("Frasne-le-Château", "2025-07-21"),
        ("Le Chenalot", "2025-08-01"), ("Melisey", "2025-08-01"), ("Beaumotte-Cirey", "2025-08-18"),
        ("Les Aynans", "2025-09-15"), ("Corre", "2025-10-01"), ("Pin", "2025-10-13"),
        ("La Lanterne", "2025-10-13"), ("Pesmes", "2025-10-30"), ("Aillevillers", "2025-12-01"),
        ("Plancher-Bas", "2025-12-01"), ("Fallon", "2025-12-10"), ("La Côte", "2025-12-31"),
        ("Bucey-lès-Gy", "2026-01-12"), ("Loulans-Verchamp", "2026-02-04"), ("Voray-sur-l'Ognon", "2026-02-11"),
        ("Esprels", "2026-02-27"), ("Corbenay", "2026-03-16"), ("Dampierre-sur-Linotte", "2026-03-16")]
ecrire("cpi_conventions_2025_2026.csv", ["cpi", "date_signature_convention", "page_source", "methode"],
       [[c, d, 50, "transcription visuelle (carte image au 18/03/2026)"] for c, d in conv])

# ---------------------------------------------------------------- 10. carences ambulancières p. 100-101
# Étiquettes du graphique p. 101 (texte extrait du PDF), années confirmées par le texte p. 100
# (« 3 320 missions » en 2021, baisse de 46 % jusqu'en 2025).
car = {2021: 3320, 2022: 3206, 2023: 2066, 2024: 1925, 2025: 1774}
assert all(str(v) in page(101) for v in car.values())
ecrire("carences_ambulancieres_2021_2025.csv", ["annee", "carences", "page_source", "methode"],
       [[a, v, 101, "étiquettes du graphique"] for a, v in car.items()])
