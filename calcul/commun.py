"""Fonctions partagées par les scripts de calcul."""
import csv
import unicodedata
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
PROPRE = RACINE / "donnees" / "propre"
SORTIE = RACINE / "calcul" / "sortie"


def normaliser(nom):
    """Clé de rapprochement des noms de centres : sans accents, tirets, espaces ni casse.
    « Plancher-les-Mines » et « Plancher les Mines » donnent la même clé."""
    s = unicodedata.normalize("NFKD", nom).encode("ascii", "ignore").decode().lower()
    return "".join(ch for ch in s if ch.isalnum())


def lire_csv(chemin):
    with open(chemin, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def creneaux():
    """Les 96 créneaux : (type_jour, 'HH:MM'), semaine puis week-end, de 00:00 à 23:30."""
    return [(j, f"{h // 2:02d}:{30 * (h % 2):02d}") for j in ("semaine", "week-end") for h in range(48)]
