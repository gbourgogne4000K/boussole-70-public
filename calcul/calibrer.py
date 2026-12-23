"""Cale la pénalité de second appel sur un chiffre publié : 89,68 % des interventions incendie et secours à personne
en moins de 20 minutes (SDACR 2026 p. 59). Essaie 2 à 6 minutes, garde la valeur la plus
proche, l'écrit dans hypotheses.json et relance le modèle.

Pourquoi 2 à 6 minutes : c'est le temps plausible pour que le CTA constate qu'un centre ne répond pas
et engage le second appel. Au-delà, la pénalité ne représenterait plus rien d'opérationnel et
servirait seulement à cacher d'autres écarts du modèle (vitesses non calées, notamment). Depuis
le 14/10/2026, le modèle reste un peu optimiste même à 6 minutes : l'écart restant est affiché.

Autre réglage calé ailleurs : la disponibilité de chaque centre de volontaires (couverture.py, 2 bis).
Usage : .venv/bin/python calcul/calibrer.py
"""
import json
import subprocess
import sys

from commun import RACINE
import verite

H = RACINE / "calcul" / "hypotheses.json"


def essayer(pen):
    h = json.load(open(H))
    h["penalite_second_appel_min"]["valeur"] = pen
    json.dump(h, open(H, "w"), ensure_ascii=False, indent=2)
    subprocess.run([sys.executable, str(RACINE / "calcul" / "couverture.py")], check=True, capture_output=True)
    return verite.mesures()["pct_20min"]


resultats = {pen: essayer(pen) for pen in range(2, 7)}
for pen, v in resultats.items():
    print(f"pénalité {pen:2d} min -> {v:.2f} % en moins de 20 min")
meilleur = min(resultats, key=lambda p: abs(resultats[p] - 89.68))
print(f"retenu : {meilleur} min")
essayer(meilleur)
