// Carte des CPI de la vue SDIS (module 8). Chargée à la demande : un maire ne télécharge jamais MapLibre.
// Même réglage que la carte de couverture (web/carte/main.ts) : worker empaqueté par Vite, fond OpenFreeMap.
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// Le worker de MapLibre 6 est un module séparé : Vite doit l'empaqueter avec ses dépendances
// (« ?worker&url »), sinon la version de production échoue avec « Worker failed to load ».
import urlWorker from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
maplibregl.setWorkerUrl(urlWorker);

const FOND = "https://tiles.openfreemap.org/styles/positron"; // mode démo ; fond embarqué en mode SDIS (phase 4)

export interface PointCpi {
  id: string;
  nom: string;
  lon: number;
  lat: number;
  couleur: string; // clé : vert, orange, rouge, non-controle, non-publie
}

// Couleurs des pastilles : lues dans cpi.css (variables), pour suivre le thème clair ou sombre.
function couleurs(): Record<string, string> {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string) => s.getPropertyValue(n).trim();
  return { vert: v("--ctrl-vert"), orange: v("--ctrl-orange"), rouge: v("--ctrl-rouge"), "non-controle": v("--ctrl-gris"), "non-publie": v("--ctrl-vide") };
}

/** Dessine les CPI dans `conteneur`. Rend une fonction qui détruit la carte (à appeler avant de quitter l'écran). */
export function afficherCarte(conteneur: HTMLElement, points: PointCpi[], surClic: (id: string) => void): () => void {
  const c = couleurs();
  const map = new maplibregl.Map({ container: conteneur, style: FOND, center: [6.1, 47.64], zoom: 7.8, attributionControl: { compact: true } });
  if (import.meta.env.DEV) (window as any).__carteCpi = map; // pour les tests automatiques
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
  if (points.length) {
    const lons = points.map((p) => p.lon), lats = points.map((p) => p.lat);
    map.fitBounds([[Math.min(...lons) - 0.05, Math.min(...lats) - 0.05], [Math.max(...lons) + 0.05, Math.max(...lats) + 0.05]],
      { padding: 24, duration: 0, maxZoom: 10.5 });
  }
  map.once("load", () => {
    map.addSource("cpi", {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: points.map((p) => ({ type: "Feature", geometry: { type: "Point", coordinates: [p.lon, p.lat] }, properties: { id: p.id, nom: p.nom, couleur: p.couleur } })),
      },
    });
    map.addLayer({
      id: "cpi", type: "circle", source: "cpi",
      paint: {
        "circle-radius": 7,
        "circle-color": ["match", ["get", "couleur"], "vert", c.vert, "orange", c.orange, "rouge", c.rouge, "non-controle", c["non-controle"], "#ffffff"],
        "circle-stroke-color": "#333333",
        "circle-stroke-width": 1.2,
      },
    });
    map.addLayer({
      id: "cpi-nom", type: "symbol", source: "cpi", minzoom: 9,
      layout: { "text-field": ["get", "nom"], "text-size": 11, "text-offset": [0, 1.2], "text-anchor": "top", "text-font": ["Noto Sans Regular"] },
      paint: { "text-color": "#222222", "text-halo-color": "#ffffff", "text-halo-width": 1.2 },
    });
    map.on("click", "cpi", (e) => {
      const id = e.features?.[0]?.properties?.id;
      if (id) surClic(String(id));
    });
    map.on("mouseenter", "cpi", () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", "cpi", () => (map.getCanvas().style.cursor = ""));
  });
  // Le conteneur peut changer de taille après la création (feuille de style de MapLibre chargée à la demande,
  // rotation du téléphone) : la carte suit, sinon elle ne remplit qu'un coin.
  const suivi = new ResizeObserver(() => map.resize());
  suivi.observe(conteneur);
  map.once("load", () => map.resize());
  return () => {
    suivi.disconnect();
    map.remove();
  };
}
