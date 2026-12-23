// « Simuler une intervention » : une adresse précise, un ou plusieurs centres (un, le plus rapide,
// tous, ou la chaîne d'alerte avec ses probabilités), les engins qui roulent sur le vrai trajet,
// la chronologie de chaque étape depuis l'appel et les contraintes physiques rencontrées.
import type * as maplibregl from "maplibre-gl";
import { engins } from "./departs";
import { INTERDIT, lireGraphe, positionA, trajet, versCible, type Graphe, type Trajet } from "./routeur";

export interface Dependances {
  map: maplibregl.Map;
  centres: { nom: string; type: string; lon: number; lat: number; commune?: string; dispo?: Record<string, unknown> }[];
  hyp: any;
  modele: () => Promise<any>;
  mission: () => string;
  creneau: () => number;
  delaiDepart: (centre: number, mission: string) => number; // minutes
  minSec: (s: number) => string;
  pct: (v: number, d?: number) => string;
  libelleAdresse: (i: number) => Promise<string>;
  communeAdresse: (i: number) => Promise<string>;
  /** Plan de déploiement officiel de la commune de l'adresse (plan.json), s'il est lisible. */
  planAdresse: (i: number) => Promise<Record<string, number | null> | undefined>;
  normaliser: (s: string) => string;
}

interface Unite {
  centre: number; couleur: string; trajet: Trajet;
  etapes: { nom: string; debut: number; fin: number; classe: string }[]; // secondes depuis l'appel
  arrivee: number; pArmer?: number; probaPartir?: number; detourPL?: number;
  echec?: boolean; // chaîne d'alerte : alerté, mais pas d'équipage disponible
  prompt?: boolean; // CPI de la commune, parti en prompt secours
  alerte?: string; // information publique à afficher (ex. CPI classé rouge au contrôle)
}

const BASE = `${import.meta.env.BASE_URL}donnees/simulation/`;
// Couleurs des engins : ordre fixe de la palette catégorielle (jamais recyclé au-delà de 8).
const COULEURS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"];

let graphe: Graphe | undefined;
let acces: { noeud: Int32Array; secondes: Uint16Array } | undefined;
let accesCentres: Record<string, { noeud: number; acces_s: number }> = {};
let unites: Unite[] = [];
let cibleAdresse = -1;
let maxT = 1800;

export async function charger(): Promise<{ graphe: Graphe; acces: { noeud: Int32Array; secondes: Uint16Array }; accesCentres: Record<string, { noeud: number; acces_s: number }> }> {
  if (graphe) return { graphe, acces: acces!, accesCentres };
  const [g, a, c] = await Promise.all([
    fetch(`${BASE}graphe.bin`).then((r) => r.arrayBuffer()),
    fetch(`${BASE}acces.bin`).then((r) => r.arrayBuffer()),
    fetch(`${BASE}centres.json`).then((r) => r.json()),
  ]);
  graphe = lireGraphe(g);
  const n = a.byteLength / 6;
  acces = { noeud: new Int32Array(a, 0, n), secondes: new Uint16Array(a, n * 4, n) };
  accesCentres = c;
  return { graphe, acces, accesCentres };
}

/** Petit camion dessiné dans un canevas (pas d'image externe : fonctionne hors ligne). */
function iconeCamion(couleurCaisse: string, croix: boolean): ImageData {
  const L = 44, H = 26;
  const cv = document.createElement("canvas"); cv.width = L; cv.height = H;
  const x = cv.getContext("2d")!;
  x.fillStyle = "#0b0b0b"; x.beginPath(); x.arc(11, 21, 4, 0, 7); x.arc(33, 21, 4, 0, 7); x.fill();
  x.fillStyle = couleurCaisse; x.strokeStyle = "#0b0b0b"; x.lineWidth = 1.5;
  x.beginPath(); x.roundRect(2, 3, 28, 16, 3); x.fill(); x.stroke();
  x.beginPath(); x.roundRect(30, 7, 12, 12, 3); x.fill(); x.stroke();
  x.fillStyle = "#cde2fb"; x.fillRect(33, 9, 7, 5);
  if (croix) { x.fillStyle = "#ffffff"; x.fillRect(13, 6, 4, 10); x.fillRect(10, 9, 10, 4); }
  else { x.fillStyle = "#ffffff"; x.fillRect(5, 6, 22, 2); }
  return x.getImageData(0, 0, L, H);
}

export function preparerCouches(d: Dependances) {
  const { map } = d;
  if (map.getSource("sim-trajets")) return;
  map.addImage("camion-vsav", iconeCamion("#d03b3b", true));
  map.addImage("camion-fpt", iconeCamion("#d03b3b", false));
  map.addImage("vide", { width: 1, height: 1, data: new Uint8Array(4) });
  map.addSource("sim-trajets", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addSource("sim-engins", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addSource("engins-theoriques", { type: "geojson", data: enginsTheoriques(d) });
  map.addLayer({ id: "sim-trajets", type: "line", source: "sim-trajets",
    paint: { "line-color": ["get", "couleur"], "line-width": 4, "line-opacity": 0.85 } });
  map.addLayer({ id: "engins-theoriques", type: "symbol", source: "engins-theoriques", minzoom: 9, layout: {
    visibility: "none", "icon-image": "camion-vsav", "icon-size": 0.6, "icon-allow-overlap": true, "icon-offset": [0, -26],
    "text-field": ["get", "texte"], "text-font": ["Noto Sans Regular"], "text-size": 10, "text-offset": [0, -3.6], "text-allow-overlap": false },
    paint: { "text-color": "#0b0b0b", "text-halo-color": "#ffffff", "text-halo-width": 1.5 } });
  map.addLayer({ id: "sim-engins", type: "symbol", source: "sim-engins", layout: {
    "icon-image": ["get", "icone"], "icon-size": 0.8, "icon-allow-overlap": true, "icon-ignore-placement": true,
    "text-field": ["get", "texte"], "text-font": ["Noto Sans Bold"], "text-size": 11, "text-offset": [0, 1.6], "text-allow-overlap": true },
    paint: { "text-color": "#0b0b0b", "text-halo-color": "#ffffff", "text-halo-width": 2 } });
}

/** Engins placés (en théorie) dans leur caserne, selon l'hypothèse « engins par centre ». */
function enginsTheoriques(d: Dependances): GeoJSON.FeatureCollection {
  return { type: "FeatureCollection", features: d.centres.map((c, i) => {
    if (c.type === "VOISIN") return null;
    const vsav = c.type === "CPI" ? (c.dispo?.suap ? 1 : 0) : engins(d.hyp, "suap", c.type, i);
    const fpt = engins(d.hyp, "incendie", c.type, i);
    const texte = [vsav ? `${vsav} VSAV` : "", fpt ? `${fpt} FPT` : "", c.type === "CPI" && !vsav ? "véhicule de 1er secours" : ""].filter(Boolean).join(" · ");
    return { type: "Feature", properties: { texte }, geometry: { type: "Point", coordinates: [c.lon, c.lat] } } as GeoJSON.Feature;
  }).filter(Boolean) as GeoJSON.Feature[] };
}

/** Lance la simulation vers l'adresse `adresse` ; `qui` : plus_rapide | centre | tous | chaine. */
export async function simuler(d: Dependances, adresse: number, qui: string, centreChoisi: number, avecCpi = true): Promise<string> {
  await charger();
  const g = graphe!, a = acces!;
  const modele = await d.modele();
  const mission = d.mission(), s = d.creneau();
  const profil = d.hyp.missions[mission].profil as "vl" | "pl";
  const cible = a.noeud[adresse], accesAdr = a.secondes[adresse];
  const arbre = versCible(g, cible, profil);
  const arbreLibre = profil === "pl" ? versCible(g, cible, "pl_libre") : undefined;
  const et = d.hyp.etapes;
  const traitement = et.decroche_s + et.questionnement_s + et.decision_alerte_s;
  const engages: number[] = modele.missions[mission].centres.filter((c: number) => d.centres[c].type !== "VOISIN");

  // Temps de route de chaque centre engagé par la mission.
  const route = (c: number) => {
    const ac = accesCentres[String(c)];
    if (!ac || !Number.isFinite(arbre.dist[ac.noeud])) return Infinity;
    return ac.acces_s + arbre.dist[ac.noeud] + accesAdr;
  };
  const arrivee = (c: number) => traitement + d.delaiDepart(c, mission) * 60 + route(c);
  // Seuls les centres du SDIS 70 qui peuvent être premier appelé (CI et CIP) font la chaîne ; les CPI
  // partent à part, en prompt secours (plus bas). Même règle que la carte (calcul/couverture.py).
  const role = (c: number) => modele.regles.role[c] ?? 0;
  const premierPossible = (c: number) => role(c) === 0 || role(c) === 3;
  // Premier appelé du plan officiel (RO 2024, annexe 4) pour la commune et la mission : il ouvre la chaîne,
  // même s'il n'est pas le plus rapide. À défaut (commune illisible, autre département), le plus rapide.
  const plan = await d.planAdresse(adresse);
  const cPlan = plan?.[d.hyp.missions[mission].plan] ?? -1;
  const planOk = cPlan >= 0 && engages.includes(cPlan) && Number.isFinite(route(cPlan));
  let choix: number[];
  if (qui === "centre") choix = [centreChoisi];
  else {
    const tries = engages.filter((c) => premierPossible(c) && Number.isFinite(route(c)) && c !== cPlan).sort((x, y) => arrivee(x) - arrivee(y));
    if (qui === "chaine" && planOk) {
      // Second appel : le centre de 2e appel du plan (annexe 4) passe avant les autres, s'il est lisible.
      const k2 = tries.indexOf(plan?.[`${d.hyp.missions[mission].plan}2`] ?? -1);
      if (k2 > 0) tries.unshift(...tries.splice(k2, 1));
      tries.unshift(cPlan);
    }
    else if (planOk) { // hors chaîne : à sa place dans l'ordre d'arrivée
      const k = tries.findIndex((c) => arrivee(c) > arrivee(cPlan));
      tries.splice(k < 0 ? tries.length : k, 0, cPlan);
    }
    choix = qui === "plus_rapide" ? tries.slice(0, 1) : tries.slice(0, 8);
  }

  const k = modele.missions[mission].centres;
  const pArmer = (c: number) => { const i = k.indexOf(c); return i >= 0 ? modele.missions[mission].p[i][s] : 0; };
  const appel = () => [
    { nom: "Décroché", debut: 0, fin: et.decroche_s, classe: "e-appel" },
    { nom: "Questionnement de l'appelant", debut: et.decroche_s, fin: et.decroche_s + et.questionnement_s, classe: "e-appel" },
    { nom: "Décision et déclenchement", debut: et.decroche_s + et.questionnement_s, fin: traitement, classe: "e-appel" },
  ];
  let personne = 1;
  unites = [];
  // Chaîne d'alerte vécue, tirée au sort selon la disponibilité de chaque centre :
  //  1. le premier appelé (celui du plan, à défaut le plus rapide) part avec sa probabilité d'avoir l'équipage ;
  //  2. sinon, le CTA engage en second appel les moyens suivants, tous en même temps (SIOP), après la
  //     pénalité de second appel, ou aussitôt si le premier appelé est un CIP de garde (engin déjà dehors) ;
  //  3. parmi eux, le premier qui arrive avec un équipage est retenu.
  const pen = modele.penalite_min * 60;
  let t2 = traitement; // instant du second appel
  for (let rang = 0; rang < choix.length; rang++) {
    const c = choix[rang];
    const ac = accesCentres[String(c)];
    const tr = ac ? trajet(g, arbre, ac.noeud, profil) : undefined;
    if (!tr) continue;
    const dep = d.delaiDepart(c, mission) * 60;
    const p = pArmer(c);
    const t0 = qui === "chaine" && rang > 0 ? t2 : traitement;
    const enGarde = role(c) === 3 && dep === modele.regles.garde_min * 60;
    if (qui === "chaine" && Math.random() >= p) {
      const finEchec = rang === 0 ? (enGarde ? traitement + et.transmission_bip_s : traitement + pen) : t0 + dep;
      unites.push({ centre: c, couleur: "#898781", trajet: tr, echec: true, pArmer: p, probaPartir: personne * p, arrivee: Infinity, etapes: [
        ...appel(),
        ...(t0 > traitement ? [{ nom: "Attente : le premier appelé ne part pas, second appel", debut: traitement, fin: t0, classe: "e-attente" }] : []),
        { nom: "Bips (RDA²)", debut: t0, fin: t0 + et.transmission_bip_s, classe: "e-alerte" },
        { nom: enGarde && rang === 0 ? "Engin déjà engagé ailleurs : le CTA le sait, second appel aussitôt" : "Personne ne répond : pas d'équipage disponible",
          debut: t0 + et.transmission_bip_s, fin: Math.max(finEchec, t0 + et.transmission_bip_s + 1), classe: "e-retard" },
      ] });
      personne *= 1 - p;
      if (rang === 0) t2 = enGarde ? traitement : traitement + pen;
      continue;
    }
    const etapes: Unite["etapes"] = appel();
    let t = traitement;
    if (t0 > traitement) { etapes.push({ nom: "Attente : le premier appelé ne part pas, second appel", debut: t, fin: t0, classe: "e-attente" }); t = t0; }
    etapes.push({ nom: "Bips (RDA²)", debut: t, fin: t + et.transmission_bip_s, classe: "e-alerte" });
    const rass = Math.max(0, dep - et.transmission_bip_s - et.habillage_depart_s);
    etapes.push({ nom: d.centres[c].type === "CIP" && dep <= 150 ? "Équipe de garde : rejoindre l'engin" : "Les volontaires rejoignent la caserne", debut: t + et.transmission_bip_s, fin: t + et.transmission_bip_s + rass, classe: "e-rassemblement" });
    etapes.push({ nom: "Habillage, armement, départ", debut: t + dep - et.habillage_depart_s, fin: t + dep, classe: "e-habillage" });
    const debutTrajet = t + dep;
    const total = tr.tempsCumule[tr.tempsCumule.length - 1] + ac.acces_s + accesAdr;
    etapes.push({ nom: "Trajet", debut: debutTrajet, fin: debutTrajet + total, classe: "e-trajet" });
    // La probabilité d'avoir l'équipage est affichée dans tous les modes : hors chaîne, le départ est le meilleur cas.
    const u: Unite = { centre: c, couleur: COULEURS[unites.length % 8], trajet: tr, etapes, arrivee: debutTrajet + total, pArmer: p };
    if (qui === "chaine") { u.probaPartir = personne * p; personne *= 1 - p; }
    unites.push(u);
    if (arbreLibre && Number.isFinite(arbreLibre.dist[ac.noeud])) u.detourPL = arbre.dist[ac.noeud] - arbreLibre.dist[ac.noeud];
    if (qui === "chaine") break; // le premier qui part (dans l'ordre d'arrivée) : la chaîne s'arrête
  }
  // Prompt secours : le CPI conventionné pour la commune (plan officiel ; à défaut, le CPI installé dans
  // la commune) part en même temps (convention CPI : 2 pompiers pour un secours à personne, 3 pour un
  // feu), avec sa propre probabilité d'avoir l'équipage.
  if (avecCpi) {
    const commune = d.normaliser(await d.communeAdresse(adresse));
    const cpi = plan?.cpi != null && d.centres[plan.cpi].type === "CPI" ? plan.cpi
      : d.centres.findIndex((c) => c.type === "CPI" && d.normaliser(c.commune ?? "") === commune);
    const ac = cpi >= 0 ? accesCentres[String(cpi)] : undefined;
    const arbreVL = ac ? versCible(g, cible, "vl") : undefined;
    const tr = ac && arbreVL ? trajet(g, arbreVL, ac.noeud, "vl") : undefined;
    if (tr && !unites.some((u) => u.centre === cpi)) {
      const ps = modele.missions.premier_secours;
      const kk = ps.centres.indexOf(cpi);
      const p = kk >= 0 ? ps.p[kk][s] : 0;
      const dep = (kk >= 0 ? ps.d[kk][s] : d.hyp.delai_depart_min.cpi.valeur) * 60;
      // Le classement « rouge » du contrôle 2025 porte sur les équipements de lutte contre l'incendie
      // (CA-2025-71) : il bloque le CPI pour un feu, pas pour un secours à personne.
      const classeRouge = (d.centres[cpi] as any).controle_2025?.conformite === "rouge";
      const rouge = classeRouge && mission === "incendie";
      const alerte = classeRouge
        ? (rouge ? `classé « rouge » au contrôle 2025 (CA-2025-71 : « véhicule à remplacer »). Hypothèse retenue : pas d'engagement en sécurité sur un feu`
                 : `classé « rouge » au contrôle 2025 (CA-2025-71 : « véhicule à remplacer »). Hypothèse retenue : le classement porte sur l'engin incendie, le CPI peut partir en secours à personne`)
        : undefined;
      const appel = [
        { nom: "Décroché", debut: 0, fin: et.decroche_s, classe: "e-appel" },
        { nom: "Questionnement de l'appelant", debut: et.decroche_s, fin: et.decroche_s + et.questionnement_s, classe: "e-appel" },
        { nom: "Décision et déclenchement", debut: et.decroche_s + et.questionnement_s, fin: traitement, classe: "e-appel" },
      ];
      const part = qui === "chaine" ? !rouge && Math.random() < p : !rouge;
      const couleur = COULEURS[unites.length % 8];
      if (!part) {
        unites.push({ centre: cpi, couleur: "#898781", trajet: tr, echec: true, prompt: true, pArmer: p, arrivee: Infinity, alerte, etapes: [...appel,
          { nom: "Bips (RDA²)", debut: traitement, fin: traitement + et.transmission_bip_s, classe: "e-alerte" },
          { nom: rouge ? "Non engagé sur un feu : CPI classé rouge au contrôle" : "Personne ne répond : pas d'équipage disponible", debut: traitement + et.transmission_bip_s, fin: traitement + dep, classe: "e-retard" }] });
      } else {
        const total = tr.tempsCumule[tr.tempsCumule.length - 1] + ac!.acces_s + accesAdr;
        const rass = Math.max(0, dep - et.transmission_bip_s - et.habillage_depart_s);
        unites.push({ centre: cpi, couleur, trajet: tr, prompt: true, pArmer: p, alerte, arrivee: traitement + dep + total, etapes: [...appel,
          { nom: "Bips (RDA²)", debut: traitement, fin: traitement + et.transmission_bip_s, classe: "e-alerte" },
          { nom: "Les pompiers du CPI rejoignent la caserne", debut: traitement + et.transmission_bip_s, fin: traitement + et.transmission_bip_s + rass, classe: "e-rassemblement" },
          { nom: "Habillage, départ", debut: traitement + dep - et.habillage_depart_s, fin: traitement + dep, classe: "e-habillage" },
          { nom: "Trajet (prompt secours)", debut: traitement + dep, fin: traitement + dep + total, classe: "e-trajet" }] });
      }
    }
  }
  cibleAdresse = adresse;
  dessinerTrajets(d);
  return await rapport(d, qui);
}

function dessinerTrajets(d: Dependances) {
  (d.map.getSource("sim-trajets") as maplibregl.GeoJSONSource).setData({ type: "FeatureCollection",
    features: unites.filter((u) => !u.echec).map((u) => ({ type: "Feature", properties: { couleur: u.couleur }, geometry: { type: "LineString", coordinates: u.trajet.coords } })) });
  positionner(d, 0);
}

/** Cadre la carte sur les trajets et les centres, dans la zone laissée libre par la chronologie et le chrono. */
export function cadrer(d: Dependances, marges: { top: number; bottom: number; left: number; right: number }) {
  const tous = unites.flatMap((u) => (u.echec ? [u.trajet.coords[0]] : u.trajet.coords));
  if (!tous.length) return;
  const lons = tous.map((c) => c[0]), lats = tous.map((c) => c[1]);
  d.map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: marges, maxZoom: 13, duration: 800 });
}

/** Place chaque engin à T secondes après l'appel. */
export function positionner(d: Dependances, T: number) {
  const icone = d.hyp.missions[d.mission()].profil === "pl" ? "camion-fpt" : "camion-vsav";
  const features = unites.map((u) => {
    if (u.echec) {
      const alerte = u.etapes.find((e) => e.classe === "e-alerte")!;
      const etat = T < alerte.debut ? "en attente" : T < alerte.fin ? "bips" : "pas d'équipage";
      return { type: "Feature", properties: { icone: "vide", texte: `${d.centres[u.centre].nom} · ${etat}` },
        geometry: { type: "Point", coordinates: u.trajet.coords[0] } } as GeoJSON.Feature;
    }
    const trajetE = u.etapes[u.etapes.length - 1];
    const enRoute = T >= trajetE.debut;
    const arrive = T >= u.arrivee;
    const pos = enRoute ? positionA(u.trajet, T - trajetE.debut) : u.trajet.coords[0];
    const etat = arrive ? "sur place" : enRoute ? "en route" : (u.etapes.find((e) => T >= e.debut && T < e.fin)?.nom ?? "").toLowerCase();
    return { type: "Feature", properties: { icone, texte: `${d.centres[u.centre].nom} · ${etat}` },
      geometry: { type: "Point", coordinates: pos } } as GeoJSON.Feature;
  });
  (d.map.getSource("sim-engins") as maplibregl.GeoJSONSource).setData({ type: "FeatureCollection", features });
  const repere = document.getElementById("repere-sim");
  const max = maxT || 1;
  // Le repère suit la zone des barres (après la colonne des noms de 290 px + 8 px d'écart).
  if (repere) repere.style.left = `calc(298px + (100% - 298px) * ${Math.min(1, T / max)})`;
}

export function effacer(d: Dependances) {
  unites = [];
  for (const s of ["sim-trajets", "sim-engins"]) (d.map.getSource(s) as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [] });
}

/** Chronologie (une ligne par engin) et contraintes rencontrées. */
async function rapport(d: Dependances, qui: string): Promise<string> {
  const lieu = await d.libelleAdresse(cibleAdresse);
  if (!unites.length) return `<p>Aucun centre engagé par cette mission n'atteint ${lieu} en moins d'une heure.</p>`;
  const tirage = qui === "chaine"
    ? `<p class="gantt-tete tirage">Un déroulé possible, tiré au sort selon la disponibilité de chaque centre à cette heure. « Rejouer » en tire un autre.
       ${unites.some((u) => !u.echec) ? `Probabilité de ce déroulé exact : ${d.pct(100 * unites.reduce((a, u) => a * (u.echec ? 1 - (u.pArmer ?? 0) : (u.pArmer ?? 0)), 1), 1)}.` : "Aucun centre n'a d'équipage : il faudrait aller plus loin dans la liste."}</p>` : "";
  const max = Math.max(...unites.map((u) => (u.echec ? u.etapes[u.etapes.length - 1].fin : u.arrivee))) * 1.04;
  maxT = Math.ceil(max);
  const lignes = unites.map((u) => {
    const barres = u.etapes.map((e) => `<span class="${e.classe}" style="left:${(100 * e.debut) / max}%;width:${(100 * (e.fin - e.debut)) / max}%${e.classe === "e-trajet" ? `;background:${u.couleur}` : ""}"
      title="${e.nom} : ${d.minSec(e.fin - e.debut)} (de ${d.minSec(e.debut)} à ${d.minSec(e.fin)})"></span>`).join("");
    const c = u.trajet.contraintes;
    const liste = [
      c.passagesNiveau ? `${c.passagesNiveau} passage${c.passagesNiveau > 1 ? "s" : ""} à niveau` : "",
      c.feux ? `${c.feux} feu${c.feux > 1 ? "x" : ""}` : "",
      c.ralentisseurs ? `${c.ralentisseurs} ralentisseur${c.ralentisseurs > 1 ? "s" : ""}` : "",
      c.barrieres ? `${c.barrieres} barrière${c.barrieres > 1 ? "s" : ""} à ouvrir` : "",
      c.gues ? `${c.gues} gué${c.gues > 1 ? "s" : ""}` : "",
      c.nonRevetuM > 50 ? `${Math.round(c.nonRevetuM)} m de chemin non revêtu` : "",
      u.detourPL && u.detourPL > 30 ? `détour imposé au poids lourd (voie trop basse, trop étroite, limitée en poids ou interdite) : +${d.minSec(u.detourPL)}` : "",
    ].filter(Boolean);
    const proba = u.pArmer !== undefined ? `<small title="Part du temps où ce centre a l'équipage, à cette heure">équipage ${d.pct(100 * u.pArmer, 0)}</small>` : "";
    return `<div class="gantt-ligne"><div class="gantt-nom"><span class="pastille" style="background:${u.couleur}"></span>${d.centres[u.centre].nom}${u.prompt ? " (CPI, prompt secours)" : ""}
        <strong>${u.echec ? "ne part pas" : d.minSec(u.arrivee)}</strong>${proba}</div>
      <div class="gantt-barre">${barres}</div>
      <div class="gantt-detail">${u.alerte ? `<strong class="negatif">${u.alerte}.</strong><br>` : ""}${u.etapes.map((e) => `${e.nom} ${d.minSec(e.fin - e.debut)}`).join(" · ")}${liste.length ? `<br>Sur le trajet : ${liste.join(", ")}.` : ""}</div></div>`;
  }).join("");
  const titre: Record<string, string> = { plus_rapide: "Le centre le plus rapide", centre: "Le centre choisi", tous: "Tous les centres engagés (8 au plus)", chaine: "La chaîne d'alerte" };
  return `${tirage}<div class="gantt-tete"><strong>${lieu}</strong> · ${titre[qui]} · ${d.hyp.missions[d.mission()].nom}</div>
    <div class="gantt-legende"><span class="e-appel"></span>Appel et traitement ${qui === "chaine" ? '<span class="e-attente"></span>Attente <span class="e-retard"></span>Pas d\'équipage' : ""}
      ${qui === "chaine" ? "" : "<!-- -->"}<span class="e-alerte"></span>Bips <span class="e-rassemblement"></span>Rassemblement <span class="e-habillage"></span>Habillage, départ <span class="e-trajet"></span>Trajet (couleur de l'engin sur la carte)</div>
    <div class="gantt"><div id="repere-sim" class="gantt-repere"></div>${lignes}</div>
    <p class="source">Trajet : OpenStreetMap avec ses contraintes (hauteurs, poids, largeurs, interdictions aux poids lourds, barrières,
      passages à niveau, feux, ralentisseurs, gués, chemins non revêtus). Non pris en compte : pentes non déclarées, trafic, météo.
      Durées des étapes : page Méthodologie. Engins positionnés en théorie dans leur caserne.</p>`;
}

export { INTERDIT };

/** Durée totale de la simulation (secondes depuis l'appel). */
export function dureeMax(): number { return maxT; }

/** Engins de la simulation : centre, et probabilité qu'il parte (chaîne d'alerte). */
export function unitesSimulees(): { centre: number; probaPartir?: number; arrivee: number }[] {
  return unites.filter((u) => !u.echec).map((u) => ({ centre: u.centre, probaPartir: u.probaPartir, arrivee: u.arrivee }));
}

/** Fil des événements, dans l'ordre : l'appel, puis pour chaque engin ses étapes et son arrivée. */
export function evenements(d: Dependances): { t: number; texte: string; couleur?: string }[] {
  if (!unites.length) return [];
  const ev: { t: number; texte: string; couleur?: string }[] = [];
  const e0 = unites[0].etapes;
  ev.push({ t: 0, texte: "Appel au 18 ou au 112 : le CTA décroche" });
  ev.push({ t: e0[0].fin, texte: "L'opérateur questionne l'appelant" });
  ev.push({ t: e0[1].fin, texte: "Décision : engins choisis, alerte déclenchée" });
  for (const u of unites) {
    const nom = d.centres[u.centre].nom;
    for (const e of u.etapes.slice(3)) {
      if (e.classe === "e-attente") continue;
      const texte = e.classe === "e-retard" ? `${nom} : ${e.nom.toLowerCase()}`
        : e.classe === "e-alerte" ? `${nom} : les bips sonnent`
        : e.classe === "e-rassemblement" ? `${nom} : ${e.nom.toLowerCase()}`
        : e.classe === "e-habillage" ? `${nom} : habillage, armement`
        : `${nom} : l'engin part`;
      ev.push({ t: e.debut, texte, couleur: u.couleur });
    }
    if (!u.echec) ev.push({ t: u.arrivee, texte: `${nom} : sur place`, couleur: u.couleur });
  }
  return ev.sort((a, b) => a.t - b.t);
}
