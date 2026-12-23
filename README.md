# Boussole 70

Trois outils d'aide à la décision pour un service d'incendie et de secours, construits **uniquement avec des données publiques** de la Haute-Saône.

**[Essayer la démonstration](https://boussole-70.netlify.app/)** · [Plan de mise en œuvre (PDF)](docs/Plan-de-mise-en-oeuvre-Boussole-70.pdf) · [Démarche](docs/DEMARCHE.md) · [Documentation technique](docs/technique/)

> [!IMPORTANT]
> Prototype indépendant. Le SDIS 70 ne l'a ni commandé ni validé. Il n'est branché sur aucun système du SDIS et ne sert jamais à alerter ou à engager des secours. **En cas d'urgence, appelez le 18 ou le 112.**

![Carte de couverture : chance qu'un premier engin arrive en moins de 15 minutes](docs/images/02-carte-couverture.png)

## Les trois outils

### 1. La carte de couverture

En combien de temps les secours arrivent-ils, selon le lieu, l'heure et la disponibilité des volontaires ? Le calcul couvre 13 389 carreaux habités de 200 m et 96 créneaux d'une demi-heure (semaine et week-end).

- **Couverture** : la chance qu'un premier engin arrive en moins de 10, 15 ou 20 minutes.
- **Scénarios** : fermer, renforcer, fusionner ou créer un centre, et voir combien d'habitants y gagnent ou y perdent.
- **Tache d'huile** : des départs simultanés qui avancent sur les routes.
- **Intervention** : un départ rejoué minute par minute, de l'appel à l'arrivée.

![Une intervention rejouée minute par minute, avec les engins sur leur trajet](docs/images/03-carte-intervention.png)

### 2. Les indicateurs par centre

Délais, départs incomplets, non-réponses, disponibilité, ruptures prévues à 7 jours. Les séries publiées par le SDIS sont marquées « Officiel ». Tout le reste vient d'un **jeu simulé**, signalé en rouge : il montre les écrans et ne décrit la réalité d'aucun centre.

![Tableau de bord des indicateurs, avec le bandeau « données simulées »](docs/images/04-indicateurs-tableau.png)

### 3. Le guichet des CPI

Un espace par centre de première intervention pour le maire, le chef de corps et le SDIS : contrôles, équipement, personnel, finances et journal des consultations. Les pompiers, les finances et les inventaires affichés sont **fictifs**.

![Tableau de bord d'un CPI, vu par le maire](docs/images/06-cpi-tableau.png)

![Vue d'ensemble des 59 CPI](docs/images/07-cpi-vue-sdis.png)

## Peut-on s'y fier ?

Le modèle est comparé aux chiffres publiés par le SDIS, y compris quand il s'en écarte.

| Chiffre comparé | Publié | Modèle |
|---|---|---|
| Délai moyen, secours à personne | 12,09 min | 13,07 min |
| Délai moyen, incendie | 17,08 min | 15,16 min |
| Incendie et secours à personne en moins de 20 min (*) | 89,68 % | 89,86 % |

(*) Ce chiffre a servi à régler le modèle : il ne prouve rien.

Principales limites : les vitesses sur route ne sont pas calées sur des trajets réels, la disponibilité des CPI est une hypothèse, et l'incendie est le point faible du modèle. Le détail est dans la [méthodologie](https://boussole-70.netlify.app/methode/).

## Installer

Il faut Node.js 22 ou plus. Les données calculées, trop lourdes pour le dépôt, sont dans la [version publiée](https://github.com/gbourgogne4000K/boussole-70-public/releases/latest).

```bash
git clone https://github.com/gbourgogne4000K/boussole-70-public.git
cd boussole-70-public
npm ci
curl -LO https://github.com/gbourgogne4000K/boussole-70-public/releases/latest/download/donnees-web.tar.gz
mkdir -p web/public/donnees && tar xzf donnees-web.tar.gz -C web/public/donnees
npm run dev        # http://localhost:5170/accueil/
```

`npm run build` produit un site statique dans `dist/web`, à poser sur n'importe quel serveur web.

Pour les calculs et les tests complets (Python 3.14) :

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
npm run verifier   # types, tests, puis comparaison aux chiffres publiés
```

La comparaison finale demande d'avoir relancé les calculs de `calcul/`. Les commandes sont en tête de chaque script.

## Organisation

| Dossier | Contenu |
|---|---|
| `web/` | Les écrans (TypeScript, Vite, MapLibre) |
| `calcul/` | Le modèle et les indicateurs (Python) |
| `ingestion/` | Les contrôles d'une extraction au format ObSIS |
| `donnees/` | Les tableaux tirés des documents publics, et leurs scripts |
| `analyses/` | Les secteurs de premier appel, comparés au plan officiel |
| `docs/` | Le plan, la démarche et la documentation technique |

## Mise en œuvre dans un SDIS

Le [plan de mise en œuvre](docs/PLAN-DE-MISE-EN-OEUVRE.md) décrit l'architecture proposée, la lecture seule sur une copie des données et un calendrier d'environ deux semaines.

**Ce dépôt est une démonstration statique.** Le guichet des CPI montre les droits d'accès sans rien protéger : la base de données, le serveur et les vrais comptes restent à construire. N'y mettez jamais de données réelles.

## Sources

- SDIS 70 : projet de SDACR 2026-2031 (document de travail du 18/06/2026), règlement opérationnel 2024 et délibérations, publiés sur [sdis70.fr](https://www.sdis70.fr). Les documents d'origine ne sont pas recopiés ici.
- INSEE (Filosofi 2021), Base Adresse Nationale, FINESS, Géo'DAE, DGSCGC.
- Routes et casernes : © les contributeurs d'[OpenStreetMap](https://www.openstreetmap.org/copyright), licence ODbL.
- Fond de carte : OpenFreeMap, © OpenMapTiles.

## Licence

Code sous [EUPL 1.2](LICENSE). Les données gardent la licence de leur source ; celles tirées d'OpenStreetMap restent sous ODbL.

Une erreur, une question ? [Ouvrez un ticket](https://github.com/gbourgogne4000K/boussole-70-public/issues).
