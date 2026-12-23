#!/usr/bin/env python3
"""Fiches des 28 centres publiées sur sdis70.fr (affiche_centre.pl?action=Detail&ID=1..28).

Usage : python3 -I extraire_sdis70_site.py <dossier_html> <dossier_sortie> <centres.csv> <communes_70.csv>

Produit :
- sdis70_site_centres.csv : adresse, secteur de 1er appel (population, superficie, nombre de communes),
  nombre de communes défendues en 2e appel, effectifs affichés ;
- cpi_rattachement_sdis70_site.csv : CPI rattachés à chaque CI/CIP (liste de la fiche).
Les noms des personnes (chefs de centre, présidents d'amicale) ne sont PAS extraits.
"""
import csv
import glob
import html
import os
import re
import sys


def texte(p):
    t = open(p, encoding="utf-8", errors="replace").read()
    t = re.sub(r"<script.*?</script>|<style.*?</style>", "", t, flags=re.S)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    return re.sub(r"\s+", " ", t)


def num(s):
    return s.replace(" ", "").replace(" ", "").replace(" ", "").replace(",", ".") if s else ""


import unicodedata


def norm(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\((les|le|la)\)", " ", s)
    for a in "-'’()/":
        s = s.replace(a, " ")
    return " ".join(s.split())


# Noms connus (CPI du SDACR et communes du 70) : sur la fiche, le nom du CPI suit immédiatement
# le nom de famille du président d'amicale du CPI précédent ; on ne garde que le plus long suffixe
# qui correspond à un nom connu, pour ne jamais recopier un nom de personne.
CONNUS = set()
with open(sys.argv[3], encoding="utf-8") as f:
    CONNUS |= {norm(r["centre"]) for r in csv.DictReader(f) if r["type"] == "CPI"}
with open(sys.argv[4], encoding="utf-8") as f:
    CONNUS |= {norm(r["nom"]) for r in csv.DictReader(f)}


def nom_cpi(run):
    toks = run.split()
    for k in range(len(toks), 0, -1):
        cand = " ".join(toks[-k:])
        if norm(cand) in CONNUS:
            return cand, "nom reconnu"
    return toks[-1], "à vérifier (dernier mot seulement)"


lignes, ratt = [], []
for p in sorted(glob.glob(os.path.join(sys.argv[1], "centre_*.html")), key=lambda x: int(re.findall(r"\d+", os.path.basename(x))[0])):
    ident = int(re.findall(r"\d+", os.path.basename(p))[0])
    t = texte(p)
    m = re.match(r"\s*(.+?), (Centre d'Intervention Principal|Centre d'Intervention|Centre de Première Intervention)", t)
    nom, typ = (m.group(1).strip(), m.group(2)) if m else ("", "")
    adr = re.search(r"CPI rattachés " + re.escape(typ) + r" (.+?) (\d{5}) ([A-ZÉÈÂ' -]+?) [\w.-]+@sdis70\.fr", t) if typ else None
    sect = re.search(r"secteur de 1 ?er appel compte une population de ([\d   ]+) habitants?, couvre une superficie de ([\d  ,.]+) km² et regroupe (\d+) communes?", t)
    deux = re.search(r"défend également (\d+) communes? en 2 ?ème appel", t)
    pop_c = re.search(r"la commune de .+? compte ([\d   ]+) habitants", t)
    eff = re.search(r"Effectifs professionnels Officiers (\d+) S/s officiers (\d+) Caporaux (\d+) Sapeurs (\d+) Effectifs volontaires Officiers (\d+) S/s officiers (\d+) Caporaux (\d+) Sapeurs (\d+)", t)
    interv = re.search(r"Interventions effectuées 2023 2024 2025 .*? Total (\d+) (\d+) (\d+)", t)
    lignes.append([ident, nom, typ,
                   adr.group(1) if adr else "", adr.group(2) if adr else "", adr.group(3) if adr else "",
                   num(pop_c.group(1)) if pop_c else "",
                   num(sect.group(1)) if sect else "", num(sect.group(2)) if sect else "", sect.group(3) if sect else "",
                   deux.group(1) if deux else "",
                   *(eff.groups() if eff else [""] * 8),
                   " / ".join(interv.groups()) if interv else "",
                   f"http://www.sdis70.fr/cgi-local/affiche_centre.pl?action=Detail&ID={ident}"])
    i = t.find("CPI rattachés", t.find("Nombre d'engagements"))
    if i > 0:
        bloc = t[i + len("CPI rattachés"): t.find("Recommander à un ami", i)]
        for c in re.findall(r"((?:[A-ZÉÈÂÔÎÛ'’()-]{2,}\s?)+)\s+Chef de centre", bloc):
            cpi, qual = nom_cpi(c.strip())
            ratt.append([cpi, nom, typ, ident, qual])

os.makedirs(sys.argv[2], exist_ok=True)
with open(os.path.join(sys.argv[2], "sdis70_site_centres.csv"), "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["id_site", "centre", "type", "adresse", "code_postal", "ville", "population_commune_affichee",
                "population_secteur_1er_appel", "superficie_secteur_km2", "communes_1er_appel", "communes_2e_appel",
                "spp_officiers", "spp_sous_officiers", "spp_caporaux", "spp_sapeurs",
                "spv_officiers", "spv_sous_officiers", "spv_caporaux", "spv_sapeurs",
                "interventions_total_2023_2024_2025_affichees", "url"])
    w.writerows(lignes)
with open(os.path.join(sys.argv[2], "cpi_rattachement_sdis70_site.csv"), "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["cpi", "centre_de_rattachement", "type_centre", "id_site", "controle_nom"])
    w.writerows(ratt)
print(len(lignes), "centres ;", len(ratt), "CPI rattachés")
