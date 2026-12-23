# 04 - Guichet des CPI (démonstration)

14/10/2026.

- **Où** : `web/cpi/` (écran), `calcul/cpi_demo.py` (données), `tests/cpi-droits.test.ts` (vitest), `tests/e2e/cpi.mjs` (Playwright).
- **Adresse** : `/cpi/` (ex. https://boussole-70.netlify.app/cpi/ une fois publié).
- **Besoin** : le SDIS trouve les comptes de ses CPI « flous » et constate des vacations versées « sans que le maire ne le voie »
  (CA-2023-40, CA-2025-71). Le guichet montre un accès par personne, des droits par CPI et un journal d'audit, sur un modèle
  éprouvé.

## Ce qui est réel, ce qui est fictif

| Nature | Données | Source affichée |
|---|---|---|
| Réel, public | Nom, commune, position, centre de rattachement des 59 CPI actifs | sdis70.fr, SDACR 2026 p. 51-53, OSM |
| Réel, public | Date de convention ; résultat du contrôle 2025 (34 CPI : 23 vert, 2 orange, 3 rouge, 6 non contrôlés) | CA-2025-71 du 08/12/2025, p. 3 |
| Réel, public | Nombre de pompiers volontaires par CPI en 2026 ; population INSEE ; taux des vacations ; minoration 3 / 2 / 0 € par habitant | SDACR p. 51 ; INSEE ; arrêté du 17/11/2025 ; CA-2025-53 |
| Fictif | Pompiers (« Pompier 01 »), grades, engagements, aptitudes, manœuvres, grille détaillée du contrôle, plan d'action, équipement, finances, interventions, documents | graine fixe, `cpi_demo.py` |

- Chaque chiffre porte une étiquette « publié », « déduit » ou « fictif ». Bandeau permanent en haut de page.
- **Couleurs de contrôle** : la couleur affichée est la couleur publiée, avec sa source. La grille détaillée et les constats restent
  fictifs, mais cohérents avec la couleur publiée (un CPI rouge a un volet « Engins » rouge, comme l'observation publiée).
- Vauvillers (dissous en 2026, sans rattachement publié) n'est pas dans la liste : 59 CPI.
- Date de référence figée au 14/10/2026 : les échéances se calculent depuis ce jour, pour que la démonstration ne vieillisse pas.

## Données interdites

Le générateur ne produit jamais : dossier médical, motif d'inaptitude ou d'arrêt, disponibilité individuelle en temps réel,
adresse ou téléphone, victimes, opinions. L'aptitude se réduit à « apte / inapte / à revoir » et deux dates ; un arrêt à sa date
de début. Un test vitest parcourt toutes les clés de tous les fichiers et échoue si un mot de cette famille apparaît.
« Pompiers mobilisables par mission » compte les pompiers aptes, sans arrêt et formés : c'est une capacité sur le papier, pas la
présence en temps réel.

## Les droits : une seule fonction (`web/cpi/droits.ts`)

| Rôle | Périmètre | Modules | Saisit | Journal |
|---|---|---|---|---|
| Maire | son CPI | les 7, finances comprises | arrêtés envoyés, notification | qui a consulté ses pompiers |
| Chef de corps | son CPI | tous sauf finances | manœuvres, inventaire | non |
| Chef de compagnie | CPI rattachés à son centre | tous sauf finances ; vue SDIS de son secteur | actions du plan | non |
| Direction du SDIS | les 59 | tout ; vue SDIS ; export CA | actions du plan | complet |
| Administrateur technique | aucun CPI | comptes, paramètres | rien | complet |

- `peutLire(identite, ressource, contexte)` et `peutSaisir(...)` décident de tout ; l'écran, le chargement des fichiers
  (`donnees.ts`), les saisies et les exports passent par elles.
- Un refus lève `Refus` **avant** toute requête (le test le prouve avec un faux `fetch` jamais appelé) et s'affiche
  « Introuvable », exactement comme une page inexistante. Le refus est noté au journal.
- Le chef de corps reçoit un dossier dont les finances ont été vidées (`filtrerDossier`).

## Journal d'audit (`web/cpi/journal.ts`)

- Noté : connexion de démonstration, ouverture d'un dossier, consultation d'une fiche de pompier, saisie, export (avec
  l'empreinte SHA-256 du fichier), refus.
- Chaque ligne : n, horodatage, identité, action, cible, CPI, empreinte de la précédente, empreinte de la ligne.
  Texte haché : `JSON.stringify([n, horodatage, qui, qui_libelle, action, cible, cpi, precedente])` (SHA-256, `crypto.subtle`).
  La première ligne a pour précédente 64 zéros.
- `verifierChaine` dit à quelle ligne la chaîne casse. L'écran du journal propose « voir ce qui se passe si une ligne est
  modifiée » : la démonstration se fait sur une copie, le vrai journal n'est pas touché.
- Ajouts mis en file : deux consultations simultanées ne peuvent pas porter la même « précédente ».
- Stockage : `localStorage` protégé par try/catch ; sans stockage (navigation privée), le journal vit en mémoire et l'écran le dit.
- `crypto.subtle` n'existe qu'en contexte sécurisé (https ou localhost) : sur une adresse http du réseau local, le journal
  ne fonctionne pas. Sans objet sur Netlify.

## Ce que la vraie version fera côté serveur

La démonstration est un site statique : **elle ne protège rien**. Les fichiers `donnees/cpi/*.json` sont lisibles par
quiconque tape leur adresse, et le journal peut être effacé en vidant le navigateur. Elle montre le modèle de droits, pas la
sécurité. La vraie version :

1. **Connexion** : comptes nominatifs créés par un administrateur du SDIS ; lien magique par courriel (15 min, usage unique,
   clic de confirmation, même réponse pour une adresse inconnue), puis **code TOTP à 6 chiffres obligatoire pour tous** ;
   10 codes de secours à usage unique ; agents du SDIS par l'annuaire (OpenID Connect) quand il existe.
2. **Sessions** en base sous forme d'empreinte, cookie httpOnly, Secure, SameSite=Strict ; 7 jours pour les maires, 12 h pour
   le SDIS ; révocables.
3. **Droits en trois couches** : le serveur Fastify ne livre le lot web d'une zone qu'à qui y a droit (404 sinon) ; chaque route
   applique la même règle que `droits.ts` ; PostgreSQL applique la sécurité par ligne (RLS) avec l'identité de la session.
   Tests pgTAP : pour chaque rôle, lire un autre CPI échoue ; mêmes essais par Playwright contre le serveur.
4. **Journal** : table `audit.journal` en ajout seul (aucun droit UPDATE ni DELETE, même pour l'application), horodatage du
   serveur, chaînage identique, lecture par la direction et le délégué à la protection des données, vue filtrée pour le maire,
   purge à 12 mois sauf décision contraire de l'AIPD.
5. **Saisies** dans le schéma `cpi`, avec les règles rejouées en base avant écriture.

## Écran

- Page unique, navigation par l'adresse : `#/cpi/<id>/<module>`, `#/sdis`, `#/journal`, `#/admin`. Taper l'adresse d'un autre
  CPI ne contourne rien : la fonction de droits répond « Introuvable ».
- Modules dans l'ordre : tableau de bord, contrôles et plan d'action, équipement (péremptions façon DLC),
  personnel (fiche de pompier en fenêtre maison), finances (fiche en cinq lignes, relevé bimestriel des vacations, dotations,
  minoration jusqu'en 2028), interventions (chiffres seulement), documents et instances, vue SDIS (carte, tableau, export CSV
  pour le conseil d'administration, lien vers la carte de couverture).
- Carte : MapLibre chargé à la demande (un maire ne le télécharge pas), worker empaqueté par `?worker&url` + `setWorkerUrl`,
  fond OpenFreeMap comme la carte.
  - Piège rencontré : la carte ne remplissait qu'un coin de son cadre, car la feuille de style de MapLibre arrive après la création
    de la carte. Parade : `ResizeObserver` sur le cadre, qui appelle `map.resize()`.
- Tableaux : 5 colonnes au plus, texte à gauche, aucun mot coupé (`overflow-wrap: normal`) ; sous 640 px, chaque ligne devient une
  fiche (intitulé de colonne à gauche, valeur à droite).
- Aucune fenêtre du navigateur (alert, confirm, prompt) : `<dialog>` maison, y compris pour les saisies.
- Exports CSV : séparateur `;`, BOM UTF-8 pour Excel, colonnes marquées « publié » ou « fictif », empreinte SHA-256 affichée et
  notée au journal.

## Commandes

- Données : `.venv/bin/python calcul/cpi_demo.py` (sortie `web/public/donnees/cpi/`, non versionnée ; deux exécutions donnent
  les mêmes fichiers).
- Tests : `npm test` (36 tests dans `tests/cpi-droits.test.ts`, dont la cohérence des indicateurs Python et navigateur sur les 59 CPI).
- Écran : serveur lancé, puis `node tests/e2e/cpi.mjs [adresse]` (par défaut http://localhost:5170/cpi/) : 49 contrôles, ordinateur
  et téléphone 390 px, captures dans `tests/e2e/captures/cpi-*.png`.
