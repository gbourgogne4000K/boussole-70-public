"""Les tests importent les modules de calcul/ comme le font les scripts (dossier calcul/ dans le chemin)."""
import sys
from pathlib import Path

RACINE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RACINE / "calcul"))
sys.path.insert(0, str(RACINE))
