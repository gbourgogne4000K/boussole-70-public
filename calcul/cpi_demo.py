"""Données de démonstration du guichet des CPI (outil 3).

RÉEL ET PUBLIC (avec sa source) :
  - nom, commune, position et centre de rattachement des 59 CPI actifs (sdis70.fr, SDACR 2026 p. 51-53, OSM) ;
  - date de signature de la convention et résultat du contrôle 2025 publié (CA-2025-71 du 08/12/2025, p. 3) ;
  - nombre de pompiers volontaires par CPI en 2026 (SDACR 2026 p. 51) ;
  - population de la commune siège (INSEE), taux des vacations (arrêté du 17/11/2025),
    règle de minoration de la contribution (CA-2025-53).
FICTIF (tout le reste) : identités des pompiers (« Pompier 01 »), grades, engagements, aptitudes,
manœuvres, contrôles détaillés, plan d'action, équipement, finances, interventions, documents.

Aucune donnée interdite n'est produite : ni dossier médical, ni motif d'inaptitude
ou d'arrêt, ni disponibilité individuelle en temps réel, ni victime. Le test tests/cpi-droits.test.ts
vérifie qu'aucune clé de ce genre n'apparaît dans les fichiers.

Graine fixe : deux exécutions donnent exactement les mêmes fichiers (date de référence figée au 14/10/2026).

Sortie : web/public/donnees/cpi/ (fichiers générés, jamais édités à la main, pas dans git)
  - index.json    : liste publique des CPI (ce que tout le monde peut voir) ;
  - synthese.json : indicateurs par CPI pour la vue SDIS (fictifs, réservés au SDIS) ;
  - <id>.json     : le dossier complet d'un CPI.

Usage : .venv/bin/python calcul/cpi_demo.py
"""
import json
import random
import re
import unicodedata
import zlib
from datetime import date, timedelta

from commun import PROPRE, RACINE, lire_csv, normaliser

SORTIE_WEB = RACINE / "web" / "public" / "donnees" / "cpi"
DATE_REF = date(2026, 10, 14)  # « aujourd'hui » de la démonstration : les échéances se calculent depuis ce jour
GRAINE = 70

# Minimums de la convention SDIS 70 (CA-2025-71) : pompiers à mobiliser par mission.
MINIMUMS = {"SAP": 2, "INC": 3, "AVP": 4}

# Taux horaires des vacations jusqu'au 31/10/2026 (arrêté du 17/11/2025, JO du 28/11/2025).
TAUX = {"officier": 13.11, "sous-officier": 10.55, "caporal": 9.35, "sapeur": 8.71}
CATEGORIE = {"Sapeur": "sapeur", "Caporal": "caporal", "Caporal-chef": "caporal", "Sergent": "sous-officier",
             "Adjudant": "sous-officier", "Lieutenant": "officier"}

# Accents absents du tableau du SDACR : on rétablit l'orthographe des communes.
ACCENTS = {"Cote (La)": "La Côte", "Etobon Belverne": "Étobon-Belverne", "Fresne Saint Mames": "Fresne-Saint-Mamès",
           "Melisey": "Mélisey", "Rive de l'Ognon (La)": "La Rive de l'Ognon"}

# Noms du tableau de contrôle (CA-2025-71) qui ne se rapprochent pas tout seuls.
ALIAS_CONTROLE = {"fresnesstmames": "fresnesaintmames", "etobon": "etobonbelverne",
                  "lescinqvillagesciters": "lescinqvillages", "lescombesraze": "lescombes"}

SOURCE_CONTROLE = "CA-2025-71 du 08/12/2025, p. 3 (sdis70.fr)"
SOURCE_LISTE = "sdis70.fr et SDACR 2026 p. 51-53"
SOURCE_EFFECTIF = "SDACR 2026 p. 51 (pompiers volontaires du CPI en 2026)"


def nom_affiche(nom):
    """« Aynans (Les) » devient « Les Aynans » ; accents rétablis."""
    if nom in ACCENTS:
        return ACCENTS[nom]
    m = re.match(r"^(.*) \((Les|La|Le)\)$", nom)
    return f"{m.group(2)} {m.group(1)}" if m else nom


def identifiant(nom):
    s = unicodedata.normalize("NFKD", nom).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def iso(d):
    return d.isoformat()


def plus_jours(d, n):
    return d + timedelta(days=n)


def charger_cpi():
    """Les 59 CPI actifs, avec leurs données publiques."""
    centres = lire_csv(PROPRE / "centres.csv")
    geo = {c["centre"]: c for c in lire_csv(PROPRE / "centres_geo.csv")}
    effectifs = {normaliser(e["centre"]): e for e in lire_csv(PROPRE / "effectifs_spv_par_centre_2020_2026.csv")}
    communes = {c["code_insee"]: c for c in lire_csv(PROPRE / "communes_70.csv")}
    controles = {}
    for c in lire_csv(PROPRE / "cpi_controle_2025.csv"):
        cle = normaliser(c["cpi_document"])
        controles[ALIAS_CONTROLE.get(cle, cle)] = c
    materiel = {}
    for m in lire_csv(PROPRE / "materiel_connu_par_centre.csv"):
        if m["type"] == "CPI":
            materiel.setdefault(normaliser(m["centre"]), []).append(m)
    # Centres de rattachement : rapprochés des noms officiels des centres du corps départemental.
    officiels = [c["centre"] for c in centres if c["type"] in ("CIP", "CI")]

    def centre_officiel(nom):
        cle = normaliser(nom)
        for o in officiels:
            if normaliser(o) == cle:
                return o
        for o in officiels:
            if normaliser(o).startswith(cle):
                return o
        raise ValueError(f"centre de rattachement inconnu : {nom}")

    liste = []
    for c in centres:
        if c["type"] != "CPI" or c["statut"] != "actif" or not c["centre_rattachement_cpi_sdis70fr"]:
            continue  # Vauvillers : dissous en 2026, sans rattachement publié
        nom = nom_affiche(c["centre"])
        cle_nom = normaliser(nom)
        ctrl = controles.pop(cle_nom, None) or controles.pop(normaliser(c["centre"]), None)
        eff = effectifs[normaliser(c["centre"])]
        g = geo[c["centre"]]
        liste.append({
            "id": identifiant(nom),
            "nom": nom,
            "commune": c["commune"],
            "insee": c["code_insee"],
            "population": int(communes[c["code_insee"]]["population"]),
            "lat": float(g["lat"]), "lon": float(g["lon"]),
            "rattachement": centre_officiel(c["centre_rattachement_cpi_sdis70fr"]),
            "convention": c["date_convention_cpi"] or None,
            "controle_2025": None if ctrl is None else {
                "couleur": ctrl["conformite"],
                "convention": ctrl["convention"] or None,
                "observation": ctrl["observation"] or None,
                "numero": int(ctrl["num"]),
                "source": SOURCE_CONTROLE,
            },
            "effectif": int(eff["spv_2026"]),
            "materiel_public": [{"materiel": m["materiel"], "statut": m["statut"], "source": m["source"]}
                                for m in materiel.get(normaliser(c["centre"]), [])],
        })
    if controles:
        raise ValueError(f"contrôles 2025 non rapprochés d'un CPI : {sorted(controles)}")
    if len(liste) != 59:
        raise ValueError(f"59 CPI attendus, {len(liste)} trouvés")
    return sorted(liste, key=lambda x: normaliser(x["nom"]))


# ---------------------------------------------------------------- génération fictive d'un CPI

THEMES_FMPA = ["Secours à personne : bilan et DAE", "Incendie : établissement de tuyaux", "Accident de la route : balisage",
               "Port de l'appareil respiratoire", "Lot de sauvetage et échelle", "Conduite de l'engin", "Opérations diverses : épuisement"]
CONSTATS = {
    "EPI": {"vert": ["Dotation complète et en bon état."],
            "orange": ["Deux vestes d'intervention usées à remplacer.", "Casques : une jugulaire à changer."],
            "rouge": ["Plusieurs tenues de feu hors d'usage."]},
    "Engins": {"vert": ["Inventaire complet, engin en règle avec le code de la route."],
               "orange": ["Engin en surcharge : allègement nécessaire.", "Rangement de la cellule à revoir."],
               "rouge": ["Engin incendie ne permettant pas un engagement en sécurité."]},
    "Casernement": {"vert": ["Remise propre, vestiaire séparé possible."],
                    "orange": ["Pas de vestiaire séparé femmes et hommes."],
                    "rouge": ["Remise trop petite pour l'engin."]},
}
INVENTAIRE = [
    ("Secours à personne", "Défibrillateur (DAE)", 1), ("Secours à personne", "Bouteille d'oxygène 5 l", 2),
    ("Secours à personne", "Aspirateur de mucosités", 1), ("Secours à personne", "Jeu de colliers cervicaux", 1),
    ("Secours à personne", "Garrot", 2), ("Incendie", "Appareil respiratoire isolant (ARI)", 2),
    ("Incendie", "Tuyau de 45 mm (20 m)", 6), ("Incendie", "Lance à débit variable", 2),
    ("Accident de la route", "Cône de balisage", 6), ("Accident de la route", "Triflash", 1),
    ("Opérations diverses", "Lot de sauvetage", 1), ("Opérations diverses", "Échelle à coulisse", 1),
]
PEREMPTIONS = [("Électrodes du défibrillateur", "Secours à personne"), ("Pansements compressifs", "Secours à personne"),
               ("Couvertures de survie", "Secours à personne"), ("Bouteille d'oxygène (épreuve)", "Secours à personne"),
               ("Garrot tourniquet", "Secours à personne"), ("Émulseur (bidon de 20 l)", "Incendie")]
VEHICULES = [("VTU", "Véhicule tous usages"), ("VPI", "Véhicule de première intervention"),
             ("CCFL", "Camion-citerne feux de forêts léger"), ("VL", "Véhicule léger")]


def generer(cpi):
    """Le dossier fictif d'un CPI. Une graine par CPI : ajouter un CPI ne change pas les autres."""
    r = random.Random(GRAINE * 100003 + zlib.crc32(cpi["id"].encode()))
    n = cpi["effectif"]

    # --- Personnel. Jamais de donnée médicale : la conclusion d'aptitude et sa date, rien d'autre.
    pompiers = []
    for k in range(n):
        if k == 0:
            grade = r.choice(["Lieutenant", "Adjudant"])
        else:
            grade = r.choices(["Sapeur", "Caporal", "Caporal-chef", "Sergent", "Adjudant"], [45, 25, 12, 12, 6])[0]
        # Engagement de 5 ans (CSI R723-9) : le chef de corps est engagé depuis au moins 2 ans.
        engagement = plus_jours(DATE_REF, -r.randint(730 if k == 0 else 60, 365 * 5 - 20))
        visite = plus_jours(DATE_REF, -r.randint(20, 900))
        # Périodicité simplifiée : visite tous les 2 ans (moins de 2 ans après l'engagement ou plus de 45 ans).
        prochaine = plus_jours(visite, 730)
        conclusion = r.choices(["apte", "à revoir", "inapte"], [88, 8, 4])[0]
        competences = ["SAP"]
        if r.random() < 0.75:
            competences.append("INC")
        if r.random() < 0.55:
            competences.append("AVP")
        if r.random() < 0.45:
            competences.append("Conducteur")
        if k == 0 or (grade in ("Sergent", "Adjudant") and r.random() < 0.7):
            competences.append("Chef d'agrès")
        arret = None
        if r.random() < 0.05:
            # Existence et date de début seulement : jamais le motif.
            arret = {"debut": iso(plus_jours(DATE_REF, -r.randint(10, 120)))}
        pompiers.append({
            "id": f"P{k + 1:02d}", "nom": f"Pompier {k + 1:02d}", "grade": grade, "chef_de_corps": k == 0,
            "engagement": iso(engagement), "fin_engagement": iso(plus_jours(engagement, 5 * 365)),
            "double_engagement": r.random() < 0.2, "competences": competences,
            "aptitude": {"conclusion": conclusion, "visite": iso(visite), "prochaine": iso(prochaine)},
            "fmpa_annee": r.random() < 0.78, "arret": arret,
        })

    manoeuvres = []
    for m in sorted(r.sample(range(1, 10), r.randint(3, 6))):
        jour = date(2026, m, r.randint(1, 26))
        if jour < DATE_REF:
            manoeuvres.append({"date": iso(jour), "theme": r.choice(THEMES_FMPA), "presents": r.randint(3, max(3, n - 1))})

    arretes = []
    for p in r.sample(pompiers, min(3, n)):
        jour = plus_jours(DATE_REF, -r.randint(15, 200))
        arretes.append({"type": "engagement" if r.random() < 0.6 else "avancement de grade", "pompier": p["nom"],
                        "date": iso(jour), "envoye_sdis": iso(plus_jours(jour, r.randint(3, 40))) if r.random() < 0.6 else None})
    for p in pompiers:
        if p["arret"] and (DATE_REF - date.fromisoformat(p["arret"]["debut"])).days >= 91:
            arretes.append({"type": "suspension (91e jour d'arrêt)", "pompier": p["nom"], "date": None, "envoye_sdis": None})

    # --- Contrôle : couleur publiée (réelle) ; détail par volet, constats et actions fictifs, cohérents avec elle.
    publie = cpi["controle_2025"]
    detail = None
    actions = []
    numero_action = 1

    def action(libelle, responsable, jours, faite=False, preuve=None):
        nonlocal numero_action
        actions.append({"id": f"A{numero_action}", "libelle": libelle, "responsable": responsable,
                        "echeance": iso(plus_jours(DATE_REF, jours)), "statut": "faite" if faite else "ouverte", "preuve": preuve})
        numero_action += 1

    if publie and publie["couleur"] in ("vert", "orange", "rouge"):
        couleur = publie["couleur"]
        volets = {"EPI": "vert", "Engins": "vert", "Casernement": "vert"}
        if couleur in ("orange", "rouge"):
            volets["Engins"] = couleur  # les observations publiées portent toutes sur l'engin
            volets["EPI"] = r.choice(["vert", "orange"])
        detail = {
            "date": iso(date(2025, r.randint(3, 9), r.randint(1, 28))),
            "controleurs": "Groupements GSTL et GRHT du SDIS",
            "volets": [{"volet": v, "couleur": c, "constats": CONSTATS[v][c]} for v, c in volets.items()],
        }
        for v, c in volets.items():
            if c == "vert":
                continue
            for constat in CONSTATS[v][c]:
                responsable = "SDIS (GSTL)" if v != "Casernement" else "Commune"
                faite = r.random() < 0.35
                action(f"{v} : {constat.rstrip('.')}", responsable, r.randint(-40, 200), faite, "facture.pdf" if faite else None)
        if publie["observation"]:
            action(f"Suite du contrôle publié : {publie['observation']}", "SDIS (GSTL)", r.randint(30, 240))
    elif publie:
        action("Préparer le premier contrôle du SDIS (inventaire)", "Chef de corps", r.randint(10, 60))
    action("Envoyer l'état des effectifs au 31/12 au SDIS", "Maire", (date(2027, 1, 31) - DATE_REF).days)
    if r.random() < 0.6:
        action("Faire le contrôle annuel de l'échelle", "Chef de corps", r.randint(-20, 80), r.random() < 0.3)
    if r.random() < 0.5:
        action("Réunir le comité consultatif (semestre)", "Maire", r.randint(-10, 120))

    # --- Équipement.
    vehicules = []
    for m in cpi["materiel_public"]:
        if "véhicule" in m["materiel"].lower() or "vsav" in m["materiel"].lower() or "engin" in m["materiel"].lower() or "vl" in m["materiel"].lower():
            vehicules.append({"libelle": m["materiel"][0].upper() + m["materiel"][1:], "proprietaire": "SDIS 70 (prêt)" if "mis" in m["statut"] else "Commune",
                              "statut_public": m["statut"], "source": m["source"],
                              "controle_technique": iso(plus_jours(DATE_REF, r.randint(-30, 700))),
                              "assurance": iso(plus_jours(DATE_REF, r.randint(5, 360)))})
    if not vehicules:
        code, libelle = r.choice(VEHICULES)
        vehicules.append({"libelle": f"{libelle} ({code})", "proprietaire": "Commune", "statut_public": None, "source": None,
                          "controle_technique": iso(plus_jours(DATE_REF, r.randint(-30, 700))),
                          "assurance": iso(plus_jours(DATE_REF, r.randint(5, 360)))})

    epi = []
    for type_epi in ["Veste d'intervention", "Surpantalon", "Casque", "Gants", "Bottes", "Cagoule"]:
        conformes = n - r.choices([0, 1, 2], [70, 22, 8])[0]
        epi.append({"type": type_epi, "dotation": n, "conformes": max(0, conformes),
                    "prochain_controle": iso(plus_jours(DATE_REF, r.randint(-15, 330)))})

    inventaire = [{"mission": mi, "objet": o, "attendu": a, "present": a - (1 if r.random() < 0.1 else 0)} for mi, o, a in INVENTAIRE]
    controles_annuels = [{"objet": o, "dernier": iso(d := plus_jours(DATE_REF, -r.randint(30, 400))), "prochain": iso(plus_jours(d, 365)),
                          "resultat": r.choices(["conforme", "réserve"], [85, 15])[0]}
                         for o in ["Défibrillateur (DAE)", "Appareils respiratoires (2 ARI)", "Échelle", "Détecteur de CO", "Lot de sauvetage"]]
    bips = {"nombre": n - r.randint(0, 2), "pompiers": n}
    peremptions = [{"objet": o, "rayon": rayon, "lot": f"L{r.randint(100, 999)}", "date": iso(plus_jours(DATE_REF, r.randint(-20, 400)))}
                   for o, rayon in PEREMPTIONS]

    # --- Finances (année en cours). Montants fictifs, sauf taux des vacations et règle de minoration.
    periodes = ["janvier-février 2026", "mars-avril 2026", "mai-juin 2026", "juillet-août 2026", "septembre-octobre 2026"]
    vacations = []
    for per in periodes:
        lignes = []
        for p in pompiers:
            heures = r.choices([0, r.randint(1, 6), r.randint(6, 18)], [45, 40, 15])[0]
            if heures:
                taux = TAUX[CATEGORIE[p["grade"]]]
                lignes.append({"pompier": p["nom"], "grade": p["grade"], "heures": heures, "taux": taux, "montant": round(heures * taux, 2)})
        vacations.append({"periode": per, "lignes": lignes, "total": round(sum(l["montant"] for l in lignes), 2)})
    extra = round(sum(v["total"] for v in vacations), 2)
    intra = round(r.uniform(300, 2500), 2)
    assurances = round(r.uniform(400, 1500), 2)
    batiment = round(r.uniform(300, 3000), 2)
    veterance = round(r.choice([0, 0, 1, 2, 3]) * 480.25, 2)
    formation = round(n * r.uniform(150, 400), 2)
    visites = round(n * 0.5 * 120, 2)
    dotations = [{"objet": "Tenues et EPI", "valeur": round(n * r.uniform(180, 420), 2)},
                 {"objet": "Appareils respiratoires (2 ARI)", "valeur": round(2 * 1832.0, 2)},
                 {"objet": "Bips", "valeur": round(bips["nombre"] * 95.0, 2)},
                 {"objet": "Contrôles annuels", "valeur": round(3360 / 34, 2)}]
    for v in vehicules:
        if v["proprietaire"].startswith("SDIS"):
            dotations.append({"objet": f"Prêt : {v['libelle']}", "valeur": round(r.uniform(4000, 15000), 2)})
    nature_total = round(sum(d["valeur"] for d in dotations), 2)
    pop = cpi["population"]
    contribution = round(pop * r.uniform(24, 30), 2)
    minoration = round(pop * 3.0, 2)
    subvention = round(r.choice([0, 0, 0, r.uniform(500, 4000)]), 2)
    finances = {
        "annee": 2026, "au": iso(DATE_REF),
        "lignes": [
            {"ligne": "Ce que la commune paie", "detail": f"Vacations intra-muros {intra:.2f} €, assurances {assurances:.2f} €, bâtiment {batiment:.2f} €",
             "montant": round(intra + assurances + batiment, 2), "nature": "fictif"},
            {"ligne": "Ce que le SDIS paie pour vos pompiers", "detail": f"Vacations extra-muros {extra:.2f} €, vétérance {veterance:.2f} €, formations {formation:.2f} €, visites {visites:.2f} €",
             "montant": round(extra + veterance + formation + visites, 2), "nature": "fictif"},
            {"ligne": "Ce que le SDIS fournit en nature", "detail": "EPI, appareils respiratoires, bips, engins prêtés, contrôles (valeur)",
             "montant": nature_total, "nature": "fictif"},
            {"ligne": "Ce que la commune verse au SDIS", "detail": f"Contribution {contribution:.2f} € moins minoration CPI {minoration:.2f} € (3 € par habitant)",
             "montant": round(contribution - minoration, 2), "nature": "fictif (contribution) et déduit (minoration)"},
            {"ligne": "Subventions reçues", "detail": "DETR, Département, SDIS" if subvention else "Aucune cette année",
             "montant": subvention, "nature": "fictif"},
        ],
        "vacations": vacations,
        "taux_source": "Arrêté du 17/11/2025 (JO du 28/11/2025), taux jusqu'au 31/10/2026",
        "dotations": dotations,
        "minoration": [{"annee": a, "euros_par_habitant": e, "montant": round(pop * e, 2)} for a, e in [(2026, 3), (2027, 2), (2028, 0)]],
        "minoration_source": "CA-2025-53 du 15/10/2025 : 3 € par habitant en 2026, 2 € en 2027, 0 en 2028 ; population INSEE de la commune siège",
    }

    # --- Interventions 2025 : en chiffres seulement, jamais de victime.
    total = r.randint(8, 70)
    natures = {"Secours à personne": 0, "Incendie": 0, "Accident de la route": 0, "Opérations diverses": 0}
    par_mois = [0] * 12
    extra_muros = 0
    for _ in range(total):
        natures[r.choices(list(natures), [70, 10, 8, 12])[0]] += 1
        par_mois[r.randint(0, 11)] += 1
        extra_muros += r.random() < 0.35
    interventions = {"annee": 2025, "total": total, "par_nature": natures, "par_mois": par_mois,
                     "sur_la_commune": total - extra_muros, "hors_commune": extra_muros}

    # --- Documents et instances.
    documents = [
        {"titre": "Convention SDIS 70 / commune", "date": cpi["convention"], "etat": "signée" if cpi["convention"] else "en attente", "nature": "date réelle, document fictif" if cpi["convention"] else "fictif"},
        {"titre": "Règlement intérieur du corps", "date": iso(date(r.randint(2018, 2025), r.randint(1, 12), 1)), "etat": "en vigueur", "nature": "fictif"},
        {"titre": "Procès-verbal du comité consultatif", "date": iso(date(2026, r.randint(1, 6), r.randint(1, 28))), "etat": "affiché", "nature": "fictif"},
        {"titre": "Modèle d'arrêté d'engagement", "date": None, "etat": "modèle du SDIS", "nature": "fictif"},
        {"titre": "Modèle d'arrêté de suspension (91e jour)", "date": None, "etat": "modèle du SDIS", "nature": "fictif"},
        {"titre": "Fiche réflexe : feu de cheminée", "date": None, "etat": "fiche du SDIS", "nature": "fictif"},
        {"titre": "Fiche réflexe : accident de la route", "date": None, "etat": "fiche du SDIS", "nature": "fictif"},
    ]
    comite = [{"date": iso(date(2025, 11, r.randint(1, 28))), "objet": "Avis sur deux engagements"},
              {"date": iso(date(2026, r.randint(3, 6), r.randint(1, 28))), "objet": "Règlement intérieur, avancements"}]

    return {
        "id": cpi["id"], "nom": cpi["nom"], "date_reference": iso(DATE_REF),
        "pompiers": pompiers, "manoeuvres": manoeuvres, "arretes": arretes,
        "controle": {"publie": publie, "detail": detail, "actions": actions},
        "vehicules": vehicules, "epi": epi, "inventaire": inventaire, "controles_annuels": controles_annuels,
        "bips": bips, "peremptions": peremptions, "finances": finances, "interventions": interventions,
        "documents": documents, "comite": comite,
    }


# ---------------------------------------------------------------- indicateurs (même règle que web/cpi/indicateurs.ts)

def indicateurs(d):
    """Indicateurs du tableau de bord. Doit rester identique à web/cpi/indicateurs.ts (vérifié par vitest)."""
    ref = date.fromisoformat(d["date_reference"])
    fin = plus_jours(ref, 90)
    ps = d["pompiers"]
    n = len(ps)
    a_jour = sum(1 for p in ps if date.fromisoformat(p["aptitude"]["prochaine"]) >= ref)
    fmpa = sum(1 for p in ps if p["fmpa_annee"])

    def mobilisable(m):
        return sum(1 for p in ps if p["aptitude"]["conclusion"] == "apte" and p["arret"] is None and m in p["competences"])

    dates = [p["aptitude"]["prochaine"] for p in ps] + [p["fin_engagement"] for p in ps]
    dates += [v["controle_technique"] for v in d["vehicules"]] + [v["assurance"] for v in d["vehicules"]]
    dates += [c["prochain"] for c in d["controles_annuels"]] + [e["prochain_controle"] for e in d["epi"]]
    dates += [a["echeance"] for a in d["controle"]["actions"] if a["statut"] == "ouverte"]
    echeances = sum(1 for x in dates if ref <= date.fromisoformat(x) <= fin)
    retards = sum(1 for x in dates if date.fromisoformat(x) < ref)
    return {
        "effectif": n,
        "a_jour_visite": a_jour, "fmpa": fmpa,
        "mobilisable": {m: mobilisable(m) for m in MINIMUMS},
        "actions_ouvertes": sum(1 for a in d["controle"]["actions"] if a["statut"] == "ouverte"),
        "echeances_90": echeances, "en_retard": retards,
        "peremptions_30": sum(1 for x in d["peremptions"] if date.fromisoformat(x["date"]) <= plus_jours(ref, 30)),
    }


def main():
    SORTIE_WEB.mkdir(parents=True, exist_ok=True)
    liste = charger_cpi()
    synthese = []
    for cpi in liste:
        dossier = generer(cpi)
        (SORTIE_WEB / f"{cpi['id']}.json").write_text(json.dumps(dossier, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        synthese.append({"id": cpi["id"], **indicateurs(dossier)})
    index = {
        "date_reference": iso(DATE_REF),
        "minimums": MINIMUMS,
        "sources": {"liste": SOURCE_LISTE, "controle": SOURCE_CONTROLE, "effectif": SOURCE_EFFECTIF},
        "cpi": [{k: v for k, v in c.items() if k != "materiel_public"} for c in liste],
    }
    (SORTIE_WEB / "index.json").write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (SORTIE_WEB / "synthese.json").write_text(json.dumps({"date_reference": iso(DATE_REF), "nature": "fictif", "cpi": synthese},
                                                         ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    couleurs = {}
    for c in liste:
        k = c["controle_2025"]["couleur"] if c["controle_2025"] else "pas dans la liste publiée"
        couleurs[k] = couleurs.get(k, 0) + 1
    print(f"{len(liste)} CPI écrits dans {SORTIE_WEB.relative_to(RACINE)} ; contrôle 2025 publié : {couleurs}")


if __name__ == "__main__":
    main()
