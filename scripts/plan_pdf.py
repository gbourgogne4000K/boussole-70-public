"""Construit docs/Plan-de-mise-en-oeuvre-Boussole-70.pdf depuis docs/PLAN-DE-MISE-EN-OEUVRE.md.

Captures en figures légendées, schémas en cadres HTML, figure gardée avec son texte.
Usage : .venv/bin/python scripts/plan_pdf.py (Google Chrome requis pour l'impression)
"""
import pathlib
import re
import subprocess
import tempfile

import markdown

DOCS = pathlib.Path(__file__).resolve().parent.parent / "docs"
corps = markdown.markdown((DOCS / "PLAN-DE-MISE-EN-OEUVRE.md").read_text(encoding="utf-8"), extensions=["tables", "fenced_code"])
numero = 0


def figure(m):
    global numero
    numero += 1
    legende = re.search(r'alt="([^"]*)"', m.group(1)).group(1)
    source = re.search(r'src="([^"]*)"', m.group(1)).group(1)
    return f'<figure><img src="{source}" alt="{legende}"><figcaption>Figure {numero}. {legende}</figcaption></figure>'


corps = re.sub(r"<p>\s*(<img [^>]*>)\s*</p>", figure, corps)
css = (DOCS / "plan.css").read_text(encoding="utf-8")
page = (f'<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Boussole 70 : plan de mise en œuvre</title>'
        f'<base href="file://{DOCS}/"><style>{css}</style></head><body>{corps}</body></html>')
with tempfile.TemporaryDirectory() as tmp:
    html = pathlib.Path(tmp) / "plan.html"
    html.write_text(page, encoding="utf-8")
    subprocess.run(["google-chrome", "--headless", "--no-pdf-header-footer", f"--user-data-dir={tmp}/profil",
                    f"--print-to-pdf={DOCS / 'Plan-de-mise-en-oeuvre-Boussole-70.pdf'}", html.as_uri()], check=True, timeout=90)
print("figures :", numero)
