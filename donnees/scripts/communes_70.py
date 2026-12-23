#!/usr/bin/env python3
"""Table des communes du 70 (code, nom, population, surface, mairie, EPCI) depuis geo.api.gouv.fr.

Usage : python3 -I communes_70.py <communes70_contours.geojson> <communes70_mairies.geojson> <sortie.csv>
"""
import csv, json, sys

cont = json.load(open(sys.argv[1], encoding="utf-8"))["features"]
mair = {f["properties"]["code"]: f["geometry"]["coordinates"] for f in json.load(open(sys.argv[2], encoding="utf-8"))["features"]}
with open(sys.argv[3], "w", newline="", encoding="utf-8") as f:
    w = csv.writer(f)
    w.writerow(["code_insee", "nom", "population", "surface_ha", "densite_hab_km2", "codes_postaux", "code_epci", "mairie_lat", "mairie_lon"])
    for c in sorted(cont, key=lambda x: x["properties"]["code"]):
        p = c["properties"]; lon, lat = mair.get(p["code"], ("", ""))
        dens = round(p["population"] / (p["surface"] / 100), 2) if p.get("surface") else ""
        w.writerow([p["code"], p["nom"], p.get("population", ""), p.get("surface", ""), dens,
                    " ".join(p.get("codesPostaux", [])), p.get("codeEpci", ""), lat, lon])
print(len(cont), "communes")
