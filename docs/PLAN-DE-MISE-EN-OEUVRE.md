<div class="cover">
<div class="cover-band"></div>
<div class="cover-kicker">Aide à la décision pour un service d'incendie et de secours</div>
<h1 class="cover-title">Boussole&nbsp;70</h1>
<div class="cover-sub">Plan de mise en œuvre</div>
<div class="cover-rule"></div>
<div class="cover-sub2">Ce qui est construit, comment le brancher en lecture seule sur une copie des données, et un calendrier d'installation d'environ deux semaines.</div>
<div class="cover-meta">Version publique, décembre 2026<br>Construit uniquement sur des données publiques &middot; code libre (licence EUPL 1.2)</div>
</div>

## Introduction

Boussole 70 est un prototype indépendant, construit à partir de documents publics du SDIS de la Haute-Saône : le projet de SDACR 2026-2031, le règlement opérationnel, les délibérations et les rapports d'activité. Ce n'est ni un produit fini, ni un outil officiel du SDIS 70, qui ne l'a ni commandé ni validé.

Le code est libre (licence EUPL 1.2) : un service d'incendie et de secours peut le reprendre, le modifier, l'installer chez lui ou s'en servir de base pour d'autres outils.

Ce document décrit une mise en œuvre **possible**. Rien de ce qui concerne le réseau ou les logiciels du SDIS n'est engagé : ce sont des propositions, à valider par lui.

À voir en ligne : [la démonstration](https://boussole-70.netlify.app), [la démarche](https://boussole-70.netlify.app/demarche/) et [la méthodologie](https://boussole-70.netlify.app/methode/).

---

## 0. En une page

Boussole 70 est un outil d'aide à la décision, **hors de la chaîne d'alerte**. Il ne remplace rien, ne s'intercale nulle part, ne touche pas GIPSI. Il **lit** des données, les recoupe, et produit des cartes, des indicateurs et un suivi des CPI.

- **Aujourd'hui** : trois outils en ligne et testés, construits uniquement sur des données publiques (SDACR, INSEE, Base Adresse Nationale, OpenStreetMap).
- **Demain, si le SDIS le souhaite** : il se branche sur une **copie en lecture seule** des données de GIPSI, celle que le SDIS prépare déjà pour l'entrepôt national ObSIS. Les écrans ne changent pas : seule la source change.
- **Mise en place** : environ **deux semaines** pour installer la démonstration sur une machine virtuelle du SDIS, sans aucun nouveau matériel ni nouveau contrat d'hébergement (partie 5).
- **Garanties, par construction** : lecture seule, jamais d'écriture dans GIPSI, aucun flux vers le CTA-CODIS, rien installé sur le réseau opérationnel, traitement sur une machine du SDIS, et seuls des chiffres agrégés en sortent.

GIPSI reste le système d'alerte et la seule source de vérité. Si Boussole tombe en panne, le traitement des appels ne change pas.

---

## 1. Ce qui est déjà construit, en détail

### 1.1 Quatre pages, un seul socle

Le prototype est une application web. Une page d'accueil présente les trois outils et explique comment lire chaque chiffre (officiel, modèle, simulé, fictif). Une page de méthodologie documente chaque calcul et chaque source.

![Page d'accueil de Boussole 70](images/01-accueil.png)

### 1.2 Outil 1 : la carte de couverture (répond à l'action 7.1 du SDACR)

La Haute-Saône est découpée en **13 389 carreaux de 200 m habités** (INSEE Filosofi 2021). Pour chacun, et pour chacune des **96 demi-heures** de la semaine, le modèle calcule la probabilité qu'un premier engin arrive en moins de 10, 15 ou 20 minutes, selon la disponibilité de chaque centre à cette heure. La carte a quatre modes :

- **Couverture** : la carte colorée, un curseur de temps, un bandeau de synthèse en une phrase pour un élu, et au clic sur un carreau les trois centres les plus proches avec leur probabilité d'être disponibles.
- **Scénarios** : fermer, renforcer, fusionner ou créer un centre, et mesurer aussitôt la population gagnée ou perdue à 10, 15 et 20 minutes.
- **Tache d'huile** : les engins partent d'un ou plusieurs centres et avancent sur toutes les routes ; chaque adresse reçoit son délai depuis l'appel.
- **Intervention** : une adresse précise, la chaîne d'alerte rejouée minute par minute.

![Carte de couverture : chance d'un premier engin en moins de 15 minutes, par carreau de 200 m](images/02-carte-couverture.png)

Le **mode Intervention** décompose chaque phase, de l'appel à l'arrivée des pompiers sur le lieu : décroché, questionnement de l'appelant, décision et déclenchement, bips, rassemblement des volontaires, habillage et départ, puis trajet. Les engins roulent sur le **vrai réseau routier**, en tenant compte des contraintes physiques déclarées dans OpenStreetMap (hauteurs, poids, passages à niveau, barrières). La chaîne d'alerte suit le plan de déploiement du règlement opérationnel : premier appelé désigné pour la commune, second appel si personne ne répond, CPI en prompt secours.

![Mode Intervention : le déroulé minute par minute de chaque centre engagé, et les engins sur le trajet réel](images/03-carte-intervention.png)

### 1.3 Outil 2 : les indicateurs par centre (répond à l'action 4.4 du SDACR)

Vingt et un indicateurs, par département, par zone et par centre, en cinq familles : délais (décroché, départ, acheminement, arrivée), réponse des centres (départs incomplets, non-réponses), disponibilité (potentiel de jour et de nuit, engin armable, **ruptures prévues à 7 jours**), équité entre volontaires, et activité (carences, relevages). L'indicateur central est le **délai de départ par demi-heure**, qui mesure directement la disponibilité des volontaires.

![Tableau de bord des indicateurs du département](images/04-indicateurs-tableau.png)

Chaque chiffre porte sa nature : **officiel** (série publiée par le SDACR, avec sa page) ou **simulé** (jeu de données au format national ObSIS, calé sur les totaux publiés, toujours signalé en rouge). La fiche d'un centre montre sa disponibilité en heatmap jour par demi-heure, l'évolution sur la période, et les centres qui le remplacent quand il ne part pas.

![Fiche d'un centre : disponibilité, délais, non-réponse, voisins de renfort](images/05-indicateurs-centre.png)

### 1.4 Outil 3 : le guichet des CPI (répond aux délibérations CA-2022-68, CA-2023-40, CA-2025-71)

Un espace par CPI, avec des droits par rôle : le maire ne voit que son CPI, le chef de corps son CPI, le chef de compagnie son secteur, la direction les 59 CPI. Chaque consultation de la fiche d'un pompier est inscrite dans un journal chaîné, que le maire peut lire. Le maire voit l'aptitude d'un pompier, **jamais son dossier médical**.

![Guichet CPI : tableau de bord d'un CPI pour le maire](images/06-cpi-tableau.png)

La vue réservée au SDIS réunit les 59 CPI sur une carte et un tableau : couleur du contrôle, effectif, actions ouvertes, échéances. Elle s'exporte pour le conseil d'administration et relie chaque CPI à la carte de couverture, pour mesurer son utilité réelle.

![Vue SDIS : les 59 CPI, pour arbitrer les priorités](images/07-cpi-vue-sdis.png)

### 1.5 Le modèle, et comment il est contrôlé

Le modèle suit la formule nationale : délai de traitement + délai de départ + temps de route, pondéré par la disponibilité de chaque centre. Il est **vérifié contre les chiffres que le SDIS publie lui-même**. La page de méthodologie affiche chaque contrôle : le chiffre comparé, la valeur publiée, celle du modèle, le critère, et le résultat.

![Page Méthodologie : le modèle retrouve-t-il les chiffres du SDIS ?](images/08-methode-controles.png)

Les limites sont écrites noir sur blanc : les vitesses sur route ne sont pas encore calées sur des temps réels, et l'incendie est le point faible du modèle. Cette honnêteté est volontaire : un outil d'aide à la décision ne vaut que si l'on sait ce qu'il ne sait pas.

### 1.6 La chaîne de calcul, de la donnée publique à l'écran


<div class="diag dpipe"><div class="drow">
<div class="dbox"><b>Données publiques</b>SDACR (disponibilité, délais, non-réponses), INSEE (population), Base Adresse Nationale, OpenStreetMap, Géo'DAE, FINESS</div>
<div class="darr">&#10230;</div>
<div class="dbox"><b>Calcul (Python, la nuit)</b>1. réseau routier OSM<br>2. temps de route (matrices)<br>3. disponibilité (loi statistique)<br>4. couverture par carreau<br>5. tests de vérité (contre les chiffres du SDIS)</div>
<div class="darr">&#10230;</div>
<div class="dbox"><b>Web (navigateur)</b>cartes, indicateurs, guichet CPI ; tables déjà prêtes, aucun calcul lourd côté utilisateur</div>
</div></div>


Tout est calculé d'avance. Les écrans ne font que lire des tables déjà prêtes : aucune attente pour l'utilisateur. C'est la base de la fiabilité.

### 1.7 Qualité : des tests automatiques

Le prototype est contrôlé à chaque modification par des tests automatiques : équivalence entre le calcul de référence et le calcul du navigateur, tests « dorés » des indicateurs sur un jeu dont on connaît la bonne réponse, tests de cloisonnement du guichet (un maire ne voit jamais un autre CPI), et des captures d'écran de référence sur ordinateur, tablette et téléphone.

---

## 2. Schémas techniques

### 2.1 Architecture d'ensemble


<div class="diag dvert">
<div class="drow">
<div class="dbox"><b>Données publiques</b>SDACR, INSEE, IGN, OpenStreetMap, Géo'DAE, FINESS</div>
<div class="dbox"><b>Données du SDIS (mode SDIS seulement)</b>extraction ObSIS pseudonymisée · saisies du guichet CPI</div>
</div>
<div class="ddn">&#8595;</div>
<div class="drow">
<div class="dbox">calcul : temps de route, modèle, données simulées</div>
<div class="dbox">ingestion : contrôles « tout ou rien » (mode SDIS)</div>
</div>
<div class="ddn">&#8595;</div>
<div class="dbox dwide">PostgreSQL + PostGIS : calculs la nuit, tables prêtes à lire</div>
<div class="ddn">&#8595;</div>
<div class="dbox dwide">Serveur applicatif : sessions, droits par zone, journal d'audit</div>
<div class="ddn">&#8595;</div>
<div class="dbox dwide">Navigateur : carte, indicateurs, guichet CPI, administration</div>
</div>


### 2.2 La chaîne d'alerte modélisée (règlement opérationnel, annexe 4, et SDACR p. 78)


<div class="diag dvert">
<div class="dbox dwide">Appel &#10230; décroché &#10230; questionnement &#10230; décision et déclenchement</div>
<div class="ddn">&#8595;</div>
<div class="drow dtop">
<div class="dcol">
<div class="dbox"><b>Premier appelé</b>le centre que le plan de déploiement désigne pour la commune (à défaut, le plus rapide)</div>
<div class="ddn">&#8595; part&nbsp;?</div>
<div class="drow">
<div class="dbox"><b>Oui</b>bips, rassemblement, habillage, départ, trajet &#10230; arrivée</div>
<div class="dbox"><b>Non</b>second appel : les moyens suivants sont engagés ensemble, après la pénalité (sauf un CIP de garde : aussitôt, l'engin est déjà dehors)</div>
</div>
</div>
<div class="dbox dcpi"><b>CPI de la commune</b>prompt secours : part en même temps que le premier appelé, ne retarde jamais personne</div>
</div>
</div>


### 2.3 Le branchement sur GIPSI : un flux sortant unique, en lecture seule


<div class="diag dvert">
<div class="drow dtop">
<div class="dbox"><b>Réseau opérationnel (CTA-CODIS)</b>GIPSI (IMPI) : alerte et opérations, jamais modifié</div>
<div class="darr2"><span>&#10230;</span><small>copie quotidienne (existant, ObSIS)</small></div>
<div class="dbox"><b>Réseau administratif du SDIS</b>copie / export / réplique pseudonymisée, lecture seule</div>
</div>
<div class="ddn">&#8595; lecture seule</div>
<div class="dbox"><b>VM Boussole (SDIS)</b>calculs, base d'historique</div>
<div class="ddn">&#8595;</div>
<div class="dbox">écrans SDIS + agrégats contrôlés (sortie)</div>
</div>


- **Aucun flux n'entre vers le CTA-CODIS.** Le sens est toujours sortant.
- **Boussole n'écrit jamais dans GIPSI** et n'a aucun moyen de le faire : accès en lecture, sur une copie, jamais sur la base de production.
- C'est l'architecture que la convention ObSIS impose déjà : « la base sur le réseau opérationnel n'est pas accessible », sauvegarde quotidienne copiée sur le réseau administratif, pseudonymisation locale.

---

## 3. Articuler Boussole sur GIPSI, sans le toucher

### 3.1 Trois façons de lire GIPSI, de la plus simple à la plus fine

**A. L'export ObSIS que le SDIS produit déjà (recommandé pour commencer).**
Le SDIS 70 partage déjà les données de GIPSI avec l'entrepôt national ObSIS. Boussole lit cette même extraction, une fois par nuit. **Aucun nouveau flux à créer vers GIPSI**, rien à demander à IMPI au départ. C'est le point de branchement le plus sûr et le moins coûteux.

**B. Une réplique en lecture seule, pour le quasi temps réel.**
Pour suivre la disponibilité et les interventions presque en direct, une réplique en lecture seule de la base (mécanisme standard, par exemple *hot standby* PostgreSQL, ou une vue d'export rafraîchie) alimente Boussole toutes les 5 à 15 minutes. La réplique est en lecture seule par nature : on ne peut rien y écrire, et elle ne ralentit pas la production. Cette option demande une analyse de sécurité complémentaire, à mener dans l'AIPD et l'homologation.

**C. Un export dédié fourni par le SDIS ou par IMPI.**
Si ni A ni B ne conviennent, le SDIS (ou IMPI, dans le cadre de son marché) peut produire une vue ou un export limité aux seuls champs utiles, pseudonymisé, sans texte libre. Boussole s'adapte à ce format.

Dans les trois cas, **le choix reste au SDIS**, et rien ne touche GIPSI.

### 3.2 Ce qu'on peut câbler, point par point

| Donnée lue (en copie) | Ce que Boussole en fait |
|---|---|
| **Disponibilité des centres** (Dispoweb) | Carte de couverture sur la disponibilité **réelle** du moment, et non une moyenne publiée. Alerte sur les **ruptures à venir** (7 prochains jours). |
| **Interventions en cours et passées** (horodatages, commune, nature, centre de premier appel) | Statistiques par centre et par heure ; carte de la charge ; **rejeu** d'un événement passé pour le retour d'expérience. |
| **Horodatages des engins** (alerte, départ, sur les lieux, retour disponible, effectif) | Délais réels par centre ; **départs incomplets** et non assurés ; calage des vitesses du modèle sur les temps réels (ce qui manque aujourd'hui). |
| **Réponses à l'alerte** (acquittements) | Taux de non-réponse par centre, mesuré et non estimé. |
| **Plannings de disponibilité** (agents, créneaux) | Potentiel opérationnel journalier réalisé, équité, anticipation des ruptures. |
| **Carences ambulancières** (drapeau) | Suivi mensuel, vérification que chaque carence est facturée. |

Tout cela est lu **en copie, jamais en direct sur la base de production**, et jamais en écriture. Une **base d'historique « à côté »**, au SDIS, conserve ces données pseudonymisées pour les statistiques et le rejeu. GIPSI n'en sait rien et n'en dépend pas.

---

## 4. Sécurité, conformité, et ce qui ne sortira jamais

- **Lieu** : une machine virtuelle sur le réseau administratif du SDIS. Les données ne quittent pas le SDIS. Seuls des chiffres **agrégés** sortent, avec un secret statistique (toute case de moins de 11 interventions de secours à personne s'affiche « moins de 11 »).
- **Minimisation** : aucun texte libre, aucune donnée de victime, aucun nom. Identifiants pseudonymisés par le SDIS, lieux ramenés à la commune ou au carreau. Cela écarte la question de l'hébergement de données de santé (HDS).
- **Accès** : compte technique en lecture seule, limité aux vues utiles. Télémaintenance seulement à l'initiative du SDIS. Journal des accès et des exports.
- **Ce que Boussole ne fera jamais** : écrire dans un logiciel du SDIS, recevoir un flux depuis le réseau opérationnel, envoyer des données réelles hors du SDIS (y compris à un service d'intelligence artificielle), stocker un texte libre ou une donnée médicale, afficher un chiffre simulé sans le dire.
- **Sept pièces de conformité sont à établir** avec le délégué à la protection des données (des projets existent, disponibles sur demande) : note de cadrage, projet d'analyse d'impact, clauses de sous-traitance, convention de mise à disposition sur le modèle d'ObSIS, engagement de confidentialité, préparation de l'homologation MonServiceSécurisé, dossier d'exploitation.
- **Propriété et réversibilité** : code sous licence libre (EUPL), déposé au SDIS ; données, paramétrages et indicateurs au SDIS ; export complet et effacement certifié en fin de mission ; aucune exclusivité.

---

## 5. Calendrier de mise en place : environ deux semaines

Le prototype est déjà construit et en ligne. Ce calendrier est une estimation pour installer la démonstration **dans un SDIS, sur données publiques**. Il n'a pas encore été éprouvé dans un SDIS.

### 5.1 Où il tourne : pas de nouveau matériel

**Boussole est simplement une machine virtuelle de plus** sur l'infrastructure existante du service. Il n'y a ni nouveau matériel, ni nouveau contrat d'hébergement à signer.

Pour une première démonstration séparée du réseau interne, elle peut aussi tourner chez un hébergeur français. Le choix revient au service ; l'outil est le même.

La cible est une livraison en trois conteneurs (base de données, application, HTTPS), installables par l'équipe informatique avec une procédure écrite, sans accès internet si besoin. **Aujourd'hui, le dépôt contient la démonstration statique** : la base, le serveur et les vrais comptes restent à construire. Elle ne demande qu'un simple serveur web. Le calendrier ci-dessous suppose que les conteneurs sont prêts avant le jour 1.

### 5.2 Les deux semaines, jour après jour

| Période | Ce qui est fait |
|---|---|
| **Semaine 1, jours 1-2** | Mise à disposition d'une VM (4 processeurs, 16 Go, 200 Go) sur l'infrastructure du SDIS ou chez un hébergeur français. Installation des trois conteneurs. |
| **Semaine 1, jours 3-4** | Chargement des données publiques (SDACR, INSEE, Base Adresse Nationale, OpenStreetMap) et génération des cartes et indicateurs. |
| **Semaine 1, jour 5** | Fond de carte embarqué, pour un fonctionnement sans accès internet. Première démonstration interne. |
| **Semaine 2, jours 6-7** | Durcissement : HTTPS, en-têtes de sécurité, comptes nominatifs, sauvegarde chiffrée et restauration testée. |
| **Semaine 2, jour 8** | Intégration des référentiels fournis (engins par centre). |
| **Semaine 2, jours 9-10** | Recette avec les utilisateurs, ajustements, remise du dossier d'exploitation et de la procédure d'installation. |

À la fin de ces deux semaines, le SDIS dispose de la démonstration complète, chez lui, sur données publiques, prête à montrer en interne et aux élus.

### 5.3 Ce qui vient après, et seulement si le SDIS le décide

Le **branchement sur les données de GIPSI** (partie 3) n'intervient qu'ensuite, après la signature des pièces de conformité et l'homologation. C'est une étape distincte, qui ne conditionne pas la mise en place de la démonstration.

---

## 6. Ce qui serait nécessaire côté SDIS

1. **Pour affiner le modèle tout de suite**, sans aucun accès système :
    - les engins de chaque centre et de chaque CPI ;
    - une dizaine de trajets réels (alerte, départ, arrivée) pour caler les vitesses sur route.
2. **Pour la mise en place** : une machine virtuelle sur l'infrastructure du SDIS (ou l'accord pour un hébergeur français), et un interlocuteur au service informatique.
3. **Pour le branchement sur les données du SDIS**, plus tard : l'accès en lecture seule à l'export ObSIS ou à une réplique, le nom du délégué à la protection des données et du référent sécurité, et la validation de la voie d'achat.

Rien de tout cela n'est urgent, et rien ne touche GIPSI. On avance par étapes : d'abord la démonstration, déjà en ligne, puis l'installation au SDIS en deux semaines, puis, si et seulement si le SDIS le décide, le branchement en lecture seule.

---

## 7. Annexe : les données publiques déjà intégrées

- Règlement opérationnel 2024 : plan de déploiement par commune (annexe 4), équipages (articles 16 et 20).
- SDACR 2026 (document de travail du 18/06/2026) : disponibilité par centre et par demi-heure (p. 75-77), non-réponses par centre (p. 71), délais moyens (p. 70), objectifs (p. 59), carences et relevages (p. 100-102), contrôles des CPI (CA-2025-71).
- INSEE Filosofi 2021 : population par carreau de 200 m.
- Base Adresse Nationale : 130 687 adresses de la Haute-Saône.
- OpenStreetMap : réseau routier et contraintes physiques (hauteurs, poids, passages à niveau, barrières).
- Géo'DAE, FINESS : défibrillateurs, urgences et SMUR.

Tout est documenté, avec la source et la date de chaque chiffre, sur la page Méthodologie du prototype.
