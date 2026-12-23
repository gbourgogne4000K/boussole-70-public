# Quel centre doit couvrir quelle commune ? Secteurs de premier appel déduits

Calcul du 21/10/2026, sur données publiques (`calcul/secteurs.py`). Liste complète des 536 communes : [secteurs-premier-appel-deduits.csv](secteurs-premier-appel-deduits.csv).

## Ce qu'il faut savoir

- **Le découpage officiel n'est pas publié.** sdis70.fr ne donne, pour 26 des 28 centres, que le nombre de communes et la population de leur secteur. Ce document est donc une **proposition déduite** des temps de trajet, à comparer au découpage réel du SDIS.
- **Seuls les 28 centres du corps départemental** (5 centres principaux et 23 centres de volontaires) ont un secteur. Les CPI défendent leur commune et partent en prompt secours ; ils sont indiqués à part pour chaque commune.
- **Deux façons de rattacher une commune** :
  - par **proximité** : le centre au plus court temps de route ;
  - par **délai réel en semaine à 14 h** : route + délai de départ (2 min pour une équipe de garde, 8 min pour des volontaires d'astreinte). C'est l'heure la plus difficile pour les volontaires.
- **Résultat** : les deux méthodes donnent le même centre pour 460 communes sur 536. Les 76 autres sont des communes où un centre de professionnels plus lointain arrive avant le centre de volontaires le plus proche.
- **26 communes** ont pour centre le plus rapide un centre qui, en semaine à 14 h, a moins d'une chance sur deux d'avoir un équipage de VSAV (SDACR p. 75-77). Pour elles, le second centre compte autant que le premier.

## Par centre

| Centre | Communes (délai réel) | Communes (sdis70.fr) | Habitants (délai réel) | VSAV dispo à 14 h |
|---|---|---|---|---|
| Autrey-lès-Gray | 8 (proximité : 11) | 12 | 1 369 | 45 % |
| Champagney | 4 (proximité : 4) | 9 | 6 603 | 50 % |
| Champlitte | 8 (proximité : 9) | 7 | 2 213 | 87 % |
| Combeaufontaine | 19 (proximité : 19) | 21 | 2 308 | 91 % |
| Dampierre-sur-Salon | 10 (proximité : 12) | 15 | 3 050 | 73 % |
| Faucogney-et-la-Mer | 9 (proximité : 15) | 19 | 1 442 | 86 % |
| Fougerolles | 1 (proximité : 3) | 2 | 216 | 83 % |
| Fretigney | 20 (proximité : 22) | 22 | 5 940 | 76 % |
| Gray | 40 (proximité : 17) | 20 | 19 320 | 99 % |
| Gy | 16 (proximité : 20) | 22 | 4 180 | 95 % |
| Héricourt | 26 (proximité : 18) | 20 | 22 519 | 99 % |
| Jussey | 28 (proximité : 28) | 29 | 5 774 | 86 % |
| Lavoncourt | 24 (proximité : 24) | 17 | 3 950 | 52 % |
| Lure | 50 (proximité : 31) | 35 | 28 378 | 100 % |
| Luxeuil-les-Bains | 41 (proximité : 29) | 27 | 26 477 | 100 % |
| Marnay | 15 (proximité : 15) | 7 | 5 972 | 96 % |
| Montbozon | 17 (proximité : 19) | 21 | 4 007 | 44 % |
| Passavant-la-Rochère | 17 (proximité : 17) | 18 | 3 243 | 79 % |
| Port-sur-Saône | 11 (proximité : 15) | 24 | 5 412 | 85 % |
| Rioz | 24 (proximité : 25) | 27 | 10 061 | 90 % |
| Ronchamp | 1 (proximité : 13) | non publié | 2 737 | 27 % |
| Saint-Loup-sur-Semouse | 20 (proximité : 23) | 26 | 7 454 | 98 % |
| Saint-Rémy-en-Comté | 16 (proximité : 17) | 10 | 5 161 | 66 % |
| Scey-sur-Saône | 11 (proximité : 14) | non publié | 3 054 | 92 % |
| Servance-Miellin | 5 (proximité : 7) | 7 | 1 791 | 84 % |
| Valay | 10 (proximité : 23) | 24 | 2 317 | 66 % |
| Vesoul | 64 (proximité : 50) | 59 | 42 864 | 100 % |
| Villersexel | 21 (proximité : 36) | 38 | 5 373 | 90 % |

Lecture : un écart avec sdis70.fr signale soit un découpage historique (limites de canton, routes non prises en compte), soit un rattachement à revoir. Les populations du site sont plus anciennes (leur somme dépasse la population actuelle).

## Les 15 communes les plus longues à atteindre (semaine 14 h, si le centre a l'équipage)

| Commune | Centre le plus rapide | Arrivée après l'alerte | Second centre | CPI de la commune |
|---|---|---|---|---|
| Ouge | Jussey | 24,2 min | Combeaufontaine (25,4 min) | aucun |
| Bourguignon-lès-Morey | Combeaufontaine | 23,1 min | Lavoncourt (25,0 min) | aucun |
| Chauvirey-le-Châtel | Combeaufontaine | 21,6 min | Jussey (22,3 min) | aucun |
| Betoncourt-sur-Mance | Jussey | 21,3 min | Combeaufontaine (25,3 min) | aucun |
| Étuz | Marnay | 21,2 min | Rioz (22,1 min) | aucun |
| Bussières | Rioz | 21,1 min | Marnay (24,5 min) | aucun |
| Vernois-sur-Mance | Jussey | 21,0 min | Combeaufontaine (27,6 min) | aucun |
| Boulot | Rioz | 20,8 min | Marnay (22,4 min) | Rive de l'Ognon (La) |
| Chauvirey-le-Vieil | Combeaufontaine | 20,8 min | Jussey (22,9 min) | aucun |
| Montboillon | Fretigney | 20,8 min | Gy (22,3 min) | aucun |
| La Quarte | Combeaufontaine | 20,8 min | Jussey (28,0 min) | aucun |
| Fontenois-la-Ville | Saint-Loup-sur-Semouse | 20,7 min | Passavant-la-Rochère (22,4 min) | aucun |
| Charmes-Saint-Valbert | Combeaufontaine | 20,4 min | Lavoncourt (25,6 min) | aucun |
| Argillières | Champlitte | 20,2 min | Lavoncourt (24,8 min) | aucun |
| Sainte-Reine | Gy | 20,2 min | Dampierre-sur-Salon (21,1 min) | aucun |

## Communes où le centre le plus rapide n'est pas le plus proche

| Commune | Le plus proche | Le plus rapide à 14 h | Arrivée |
|---|---|---|---|
| Aillevans | Villersexel | Lure | 14,3 min |
| Amage | Faucogney-et-la-Mer | Luxeuil-les-Bains | 10,0 min |
| Andornay | Ronchamp | Lure | 10,6 min |
| Angirey | Gy | Gray | 15,9 min |
| Aroz | Scey-sur-Saône | Vesoul | 15,7 min |
| Arpenans | Villersexel | Lure | 13,8 min |
| Arsans | Valay | Gray | 10,9 min |
| Athesans-Étroitefontaine | Villersexel | Lure | 12,9 min |
| Authoison | Rioz | Vesoul | 15,5 min |
| Autrey-lès-Cerre | Villersexel | Vesoul | 16,5 min |
| Beaujeu-Saint-Vallier-Pierrejux-et-Quitteur | Dampierre-sur-Salon | Gray | 14,0 min |
| Belonchamp | Servance-Miellin | Lure | 14,5 min |
| Bonboillon | Valay | Gray | 14,7 min |
| Bougnon | Port-sur-Saône | Vesoul | 11,5 min |
| Briaucourt | Saint-Loup-sur-Semouse | Luxeuil-les-Bains | 14,6 min |
| Broye-Aubigney-Montseugny | Valay | Gray | 15,0 min |
| Champtonnay | Valay | Gray | 11,0 min |
| Charmoille | Port-sur-Saône | Vesoul | 9,4 min |
| Chenebier | Ronchamp | Héricourt | 13,3 min |
| Chevigney | Valay | Gray | 12,2 min |
| Clairegoutte | Ronchamp | Lure | 13,4 min |
| Corbenay | Saint-Loup-sur-Semouse | Luxeuil-les-Bains | 13,4 min |
| Crevans-et-la-Chapelle-lès-Granges | Villersexel | Héricourt | 16,7 min |
| Cugney | Valay | Gray | 16,0 min |
| Essertenne-et-Cecey | Autrey-lès-Gray | Gray | 13,2 min |
| Faymont | Ronchamp | Lure | 17,1 min |
| Filain | Montbozon | Vesoul | 16,3 min |
| Fontaine-lès-Luxeuil | Fougerolles | Luxeuil-les-Bains | 10,1 min |
| Fougerolles-Saint-Valbert | Fougerolles | Luxeuil-les-Bains | 10,8 min |
| Frahier-et-Chatebier | Ronchamp | Héricourt | 15,5 min |
| Fresse | Servance-Miellin | Lure | 19,7 min |
| Frédéric-Fontaine | Ronchamp | Lure | 13,9 min |
| Gouhenans | Villersexel | Lure | 12,3 min |
| Granges-la-Ville | Villersexel | Héricourt | 17,7 min |
| Granges-le-Bourg | Villersexel | Héricourt | 16,7 min |
| Igny | Gy | Gray | 18,9 min |
| La Côte | Ronchamp | Lure | 8,9 min |
| La Grande-Résie | Valay | Gray | 10,8 min |
| La Lanterne-et-les-Armonts | Faucogney-et-la-Mer | Luxeuil-les-Bains | 15,4 min |
| La Proiselière-et-Langle | Faucogney-et-la-Mer | Luxeuil-les-Bains | 11,4 min |
| La Vergenne | Villersexel | Lure | 14,0 min |
| La Villedieu-en-Fontenette | Saint-Loup-sur-Semouse | Luxeuil-les-Bains | 17,2 min |
| Les Fessey | Faucogney-et-la-Mer | Luxeuil-les-Bains | 13,5 min |
| Longevelle | Villersexel | Lure | 15,1 min |
| Magny-Danigon | Ronchamp | Lure | 12,2 min |
| Mailley-et-Chazelot | Fretigney | Vesoul | 14,4 min |
| Malbouhans | Ronchamp | Lure | 11,5 min |
| Mignavillers | Villersexel | Lure | 16,7 min |
| Montjustin-et-Velotte | Villersexel | Lure | 17,2 min |
| Montureux-et-Prantigny | Dampierre-sur-Salon | Gray | 10,5 min |
| Nantilly | Autrey-lès-Gray | Gray | 8,8 min |
| Noiron | Valay | Gray | 8,5 min |
| Onay | Valay | Gray | 12,5 min |
| Oricourt | Villersexel | Lure | 16,9 min |
| Oyrières | Champlitte | Gray | 12,5 min |
| Pesmes | Valay | Gray | 16,0 min |
| Pontcey | Scey-sur-Saône | Vesoul | 13,3 min |
| Provenchère | Port-sur-Saône | Vesoul | 15,7 min |
| Raze | Scey-sur-Saône | Vesoul | 15,8 min |
| Rosey | Fretigney | Vesoul | 17,0 min |

... et 16 autres dans le fichier CSV.

## Limites

- Temps de route : modèle OpenStreetMap (écran Méthode de la carte), pas encore calé sur les temps réels du SDIS.
- Délais de départ : hypothèses publiques (2 / 8 min), à remplacer par les délais mesurés de chaque centre.
- Le rattachement réel tient aussi compte de l'entraide avec les départements voisins, non traitée ici.
- Secteurs déduits commune entière : une commune étendue peut être mieux servie en partie par un autre centre.
