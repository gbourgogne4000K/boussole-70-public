"""Import d'une extraction au format ObSIS, avec contrôles « tout ou rien ».

Ce module tourne en Python, côté calcul, AVANT le calcul des indicateurs. Il n'est jamais importé par
le site web et ne doit jamais apparaître dans le lot construit (dist/web) : un test le vérifie
(ingestion/tests/test_absent_du_web.py).

Chaîne :
  1. un rapport d'import est créé AVANT tout calcul (statut « en_cours ») ;
  2. les contrôles tournent (controles.py) ; chacun rend un constat « bloquant » ou « attention » ;
  3. une seule fonction rend le verdict (verdict.py) ;
  4. si le verdict est un refus, RIEN n'est remplacé : la base garde l'extraction précédente ;
     sinon la nouvelle extraction remplace l'ancienne d'un seul coup (renommage de dossier) ;
  5. le rapport est complété (statut « installe » ou « refuse ») et conservé 13 mois.

Usage : .venv/bin/python -m ingestion <dossier_extraction> [--base calcul/sortie/base]
"""
