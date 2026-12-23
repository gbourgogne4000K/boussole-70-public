"""Ligne de commande : .venv/bin/python -m ingestion <dossier_extraction> [--base calcul/sortie/base]

Sortie : le verdict, les constats non « ok », et un code de retour 0 (installé) ou 1 (refusé),
pour qu'un enchaînement nocturne s'arrête avant le calcul si l'import est refusé."""
import argparse
import sys

from .importer import BASE_DEFAUT, importer


def main():
    p = argparse.ArgumentParser(description="Import « tout ou rien » d'une extraction ObSIS")
    p.add_argument("source")
    p.add_argument("--base", default=str(BASE_DEFAUT))
    a = p.parse_args()
    r = importer(a.source, a.base)
    print(f"Verdict : {r['verdict']} ({r['bloquants']} bloquant(s), {r['attentions']} attention(s)) ; statut : {r['statut']}")
    for c in r["constats"]:
        if c["gravite"] != "ok":
            print(f"  [{c['gravite']}] {c['libelle']} : {c['nb']} sur {c['total']} {c['exemples']}")
    print(r["consequence"])
    sys.exit(0 if r["statut"] == "installe" else 1)


if __name__ == "__main__":
    main()
