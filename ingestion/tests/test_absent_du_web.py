"""Le module d'import n'existe pas dans le lot web :
  - aucun fichier de web/ ne l'importe ni ne le cite ;
  - le lot construit (dist/web, après `npm run build`) n'en contient aucune trace.
Le second contrôle est ignoré si le lot n'a pas été construit."""
from pathlib import Path

import pytest

RACINE = Path(__file__).resolve().parents[2]
TRACES = ("ingestion", "tous_les_controles", "controle_nominatif", "lire_extraction")


def _fichiers(dossier, extensions):
    return [f for f in dossier.rglob("*") if f.is_file() and f.suffix in extensions and "donnees" not in f.parts]


def test_aucune_source_web_ne_cite_l_import():
    for f in _fichiers(RACINE / "web", {".ts", ".html", ".css", ".js", ".mjs"}):
        texte = f.read_text(encoding="utf-8", errors="ignore")
        for trace in TRACES:
            assert trace not in texte, f"{f} cite « {trace} »"


def test_lot_construit_sans_trace_de_l_import():
    lot = RACINE / "dist" / "web"
    if not lot.exists():
        pytest.skip("lot web non construit (npm run build)")
    for f in [f for f in lot.rglob("*") if f.is_file()]:
        if f.suffix in {".png", ".bin", ".pbf", ".jpg", ".woff2"}:
            continue
        texte = f.read_text(encoding="utf-8", errors="ignore")
        for trace in TRACES:
            assert trace not in texte, f"{f} contient « {trace} »"
    assert not any(f.suffix == ".py" for f in lot.rglob("*")), "un fichier Python dans le lot web"
