"""Tests dorés : un petit jeu construit à la main, dont chaque bonne réponse est calculée ici, à la
main, dans les commentaires. Chaque indicateur du catalogue doit retrouver exactement sa valeur.
Si un test casse, c'est le calcul qui a changé : on ne corrige jamais la valeur attendue sans
avoir compris pourquoi.

Le jeu (lundi 03/03/2025) :
  centres AAAA et BBBB (CI, zone est), PCPI (CPI, commune 70003) ; communes 70001, 70002, 70003,
  toutes en bassin « faible » (RF) : délai de référence 20 min en secours à personne et en incendie.

  I1 malaise, 70001, secteur AAAA : AAAA VSAV alerté 10:02:12, parti 10:08:12, sur place 10:18:12, à 3.
  I2 malaise, 70001, secteur AAAA : AAAA alerté 14:00 ne part pas ; BBBB VSAV alerté 14:04, parti
     14:06, sur place 14:20, à 2 (incomplet).
  I3 feu de bâtiment, 70002, secteur BBBB : BBBB FPT alerté 20:00, parti 20:10, sur place 20:35, à 4.
  I4 relevage, 70003, secteur AAAA : PCPI VPS alerté 09:00, parti 09:08, sur place 09:10, à 2.
  I5 carence, 70003, secteur AAAA : AAAA VSAV alerté 21:00, parti 21:05, sur place 21:25, à 3.
  I6 opération diverse, 70001, secteur AAAA : AAAA VTU alerté 15:00, parti 15:07, sur place 15:20, à 2.
"""
import csv
import json
from pathlib import Path

import pandas as pd
import pytest

import indicateurs as ind
from format_obsis import NOMENCLATURES, TABLES, VERSION_FORMAT

J = "2025-03-03 "
J2 = "2025-03-04 "
H = {k: f"{n:016x}" for n, k in enumerate(
    ["I1", "I2", "I3", "I4", "I5", "I6", "E1", "E2a", "E2b", "E3", "E4", "E5", "E6",
     "A1", "A2", "A3", "A4", "A5", "A6", "A7", "a1", "a2", "a3", "s1"], start=1)}

# appels : (id, inter, primo, arrivée, présentation, décroché, alerte)
APPELS = [
    ("A1", "I1", "O", "10:00:00", "10:00:02", "10:00:12", "10:02:12"),   # décroché 10 s, traitement 120 s
    ("A2", "I2", "O", "13:57:30", "13:57:30", "13:57:40", "14:00:00"),   # 10 s, 140 s
    ("A3", "I3", "O", "19:58:00", "19:58:00", "19:58:20", "20:00:00"),   # 20 s, 100 s
    ("A4", "I4", "O", "08:58:30", "08:58:30", "08:59:00", "09:00:00"),   # 30 s, 60 s
    ("A5", "I5", "O", "20:58:30", "20:58:30", "20:58:40", "21:00:00"),   # 10 s, 80 s
    ("A6", "I6", "O", "14:57:40", "14:57:40", "14:58:20", "15:00:00"),   # 40 s, 100 s
    ("A7", "", "N", "16:00:00", "16:00:01", "", ""),                     # appel perdu : exclu
]
# interventions : (id, commune, secteur, nature, famille, carence, alerte, premier sur place, fin)
INTERS = [
    ("I1", "70001", "AAAA", "SAP-MAL", "SSUAP", "N", "10:02:12", "10:18:12", "11:40:12"),
    ("I2", "70001", "AAAA", "SAP-MAL", "SSUAP", "N", "14:00:00", "14:20:00", "15:10:00"),
    ("I3", "70002", "BBBB", "INC-BAT", "INC", "N", "20:00:00", "20:35:00", "22:10:00"),
    ("I4", "70003", "AAAA", "SAP-REL", "SSUAP", "N", "09:00:00", "09:10:00", "10:05:00"),
    ("I5", "70003", "AAAA", "SAP-CAR", "SSUAP", "O", "21:00:00", "21:25:00", "22:35:00"),
    ("I6", "70001", "AAAA", "OD-AUT", "OD", "N", "15:00:00", "15:20:00", "16:30:00"),
]
# engins : (id, inter, centre, type, alerte, départ, sur place, retour dispo, effectif)
ENGINS = [
    ("E1", "I1", "AAAA", "VSAV", "10:02:12", "10:08:12", "10:18:12", "11:30:12", 3),   # durée 88 min
    ("E2a", "I2", "AAAA", "VSAV", "14:00:00", "", "", "", 0),                         # non parti
    ("E2b", "I2", "BBBB", "VSAV", "14:04:00", "14:06:00", "14:20:00", "15:04:00", 2),  # 60 min
    ("E3", "I3", "BBBB", "FPT", "20:00:00", "20:10:00", "20:35:00", "22:00:00", 4),    # 120 min
    ("E4", "I4", "PCPI", "VPS", "09:00:00", "09:08:00", "09:10:00", "10:00:00", 2),    # 60 min
    ("E5", "I5", "AAAA", "VSAV", "21:00:00", "21:05:00", "21:25:00", "22:30:00", 3),   # 90 min
    ("E6", "I6", "AAAA", "VTU", "15:00:00", "15:07:00", "15:20:00", "16:22:00", 2),    # 82 min
]
# plannings : (agent, centre, statut, type, début, fin)
PLANNINGS = [
    ("a1", "AAAA", "SPV", "ASTREINTE", J + "00:00:00", J2 + "00:00:00"),   # 24 h
    ("a2", "AAAA", "SPV", "ASTREINTE", J + "00:00:00", J + "12:00:00"),    # 12 h
    ("a3", "AAAA", "SPV", "GARDE", J + "00:00:00", J + "12:00:00"),        # 12 h dont 12 h de garde
    ("s1", "BBBB", "SPP", "GARDE", J + "08:00:00", J + "10:00:00"),
    # déclarés pour l'avenir (après l'extraction du 04/03 à 4 h) : AAAA complet pendant 24 h, puis plus rien
    ("a1", "AAAA", "SPV", "ASTREINTE", J2 + "04:00:00", "2025-03-05 04:00:00"),
    ("a2", "AAAA", "SPV", "ASTREINTE", J2 + "04:00:00", "2025-03-05 04:00:00"),
    ("a3", "AAAA", "SPV", "ASTREINTE", J2 + "04:00:00", "2025-03-05 04:00:00"),
]


def _ecrire(dossier, nom, entete, lignes):
    with open(dossier / f"{nom}.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(entete)
        w.writerows(lignes)


def construire(dossier):
    d = lambda h: (J + h) if h else ""
    _ecrire(dossier, "appels", TABLES["appels"], [
        [H[a], H[i] if i else "", "simulation", "18", p, d(ar), d(pr), d(de), d(al), ""] for a, i, p, ar, pr, de, al in APPELS])
    _ecrire(dossier, "interventions", TABLES["interventions"], [
        [H[i], "simulation", c, s, n, f, ca, d(al), d(al), d(sl), d(fi)] for i, c, s, n, f, ca, al, sl, fi in INTERS])
    _ecrire(dossier, "engins_engages", TABLES["engins_engages"], [
        [H[e], H[i], "simulation", c, ty, d(al), d(de), d(sl), d(sl), "", "", d(re), d(re or al), eff]
        for e, i, c, ty, al, de, sl, re, eff in ENGINS])
    _ecrire(dossier, "agents_engages", TABLES["agents_engages"], [])
    _ecrire(dossier, "plannings", TABLES["plannings"], [
        [H[a], "simulation", c, st, "HDR", ty, de, fi] for a, c, st, ty, de, fi in PLANNINGS])
    _ecrire(dossier, "nomenclature_centres", NOMENCLATURES["centres"], [
        ["AAAA", "Centre A", "CI", "est", "70001"], ["BBBB", "Centre B", "CI", "est", "70002"],
        ["PCPI", "CPI C", "CPI", "est", "70003"], ["HORS70", "Voisin", "HORS70", "hors", ""]])
    _ecrire(dossier, "nomenclature_natures", NOMENCLATURES["natures"], [
        ["SAP-MAL", "Malaise", "SSUAP", "N"], ["SAP-REL", "Relevage", "SSUAP", "O"], ["SAP-CAR", "Carence", "SSUAP", "N"],
        ["INC-BAT", "Feu de bâtiment", "INC", "N"], ["OD-AUT", "Divers", "OD", "N"]])
    _ecrire(dossier, "nomenclature_types_engins", NOMENCLATURES["types_engins"], [
        ["VSAV", "VSAV", 3, 3], ["FPT", "FPT", 6, 4], ["VTU", "VTU", 2, 2], ["VPS", "VPS", 2, 2]])
    (dossier / "manifeste.json").write_text(json.dumps({
        "format": VERSION_FORMAT, "nature": "simule", "source": "jeu doré", "periode_debut": J + "00:00:00",
        "periode_fin": J2 + "00:00:00", "date_extraction": J2 + "04:00:00"}), encoding="utf-8")


@pytest.fixture(scope="module")
def t(tmp_path_factory):
    dossier = tmp_path_factory.mktemp("dore")
    construire(dossier)
    return ind.charger(dossier)


def brut(m, stat):
    """Valeur sans secret statistique (le jeu doré a moins de 11 interventions : tout serait masqué)."""
    v = m["valeur"].astype(float)
    return {"moyenne": v.mean(), "mediane": v.median(), "taux": 100 * v.mean()}[stat]


def de(m, ident):
    return m.set_index("id_intervention").loc[H[ident], "valeur"]


# --- Délais -------------------------------------------------------------------------------------

def test_delai_decroche(t):
    m = ind.mesures_decroche(t)
    assert len(m) == 6                                  # l'appel perdu est exclu
    assert brut(m, "moyenne") == pytest.approx(20.0)   # (10+10+20+30+10+40) / 6


def test_traitement_alerte(t):
    assert brut(ind.mesures_traitement(t), "moyenne") == pytest.approx(100.0)   # (120+140+100+60+80+100) / 6


def test_delai_depart(t):
    m = ind.mesures_delai_depart(t)
    assert sorted(m["valeur"].round(6)) == [2, 5, 6, 7, 8, 10]       # AAAA n'est pas mesuré sur I2 (non parti)
    assert brut(m, "mediane") == pytest.approx(6.5)
    assert brut(m[m["centre"] == "AAAA"], "mediane") == pytest.approx(6.0)   # 6, 5, 7


def test_delai_depart_compte_la_premiere_alerte_du_centre(t):
    m = ind.mesures_delai_depart(t)
    assert de(m[m["centre"] == "BBBB"], "I2") == pytest.approx(2.0)   # alerte 14:04 -> départ 14:06


def test_acheminement(t):
    m = ind.mesures_acheminement(t)
    assert brut(m, "moyenne") == pytest.approx(14.0)   # (10+14+25+2+20+13) / 6


def test_delai_intervention(t):
    m = ind.mesures_delai_intervention(t)
    assert de(m, "I1") == pytest.approx(18 + 10 / 60)   # présentation 10:00:02 -> 10:18:12
    assert brut(m, "moyenne") == pytest.approx(23.0)


def test_delai_sur_zone(t):
    m = ind.mesures_alerte_arrivee(t)
    sz = m[m["famille"].isin(ind.FAMILLES_DELAI)]
    assert brut(sz, "moyenne") == pytest.approx((16 + 20 + 35 + 10 + 25) / 5)


def test_hors_delai(t):
    m = ind.mesures_hors_delai(t)
    assert set(m["id_intervention"]) == {H["I1"], H["I2"], H["I3"]}   # carence, relevage, OD exclus
    assert bool(de(m, "I3")) and not bool(de(m, "I2"))                 # 35 min > 20 ; 20 min = 20 : dans le délai
    assert brut(m, "taux") == pytest.approx(100 / 3)


def test_taux_atteinte(t):
    m = ind.mesures_atteinte(t)
    assert bool(de(m, "I1"))          # VSAV à 3 en 16 min
    assert not bool(de(m, "I2"))      # VSAV à 2 : effectif non tenu
    assert not bool(de(m, "I3"))      # FPT à 4 et 35 min
    assert brut(m, "taux") == pytest.approx(100 / 3)


# --- Réponse des centres ---------------------------------------------------------------------------

def test_depart_incomplet(t):
    m = ind.mesures_depart_incomplet(t)
    assert len(m) == 6 and brut(m, "taux") == pytest.approx(100 * 2 / 6)   # VSAV à 2, FPT à 4


def test_depart_non_assure(t):
    m = ind.mesures_depart_non_assure(t)
    assert len(m) == 7 and brut(m, "taux") == pytest.approx(100 / 7)


def test_non_reponse(t):
    m = ind.mesures_non_reponse(t)
    assert set(m["id_intervention"]) == {H["I1"], H["I2"], H["I3"], H["I5"]}   # sans relevage ni OD
    assert brut(m, "taux") == pytest.approx(25.0)
    assert brut(m[m["centre"] == "AAAA"], "taux") == pytest.approx(100 / 3)
    assert brut(m[m["centre"] == "BBBB"], "taux") == pytest.approx(0.0)


def test_premier_arrive_cpi(t):
    m = ind.mesures_premier_arrive_cpi(t)
    assert set(m["id_intervention"]) == {H["I4"], H["I5"]}   # interventions de la commune du CPI
    assert brut(m, "taux") == pytest.approx(50.0)


def test_voisins_remplacants(t):
    v = ind.voisins_remplacants(t, "AAAA")
    assert [x["code"] for x in v] == ["BBBB"]
    assert v[0]["remplacements"] == "< 11"   # 1 secours à personne : masqué


# --- Activité ----------------------------------------------------------------------------------------

def test_carences_relevages(t):
    assert len(ind.comptes_activite(t, "carences")) == 1
    assert len(ind.comptes_activite(t, "relevages")) == 1
    assert len(ind.comptes_activite(t, "interventions")) == 6


def test_duree_engagement(t):
    assert brut(ind.mesures_duree_engagement(t), "moyenne") == pytest.approx(500 / 6)


# --- Disponibilité -------------------------------------------------------------------------------------

def test_effectif_declare_et_armable(t):
    debut, fin = pd.Timestamp(J + "00:00"), pd.Timestamp(J2 + "00:00")
    comptes, instants = ind.effectif_declare(t, debut, fin)
    a = comptes["AAAA"]
    assert len(a) == 48 and list(a[:24]) == [3] * 24 and list(a[24:]) == [1] * 24
    assert list(comptes["BBBB"][16:20]) == [1] * 4 and comptes["BBBB"].sum() == 4
    assert 100 * ind.armable(a, 3).mean() == pytest.approx(50.0)
    demi = instants.hour * 2 + instants.minute // 30
    jour = (demi >= ind.JOUR_DEBUT) & (demi < ind.JOUR_FIN)
    assert a[jour].mean() == pytest.approx((10 * 3 + 14 * 1) / 24)    # 7 h - 19 h
    assert a[~jour].mean() == pytest.approx((14 * 3 + 10 * 1) / 24)


def test_ruptures_prevues(t):
    r = ind.ruptures_prevues(t, pd.Timestamp(J2 + "04:00"))
    a = [x for x in r if x["centre"] == "AAAA"]
    # AAAA : 3 déclarés jusqu'au 05/03 à 4 h, puis plus personne -> une seule rupture VSAV, à J+7.
    assert len(a) == 1 and a[0]["type_engin"] == "VSAV" and a[0]["horizon"] == "J+7"
    assert a[0]["debut"] == pd.Timestamp("2025-03-05 04:00") and a[0]["creneaux"] == 6 * 48
    b = sorted((x["type_engin"], x["horizon"], x["creneaux"]) for x in r if x["centre"] == "BBBB")
    assert b == [("FPT", "J+1", 7 * 48), ("VSAV", "J+1", 7 * 48)]   # BBBB n'a rien déclaré
    assert not [x for x in r if x["centre"] == "PCPI"]               # les CPI : pas de VSAV ni de FPT


def test_heures_et_equite(t):
    h = ind.heures_par_agent(t, pd.Timestamp(J + "00:00"), pd.Timestamp(J2 + "00:00")).set_index("id_agent")
    assert h.loc[H["a1"], "heures"] == pytest.approx(24) and h.loc[H["a3"], "garde"] == pytest.approx(12)
    # Grille IGA-IGSC sur dix volontaires construits à la main.
    df = pd.DataFrame({"heures": [50, 50, 50, 50, 50, 100, 250, 500, 700, 1200], "garde": [0] * 8 + [650, 0]})
    e = ind.equite(df)
    assert e["volontaires"] == 10 and e["heures_total"] == 3000
    assert e["part_top10"] == pytest.approx(40.0)            # 1 200 sur 3 000
    assert e["plus_de_600h_total"] == 2 and e["plus_de_600h_garde"] == 1
    assert [x["volontaires"] for x in e["tranches"]] == [6, 1, 1, 1, 0, 1]
    assert e["tranches"][0]["part_heures"] == pytest.approx(11.7)   # 350 / 3 000


# --- Secret statistique ----------------------------------------------------------------------------------

def test_masquer():
    assert ind.masquer(4.2, 10) == "< 11"
    assert ind.masquer(4.2, 11) == 4.2
    assert ind.masquer(4.2, 0) == 4.2   # aucune intervention de secours à personne : la règle ne s'applique pas


def test_cellule_masquee(t):
    c = ind.cellule(ind.mesures_non_reponse(t), "taux")
    assert c == {"v": "< 11", "n": "< 11"}


def test_calcul_complet_sur_le_jeu_dore(t):
    """La chaîne complète tourne sur le petit jeu, et toute case de secours à personne y est masquée."""
    f = ind.calculer(t)
    tuiles = {x["id"]: x for x in f["departement.json"]["tuiles"]}
    assert tuiles["non_reponse"]["simule"]["annee"]["v"] == "< 11"
    assert f["centre/AAAA.json"]["chiffres"]["delai_depart"]["v"] == "< 11"
    assert f["meta.json"]["nature"] == "simule"
    assert set(f) >= {"meta.json", "catalogue.json", "departement.json", "centres.json", "zones.json", "ruptures.json", "equite.json"}


def test_catalogue_complet():
    """Chaque indicateur du catalogue a sa définition complète et une fonction qui existe."""
    cat = json.loads((Path(ind.__file__).parent / "catalogue_indicateurs.json").read_text(encoding="utf-8"))
    for i in cat["indicateurs"]:
        for champ in ("definition", "debut", "fin", "source_definition", "unite", "sens", "statut"):
            assert i[champ] is not None, (i["id"], champ)
        assert hasattr(ind, i["fonction"]), i["fonction"]
    a_valider = {i["id"] for i in cat["indicateurs"] if i["statut"] == "proposition à valider"}
    assert {"depart_incomplet", "non_reponse"} <= a_valider
