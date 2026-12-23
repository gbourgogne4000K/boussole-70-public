// Écran « Carte de couverture ».
// Lit uniquement des fichiers calculés d'avance (web/public/donnees, voir calcul/exporter_web.py) :
// aucun calcul d'itinéraire pendant la consultation.
import * as maplibregl from "maplibre-gl";
import type { MapGeoJSONFeature } from "maplibre-gl";
// Le worker de MapLibre 6 est un module séparé : Vite doit l'empaqueter avec ses dépendances
// (« ?worker&url »), sinon la version de production échoue avec « Worker failed to load ».
import urlWorker from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
maplibregl.setWorkerUrl(urlWorker);
import { dessinerCourbe, heureDe, pct } from "../shared/courbe";
import type { Resultat } from "../shared/scenario";
import { chargerCandidats, decrire, enregistrer, scenariosEnregistres, simuler, type Modif, type Scenario } from "./scenarios";
import { calculer, regles } from "../shared/scenario";
import { pModifies, type Contexte, type Intervention } from "./departs";
import { adresseProche, chargerDonnees, chercher, CLASSES_TEMPS, libelle, type DonneesTache } from "./tache";
import { depuisSources } from "./routeur";
import * as sim from "./simulation";

const BASE = `${import.meta.env.BASE_URL}donnees/`;
const NB = 96; // créneaux : 48 en semaine puis 48 le week-end
const FOND = "https://tiles.openfreemap.org/styles/positron"; // mode démo ; fond embarqué en mode SDIS (phase 4)

interface Carreaux { lon: number[]; lat: number[]; pop: number[]; p65: number[]; com: number[]; codes: string[] }
interface Centre {
  id: string; nom: string; type: string; lon: number; lat: number; commune?: string;
  dispo?: Record<string, (number | null)[]>;
  non_reponse?: { operations: number; taux: number; source: string };
}
interface Ligne { mission: string; type_jour: string; heure: string; pop_10: string; pop_15: string; pop_20: string; temps_moyen_min: string }

const etat = { mission: "suap", seuil: 15 as number | "delai", jour: "semaine", demiHeure: 28, vue: "actuel" as "actuel" | "scenario" | "ecart" };
// Scénario en cours : la liste des modifications, et son résultat pour la mission affichée.
let scenario: Scenario = { nom: "", modifs: [] };
let resultat: { mission: string; r: Resultat; source: "scenario" | "departs" } | undefined;
let modele: any;
// Plan de déploiement officiel (RO 2024, annexe 4), par code INSEE : index de centres.json ou null.
interface Plan { source: string; communes: Record<string, Record<string, any>> }
let plan: Plan | undefined;
async function chargerPlan(): Promise<Plan> {
  if (!plan) plan = await charger<Plan>("plan.json");
  return plan;
}
const caches: Record<string, Uint8Array> = {};
let carreaux: Carreaux;
let centres: Centre[];
let synthese: Ligne[];
let proches: Record<string, { idx: Uint16Array; temps: Uint16Array }> = {};
let hypotheses: any;
let communesNom: Record<string, string> = {};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const nombre = (v: number, d = 0) => v.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });

async function charger<T>(nom: string): Promise<T> {
  const r = await fetch(BASE + nom);
  if (!r.ok) throw new Error(`${nom} : ${r.status}`);
  return r.json() as Promise<T>;
}

async function couverture(mission: string): Promise<Uint8Array> {
  if (!caches[mission]) {
    const r = await fetch(`${BASE}couverture_${mission}.bin`);
    caches[mission] = new Uint8Array(await r.arrayBuffer());
  }
  return caches[mission];
}

/** Valeur d'un bloc (0 = p10, 1 = p15, 2 = p20, 3 = médiane) pour un créneau et un carreau. */
function lire(bin: Uint8Array, bloc: number, creneau: number, i: number): number {
  const n = carreaux.lon.length;
  return bin[bloc * NB * n + creneau * n + i];
}

const creneau = () => (etat.jour === "semaine" ? 0 : 48) + etat.demiHeure;
// Bloc lu dans le fichier de couverture : p10, p15, p20 ou (vue « Délai ») le délai médian en minutes.
const bloc = () => (etat.seuil === "delai" ? 3 : ({ 10: 0, 15: 1, 20: 2 } as Record<number, number>)[etat.seuil]);
/** Seuil numérique pour les textes et courbes (la vue « Délai » s'appuie sur 15 min). */
const seuilNum = () => (etat.seuil === "delai" ? 15 : etat.seuil);
/** Couleur par tranche de délai (minutes) : bleu avant 20 min, rouge après (classes de la tache d'huile). */
function expressionTemps(): any {
  const e: any[] = ["step", ["coalesce", ["feature-state", "v"], 999], css(CLASSES_TEMPS[0].couleur)];
  CLASSES_TEMPS.slice(1).forEach((c, k) => e.push(CLASSES_TEMPS[k].max, css(c.couleur)));
  return e;
}

// Échelle divergente centrée sur l'objectif du SDACR (85 %) : rouge en dessous, bleu au-dessus.
const CLASSES = [
  { max: 50, couleur: "--div-1", libelle: "< 50" },
  { max: 70, couleur: "--div-2", libelle: "50-70" },
  { max: 85, couleur: "--div-3", libelle: "70-85" },
  { max: 90, couleur: "--div-0", libelle: "85-90" },
  { max: 95, couleur: "--div-4", libelle: "90-95" },
  { max: 99, couleur: "--div-5", libelle: "95-99" },
  { max: 101, couleur: "--div-6", libelle: "≥ 99" },
];
// Écart en points entre le scénario et la situation actuelle : rouge = perte, bleu = gain.
const CLASSES_ECART = [
  { max: -20, couleur: "--div-1", libelle: "≤ -20" },
  { max: -5, couleur: "--div-2", libelle: "-20 à -5" },
  { max: -1, couleur: "--div-3", libelle: "-5 à -1" },
  { max: 1, couleur: "--transparent", libelle: "inchangé" },
  { max: 5, couleur: "--div-4", libelle: "1 à 5" },
  { max: 20, couleur: "--div-5", libelle: "5 à 20" },
  { max: 999, couleur: "--div-6", libelle: "≥ 20" },
];
const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

/** Expression MapLibre : couleur selon la valeur de l'état « v » et les classes données. */
/** Un modèle n'affiche jamais une certitude : 100 % devient « > 99 % » et 0 % « < 1 % ». */
function proba(v: number): string {
  return v >= 100 ? "> 99 %" : v <= 0 ? "< 1 %" : `${v} %`;
}

function expressionCouleur(classes: { max: number; couleur: string }[], plancher: number): any {
  const e: any[] = ["step", ["coalesce", ["feature-state", "v"], -9999], "rgba(0,0,0,0)"];
  classes.forEach((c, k) => e.push(k === 0 ? plancher : classes[k - 1].max, c.couleur === "--transparent" ? "rgba(0,0,0,0)" : css(c.couleur)));
  return e;
}

/** Poids de chaque demi-heure dans l'activité annuelle (même calcul que calcul/verite.py). */
function poidsCreneaux(): number[] {
  const a = hypotheses.activite_par_creneau;
  const w = [];
  for (let s = 0; s < NB; s++) {
    const h = Math.floor((s % 48) / 2);
    const part = h >= 5 && h < 20 ? a.jour_5h_20h / 30 : a.nuit_20h_5h / 18;
    w.push(part * (s < 48 ? a.part_semaine : 1 - a.part_semaine));
  }
  const t = w.reduce((x, y) => x + y, 0);
  return w.map((x) => x / t);
}

function carreauxGeoJSON(): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = carreaux.lon.map((lon, i) => {
    const lat = carreaux.lat[i];
    const dy = 100 / 111320;
    const dx = 100 / (111320 * Math.cos((lat * Math.PI) / 180));
    return {
      type: "Feature", id: i, properties: {},
      geometry: { type: "Polygon", coordinates: [[[lon - dx, lat - dy], [lon + dx, lat - dy], [lon + dx, lat + dy], [lon - dx, lat + dy], [lon - dx, lat - dy]]] },
    };
  });
  return { type: "FeatureCollection", features };
}

function points(liste: { lon: number; lat: number }[], props: (x: any, i: number) => object): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: liste.map((x, i) => ({ type: "Feature", id: i, properties: props(x, i), geometry: { type: "Point", coordinates: [x.lon, x.lat] } })),
  };
}

const map = new maplibregl.Map({ container: "carte", style: FOND, center: [6.1, 47.64], zoom: 8.6, attributionControl: { compact: true } });
// Accès pour les tests automatiques (Playwright), en développement seulement.
if (import.meta.env.DEV) (window as any).__carte = map;
// Promesse créée tout de suite : si le fond de carte se charge avant nos données (connexion lente,
// tablette), l'événement « load » serait déjà passé quand on l'écouterait et aucune couche n'apparaîtrait.
const fondCharge = new Promise<void>((ok) => map.once("load", () => ok()));
// Petit écran : on cadre tout le département au-dessus du panneau replié.
if (window.matchMedia("(max-width: 760px)").matches) {
  map.fitBounds([[5.37, 47.25], [6.83, 48.03]], { padding: { top: 10, bottom: 170, left: 10, right: 10 }, duration: 0 });
}
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");
map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");

async function demarrer() {
  [carreaux, centres, synthese, hypotheses] = await Promise.all([
    charger<Carreaux>("carreaux.json"), charger<Centre[]>("centres.json"), charger<Ligne[]>("synthese.json"), charger("hypotheses.json"),
  ]);
  for (const p of ["vl", "pl"]) {
    const buf = await (await fetch(`${BASE}proches_${p}.bin`)).arrayBuffer();
    const n = carreaux.lon.length * 3;
    proches[p] = { idx: new Uint16Array(buf, 0, n), temps: new Uint16Array(buf, n * 2, n) };
  }
  const meta = await charger<{ calcule_le: string }>("meta.json");
  $("bandeau-nature").textContent = `Modèle sur données publiques · calculé le ${new Date(meta.calcule_le).toLocaleDateString("fr-FR")}`;
  $("nature-menu").textContent = `Modèle sur données publiques, calculé le ${new Date(meta.calcule_le).toLocaleDateString("fr-FR")}.`;

  const sel = $<HTMLSelectElement>("mission");
  for (const [cle, m] of Object.entries<any>(hypotheses.missions)) sel.add(new Option(m.nom, cle));
  sel.value = etat.mission;

  const communes = await charger<GeoJSON.FeatureCollection>("communes.geojson");
  for (const f of communes.features) communesNom[(f.properties as any).code] = (f.properties as any).nom;

  fondCharge.then(async () => {
    map.addSource("carreaux", { type: "geojson", data: carreauxGeoJSON() });
    map.addLayer({ id: "carreaux", type: "fill", source: "carreaux", paint: { "fill-color": expressionCouleur(CLASSES, 0), "fill-opacity": 0.82 } });
    map.addSource("communes", { type: "geojson", data: communes, promoteId: "code" });
    // Téléphone dézoomé : les carreaux de 200 m font un pixel. On colore alors les communes entières
    // (moyenne de leurs carreaux pondérée par la population) ; les carreaux reviennent en zoomant.
    if (window.matchMedia("(max-width: 760px)").matches) {
      map.addLayer({ id: "communes-couleur", type: "fill", source: "communes", maxzoom: 10,
        paint: { "fill-color": expressionCouleur(CLASSES, 0), "fill-opacity": 0.55 } }, "carreaux");
    }
    map.addLayer({ id: "communes", type: "line", source: "communes", paint: { "line-color": "#6b6a65", "line-width": 0.5, "line-opacity": 0.6 } });

    const nos = centres.map((c, i) => ({ ...c, i })).filter((c) => c.type !== "VOISIN");
    const voisins = centres.map((c, i) => ({ ...c, i })).filter((c) => c.type === "VOISIN");
    nos.forEach((c, k) => (idCentre[c.i] = k));
    map.addSource("centres", { type: "geojson", data: points(nos, (c) => ({ i: c.i, nom: c.nom, type: c.type })) });
    map.addSource("voisins", { type: "geojson", data: points(voisins, (c) => ({ i: c.i, nom: c.nom })) });
    map.addLayer({
      id: "centres", type: "circle", source: "centres",
      paint: {
        "circle-radius": ["match", ["get", "type"], "CIP", 7, "CI", 5.5, 4],
        "circle-color": ["match", ["get", "type"], "CIP", "#0b0b0b", "CI", "#52514e", "#ffffff"],
        // Pendant la tache d'huile, un centre dont l'engin est parti s'entoure de rouge.
        "circle-stroke-color": ["case", ["boolean", ["feature-state", "parti"], false], "#d03b3b", "#0b0b0b"],
        "circle-stroke-width": ["case", ["boolean", ["feature-state", "parti"], false], 4, 1.5],
      },
    });
    map.addLayer({
      id: "centres-noms", type: "symbol", source: "centres", minzoom: 9.5,
      layout: { "text-field": ["get", "nom"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-offset": [0, 1.1], "text-anchor": "top" },
      paint: { "text-color": "#0b0b0b", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
    });
    map.addLayer({
      id: "voisins", type: "circle", source: "voisins", layout: { visibility: "none" },
      paint: { "circle-radius": 4, "circle-color": "#ffffff", "circle-stroke-color": "#6b6a65", "circle-stroke-width": 1.5 },
    });
    const dae = await charger<any[]>("dae.json");
    map.addSource("dae", { type: "geojson", data: points(dae, (d) => ({ nom: d.nom })) });
    map.addLayer({ id: "dae", type: "circle", source: "dae", layout: { visibility: "none" },
      paint: { "circle-radius": 3, "circle-color": "#1baf7a", "circle-stroke-color": "#ffffff", "circle-stroke-width": 1 } });
    const urg = await charger<any[]>("urgences.json");
    map.addSource("urgences", { type: "geojson", data: points(urg, (u) => ({ nom: u.nom, m: u.modalites.join(", ") })) });
    map.addLayer({ id: "urgences", type: "circle", source: "urgences", layout: { visibility: "none" },
      paint: { "circle-radius": 7, "circle-color": "#d03b3b", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });

    map.addSource("interventions", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "interventions-liens", type: "line", source: "interventions", filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": "#0b0b0b", "line-width": 2, "line-dasharray": [2, 1.5] } });
    map.addLayer({ id: "interventions", type: "circle", source: "interventions", filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-radius": 11, "circle-color": "#eda100", "circle-stroke-color": "#0b0b0b", "circle-stroke-width": 2 } });
    map.addLayer({ id: "interventions-num", type: "symbol", source: "interventions", filter: ["==", ["geometry-type"], "Point"],
      layout: { "text-field": ["get", "n"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-allow-overlap": true },
      paint: { "text-color": "#0b0b0b" } });

    brancherCouches();
    await rafraichir();
  });

  map.on("click", (e: maplibregl.MapMouseEvent) => {
    // Lieu choisi sur la carte : on retient l'adresse la plus proche et on lance tout de suite.
    if (placementSim) { choisirAdresseSim(e.lngLat.lng, e.lngLat.lat).then(() => lancerSimulation()); return; }
    if (tache.actif) { ficheAdresse(e.lngLat.lng, e.lngLat.lat); return; }
    const f = map.queryRenderedFeatures(e.point, { layers: ["centres", "voisins", "urgences", "dae"] })[0]
      ?? map.queryRenderedFeatures(e.point, { layers: ["carreaux"] })[0];
    if (f) ouvrirFiche(f);
  });
  for (const l of ["centres", "voisins", "carreaux"]) {
    map.on("mouseenter", l, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", l, () => (map.getCanvas().style.cursor = ""));
  }
  brancherReglages();
  brancherScenarios();
  brancherSecteurs();
  brancherOnglets();
  brancherChrono();
  brancherTache();
  brancherSimulation();
  dessinerLegende();
}

/** Secteurs de premier appel, officiels (RO 2024) ou déduits (calcul/secteurs.py) : contours épais et nom du centre. */
async function brancherSecteurs() {
  let type = "officiel";
  const afficher = async () => {
    const voir = $<HTMLInputElement>("couche-secteurs").checked;
    $("type-secteurs").hidden = !voir;
    if (voir) {
      const data = await charger<GeoJSON.FeatureCollection>(`secteurs_${type}.geojson`);
      if (!map.getSource("secteurs")) {
        map.addSource("secteurs", { type: "geojson", data });
        map.addLayer({ id: "secteurs", type: "line", source: "secteurs", filter: ["!", ["has", "etiquette"]],
          paint: { "line-color": "#0b0b0b", "line-width": 2.2 } }, "centres");
        map.addLayer({ id: "secteurs-noms", type: "symbol", source: "secteurs", filter: ["has", "etiquette"],
          layout: { "text-field": ["get", "nom"], "text-font": ["Noto Sans Bold"], "text-size": 12, "text-allow-overlap": false },
          paint: { "text-color": "#0b0b0b", "text-halo-color": "#ffffff", "text-halo-width": 2 } });
      } else (map.getSource("secteurs") as maplibregl.GeoJSONSource).setData(data);
    }
    for (const l of ["secteurs", "secteurs-noms"]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", voir ? "visible" : "none");
  };
  $("couche-secteurs").addEventListener("change", afficher);
  $("type-secteurs").querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => {
    type = b.dataset.secteur!;
    $("type-secteurs").querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    afficher();
  }));
}

function brancherCouches() {
  const lier = (id: string, couches: string[]) => {
    const c = $<HTMLInputElement>(id);
    const appliquer = () => couches.forEach((l) => map.setLayoutProperty(l, "visibility", c.checked ? "visible" : "none"));
    c.addEventListener("change", appliquer);
    appliquer();
  };
  lier("couche-centres", ["centres", "centres-noms"]);
  lier("couche-voisins", ["voisins"]);
  lier("couche-communes", ["communes"]);
  lier("couche-dae", ["dae"]);
  lier("couche-urgences", ["urgences"]);
}

function brancherReglages() {
  const segments = (id: string, attr: string, appliquer: (v: string) => void, actuel: string) => {
    const boutons = [...$(id).querySelectorAll<HTMLButtonElement>("button")];
    const marquer = (v: string) => boutons.forEach((b) => b.setAttribute("aria-checked", String(b.dataset[attr] === v)));
    boutons.forEach((b) => b.addEventListener("click", () => { marquer(b.dataset[attr]!); appliquer(b.dataset[attr]!); }));
    marquer(actuel);
  };
  segments("seuils", "seuil", (v) => { etat.seuil = v === "delai" ? "delai" : Number(v); rafraichir(); }, String(etat.seuil));
  segments("jours", "jour", (v) => { etat.jour = v; rafraichir(); }, etat.jour);
  $<HTMLSelectElement>("mission").addEventListener("change", (e) => {
    etat.mission = (e.target as HTMLSelectElement).value;
    afficherResultat();
    rafraichir();
  });
  const curseur = $<HTMLInputElement>("heure");
  curseur.value = String(etat.demiHeure);
  curseur.addEventListener("input", () => { etat.demiHeure = Number(curseur.value); rafraichir(); });

  let minuterie: number | undefined;
  $("lecture").addEventListener("click", () => {
    if (minuterie) { clearInterval(minuterie); minuterie = undefined; $("lecture").textContent = "▶"; return; }
    $("lecture").textContent = "❚❚";
    minuterie = window.setInterval(() => {
      etat.demiHeure = (etat.demiHeure + 1) % 48;
      curseur.value = String(etat.demiHeure);
      rafraichir();
    }, 700);
  });
  $("fermer-fiche").addEventListener("click", () => ($("fiche").hidden = true));
  // Anciens liens …/carte/#hypotheses ou #methodologie : renvoyer vers la page de méthodologie.
  if (location.hash === "#hypotheses" || location.hash === "#methodologie") location.href = `../methode/${location.hash === "#hypotheses" ? "#hypotheses" : ""}`;
}

let enCours = 0;
async function rafraichir() {
  const jeton = ++enCours;
  const bin = await couverture(etat.mission);
  if (jeton !== enCours || !map.getSource("carreaux")) return;
  const s = creneau(), b = bloc(), n = carreaux.lon.length;
  const delai = etat.seuil === "delai";
  const scen = resultat && resultat.mission === etat.mission && !delai ? resultat.r : undefined; // le scénario ne calcule pas de délai
  const vue = scen ? etat.vue : "actuel";
  // Valeur affichée : probabilité (%), écart (points), ou délai médian (minutes, 999 = au-delà de 45 min).
  const valeur = (i: number) => {
    const actuel = lire(bin, b, s, i);
    if (delai) return actuel === 255 ? 999 : actuel;
    return vue === "actuel" ? actuel : vue === "scenario" ? scen!.p[b][s * n + i] : scen!.p[b][s * n + i] - actuel;
  };
  for (let i = 0; i < n; i++) map.setFeatureState({ source: "carreaux", id: i }, { v: valeur(i) });
  const couleur = delai ? expressionTemps() : vue === "ecart" ? expressionCouleur(CLASSES_ECART, -9998) : expressionCouleur(CLASSES, 0);
  map.setPaintProperty("carreaux", "fill-color", couleur);
  if (map.getLayer("communes-couleur")) {
    // Moyenne par commune, pondérée par la population des carreaux.
    const somme = new Float64Array(carreaux.codes.length), poids = new Float64Array(carreaux.codes.length);
    for (let i = 0; i < n; i++) {
      const v = delai ? Math.min(valeur(i), 46) : valeur(i); // délai : « au-delà de 45 min » compte pour 46
      somme[carreaux.com[i]] += v * carreaux.pop[i]; poids[carreaux.com[i]] += carreaux.pop[i];
    }
    carreaux.codes.forEach((code, k) => { if (poids[k] > 0) map.setFeatureState({ source: "communes", id: code }, { v: somme[k] / poids[k] }); });
    map.setPaintProperty("communes-couleur", "fill-color", couleur);
  }
  dessinerLegende(vue === "ecart", delai);
  $("heure-affichee").textContent = heureDe(etat.demiHeure);
  $("courbe-jour").hidden = delai;
  if (delai) {
    // Part de la population par tranche de délai médian.
    const tr = [0, 0, 0, 0];
    let tot = 0;
    for (let i = 0; i < n; i++) {
      const v = valeur(i), p = carreaux.pop[i];
      tot += p; tr[v <= 10 ? 0 : v <= 15 ? 1 : v <= 20 ? 2 : 3] += p;
    }
    const nomM = hypotheses.missions[etat.mission].nom.split(" (")[0].toLowerCase();
    $("phrase").innerHTML = `${etat.jour === "semaine" ? "En semaine" : "Le week-end"} à ${heureDe(etat.demiHeure)} (${nomM}), délai probable du premier engin
      après l'alerte (une chance sur deux d'arriver avant) : <strong>${pct((100 * tr[0]) / tot)}</strong> de la population en moins de 10 min,
      <strong>${pct((100 * tr[1]) / tot)}</strong> entre 10 et 15, <strong>${pct((100 * tr[2]) / tot)}</strong> entre 15 et 20,
      <strong>${pct((100 * tr[3]) / tot)}</strong> au-delà de 20 min.`;
    if (ficheOuverte) ouvrirFiche(ficheOuverte);
    return;
  }

  const lignes = synthese.filter((l) => l.mission === etat.mission);
  const champ = `pop_${seuilNum()}` as keyof Ligne;
  const ici = lignes.find((l) => l.type_jour === etat.jour && l.heure === heureDe(etat.demiHeure))!;
  const valeurs = lignes.filter((l) => l.type_jour === etat.jour).map((l) => Number(l[champ]));
  const pire = Math.min(...valeurs), meilleur = Math.max(...valeurs);
  const nomMission = hypotheses.missions[etat.mission].nom.split(" (")[0].toLowerCase();
  $("phrase").innerHTML = `${scen ? "Situation actuelle : " : ""}${etat.jour === "semaine" ? "en semaine" : "le week-end"} à ${heureDe(etat.demiHeure)}, `.replace(/^en/, "En").replace(/^le/, "Le") +
    `<strong>${pct(Number(ici[champ]))}</strong> de la population a un premier engin en moins de ${seuilNum()} minutes ` +
    `(${nomMission}). Sur la journée : de ${pct(pire)} à ${pct(meilleur)}. ` +
    `Temps moyen d'arrivée : ${nombre(Number(ici.temps_moyen_min), 1)} min.`;
  const serie = (jour: string) => lignes.filter((l) => l.type_jour === jour).map((l) => Number(l[champ]));
  const toutes = [...serie("semaine"), ...serie("week-end")];
  // Avec un scénario calculé : « Actuel » contre « Scénario » pour le type de jour choisi.
  const cleP = (`p${seuilNum()}`) as "p10" | "p15" | "p20";
  const decal = etat.jour === "semaine" ? 0 : 48;
  const courbes = scen
    ? [{ nom: "Actuel", valeurs: serie(etat.jour), couleur: "var(--serie-1)" },
      { nom: "Scénario", valeurs: scen.pop.slice(decal, decal + 48).map((x) => x[cleP]), couleur: "var(--serie-2)" }]
    : [{ nom: "Semaine", valeurs: serie("semaine"), couleur: "var(--serie-1)" },
      { nom: "Week-end", valeurs: serie("week-end"), couleur: "var(--serie-2)" }];
  if (scen) toutes.push(...scen.pop.map((x) => x[cleP]));
  dessinerCourbe($("courbe-jour"), courbes, { repere: etat.demiHeure, titre: `Part de la population avec un premier engin en moins de ${seuilNum()} min, heure par heure`,
    yMin: Math.max(0, Math.floor((Math.min(...toutes) - 5) / 10) * 10), 
    source: "Calcul Boussole : disponibilité des centres (SDACR 2026 p. 75-77), routes OpenStreetMap, population INSEE. Le trait vertical marque l'heure choisie." });
  if (ficheOuverte) ouvrirFiche(ficheOuverte);
}

function dessinerLegende(ecart = false, delai = false) {
  $("titre-legende").textContent = delai ? "Délai probable du premier engin après l'alerte (minutes)"
    : ecart ? "Écart avec la situation actuelle (points de probabilité)" : `Chance qu'un premier engin arrive en moins de ${seuilNum()} min (%)`;
  $("legende").style.gridTemplateColumns = delai ? "repeat(6, 1fr)" : "";
  $("legende").innerHTML = (delai ? CLASSES_TEMPS : ecart ? CLASSES_ECART : CLASSES).map((c) => c.couleur === "--transparent"
    ? `<div><span style="border:1px solid var(--bordure)"></span>${c.libelle}</div>`
    : `<div><span style="background:var(${c.couleur})"></span>${c.libelle}</div>`).join("");
}

// ---------- Scénarios ----------
const nomCentre = (i: number) => centres[i]?.nom ?? "?";

function options(liste: { v: string; t: string }[]): string {
  return liste.map((o) => `<option value="${o.v}">${o.t}</option>`).join("");
}

function champsAction() {
  const a = $<HTMLSelectElement>("action").value;
  const nos = centres.map((c, i) => ({ c, i })).filter((x) => x.c.type !== "VOISIN").sort((x, y) => x.c.nom.localeCompare(y.c.nom, "fr"));
  const tous = options(nos.map((x) => ({ v: String(x.i), t: `${x.c.nom} (${x.c.type})` })));
  const ci = options(nos.filter((x) => x.c.type !== "CPI").map((x) => ({ v: String(x.i), t: x.c.nom })));
  const cpi = options(nos.filter((x) => x.c.type === "CPI").map((x) => ({ v: String(x.i), t: x.c.nom })));
  const heures = options(Array.from({ length: 49 }, (_, k) => ({ v: String(k), t: heureDe(k % 48).replace(/^00:00$/, k === 48 ? "24:00" : "00:00") })));
  const communes = options(Object.entries(communesNom).sort((x, y) => x[1].localeCompare(y[1], "fr")).map(([c, n]) => ({ v: c, t: n })));
  const z = $("action-champs");
  if (a === "fermer") z.innerHTML = `<label for="f-centre">Centre</label><select id="f-centre">${tous}</select>`;
  if (a === "renforcer") z.innerHTML = `<label for="f-centre">Centre</label><select id="f-centre">${tous}</select>
    <label for="f-jours">Jours</label><select id="f-jours"><option value="semaine">En semaine</option><option value="week-end">Le week-end</option><option value="tous">Tous les jours</option></select>
    <div class="ligne"><label for="f-de">De</label><select id="f-de">${heures}</select><label for="f-a">à</label><select id="f-a">${heures}</select></div>
    <label for="f-p">Probabilité de pouvoir armer l'engin (%)</label><input id="f-p" type="number" min="0" max="100" value="95" />`;
  if (a === "ajouter") z.innerHTML = `<label for="f-commune">Commune (le centre est placé à la mairie)</label><select id="f-commune">${communes}</select>
    <label for="f-comme">Avec la disponibilité de</label><select id="f-comme">${ci}</select>`;
  if (a === "fusionner") z.innerHTML = `<label for="f-garde">CPI gardé</label><select id="f-garde">${cpi}</select>
    <label for="f-ferme">CPI fermé et réuni au premier</label><select id="f-ferme">${cpi}</select>`;
  if (a === "renforcer") { $<HTMLSelectElement>("f-de").value = "16"; $<HTMLSelectElement>("f-a").value = "36"; }
}

function lireAction(): Modif | undefined {
  const a = $<HTMLSelectElement>("action").value;
  const val = (id: string) => ($(id) as HTMLSelectElement | HTMLInputElement).value;
  if (a === "fermer") return { type: "fermer", centre: Number(val("f-centre")) };
  if (a === "renforcer") {
    const de = Number(val("f-de")), aa = Number(val("f-a"));
    if (aa <= de) return undefined;
    return { type: "renforcer", centre: Number(val("f-centre")), jours: val("f-jours") as any, de, a: aa, p: Math.min(100, Math.max(0, Number(val("f-p")))) / 100 };
  }
  if (a === "ajouter") return { type: "ajouter", commune: val("f-commune"), nomCommune: communesNom[val("f-commune")], comme: Number(val("f-comme")) };
  if (a === "fusionner") {
    if (val("f-garde") === val("f-ferme")) return undefined;
    return { type: "fusionner", garde: Number(val("f-garde")), ferme: Number(val("f-ferme")) };
  }
}

function afficherModifs() {
  $("modifs").innerHTML = scenario.modifs.map((m, k) =>
    `<li><span>${decrire(m, nomCentre)}</span><button type="button" data-k="${k}" aria-label="Retirer">×</button></li>`).join("")
    || `<li><span>Aucune modification. Le scénario part de la situation actuelle.</span></li>`;
  $("modifs").querySelectorAll<HTMLButtonElement>("button[data-k]").forEach((b) => b.addEventListener("click", () => {
    scenario.modifs.splice(Number(b.dataset.k), 1);
    resultat = undefined;
    afficherModifs(); afficherResultat(); rafraichir();
  }));
}

async function calculerScenario() {
  if (!scenario.modifs.length) {
    $("resultat-scenario").innerHTML = `<p class="note">Ajoutez d'abord au moins une modification (fermer, renforcer, ajouter ou fusionner un centre).</p>`;
    return;
  }
  if (!modele) modele = await charger("modele.json");
  $("resultat-scenario").innerHTML = `<p class="note">Calcul en cours…</p>`;
  const debut = performance.now();
  const m = hypotheses.missions[etat.mission];
  const r = await simuler(BASE, modele, etat.mission, Float64Array.from(carreaux.pop), scenario, m.effectif_cpi ?? m.effectif);
  resultat = { mission: etat.mission, r, source: "scenario" };
  etat.vue = "ecart";
  marquerVue();
  afficherResultat(performance.now() - debut);
  rafraichir();
}

function afficherResultat(duree?: number) {
  $("choix-vue").hidden = !resultat;
  if (resultat?.source === "departs") { $("resultat-scenario").innerHTML = ""; return; }
  if (!resultat || resultat.mission !== etat.mission) {
    $("resultat-scenario").innerHTML = resultat ? `<p class="note">Le scénario a été calculé pour une autre mission : recalculez-le.</p>` : "";
    return;
  }
  const w = poidsCreneaux();
  const lignes = synthese.filter((l) => l.mission === etat.mission);
  const ligne = (seuil: 10 | 15 | 20) => {
    const actuel = lignes.reduce((t, l, s) => t + w[s] * Number(l[`pop_${seuil}` as keyof Ligne]), 0);
    const scen = resultat!.r.pop.reduce((t, x, s) => t + w[s] * x[`p${seuil}` as "p10"], 0);
    const pireA = Math.min(...lignes.map((l) => Number(l[`pop_${seuil}` as keyof Ligne])));
    const pireS = Math.min(...resultat!.r.pop.map((x) => x[`p${seuil}` as "p10"]));
    const d0 = scen - actuel;
    const d = Math.abs(d0) < 0.05 ? 0 : d0; // en dessous de 0,05 point : bruit d'arrondi, affiché « 0,0 »
    return `<tr><td>Moins de ${seuil} min</td><td class="chiffres">${pct(actuel)}</td><td class="chiffres">${pct(scen)}</td>
      <td class="chiffres ${d > 0.05 ? "positif" : d < -0.05 ? "negatif" : ""}">${d >= 0 ? "+" : ""}${nombre(d, 1)}</td>
      <td class="chiffres">${pct(pireA)} → ${pct(pireS)}</td></tr>`;
  };
  const popTot = carreaux.pop.reduce((a, b) => a + b, 0);
  const gain15 = resultat.r.pop.reduce((t, x, s) => t + w[s] * x.p15, 0) - lignes.reduce((t, l, s) => t + w[s] * Number(l.pop_15), 0);
  $("resultat-scenario").innerHTML = `
    <p class="etiquette">${hypotheses.missions[etat.mission].nom}, moyenne sur la semaine pondérée par l'activité</p>
    <table><tr><th></th><th>Actuel</th><th>Scénario</th><th>Écart (pts)</th><th>Pire demi-heure</th></tr>${ligne(10)}${ligne(15)}${ligne(20)}</table>
    <p class="note">${Math.abs(gain15 / 100 * popTot) < 10 ? "Pas de changement notable en moins de 15 minutes." :
      `Soit environ ${nombre(Math.abs(gain15 / 100 * popTot))} habitants ${gain15 >= 0 ? "de plus" : "de moins"} avec un premier engin en moins de 15 minutes, en moyenne.`}
    ${duree ? `Calculé en ${nombre(duree / 1000, 1)} s.` : ""}</p>
    <p class="note"><strong>Ordre de grandeur, pas une prévision.</strong> Le résultat dépend des hypothèses du modèle : délais de départ,
      disponibilité des centres, casernes voisines, pénalité de second appel, vitesses non calées (voir la méthodologie).</p>`;
}

function marquerVue() {
  $("vues").querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.vue === etat.vue)));
}

function brancherScenarios() {
  $("action").addEventListener("change", champsAction);
  champsAction();
  afficherModifs();
  $("ajouter-modif").addEventListener("click", () => {
    const m = lireAction();
    if (!m) return;
    scenario.modifs.push(m);
    resultat = undefined;
    afficherModifs(); afficherResultat(); rafraichir();
  });
  $("calculer").addEventListener("click", calculerScenario);
  $("effacer").addEventListener("click", () => {
    scenario = { nom: "", modifs: [] }; resultat = undefined; etat.vue = "actuel";
    afficherModifs(); afficherResultat(); rafraichir();
  });
  $("vues").querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => {
    etat.vue = b.dataset.vue as any; marquerVue(); rafraichir();
  }));
  const remplirListe = () => {
    $<HTMLSelectElement>("charger").innerHTML = `<option value="">Choisir…</option>` +
      scenariosEnregistres().map((x, k) => `<option value="${k}">${x.nom}</option>`).join("");
  };
  remplirListe();
  $("enregistrer").addEventListener("click", () => {
    const nom = $<HTMLInputElement>("nom-scenario").value.trim();
    if (!nom) { $<HTMLInputElement>("nom-scenario").focus(); return; }
    scenario.nom = nom;
    enregistrer(structuredClone(scenario));
    remplirListe();
  });
  $("charger").addEventListener("change", (e) => {
    const k = (e.target as HTMLSelectElement).value;
    if (k === "") return;
    scenario = structuredClone(scenariosEnregistres()[Number(k)]);
    $<HTMLInputElement>("nom-scenario").value = scenario.nom;
    resultat = undefined;
    afficherModifs(); afficherResultat(); rafraichir();
  });
  $("imprimer").addEventListener("click", () => window.print());
}

/** Ce que le plan de déploiement officiel prévoit pour la commune, et le premier appelé retenu par le modèle. */
function blocPlan(x: Record<string, any> | undefined, premierModele: number | undefined): string {
  if (!x) return `<p class="note">Plan de déploiement officiel illisible pour cette commune : le premier appelé est le plus rapide des centres.</p>`;
  const nom = (k: string) => (x[k] != null ? centres[x[k]].nom : x.lu?.[k] ? `${x.lu[k]} <span class="source">hors modèle</span>` : "non indiqué");
  const col = hypotheses.missions[etat.mission].plan as string;
  const remplace = x[col] == null || (premierModele !== undefined && premierModele !== x[col]);
  return `<p class="etiquette" style="margin-top:12px">Plan de déploiement officiel (RO 2024)</p>
    <table><tr><td>1er appel secours à personne</td><td>${nom("sap")}</td></tr>
    <tr><td>1er appel incendie</td><td>${nom("feu")}</td></tr>
    <tr><td>1er appel opérations diverses</td><td>${nom("div")}</td></tr>
    <tr><td>2e appel (secours à personne / incendie)</td><td>${nom("sap2")} / ${nom("feu2")}</td></tr>
    <tr><td>CPI conventionné</td><td>${x.cpi != null ? centres[x.cpi].nom : x.lu?.cpi ?? "aucun"}</td></tr></table>
    ${remplace ? `<p class="note">Pour cette mission, le centre du plan n'est pas dans le modèle (autre département, ou plus de 45 min de route) : le premier appelé est le plus rapide des centres.</p>` : ""}`;
}

let ficheOuverte: MapGeoJSONFeature | undefined;
async function ouvrirFiche(f: MapGeoJSONFeature) {
  ficheOuverte = f;
  const zone = $("fiche-contenu");
  const couche = f.layer.id;
  if (couche === "carreaux") {
    const i = Number(f.id);
    const bin = await couverture(etat.mission);
    const s = creneau();
    const profil = hypotheses.missions[etat.mission].profil as "vl" | "pl";
    const med = lire(bin, 3, s, i);
    const liste = [0, 1, 2].map((k) => {
      const c = centres[proches[profil].idx[i * 3 + k]];
      const t = proches[profil].temps[i * 3 + k];
      // Un centre sans disponibilité pour cette mission (ex. CPI sans VSAV pour un secours à personne)
      // n'est pas engagé par le modèle : on le dit, sinon « 1 min de route mais 0 % » paraît absurde.
      const engage = c.type === "VOISIN" || !!c.dispo?.[etat.mission];
      return `<tr><td>${c.nom} <span class="source">${c.type === "VOISIN" ? "voisin" : c.type}${engage ? "" : " · non engagé pour cette mission"}</span></td><td class="chiffres nowrap">${t === 65535 ? "> 60" : nombre(t / 60)} min</td></tr>`;
    }).join("");
    const code = carreaux.codes[carreaux.com[i]];
    if (!modele) modele = await charger("modele.json");
    zone.innerHTML = `<h3>${communesNom[code] ?? "Carreau"}</h3>
      <p class="sous-titre">Carreau de 200 m · ${nombre(carreaux.pop[i], 1)} habitants, dont ${nombre(carreaux.p65[i], 1)} de plus de 65 ans</p>
      <table class="chiffres"><tr><th>${etat.jour === "semaine" ? "Semaine" : "Week-end"} ${heureDe(etat.demiHeure)}</th><th>Probabilité</th></tr>
      <tr><td>Moins de 10 min</td><td>${proba(lire(bin, 0, s, i))}</td></tr>
      <tr><td>Moins de 15 min</td><td>${proba(lire(bin, 1, s, i))}</td></tr>
      <tr><td>Moins de 20 min</td><td>${proba(lire(bin, 2, s, i))}</td></tr>
      <tr><td>Délai médian</td><td>${med === 255 ? "plus de 45 min" : `${med} min`}</td></tr></table>
      <p class="etiquette" style="margin-top:12px">Centres les plus proches (route seule, ${profil === "pl" ? "poids lourd" : "véhicule léger"})</p>
      <table>${liste}</table>
      ${blocPlan((await chargerPlan()).communes[code], modele.missions[etat.mission].premier?.[i])}
      <p class="source">Modèle : temps de route OpenStreetMap, disponibilité SDACR 2026 p. 75-77, délais de départ supposés (voir Méthode).
      Pour un secours à personne, seuls les centres dotés d'un VSAV sont engagés ; un CPI sans VSAV compte dans la mission « premier secours ».</p>`;
  } else if (couche === "centres" || couche === "voisins") {
    const c = centres[(f.properties as any).i];
    if (c.type === "VOISIN") {
      zone.innerHTML = `<h3>${c.nom}</h3><p class="sous-titre">Centre d'un département voisin (OpenStreetMap)</p>
        <p>Pris en compte pour l'entraide, avec une probabilité de disponibilité supposée de ${pct(100 * hypotheses.voisins.probabilite_disponible.valeur, 0)}.</p>`;
    } else {
      const d = c.dispo?.[etat.mission];
      const libType: Record<string, string> = { CIP: "Centre d'intervention principal", CI: "Centre d'intervention", CPI: "Centre de première intervention" };
      const nr = c.non_reponse
        ? `<p>Non-réponse au premier appel (tableau sans année) : <strong>${pct(c.non_reponse.taux)}</strong> des ${nombre(c.non_reponse.operations)} opérations de son secteur. <span class="source">${c.non_reponse.source}</span></p>`
        : "";
      const ctl = (c as any).controle_2025;
      const mat = (c as any).materiel as { materiel: string; statut: string; source: string }[] | undefined;
      const blocCtl = ctl ? `<p>Contrôle 2025 : <strong>${ctl.conformite}</strong>${ctl.observation ? ` · ${ctl.observation}` : ""} · convention ${ctl.convention || "non indiquée"}. <span class="source">${ctl.source}</span></p>`
        : c.type === "CPI" ? `<p class="note">Pas dans le bilan des contrôles 2025 (CA-2025-71).</p>` : "";
      const blocMat = mat ? `<p class="etiquette">Matériel connu (sources publiques)</p><ul class="etapes">${mat.map((m) => `<li>${m.materiel} : ${m.statut} <span class="source">${m.source}</span></li>`).join("")}</ul>` : "";
      zone.innerHTML = `<h3>${c.nom}</h3><p class="sous-titre">${libType[c.type] ?? c.type} · ${c.commune ?? ""}</p>${nr}${blocCtl}${blocMat}
        <p class="etiquette">Probabilité de pouvoir armer l'engin : ${hypotheses.missions[etat.mission].nom}</p>
        <div id="courbe-centre" class="courbe"></div>
        <button type="button" class="bouton-secondaire" id="depart-depuis" data-i="${(f.properties as any).i}">Simuler un départ depuis ce centre</button>
        <p class="source">${c.type === "CPI" ? "CPI : hypothèse de 40 pompiers disponibles par jour dans l'ensemble des CPI (SDACR p. 78), sans détail par CPI ni par heure." : (c.type === "CI" ? "Modèle : forme heure par heure tirée de l'effectif moyen disponible et de la part du temps à zéro (SDACR 2026 p. 75-77), niveau calé sur le taux de non-réponse du centre (p. 71)." : "Modèle : effectif moyen disponible et part du temps à zéro, SDACR 2026 p. 75-77 ; équipe de garde aux heures indiquées p. 40.") + ` Délai de départ retenu à cette heure : ${nombre(delaiParDefaut(Number((f.properties as any).i), etat.mission).min)} min (hypothèse).`}</p>`;
      if (!d) $("courbe-centre").innerHTML = `<p class="note">Ce centre n'est pas engagé par le modèle pour cette mission${c.type === "CPI" ? " (CPI sans VSAV) : choisir la mission « premier secours » pour voir sa disponibilité" : ""}.</p>`;
      if (d) {
        dessinerCourbe($("courbe-centre"), [
          { nom: "Semaine", valeurs: d.slice(0, 48), couleur: "var(--serie-1)" },
          { nom: "Week-end", valeurs: d.slice(48), couleur: "var(--serie-2)" },
        ], { repere: etat.demiHeure, titre: `Chance que ${c.nom} puisse faire partir l'engin, heure par heure` });
      }
    }
  } else if (couche === "urgences") {
    zone.innerHTML = `<h3>${(f.properties as any).nom}</h3><p class="sous-titre">${(f.properties as any).m}</p><p class="source">FINESS</p>`;
  } else if (couche === "dae") {
    zone.innerHTML = `<h3>Défibrillateur</h3><p>${(f.properties as any).nom}</p><p class="source">Géo'DAE</p>`;
  }
  $("fiche").hidden = false;
  document.getElementById("depart-depuis")?.addEventListener("click", (e) => {
    $<HTMLSelectElement>("sources-tache").value = "un";
    $<HTMLSelectElement>("sources-tache").dispatchEvent(new Event("change"));
    $<HTMLSelectElement>("centre-tache").value = (e.target as HTMLElement).dataset.i!;
    ouvrirOnglet("tache");
    $("fiche").hidden = true;
    setTimeout(() => lancerTache(), 50);
  });
}


// ---------- Délai de départ d'un centre ----------
function delaiParDefaut(centre: number, mission: string): { min: number; origine: string } {
  // Délai de départ du centre à la demi-heure choisie, tel que la carte l'utilise.
  const m = modele?.missions?.[mission];
  const k = m ? m.centres.indexOf(centre) : -1;
  if (k >= 0) return { min: m.d[k][creneau()], origine: `valeur de la carte pour ${etat.jour} ${heureDe(etat.demiHeure)}` };
  const t = centres[centre].type;
  const v = t === "CPI" ? hypotheses.delai_depart_min.cpi.valeur : hypotheses.delai_depart_min.astreinte_volontaires.valeur;
  return { min: v, origine: "valeur supposée pour ce type de centre" };
}

const minSec = (s: number) => `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, "0")} s`;
const horloge = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// ---------- Onglets ----------
const telephone = () => window.matchMedia("(max-width: 760px)").matches;

/** Ordinateur et tablette : fermer le menu pendant une simulation (la carte prend toute la largeur). */
function fermerMenu(ferme: boolean) {
  if (telephone()) { replierPanneau(ferme); return; }
  document.querySelector(".disposition")!.classList.toggle("menu-ferme", ferme);
  $("rouvrir-menu").hidden = !ferme;
  map.resize(); // tout de suite, pour que le cadrage qui suit utilise la nouvelle largeur
}

/** Téléphone : le panneau du bas se replie (onglets visibles) ou s'ouvre. */
function replierPanneau(replie: boolean) {
  $("panneau").classList.toggle("replie", replie);
  $("poignee").setAttribute("aria-expanded", String(!replie));
  $("poignee").lastChild!.textContent = replie ? "Réglages" : "Replier";
}

function brancherOnglets() {
  const boutons = [...document.querySelectorAll<HTMLButtonElement>(".onglets button")];
  boutons.forEach((b) => b.addEventListener("click", () => { reinitialiserCarte(); ouvrirOnglet(b.dataset.onglet!); if (telephone()) replierPanneau(false); }));
  $("poignee").addEventListener("click", () => replierPanneau(!$("panneau").classList.contains("replie")));
  $("rouvrir-menu").addEventListener("click", () => fermerMenu(false));
  $("annuler-placement").addEventListener("click", () => { modePlacement(false); fermerMenu(false); });
  if (telephone()) replierPanneau(true);
}
function ouvrirOnglet(nom: string) {
  document.querySelectorAll<HTMLButtonElement>(".onglets button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.onglet === nom)));
  document.querySelectorAll<HTMLElement>(".onglet").forEach((o) => (o.hidden = o.id !== `onglet-${nom}`));
  if (nom === "couverture" || nom === "scenarios") {
    arreterTache(); fermerSimulation();
    cadrerDepartement();
  }
}
/**
 * Changer d'onglet repart d'une carte propre : plus de tache ni d'intervention en cours, plus de fiche,
 * plus de mode « cliquer sur la carte », plus d'écart laissé par une intervention, cadrage sur le département.
 * Un scénario calculé reste : il appartient à l'onglet Scénarios.
 */
function reinitialiserCarte() {
  arreterTache();
  fermerSimulation();
  if (placementSim) modePlacement(false);
  $("fiche").hidden = true;
  if (resultat?.source === "departs") {
    resultat = undefined;
    etat.vue = "actuel";
    marquerVue();
    afficherResultat();
    rafraichir();
  }
  cadrerDepartement();
}
/** Retour sur tout le département, au-dessus du panneau (sur téléphone il couvre le bas de l'écran). */
function cadrerDepartement() {
  requestAnimationFrame(() => {
    const panneau = telephone() ? $("panneau").getBoundingClientRect().height : 0;
    map.fitBounds([[5.37, 47.25], [6.83, 48.03]], { padding: { top: 20, bottom: Math.min(panneau + 20, innerHeight * 0.6), left: 20, right: 20 }, duration: 600 });
  });
}

// ---------- Chrono commun (en haut à droite de la carte) ----------
// Le mode actif (tache d'huile ou intervention) fournit sa durée et sa fonction d'affichage à T.
const chrono = { max: 2700, T: 0, enMarche: false, afficher: (_T: number) => {}, dernier: 0 };

function regleChrono(max: number, afficher: (T: number) => void, depart = 0) {
  chrono.max = max; chrono.afficher = afficher;
  $<HTMLInputElement>("chrono-curseur").max = String(Math.ceil(max));
  $("chrono").hidden = false;
  allerA(depart);
}
function allerA(T: number) {
  chrono.T = Math.max(0, Math.min(chrono.max, T));
  $<HTMLInputElement>("chrono-curseur").value = String(Math.round(chrono.T));
  $("chrono-temps").textContent = horloge(chrono.T);
  chrono.afficher(chrono.T);
}
function arreterChrono() { chrono.enMarche = false; $("chrono-lecture").textContent = "▶"; }
function boucleChrono(maintenant: number) {
  if (!chrono.enMarche) return;
  const dt = (maintenant - chrono.dernier) / 1000;
  chrono.dernier = maintenant;
  allerA(chrono.T + dt * Number($<HTMLSelectElement>("chrono-vitesse").value));
  if (chrono.T >= chrono.max) { arreterChrono(); return; }
  requestAnimationFrame(boucleChrono);
}
function brancherChrono() {
  $("chrono-lecture").addEventListener("click", () => {
    if (chrono.enMarche) { arreterChrono(); return; }
    if (chrono.T >= chrono.max) allerA(0);
    chrono.enMarche = true; chrono.dernier = performance.now();
    $("chrono-lecture").textContent = "❚❚";
    requestAnimationFrame(boucleChrono);
  });
  $("chrono-curseur").addEventListener("input", (e) => allerA(Number((e.target as HTMLInputElement).value)));
  $("chrono-fin").addEventListener("click", () => { arreterChrono(); allerA(chrono.max); });
}

// ---------- Tache d'huile : départs simultanés de plusieurs centres ----------
const tache = { actif: false, dist: undefined as Float64Array | undefined, premier: undefined as Int32Array | undefined,
  adrT: undefined as Float32Array | undefined, sources: [] as { centre: number; t0: number }[] };
let donneesTache: DonneesTache | undefined;
let routesSim: GeoJSON.FeatureCollection | undefined;
const idCentre: Record<number, number> = {}; // index centres.json -> id de l'entité de la couche « centres »

function centresChoisis(): number[] {
  const mode = $<HTMLSelectElement>("sources-tache").value;
  const nos = centres.map((c, i) => ({ c, i })).filter((x) => x.c.type !== "VOISIN");
  if (mode === "engages") {
    const engages: number[] = modele.missions[etat.mission].centres.filter((c: number) => centres[c].type !== "VOISIN");
    if (!$<HTMLInputElement>("cpi-tache").checked) return engages;
    // Prompt secours : chaque CPI part aussi depuis sa commune. Un CPI classé « rouge » au contrôle 2025
    // (équipements incendie insuffisants) ne part pas sur un feu, comme dans l'intervention.
    const cpi = nos.filter((x) => x.c.type === "CPI" && !engages.includes(x.i)
      && !(etat.mission === "incendie" && (x.c as any).controle_2025?.conformite === "rouge")).map((x) => x.i);
    return [...engages, ...cpi];
  }
  if (mode === "tous") return nos.map((x) => x.i);
  if (mode === "un") return [Number($<HTMLSelectElement>("centre-tache").value)];
  if (mode === "liste") return [...$<HTMLSelectElement>("liste-tache").selectedOptions].map((o) => Number(o.value));
  return nos.filter((x) => x.c.type === mode).map((x) => x.i);
}

async function preparerCouchesTache() {
  if (map.getSource("routes-tache")) return;
  [donneesTache, routesSim] = await Promise.all([chargerDonnees(), fetch(`${BASE}simulation/routes.geojson`).then((r) => r.json())]);
  map.addSource("routes-tache", { type: "geojson", data: routesSim! });
  const pts: GeoJSON.Feature[] = [];
  for (let i = 0; i < donneesTache.libelles.length; i++) {
    pts.push({ type: "Feature", id: i, properties: {}, geometry: { type: "Point", coordinates: [donneesTache.adresses[2 * i], donneesTache.adresses[2 * i + 1]] } });
  }
  map.addSource("adresses-tache", { type: "geojson", data: { type: "FeatureCollection", features: pts } });
  const couleur = (): any => {
    const e: any[] = ["step", ["coalesce", ["feature-state", "m"], 999]];
    e.push(css(CLASSES_TEMPS[0].couleur));
    CLASSES_TEMPS.slice(1).forEach((c, k) => e.push(CLASSES_TEMPS[k].max, css(c.couleur)));
    return e;
  };
  map.addLayer({ id: "routes-fond", type: "line", source: "routes-tache", layout: { visibility: "none" },
    paint: { "line-color": "#a9a8a0", "line-width": 0.8, "line-opacity": 0.6 } }, "centres");
  map.addLayer({ id: "routes-tache", type: "line", source: "routes-tache", layout: { visibility: "none" },
    paint: { "line-color": couleur(), "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.4, 12, 3.5], "line-opacity": 0 } }, "centres");
  map.addLayer({ id: "adresses-tache", type: "circle", source: "adresses-tache", layout: { visibility: "none" },
    paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 1, 11, 2.5, 14, 4], "circle-color": couleur(), "circle-opacity": 0, "circle-stroke-width": 0 } }, "centres");
}

async function lancerTache() {
  await carteChargee;
  if (!modele) modele = await charger("modele.json");
  $("resume-tache").innerHTML = `<p class="note">Chargement des routes et des adresses…</p>`;
  const [{ graphe, acces, accesCentres }] = await Promise.all([sim.charger(), preparerCouchesTache()]);
  $("fiche").hidden = true;
  fermerSimulation();
  const choisis = centresChoisis();
  if (!choisis.length) { $("resume-tache").innerHTML = `<p class="note">Aucun centre choisi.</p>`; return; }
  const traitement = Number($<HTMLInputElement>("delai-traitement").value) || 0;
  const meme = $<HTMLInputElement>("meme-delai").checked;
  const delaiFixe = Number($<HTMLInputElement>("delai-depart").value) || 0;
  const profil = hypotheses.missions[etat.mission].profil as "vl" | "pl";
  // Effacer les anneaux « parti » d'une tache précédente.
  for (const s0 of tache.sources) { const id = idCentre[s0.centre]; if (id !== undefined) map.setFeatureState({ source: "centres", id }, { parti: false }); }
  tache.sources = choisis.filter((c) => accesCentres[String(c)]).map((c) => ({
    centre: c, t0: traitement + (meme ? delaiFixe : delaiParDefaut(c, etat.mission).min) * 60 + accesCentres[String(c)].acces_s,
  }));
  const r = depuisSources(graphe, tache.sources.map((s) => ({ noeud: accesCentres[String(s.centre)].noeud, t0: s.t0, id: s.centre })), profil);
  tache.dist = r.dist; tache.premier = r.premier;
  // Routes : minute où le front atteint le tronçon (le plus tôt de ses deux bouts).
  for (const f of routesSim!.features) {
    const p = f.properties as { a: number; b: number };
    const t = Math.min(r.dist[p.a], r.dist[p.b]);
    map.setFeatureState({ source: "routes-tache", id: f.id as number }, { m: Number.isFinite(t) ? t / 60 : 999 });
  }
  const n = acces.noeud.length;
  tache.adrT = new Float32Array(n);
  let k10 = 0, k15 = 0, k20 = 0;
  for (let i = 0; i < n; i++) {
    const t = r.dist[acces.noeud[i]] + acces.secondes[i];
    tache.adrT[i] = Number.isFinite(t) ? t : Infinity;
    map.setFeatureState({ source: "adresses-tache", id: i }, { m: Number.isFinite(t) ? t / 60 : 999 });
    if (t <= 600) k10++; if (t <= 900) k15++; if (t <= 1200) k20++;
  }
  tache.actif = true;
  // Les carrés et les communes ne sont jamais masqués (visibility "none") : MapLibre déchargerait leurs
  // tuiles et ne les redessinerait plus au retour. On les rend seulement transparents.
  opaciteCouverture(0);
  for (const l of ["interventions", "interventions-liens", "interventions-num"]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", "none");
  for (const l of ["routes-fond", "routes-tache", "adresses-tache"]) map.setLayoutProperty(l, "visibility", "visible");
  $("arreter-tache").hidden = false;
  $("titre-legende").textContent = "Arrivée après l'appel (minutes)";
  $("note-legende").textContent = "Délai du premier engin arrivé, s'il a l'équipage.";
  $("legende").innerHTML = CLASSES_TEMPS.map((c) => `<div><span style="background:var(${c.couleur})"></span>${c.libelle}</div>`).join("");
  $("legende").style.gridTemplateColumns = "repeat(6, 1fr)";
  $("resume-tache").innerHTML = `<p><strong>${tache.sources.length}</strong> centre${tache.sources.length > 1 ? "s" : ""} partent
    (${hypotheses.missions[etat.mission].nom}, ${etat.jour} ${heureDe(etat.demiHeure)}). Au bout du compte :
    <strong>${pct((100 * k10) / n)}</strong> des adresses en moins de 10 min après l'appel, <strong>${pct((100 * k15) / n)}</strong> en moins de 15 min,
    <strong>${pct((100 * k20) / n)}</strong> en moins de 20 min.</p>
    <p class="source">Meilleur cas : chaque centre a l'équipage. Trajets avec les contraintes physiques (page Méthodologie). Cliquez sur la carte pour le détail d'une adresse.</p>`;
  chronologieTache(traitement, acces, accesCentres);
  // Cadrage au-dessus de la chronologie : un centre seul, ou tout le département.
  requestAnimationFrame(() => {
    const zone = document.querySelector(".zone-carte")!.getBoundingClientRect();
    const bas = Math.min(zone.bottom - $("chronologie").getBoundingClientRect().top + 30, zone.height * 0.6);
    const haut = telephone() ? $("chrono").getBoundingClientRect().bottom - zone.top + 10 : 30;
    if (tache.sources.length === 1) {
      const c = centres[tache.sources[0].centre];
      map.fitBounds([[c.lon - 0.25, c.lat - 0.15], [c.lon + 0.25, c.lat + 0.15]], { padding: { top: haut, bottom: bas, left: 20, right: 20 }, duration: 600 });
    } else map.fitBounds([[5.37, 47.25], [6.83, 48.03]], { padding: { top: haut, bottom: bas, left: 20, right: telephone() ? 20 : 260 }, duration: 600 });
  });
  arreterChrono();
  fermerMenu(true);
  regleChrono(45 * 60, afficherTache, 0);
  $("chrono-lecture").click(); // la tache d'huile se lance tout de suite, au rythme choisi (1 s = 10 s)
}

/** Chronologie des départs (comme pour « Intervention ») : une ligne par centre avec ses étapes,
 * puis le temps jusqu'à la dernière adresse qu'il atteint en premier ; et le fil des événements. */
let filTache: { t: number; texte: string }[] = [];
let maxTache = 2700;
function chronologieTache(traitement: number, acces: { noeud: Int32Array; secondes: Uint16Array }, accesCentres: Record<string, { noeud: number; acces_s: number }>) {
  const et = hypotheses.etapes;
  const decroche = Math.min(et.decroche_s, traitement), decision = Math.min(et.decision_alerte_s, Math.max(0, traitement - decroche));
  const question = Math.max(0, traitement - decroche - decision);
  // Zone de chaque centre : adresses qu'il atteint en premier, et l'instant de la dernière.
  const zone = new Map<number, { n: number; fin: number }>();
  const adrT = tache.adrT!;
  for (let i = 0; i < adrT.length; i++) {
    const t = adrT[i];
    if (!Number.isFinite(t)) continue;
    const c = tache.premier![acces.noeud[i]];
    const z = zone.get(c) ?? { n: 0, fin: 0 };
    z.n++; z.fin = Math.max(z.fin, t); zone.set(c, z);
  }
  const lignes = [...tache.sources].sort((a, b) => a.t0 - b.t0 || centres[a.centre].nom.localeCompare(centres[b.centre].nom, "fr")).map((s) => {
    const dep = s.t0 - traitement - (accesCentres[String(s.centre)]?.acces_s ?? 0);
    const rass = Math.max(0, dep - et.transmission_bip_s - et.habillage_depart_s);
    const z = zone.get(s.centre) ?? { n: 0, fin: s.t0 };
    const etapes = [
      { nom: "Décroché", debut: 0, fin: decroche, classe: "e-appel" },
      { nom: "Questionnement de l'appelant", debut: decroche, fin: decroche + question, classe: "e-appel" },
      { nom: "Décision et déclenchement", debut: decroche + question, fin: traitement, classe: "e-appel" },
      { nom: "Bips (RDA²)", debut: traitement, fin: traitement + et.transmission_bip_s, classe: "e-alerte" },
      { nom: centres[s.centre].type === "CIP" && dep <= 150 ? "Équipe de garde : rejoindre l'engin" : "Les volontaires rejoignent la caserne", debut: traitement + et.transmission_bip_s, fin: traitement + et.transmission_bip_s + rass, classe: "e-rassemblement" },
      { nom: "Habillage, armement, départ", debut: s.t0 - et.habillage_depart_s, fin: s.t0, classe: "e-habillage" },
      { nom: `Route : ${nombre(z.n)} adresses atteintes en premier`, debut: s.t0, fin: Math.max(z.fin, s.t0), classe: "e-trajet" },
    ];
    return { s, etapes, z };
  });
  maxTache = Math.min(2700, Math.max(...lignes.map((l) => l.z.fin), 600) * 1.04);
  const html = lignes.map(({ s, etapes, z }) => `<div class="gantt-ligne"><div class="gantt-nom"><span class="pastille" style="background:var(--serie-1)"></span>${centres[s.centre].nom}${centres[s.centre].type === "CPI" ? " (CPI)" : ""}
      <strong>part à ${minSec(s.t0)}</strong><small>${nombre(z.n)} adresses</small></div>
    <div class="gantt-barre">${etapes.map((e) => `<span class="${e.classe}" style="left:${(100 * e.debut) / maxTache}%;width:${(100 * Math.max(0, Math.min(e.fin, maxTache) - e.debut)) / maxTache}%${e.classe === "e-trajet" ? ";background:var(--serie-1)" : ""}" title="${e.nom} : ${minSec(e.fin - e.debut)}"></span>`).join("")}</div>
    <div class="gantt-detail">${etapes.map((e) => `${e.nom} ${minSec(e.fin - e.debut)}`).join(" · ")}${z.n ? ` · dernière adresse de sa zone à ${minSec(z.fin)}` : ""}</div></div>`).join("");
  $("rapport-sim").innerHTML = `<div class="gantt-tete"><strong>${tache.sources.length > 1 ? `${tache.sources.length} centres partent` : "1 centre part"} en même temps, chacun supposé avoir son équipage (meilleur cas)</strong> · ${hypotheses.missions[etat.mission].nom} · ${etat.jour} ${heureDe(etat.demiHeure)}</div>
    <div class="gantt-legende"><span class="e-appel"></span>Appel et traitement <span class="e-alerte"></span>Bips <span class="e-rassemblement"></span>Rassemblement
      <span class="e-habillage"></span>Habillage, départ <span class="e-trajet" style="background:var(--serie-1)"></span>Route jusqu'à la dernière adresse de sa zone</div>
    <div class="gantt"><div id="repere-sim" class="gantt-repere"></div>${html}</div>
    <p class="source">Délais de départ et étapes : page Méthodologie. Meilleur cas : chaque centre a l'équipage. « Zone » : adresses que ce centre atteint avant les autres.</p>`;
  $("chronologie").hidden = false;
  document.querySelector(".zone-carte")!.classList.add("avec-chronologie");
  filTache = [{ t: 0, texte: "Appel au 18 ou au 112 : le CTA décroche" }, { t: decroche, texte: "L'opérateur questionne l'appelant" },
    { t: decroche + question, texte: "Décision : alerte des centres" }];
  for (const { s, etapes } of lignes) {
    filTache.push({ t: etapes[3].debut, texte: `${centres[s.centre].nom} : les bips sonnent` });
    filTache.push({ t: s.t0, texte: `${centres[s.centre].nom} : l'engin part` });
  }
  filTache.sort((a, b) => a.t - b.t);
}

/** Front de la tache à T secondes après l'appel. */
function afficherTache(T: number) {
  if (!tache.adrT) return;
  const min = T / 60;
  map.setPaintProperty("routes-tache", "line-opacity", ["case", ["<=", ["coalesce", ["feature-state", "m"], 999], min], 0.95, 0]);
  map.setPaintProperty("adresses-tache", "circle-opacity", ["case", ["<=", ["coalesce", ["feature-state", "m"], 999], min], 0.9, 0]);
  let k = 0;
  for (const t of tache.adrT) if (t <= T) k++;
  const partis = tache.sources.filter((s) => s.t0 <= T).length;
  for (const s of tache.sources) {
    const id = idCentre[s.centre];
    if (id !== undefined) map.setFeatureState({ source: "centres", id }, { parti: s.t0 <= T });
  }
  // Repère de la chronologie et fil des événements.
  const repere = document.getElementById("repere-sim");
  if (repere) repere.style.left = `calc(298px + (100% - 298px) * ${Math.min(1, T / maxTache)})`;
  let dernier = -1;
  filTache.forEach((e, i) => { if (e.t <= T) dernier = i; });
  $("chrono-fil").innerHTML = filTache.map((e, i) => `<li class="${i < dernier ? "passe" : i === dernier ? "maintenant" : ""}"><time>${horloge(e.t)}</time><span>${e.texte}</span></li>`).join("");
  ($("chrono-fil").querySelector(".maintenant") as HTMLElement | null)?.scrollIntoView({ block: "nearest" });
  $("chrono-info").innerHTML = `<strong>${nombre(k)}</strong> adresses atteintes sur ${nombre(tache.adrT.length)} (${pct((100 * k) / tache.adrT.length, 0)})<br>
    ${partis} engin${partis > 1 ? "s" : ""} parti${partis > 1 ? "s" : ""} sur ${tache.sources.length}${T < Math.min(...tache.sources.map((s) => s.t0)) ? " : l'alerte est en cours" : ""}`;
}

/** Opacité des carrés et des communes colorées (1 = normale, 0 = invisibles mais toujours chargés). */
function opaciteCouverture(f: number) {
  if (map.getLayer("carreaux")) map.setPaintProperty("carreaux", "fill-opacity", 0.82 * f);
  if (map.getLayer("communes-couleur")) map.setPaintProperty("communes-couleur", "fill-opacity", 0.55 * f);
}

function arreterTache() {
  if (!tache.actif) return;
  tache.actif = false;
  arreterChrono();
  $("chrono").hidden = true;
  $("chronologie").hidden = true;
  $("chrono-fil").innerHTML = "";
  document.querySelector(".zone-carte")!.classList.remove("avec-chronologie");
  for (const s of tache.sources) { const id = idCentre[s.centre]; if (id !== undefined) map.setFeatureState({ source: "centres", id }, { parti: false }); }
  for (const l of ["routes-fond", "routes-tache", "adresses-tache"]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", "none");
  opaciteCouverture(1);
  for (const l of ["interventions", "interventions-liens", "interventions-num"]) if (map.getLayer(l)) map.setLayoutProperty(l, "visibility", "visible");
  $("arreter-tache").hidden = true;
  $("legende").style.gridTemplateColumns = "";
  $("note-legende").textContent = "Temps compté depuis le déclenchement de l'alerte. Sans couleur : personne n'y habite.";
  rafraichir();
}

/** Fiche d'une adresse : son délai, le centre arrivé le premier et le détail des étapes. */
async function ficheAdresse(lon: number, lat: number, index?: number) {
  if (!tache.adrT || !tache.dist || !tache.premier) return;
  const d = donneesTache!;
  const { acces } = await sim.charger();
  const i = index ?? adresseProche(d, lon, lat);
  const t = tache.adrT[i];
  const c = tache.premier[acces.noeud[i]];
  const s = tache.sources.find((x) => x.centre === c);
  const traitement = Number($<HTMLInputElement>("delai-traitement").value) || 0;
  $("fiche-adresse").innerHTML = `<p class="etiquette">${libelle(d, i)}</p>` + (!Number.isFinite(t) || !s
    ? `<p>Aucun des centres choisis n'arrive en moins de 60 minutes.</p>`
    : `<p><strong>Arrivée ${minSec(t)} après l'appel</strong>, par ${centres[c].nom} (${centres[c].type}).</p>
      <ol class="etapes"><li>Traitement de l'alerte : ${minSec(traitement)}</li>
      <li>Départ de ${centres[c].nom} : ${minSec(s.t0 - traitement)}</li>
      <li>Trajet : ${minSec(t - s.t0)}</li></ol>`);
  const pt = [d.adresses[2 * i], d.adresses[2 * i + 1]];
  (map.getSource("interventions") as maplibregl.GeoJSONSource)?.setData({ type: "FeatureCollection", features: [
    { type: "Feature", properties: { n: "" }, geometry: { type: "Point", coordinates: pt } }] });
  map.setLayoutProperty("interventions", "visibility", "visible");
}

function brancherTache() {
  const nos = centres.map((c, i) => ({ c, i })).filter((x) => x.c.type !== "VOISIN").sort((x, y) => x.c.nom.localeCompare(y.c.nom, "fr"));
  const opts = nos.map((x) => `<option value="${x.i}">${x.c.nom} (${x.c.type})</option>`).join("");
  $<HTMLSelectElement>("centre-tache").innerHTML = opts;
  $<HTMLSelectElement>("liste-tache").innerHTML = opts;
  $<HTMLInputElement>("delai-traitement").value = String(hypotheses.simulateur_departs.traitement_alerte_s.valeur);
  $("sources-tache").addEventListener("change", (e) => {
    const v = (e.target as HTMLSelectElement).value;
    $("centre-tache").hidden = v !== "un";
    $("liste-tache").hidden = v !== "liste";
    $("case-cpi-tache").hidden = v !== "engages";
  });
  $("meme-delai").addEventListener("change", (e) => { $<HTMLInputElement>("delai-depart").disabled = !(e.target as HTMLInputElement).checked; });
  $("lancer-tache").addEventListener("click", lancerTache);
  $("recherche-adresse").addEventListener("keydown", (e) => {
    if ((e as KeyboardEvent).key !== "Enter") return;
    e.preventDefault();
    ($("resultats-adresse").querySelector("button") as HTMLButtonElement | null)?.click();
  });
  $("arreter-tache").addEventListener("click", () => { arreterTache(); cadrerDepartement(); });
  let attente: number | undefined;
  $("recherche-adresse").addEventListener("input", (e) => {
    clearTimeout(attente);
    attente = window.setTimeout(async () => {
      const texte = (e.target as HTMLInputElement).value;
      if (texte.length < 3) { $("resultats-adresse").innerHTML = ""; return; }
      const d = await chargerDonnees();
      $("resultats-adresse").innerHTML = chercher(d, texte).map((i) => `<li><button type="button" data-i="${i}">${libelle(d, i)}</button></li>`).join("")
        || `<li class="note">Aucune adresse trouvée.</li>`;
      $("resultats-adresse").querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => {
        const i = Number(b.dataset.i);
        map.flyTo({ center: [d.adresses[2 * i], d.adresses[2 * i + 1]], zoom: 13 });
        ficheAdresse(0, 0, i);
        $("resultats-adresse").innerHTML = "";
      }));
    }, 250);
  });
}

// ---------- Simuler une intervention ----------
let placementSim = false;
let adresseSim = -1;
const depSim: sim.Dependances = {
  map: undefined as unknown as maplibregl.Map, centres: [], hyp: undefined,
  modele: async () => { if (!modele) modele = await charger("modele.json"); return modele; },
  mission: () => etat.mission, creneau: () => creneau(),
  delaiDepart: (c, m) => delaiParDefaut(c, m).min, minSec: (x) => minSec(x), pct,
  libelleAdresse: async (i) => libelle(await chargerDonnees(), i),
  communeAdresse: async (i) => (await chargerDonnees()).libelles[i][2],
  planAdresse: async (i) => {
    const nom = depSim.normaliser(await depSim.communeAdresse(i));
    const code = Object.keys(communesNom).find((c) => depSim.normaliser(communesNom[c]) === nom);
    return code ? (await chargerPlan()).communes[code] : undefined;
  },
  normaliser: (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, ""),
};

/** Choisir le lieu sur la carte : le menu se replie pour montrer la carte, une consigne s'affiche. */
function modePlacement(actif: boolean) {
  placementSim = actif;
  $("carte").classList.toggle("placement", actif);
  $("consigne").hidden = !actif;
  $("placer-sim").textContent = actif ? "Touchez la carte… (annuler)" : "ou cliquer sur la carte";
  if (actif) { $("fiche").hidden = true; fermerMenu(true); }
}

async function choisirAdresseSim(lon: number, lat: number, index?: number) {
  const d = await chargerDonnees();
  adresseSim = index ?? adresseProche(d, lon, lat);
  modePlacement(false);
  $("adresse-choisie").textContent = `Adresse : ${libelle(d, adresseSim)}`;
  $<HTMLInputElement>("adresse-sim").value = libelle(d, adresseSim); // le champ montre toujours l'adresse retenue
  $<HTMLButtonElement>("lancer-sim").disabled = false;
}

/** Attend que la carte ait fini de charger ses couches (plus lent en ligne qu'en local). */
const carteChargee = new Promise<void>((ok) => { const t = setInterval(() => { if (map.getLayer("carreaux")) { clearInterval(t); ok(); } }, 200); });

/** Adresse à simuler : celle choisie dans la liste, sinon la première qui correspond au texte tapé. */
async function resoudreAdresseSim(): Promise<boolean> {
  const d = await chargerDonnees();
  const texte = $<HTMLInputElement>("adresse-sim").value.trim();
  const dejaChoisie = adresseSim >= 0 && texte === libelle(d, adresseSim);
  if (dejaChoisie || (adresseSim >= 0 && !texte)) return true;
  const trouves = texte.length >= 3 ? chercher(d, texte) : [];
  if (!trouves.length) {
    $("adresse-choisie").textContent = texte ? "Aucune adresse ne correspond : précisez la commune, ou cliquez sur la carte." : "Tapez une adresse ou cliquez sur la carte.";
    return false;
  }
  await choisirAdresseSim(0, 0, trouves[0]);
  $<HTMLInputElement>("adresse-sim").value = libelle(d, trouves[0]);
  $("resultats-sim").innerHTML = "";
  return true;
}

async function lancerSimulation() {
  if (!(await resoudreAdresseSim())) return;
  await carteChargee;
  if (!modele) modele = await charger("modele.json");
  $("fiche").hidden = true;
  arreterTache();
  sim.preparerCouches(depSim);
  $("chronologie").hidden = false;
  document.querySelector(".zone-carte")!.classList.add("avec-chronologie");
  if (map.getLayer("carreaux")) map.setPaintProperty("carreaux", "fill-opacity", 0.6); // la couverture reste visible sous les trajets
  $("rapport-sim").innerHTML = `<p class="note">Calcul des itinéraires…</p>`;
  $("rapport-sim").innerHTML = await sim.simuler(depSim, adresseSim, $<HTMLSelectElement>("qui-part").value, Number($<HTMLSelectElement>("centre-sim").value),
    $<HTMLInputElement>("cpi-sim").checked);
  $("couverture-sim").hidden = false;
  fermerMenu(true); // pendant la simulation, le menu se ferme (ordinateur, tablette, téléphone)
  // La chronologie couvre le bas de la carte et le chrono le haut à droite : on cadre au-dessus et à gauche.
  requestAnimationFrame(() => {
    const zone = document.querySelector(".zone-carte")!.getBoundingClientRect();
    const chronologie = $("chronologie").getBoundingClientRect();
    const montre = $("chrono").getBoundingClientRect();
    const bas = Math.max(60, zone.bottom - chronologie.top + 100);
    // Le chrono n'occupe que le haut : réserver sa largeur à droite seulement s'il descend au-delà du tiers.
    const droite = montre.bottom - zone.top > (zone.height - bas) / 3 ? montre.width + 40 : 60;
    if (telephone()) {
      // Téléphone : chrono en bandeau en haut, chronologie en bas : on cadre entre les deux.
      const haut = montre.bottom - zone.top + 16;
      sim.cadrer(depSim, { top: haut, bottom: Math.min(bas, zone.height - haut - 120), left: 24, right: 24 });
    } else sim.cadrer(depSim, { top: 50, bottom: Math.min(bas, zone.height - 200), left: 60, right: droite });
  });
  $("lancer-sim").textContent = $<HTMLSelectElement>("qui-part").value === "chaine" ? "Rejouer (autre tirage)" : "Relancer";
  const ev = sim.evenements(depSim);
  arreterChrono();
  regleChrono(sim.dureeMax(), (T) => {
    sim.positionner(depSim, T);
    // Fil des événements : les passés en noir, le dernier surligné, les suivants en gris.
    let dernier = -1;
    ev.forEach((e, k) => { if (e.t <= T) dernier = k; });
    $("chrono-fil").innerHTML = ev.map((e, k) => `<li class="${k < dernier ? "passe" : k === dernier ? "maintenant" : ""}">
      <time>${horloge(e.t)}</time><span>${e.couleur ? `<span class="pastille" style="background:${e.couleur}"></span> ` : ""}${e.texte}</span></li>`).join("");
    const actif = $("chrono-fil").querySelector(".maintenant") as HTMLElement | null;
    if (actif) actif.scrollIntoView({ block: "nearest" });
    const arrives = sim.unitesSimulees().filter((u) => u.arrivee <= T).length;
    $("chrono-info").innerHTML = arrives ? `<strong>${arrives}</strong> engin${arrives > 1 ? "s" : ""} sur place` : "";
  }, 0);
  // On lance tout de suite, au rythme choisi (1 s = 10 s par défaut) : la simulation se vit.
  $("chrono-lecture").click();
}

function fermerSimulation() {
  if ($("chronologie").hidden && !sim.unitesSimulees().length) return;
  arreterChrono();
  sim.effacer(depSim);
  $("chronologie").hidden = true;
  $("chrono").hidden = true;
  $("chrono-fil").innerHTML = "";
  $("couverture-sim").hidden = true;
  document.querySelector(".zone-carte")!.classList.remove("avec-chronologie");
  if (map.getLayer("carreaux")) map.setPaintProperty("carreaux", "fill-opacity", 0.82);
}

/** Couverture du département pendant l'intervention simulée (engins partis pour la durée moyenne). */
async function couvertureSimulation() {
  if (!modele) modele = await charger("modele.json");
  const qui = $<HTMLSelectElement>("qui-part").value;
  let partants = sim.unitesSimulees();
  if (qui !== "tous") partants = partants.slice(0, 1); // chaîne : le centre qui est parti dans ce déroulé
  const s = creneau();
  const ivs: Intervention[] = partants.map((u) => ({ carreau: 0, mission: etat.mission, creneau: s, chaine: [], partant: u.centre }));
  const ctx: Contexte = { modele, hyp: hypotheses, types: centres.map((c) => c.type),
    candidats: (profil: string) => chargerCandidats(BASE, profil, carreaux.lon.length) };
  $("resultat-departs").innerHTML = `<p class="note">Calcul en cours…</p>`;
  const m = modele.missions[etat.mission];
  const { p, d } = pModifies(ctx, etat.mission, ivs);
  const r = calculer(await ctx.candidats(m.profil), Float64Array.from(carreaux.pop), p, d, [], modele.penalite_min, regles(modele), m.premier);
  resultat = { mission: etat.mission, r, source: "departs" };
  const lignes = synthese.filter((l) => l.mission === etat.mission);
  const avant = Number(lignes[s].pop_15), apres = r.pop[s].p15;
  const popTot = carreaux.pop.reduce((a, b) => a + b, 0);
  $("resultat-departs").innerHTML = `<p>Pendant que ${partants.map((u) => centres[u.centre].nom).join(", ")} ${partants.length > 1 ? "sont" : "est"} en intervention
    (${hypotheses.simulateur_departs.duree_engagement_min[etat.mission]} min en moyenne), un nouvel appel au même moment serait servi en moins de 15 min pour
    <strong>${pct(apres)}</strong> de la population, contre ${pct(avant)} : environ ${nombre(Math.abs((avant - apres) / 100 * popTot))} habitants moins bien couverts.</p>
    <p class="note">La carte (onglet Couverture, vue « Écart ») montre où.</p>`;
  fermerSimulation();
  etat.vue = "ecart";
  marquerVue();
  ouvrirOnglet("couverture");
  afficherResultat();
  rafraichir();
}

function brancherSimulation() {
  depSim.map = map; depSim.centres = centres; depSim.hyp = hypotheses;
  const nos = centres.map((c, i) => ({ c, i })).filter((x) => x.c.type !== "VOISIN").sort((x, y) => x.c.nom.localeCompare(y.c.nom, "fr"));
  $<HTMLSelectElement>("centre-sim").innerHTML = nos.map((x) => `<option value="${x.i}">${x.c.nom} (${x.c.type})</option>`).join("");
  $("qui-part").addEventListener("change", (e) => { $("centre-sim").hidden = (e.target as HTMLSelectElement).value !== "centre"; });
  $("placer-sim").addEventListener("click", () => {
    modePlacement(!placementSim);
  });
  let attente: number | undefined;
  $("adresse-sim").addEventListener("input", (e) => {
    clearTimeout(attente);
    attente = window.setTimeout(async () => {
      const texte = (e.target as HTMLInputElement).value;
      if (texte.length < 3) { $("resultats-sim").innerHTML = ""; return; }
      const d = await chargerDonnees();
      $("resultats-sim").innerHTML = chercher(d, texte).map((i) => `<li><button type="button" data-i="${i}">${libelle(d, i)}</button></li>`).join("")
        || `<li class="note">Aucune adresse trouvée.</li>`;
      $("resultats-sim").querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => {
        choisirAdresseSim(0, 0, Number(b.dataset.i));
        $<HTMLInputElement>("adresse-sim").value = libelle(d, Number(b.dataset.i));
        $("resultats-sim").innerHTML = "";
      }));
    }, 250);
  });
  $("lancer-sim").addEventListener("click", lancerSimulation);
  // Entrée dans le champ adresse : prend la première adresse trouvée et lance.
  $("adresse-sim").addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") { e.preventDefault(); lancerSimulation(); } });
  $("effacer-sim").addEventListener("click", fermerSimulation);
  $("fermer-chrono").addEventListener("click", fermerSimulation);
  $("couverture-sim").addEventListener("click", couvertureSimulation);
  $("couche-engins").addEventListener("change", (e) => {
    sim.preparerCouches(depSim);
    map.setLayoutProperty("engins-theoriques", "visibility", (e.target as HTMLInputElement).checked ? "visible" : "none");
  });
}

demarrer().catch((e) => {
  // L'en-tête est masqué : l'erreur va dans la pastille, toujours visible, et dans la phrase de synthèse.
  $("bandeau-nature").textContent = `Erreur de chargement : ${e.message}`;
  $("pastille-modele").textContent = "Erreur de chargement des données : recharger la page";
  $("pastille-modele").classList.add("erreur");
  $("phrase").textContent = `Les données n'ont pas pu être chargées (${e.message}).`;
});
