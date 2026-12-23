"""Calage du jeu simulé sur les chiffres publics du SDACR 2026 : le jeu complet (calcul/sortie/base/
courante, produit par jeu_simule_obsis.py puis accepté par l'import) doit retrouver ce que le SDIS
publie. Ignoré si le jeu n'a pas été généré."""
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

import indicateurs as ind
from commun import PROPRE, SORTIE, lire_csv, normaliser

BASE = SORTIE / "base" / "courante"
pytestmark = pytest.mark.skipif(not (BASE / "manifeste.json").exists(), reason="jeu simulé non généré")


@pytest.fixture(scope="module")
def t():
    t = ind.charger(BASE)
    if t["manifeste"].get("nature") != "simule":
        pytest.skip("la base courante n'est pas le jeu simulé")
    return ind.preparer(t)


def test_volumes_2025(t):
    act = {a["type"]: int(a["interventions"]) for a in lire_csv(PROPRE / "activite_sdis70_2021_2025.csv") if a["annee"] == "2025"}
    fam = t["interventions"]["famille"].value_counts()
    assert len(t["interventions"]) == act["Total"] == 18848
    for f, cle in (("SSUAP", "SSUAP"), ("INC", "INC"), ("AVP", "AVP"), ("OD", "OD"), ("RTN", "RTNc")):
        assert fam[f] == act[cle]
    assert len(ind.comptes_activite(t, "carences")) == 1774
    assert len(ind.comptes_activite(t, "relevages")) == 1196


def test_non_reponse_par_centre_exacte(t):
    m = ind.mesures_non_reponse(t)
    noms = t["nomenclature_centres"].set_index("code_centre")["nom"].map(normaliser)
    m = m.assign(cle=m["centre"].map(noms))
    for l in lire_csv(PROPRE / "non_reponse_1er_appel_2025.csv"):
        k = normaliser(l["centre"])
        g = m[m["cle"].str.startswith(k[:8])]
        assert len(g) == int(l["operations_secteur"]), l["centre"]
        assert int(g["valeur"].sum()) == int(l["operations_non_assurees"]), l["centre"]


def test_delais_moyens_2025(t):
    m = ind.mesures_alerte_arrivee(t)
    for f, cible in (("SSUAP", 12.09), ("INC", 17.08)):
        assert m[m["famille"] == f]["valeur"].mean() == pytest.approx(cible, abs=0.05)
    assert m[m["famille"].isin(["SSUAP", "INC"])]["valeur"].mean() == pytest.approx(12.52, abs=0.1)


def test_disponibilite_des_28_centres(t):
    """Effectif déclaré moyen de chaque centre, semaine et week-end : à 15 % près de la moyenne du
    SDACR (p. 75-76), et la part du temps à zéro à 3 points près (p. 77). L'écart d'un centre vient
    du tirage au sort (une année ne compte que 104 jours de week-end, et une journée creuse reste
    creuse plusieurs heures) ; sur les 28 centres réunis, l'écart doit rester sous 2 %."""
    debut, fin = pd.Timestamp(t["manifeste"]["periode_debut"]), pd.Timestamp(t["manifeste"]["periode_fin"])
    comptes, instants = ind.effectif_declare(t, debut, fin)
    we = instants.dayofweek >= 5
    o = ind.officiel()["dispo"]
    total_sim, total_off = 0.0, 0.0
    for code, d in o.items():
        for jour, sel in (("semaine", ~we), ("week-end", we)):
            moy_off = np.nanmean([v for v in d[f"effectif_moyen_disponible|{jour}"] if v is not None])
            zero_off = np.nanmean([v for v in d[f"pct_temps_effectif_nul|{jour}"] if v is not None])
            c = comptes[code][sel]
            assert c.mean() == pytest.approx(moy_off, rel=0.15), (code, jour)
            assert 100 * (c == 0).mean() == pytest.approx(zero_off, abs=3), (code, jour)
            total_sim += c.mean()
            total_off += moy_off
    assert total_sim == pytest.approx(total_off, rel=0.02)


def test_aucun_texte_libre_ni_nom(t):
    for nom in ("appels", "interventions", "engins_engages", "agents_engages", "plannings"):
        for col in t[nom].columns:
            assert not any(m in col for m in ("nom", "adresse", "commentaire", "telephone")), (nom, col)
