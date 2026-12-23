# 02 - Simulateur de scénarios

13/10/2026.

- **Où** : `web/shared/scenario.ts` (moteur), `web/carte/scenarios.ts` (modifications), panneau « Simuler un scénario » de la carte.
- **Principe** : la même formule que `calcul/couverture.py`, recalculée dans le navigateur à partir des entrées exportées par
  `calcul/exporter_web.py` :
  - `candidats_<profil>.bin` : pour chaque carreau, les centres à moins de 45 min de route (CSR) ;
  - `modele.json` : probabilité d'armer et délai de départ de chaque centre, par mission et par créneau ;
  - `mairies/<insee>_<profil>.bin` : temps de route depuis chaque mairie, pour « ajouter un centre ».
- **Modifications possibles** : fermer un centre ; renforcer sa disponibilité sur une plage horaire ; ajouter un centre à une
  mairie, avec la disponibilité d'un centre existant ; fusionner deux CPI (on additionne leurs moyennes de pompiers disponibles,
  loi de Poisson, même hypothèse que le calcul).
- **Garantie d'équivalence** : `tests/scenario.test.ts` vérifie que, sans aucune modification, le moteur du navigateur
  retrouve le calcul Python, pour les 3 missions : part de population à 0,1 point près pour chaque créneau, probabilité de
  chaque carreau à 1 point près (moins de 0,1 % de carreaux différents).
  - Piège rencontré : avec des probabilités exportées à 4 décimales, 0,36 % des carreaux différaient d'un point (arrondi).
    Export à 6 décimales : écart nul.
  - Piège rencontré : le délai par défaut de vitest (5 s) est trop court pour 3 x 96 x 13 389 comparaisons : délai de 60 s.
- **Durée** : environ 2,6 s pour une mission (96 créneaux, 13 389 carreaux), sur un PC portable.
- **Enregistrement des scénarios** : dans le navigateur (localStorage), en attendant le serveur (phase 3). Ce n'est qu'une
  commodité : un scénario enregistré n'est visible que sur ce poste.
- **Exemple** : Ronchamp disponible à 95 % en semaine de 8 h à 18 h : +0,4 point à 15 minutes en moyenne pondérée,
  environ 915 habitants de plus atteints en moins de 15 minutes.

## Contrôle de l'écran (`npm run e2e`)

`tests/e2e/carte.mjs` ouvre la carte dans Chrome (rendu logiciel), capture 10 situations de référence dans
`tests/e2e/captures/`, vérifie le bandeau « modèle », la phrase de synthèse, la fiche de Ronchamp (41,4 %), un scénario de
bout en bout, l'écran Méthode, et l'absence d'erreur dans la console. Le serveur de développement doit tourner.

## Simulateur de départs (`web/carte/departs.ts`)

- On place une intervention (mission, jour et heure choisis) : le carreau habité le plus proche (1,5 km au plus) sert de lieu.
- **Chaîne d'alerte** : même règle que la carte. Le centre de 1er appel du plan officiel (à défaut le plus rapide) est
  alerté d'abord ; les autres arrivent avec la
  pénalité de second appel (6 min depuis le 13/10/2026). « Part » = probabilité que ce centre soit celui qui assure le départ
  = p(ce centre) x produit des (1 - p) des centres classés avant lui.
- **Étapes** du centre le plus probable : traitement de l'alerte (2 min 13 s, DGSCGC, hors carte), second appel éventuel,
  délai de départ, trajet.
- **Engagement** : le centre le plus probable part pour la durée moyenne 2025 du SDACR (p. 69). Pendant ce temps, sa probabilité
  d'armer un nouvel engin devient P(au moins e + n) / P(au moins e) (e = pompiers partis), et 0 s'il n'a plus d'engin du
  bon type (hypothèse « engins par centre »). La distribution P(au moins k) est exportée par `couverture.py`
  (`distribution_effectifs.json`, même loi que la carte).
- **Plusieurs interventions** : chacune tient compte de celles placées avant elle ; un retrait recalcule toute la chaîne.
- **Couverture pendant les départs** : le moteur du simulateur de scénarios avec les probabilités modifiées, vue « écart ».
- Exemple (semaine 14 h, 2 secours à personne à Ronchamp) : Ronchamp ne part que dans 13 % des cas, Lure le plus souvent
  (55 %), arrivée environ 20 min après l'appel ; pendant ces départs, environ 6 900 habitants de moins sont atteints en
  moins de 15 minutes.

## Départ depuis un centre : la tache d'huile (`calcul/routes_et_adresses.py`, `web/carte/tache.ts`)

- **Demande (13/10/2026)** : partir d'un CPI ou d'un CI, avancer sur toutes les routes dans toutes les directions,
  et donner à **chaque adresse** son délai depuis l'appel.
- **Calcul** (14 s) : pour chacun des 88 centres, plus court chemin sur tout le réseau (même graphe et mêmes vitesses que la carte)
  vers les 130 687 adresses de la Base Adresse Nationale et vers les 30 140 carrefours ; routes regroupées en 38 644 tronçons
  de carrefour à carrefour. Fichiers dans `web/public/donnees/departs/` (environ 320 Ko par centre et par profil, chargés à la demande).
- **Délai depuis l'appel** = traitement de l'alerte (2 min 13 s, modifiable) + délai de départ du centre (valeur de la carte
  à la demi-heure choisie, modifiable) + trajet.
- **Écran** : routes qui s'allument au fil des minutes (curseur et lecture de 0 à 45 min), adresses colorées par délai,
  recherche d'adresse, fiche avec les étapes et les 3 centres les plus rapides.
- **Délai de chaque adresse** : pour chaque adresse, le plus rapide des 3 centres les plus proches **que la mission engage**
  (`meilleurs_<mission>.bin` : VSAV pour le secours à personne, FPT en poids lourd pour l'incendie, tous pour le premier
  secours). C'est le meilleur cas (le centre a l'équipage) ; la carte de couverture, elle, tient compte du risque qu'il n'ait personne.
- **Pièges rencontrés** :
  - `shapely.contains_xy` sur 1,3 million de points avec un contour détaillé : plus de 10 min. Contour simplifié et
    `shapely.prepare` : 0,6 s.
  - `np.load(...npz)` renvoie un objet qui **relit et décompresse le tableau à chaque accès** `r["lon"]` : dans une boucle,
    le calcul ne finit jamais. Toujours `dict(np.load(...))`.
  - `pkill -f` et `kill $(pgrep -f ...)` avec le nom du script dans la commande Bash tuent la commande elle-même (sortie 144).
  - CSS : un `display: flex` l'emporte sur l'attribut `hidden` ; règle globale `[hidden] { display: none !important; }`.

## Simuler une intervention (`calcul/reseau_simulation.py`, `web/carte/routeur.ts`, `web/carte/simulation.ts`)

- **Demande (13/10/2026)** : une adresse précise ; un centre, n'importe lequel, ou tous ; le petit camion qui roule ;
  les engins géolocalisés (en théorie) ; les contraintes physiques ; le délai de chaque étape.
- **Réseau de simulation** (3 min 30) : Haute-Saône + 8 km, contraintes OSM (poids, hauteur, largeur, interdiction PL, portiques,
  plots, barrières, passages à niveau, feux, stops, ralentisseurs, gués, chemins non revêtus, pentes déclarées, `emergency=yes`).
  Graphe contracté : 103 432 nœuds (carrefours, centres, accès des adresses), 220 838 arêtes orientées avec leur tracé.
  773 arêtes interdites aux poids lourds. Fichier `graphe.bin` de 13 Mo, chargé seulement quand on simule.
- **Itinéraires dans le navigateur** : une seule recherche (Dijkstra avec tas binaire) depuis l'adresse en remontant les sens de
  circulation donne le trajet de tous les centres. Profil PL calculé aussi « sans interdictions » pour chiffrer le détour imposé.
- **Qui part** : le plus rapide (délai de départ compris), un centre choisi (même s'il n'est pas engagé par la mission),
  tous les centres engagés (8 au plus), ou la chaîne d'alerte (probabilité que chaque centre parte, pénalité de second appel).
- **Étapes** : décroché 15 s, questionnement 88 s, décision 30 s (total 2 min 13 s, DGSCGC ; répartition supposée),
  second appel éventuel, bips 15 s, rassemblement (reste du délai de départ), habillage et départ 90 s, trajet.
- **Écran** : camions dessinés en canevas (aucune image externe), animation x10 / x30 / x60, chronologie en bas de la carte
  (une ligne par engin, barre de trajet à la couleur de l'engin), contraintes rencontrées par trajet, engins théoriques par caserne.
- **Limites affichées** : pentes non déclarées dans OSM, trafic, météo ; engins supposés présents dans leur caserne.

## Refonte de l'écran (13/10/2026)

- **« Tout est condensé à gauche, illisible »** : réglages communs en haut (mission, jour, heure), puis 4 onglets
  (Couverture, Scénarios, Tache d'huile, Intervention). Sur la carte : légende en bas à gauche, **chrono en haut à droite**
  (temps depuis l'appel en gros, lecture, vitesse, curseur, décompte), chronologie en bas pendant une intervention.
- **« Lancer des départs de partout en même temps »** : la tache d'huile se calcule dans le navigateur sur le réseau de
  simulation (`depuisSources` dans `routeur.ts`, une seule recherche à plusieurs départs, chacun à son instant). Choix : tous
  les centres engagés, tous, par type, un seul, ou une liste. Chaque route et chaque adresse prennent le délai du premier
  arrivé ; les centres dont l'engin est parti s'entourent de rouge. Remplace l'ancienne version à un fichier par centre.
- **« Il faut le vivre, 1 s = 10 s réelles »** : l'ancien panneau « qui part ? » (tableaux) est supprimé. L'intervention se
  lance seule à la vitesse 1 s = 10 s, avec un **fil des événements** dans le chrono (décroché, bips, personne ne répond,
  l'engin part, sur place). La chaîne d'alerte est **un déroulé tiré au sort** selon la disponibilité de chaque centre :
  chaque centre alerté part avec sa probabilité, sinon le CTA alerte le suivant après la pénalité de second appel
  (6 min, appliquée à chaque échec). « Rejouer » tire un autre déroulé.
- Pièges : grille CSS sans `grid-template-rows: minmax(0, 1fr)` = la rangée prend la hauteur du panneau et la carte déborde ;
  zone de carte en `min-width: 0` ; couleurs d'étapes en gris pour ne pas se confondre avec la palette des engins.
