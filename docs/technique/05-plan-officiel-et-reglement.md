# 05 - Plan de déploiement officiel et règlement opérationnel

21/10/2026.

## La source

- Règlement opérationnel du SDIS 70 (RO), arrêté n°70-2022-11-28-00005 modifié par l'arrêté n°70-2024-07-15-00006,
  version consolidée au 15/07/2024 : `donnees/brut/ro-2024/ro-2024.pdf`. Document public.
- Annexe 4 lue par OCR (`plan-de-deploiement.csv`), avec la carte des CIP/CI/CPI du 24/09/2026.

## Annexe 4 : le plan de déploiement

- Pour chaque commune : centre de 1er appel par mission (SAP, FEU, DIV), 2e appel (SAP, FEU), CPI conventionné.
- `calcul/plan_officiel.py` rattache chaque nom lu à un centre du modèle et écrit
  `donnees/propre/plan_deploiement_officiel.csv` (494 communes lisibles sur 536 ; colonnes `_lu` = lecture brute).
  - Clé de nom : le nom entre parenthèses s'il y en a un (« RAZE (Les Combes) » est le CPI des Combes), sans article,
    accents ni séparateurs, OCR « Q » lu pour « O » ; table `ALIAS` pour le reste ; préfixe commun de 6 lettres.
  - Non rattachés : centres d'autres départements (Rougemont 25, Montcey 25, Bethoncourt 25…), car les casernes
    voisines d'OpenStreetMap n'ont presque jamais de nom, et quelques CPI introuvables (Citers-Dambenoit, Cemboing).
- Comparaison aux secteurs déduits du 14/10 : `analyses/PLAN-OFFICIEL-VS-DEDUIT.md` (81 % d'accord).
- Usage dans la carte : premier appelé (docs/technique 01, chaîne d'alerte), fiche d'un carreau, couche « Secteurs de 1er appel »,
  CPI conventionné dans la simulation d'intervention. Le 2e appel du plan n'est qu'affiché : le second appel du
  modèle engage tous les autres moyens en même temps.

## Le reste du règlement : équipages et délais

| Point | RO 2024 | Modèle |
|---|---|---|
| Secours à personne | VSAV à 3 (article 16, annexe 2) | 3 |
| Premier secours | VL + lot de secours, 2 (annexe 2) ; CPI conventionnés : astreinte de 2 au moins (annexe 3) | 3, CPI 2 |
| Incendie | engin pompe + 6 (article 16) ; à 4 seulement pour cheminée, toiture, petits feux (annexe 2) | « Incendie, 1er engin » à 4 et « Feu d'habitation » à 6 |
| Secours routier | FPTSR ou VSR à 3 (annexe 2) | « Accident de la route » à 3, 7 centres dotés (hypothèse) |
| Opérations diverses | VTU, VLTT, VPI à 2 (annexe 2) | 2 |
| Délai de départ d'astreinte | objectif 10 min : ~7 retour, ~3 habillage (article 20) | 8 min (moyenne calée, sous l'objectif) |
| Garde des CIP | jour seulement à Lure, Luxeuil, Gray, Héricourt ; jour et nuit à Vesoul (annexe 3) | même règle |
| Engins par centre | pas dans le RO (liste du directeur départemental) | hypothèse (SDACR p. 42-43) |

- **Feu d'habitation** : le modèle cherche un centre qui arme seul l'engin à 6. Le CODIS peut compléter avec
  l'effectif d'un autre centre (article 34), non simulé : la couverture affichée est une borne basse.
- **Accident de la route** : centres dotés = 5 CIP, Rioz, Villersexel (cohérent avec les 7 FPTSR du SDACR p. 42 ;
  à confirmer par l'inventaire). Clé `seulement` de la mission, filtrée dans
  `couverture.py` et `routes_et_adresses.py`. Pas de colonne secours routier dans le plan : on prend la colonne FEU,
  et le plus rapide des centres dotés quand le centre du plan n'a pas d'engin.
- Semaine 14 h, part de la population à moins de 20 min : SUAP 89 %, incendie 1er engin 77 %, feu d'habitation 64 %,
  accident 71 % (57 % à 3 h), opérations diverses 91 %, premier secours 93 %.
- Annexe 5 (départs types par nature : FPT, EPS, VSAV, CDT) : non utilisée à ce jour.
