# 03. Indicateurs par centre

Écrit le 14/10/2026. Outil 2 de Boussole 70. Lecteurs visés : officiers et direction du SDIS 70.

## En une phrase

Le SDIS ne publie aucun indicateur par centre. On a donc construit toute la chaîne (format des données, contrôles d'import,
calcul, écrans) sur un **jeu simulé au format ObSIS**, pour que le jour où le SDIS ouvre son extraction ObSIS, on remplace un
dossier et rien d'autre.

## La chaîne, et les commandes

```
calcul/jeu_simule_obsis.py      jeu SIMULÉ 2025 au format ObSIS          -> calcul/sortie/obsis_simule/
python -m ingestion <dossier>   contrôles « tout ou rien », rapport       -> calcul/sortie/base/courante/ (+ rapports/)
calcul/indicateurs.py           indicateurs + séries officielles du SDACR -> web/public/donnees/indicateurs/*.json
web/indicateurs/                écrans (lecture seule des JSON, aucun calcul dans le navigateur)
```

Régénérer (environ 40 secondes en tout) :

```
.venv/bin/python calcul/jeu_simule_obsis.py
.venv/bin/python -m ingestion calcul/sortie/obsis_simule
.venv/bin/python calcul/indicateurs.py
```

Tests : `.venv/bin/python -m pytest ingestion/tests calcul/tests` (tests dorés, calage, import) et
`node tests/e2e/indicateurs.mjs [adresse]` (écrans, serveur de développement lancé).

Tous les dossiers produits sont ignorés par git (`calcul/sortie/`, `web/public/donnees/`).

## 1. Le format : ObSIS, défini une seule fois

`calcul/format_obsis.py` décrit les 5 tables (appels, interventions, engins engagés, agents engagés, plannings), leurs colonnes
et leurs types, les 3 nomenclatures (centres, natures, types d'engins) et le manifeste. Il reprend le dictionnaire de la
convention ObSIS et ses règles : aucun nom, aucun texte libre, identifiants pseudonymisés, lieu
ramené à la commune. Colonne `source_sga` : `gipsi`, `nexsis` (2029) ou `simulation`.

Choix faits ici, à confirmer avec le SDIS :

- un engin alerté qui n'est pas parti est une ligne d'`engins_engages` sans date de départ (effectif 0) ;
- la carence est le drapeau `indicateur_carence` ; le relevage est une nature locale marquée `relevage = O` ;
- la table victimes n'est pas reprise : aucun indicateur n'en a besoin, et ce sont des données de santé ;
- les types d'engins d'un centre se déduisent de ce qu'il a engagé (l'extraction ne contient pas l'inventaire).

## 2. Le jeu simulé (`calcul/jeu_simule_obsis.py`)

Graine fixe (70) : le même jeu à chaque fois. Calage sur les chiffres publics, vérifié par `calcul/tests/test_calage_simule.py` :

| Chiffre public (SDACR 2026) | Jeu simulé |
|---|---|
| 18 848 interventions 2025, par type (p. 68) | exact |
| 1 774 carences (p. 101), 1 196 relevages (p. 102) | exact |
| Non-réponse en 1er appel par centre, 30 centres (p. 71) | exact, centre par centre (total 1 076 sur 15 620) |
| Délai moyen d'arrivée 2025 : 12,09 min SSUAP, 17,08 min INC (p. 70) | 12,09 et 17,08 (12,50 pour la « moyenne », publiée 12,52) |
| Effectif moyen disponible et part du temps à zéro, 28 centres x 48 demi-heures (p. 75-77) | à 15 % près par centre, à 2 % près sur les 28 |
| Durées d'engagement par type (p. 69) | moyennes reprises |

Comment c'est fait :

- **Plannings** : pour chaque centre, l'effectif de chaque demi-heure suit la loi (binomiale négative ou Poisson) qui reproduit
  la moyenne et la part à zéro du SDACR, avec une corrélation dans le temps (une journée creuse reste creuse plusieurs heures).
  Les agents se déclarent selon une « propension » tirée dans une loi gamma : quelques volontaires portent une grosse part des
  heures, comme dans l'enquête IGA-IGSC. CPI : 40 pompiers disponibles en moyenne sur l'ensemble des CPI (hypothèse de la carte).
  Après la date d'extraction (01/01/2026 à 4 h), seule une partie des plannings est « déjà déclarée » (95 % à J+1, 65 % à J+7).
- **Interventions** : instants tirés selon un profil horaire par type (carences le soir), communes tirées selon la population
  dans les secteurs de 1er appel déduits (`analyses/secteurs-premier-appel-deduits.csv`). Melisey et Plancher-les-Mines prennent les
  communes dont ils sont plus proches. 4 % des communes, au bord du département, ont un 1er appel hors département.
- **Non-réponse** : le nombre publié par centre est tiré exactement, de préférence quand peu de pompiers sont déclarés ou que le
  centre est déjà parti dans l'heure et demie précédente. 60 % des cas : le centre est alerté et ne part pas ; 40 % : le CTA alerte
  directement le suivant.
- **Délais** : délai de départ log-normal (garde postée 2 min ; volontaires 6,5 min de médiane, plus la nuit, plus en journée de
  semaine, plus quand l'effectif est juste ; CPI 8,5 min) ; temps de route du modèle de la carte, recalés par un facteur par
  famille pour retrouver exactement la moyenne publiée.
- **Effectif au départ** : déclarés libres + volontaires non déclarés qui répondent au bip (constat du calage de la carte) ; FPT
  souvent à 4 ou 5 pour 6 réglementaires.

## 3. L'import « tout ou rien » (`ingestion/`)

Une seule entrée : `importer(source, base)`. Dans l'ordre :

1. un rapport JSON est écrit **avant** tout contrôle (statut `en_cours`), avec l'empreinte SHA-256 de chaque fichier ;
2. les contrôles rendent chacun un constat `bloquant`, `attention` ou `ok` (seuils dans `controles.py`) ;
3. **une seule fonction**, `verdict()`, décide : un bloquant suffit à refuser ;
4. refus : rien n'est remplacé, `base/courante` reste la veille ; sinon la nouvelle extraction remplace l'ancienne par renommage
   de dossier (l'ancienne passe en `base/precedente`) ;
5. le rapport est complété (`installe` ou `refuse`), conservé 13 mois, et recopié dans `base/dernier_rapport.json` pour l'écran.

| Contrôle | Gravité |
|---|---|
| Fichiers et version du format | bloquant |
| Schéma exact (colonnes, ordre, types) | bloquant (une colonne en trop, c'est un texte libre possible) |
| Aucune donnée nominative (noms de colonnes interdits ; téléphone, courriel, adresse, « Prénom Nom » dans les cases) | bloquant |
| Horodatages dans l'ordre | bloquant au-delà de 1 % des lignes, attention en dessous |
| Codes connus (centres, natures, types d'engins, communes, listes fermées) | bloquant au-delà de 0,5 % |
| Doublons ; références orphelines | bloquant |
| Volume du jour sous la moitié des 28 jours précédents | attention |
| Délais aberrants (plus de 3 h, route nulle) | attention |
| Jour sans aucune intervention | attention |

Le rapport ne recopie jamais une valeur suspecte (seulement la table, la colonne et le numéro de ligne) : un nom repéré ne finit
pas dans un fichier de plus.

**Le module n'est jamais importé par le web** : `ingestion/tests/test_absent_du_web.py` vérifie qu'aucune source de `web/` ne le
cite et que le lot construit (`dist/web`) n'en contient aucune trace.

## 4. Les indicateurs (`calcul/indicateurs.py`, `calcul/catalogue_indicateurs.json`)

Le catalogue (21 fiches) donne pour chaque indicateur : définition, horodatage de début et de fin, ce qui est compté et exclu,
source de la définition, unité, sens, objectif éventuel, maille, secret statistique et nom de la fonction de calcul. Il est
versionné dans git et affiché tel quel dans l'écran « Définitions ».

Principales définitions retenues :

- **Délais** : mot pour mot le guide méthodologique SDACR de 2020 (décroché, traitement, départ, acheminement, appel à arrivée).
  Le **délai sur zone** (alerte à arrivée du 1er engin, prompt secours compris) est celui du SDACR p. 70 et de la DGSCGC ; sa
  « moyenne » réunit secours à personne et incendie (on retrouve 12,52 en pondérant 12,09 et 17,08).
- **Délai de départ** (l'indicateur central) : par couple intervention et centre, première alerte du centre -> départ de son
  premier engin ; médiane et 90e centile, par centre et par demi-heure de l'alerte.
- **Hors délai** : seuil de tolérance du SDACR p. 70 (15 % au plus), délais de référence par bassin RI, RM, RF (p. 69-70 ; bassin
  calculé sur la population et la densité de la commune, agglomération de Vesoul en RI), hors carences, relevages et OD.
- **Taux d'atteinte** (délai **et** effectif, modèle allemand) : proposition.
- **Départ incomplet** et **non-réponse en 1er appel** : marqués « proposition à valider », car il n'existe pas de définition
  nationale. Non-réponse : intervention du secteur de 1er appel (hors OD et relevages, comme p. 71) sans aucun départ du centre.
- **Disponibilité** : un agent compte dans une demi-heure s'il est déclaré en son milieu. Jour = 7 h - 19 h. « Engin armable » :
  effectif déclaré au moins égal à l'armement minimal (VSAV 3, FPT 4).
- **Rupture prévue** : créneaux des 7 jours suivant l'extraction où l'effectif déjà déclaré est sous l'armement minimal d'un
  VSAV ou d'un FPT que le centre possède. Consécutifs regroupés ; horizon J+1 ou J+7.
- **Équité** : grille IGA-IGSC 2023 sur les volontaires (tranches de 200 h, part des 10 % les plus présents, plus de 600 h de
  garde postée et plus de 600 h toutes disponibilités).

**Secret statistique** : une seule fonction, `masquer()`. Toute case qui repose sur 1 à 10 interventions de secours à personne
s'affiche « < 11 » (valeur et effectif). Une case sans secours à personne n'est pas concernée (règle prise à la lettre).

**Zones au lieu des compagnies** : les compagnies du SDIS 70 ne sont pas publiées. On prend les zones « est » et « ouest » de la
carte du SDACR p. 50 ; chaque CPI suit son centre de rattachement (sdis70.fr). À remplacer par les compagnies réelles.

**Tests dorés** (`calcul/tests/test_indicateurs_dores.py`) : un jeu de 6 interventions écrit à la main, dont chaque bonne réponse
est calculée dans les commentaires (délai médian 6,5 min, non-réponse 25 %, hors délai 1 sur 3, rupture de 288 créneaux…). Ils
doivent passer à chaque version.

## 5. Les écrans (`web/indicateurs/`)

Tableau de bord (8 tuiles : valeur du mois, étincelle sur 12 mois, tendance, série officielle, écart à l'objectif), classement
trié par indicateur, fiche centre (heatmap jour x demi-heure de la disponibilité, heatmap du délai de départ par demi-heure ou
par tranche de 2 h, courbe d'armabilité, évolution mensuelle, voisins qui remplacent, équité), fiche zone (jour et nuit,
semaine et week-end), ruptures à venir, équité, définitions, bandeau de fraîcheur.

- Chaque chiffre porte une étiquette « Officiel » (page du SDACR) ou « Simulé » ; bandeau rouge « DONNÉES SIMULÉES » sur tout écran
  qui en affiche (pas sur « Définitions »).
- Fraîcheur : jeu simulé = date fixe ; données réelles = rouge au-delà de 36 heures, orange si le dernier import a été refusé.
- Graphiques : traits de 2 px, une seule échelle par graphique, légende dès deux séries, info-bulle au survol, couleurs du thème.
- Tableaux : texte à gauche, au plus 5 colonnes, aucun mot coupé (le test e2e le mesure), colonne secondaire masquée sur téléphone.

## 6. Ce qui change quand les vraies données arrivent

1. Le SDIS fournit son extraction ObSIS (sur sa machine, jamais sur un poste extérieur ni dans un cloud).
2. Si ses noms de colonnes diffèrent, on écrit un **adaptateur** qui produit le même dossier (tables, nomenclatures, manifeste
   avec `"nature": "reel"`). C'est le seul code nouveau.
3. `python -m ingestion <extraction>` puis `calcul/indicateurs.py`, chaque nuit. Un refus garde la veille.
4. Les écrans ne changent pas : l'étiquette « Simulé » devient « Réel », le bandeau rouge disparaît, la fraîcheur devient
   surveillée (36 h).
5. Les tests dorés et le calage continuent de tourner sur le jeu simulé à chaque version.

À faire valider avec le SDIS avant tout chiffre réel : définitions du départ incomplet et de la non-réponse (et la façon dont
GIPSI trace un « centre alerté non parti »), jour 7 h - 19 h, armements minimaux, compagnies, codes des centres et des natures.

## 7. Limites honnêtes

- Le jeu simulé ne couvre que 2025 : pas d'évolution sur 5 ans par centre (seules les séries départementales 2021-2025 et les
  effectifs 2020-2026 sont officiels). L'évolution affichée est mensuelle, sur 2025.
- Les chiffres par centre du jeu simulé (délai de départ, départs incomplets, équité…) sont **inventés** : seuls les totaux
  et la non-réponse par centre sont calés. Ne jamais citer un chiffre « Simulé » comme une réalité.
- Avec le secret statistique, la heatmap du délai de départ par demi-heure est surtout masquée pour les petits centres ; la vue
  par tranches de 2 h l'est moins. Pour les CPI, presque tout est masqué.
- Les CPI : aucune disponibilité publiée par CPI, d'où une hypothèse uniforme (40 pompiers au total) et peu de prompts secours.
- L'heure légale est prise sans fuseau (changements d'heure ignorés).
- L'équité porte sur les heures déclarées (garde et astreinte), pas sur la garde postée seule, sauf l'indicateur « plus de 600 h de
  garde ».
- Le plan initial prévoyait PostgreSQL, des fonctions SQL et pgTAP : la démonstration étant un site statique, le calcul est en Python et les
  tests en pytest. Les fonctions sont écrites pour être traduites une à une en SQL le moment venu.
- Pas encore de rapport mensuel PDF ni d'envoi des ruptures par courriel.
