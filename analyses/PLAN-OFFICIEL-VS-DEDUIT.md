# Secteurs déduits face au plan de déploiement officiel

Calcul du 15/12/2026 (`calcul/plan_officiel.py`). Source officielle : règlement opérationnel du SDIS 70, annexe 4, version consolidée au 15/07/2024 (`donnees/brut/ro-2024/`). Détail par commune : [plan-officiel-vs-deduit.csv](plan-officiel-vs-deduit.csv).

On compare le centre de 1er appel en secours à personne (SAP) aux deux rattachements déduits le 14/10/2026 ([SECTEURS-DEDUITS.md](SECTEURS-DEDUITS.md)). Depuis le 21/10/2026, la carte utilise le plan officiel.

| Résultat | Communes | Part des communes comparées |
|---|---|---|
| accord des deux méthodes | 423 | 80.6 % |
| accord proximité seulement | 52 | 9.9 % |
| désaccord | 34 | 6.5 % |
| accord délai réel seulement | 16 | 3.0 % |
| 1er appel hors CIS (CPI ou autre département) | 7 |  |
| plan illisible (OCR) | 4 |  |

## Désaccords les plus fréquents

| Déduit (délai réel à 14 h) | Officiel | Communes |
|---|---|---|
| Jussey | Combeaufontaine | 2 |
| Luxeuil-les-Bains | Faucogney-et-la-Mer | 2 |
| Saint-Rémy-en-Comté | Port-sur-Saône | 2 |
| Combeaufontaine | Jussey | 2 |
| Fretigney | Rioz | 2 |
| Héricourt | Champagney | 2 |
| Marnay | Valay | 2 |
| Scey-sur-Saône | Combeaufontaine | 2 |
| Lavoncourt | Dampierre-sur-Salon | 2 |
| Vesoul | Montbozon | 1 |
| Lure | Villersexel | 1 |
| Servance-Miellin | Faucogney-et-la-Mer | 1 |
| Villersexel | Montbozon | 1 |
| Marnay | Gy | 1 |
| Champlitte | Autrey-lès-Gray | 1 |
| Luxeuil-les-Bains | Saint-Loup-sur-Semouse | 1 |
| Marnay | Rioz | 1 |
| Scey-sur-Saône | Port-sur-Saône | 1 |
| Lure | Vesoul | 1 |
| Luxeuil-les-Bains | Vesoul | 1 |
| Passavant-la-Rochère | Saint-Loup-sur-Semouse | 1 |
| Lavoncourt | Combeaufontaine | 1 |
| Gray | Autrey-lès-Gray | 1 |
| Lavoncourt | Fretigney | 1 |
| Scey-sur-Saône | Fretigney | 1 |

## Limites

- Le plan est lu par OCR : quelques noms de centres restent mal lus, et les communes sans ligne lisible ne sont pas comparées.
- Le plan donne un 1er appel par mission ; seul le SAP est comparé ici.
