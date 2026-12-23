"""Import « tout ou rien » d'une extraction ObSIS.

Organisation du dossier de base (par défaut calcul/sortie/base/, ignoré par git) :
  base/courante/      la dernière extraction acceptée : c'est elle que lit calcul/indicateurs.py
  base/precedente/    l'extraction d'avant (retour arrière possible d'un renommage)
  base/rapports/      un rapport JSON par tentative d'import, conservé 13 mois

Le rapport est écrit AVANT les contrôles et le calcul (statut « en_cours »), puis complété. Ainsi une
tentative interrompue (panne, extraction illisible) laisse quand même une trace.
"""
import hashlib
import json
import shutil
from datetime import datetime, timedelta
from pathlib import Path

from .controles import RACINE, lire_extraction, tous_les_controles
from .verdict import BLOQUANT, REFUSE, verdict

BASE_DEFAUT = RACINE / "calcul" / "sortie" / "base"
CONSERVATION_RAPPORTS = timedelta(days=13 * 31)   # 13 mois


def communes_connues():
    """Référentiel public des communes : les 536 communes de Haute-Saône (geo.api.gouv.fr)."""
    import csv
    with open(RACINE / "donnees" / "propre" / "communes_70.csv", newline="", encoding="utf-8") as f:
        return {l["code_insee"] for l in csv.DictReader(f)}


def empreintes_fichiers(dossier):
    """SHA-256 de chaque fichier de l'extraction : prouve plus tard ce qui a été importé."""
    res = {}
    for f in sorted(Path(dossier).iterdir()):
        if f.is_file():
            h = hashlib.sha256()
            with open(f, "rb") as fh:
                for bloc in iter(lambda: fh.read(1 << 20), b""):
                    h.update(bloc)
            res[f.name] = h.hexdigest()
    return res


def ecrire_rapport(chemin, rapport):
    tmp = chemin.with_suffix(".tmp")
    tmp.write_text(json.dumps(rapport, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(chemin)


def purger_rapports(dossier_rapports, maintenant):
    """Retire les rapports de plus de 13 mois (durée de conservation)."""
    for f in Path(dossier_rapports).glob("rapport_*.json"):
        try:
            date = datetime.strptime(f.stem[len("rapport_"):len("rapport_") + 15], "%Y%m%d-%H%M%S")
        except ValueError:
            continue
        if maintenant - date > CONSERVATION_RAPPORTS:
            f.unlink()


def installer(source, base):
    """Remplace base/courante par une copie de `source`, d'un seul coup : on copie d'abord dans un
    dossier temporaire, puis deux renommages. Si la copie échoue, base/courante n'a pas bougé."""
    base = Path(base)
    tmp = base / ".installation"
    if tmp.exists():
        shutil.rmtree(tmp)
    shutil.copytree(source, tmp)
    courante, precedente = base / "courante", base / "precedente"
    if courante.exists():
        if precedente.exists():
            shutil.rmtree(precedente)
        courante.rename(precedente)
    tmp.rename(courante)


def importer(source, base=BASE_DEFAUT, maintenant=None):
    """Importe l'extraction du dossier `source`. Renvoie le rapport (dictionnaire).
    Un refus ne touche à rien : base/courante garde l'extraction précédente."""
    maintenant = maintenant or datetime.now()
    source, base = Path(source), Path(base)
    rapports = base / "rapports"
    rapports.mkdir(parents=True, exist_ok=True)
    chemin = rapports / f"rapport_{maintenant.strftime('%Y%m%d-%H%M%S')}_{maintenant.microsecond:06d}.json"

    # 1. Le rapport existe avant tout contrôle et tout calcul.
    rapport = {"statut": "en_cours", "debut": maintenant.isoformat(timespec="seconds"), "source": str(source),
               "empreintes": empreintes_fichiers(source) if source.is_dir() else {}, "constats": [], "verdict": None}
    ecrire_rapport(chemin, rapport)

    # 2. Contrôles, 3. verdict par la seule fonction verdict().
    lu = lire_extraction(source) if source.is_dir() else {"tables": {}, "nomenclatures": {}, "manifeste": None,
                                                          "manquants": ["dossier introuvable"]}
    rapport["manifeste"] = lu["manifeste"]
    rapport["constats"] = tous_les_controles(lu, communes_connues())
    rapport["verdict"] = verdict(rapport["constats"])
    rapport["bloquants"] = sum(c["gravite"] == BLOQUANT for c in rapport["constats"])
    rapport["attentions"] = sum(c["gravite"] == "attention" for c in rapport["constats"])

    # 4. Tout ou rien.
    if rapport["verdict"] == REFUSE:
        rapport["statut"] = "refuse"
        rapport["consequence"] = "Rien n'a été remplacé : les indicateurs gardent l'extraction précédente."
    else:
        installer(source, base)
        rapport["statut"] = "installe"
        rapport["consequence"] = "L'extraction remplace la précédente ; les indicateurs peuvent être recalculés."
    rapport["fin"] = datetime.now().isoformat(timespec="seconds")
    ecrire_rapport(chemin, rapport)
    # Le dernier rapport est recopié à côté de la base courante : le calcul des indicateurs le lit
    # pour afficher la fraîcheur et le résultat du dernier import.
    ecrire_rapport(base / "dernier_rapport.json", {**rapport, "fichier": chemin.name})
    purger_rapports(rapports, maintenant)
    return rapport
