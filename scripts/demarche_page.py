"""Génère la page « Notre démarche » (web/demarche/index.html) à partir du document
docs/DEMARCHE.md, pour que le site et le document disent la même chose.

Usage : .venv/bin/python scripts/demarche_page.py
"""
from pathlib import Path

import markdown

RACINE = Path(__file__).resolve().parent.parent
SOURCE = RACINE / "docs" / "DEMARCHE.md"
CIBLE = RACINE / "web" / "demarche" / "index.html"

texte = SOURCE.read_text(encoding="utf-8")
corps = markdown.markdown(texte, extensions=["tables"], output_format="html")

BARRE = """    <!-- Barre commune aux pages : les trois outils, la carte en premier. -->
    <nav class="barre-outils" aria-label="Outils de Boussole 70">
      <a class="marque" href="../accueil/">Boussole 70</a>
      <a class="outil-lien" href="../carte/">Carte de couverture</a>
      <a class="outil-lien" href="../indicateurs/">Indicateurs par centre</a>
      <a class="outil-lien" href="../cpi/">Guichet des CPI</a>
      <a class="secondaire" href="../demarche/" aria-current="page">Notre démarche</a>
      <a class="secondaire" href="../methode/">Méthodologie</a>
    </nav>
"""

page = f"""<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>Boussole 70 · Notre démarche</title>
    <link rel="icon" href="data:," />
    <link rel="stylesheet" href="../shared/theme.css" />
    <link rel="stylesheet" href="./demarche.css" />
  </head>
  <body>
    <!-- Page générée par scripts/demarche_page.py à partir de docs/DEMARCHE.md : ne pas modifier à la main. -->
{BARRE}    <main class="page">
{corps}
    </main>
  </body>
</html>
"""
CIBLE.write_text(page, encoding="utf-8")
print(f"écrit : {CIBLE.relative_to(RACINE)}")
