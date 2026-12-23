"""Compare 40 temps VL tirés au hasard (graine fixe) au calculateur d'itinéraire de l'IGN.

Le service IGN (Géoplateforme, bdtopo-osrm, profil voiture) n'est pas un véhicule de secours :
on attend des temps IGN un peu plus longs. Le but est de repérer une erreur grossière
(vitesses, sens uniques, accrochage au réseau), pas de caler le modèle.
Sortie : calcul/sortie/controle_ign.csv et un résumé à l'écran.
"""
import csv, json, time, urllib.request
from pathlib import Path
import numpy as np

S = Path(__file__).resolve().parent.parent / "sortie"
dep = list(csv.DictReader(open(S / "points_depart.csv")))
car = list(csv.DictReader(open(S / "carreaux.csv")))
m = np.load(S / "matrices.npz")["vl"]
rng = np.random.default_rng(70)
centres = [i for i, d in enumerate(dep) if d["type"] in ("CIP", "CI", "CPI")]
lignes = []
while len(lignes) < 40:
    i, j = int(rng.choice(centres)), int(rng.integers(len(car)))
    if m[i, j] == 65535 or m[i, j] > 2400:
        continue
    url = ("https://data.geopf.fr/navigation/itineraire?resource=bdtopo-osrm&profile=car&optimization=fastest"
           f"&start={dep[i]['lon']},{dep[i]['lat']}&end={car[j]['lon']},{car[j]['lat']}&timeUnit=second&getSteps=false")
    try:
        ign = json.load(urllib.request.urlopen(url, timeout=20))["duration"]
    except Exception as e:
        print("échec IGN", e); time.sleep(1.2); continue
    lignes.append(dict(centre=dep[i]["nom"], carreau=car[j]["idcar"], modele_s=int(m[i, j]), ign_s=round(ign)))
    time.sleep(1.2)
with open(S / "controle_ign.csv", "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(lignes[0])); w.writeheader(); w.writerows(lignes)
r = np.array([l["modele_s"] / l["ign_s"] for l in lignes])
print(f"rapport modèle / IGN : médiane {np.median(r):.2f}, 10e centile {np.percentile(r,10):.2f}, 90e {np.percentile(r,90):.2f}")
print(f"écart absolu médian : {np.median([abs(l['modele_s']-l['ign_s']) for l in lignes])/60:.1f} min")
