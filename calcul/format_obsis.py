"""Format pivot des données d'alerte : le dictionnaire ObSIS de la DGSCGC, réduit à ce dont les
indicateurs ont besoin.

Ce fichier est la seule description du format. Trois programmes la lisent :
  - calcul/jeu_simule_obsis.py  écrit un jeu SIMULÉ dans ce format ;
  - ingestion/                  contrôle une extraction (simulée ou réelle) avant de l'accepter ;
  - calcul/indicateurs.py       calcule les indicateurs depuis l'extraction acceptée.
Le jour où le SDIS fournit son extraction ObSIS, seul un éventuel renommage de colonnes est à écrire
(un « adaptateur ») : ni les contrôles, ni les calculs, ni les écrans ne changent.

Règles de la convention ObSIS reprises telles quelles :
  - aucune donnée nominative, aucun champ de texte libre ;
  - identifiants pseudonymisés (empreintes), le sel restant au SDIS ;
  - lieu ramené à la commune (code INSEE), jamais d'adresse ni de coordonnées.

Une extraction est un dossier qui contient un fichier CSV (UTF-8, séparateur virgule) par table,
plus `manifeste.json` (origine, période, date d'extraction, nature : « simule » ou « reel »).
Horodatages : « AAAA-MM-JJ HH:MM:SS », heure légale de Paris ; vide = l'événement n'a pas eu lieu.
"""

# Version du format : à augmenter à chaque changement de colonnes (le contrôle de schéma la vérifie).
VERSION_FORMAT = "obsis-boussole-1"

# Types de colonnes, vérifiés par l'import :
#   empreinte  : identifiant pseudonymisé, 16 à 64 caractères hexadécimaux minuscules ;
#   horodatage : « AAAA-MM-JJ HH:MM:SS » ;
#   entier     : nombre entier positif ou nul ;
#   code       : valeur d'une nomenclature (liste fermée) ;
#   insee      : code commune sur 5 caractères ;
#   on         : « O » ou « N ».
# Le suffixe « ? » veut dire que la case peut être vide.
TABLES = {
    "appels": {
        "id_appel": "empreinte",
        "id_intervention": "empreinte?",   # vide : appel sans suite (renseignement, erreur)
        "source_sga": "code:source_sga",
        "faisceau": "code:faisceau",
        "primo_appel": "on",
        "date_arrivee": "horodatage",       # arrivée de l'appel sur le réseau
        "date_presentation": "horodatage",  # présentation à un opérateur du CTA
        "date_decroche": "horodatage?",     # 1er décroché d'un opérateur (vide : appel perdu)
        "date_premiere_alerte": "horodatage?",
        "date_raccroche": "horodatage?",
    },
    "interventions": {
        "id_intervention": "empreinte",
        "source_sga": "code:source_sga",
        "commune_insee": "insee",           # lieu ramené à la commune : jamais d'adresse
        "centre_premier_appel": "code:centre",
        "nature_sdis": "code:nature",
        "nature_dg": "code:nature_dg",
        "indicateur_carence": "on",
        "date_premier_appel": "horodatage",
        "date_premiere_alerte": "horodatage",
        "date_premier_engin_sur_lieux": "horodatage?",
        "date_fin": "horodatage",
    },
    "engins_engages": {
        "id_engin_engage": "empreinte",
        "id_intervention": "empreinte",
        "source_sga": "code:source_sga",
        "centre": "code:centre",
        "type_engin": "code:type_engin",
        "date_alerte": "horodatage",
        "date_depart": "horodatage?",       # vide : l'engin alerté n'est pas parti (départ non assuré)
        "date_sur_lieux": "horodatage?",
        "date_depart_lieux": "horodatage?",
        "date_arrivee_ch": "horodatage?",   # arrivée au centre hospitalier (transport)
        "date_depart_ch": "horodatage?",
        "date_retour_dispo": "horodatage?",
        "date_fin": "horodatage",
        "effectif_depart": "entier",        # 0 si l'engin n'est pas parti
    },
    "agents_engages": {
        "id_agent": "empreinte",            # pseudonymisé ; stable dans le temps
        "id_engin_engage": "empreinte",
        "source_sga": "code:source_sga",
        "centre": "code:centre",
        "statut": "code:statut",
        "grade": "code:grade",
        "fonction": "code:fonction",
        "date_alerte": "horodatage",
        "date_depart": "horodatage?",
        "date_fin": "horodatage",
    },
    "plannings": {
        "id_agent": "empreinte",
        "source_sga": "code:source_sga",
        "centre": "code:centre",
        "statut": "code:statut",
        "grade": "code:grade",
        "type_disponibilite": "code:type_disponibilite",
        "date_debut": "horodatage",
        "date_fin": "horodatage",
    },
}

# Nomenclatures livrées avec l'extraction (un CSV chacune, préfixe « nomenclature_ »).
NOMENCLATURES = {
    "centres": ["code_centre", "nom", "type", "zone", "code_insee"],
    "natures": ["code_nature", "libelle", "nature_dg", "relevage"],
    "types_engins": ["code_type", "libelle", "armement_reglementaire", "armement_minimal"],
}

# Listes fermées qui ne dépendent pas du SDIS.
CODES_FIXES = {
    "source_sga": {"gipsi", "nexsis", "simulation"},
    "faisceau": {"18", "112", "15", "autre"},
    "nature_dg": {"SSUAP", "INC", "AVP", "OD", "RTN"},
    "statut": {"SPV", "SPP"},
    "grade": {"HDR", "SOFF", "OFF"},          # strates du SDACR (hommes du rang, sous-officiers, officiers)
    "fonction": {"CA", "COND", "EQ"},         # chef d'agrès, conducteur, équipier
    "type_disponibilite": {"GARDE", "ASTREINTE"},
    "type_centre": {"CIP", "CI", "CPI", "HORS70"},
}

FORMAT_HORODATAGE = "%Y-%m-%d %H:%M:%S"

# Noms de colonnes qui trahissent une donnée nominative ou un texte libre : jamais acceptés,
# même si le schéma venait à les prévoir par erreur.
COLONNES_INTERDITES = (
    "nom", "prenom", "prénom", "telephone", "téléphone", "tel", "mail", "courriel", "adresse", "voie",
    "rue", "commentaire", "observation", "observations", "remarque", "texte", "libre", "bilan", "motif_libre",
    "matricule", "naissance", "x", "y", "lat", "lon", "latitude", "longitude", "gps",
)
