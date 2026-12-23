"""Import « tout ou rien » :
  - le jeu simulé passe ;
  - un jeu volontairement abîmé (texte libre, nom de personne, doublon, départ avant l'alerte) est
    REFUSÉ, et la base garde l'extraction précédente ;
  - le rapport d'import existe avant le calcul et dit pourquoi.
Le jeu simulé est généré en version courte (45 jours) pour que les tests restent rapides : c'est le
même programme que pour l'année complète."""
import csv
import json
import shutil
from datetime import datetime
from pathlib import Path

import pandas as pd
import pytest

import jeu_simule_obsis
from ingestion.controles import lire_extraction, tous_les_controles
from ingestion.importer import communes_connues, empreintes_fichiers, importer
from ingestion.verdict import ACCEPTE, ACCEPTE_AVEC_RESERVES, REFUSE, verdict


@pytest.fixture(scope="session")
def jeu(tmp_path_factory):
    dossier = tmp_path_factory.mktemp("obsis") / "simule"
    jeu_simule_obsis.generer(dossier, graine=70, n_jours=45)
    return dossier


@pytest.fixture
def copie(jeu, tmp_path):
    """Une copie du jeu, que chaque test peut abîmer à sa façon."""
    d = tmp_path / "extraction"
    shutil.copytree(jeu, d)
    return d


def modifier(dossier, table, f):
    """Applique f au tableau (texte brut) puis réécrit le CSV."""
    chemin = Path(dossier) / f"{table}.csv"
    df = pd.read_csv(chemin, dtype=str, keep_default_na=False)
    df = f(df)
    df.to_csv(chemin, index=False, quoting=csv.QUOTE_MINIMAL)


def gravites(constats, code):
    return {c["gravite"] for c in constats if c["code"] == code}


# --- Le verdict -----------------------------------------------------------------------------------

def test_verdict_une_seule_regle():
    assert verdict([{"gravite": "ok"}]) == ACCEPTE
    assert verdict([{"gravite": "ok"}, {"gravite": "attention"}]) == ACCEPTE_AVEC_RESERVES
    assert verdict([{"gravite": "attention"}, {"gravite": "bloquant"}]) == REFUSE


# --- Le jeu simulé passe ------------------------------------------------------------------------------

def test_le_jeu_simule_passe(jeu, tmp_path):
    r = importer(jeu, tmp_path / "base")
    assert r["verdict"] in (ACCEPTE, ACCEPTE_AVEC_RESERVES), [c for c in r["constats"] if c["gravite"] != "ok"]
    assert r["statut"] == "installe"
    assert (tmp_path / "base" / "courante" / "interventions.csv").exists()
    assert empreintes_fichiers(tmp_path / "base" / "courante") == r["empreintes"]


def test_le_jeu_simule_complet_passe():
    """L'année complète, si elle a été générée (calcul/sortie/obsis_simule)."""
    dossier = Path(jeu_simule_obsis.SORTIE) / "obsis_simule"
    if not (dossier / "manifeste.json").exists():
        pytest.skip("jeu complet non généré")
    constats = tous_les_controles(lire_extraction(dossier), communes_connues())
    assert verdict(constats) != REFUSE, [c for c in constats if c["gravite"] == "bloquant"]


# --- Chaque défaut, un par un -------------------------------------------------------------------------

def test_colonne_de_texte_libre_refusee(copie):
    modifier(copie, "interventions", lambda df: df.assign(commentaire="victime consciente, voisin a appelé"))
    c = tous_les_controles(lire_extraction(copie), communes_connues())
    assert "bloquant" in gravites(c, "schema") and "bloquant" in gravites(c, "nominatif")
    assert verdict(c) == REFUSE


def test_nom_de_personne_refuse(copie):
    def f(df):
        df.loc[0, "id_agent"] = "Jean Dupont"
        return df
    modifier(copie, "plannings", f)
    c = tous_les_controles(lire_extraction(copie), communes_connues())
    assert "bloquant" in gravites(c, "nominatif")
    assert verdict(c) == REFUSE
    # Le rapport ne recopie jamais la valeur suspecte : seulement sa place.
    assert "Dupont" not in json.dumps(c, ensure_ascii=False)


def test_telephone_refuse(copie):
    def f(df):
        df.loc[3, "commune_insee"] = "06 12 34 56 78"
        return df
    modifier(copie, "interventions", f)
    c = tous_les_controles(lire_extraction(copie), communes_connues())
    assert "bloquant" in gravites(c, "nominatif")


def test_doublon_refuse(copie):
    modifier(copie, "interventions", lambda df: pd.concat([df, df.iloc[[5]]], ignore_index=True))
    c = tous_les_controles(lire_extraction(copie), communes_connues())
    assert "bloquant" in gravites(c, "doublons") and verdict(c) == REFUSE


def test_depart_avant_alerte(copie):
    """Une seule inversion : signalée (attention). Plus de 1 % des engins : refus."""
    def avancer(n):
        def f(df):
            partis = df.index[df["date_depart"] != ""][:n]
            al = pd.to_datetime(df.loc[partis, "date_alerte"])
            df.loc[partis, "date_depart"] = (al - pd.Timedelta(minutes=5)).dt.strftime("%Y-%m-%d %H:%M:%S")
            return df
        return f
    modifier(copie, "engins_engages", avancer(1))
    c = tous_les_controles(lire_extraction(copie), communes_connues())
    assert "attention" in gravites(c, "ordre") and "bloquant" not in gravites(c, "ordre")
    n = len(pd.read_csv(copie / "engins_engages.csv"))
    modifier(copie, "engins_engages", avancer(n // 50))   # 2 %
    c = tous_les_controles(lire_extraction(copie), communes_connues())
    assert "bloquant" in gravites(c, "ordre") and verdict(c) == REFUSE


def test_centre_inconnu(copie):
    def f(df):
        df.loc[: len(df) // 50, "centre"] = "XXXX"   # 2 % de centres inconnus
        return df
    modifier(copie, "engins_engages", f)
    c = tous_les_controles(lire_extraction(copie), communes_connues())
    assert "bloquant" in gravites(c, "codes")


def test_fichier_manquant(copie):
    (copie / "plannings.csv").unlink()
    c = tous_les_controles(lire_extraction(copie), communes_connues())
    assert verdict(c) == REFUSE


def test_volume_et_continuite_attention(copie):
    """Un jour vidé : alerte de volume et trou dans les dates, sans refus."""
    def f(df):
        jour = df["date_premier_appel"].str[:10]
        return df[jour != "2025-02-10"]
    modifier(copie, "interventions", f)
    # On retire aussi les engins de ce jour pour ne pas créer de références orphelines.
    ids = set(pd.read_csv(copie / "interventions.csv", dtype=str)["id_intervention"])
    modifier(copie, "engins_engages", lambda df: df[df["id_intervention"].isin(ids)])
    engins = set(pd.read_csv(copie / "engins_engages.csv", dtype=str)["id_engin_engage"])
    modifier(copie, "agents_engages", lambda df: df[df["id_engin_engage"].isin(engins)])
    modifier(copie, "appels", lambda df: df[(df["id_intervention"] == "") | df["id_intervention"].isin(ids)])
    c = tous_les_controles(lire_extraction(copie), communes_connues())
    assert "attention" in gravites(c, "volume") and "attention" in gravites(c, "continuite")
    assert verdict(c) == ACCEPTE_AVEC_RESERVES


# --- Tout ou rien : le jeu abîmé est refusé et la veille est conservée -----------------------------

def abimer(dossier):
    modifier(dossier, "interventions", lambda df: df.assign(observation="texte libre"))
    def nom(df):
        df.loc[0, "id_agent"] = "Marie Martin"
        return df
    modifier(dossier, "plannings", nom)
    modifier(dossier, "engins_engages", lambda df: pd.concat([df, df.iloc[[0]]], ignore_index=True))
    def depart(df):
        partis = df.index[df["date_depart"] != ""][: len(df) // 40]
        al = pd.to_datetime(df.loc[partis, "date_alerte"])
        df.loc[partis, "date_depart"] = (al - pd.Timedelta(minutes=3)).dt.strftime("%Y-%m-%d %H:%M:%S")
        return df
    modifier(dossier, "engins_engages", depart)


def test_jeu_abime_refuse_et_veille_conservee(jeu, copie, tmp_path):
    base = tmp_path / "base"
    r1 = importer(jeu, base, maintenant=datetime(2026, 1, 1, 4, 0))
    assert r1["statut"] == "installe"
    avant = empreintes_fichiers(base / "courante")

    abimer(copie)
    r2 = importer(copie, base, maintenant=datetime(2026, 1, 2, 4, 0))
    assert r2["verdict"] == REFUSE and r2["statut"] == "refuse"
    codes = {c["code"] for c in r2["constats"] if c["gravite"] == "bloquant"}
    assert {"schema", "nominatif", "doublons", "ordre"} <= codes
    # Rien n'a bougé : la base courante est exactement celle de la veille.
    assert empreintes_fichiers(base / "courante") == avant
    # Deux rapports conservés, le dernier dit « refusé » ; aucune valeur nominative recopiée.
    rapports = sorted((base / "rapports").glob("rapport_*.json"))
    assert len(rapports) == 2
    dernier = json.loads(rapports[-1].read_text(encoding="utf-8"))
    assert dernier["statut"] == "refuse"
    assert "Martin" not in rapports[-1].read_text(encoding="utf-8")
    assert json.loads((base / "dernier_rapport.json").read_text(encoding="utf-8"))["statut"] == "refuse"


def test_rapport_ecrit_avant_le_calcul(jeu, tmp_path, monkeypatch):
    """Si les contrôles plantent, le rapport « en_cours » existe déjà : la tentative laisse une trace."""
    import ingestion.importer as imp
    def panne(*_a, **_k):
        raise RuntimeError("panne simulée")
    monkeypatch.setattr(imp, "tous_les_controles", panne)
    with pytest.raises(RuntimeError):
        imp.importer(jeu, tmp_path / "base")
    rapports = list((tmp_path / "base" / "rapports").glob("rapport_*.json"))
    assert len(rapports) == 1
    assert json.loads(rapports[0].read_text(encoding="utf-8"))["statut"] == "en_cours"
    assert not (tmp_path / "base" / "courante").exists()
