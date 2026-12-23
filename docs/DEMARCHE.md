# Boussole 70 : d'où vient ce prototype, et pourquoi il est construit ainsi

*14/10/2026. Pour expliquer la démarche au SDIS 70. Chaque besoin cité vient d'un document public du SDIS, avec sa page.*

## En une phrase

Nous sommes partis de ce que le SDIS 70 écrit lui-même dans son projet de SDACR 2026-2031 et dans ses délibérations. Nous avons regardé comment d'autres SDIS y répondent. Puis nous avons construit, uniquement avec des données publiques, trois outils qui répondent chacun à un manque nommé par le SDIS. Le modèle est contrôlé contre les chiffres du SDIS, et tout est prévu pour qu'il n'y ait rien à refaire le jour où les vraies données sont disponibles.

---

## 1. Le point de départ : ce que le SDIS 70 écrit

Nous avons lu le projet de SDACR 2026 (document de travail du 18/06/2026, 204 pages), les délibérations du conseil d'administration et les rapports d'activité. Trois manques reviennent, écrits par le SDIS lui-même.

### Manque n° 1 : un outil de cartographie, et la personne pour le faire tourner

| Ce qu'écrit le SDIS | Où |
|---|---|
| « L'absence d'un SIG performant limite l'exploitation des capacités du SIOP. » | SDACR p. 78 |
| Le SIOP est « pourtant conçu pour être cartocentré ». Un SIG devrait permettre de « visualiser en temps réel les zones à risque, les axes routiers praticables et les moyens disponibles » et d'« optimiser les plans de déploiement ». | SDACR p. 80 |
| « Un tel outil pose néanmoins la question de la ressource humaine adaptée pour son exploitation. » | SDACR p. 80 |
| Action 7.1 : « Acquérir ou consolider un SIG opérationnel » | SDACR, plan d'actions |
| Couverture graduée : « En théorie uniquement (SDACR), pas d'application concrète dans le SIOP » ; « Revoir le plan de déploiement. » | SDACR p. 59 |
| Le SIOP doit être ajusté en fonction des « disponibilités réelles », car les « délais de réponse [sont] trop longs dans certains secteurs ». | SDACR p. 80 |

Le SDIS n'a qu'un géomaticien (rapport d'activité 2025).

### Manque n° 2 : des indicateurs par centre et par compagnie

| Ce qu'écrit le SDIS | Où |
|---|---|
| Action 4.4 : « Mettre en place des indicateurs territoriaux : suivre la disponibilité, les EOR, les délais, les non-réponses, la formation, les conventions employeurs par compagnie. » | SDACR p. 201 |
| La disponibilité est publiée demi-heure par demi-heure pour les 28 centres, mais une seule fois, dans le SDACR. | SDACR p. 75-77 |
| Les non-réponses au premier appel sont publiées centre par centre, une seule fois, sans année. | SDACR p. 71 |

Aucun de ces indicateurs n'est publié en continu aujourd'hui.

### Manque n° 3 : le suivi des 59 CPI

| Ce qu'écrit le SDIS | Où |
|---|---|
| Le bilan des CPI est « assez flou », faute de comptabilité dans les communes. | Délibération CA-2022-68 |
| Les vacations extra-muros sont versées « sans que le maire ou le président de l'EPCI ne le voie » ; les règles d'indemnisation sont « totalement différentes d'un CPI à l'autre ». | Délibération CA-2023-40 |
| Le contrôle 2025 des CPI : 23 verts, 2 orange, 3 rouges, 6 non contrôlés sur 34. | Délibération CA-2025-71, p. 3 |

---

## 2. Ce que font les autres SDIS (six recherches)

Avant de construire, nous avons regardé ce qui existe ailleurs, pour ne pas réinventer et pour viser ce qui manque. Les six notes de recherche détaillées sont disponibles sur demande.

**Sur la cartographie :**

- **Il n'existe pas de méthode nationale** de calcul de la couverture. Chaque SDIS choisit ses vitesses, ses délais de départ et ses seuils. La formule commune : délai de traitement + délai de départ + temps de trajet.
- **Les seuils les plus fréquents sont 10, 15 et 20 minutes.** Ce sont aussi ceux du SDACR 70 : 15 minutes en zone urbaine (12 pour le secours à personne) et 20 minutes en tout point du département (p. 59).
- **La meilleure pratique mesure la couverture réelle**, pas seulement des cercles de distance. Le SDIS 64 a abandonné les isochrones seules.
- **Le point faible reconnu de tous les SDIS est le calcul des temps de trajet.** Le SDIS 57 a dû refaire ses vitesses. C'est aussi notre principale limite.
- **Une offre commerciale proche existe** : HORUS et OSIRIS d'Isara Technologies (Giromagny, 90), utilisée par les SDIS 90 et 71. Elle est fermée et payante.

**Sur les indicateurs :**

- **La chaîne des délais est fixée par le guide méthodologique SDACR de 2020** : décroché, traitement, départ, acheminement. Nous la reprenons telle quelle.
- **Le SDIS 70 envoie déjà ses données de GIPSI à ObSIS**, l'entrepôt national de la DGSCGC. Le dictionnaire ObSIS liste exactement les données utiles : appels, interventions, engins, agents, plannings. C'est le format à suivre.
- **Il n'existe aucune définition nationale du « départ incomplet » ni de la « non-réponse ».** Il faut donc les proposer au SDIS et les faire valider.
- **Aucun outil du marché ne prévoit les ruptures de disponibilité**, ni ne mesure l'équité entre volontaires : ni Systel, ni Nexpublica, ni IMPI, ni NexSIS. C'est un espace libre.

**Sur les CPI :**

- **Aucun SDIS ne propose un portail qui réunisse le CPI, ses finances et ses statistiques pour le maire.** L'Aube soutient ses CPI par un guichet unique ; la Saône-et-Loire notifie le maire de chaque intervention.
- **Le maire voit l'aptitude d'un pompier, jamais son dossier médical** (arrêté du 10/04/2025). Le guichet est construit sur cette règle.

**Sur les données d'alerte :**

- **La convention ObSIS impose déjà la bonne architecture** : on n'accède jamais à la base opérationnelle, mais à une copie quotidienne pseudonymisée, sur le réseau administratif.
- **La menace est réelle** : une dizaine de SDIS ont subi des fuites en 2026, dont le SDIS 66, par un serveur tenu par un prestataire. D'où notre règle : les données ne sortent jamais du SDIS.

---

## 3. Les choix qui en découlent

1. **Partir uniquement de données publiques**, pour pouvoir montrer quelque chose sans rien demander au SDIS : le SDACR, les délibérations, l'INSEE, la Base Adresse Nationale et OpenStreetMap.
2. **Vérifier le modèle contre les chiffres du SDIS lui-même.** Un modèle qui ne retrouve pas les chiffres publiés ne vaut rien. Nous distinguons ce qui est une preuve de ce qui a servi à régler le modèle, et nous affichons les échecs.
3. **Suivre le format national ObSIS** pour que, le jour où les données arrivent, les écrans ne changent pas : seule la source change.
4. **Rester hors de la chaîne d'alerte.** L'outil ne lit qu'une copie, n'écrit jamais dans GIPSI ni NexSIS, et ne déclenche rien.
5. **Dire partout ce qui est réel**, avec quatre étiquettes : officiel, modèle, simulé, fictif.

---

## 4. Comment chaque outil répond à chaque besoin

### Outil 1 : la carte de couverture (manque n° 1, action 7.1)

| Besoin écrit | Ce que fait la carte |
|---|---|
| Couverture selon les « disponibilités réelles », par secteur | La disponibilité publiée p. 75-77 est demi-heure par demi-heure. La carte calcule donc la couverture pour chacune des 96 demi-heures de la semaine, par carreau de 200 m habité. |
| Objectifs de 15 et 20 minutes (p. 59) | La carte montre la chance qu'un premier engin arrive en moins de 10, 15 ou 20 minutes. Une vue « Délai » donne aussi la tranche d'arrivée. |
| « Revoir le plan de déploiement » (p. 59) | **Scénarios** : fermer, renforcer, fusionner ou créer un centre, et mesurer aussitôt la population gagnée ou perdue. |
| SIOP « cartocentré », « axes praticables », « itinéraires les plus rapides » (p. 80) | **Tache d'huile** : les engins partent d'un ou plusieurs centres, et chaque adresse reçoit son délai depuis l'appel. **Intervention** : une adresse précise, la chaîne d'alerte rejouée (premier appel, absence de réponse, second appel, CPI en prompt secours), les engins sur le vrai trajet avec les contraintes de la route (hauteurs, poids, passages à niveau). |
| La ressource humaine pour le faire tourner | Tout est calculé automatiquement. Le géomaticien garde QGIS, et les couches sont exportables. |

**Contrôle** : le modèle retrouve le délai moyen d'arrivée en secours à personne publié par le SDIS (13,1 min contre 12,1). Deux autres chiffres ont servi à le régler. Ses limites sont écrites : vitesses non calées, incendie optimiste d'environ 2 minutes.

### Outil 2 : les indicateurs par centre (manque n° 2, action 4.4)

L'action 4.4 donne la liste. Nous l'avons suivie point par point :

| Ce que demande l'action 4.4 | Indicateur construit |
|---|---|
| Disponibilité | Pompiers déclarés jour et nuit, engin armable (VSAV, engin pompe), ruptures prévues à 7 jours |
| EOR | Effectif de référence comparé au déclaré |
| Délais | Décroché, traitement, **délai de départ par demi-heure** (l'indicateur central), acheminement, délai sur zone, hors délai |
| Non-réponses | Non-réponse au premier appel, départs non assurés, départs incomplets (définitions proposées, à valider) |
| Par compagnie | Département, zone (en attendant les compagnies) et centre |

**Ce qui est en plus, et que personne ne propose** : la prévision des ruptures à 7 jours à partir des plannings, et l'équité entre volontaires (grille du rapport IGA-IGSC 2023).

**Données** : les séries officielles du SDACR, et un jeu simulé au format ObSIS, calé sur les totaux publiés, toujours marqué en rouge. Le jour où le SDIS branche sa copie ObSIS, le jeu simulé est remplacé et les écrans restent les mêmes.

### Outil 3 : le guichet des CPI (manque n° 3)

| Constat du SDIS | Ce que fait le guichet |
|---|---|
| Bilan « assez flou » (CA-2022-68) | Une fiche finances en cinq lignes par CPI : vacations, vétérance, minoration, dotations, subventions |
| Vacations versées « sans que le maire ne le voie » (CA-2023-40) | Le maire voit le relevé des vacations de son CPI |
| Contrôles 2025 vert, orange, rouge (CA-2025-71) | Contrôles, constats, plan d'action avec responsable et échéance |
| 59 CPI à suivre | Une vue SDIS : carte et tableau des 59 CPI, export pour le conseil d'administration |

**Les droits** : chaque maire ne voit que son CPI ; personne ne voit de dossier médical. Chaque consultation de la fiche d'un pompier est notée dans un journal, que le maire peut lire.

---

## 5. Le jour où les données d'alerte arrivent

Le prototype est construit pour que cette étape soit simple :

- **La source** : la copie que le SDIS prépare déjà pour ObSIS, pseudonymisée, sans texte libre, sans victime, sans nom.
- **Le lieu** : une machine du SDIS, sur son réseau administratif. Rien ne sort, sauf des chiffres agrégés.
- **Les contrôles à chaque import**, « tout ou rien » : si un nom, un texte libre ou un doublon apparaît, l'import est refusé et les écrans gardent la veille. C'est déjà testé.
- **Sept pièces sont à signer** (des projets existent, disponibles sur demande) : note de cadrage, projet d'analyse d'impact, clauses de sous-traitance, convention de mise à disposition sur le modèle d'ObSIS, engagement de confidentialité, préparation de l'homologation MonServiceSécurisé, dossier d'exploitation.

Nous ne demandons pas un « accès complet ». Nous demandons les données nécessaires, pseudonymisées, traitées chez le SDIS. C'est plus solide juridiquement, et plus rassurant.

---

## 6. Comment nous avons contrôlé notre propre travail

Avant l'envoi, nous avons fait relire tout l'outil, comme le ferait un officier. Cette relecture a trouvé de vraies erreurs, que nous avons corrigées :

- **Les CPI faisaient baisser la couverture.** Un CPI peu disponible retardait le centre de premier appel. La règle est désormais celle du SIOP : les CPI partent en prompt secours, en même temps, sans retarder personne.
- **Un chiffre du SDACR était mal cité.** Il est maintenant cité à la bonne page, et le modèle est réglé sur ce qu'il mesure vraiment.
- **La mention « modèle » était devenue invisible.** Elle est maintenant toujours affichée.

Les limites restantes sont décrites sur la page Méthodologie ; la liste complète des corrections est disponible sur demande.

---

## 7. Ce que ce prototype n'est pas

- **Pas une doctrine.** Nous ne sommes pas pompiers : l'outil donne des chiffres et des cartes, les décisions restent au SDIS.
- **Pas un outil d'alerte.** Il ne touche jamais la chaîne d'alerte.
- **Pas un concurrent du géomaticien.** C'est un outil pour lui, qui calcule automatiquement ce qu'il n'a pas le temps de faire seul.
- **Pas une dépendance.** Le code est libre (licence EUPL) et appartiendra au SDIS, données comprises.

---

## 8. Ce dont nous aurions besoin du SDIS

1. Les engins de chaque centre et de chaque CPI.
2. Une dizaine de trajets réels, pour caler les vitesses.
3. Plus tard, et seulement après signature des pièces : la copie ObSIS, pour remplacer le jeu simulé par la réalité.
