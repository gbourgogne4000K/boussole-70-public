#!/usr/bin/env python3
"""Défibrillateurs Géo'DAE du 70 (code INSEE de commune commençant par 70).

Usage : python3 -I extraire_geodae.py <geodae.csv> <sortie.csv>
Garde les colonnes utiles à la carte ; `c_etat_valid` et `c_etat_fonct` permettent de filtrer.
"""
import csv, sys

csv.field_size_limit(10**8)
COLS = ["gid", "c_etat_valid", "c_nom", "c_lat_coor1", "c_long_coor1", "c_xy_precis", "c_adr_num", "c_adr_voie",
        "c_com_cp", "c_com_insee", "c_com_nom", "c_acc", "c_acc_lib", "c_acc_etg", "c_acc_complt", "c_disp_complt",
        "c_etat_fonct", "c_dispo_horaires", "c_dae_mobile", "c_dermnt", "c_maj_don", "c_expt_rais", "c_etat", "c_doublon"]
n = 0
with open(sys.argv[1], encoding="utf-8", errors="replace", newline="") as f, open(sys.argv[2], "w", newline="", encoding="utf-8") as o:
    r = csv.DictReader(f, delimiter=";")
    w = csv.writer(o)
    w.writerow(COLS)
    for row in r:
        if (row.get("c_com_insee") or "").startswith("70"):
            w.writerow([(row.get(c) or "").replace("\n", " ") for c in COLS])
            n += 1
print(n, "DAE dans le 70")
