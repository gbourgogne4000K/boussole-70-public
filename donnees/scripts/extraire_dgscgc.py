#!/usr/bin/env python3
"""Statistiques annuelles d'interventions des SIS (DGSCGC, data.gouv) pour le 70 et ses voisins, format long.

Usage : python3 -I extraire_dgscgc.py <dossier_csv> <sortie.csv>
Fichiers interventionsAAAA.csv en Windows-1252, séparateur « ; », séparateur de milliers rendu « ? ».
"""
import csv, glob, os, re, sys

DEPTS = {"70", "25", "39", "90", "21", "52", "88"}
out = []
for p in sorted(glob.glob(os.path.join(sys.argv[1], "interventions*.csv"))):
    with open(p, encoding="cp1252", errors="replace") as f:
        rows = list(csv.reader(f, delimiter=";"))
    head = rows[0]
    i_num = head.index("Numéro")
    for r in rows[1:]:
        if len(r) < len(head) or r[i_num].strip() not in DEPTS:
            continue
        for k in range(i_num + 2, len(head)):
            v = r[k].replace("?", "").replace(" ", "").replace(" ", "").strip()
            if head[k].startswith("Catégorie"):
                out.append([r[0], r[i_num], r[i_num + 1], head[k], v, os.path.basename(p)])
            elif re.fullmatch(r"-?\d+", v):
                out.append([r[0], r[i_num], r[i_num + 1], head[k], int(v), os.path.basename(p)])
with open(sys.argv[2], "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["annee", "departement_num", "departement", "indicateur", "valeur", "fichier_source"])
    w.writerows(out)
print(len(out), "lignes")
