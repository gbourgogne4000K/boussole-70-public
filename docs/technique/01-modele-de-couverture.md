# 01 - Modèle de couverture : choix et résultats des contrôles

13/10/2026.

## Temps de route sans OSRM

- **Pourquoi** : pour se passer de Docker et d'un serveur OSRM. Le graphe routier est construit en Python
  (`calcul/reseau.py`, osmium) à partir de 4 extraits Geofabrik (Franche-Comté, Bourgogne, Champagne-Ardenne,
  Lorraine), découpés à la Haute-Saône plus environ 30 km : 1,33 million de nœuds, 2,56 millions de tronçons.
- **Calcul** : Dijkstra de scipy (`calcul/matrices.py`), 855 points de départ (88 centres actifs, 231 casernes
  voisines trouvées dans OSM, 536 mairies) vers 13 389 carreaux de 200 m. Durée : 90 secondes.
- **Vitesses** : tableau `VITESSES` de `matrices.py`, deux profils (VL et PL, le PL environ 25 % plus lent sur
  le réseau secondaire, méthode du SDIS 71).

## Le calculateur de l'IGN n'est pas une référence

- Contrôle sur 40 trajets tirés au hasard (`calcul/controle/comparer_ign.py`) : nos temps valent 0,68 fois
  ceux de l'IGN (10e centile 0,59, 90e centile 0,77). L'écart est stable, donc les deux classent les trajets
  de la même façon.
- L'IGN est lui-même très lent : Vesoul-Lure (30 km, N19 à 4 voies) en 42,1 minutes avec `bdtopo-osrm` et
  42,9 avec `bdtopo-valhalla`, soit environ 43 km/h de moyenne. Notre modèle donne 22,9 minutes, Vesoul-Luxeuil
  25 minutes, Vesoul-Gray 45 minutes, plus proches des temps connus.
- Conclusion : l'IGN sert à repérer une erreur grossière, pas à caler. Le calage se fera sur les temps réels du
  SDIS (départ à arrivée) quand ils seront disponibles.

## Disponibilité

- 28 centres (CIP et CI) : loi binomiale négative qui reproduit, pour chaque demi-heure, l'effectif moyen et la
  part du temps à zéro publiés p. 75-77 du SDACR. Si le centre a moins de zéros qu'une loi de Poisson (cas
  rare), on prend la loi de Poisson.
- Case illisible du PDF (Combeaufontaine, 4 h en semaine) : moyenne des deux demi-heures voisines, notée dans
  `couverture_notes.json`.
- CPI : 40 pompiers disponibles par jour (SDACR p. 78), répartis au prorata des effectifs 2026. Hypothèse faible,
  affichée comme telle.

## Chaîne d'alerte et pénalité de second appel (règle du 14/10/2026, premier appelé officiel depuis le 21/10/2026)

- **Règle**, identique dans `couverture.py`, `web/shared/scenario.ts`, `web/carte/departs.ts` et
  `web/carte/simulation.ts` (le rôle de chaque centre est exporté dans `modele.json`, `regles`) :
  - premier appelé = le centre de 1er appel du **plan de déploiement officiel** (RO 2024, annexe 4) pour la commune
    du carreau et la colonne de la mission (`plan` dans `hypotheses.json` : sap, feu ou div), exporté par carreau
    dans `modele.json` (`missions.<m>.premier`). À défaut (commune illisible à l'OCR, centre d'un autre
    département, centre à plus de 45 min de route ou fermé par un scénario) : le plus rapide des CI et CIP ;
  - s'il ne part pas, second appel : les moyens suivants sont engagés **tous en même temps** (le SIOP, SDACR
    p. 78) après la pénalité ; aucune pénalité si le premier appelé est un CIP avec son équipe de garde
    (engin déjà dehors, le CTA le sait) ;
  - CPI : prompt secours, part avec le premier appelé, jamais de pénalité ; premier appelé seulement quand le plan
    le désigne (quelques communes, surtout en opérations diverses) ;
  - caserne voisine : toujours en second appel. Ne sont gardés que les centres d'incendie et de secours
    nommés dans OSM (`voisin_retenu`), sans SSLIA, CPI, site fermé ni caserne sans nom.
- **Plan officiel** (21/10/2026) : `calcul/plan_officiel.py` rattache les noms lus par OCR aux centres du modèle
  (`donnees/propre/plan_deploiement_officiel.csv`, 494 communes lisibles sur 536). Le second appel reste le modèle :
  la colonne « 2e appel » du plan n'est affichée que dans la fiche commune. Mission ajoutée : opérations diverses
  (VTU, 2 pompiers, colonne DIV du plan).
- **Missions et équipages** (21/10/2026, règlement opérationnel) : secours à personne (VSAV, 3), incendie 1er engin
  (FPT, 4), feu d'habitation (engin pompe, 6), accident de la route (FPTSR ou VSR, 3, centres dotés seulement),
  premier secours (3, CPI 2), opérations diverses (VTU, 2). Détail, sources et limites : docs/technique 05.
- **Erreur corrigée** (audit du 14/10/2026) : avant, n'importe quel centre pouvait être « premier appelé ». Un CPI
  peu disponible retardait de 6 min le CI derrière lui, et la mission « premier secours, CPI compris » donnait
  moins de couverture que le secours à personne sans CPI (83,25 % contre 90,85 % à 20 min, semaine 14 h).
  Après correction : 93,37 % contre 89,61 %.
- **Réglage** : `calibrer.py` essaie **2 à 6 minutes** (temps plausible pour constater une absence de réponse)
  et vise les 89,68 % d'interventions **incendie et secours à personne** en moins de 20 minutes (SDACR **p. 59**,
  « INC+SSUAP » ; l'ancienne version citait p. 72 et mélangeait 15 % de premier secours). Retenu : **6 minutes**,
  qui donnent 91,96 %. Le modèle reste optimiste d'environ 2 points : la pénalité ne doit pas servir à cacher les
  vitesses non calées (à 10 minutes, il donnait encore 91,06 %).
- Ce test est marqué « calage » et ne compte pas comme une preuve.

## Résultats des tests de vérité (`calcul/verite.py`, 14/10/2026)

| Test | Modèle | Publié | Statut |
|---|---|---|---|
| Interventions incendie et secours à personne en moins de 20 min | 91,96 % | 89,68 % | Calage (± 5 points) |
| Délai moyen, secours à personne | 12,83 min | 12,09 min | Preuve, réussi (± 2 min) |
| Délai moyen, incendie | 15,02 min | 17,08 min | Indicatif, **échec** à ± 2 min (écart 2,06 min) |
| Ordre des non-réponses par centre | Spearman 0,99 | taux par centre | Calage (chaque CI est réglé dessus) |
| Parts de population des secteurs | écart médian 14,4 % | < 15 % | Preuve, réussi de justesse |
| Communes à plus de 20 min | 7 | 20 (CRC 2018) | Indicatif, méthode de la CRC inconnue |

- **Secteurs** : le site sdis70.fr n'a pas de fiche pour Scey-sur-Saône ni Ronchamp, et ses populations sont
  plus anciennes (somme 241 689, au-dessus de la population du département). On compare donc des parts, sans
  ces deux centres. Le plus gros écart est Marnay (+75 %), en bordure du Doubs : des communes y sont sans doute
  défendues par un centre du Doubs.
- **Incendie** : le modèle est plus rapide d'environ 2 minutes. Il ne connaît qu'un engin pompe armé à 4 et pas
  les départs réglementaires ; la tolérance est revenue à ± 2 min et le test, passé « indicatif »,
  affiche son échec plutôt que d'élargir la tolérance.


## Calage des centres de volontaires sur leur non-réponse 2025 (13/10/2026)

- Constat (retour d'usage sur une intervention à La Vernotte) : trop de « personne ne répond ».
  Le modèle tiré de l'effectif *inscrit* disponible (SDACR p. 75-77) donnait environ deux fois le taux
  réel d'opérations non assurées au premier appel (SDACR p. 71) : Fretigney 33,2 % contre 12,7 %,
  Champlitte 31,1 % contre 7,4 %. Le rang était juste (Spearman 0,94), le niveau faux.
- Explication probable : des volontaires non inscrits comme disponibles répondent quand même au bip.
- Source vérifiée dans le PDF (SDACR 2026 document de travail du 18/06/2026, p. 71) : le tableau ne porte pas
  d'année (« 2025 » dans le CSV est une déduction du contexte, p. 70 = 2021-2025). Le SDACR dit que les
  non-réponses viennent « de carences de personnel ou des engagements simultanés » : le taux est donc un
  plafond du manque d'équipage, le calage reste plutôt pessimiste. Hors interventions diverses et relevages.
- Correction (`couverture.py`, étape 2 bis) : pour chaque CI, un décalage logistique `beta` sur la
  probabilité d'armer, résolu pour que la part du temps sans équipage (pondérée par l'activité,
  VSAV à 3) égale le taux publié. Même `beta` pour toutes les missions et pour la distribution des
  effectifs du simulateur. Les 5 CIP ne sont pas décalés. Valeurs dans `sortie/couverture_notes.json`.
- Conséquences : Fretigney en semaine de jour passe de 41 % à 75 % d'équipage ; la pénalité de second
  appel recalée passe de 4 à 6 min ; délai SUAP 12,74 min (publié 12,09), incendie 14,73 (17,08).
  Le test de non-réponse devient un « calage », plus une preuve.
