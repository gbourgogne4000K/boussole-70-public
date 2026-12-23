"""Exporte les résultats du calcul vers des fichiers compacts lus par l'écran carte.

Sortie : web/public/donnees/ (fichiers générés, jamais édités à la main, pas dans git).
  - meta.json          : date du calcul, sources, empreintes SHA-256 de chaque fichier ;
  - carreaux.json      : lon, lat, population, plus de 65 ans, commune de chaque carreau ;
  - couverture_<mission>.bin : Uint8, 4 blocs de [96 créneaux x N carreaux] dans l'ordre
                         p10, p15, p20 (en %) puis médiane (minutes, 255 = au-delà de 45) ;
  - centres.json       : centres du SDIS 70 et voisins, avec disponibilité par créneau ;
  - synthese.json, hypotheses.json, verite.json : pour les bandeaux et l'écran Méthode ;
  - communes.geojson   : contours simplifiés ; dae.json, urgences.json : couches de points.

Usage : .venv/bin/python calcul/exporter_web.py
"""
import hashlib
import json
from datetime import datetime, timezone

import numpy as np
from shapely.geometry import mapping, shape

from commun import PROPRE, RACINE, SORTIE, creneaux, lire_csv, normaliser

WEB = RACINE / "web" / "public" / "donnees"


def ecrire_json(nom, obj):
    (WEB / nom).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def main():
    WEB.mkdir(parents=True, exist_ok=True)
    hyp = json.load(open(RACINE / "calcul" / "hypotheses.json"))
    cov = np.load(SORTIE / "couverture.npz")
    carreaux = lire_csv(SORTIE / "carreaux.csv")
    departs = lire_csv(SORTIE / "points_depart.csv")

    # Carreaux : tableaux parallèles, plus compacts qu'un GeoJSON de 13 389 polygones.
    codes = sorted({c["code_insee"] for c in carreaux})
    ecrire_json("carreaux.json", {
        "lon": [round(float(c["lon"]), 5) for c in carreaux],
        "lat": [round(float(c["lat"]), 5) for c in carreaux],
        "pop": [round(float(c["population"]), 1) for c in carreaux],
        "p65": [round(float(c["plus65"]), 1) for c in carreaux],
        "com": [codes.index(c["code_insee"]) for c in carreaux],
        "codes": codes,
    })

    # Les 3 centres du SDIS 70 (ou voisins) les plus proches de chaque carreau, par profil :
    # Uint16 [N x 3] index dans centres.json, puis Uint16 [N x 3] temps de route en secondes.
    mat = np.load(SORTIE / "matrices.npz")
    garde = [i for i, d in enumerate(departs) if d["type"] != "MAIRIE"]
    for profil in ("vl", "pl"):
        m = mat[profil][garde]
        ordre = np.argsort(m, axis=0)[:3].T.astype(np.uint16)
        temps = np.take_along_axis(m, ordre.T.astype(np.int64), axis=0).T.astype(np.uint16)
        (WEB / f"proches_{profil}.bin").write_bytes(np.ascontiguousarray(ordre).tobytes() + np.ascontiguousarray(temps).tobytes())

    # Simulateur de scénarios (web/shared/scenario.ts) :
    #  - candidats_<profil>.bin : pour chaque carreau, les centres (index dans centres.json) à
    #    moins de 45 min de route, format CSR : Uint32 [N+1] débuts, Uint16 index, Uint16 secondes ;
    #  - mairies/<insee>_<profil>.bin : Uint16 [N] secondes depuis la mairie (nouveau site possible) ;
    #  - modele.json : pour chaque mission, p (probabilité d'armer) et d (délai de départ, min)
    #    de chaque centre utile, par créneau, plus la pénalité de second appel.
    (WEB / "mairies").mkdir(exist_ok=True)
    for profil in ("vl", "pl"):
        m = mat[profil][garde]
        debuts, idx, tps = [0], [], []
        for j in range(m.shape[1]):
            k = np.flatnonzero(m[:, j] <= 45 * 60)
            idx.append(k.astype(np.uint16)); tps.append(m[k, j].astype(np.uint16))
            debuts.append(debuts[-1] + len(k))
        (WEB / f"candidats_{profil}.bin").write_bytes(np.array(debuts, np.uint32).tobytes()
                                                       + np.concatenate(idx).tobytes() + np.concatenate(tps).tobytes())
        for i, d in enumerate(departs):
            if d["type"] == "MAIRIE":
                (WEB / "mairies" / f"{d['code_insee']}_{profil}.bin").write_bytes(mat[profil][i].astype(np.uint16).tobytes())
    position = {g: n for n, g in enumerate(garde)}
    modele = {"penalite_min": hyp["penalite_second_appel_min"]["valeur"], "missions": {},
              # Règles de la chaîne d'alerte (couverture.py) : rôle de chaque centre de centres.json et
              # délai de départ d'une équipe de garde, pour que le navigateur applique la même règle.
              "regles": {"garde_min": hyp["delai_depart_min"]["garde_professionnels"]["valeur"],
                         "role": [{"CI": 0, "CIP": 3, "CPI": 1, "VOISIN": 2}[departs[g]["type"]] for g in garde]}}
    for mission, mdef in hyp["missions"].items():
        utiles = cov[f"{mission}_entree_utiles"]
        modele["missions"][mission] = {
            "profil": mdef["profil"],
            "centres": [position[int(u)] for u in utiles],
            "p": np.round(cov[f"{mission}_entree_p"].T.astype(np.float64), 6).tolist(),   # [centre][créneau]
            "d": cov[f"{mission}_entree_d"].T.tolist(),
            # Premier appelé du plan officiel pour chaque carreau (index dans centres.json, -1 : le plus rapide).
            "premier": [position[int(utiles[j])] if j >= 0 else -1 for j in cov[f"{mission}_entree_premier"]],
        }
    dist = json.load(open(SORTIE / "distribution_effectifs.json"))
    modele["effectifs"] = {str(position[int(i)]): v for i, v in dist.items()}  # [créneau][k-1] = P(au moins k)
    ecrire_json("modele.json", modele)

    for mission in hyp["missions"]:
        blocs = [cov[f"{mission}_{k}"] for k in ("p10", "p15", "p20", "median")]
        (WEB / f"couverture_{mission}.bin").write_bytes(np.concatenate([b.ravel() for b in blocs]).astype(np.uint8).tobytes())

    # Centres : disponibilité (probabilité d'armer, en %) par mission et créneau.
    slots = creneaux()
    pos_slot = {s: i for i, s in enumerate(slots)}
    dispo = {}
    for x in lire_csv(SORTIE / "disponibilite_centres.csv"):
        t = dispo.setdefault(normaliser(x["centre"]), {}).setdefault(x["mission"], [None] * len(slots))
        t[pos_slot[(x["type_jour"], x["heure"])]] = round(100 * float(x["p_armer"]))
    nr = {normaliser(x["centre"]): x for x in lire_csv(PROPRE / "non_reponse_1er_appel_2025.csv")}
    communes_centre = {normaliser(x["centre"]): x["commune"] for x in lire_csv(PROPRE / "centres_geo.csv")}
    centres = []
    for d in departs:
        if d["type"] == "MAIRIE":
            continue
        k = normaliser(d["nom"])
        c = {"id": d["id"], "nom": d["nom"], "type": d["type"], "lon": float(d["lon"]), "lat": float(d["lat"])}
        if d["type"] != "VOISIN":
            c["commune"] = communes_centre.get(k, "")
            c["dispo"] = dispo.get(k, {})
            if k in nr:
                c["non_reponse"] = {"operations": int(nr[k]["operations_secteur"]), "taux": float(nr[k]["taux_non_assurees_pct"]),
                                    "source": f"SDACR 2026 p. {nr[k]['page_source']}"}
        centres.append(c)
    # Contrôle 2025 des CPI (CA-2025-71) et matériel connu par centre (sources publiques).
    def cle_cpi(nom):
        n = normaliser(nom.split(" (")[0])
        for art in ("les", "le", "la"):
            if n.startswith(art) and len(n) > len(art) + 3:
                n2 = n[len(art):]
                if any(normaliser(c["nom"]).startswith(n2) for c in centres):
                    return n2
        return n.replace("fresnesst", "fresnesaint")
    controle = {cle_cpi(x["cpi_document"]): x for x in lire_csv(PROPRE / "cpi_controle_2025.csv")}
    materiel = {}
    for x in lire_csv(PROPRE / "materiel_connu_par_centre.csv"):
        materiel.setdefault(normaliser(x["centre"].split(" (")[0]), []).append({"materiel": x["materiel"], "statut": x["statut"], "source": x["source"]})
    rapproches = 0
    for c in centres:
        k = normaliser(c["nom"].split(" (")[0])
        if c["type"] == "CPI":
            x = controle.get(k) or next((v for kk, v in controle.items() if k.startswith(kk) or kk.startswith(k)), None)
            if x:
                c["controle_2025"] = {"conformite": x["conformite"], "convention": x["convention"], "observation": x["observation"], "source": "CA-2025-71 p. 3"}
                rapproches += 1
        if k in materiel:
            c["materiel"] = materiel[k]
    assert rapproches == 34, f"contrôle 2025 : {rapproches} CPI rapprochés sur 34"
    ecrire_json("centres.json", centres)

    # Plan de déploiement officiel (RO 2024, annexe 4) par commune : centres en index de centres.json
    # (null : autre département ou illisible, la lecture brute est dans « lu »). Fiche commune et simulation.
    index_nom = {c["nom"]: k for k, c in enumerate(centres) if c["type"] != "VOISIN"}
    colonnes = {"sap": "appel1_sap", "feu": "appel1_feu", "div": "appel1_div", "sap2": "appel2_sap", "feu2": "appel2_feu",
                "cpi": "cpi_conventionne"}
    ecrire_json("plan.json", {
        "source": hyp["plan_deploiement"]["source"],
        "communes": {x["code_insee"]: {**{k: index_nom.get(x[c]) for k, c in colonnes.items()},
                                       "lu": {k: x[c + "_lu"] for k, c in colonnes.items() if x[c + "_lu"] and not x[c]}}
                     for x in lire_csv(PROPRE / "plan_deploiement_officiel.csv")},
    })

    ecrire_json("synthese.json", lire_csv(SORTIE / "synthese.csv"))
    ecrire_json("hypotheses.json", hyp)
    ecrire_json("verite.json", json.load(open(SORTIE / "verite.json")))

    geo = json.load(open(PROPRE / "communes_70_contours.geojson"))
    for f in geo["features"]:
        f["geometry"] = mapping(shape(f["geometry"]).simplify(0.0004, preserve_topology=True))
        f["properties"] = {"code": f["properties"]["code"], "nom": f["properties"]["nom"], "population": f["properties"]["population"]}
    ecrire_json("communes.geojson", geo)

    dae = [{"lon": float(x["c_long_coor1"]), "lat": float(x["c_lat_coor1"]), "nom": x["c_nom"], "acces": x["c_acc"],
            "horaires": x["c_dispo_horaires"]} for x in lire_csv(PROPRE / "geodae_70.csv")
           if x["c_long_coor1"] and x["c_etat"] == "Actif"]
    ecrire_json("dae.json", dae)
    urg = {}
    for x in lire_csv(PROPRE / "urgences_70_et_limitrophes.csv"):
        u = urg.setdefault(x["finess_et"], {"nom": x["site"], "lon": float(x["lon"]), "lat": float(x["lat"]), "modalites": []})
        if x["modalite"] not in u["modalites"]:
            u["modalites"].append(x["modalite"])
    ecrire_json("urgences.json", list(urg.values()))

    empreintes = {f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(WEB.iterdir()) if f.is_file() and f.name != "meta.json"}
    ecrire_json("meta.json", {
        "calcule_le": datetime.now(timezone.utc).isoformat(timespec="minutes"),
        "nature": "modèle sur données publiques",
        "carreaux": len(carreaux), "creneaux": [f"{j} {h}" for j, h in slots],
        "missions": {k: v["nom"] for k, v in hyp["missions"].items()},
        "sources": [
            "SDACR 2026 du SDIS 70 (document de travail du 18/06/2026)",
            "INSEE, Filosofi 2021, carreaux de 200 m",
            "OpenStreetMap (Geofabrik, octobre 2026), réseau routier et casernes voisines",
            "geo.api.gouv.fr (communes), Géo'DAE (défibrillateurs), FINESS (urgences)",
        ],
        "empreintes_sha256": empreintes,
    })
    taille = sum(f.stat().st_size for f in WEB.rglob("*") if f.is_file())
    print(f"export : {len(list(WEB.iterdir()))} fichiers, {taille / 1e6:.1f} Mo")


if __name__ == "__main__":
    main()
