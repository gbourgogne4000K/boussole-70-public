#!/usr/bin/env python3
"""Construit centres.csv (liste des CIS et CPI du SDACR 2026) et centres_geo.csv (positions).

Usage : python3 -I construire_centres.py <communes70_contours.geojson> <communes70_mairies.geojson>
                                         <fire_station_overpass.json> <dossier_propre>

Sources :
- liste et types : SDACR 2026 p. 25-27 (5 CIP, 23 CI), p. 29-30 (effectifs CIP/CI), p. 51 (CPI, dissous) ;
- zone de couleur : carte p. 50 (lecture visuelle, deux couleurs : est en vert, ouest en orange) ;
- conventions CPI : p. 50 (transcription visuelle) ;
- positions : OpenStreetMap amenity=fire_station (Overpass, ODbL) ; à défaut, mairie de la commune
  (geo.api.gouv.fr, champ `mairie`) ; la commune est celle dont le contour contient le point.
"""
import csv
import json
import re
import sys
import unicodedata
from pathlib import Path

contours_p, mairies_p, osm_p, out_dir = sys.argv[1:5]
OUT = Path(out_dir)


def norm(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    for a in "-'’()/":
        s = s.replace(a, " ")
    return " ".join(s.split())


# ------------------------------------------------------------------ communes
communes = json.load(open(contours_p, encoding="utf-8"))["features"]
mairies = {f["properties"]["code"]: f["geometry"]["coordinates"]
           for f in json.load(open(mairies_p, encoding="utf-8"))["features"] if f["geometry"]}
par_nom = {norm(f["properties"]["nom"]): f["properties"] for f in communes}


def anneaux(geom):
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    return geom["coordinates"]


def dans(pt, poly):
    """Point dans polygone (anneau extérieur moins trous), lancer de rayon."""
    def ray(r):
        x, y = pt
        ins = False
        for (x1, y1), (x2, y2) in zip(r, r[1:] + r[:1]):
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                ins = not ins
        return ins
    return ray(poly[0]) and not any(ray(h) for h in poly[1:])


def commune_du_point(lon, lat):
    for f in communes:
        if any(dans((lon, lat), p) for p in anneaux(f["geometry"])):
            return f["properties"]
    return None


# ------------------------------------------------------------------ liste des centres
# (nom SDACR, type, commune siège, clé de recherche dans le nom OSM, zone carte p. 50, note)
EST, OUEST = "est (vert)", "ouest (orange)"
CIS = [
    ("Gray", "CIP", "Gray", "secours principal de gray", OUEST),
    ("Héricourt", "CIP", "Héricourt", "principal d hericourt", EST),
    ("Lure", "CIP", "Lure", "principal de lure", EST),
    ("Luxeuil-les-Bains", "CIP", "Luxeuil-les-Bains", "principal de luxeuil", EST),
    ("Vesoul", "CIP", "Vesoul", "principal de vesoul", OUEST),
    ("Autrey-lès-Gray", "CI", "Autrey-lès-Gray", "autrey les gray", OUEST),
    ("Champagney", "CI", "Champagney", "de champagney", EST),
    ("Champlitte", "CI", "Champlitte", "de champlitte", OUEST),
    ("Combeaufontaine", "CI", "Combeaufontaine", "combeaufontaine", OUEST),
    ("Dampierre-sur-Salon", "CI", "Dampierre-sur-Salon", "dampierre sur salon", OUEST),
    ("Faucogney-et-la-Mer", "CI", "Faucogney-et-la-Mer", "de faucogney", EST),
    ("Fougerolles", "CI", "Fougerolles-Saint-Valbert", "de fougerolles", EST),
    ("Fretigney", "CI", "Fretigney-et-Velloreille", "de fretigney", OUEST),
    ("Gy", "CI", "Gy", "secours de gy", OUEST),
    ("Jussey", "CI", "Jussey", "de jussey", OUEST),
    ("Lavoncourt", "CI", "Lavoncourt", "de lavoncourt", OUEST),
    ("Marnay", "CI", "Marnay", "de marnay", OUEST),
    ("Montbozon", "CI", "Montbozon", "de montbozon", OUEST),
    ("Passavant-la-Rochère", "CI", "Passavant-la-Rochère", "passavant", EST),
    ("Port-sur-Saône", "CI", "Port-sur-Saône", "port sur saone", OUEST),
    ("Rioz", "CI", "Rioz", "de rioz", OUEST),
    ("Ronchamp", "CI", "Ronchamp", "de ronchamp", EST),
    ("Saint-Loup-sur-Semouse", "CI", "Saint-Loup-sur-Semouse", "saint loup sur semouse", EST),
    ("Saint-Rémy-en-Comté", "CI", "Saint-Rémy-en-Comté", "saint remy en comte", OUEST),
    ("Scey-sur-Saône", "CI", "Scey-sur-Saône-et-Saint-Albin", "scey sur saone", OUEST),
    ("Servance-Miellin", "CI", "Servance-Miellin", "de servance", EST),
    ("Valay", "CI", "Valay", "de valay", OUEST),
    ("Villersexel", "CI", "Villersexel", "de villersexel", EST),
]
# CPI : (nom SDACR p. 51, commune présumée, clé OSM, dissous ?)
CPI = [
    ("Aillevillers", "Aillevillers-et-Lyaumont", "aillevillers", False),
    ("Amance", "Amance", "d amance", False),
    ("Anchenoncourt", "Anchenoncourt-et-Chazel", "anchenoncourt", True),
    ("Apremont", "Apremont", "d apremont", False),
    ("Auvet", "Auvet-et-la-Chapelotte", "auvet", False),
    ("Aynans (Les)", "Les Aynans", "des aynans", False),
    ("Beaujeu", "Beaujeu-Saint-Vallier-Pierrejux-et-Quitteur", "de beaujeu", False),
    ("Beaumotte Cirey", "", "beaumotte", False),
    ("Borey", "Borey", "de borey", False),
    ("Bucey les Gy", "Bucey-lès-Gy", "bucey les gy", False),
    ("Cemboing", "Cemboing", "cemboing", True),
    ("Cendrecourt", "Cendrecourt", "cendrecourt", True),
    ("Champey", "Champey", "de champey", True),
    ("Chenalot (Le)", "", "chenalot", False),
    ("Chenebier", "Chenebier", "chenebier", False),
    ("Cinq Villages (Les)", "", "5 villages", False),
    ("Cirey Vandelans", "", "cirey vandelans", True),
    ("Clairegoutte", "Clairegoutte", "clairegoutte", False),
    ("Combes (Les)", "", "des combes", False),
    ("Conflans sur Lanterne", "Conflans-sur-Lanterne", "conflans sur lanterne", False),
    ("Corbenay", "Corbenay", "corbenay", False),
    ("Corre", "Corre", "de corre", False),
    ("Cote (La)", "La Côte", None, False),
    ("Dampierre sur Linotte", "Dampierre-sur-Linotte", "dampierre sur linotte", False),
    ("Esprels", "Esprels", "esprels", False),
    ("Etobon Belverne", "Étobon", "etobon", False),
    ("Fallon", "Fallon", "de fallon", False),
    ("Fleurey les Faverney", "Fleurey-lès-Faverney", "fleurey les faverney", False),
    ("Fontaine les Luxeuil", "Fontaine-lès-Luxeuil", "fontaine les luxeuil", False),
    ("Fouvent", "Fouvent-Saint-Andoche", "fouvent", False),
    ("Framont", "Framont", "de famont", False),
    ("Frasne le Château", "Frasne-le-Château", "frasne le chateau", False),
    ("Fresne Saint Mames", "Fresne-Saint-Mamès", "fresne saint mames", False),
    ("Fresse", "Fresse", "de fresse", False),
    ("Froideconche", "Froideconche", "froideconche", False),
    ("Grands Bois (Les)", "", "grands bois", False),
    ("Lanterne (La)", "", "de la lanterne", False),
    ("Loulans Verchamp", "Loulans-Verchamp", "loulans verchamp", False),
    ("Lyoffans", "Lyoffans", "lyoffans", False),
    ("Mailley", "Mailley-et-Chazelot", "de mailley", False),
    ("Melisey", "Melisey", "melisey", False),
    ("Moffans", "Moffans-et-Vacheresse", "moffans", False),
    ("Montureux", "", "de montureux", False),
    ("Nantilly", "Nantilly", "nantilly", False),
    ("Oiselay", "Oiselay-et-Grachaux", "oiselay", False),
    ("Ormoy", "Ormoy", "d ormoy", False),
    ("Pesmes", "Pesmes", "de pesmes", False),
    ("Pin", "Pin", "secours de pin", False),
    ("Plancher Bas", "Plancher-Bas", "plancher bas", False),
    ("Plancher les Mines", "Plancher-les-Mines", "plancher les mines", False),
    ("Polaincourt", "Polaincourt-et-Clairefontaine", "polaincourt", False),
    ("Raddon Breuchotte", "", "raddon", False),
    ("Rive de l'Ognon (La)", "", "rive de l ognon", False),
    ("Saulnot", "Saulnot", "de saulnot", False),
    ("Saulx", "Saulx", "de saulx", False),
    ("Senoncourt", "Senoncourt", "senoncourt", True),
    ("Seveux", "", "de seveux", False),
    ("Soing", "", "de soing", False),
    ("Traves", "Traves", "de traves", False),
    ("Vars Ecuelle", "", "vars ecuelle", False),
    ("Vauconcourt", "Vauconcourt-Nervezain", "de vauconcourt", False),
    ("Vauvillers", "Vauvillers", "vauvillers", False),
    ("Velesmes", "", "velesmes", False),
    ("Vellexon", "", "vellexon", False),
    ("Villers sur Saulnot", "Villers-sur-Saulnot", "villers sur saulnot", False),
    ("Voray sur l'Ognon", "Voray-sur-l'Ognon", "voray sur l ognon", False),
]
CONV = {}
with open(OUT / "cpi_conventions_2025_2026.csv", encoding="utf-8") as f:
    for r in csv.DictReader(f):
        CONV[norm(r["cpi"])] = r["date_signature_convention"]
CONV_ALIAS = {"la rive de l ognon": "rive de l ognon la", "le chenalot": "chenalot le",
              "les aynans": "aynans les", "la lanterne": "lanterne la", "la cote": "cote la"}


def conv_date(nom):
    n = norm(nom)
    for k, v in CONV.items():
        if norm(CONV_ALIAS.get(k, k)) == n or k == n:
            return v
    return ""


# ------------------------------------------------------------------ OSM
osm = []
for e in json.load(open(osm_p, encoding="utf-8"))["elements"]:
    t = e.get("tags", {})
    lat = e.get("lat") or e["center"]["lat"]
    lon = e.get("lon") or e["center"]["lon"]
    osm.append({"id": f"{e['type']}/{e['id']}", "lat": lat, "lon": lon, "name": t.get("name", ""),
                "n": norm(t.get("name", "")), "operator": t.get("operator", ""),
                "type_fr": t.get("fire_station:type:FR", "")})
utilises = set()


def chercher_osm(cle, commune_nom):
    if cle:
        c = [o for o in osm if re.search(r"\b" + re.escape(cle) + r"\b", o["n"])]
        if c:
            return c
    if commune_nom:  # sans nom OSM : station située dans le contour de la commune
        props = par_nom.get(norm(commune_nom))
        if props:
            f = next(f for f in communes if f["properties"]["code"] == props["code"])
            return [o for o in osm if any(dans((o["lon"], o["lat"]), p) for p in anneaux(f["geometry"]))]
    return []


# Rattachement CPI -> CI/CIP publié sur sdis70.fr (si extrait avant, voir extraire_sdis70_site.py).
RATT = []
_r = OUT / "cpi_rattachement_sdis70_site.csv"
if _r.exists():
    with open(_r, encoding="utf-8") as f:
        RATT = [(norm(re.sub(r"\((LES|LE|LA)\)", "", r["cpi"])), r["centre_de_rattachement"]) for r in csv.DictReader(f)]


def rattachement(nom, commune):
    k = norm(re.sub(r"\((Les|Le|La)\)", "", nom))
    # Libellés différents sur sdis70.fr : « MOTEY » (Seveux-Motey), « OYRIERES-VARS-ECUELLE ».
    k = {"seveux": "motey", "vars ecuelle": "oyrieres vars ecuelle"}.get(k, k)
    kc = norm(commune) if commune else ""
    for s, ci in RATT:
        if s == k or s == kc or s.startswith(k.split()[0] + " ") or s == k.split()[0] or (kc and kc.startswith(s)):
            return ci.title()
    return ""


lignes_c, lignes_g = [], []
tous = [(n, t, c, k, z, False) for n, t, c, k, z in CIS] + [(n, "CPI", c, k, "", d) for n, c, k, d in CPI]
for nom, typ, commune, cle, zone, dissous in tous:
    cand = chercher_osm(cle, commune)
    note = []
    if len(cand) > 1:
        note.append(f"{len(cand)} objets OSM candidats ({', '.join(o['id'] for o in cand)}), premier retenu")
    if cand:
        o = cand[0]
        utilises.update(x["id"] for x in cand)
        props = commune_du_point(o["lon"], o["lat"])
        lat, lon, qual, osm_id, osm_nom = o["lat"], o["lon"], "osm", o["id"], o["name"]
        if commune and props and norm(props["nom"]) != norm(commune):
            note.append(f"commune présumée {commune} mais point OSM dans {props['nom']}")
        if o["operator"] and o["operator"] != "SDIS 70":
            note.append(f"operator OSM = {o['operator']} (erreur probable)")
    else:
        props = par_nom.get(norm(commune)) if commune else None
        osm_id = osm_nom = ""
        if props and props["code"] in mairies:
            lon, lat = mairies[props["code"]]
            qual = "mairie de la commune"
        else:
            lat = lon = ""
            qual = "manuel (à positionner)"
    code = props["code"] if props else ""
    cnom = props["nom"] if props else commune
    statut = "dissous entre 2020 et 2026 (SDACR p. 51)" if dissous else "actif"
    if dissous and osm_id:
        note.append("toujours présent dans OSM")
    pages = {"CIP": "25, 27, 29, 37", "CI": "25, 27, 30"}.get(typ, "51, 53")
    amb = "oui (SDACR p. 60 et 99)" if nom in ("Melisey", "Plancher les Mines") else ""
    pres = par_nom.get(norm(commune)) if commune else None
    c_nom, c_code = (pres["nom"], pres["code"]) if pres else (cnom, code)
    lignes_c.append([nom, typ, statut, c_nom, c_code, zone, nom if typ == "CIP" else "",
                     rattachement(nom, commune) if typ == "CPI" and not dissous else "",
                     conv_date(nom) if typ == "CPI" else "", amb, pages])
    lignes_g.append([nom, typ, statut, cnom, code, lat if lat == "" else round(lat, 6),
                     lon if lon == "" else round(lon, 6), qual, osm_id, osm_nom, "; ".join(note)])

with open(OUT / "centres.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["centre", "type", "statut", "commune", "code_insee", "zone_carte_p50",
                "secteur_cip", "centre_rattachement_cpi_sdis70fr", "date_convention_cpi", "ambulance_vsav_cpi", "pages_source"])
    w.writerows(lignes_c)
with open(OUT / "centres_geo.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["centre", "type", "statut", "commune", "code_insee", "lat", "lon", "qualite_position",
                "osm_id", "osm_nom", "note"])
    w.writerows(lignes_g)

# Stations OSM situées dans le 70 et non rapprochées (à vérifier à la main).
reste = []
for o in osm:
    if o["id"] in utilises:
        continue
    p = commune_du_point(o["lon"], o["lat"])
    if p:
        reste.append([o["id"], o["name"], o["operator"], o["type_fr"], round(o["lat"], 6), round(o["lon"], 6), p["nom"], p["code"]])
with open(OUT / "osm_casernes_70_non_rapprochees.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["osm_id", "osm_nom", "operator", "fire_station_type_fr", "lat", "lon", "commune", "code_insee"])
    w.writerows(reste)
print(len(lignes_c), "centres ;", sum(1 for l in lignes_g if l[7] == "osm"), "positions OSM ;",
      len(reste), "stations OSM du 70 non rapprochées")
for l in lignes_g:
    if l[7] != "osm" or l[10]:
        print(" ", l[0], "|", l[3], "|", l[7], "|", l[10])
