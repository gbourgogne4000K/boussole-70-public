"""Recalcule la carte à partir des seuls fichiers de web/public/donnees/ (sans matrices.npz).

Même formule que couverture.py : sans rien changer, il retrouve les fichiers publiés au carreau près.
Sert quand une entrée change (plan de déploiement, probabilités, pénalité) et que les fichiers
intermédiaires de calcul/sortie/ ne sont pas sur le poste.

Usage : .venv/bin/python calcul/recalculer_web.py            # contrôle seulement
        .venv/bin/python calcul/recalculer_web.py --plan     # applique plan_deploiement_officiel.csv
"""
import json
import sys

import numpy as np

from commun import PROPRE, RACINE, creneaux, lire_csv

WEB = RACINE / "web" / "public" / "donnees"
MINUTES = 46
COLONNES = {"sap": "appel1_sap", "feu": "appel1_feu", "div": "appel1_div", "sap2": "appel2_sap", "feu2": "appel2_feu",
            "cpi": "cpi_conventionne"}


def lire(nom, dossier=WEB):
    return json.loads((dossier / nom).read_text(encoding="utf-8"))


def ecrire(nom, obj, dossier=WEB):
    (dossier / nom).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def candidats(profil, n, dossier=WEB):
    """Couples (carreau, centre, secondes) à moins de 45 min de route."""
    b = (dossier / f"candidats_{profil}.bin").read_bytes()
    d = np.frombuffer(b, np.uint32, n + 1)
    t = int(d[-1])
    return (np.repeat(np.arange(n), np.diff(d)), np.frombuffer(b, np.uint16, t, (n + 1) * 4).astype(int),
            np.frombuffer(b, np.uint16, t, (n + 1) * 4 + 2 * t).astype(float))


def calculer(mission, cand, pop, roles, garde_min, penalite):
    """Blocs uint8 [4 (p10, p15, p20, médiane) x 96 x carreaux], et [96 x 4] (10, 15, 20 min en %, temps moyen)."""
    n = len(pop)
    roles = np.asarray(roles)
    pos = np.full(len(roles), -1)
    pos[mission["centres"]] = np.arange(len(mission["centres"]))
    car, c, t = cand
    k = pos[c] >= 0
    car, c, t = car[k], c[k], t[k]
    j = pos[c]
    p, d, premier_plan = np.array(mission["p"], float), np.array(mission["d"], float), np.array(mission["premier"])
    eligible = (roles[c] == 0) | (roles[c] == 3)
    blocs, synthese, cache = np.zeros((4, 96, n), np.uint8), [], {}
    for s in range(96):
        cle = d[:, s].tobytes()
        if cle not in cache:
            arr = np.ceil((t + d[j, s] * 60) / 60)
            # Premier appelé : celui du plan, sinon le plus rapide des CI et CIP (égalité : plus petit index).
            tri = np.where(c == premier_plan[car], -1, np.where(eligible, arr, np.inf))
            ordre = np.lexsort((j, tri, car))
            tete = ordre[np.r_[True, car[ordre][1:] != car[ordre][:-1]]]
            tete = tete[np.isfinite(tri[tete])]
            est_premier = np.zeros(len(car), bool)
            est_premier[tete] = True
            en_garde = np.zeros(n, bool)
            en_garde[car[tete]] = (roles[c[tete]] == 3) & (d[j[tete], s] == garde_min)
            ajout = np.where(eligible & ~en_garde[car], penalite, 0)
            ajout = np.where(roles[c] == 2, penalite, ajout)
            arr = arr + np.where(est_premier, 0, ajout)
            q = arr < MINUTES
            cache[cle] = (car[q] * MINUTES + arr[q].astype(int), j[q])
        case, jj = cache[cle]
        log_survie = np.log1p(-np.clip(p[:, s], 0, 0.999999))
        v = 1 - np.exp(np.bincount(case, log_survie[jj], n * MINUTES).reshape(n, MINUTES).cumsum(1))
        for b, minute in enumerate((10, 15, 20)):
            blocs[b, s] = np.round(100 * v[:, minute])
        atteint = v >= 0.5
        blocs[3, s] = np.where(atteint.any(1), atteint.argmax(1), 255)
        synthese.append([100 * float(v[:, m] @ pop / pop.sum()) for m in (10, 15, 20)] + [float((1 - v).sum(1) @ pop / pop.sum())])
    return blocs, np.array(synthese)


def lignes_synthese(cle, syn):
    return [dict(mission=cle, type_jour=j, heure=h, pop_10=str(round(x[0], 2)), pop_15=str(round(x[1], 2)),
                 pop_20=str(round(x[2], 2)), temps_moyen_min=str(round(x[3], 2))) for (j, h), x in zip(creneaux(), syn)]


def plan_web(centres, source):
    """plan.json, comme exporter_web.py."""
    index = {c["nom"]: k for k, c in enumerate(centres) if c["type"] != "VOISIN"}
    return {"source": source, "communes": {
        x["code_insee"]: {**{k: index.get(x[c]) for k, c in COLONNES.items()},
                          "lu": {k: x[c + "_lu"] for k, c in COLONNES.items() if x[c + "_lu"] and not x[c]}}
        for x in lire_csv(PROPRE / "plan_deploiement_officiel.csv")}}


def secteurs_officiels():
    """Contours des secteurs de 1er appel du plan, comme secteurs.py."""
    from shapely.geometry import mapping, shape
    from shapely.ops import unary_union
    geo = {f["properties"]["code"]: shape(f["geometry"]) for f in json.load(open(PROPRE / "communes_70_contours.geojson"))["features"]}
    groupes = {}
    for x in lire_csv(PROPRE / "plan_deploiement_officiel.csv"):
        nom = x["appel1_sap"] or x["appel1_sap_lu"]
        if nom and x["code_insee"] in geo:
            groupes.setdefault(nom, []).append(geo[x["code_insee"]])
    feats = []
    for nom, gs in groupes.items():
        poly = unary_union(gs).simplify(0.0008, preserve_topology=True)
        feats.append({"type": "Feature", "properties": {"nom": nom, "communes": len(gs)}, "geometry": mapping(poly)})
        feats.append({"type": "Feature", "properties": {"nom": f"{nom} ({len(gs)})", "etiquette": True},
                      "geometry": mapping(poly.representative_point())})
    return {"type": "FeatureCollection", "features": feats}


def main(appliquer_plan):
    modele, carreaux, centres, hyp = lire("modele.json"), lire("carreaux.json"), lire("centres.json"), lire("hypotheses.json")
    pop = np.array(carreaux["pop"], float)
    cand = {p: candidats(p, len(pop)) for p in ("vl", "pl")}
    if appliquer_plan:
        plan = plan_web(centres, lire("plan.json")["source"])
        codes = [carreaux["codes"][k] for k in carreaux["com"]]
    synthese = []
    for cle, m in modele["missions"].items():
        if appliquer_plan:
            utiles, col = set(m["centres"]), hyp["missions"][cle]["plan"]
            cibles = [plan["communes"].get(c, {}).get(col) for c in codes]
            m["premier"] = [v if v in utiles else -1 for v in cibles]
        blocs, syn = calculer(m, cand[m["profil"]], pop, modele["regles"]["role"], modele["regles"]["garde_min"], modele["penalite_min"])
        synthese += lignes_synthese(cle, syn)
        fichier = WEB / f"couverture_{cle}.bin"
        ancien = np.frombuffer(fichier.read_bytes(), np.uint8).reshape(blocs.shape)
        print(f"{cle} : {100 * np.mean(ancien != blocs):.3f} % des cases changent ; premier appelé du plan pour "
              f"{sum(v >= 0 for v in m['premier'])} carreaux sur {len(pop)} ; 20 min en moyenne {syn[:, 2].mean():.2f} %")
        if appliquer_plan:
            fichier.write_bytes(blocs.tobytes())
    if appliquer_plan:
        ecrire("modele.json", modele)
        ecrire("plan.json", plan)
        ecrire("synthese.json", synthese)
        ecrire("secteurs_officiel.geojson", secteurs_officiels())


if __name__ == "__main__":
    main("--plan" in sys.argv)
