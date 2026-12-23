// Écran « Indicateurs par centre ». Sans framework, comme la carte.
// Le navigateur ne calcule rien : il lit les fichiers JSON précalculés par calcul/indicateurs.py
// (web/public/donnees/indicateurs/). Deux natures de chiffres, toujours étiquetées :
//   - « Officiel » : séries publiques du SDACR 2026, avec la page source ;
//   - « Simulé » : calculé sur le jeu simulé au format ObSIS (bandeau rouge permanent).
// Le jour où l'extraction réelle du SDIS remplace le jeu simulé, la nature passe à « reel » dans
// meta.json : l'étiquette change, l'écran ne change pas.
import { dessinerCourbe } from "../shared/courbe";

const BASE = `${import.meta.env.BASE_URL}donnees/indicateurs/`;

// --- Types des fichiers lus ---------------------------------------------------------------------
type Valeur = number | string | null; // « < 11 » quand le secret statistique s'applique
interface Case { v: Valeur; n: Valeur }
interface PointMois { mois: string; v: Valeur; n: Valeur }
interface PointAn { annee: number; valeur: number }
interface Objectif { valeur: number | null; nature: string; libelle: string; valeur_mensuelle?: number }
interface Tuile {
  id: string; nom: string; unite: string; sens: string; catalogue: string; aide: string;
  simule: { serie: PointMois[]; annee: Case };
  officiel: { serie: PointAn[]; source: string } | null; officiel_note?: string;
  objectif: Objectif | null;
}
interface Meta {
  nature: "simule" | "reel"; libelle_nature: string; source: string; periode_debut: string; periode_fin: string;
  date_extraction: string; date_extraction_libelle: string; calcule_le: string; seuil_secret: number;
  import: { verdict: string; statut: string; date: string; bloquants: number; attentions: number } | null;
}
interface CentreResume {
  code: string; nom: string; type: string; zone: string;
  chiffres: Record<string, Case | null>;
  officiel: { non_reponse: number | null; effectif_moyen: number | null };
}
interface Fiche {
  code: string; nom: string; type: string; zone: string; commune: string; engins: string[];
  chiffres: Record<string, Case | null>;
  officiel: {
    non_reponse: { sollicitations: number; non_assurees: number; taux: number; source: string } | null;
    spv: { "2020": number | null; "2026": number | null; source: string } | null;
    eor: number | null;
    dispo: (Record<string, (number | null)[]> & { source: string }) | null;
  };
  dispo_7x48: (number | null)[][]; depart_2x48: Case[][]; depart_2x12: Case[][];
  armable: Record<string, { semaine: (number | null)[]; "week-end": (number | null)[] }>;
  evolution: Record<string, any>[];
  voisins: { code: string; nom: string; remplacements: Valeur; delai_moyen: Valeur }[];
  equite: Equite;
}
interface Equite {
  volontaires: number; heures_total: number; mediane_heures: number | null; part_top10: number | null;
  plus_de_600h_garde: number; plus_de_600h_total: number;
  tranches?: { de: number; a: number | null; volontaires: number; part_volontaires: number | null; part_heures: number | null }[];
}

// --- Chargement (une fois par fichier) -----------------------------------------------------------
const cache = new Map<string, Promise<any>>();
function lire<T = any>(nom: string): Promise<T> {
  if (!cache.has(nom)) {
    cache.set(nom, fetch(BASE + nom).then((r) => {
      if (!r.ok) throw new Error(`${nom} : ${r.status}`);
      return r.json();
    }));
  }
  return cache.get(nom)!;
}

// --- Mise en forme -------------------------------------------------------------------------------
const ecran = document.getElementById("ecran") as HTMLElement;
const bulle = document.getElementById("infobulle") as HTMLElement;
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const MOIS_LONG = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const JOURS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];

const echapper = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Nombre au format français ; « < 11 » et les cases vides passent tels quels. */
function nb(v: Valeur | undefined, d = 1): string {
  if (v === null || v === undefined) return "n.d.";
  if (typeof v === "string") return v;
  return v.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
}
const num = (v: Valeur | undefined): number | null => (typeof v === "number" ? v : null);
const moisLibelle = (m: string, long = false) => {
  const [a, k] = m.split("-").map(Number);
  return `${(long ? MOIS_LONG : MOIS)[k - 1]} ${a}`;
};
const heureDe = (i: number) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
const puce = (nature: "simule" | "officiel" | "valider") =>
  nature === "simule" ? `<span class="puce puce-simule">${etat.libelleSimule}</span>`
    : nature === "officiel" ? `<span class="puce puce-officiel">Officiel</span>` : `<span class="puce puce-valider">Proposition à valider</span>`;
// Coupures permises seulement après « . » et « _ » dans les noms de champs (jamais au milieu d'un mot).
const code = (s: string) => `<code>${echapper(s).replace(/([._])/g, "$1<wbr>")}</code>`;

const etat = { libelleSimule: "Simulé", sourceSimule: "jeu simulé au format ObSIS", periode: "", annee: 2025, meta: null as Meta | null };

// --- Info-bulle partagée (heatmaps, étincelles, graphiques mensuels) ----------------------------
function montrerBulle(e: PointerEvent, html: string) {
  bulle.innerHTML = html;
  bulle.hidden = false;
  const l = Math.min(e.clientX + 12, window.innerWidth - bulle.offsetWidth - 8);
  bulle.style.left = `${Math.max(8, l)}px`;
  bulle.style.top = `${Math.max(8, e.clientY - bulle.offsetHeight - 10)}px`;
}
const cacherBulle = () => { bulle.hidden = true; };

// --- Graphique mensuel : une seule échelle, traits de 2 px, légende dès deux séries, info-bulle ---
interface SerieMois { nom: string; couleur: string; valeurs: (number | null)[] }
function courbeMois(cible: HTMLElement, titre: string, mois: string[], series: SerieMois[], unite: string, source: string,
  options: { objectif?: number; objectifLibelle?: string; hauteur?: number } = {}) {
  const L = 320, Ht = options.hauteur ?? 150, M = { g: 38, d: 10, h: 10, b: 22 };
  const toutes = series.flatMap((s) => s.valeurs).filter((v): v is number => v !== null);
  if (options.objectif !== undefined) toutes.push(options.objectif);
  if (!toutes.length) { cible.innerHTML = `<div class="courbe-titre">${titre}</div><p class="vide-msg">Pas de valeur publiable (secret statistique).</p>`; return; }
  let yMin = Math.min(0, ...toutes), yMax = Math.max(...toutes);
  if (yMax === yMin) yMax = yMin + 1;
  yMax = yMax + (yMax - yMin) * 0.1;
  const x = (i: number) => M.g + (mois.length === 1 ? 0.5 : i / (mois.length - 1)) * (L - M.g - M.d);
  const y = (v: number) => M.h + (1 - (v - yMin) / (yMax - yMin)) * (Ht - M.h - M.b);
  let svg = "";
  for (const k of [0, 0.5, 1]) {
    const v = yMin + k * (yMax - yMin);
    svg += `<line x1="${M.g}" x2="${L - M.d}" y1="${y(v)}" y2="${y(v)}" stroke="var(--trait)" stroke-width="1"/>`;
    svg += `<text x="${M.g - 5}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="var(--encre-2)">${nb(v, v < 10 && yMax < 20 ? 1 : 0)}</text>`;
  }
  if (options.objectif !== undefined) {
    const yo = y(options.objectif);
    svg += `<line x1="${M.g}" x2="${L - M.d}" y1="${yo}" y2="${yo}" stroke="var(--encre-2)" stroke-dasharray="4 3" stroke-width="1"/>`;
    svg += `<text x="${L - M.d}" y="${yo - 4}" font-size="10.5" text-anchor="end" fill="var(--encre-2)">${options.objectifLibelle ?? "objectif"}</text>`;
  }
  mois.forEach((m, i) => {
    if (mois.length <= 6 || i % 3 === 0) svg += `<text x="${x(i)}" y="${Ht - 5}" font-size="11" text-anchor="middle" fill="var(--encre-2)">${MOIS[Number(m.slice(5)) - 1]}</text>`;
  });
  for (const s of series) {
    // Une valeur masquée coupe la ligne : on ne relie jamais deux points à travers un trou.
    let d = "", leve = true;
    s.valeurs.forEach((v, i) => {
      if (v === null) { leve = true; return; }
      d += `${leve ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      leve = false;
    });
    svg += `<path d="${d}" fill="none" stroke="${s.couleur}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    s.valeurs.forEach((v, i) => {
      const seul = v !== null && (s.valeurs[i - 1] ?? null) === null && (s.valeurs[i + 1] ?? null) === null;
      if (seul) svg += `<circle cx="${x(i)}" cy="${y(v as number)}" r="3" fill="${s.couleur}"/>`;
    });
  }
  svg += `<line class="viseur" x1="0" x2="0" y1="${M.h}" y2="${Ht - M.b}" stroke="var(--encre-2)" stroke-width="1" visibility="hidden"/>`;
  svg += `<rect x="${M.g}" y="0" width="${L - M.g - M.d}" height="${Ht}" fill="transparent"/>`;
  const legende = series.length >= 2
    ? `<div class="courbe-legende">${series.map((s) => `<span><i style="background:${s.couleur}"></i>${s.nom}</span>`).join("")}</div>` : "";
  cible.innerHTML = `<div class="courbe-titre">${titre}</div>${legende}<svg viewBox="0 0 ${L} ${Ht}" role="img" aria-label="${echapper(titre)}">${svg}</svg><div class="courbe-source">${source}</div>`;
  const el = cible.querySelector("svg") as SVGSVGElement;
  const viseur = el.querySelector(".viseur") as SVGLineElement;
  el.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * L;
    const i = Math.max(0, Math.min(mois.length - 1, Math.round(((px - M.g) / (L - M.g - M.d)) * (mois.length - 1))));
    viseur.setAttribute("x1", String(x(i))); viseur.setAttribute("x2", String(x(i))); viseur.setAttribute("visibility", "visible");
    montrerBulle(e, `<strong>${moisLibelle(mois[i], true)}</strong><br>${series.map((s) => `${s.nom} : ${s.valeurs[i] === null ? "masqué ou n.d." : `${nb(s.valeurs[i], 1)} ${unite}`}`).join("<br>")}`);
  });
  el.addEventListener("pointerleave", () => { viseur.setAttribute("visibility", "hidden"); cacherBulle(); });
}

// --- Étincelle (12 mois) dans une tuile ------------------------------------------------------------
function etincelle(cible: HTMLElement, serie: PointMois[], unite: string) {
  const vals = serie.map((p) => num(p.v));
  const ok = vals.filter((v): v is number => v !== null);
  if (ok.length < 2) { cible.innerHTML = ""; return; }
  const L = 240, H = 46, m = 4;
  let lo = Math.min(...ok), hi = Math.max(...ok);
  if (hi === lo) { hi += 1; lo -= 1; }
  const x = (i: number) => m + (i / (serie.length - 1)) * (L - 2 * m);
  const y = (v: number) => m + (1 - (v - lo) / (hi - lo)) * (H - 2 * m);
  let d = "", leve = true;
  vals.forEach((v, i) => { if (v === null) { leve = true; return; } d += `${leve ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; leve = false; });
  const dernier = vals.length - 1;
  cible.innerHTML = `<svg viewBox="0 0 ${L} ${H}" preserveAspectRatio="none" role="img" aria-label="Évolution sur 12 mois">
    <path d="${d}" fill="none" stroke="var(--serie-1)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>
    ${vals[dernier] !== null ? `<circle cx="${x(dernier)}" cy="${y(vals[dernier] as number)}" r="3" fill="var(--serie-1)"/>` : ""}
    <line class="viseur" x1="0" x2="0" y1="0" y2="${H}" stroke="var(--encre-2)" stroke-width="1" vector-effect="non-scaling-stroke" visibility="hidden"/>
    <rect x="0" y="0" width="${L}" height="${H}" fill="transparent"/></svg>`;
  const el = cible.querySelector("svg") as SVGSVGElement;
  const viseur = el.querySelector(".viseur") as SVGLineElement;
  el.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    const i = Math.max(0, Math.min(serie.length - 1, Math.round(((e.clientX - r.left) / r.width) * (serie.length - 1))));
    viseur.setAttribute("x1", String(x(i))); viseur.setAttribute("x2", String(x(i))); viseur.setAttribute("visibility", "visible");
    montrerBulle(e, `<strong>${moisLibelle(serie[i].mois, true)}</strong> : ${nb(serie[i].v, unite === "interventions" ? 0 : 1)} ${unite} ${puce("simule")}`);
  });
  el.addEventListener("pointerleave", () => { viseur.setAttribute("visibility", "hidden"); cacherBulle(); });
}

// --- Heatmap (grille CSS) ------------------------------------------------------------------------
interface Palier { max: number; couleur: string; libelle: string }
function couleurPalier(v: number, paliers: Palier[]) {
  return (paliers.find((p) => v < p.max) ?? paliers[paliers.length - 1]).couleur;
}
function heatmap(cible: HTMLElement, o: {
  titre: string; lignes: string[]; valeurs: (Valeur | Case)[][]; paliers: Palier[]; unite: string; pasMinutes: number;
  bulle: (ligne: string, col: number, v: Valeur, n: Valeur) => string; source: string; masqueLegende?: boolean;
}) {
  const nCol = o.valeurs[0]?.length ?? 0;
  let html = `<div class="heatmap-titre">${o.titre}</div><div class="hm-grille" style="grid-template-columns: 36px repeat(${nCol}, minmax(0, 1fr))">`;
  o.valeurs.forEach((ligne, li) => {
    html += `<div class="hm-ligne">${o.lignes[li]}</div>`;
    ligne.forEach((c, ci) => {
      const v = c !== null && typeof c === "object" ? c.v : c;
      const cls = typeof v === "string" ? "hm-case masque" : v === null ? "hm-case vide" : "hm-case";
      const fond = typeof v === "number" ? ` style="background:${couleurPalier(v, o.paliers)}"` : "";
      html += `<div class="${cls}"${fond} data-l="${li}" data-c="${ci}"></div>`;
    });
  });
  html += `</div><div class="hm-axe" style="grid-template-columns: 36px repeat(4, 1fr)"><span></span><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span></div>`;
  html += `<div class="hm-legende">${o.paliers.map((p) => `<span><i style="background:${p.couleur}"></i>${p.libelle}</span>`).join("")}${
    o.masqueLegende ? `<span><i class="masque"></i>&lt; 11 interventions de secours à personne : masqué</span>` : ""}</div>`;
  html += `<p class="source">${o.source}</p>`;
  cible.innerHTML = html;
  cible.querySelector(".hm-grille")!.addEventListener("pointermove", (e) => {
    const t = (e.target as HTMLElement).closest(".hm-case") as HTMLElement | null;
    if (!t) { cacherBulle(); return; }
    const li = Number(t.dataset.l), ci = Number(t.dataset.c);
    const c = o.valeurs[li][ci];
    const v = c !== null && typeof c === "object" ? c.v : c;
    const n = c !== null && typeof c === "object" ? c.n : null;
    montrerBulle(e as PointerEvent, o.bulle(o.lignes[li], ci, v, n));
  });
  cible.querySelector(".hm-grille")!.addEventListener("pointerleave", cacherBulle);
}
const creneau = (col: number, pas: number) => {
  const d = col * pas, f = d + pas;
  const h = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return `${h(d)} - ${h(f)}`;
};

// Paliers de couleur (variables du thème) : rouge sous l'armement d'un VSAV (3), bleu au-dessus.
const PALIERS_DISPO: Palier[] = [
  { max: 1, couleur: "var(--div-1)", libelle: "moins de 1" },
  { max: 2, couleur: "var(--div-2)", libelle: "1 à 2" },
  { max: 3, couleur: "var(--div-3)", libelle: "2 à 3" },
  { max: 5, couleur: "var(--div-4)", libelle: "3 à 5" },
  { max: 8, couleur: "var(--div-5)", libelle: "5 à 8" },
  { max: Infinity, couleur: "var(--div-6)", libelle: "8 et plus" },
];
// Délai de départ : bleu quand c'est rapide, rouge quand c'est long (plus bas est mieux).
const PALIERS_DEPART: Palier[] = [
  { max: 4, couleur: "var(--div-6)", libelle: "moins de 4 min" },
  { max: 6, couleur: "var(--div-5)", libelle: "4 à 6" },
  { max: 8, couleur: "var(--div-4)", libelle: "6 à 8" },
  { max: 10, couleur: "var(--div-3)", libelle: "8 à 10" },
  { max: 12, couleur: "var(--div-2)", libelle: "10 à 12" },
  { max: Infinity, couleur: "var(--div-1)", libelle: "12 min et plus" },
];

// --- Bandeaux -------------------------------------------------------------------------------------
function bandeauSimule(visible: boolean) {
  const b = document.getElementById("bandeau-simule")!;
  b.hidden = !visible || etat.meta?.nature !== "simule";
}

function fraicheur(meta: Meta) {
  const f = document.getElementById("fraicheur")!;
  const ext = new Date(meta.date_extraction);
  const ageH = (Date.now() - ext.getTime()) / 3.6e6;
  const calc = new Date(meta.calcule_le).toLocaleDateString("fr-FR");
  const imp = meta.import ? ` · dernier import : ${meta.import.statut === "installe" ? "accepté" : "refusé"}${meta.import.attentions ? ` avec ${meta.import.attentions} réserve(s)` : ""}` : "";
  f.classList.remove("perime", "reserve");
  if (meta.nature === "simule") {
    f.innerHTML = `Données <strong>simulées</strong> au ${meta.date_extraction_libelle} (jeu fixe, période du ${meta.periode_debut} au ${meta.periode_fin})${imp} · calcul du ${calc}`;
  } else {
    // Données réelles : rouge au-delà de 36 heures, orange si l'import a été refusé.
    f.innerHTML = `Données au ${meta.date_extraction_libelle}${imp} · calcul du ${calc}${ageH > 36 ? " · <strong>plus de 36 heures : données anciennes</strong>" : ""}`;
    if (ageH > 36) f.classList.add("perime");
    else if (meta.import?.statut === "refuse") f.classList.add("reserve");
  }
}

function menuActif(nom: string) {
  document.querySelectorAll<HTMLAnchorElement>(".menu-ind a").forEach((a) => {
    if (a.dataset.ecran === nom) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
}

// =================================================================================================
// Écran 1 : tableau de bord du département (8 tuiles)
// =================================================================================================
async function ecranDepartement() {
  const d = await lire("departement.json");
  const tuiles: Tuile[] = d.tuiles;
  menuActif("departement");
  bandeauSimule(true);
  ecran.innerHTML = `<h1>Haute-Saône : tableau de bord</h1>
    <p class="chapeau">Pour chaque indicateur : la valeur du dernier mois et sa tendance sur 12 mois ${puce("simule")}, la série publiée par le SDIS ${puce("officiel")}
      quand elle existe, et l'écart à l'objectif. Cliquez sur le nom d'un indicateur pour ses statistiques détaillées : mois par mois, par zone et centre par centre.</p>
    <div class="tuiles" id="tuiles"></div>
    <h2>Délai de départ, demi-heure par demi-heure</h2>
    <p class="chapeau">L'indicateur central : le temps entre l'alerte d'un centre et le départ de son premier engin. Il mesure directement la disponibilité des volontaires.</p>
    <div class="graphes"><div class="courbe" id="courbe-depart"></div><div id="autres"></div></div>`;
  const zone = document.getElementById("tuiles")!;
  for (const t of tuiles) {
    const art = document.createElement("article");
    art.className = "tuile";
    const serie = t.simule.serie;
    const dernier = serie[serie.length - 1];
    const dec = t.unite === "interventions" ? 0 : t.unite === "%" ? 1 : 1;
    // Tendance : moyenne des 3 derniers mois comparée aux 3 premiers.
    const v = serie.map((p) => num(p.v));
    const moy = (a: (number | null)[]) => { const ok = a.filter((x): x is number => x !== null); return ok.length ? ok.reduce((s, x) => s + x, 0) / ok.length : null; };
    const debutM = moy(v.slice(0, 3)), finM = moy(v.slice(-3));
    let tendance = "";
    if (debutM !== null && finM !== null) {
      const ecart = finM - debutM;
      const rel = Math.abs(ecart) / Math.max(Math.abs(debutM), 1e-9);
      const sensMot = rel < 0.03 ? "stable" : ecart > 0 ? "en hausse" : "en baisse";
      tendance = `Tendance sur 12 mois : ${sensMot} (${ecart >= 0 ? "+" : ""}${nb(ecart, dec)} ${t.unite === "%" ? "point" : t.unite} entre le premier et le dernier trimestre)`;
    }
    // Écart à l'objectif (ou au repère), sur la valeur du mois.
    let objectif = "Pas d'objectif publié";
    if (t.objectif && t.objectif.valeur !== null) {
      const cible = t.objectif.valeur_mensuelle ?? t.objectif.valeur;
      const vm = num(dernier.v);
      const ecart = vm === null ? null : vm - cible;
      const mot = t.objectif.nature === "repere" ? "Repère" : t.objectif.nature === "deduit" ? "Objectif (déduit)" : "Objectif";
      objectif = `${mot} : ${echapper(t.objectif.libelle)}${t.objectif.valeur_mensuelle ? `, soit ${nb(cible, 0)} par mois` : ""}`;
      if (ecart !== null) {
        const bien = t.sens === "plus_bas_mieux" ? ecart <= 0 : ecart >= 0;
        objectif += ` · écart du mois : <strong>${ecart >= 0 ? "+" : ""}${nb(ecart, t.unite === "min" ? 2 : dec)} ${t.unite === "%" ? "point" : t.unite}</strong> (${bien ? "tenu" : "non tenu"})`;
      }
    }
    const off = t.officiel && t.officiel.serie.length
      ? `<p class="ligne-off">${puce("officiel")} <strong>${nb(t.officiel.serie[t.officiel.serie.length - 1].valeur, t.unite === "interventions" ? 0 : t.unite === "min" ? 2 : 1)}</strong> ${t.unite} en ${t.officiel.serie[t.officiel.serie.length - 1].annee}${
        t.officiel.serie.length > 1 ? ` (${t.officiel.serie[0].annee} : ${nb(t.officiel.serie[0].valeur, t.unite === "interventions" ? 0 : 2)})` : ""} · ${t.officiel.source}</p>`
      : `<p class="ligne-off">${puce("officiel")} ${echapper(t.officiel_note ?? "Non publié")}</p>`;
    art.innerHTML = `<h3><a href="#/indicateur/${t.id}">${t.nom}</a></h3>
      <p class="aide">${t.aide}</p>
      <div class="valeur-mois">${puce("simule")}<strong>${nb(dernier.v, dec)}</strong><span class="unite">${t.unite}</span><span class="periode">${moisLibelle(dernier.mois, true)} · année ${nb(t.simule.annee.v, dec)}</span></div>
      <div class="etincelle"></div>
      <p class="tendance">${tendance}</p>
      ${off}
      <p class="objectif">${objectif}</p>
      <p class="source">Simulé : ${etat.sourceSimule}, ${etat.periode}.</p>`;
    zone.appendChild(art);
    etincelle(art.querySelector(".etincelle") as HTMLElement, serie, t.unite);
  }
  const series = [
    { nom: "Semaine", valeurs: (d.delai_depart_48.semaine as Valeur[]).map((x) => num(x)), couleur: "var(--serie-1)" },
    { nom: "Week-end", valeurs: (d.delai_depart_48["week-end"] as Valeur[]).map((x) => num(x)), couleur: "var(--serie-2)" },
  ];
  // La courbe partagée (courbe.ts) est graduée de 0 à 100 : on y trace le délai en dixièmes de minute
  // ramenés sur 0-20 min, et l'info-bulle repasse en minutes. Plus simple : notre graphique à 48 points.
  courbe48(document.getElementById("courbe-depart")!, "Délai de départ médian, tous centres (min)", series, "min",
    `${etat.libelleSimule} : ${etat.sourceSimule}, ${etat.periode}. Heure de l'alerte du centre.`);
  const a = d.autres;
  document.getElementById("autres")!.innerHTML = `<table class="tableau"><thead><tr><th>Autres délais du département</th><th>Valeur</th></tr></thead><tbody>
    <tr><td>Décroché (moyenne)</td><td class="nombre">${nb(a.delai_decroche_s.v, 0)} s ${puce("simule")}</td></tr>
    <tr><td>Traitement de l'alerte (moyenne ; 90 % sous)</td><td class="nombre">${nb(a.traitement_alerte_s.v, 0)} s ; ${nb(a.traitement_alerte_p90_s.v, 0)} s</td></tr>
    <tr><td>Délai de départ (médiane ; 90 % sous)</td><td class="nombre">${nb(a.delai_depart_min.v, 1)} ; ${nb(a.delai_depart_p90_min.v, 1)} min</td></tr>
    <tr><td>Acheminement du 1er engin (moyenne)</td><td class="nombre">${nb(a.acheminement_min.v, 1)} min</td></tr>
    <tr><td>De l'appel à l'arrivée (moyenne)</td><td class="nombre">${nb(a.delai_intervention_min.v, 1)} min</td></tr>
    <tr><td>Taux d'atteinte, délai et effectif ${puce("valider")}</td><td class="nombre">${nb(a.taux_atteinte_pct.v, 1)} %</td></tr>
    <tr><td>Départs non assurés</td><td class="nombre">${nb(a.depart_non_assure_pct.v, 1)} %</td></tr>
    <tr><td>Durée d'engagement d'un engin (moyenne)</td><td class="nombre">${nb(a.duree_engagement_min.v, 0)} min</td></tr>
    <tr><td>Interventions sur la période</td><td class="nombre">${nb(a.interventions.v, 0)}</td></tr>
    </tbody></table><p class="source">${etat.libelleSimule} : ${etat.sourceSimule}, ${etat.periode}. Repère national 2024 : 14 min 46 s de l'appel à l'arrivée (DGSCGC).</p>`;
}

/** Courbe sur 48 demi-heures, en unité libre (minutes) : même rendu que courbeMois. */
function courbe48(cible: HTMLElement, titre: string, series: SerieMois[], unite: string, source: string) {
  const etiquettes = Array.from({ length: 48 }, (_, i) => heureDe(i));
  const L = 320, Ht = 150, M = { g: 34, d: 10, h: 10, b: 22 };
  const toutes = series.flatMap((s) => s.valeurs).filter((v): v is number => v !== null);
  const yMax = 2 * Math.ceil((Math.max(...toutes, 1) * 1.1) / 2); // pair : graduation du milieu entière
  const x = (i: number) => M.g + (i / 47) * (L - M.g - M.d);
  const y = (v: number) => M.h + (1 - v / yMax) * (Ht - M.h - M.b);
  let svg = "";
  for (const v of [0, yMax / 2, yMax]) {
    svg += `<line x1="${M.g}" x2="${L - M.d}" y1="${y(v)}" y2="${y(v)}" stroke="var(--trait)" stroke-width="1"/>`;
    svg += `<text x="${M.g - 5}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="var(--encre-2)">${nb(v, 0)}</text>`;
  }
  for (const h of [0, 6, 12, 18]) svg += `<text x="${x(h * 2)}" y="${Ht - 5}" font-size="11" text-anchor="middle" fill="var(--encre-2)">${h} h</text>`;
  for (const s of series) {
    let d = "", leve = true;
    s.valeurs.forEach((v, i) => { if (v === null) { leve = true; return; } d += `${leve ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; leve = false; });
    svg += `<path d="${d}" fill="none" stroke="${s.couleur}" stroke-width="2" stroke-linejoin="round"/>`;
  }
  svg += `<line class="viseur" x1="0" x2="0" y1="${M.h}" y2="${Ht - M.b}" stroke="var(--encre-2)" stroke-width="1" visibility="hidden"/>`;
  svg += `<rect x="${M.g}" y="0" width="${L - M.g - M.d}" height="${Ht}" fill="transparent"/>`;
  cible.innerHTML = `<div class="courbe-titre">${titre}</div><div class="courbe-legende">${series.map((s) => `<span><i style="background:${s.couleur}"></i>${s.nom}</span>`).join("")}</div>
    <svg viewBox="0 0 ${L} ${Ht}" role="img" aria-label="${echapper(titre)}">${svg}</svg><div class="courbe-source">${source}</div>`;
  const el = cible.querySelector("svg") as SVGSVGElement;
  const viseur = el.querySelector(".viseur") as SVGLineElement;
  el.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    const i = Math.max(0, Math.min(47, Math.round(((((e.clientX - r.left) / r.width) * L - M.g) / (L - M.g - M.d)) * 47)));
    viseur.setAttribute("x1", String(x(i))); viseur.setAttribute("x2", String(x(i))); viseur.setAttribute("visibility", "visible");
    montrerBulle(e, `<strong>${etiquettes[i]}</strong><br>${series.map((s) => `${s.nom} : ${s.valeurs[i] === null ? "masqué ou n.d." : `${nb(s.valeurs[i], 1)} ${unite}`}`).join("<br>")}`);
  });
  el.addEventListener("pointerleave", () => { viseur.setAttribute("visibility", "hidden"); cacherBulle(); });
}

// =================================================================================================
// Écran 2 : classement des centres
// =================================================================================================
interface Colonne { id: string; nom: string; unite: string; sens: "plus_bas_mieux" | "plus_haut_mieux" | "neutre"; dec: number; officiel?: (c: CentreResume) => number | null; offLib?: string; valider?: boolean }
const COLONNES: Colonne[] = [
  { id: "delai_depart", nom: "Délai de départ médian", unite: "min", sens: "plus_bas_mieux", dec: 1 },
  { id: "delai_depart_p90", nom: "Délai de départ, 90 % des départs sous", unite: "min", sens: "plus_bas_mieux", dec: 1 },
  { id: "non_reponse", nom: "Non-réponse en 1er appel", unite: "%", sens: "plus_bas_mieux", dec: 1, officiel: (c) => c.officiel.non_reponse, offLib: "SDACR p. 71", valider: true },
  { id: "depart_incomplet", nom: "Départs incomplets", unite: "%", sens: "plus_bas_mieux", dec: 1, valider: true },
  { id: "depart_non_assure", nom: "Départs non assurés", unite: "%", sens: "plus_bas_mieux", dec: 1 },
  { id: "armable_vsav", nom: "VSAV armable (part du temps)", unite: "%", sens: "plus_haut_mieux", dec: 1 },
  { id: "poj_jour", nom: "Pompiers déclarés le jour (moyenne)", unite: "", sens: "plus_haut_mieux", dec: 1, officiel: (c) => c.officiel.effectif_moyen, offLib: "effectif moyen, SDACR p. 75-76" },
  { id: "poj_nuit", nom: "Pompiers déclarés la nuit (moyenne)", unite: "", sens: "plus_haut_mieux", dec: 1, officiel: (c) => c.officiel.effectif_moyen, offLib: "effectif moyen, SDACR p. 75-76" },
  { id: "delai_sur_zone", nom: "Délai sur zone du secteur", unite: "min", sens: "plus_bas_mieux", dec: 1 },
  { id: "hors_delai", nom: "Hors délai sur le secteur", unite: "%", sens: "plus_bas_mieux", dec: 1 },
  { id: "carences", nom: "Carences sur le secteur", unite: "", sens: "plus_bas_mieux", dec: 0 },
  { id: "relevages", nom: "Relevages sur le secteur", unite: "", sens: "plus_bas_mieux", dec: 0 },
  { id: "premier_arrive_cpi", nom: "Premier arrivé sur sa commune (CPI)", unite: "%", sens: "plus_haut_mieux", dec: 1 },
  { id: "equite_top10", nom: "Part des heures des 10 % les plus présents", unite: "%", sens: "plus_bas_mieux", dec: 1 },
];
const choixClassement = { colonne: "delai_depart", type: "tous", tri: "valeur" as "valeur" | "nom", inverse: false };

async function ecranClassement() {
  const { centres } = await lire<{ centres: CentreResume[] }>("centres.json");
  menuActif("classement");
  bandeauSimule(true);
  ecran.innerHTML = `<h1>Classement des centres</h1>
    <p class="chapeau">Choisissez un indicateur ; cliquez sur un centre pour ouvrir sa fiche. Les valeurs ${puce("simule")} portent sur toute la période ;
      la colonne « Officiel » reprend le SDACR quand il publie l'équivalent.</p>
    <div class="controles">
      <label>Indicateur<select id="choix-indic">${COLONNES.map((c) => `<option value="${c.id}">${c.nom}</option>`).join("")}</select></label>
      <label>Centres<select id="choix-type"><option value="tous">Tous</option><option value="CIS">Corps départemental (CIP et CI)</option><option value="CPI">CPI</option></select></label>
    </div>
    <div id="tableau-classement" class="defile-tableau"></div>`;
  const selI = document.getElementById("choix-indic") as HTMLSelectElement;
  const selT = document.getElementById("choix-type") as HTMLSelectElement;
  selI.value = choixClassement.colonne;
  selT.value = choixClassement.type;
  const dessiner = () => {
    const col = COLONNES.find((c) => c.id === choixClassement.colonne)!;
    let liste = centres.filter((c) => choixClassement.type === "tous" || (choixClassement.type === "CPI" ? c.type === "CPI" : c.type !== "CPI"));
    liste = liste.filter((c) => c.chiffres[col.id] !== null && c.chiffres[col.id] !== undefined);
    const val = (c: CentreResume) => num(c.chiffres[col.id]?.v);
    liste.sort((a, b) => {
      if (choixClassement.tri === "nom") return a.nom.localeCompare(b.nom, "fr") * (choixClassement.inverse ? -1 : 1);
      const va = val(a), vb = val(b);
      if (va === null && vb === null) return a.nom.localeCompare(b.nom, "fr");
      if (va === null) return 1;
      if (vb === null) return -1;
      // Par défaut : les situations les plus fragiles d'abord.
      const s = col.sens === "plus_haut_mieux" ? va - vb : vb - va;
      return choixClassement.inverse ? -s : s;
    });
    const maxi = Math.max(...liste.map((c) => val(c) ?? 0), 1e-9);
    const avecOff = !!col.officiel;
    document.getElementById("tableau-classement")!.innerHTML = `<table class="tableau">
      <thead><tr><th><button data-tri="nom">Centre</button></th><th class="masque-mobile">Type</th>
        <th><button data-tri="valeur">${col.unite ? `Valeur (${col.unite})` : "Valeur"}</button> ${puce("simule")}</th>
        ${avecOff ? `<th>Officiel</th>` : ""}<th class="masque-mobile">Base</th></tr></thead>
      <tbody>${liste.map((c) => {
        const ch = c.chiffres[col.id]!;
        const v = num(ch.v);
        const off = col.officiel ? col.officiel(c) : null;
        return `<tr class="cliquable" data-code="${c.code}"><td><a href="#/centre/${c.code}">${echapper(c.nom)}</a></td>
          <td class="masque-mobile">${c.type}</td>
          <td class="nombre">${nb(ch.v, col.dec)}${v !== null ? `<span class="barre" style="width:${Math.max(2, (100 * v) / maxi)}%"></span>` : ""}</td>
          ${avecOff ? `<td class="nombre">${off === null ? "non publié" : nb(off, 1)}</td>` : ""}
          <td class="nombre masque-mobile">${ch.n === null ? "" : nb(ch.n, 0)}</td></tr>`;
      }).join("")}</tbody></table>
      <p class="source">${col.valider ? `${puce("valider")} définition à valider avec le SDIS 70. ` : ""}${etat.libelleSimule} : ${etat.sourceSimule}, ${etat.periode}.
        ${avecOff ? `Officiel : ${col.offLib}.` : ""} « Base » : nombre d'événements mesurés. « &lt; 11 » : secret statistique.</p>`;
    document.querySelectorAll<HTMLElement>("#tableau-classement tr.cliquable").forEach((tr) => tr.addEventListener("click", () => { location.hash = `#/centre/${tr.dataset.code}`; }));
    document.querySelectorAll<HTMLButtonElement>("#tableau-classement th button").forEach((b) => b.addEventListener("click", () => {
      const tri = b.dataset.tri as "valeur" | "nom";
      choixClassement.inverse = choixClassement.tri === tri ? !choixClassement.inverse : false;
      choixClassement.tri = tri;
      dessiner();
    }));
  };
  selI.addEventListener("change", () => { choixClassement.colonne = selI.value; choixClassement.tri = "valeur"; choixClassement.inverse = false; dessiner(); });
  selT.addEventListener("change", () => { choixClassement.type = selT.value; dessiner(); });
  dessiner();
}

// =================================================================================================
// Écran 3 : fiche centre
// =================================================================================================
function carteChiffre(libelle: string, valeur: string, comparaison = "", lien = "") {
  return `<div class="carte-chiffre"><div class="libelle">${lien ? `<a href="#/definitions/${lien}">${libelle}</a>` : libelle}</div>
    <div class="val">${valeur}</div>${comparaison ? `<div class="comparaison">${comparaison}</div>` : ""}</div>`;
}

let pasDepart: 30 | 120 = 120;

async function ecranCentre(codeCentre: string) {
  let f: Fiche;
  try { f = await lire<Fiche>(`centre/${encodeURIComponent(codeCentre)}.json`); } catch {
    ecran.innerHTML = `<h1>Centre introuvable</h1><p><a href="#/classement">Retour au classement</a></p>`;
    return;
  }
  menuActif("classement");
  bandeauSimule(true);
  const c = f.chiffres;
  const s = (cle: string, d = 1, unite = "") => { const x = c[cle]; return x ? `${nb(x.v, d)}${unite && typeof x.v === "number" ? ` <small>${unite}</small>` : ""}` : "n.d."; };
  const off = f.officiel;
  const typeLib = { CIP: "centre d'incendie et de secours principal", CI: "centre d'intervention", CPI: "centre de première intervention" }[f.type] ?? f.type;
  const cartes = [
    carteChiffre("Délai de départ médian", `${puce("simule")} ${s("delai_depart", 1, "min")}`, `90 % des départs en moins de ${nb(c.delai_depart_p90?.v, 1)} min`, "delai_depart"),
    carteChiffre("Non-réponse en 1er appel", `${puce("simule")} ${s("non_reponse", 1, "%")}`,
      off.non_reponse ? `${puce("officiel")} ${nb(off.non_reponse.taux, 1)} % (${off.non_reponse.non_assurees} sur ${off.non_reponse.sollicitations}), ${off.non_reponse.source}` : `${puce("officiel")} non publié pour ce centre`, "non_reponse"),
    carteChiffre("Départs incomplets", `${puce("simule")} ${s("depart_incomplet", 1, "%")}`, "effectif sous l'armement réglementaire", "depart_incomplet"),
    carteChiffre("Départs non assurés", `${puce("simule")} ${s("depart_non_assure", 1, "%")}`, "engins alertés qui ne sont pas partis", "depart_non_assure"),
    c.armable_vsav ? carteChiffre("VSAV armable", `${puce("simule")} ${s("armable_vsav", 1, "% du temps")}`, c.armable_fpt ? `FPT armable : ${nb(c.armable_fpt.v, 1)} % du temps` : "", "engin_armable")
      : c.armable_vps ? carteChiffre("Véhicule de premier secours armable", `${puce("simule")} ${s("armable_vps", 1, "% du temps")}`, "2 pompiers déclarés ou plus", "engin_armable") : "",
    carteChiffre("Pompiers déclarés (moyenne)", `${puce("simule")} ${nb(c.poj_jour?.v, 1)} <small>le jour</small> · ${nb(c.poj_nuit?.v, 1)} <small>la nuit</small>`,
      off.eor ? `Effectif de référence (EOR) : ${off.eor} ${puce("officiel")} SDACR p. 75` : "", "poj_realise"),
    carteChiffre("Délai sur zone du secteur", `${puce("simule")} ${s("delai_sur_zone", 1, "min")}`, `hors délai : ${nb(c.hors_delai?.v, 1)} % (seuil départemental 15 %)`, "delai_alerte_arrivee"),
    carteChiffre("Activité du secteur", `${puce("simule")} ${s("interventions", 0)} <small>interventions</small>`, `dont ${nb(c.carences?.v, 0)} carences et ${nb(c.relevages?.v, 0)} relevages`, "carences"),
    carteChiffre("Durée d'engagement d'un engin", `${puce("simule")} ${s("duree_engagement", 0, "min")}`, "de l'alerte au retour disponible", "duree_engagement"),
    off.spv ? carteChiffre("Volontaires (SPV)", `${puce("officiel")} ${off.spv["2026"] ?? "n.d."} <small>en 2026</small>`, `${off.spv["2020"] ?? "n.d."} en 2020 · ${off.spv.source}`) : "",
    c.premier_arrive_cpi ? carteChiffre("Premier arrivé sur sa commune", `${puce("simule")} ${s("premier_arrive_cpi", 1, "%")}`, "part des interventions de la commune", "premier_arrive_cpi") : "",
  ].join("");
  ecran.innerHTML = `<p><a href="#/classement">← Classement</a> · <a href="#/zone/${f.zone}">Zone ${f.zone}</a></p>
    <h1>${echapper(f.nom)}</h1>
    <p class="chapeau">${typeLib}, zone ${f.zone} · ${etat.periode}.</p>
    <p class="note">${puce("simule")} Engins vus en intervention dans le jeu simulé : ${f.engins.join(", ") || "aucun"}. C'est un parc type supposé
      pour ce genre de centre, pas le parc réel du centre (non publié). La zone est celle de la carte du SDACR p. 50.</p>
    <div class="chiffres-cles">${cartes}</div>
    <h2>Disponibilité déclarée, jour par jour et demi-heure par demi-heure</h2>
    <div id="hm-dispo" class="heatmap"></div>
    ${off.dispo ? `<div id="hm-dispo-off" class="heatmap"></div>` : `<p class="note">Le SDACR ne publie pas la disponibilité de ce centre (seuls les 28 centres du corps départemental figurent p. 75-77).</p>`}
    <div class="graphes"><div class="courbe" id="courbe-armable"></div></div>
    <h2>Délai de départ selon l'heure de l'alerte</h2>
    <div class="controles"><span class="segments" id="pas-depart"><button type="button" data-pas="120">Par tranche de 2 h</button><button type="button" data-pas="30">Par demi-heure</button></span></div>
    <div id="hm-depart" class="heatmap"></div>
    <h2>Évolution sur la période</h2>
    <div class="graphes"><div class="courbe" id="evo-depart"></div><div class="courbe" id="evo-nr"></div><div class="courbe" id="evo-poj"></div></div>
    <h2>Les centres qui le remplacent quand il ne part pas</h2>
    <div id="voisins"></div>
    <h2>Équité entre volontaires</h2>
    <div id="equite-centre"></div>`;

  // Heatmap de disponibilité (simulée, 7 jours x 48 demi-heures).
  heatmap(document.getElementById("hm-dispo")!, {
    titre: `Pompiers déclarés disponibles en moyenne ${puce("simule")}`, lignes: JOURS, valeurs: f.dispo_7x48, paliers: PALIERS_DISPO, unite: "", pasMinutes: 30,
    bulle: (l, col, v) => `<strong>${l} ${creneau(col, 30)}</strong><br>${nb(v, 1)} pompiers déclarés en moyenne ${puce("simule")}`,
    source: `${etat.libelleSimule} : plannings du ${etat.sourceSimule}, ${etat.periode}. Rouge : en moyenne moins de 3 déclarés, un VSAV n'est pas armable.`,
  });
  if (off.dispo) {
    heatmap(document.getElementById("hm-dispo-off")!, {
      titre: `Effectif moyen disponible publié ${puce("officiel")}`, lignes: ["sem.", "w.-e."],
      valeurs: [off.dispo["effectif_moyen_disponible|semaine"], off.dispo["effectif_moyen_disponible|week-end"]], paliers: PALIERS_DISPO, unite: "", pasMinutes: 30,
      bulle: (l, col, v) => `<strong>${l} ${creneau(col, 30)}</strong><br>${nb(v, 1)} pompiers en moyenne ${puce("officiel")} SDACR p. ${l === "sem." ? 75 : 76}`,
      source: `Officiel : SDACR 2026 du SDIS 70, p. 75 (semaine) et p. 76 (week-end), moyenne de l'année 2025. EOR du centre : ${off.eor ?? "n.d."}.`,
    });
  }
  // Courbe partagée (0 à 100 %) : part du temps où l'engin principal est armable, semaine et week-end.
  const principal = f.armable.VSAV ? "VSAV" : f.armable.FPT ? "FPT" : Object.keys(f.armable)[0];
  if (principal) {
    const a = f.armable[principal];
    dessinerCourbe(document.getElementById("courbe-armable")!, [
      { nom: "Semaine", valeurs: a.semaine, couleur: "var(--serie-1)" },
      { nom: "Week-end", valeurs: a["week-end"], couleur: "var(--serie-2)" },
    ], { titre: `${principal} armable, part du temps (%) · ${etat.libelleSimule}`, source: `${etat.libelleSimule} : effectif déclaré comparé à l'armement minimal, ${etat.periode}.` });
  }
  // Heatmap du délai de départ (secret statistique case par case).
  const dessinerDepart = () => {
    document.querySelectorAll<HTMLButtonElement>("#pas-depart button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.pas) === pasDepart)));
    heatmap(document.getElementById("hm-depart")!, {
      titre: `Délai de départ médian ${puce("simule")}`, lignes: ["sem.", "w.-e."], valeurs: pasDepart === 30 ? f.depart_2x48 : f.depart_2x12,
      paliers: PALIERS_DEPART, unite: "min", pasMinutes: pasDepart, masqueLegende: true,
      bulle: (l, col, v, n) => `<strong>${l} ${creneau(col, pasDepart)}</strong><br>${typeof v === "string" ? "moins de 11 interventions de secours à personne : masqué" : `${nb(v, 1)} min (médiane, ${nb(n, 0)} départs)`}`,
      source: `${etat.libelleSimule} : ${etat.sourceSimule}, ${etat.periode}. Heure de l'alerte du centre ; secret statistique appliqué case par case.`,
    });
  };
  document.querySelectorAll<HTMLButtonElement>("#pas-depart button").forEach((b) => b.addEventListener("click", () => { pasDepart = Number(b.dataset.pas) as 30 | 120; dessinerDepart(); }));
  dessinerDepart();

  // Évolution mensuelle : un graphique par unité (jamais deux échelles sur un même graphique).
  const mois = f.evolution.map((e) => e.mois as string);
  const src = `${etat.libelleSimule} : ${etat.sourceSimule}. Mois masqué : secret statistique.`;
  courbeMois(document.getElementById("evo-depart")!, `Délai de départ médian (min) · ${etat.libelleSimule}`, mois,
    [{ nom: "Délai de départ", couleur: "var(--serie-1)", valeurs: f.evolution.map((e) => num(e.delai_depart.v)) }], "min", src);
  courbeMois(document.getElementById("evo-nr")!, `Non-réponse en 1er appel (%) · ${etat.libelleSimule}`, mois,
    [{ nom: "Non-réponse", couleur: "var(--serie-1)", valeurs: f.evolution.map((e) => num(e.non_reponse.v)) }], "%",
    `${src}${off.non_reponse ? ` Trait pointillé : taux publié (SDACR p. 71).` : ""}`,
    off.non_reponse ? { objectif: off.non_reponse.taux, objectifLibelle: `officiel ${nb(off.non_reponse.taux, 1)} %` } : {});
  courbeMois(document.getElementById("evo-poj")!, `Pompiers déclarés en moyenne · ${etat.libelleSimule}`, mois, [
    { nom: "Jour (7 h - 19 h)", couleur: "var(--serie-1)", valeurs: f.evolution.map((e) => e.poj_jour as number | null) },
    { nom: "Nuit", couleur: "var(--serie-2)", valeurs: f.evolution.map((e) => e.poj_nuit as number | null) },
  ], "pompiers", `${etat.libelleSimule} : plannings, ${etat.periode}.`);

  // Voisins qui remplacent.
  document.getElementById("voisins")!.innerHTML = f.voisins.length
    ? `<table class="tableau"><thead><tr><th>Centre arrivé à sa place</th><th>Remplacements</th><th>Délai sur zone moyen</th></tr></thead><tbody>${
      f.voisins.map((v) => `<tr class="cliquable" data-code="${v.code}"><td>${v.code === "HORS70" ? echapper(v.nom) : `<a href="#/centre/${v.code}">${echapper(v.nom)}</a>`}</td>
        <td class="nombre">${nb(v.remplacements, 0)}</td><td class="nombre">${nb(v.delai_moyen, 1)}${typeof v.delai_moyen === "number" ? " min" : ""}</td></tr>`).join("")}</tbody></table>
      <p class="source">${puce("simule")} interventions du secteur (hors opérations diverses et relevages) où ${echapper(f.nom)} n'est pas parti : centre du premier engin arrivé. ${etat.periode}.</p>`
    : `<p class="vide-msg">Aucune non-réponse sur la période.</p>`;
  document.querySelectorAll<HTMLElement>("#voisins tr.cliquable").forEach((tr) => tr.addEventListener("click", () => { if (tr.dataset.code !== "HORS70") location.hash = `#/centre/${tr.dataset.code}`; }));

  // Équité du centre.
  const e = f.equite;
  document.getElementById("equite-centre")!.innerHTML = e.volontaires
    ? `<div class="chiffres-cles">
      ${carteChiffre("Volontaires avec des heures déclarées", `${puce("simule")} ${e.volontaires}`, `médiane : ${nb(e.mediane_heures, 0)} h sur la période`, "equite_tranches")}
      ${carteChiffre("Part des heures des 10 % les plus présents", `${puce("simule")} ${nb(e.part_top10, 1)} <small>%</small>`, "repère national : 9 % des SPV font 32 % de la garde (IGA-IGSC 2023)", "equite_top10")}
      ${carteChiffre("Au-dessus de 600 h", `${puce("simule")} ${e.plus_de_600h_total} <small>volontaires</small>`, `dont ${e.plus_de_600h_garde} au-dessus de 600 h de garde postée`, "equite_600h")}
      </div>${tableTranches(e)}`
    : `<p class="vide-msg">Aucun volontaire dans les plannings.</p>`;
}

function tableTranches(e: Equite) {
  if (!e.tranches) return "";
  return `<table class="tableau"><thead><tr><th>Heures déclarées</th><th>Volontaires</th><th>Part des volontaires</th><th>Part des heures</th></tr></thead><tbody>${
    e.tranches.map((t) => `<tr><td>${t.a === null ? `${t.de} h et plus` : `${t.de} à ${t.a} h`}</td><td class="nombre">${t.volontaires}</td>
      <td class="nombre">${nb(t.part_volontaires, 1)} %<span class="barre" style="width:${t.part_volontaires ?? 0}%"></span></td>
      <td class="nombre">${nb(t.part_heures, 1)} %<span class="barre b2" style="width:${t.part_heures ?? 0}%"></span></td></tr>`).join("")}</tbody></table>
    <p class="source">${puce("simule")} grille du rapport IGA-IGSC 2023 (tranches de 200 h), garde et astreinte déclarées, ${etat.periode}. Aucun volontaire n'est nommé.</p>`;
}

// =================================================================================================
// Écran 4 : fiche zone (les compagnies ne sont pas publiées)
// =================================================================================================
async function ecranZone(zone: string) {
  const [{ zones, note }, { centres }] = await Promise.all([lire("zones.json"), lire<{ centres: CentreResume[] }>("centres.json")]);
  const z = zones.find((x: any) => x.zone === zone) ?? zones[0];
  menuActif("zone");
  bandeauSimule(true);
  const c = z.chiffres as Record<string, Case>;
  const g = z.grille as Record<string, { poj: number | null; vsav_armable: number | null }>;
  const membres = centres.filter((x) => x.zone === z.zone);
  ecran.innerHTML = `<h1>${echapper(z.nom)}</h1>
    <div class="controles"><span class="segments">${zones.map((x: any) => `<button type="button" data-zone="${x.zone}" aria-pressed="${x.zone === z.zone}">${echapper(x.nom)}</button>`).join("")}</span></div>
    <p class="chapeau">${echapper(note)} ${membres.length} centres.</p>
    <div class="chiffres-cles">
      ${carteChiffre("Délai sur zone", `${puce("simule")} ${nb(c.delai_sur_zone.v, 1)} <small>min</small>`, "secours à personne et incendie", "delai_alerte_arrivee")}
      ${carteChiffre("Hors délai", `${puce("simule")} ${nb(c.hors_delai.v, 1)} <small>%</small>`, "seuil départemental : 15 % (SDACR p. 70)", "hors_delai")}
      ${carteChiffre("Non-réponse en 1er appel", `${puce("simule")} ${nb(c.non_reponse.v, 1)} <small>%</small>`, "", "non_reponse")}
      ${carteChiffre("Départs incomplets", `${puce("simule")} ${nb(c.depart_incomplet.v, 1)} <small>%</small>`, "", "depart_incomplet")}
      ${carteChiffre("Délai de départ médian", `${puce("simule")} ${nb(c.delai_depart.v, 1)} <small>min</small>`, "", "delai_depart")}
      ${carteChiffre("Carences et relevages", `${puce("simule")} ${nb(c.carences.v, 0)} · ${nb(c.relevages.v, 0)}`, "", "carences")}
    </div>
    <h2>Disponibilité jour et nuit, semaine et week-end</h2>
    <p class="chapeau">Présentation du service d'incendie du Hampshire (Royaume-Uni) : c'est en journée de semaine que manquent les volontaires.</p>
    <table class="tableau"><thead><tr><th>Période</th><th>Pompiers déclarés (moyenne)</th><th>VSAV armable (part du temps)</th></tr></thead><tbody>
      ${["semaine|jour", "semaine|nuit", "week-end|jour", "week-end|nuit"].map((k) => {
        const [w, j] = k.split("|");
        return `<tr><td>${w === "semaine" ? "Semaine" : "Week-end"}, ${j === "jour" ? "jour (7 h - 19 h)" : "nuit"}</td><td class="nombre">${nb(g[k].poj, 1)}</td><td class="nombre">${nb(g[k].vsav_armable, 1)} %</td></tr>`;
      }).join("")}
    </tbody></table>
    <p class="source">${puce("simule")} plannings du ${etat.sourceSimule}, ${etat.periode} ; VSAV armable : moyenne des centres de la zone dotés d'un VSAV.</p>
    <h2>Évolution</h2>
    <div class="graphes"><div class="courbe" id="evo-z1"></div><div class="courbe" id="evo-z2"></div></div>
    <h2>Les centres de la zone</h2>
    <div id="centres-zone"></div>`;
  ecran.querySelectorAll<HTMLButtonElement>("[data-zone]").forEach((b) => b.addEventListener("click", () => { location.hash = `#/zone/${b.dataset.zone}`; }));
  const mois = z.evolution.map((e: any) => e.mois);
  courbeMois(document.getElementById("evo-z1")!, `Délai sur zone (min) · ${etat.libelleSimule}`, mois,
    [{ nom: "Délai sur zone", couleur: "var(--serie-1)", valeurs: z.evolution.map((e: any) => num(e.delai_sur_zone.v)) }], "min", `${etat.libelleSimule} : ${etat.sourceSimule}.`);
  courbeMois(document.getElementById("evo-z2")!, `Non-réponse et hors délai (%) · ${etat.libelleSimule}`, mois, [
    { nom: "Non-réponse 1er appel", couleur: "var(--serie-1)", valeurs: z.evolution.map((e: any) => num(e.non_reponse.v)) },
    { nom: "Hors délai", couleur: "var(--serie-2)", valeurs: z.evolution.map((e: any) => num(e.hors_delai.v)) },
  ], "%", `${etat.libelleSimule} : ${etat.sourceSimule}. Trait pointillé : seuil de tolérance de 15 % (SDACR p. 70).`, { objectif: 15, objectifLibelle: "seuil 15 %" });
  membres.sort((a, b) => (num(b.chiffres.non_reponse?.v) ?? -1) - (num(a.chiffres.non_reponse?.v) ?? -1));
  document.getElementById("centres-zone")!.innerHTML = `<table class="tableau"><thead><tr><th>Centre</th><th class="masque-mobile">Type</th><th>Non-réponse</th><th>Délai de départ</th><th>Départs incomplets</th></tr></thead><tbody>${
    membres.map((m) => `<tr class="cliquable" data-code="${m.code}"><td><a href="#/centre/${m.code}">${echapper(m.nom)}</a></td><td class="masque-mobile">${m.type}</td>
      <td class="nombre">${nb(m.chiffres.non_reponse?.v, 1)} %</td><td class="nombre">${nb(m.chiffres.delai_depart?.v, 1)} min</td><td class="nombre">${nb(m.chiffres.depart_incomplet?.v, 1)} %</td></tr>`).join("")}</tbody></table>
    <p class="source">${puce("simule")} ${etat.sourceSimule}, ${etat.periode}. Les CPI ne figurent pas au tableau de non-réponse du SDACR : leur secteur se limite à leur commune.</p>`;
  document.querySelectorAll<HTMLElement>("#centres-zone tr.cliquable").forEach((tr) => tr.addEventListener("click", () => { location.hash = `#/centre/${tr.dataset.code}`; }));
}

// =================================================================================================
// Écran 5 : ruptures à venir (7 jours)
// =================================================================================================
let horizon: "J+1" | "J+7" = "J+1";
async function ecranRuptures() {
  const r = await lire("ruptures.json");
  menuActif("ruptures");
  bandeauSimule(true);
  const ext = new Date(r.date_extraction);
  const fmtJour = (d: Date) => `${JOURS[(d.getDay() + 6) % 7]} ${d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}`;
  const fmtH = (d: Date) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  ecran.innerHTML = `<h1>Ruptures à venir</h1>
    <p class="chapeau">Chaque matin, la disponibilité déjà déclarée pour les 24 heures et les 7 jours qui suivent est comparée à l'armement minimal des engins
      (VSAV : 3, FPT : 4). La liste donne les créneaux où l'engin ne pourra pas partir si personne d'autre ne se déclare. Aucun outil du marché ne le calcule.
      ${puce("valider")}</p>
    <p><strong>${r.resume["J+1"]}</strong> créneaux dans les 24 heures (${r.resume["centres_J+1"]} centres), <strong>${r.resume["J+7"]}</strong> sur 7 jours (${r.resume["centres_J+7"]} centres),
      à partir du ${fmtJour(ext)} à ${fmtH(ext)} ${puce("simule")}.</p>
    <div class="controles"><span class="segments" id="horizon"><button type="button" data-h="J+1">24 heures</button><button type="button" data-h="J+7">7 jours</button></span></div>
    <div id="liste-ruptures"></div>
    <p class="note">Plus on regarde loin, moins les volontaires ont déjà saisi leur disponibilité : une rupture à J+7 est d'abord un rappel à faire déclarer, pas une certitude.</p>`;
  const dessiner = () => {
    document.querySelectorAll<HTMLButtonElement>("#horizon button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.h === horizon)));
    const liste = (r.ruptures as any[]).filter((x) => horizon === "J+7" || x.horizon === "J+1").sort((a, b) => a.debut.localeCompare(b.debut) || a.nom.localeCompare(b.nom, "fr"));
    document.getElementById("liste-ruptures")!.innerHTML = liste.length ? `<table class="tableau"><thead><tr><th>Centre</th><th>Engin</th><th>Créneau</th><th>Déclarés</th></tr></thead><tbody>${
      liste.map((x) => {
        const d = new Date(x.debut), f = new Date(x.fin);
        const memeJour = d.toDateString() === new Date(f.getTime() - 1).toDateString();
        return `<tr class="cliquable" data-code="${x.centre}"><td><a href="#/centre/${x.centre}">${echapper(x.nom)}</a></td><td>${x.type_engin}</td>
          <td class="nombre">${fmtJour(d)} ${fmtH(d)} - ${memeJour ? "" : `${fmtJour(f)} `}${fmtH(f)}</td><td class="nombre">${x.declares_min} sur ${x.armement_minimal}</td></tr>`;
      }).join("")}</tbody></table>
      <p class="source">${puce("simule")} plannings déclarés du ${etat.sourceSimule} au ${etat.meta?.date_extraction_libelle}. « Déclarés » : le plus petit effectif déclaré sur le créneau, comparé à l'armement minimal.</p>`
      : `<p class="vide-msg">Aucune rupture prévue sur cet horizon.</p>`;
    document.querySelectorAll<HTMLElement>("#liste-ruptures tr.cliquable").forEach((tr) => tr.addEventListener("click", () => { location.hash = `#/centre/${tr.dataset.code}`; }));
  };
  document.querySelectorAll<HTMLButtonElement>("#horizon button").forEach((b) => b.addEventListener("click", () => { horizon = b.dataset.h as "J+1" | "J+7"; dessiner(); }));
  dessiner();
}

// =================================================================================================
// Écran 6 : équité des volontaires
// =================================================================================================
const triEquite = { cle: "part_top10", inverse: false };
async function ecranEquite() {
  const e = await lire("equite.json");
  menuActif("equite");
  bandeauSimule(true);
  const d: Equite = e.departement;
  ecran.innerHTML = `<h1>Équité entre volontaires</h1>
    <p class="chapeau">Grille de l'enquête IGA-IGSC de 2023 : comment les heures de disponibilité se répartissent entre volontaires. Le rapport recommande
      de plafonner la garde postée autour de 600 heures par an et constate qu'au niveau national 9 % des volontaires assurent 32 % des heures de garde.
      Aucun volontaire n'est jamais nommé.</p>
    <div class="chiffres-cles">
      ${carteChiffre("Volontaires avec des heures déclarées", `${puce("simule")} ${d.volontaires.toLocaleString("fr-FR")}`, `médiane : ${nb(d.mediane_heures, 0)} h`, "equite_tranches")}
      ${carteChiffre("Part des heures des 10 % les plus présents", `${puce("simule")} ${nb(d.part_top10, 1)} <small>%</small>`, "", "equite_top10")}
      ${carteChiffre("Au-dessus de 600 h", `${puce("simule")} ${d.plus_de_600h_total} <small>volontaires</small>`, `dont ${d.plus_de_600h_garde} au-dessus de 600 h de garde postée`, "equite_600h")}
    </div>
    <h2>Département, par tranches de 200 heures</h2>${tableTranches(d)}
    <h2>Par centre</h2><div id="equite-centres"></div>`;
  const dessiner = () => {
    const liste = [...e.centres].filter((c: any) => c.volontaires > 0).sort((a: any, b: any) => {
      const s = (b[triEquite.cle] ?? -1) - (a[triEquite.cle] ?? -1);
      return triEquite.inverse ? -s : s;
    });
    document.getElementById("equite-centres")!.innerHTML = `<table class="tableau"><thead><tr><th>Centre</th>
      <th><button data-cle="volontaires">Volontaires</button></th><th><button data-cle="part_top10">Part des 10 %</button></th>
      <th><button data-cle="plus_de_600h_total">Plus de 600 h</button></th><th class="masque-mobile"><button data-cle="mediane_heures">Médiane</button></th></tr></thead><tbody>${
      liste.map((c: any) => `<tr class="cliquable" data-code="${c.code}"><td><a href="#/centre/${c.code}">${echapper(c.nom)}</a></td><td class="nombre">${c.volontaires}</td>
        <td class="nombre">${nb(c.part_top10, 1)} %</td><td class="nombre">${c.plus_de_600h_total}</td><td class="nombre masque-mobile">${nb(c.mediane_heures, 0)} h</td></tr>`).join("")}</tbody></table>
      <p class="source">${puce("simule")} plannings du ${etat.sourceSimule}, ${etat.periode}. Cliquez sur un en-tête pour trier.</p>`;
    document.querySelectorAll<HTMLButtonElement>("#equite-centres th button").forEach((b) => b.addEventListener("click", () => {
      triEquite.inverse = triEquite.cle === b.dataset.cle ? !triEquite.inverse : false;
      triEquite.cle = b.dataset.cle!;
      dessiner();
    }));
    document.querySelectorAll<HTMLElement>("#equite-centres tr.cliquable").forEach((tr) => tr.addEventListener("click", () => { location.hash = `#/centre/${tr.dataset.code}`; }));
  };
  dessiner();
}

// =================================================================================================
// Écran 7 : catalogue des définitions (aucun chiffre simulé : pas de bandeau)
// =================================================================================================
// =================================================================================================
// Écran : statistiques d'un indicateur du tableau de bord (clic sur le nom d'une tuile)
// =================================================================================================
// Chiffre correspondant à chaque tuile dans les fichiers par centre et par zone.
const CLE_TUILE: Record<string, { centre: string; zone: string }> = {
  delai_sur_zone: { centre: "delai_sur_zone", zone: "alerte_arrivee" },
  hors_delai: { centre: "hors_delai", zone: "hors_delai" },
  non_reponse: { centre: "non_reponse", zone: "non_reponse" },
  depart_incomplet: { centre: "depart_incomplet", zone: "depart_incomplet" },
  potentiel_jour: { centre: "poj_jour", zone: "poj_jour" },
  potentiel_nuit: { centre: "poj_nuit", zone: "poj_nuit" },
  carences: { centre: "carences", zone: "carences" },
  relevages: { centre: "relevages", zone: "relevages" },
};

async function ecranIndicateur(id: string) {
  const [d, { centres }, zonesF, cat] = await Promise.all([
    lire("departement.json"), lire<{ centres: CentreResume[] }>("centres.json"), lire("zones.json"), lire("catalogue.json"),
  ]);
  const t: Tuile | undefined = (d.tuiles as Tuile[]).find((x) => x.id === id);
  if (!t) { await ecranDepartement(); return; }
  menuActif("departement");
  bandeauSimule(true);
  const cle = CLE_TUILE[id];
  const dec = t.unite === "interventions" ? 0 : 1;
  const uniteTxt = t.unite === "%" ? "%" : t.unite;
  const serie = t.simule.serie;
  const dernier = serie[serie.length - 1];
  const def = (cat.indicateurs as any[]).find((i) => i.id === t.catalogue);

  // Série officielle (années) et objectif.
  const off = t.officiel?.serie ?? [];
  const tableOff = off.length
    ? `<table class="tableau"><thead><tr><th>Année</th><th>Valeur publiée</th></tr></thead><tbody>${
        off.map((p) => `<tr><td>${p.annee}</td><td class="nombre">${nb(p.valeur, t.unite === "min" ? 2 : dec)} ${uniteTxt}</td></tr>`).join("")
      }</tbody></table><p class="source">${puce("officiel")} ${echapper(t.officiel!.source)}</p>`
    : `<p>${puce("officiel")} ${echapper((t as any).officiel_note ?? "Non publié par le SDIS 70.")}</p>`;
  const obj = t.objectif && t.objectif.valeur !== null
    ? `<p><strong>${t.objectif.nature === "repere" ? "Repère" : t.objectif.nature === "deduit" ? "Objectif (déduit)" : "Objectif"}</strong> : ${echapper(t.objectif.libelle)}</p>`
    : `<p>Pas d'objectif publié pour cet indicateur.</p>`;

  // Zones.
  const zones = (zonesF.zones as any[]).map((z) => ({ nom: z.nom, c: cle ? z.chiffres[cle.zone] : undefined }));
  const tableZones = cle ? `<table class="tableau"><thead><tr><th>Zone</th><th>Valeur ${puce("simule")}</th><th class="masque-mobile">Base</th></tr></thead><tbody>${
    zones.map((z) => `<tr><td>${echapper(z.nom)}</td><td class="nombre">${z.c ? `${nb(z.c.v, dec)} ${uniteTxt}` : "n.d."}</td><td class="nombre masque-mobile">${z.c && z.c.n !== null ? nb(z.c.n, 0) : ""}</td></tr>`).join("")
  }</tbody></table>` : "";

  // Centres : du plus fragile au plus solide.
  const avec = cle ? centres.filter((c) => c.chiffres[cle.centre] && num(c.chiffres[cle.centre]!.v) !== null) : [];
  const masques = cle ? centres.filter((c) => c.chiffres[cle.centre] && num(c.chiffres[cle.centre]!.v) === null).length : 0;
  avec.sort((a, b) => {
    const va = num(a.chiffres[cle!.centre]!.v)!, vb = num(b.chiffres[cle!.centre]!.v)!;
    return t.sens === "plus_haut_mieux" ? va - vb : vb - va;
  });
  const maxi = Math.max(...avec.map((c) => num(c.chiffres[cle!.centre]!.v)!), 1e-9);
  const avecOff = id === "non_reponse";
  const tableCentres = cle ? `<table class="tableau"><thead><tr><th>Centre</th><th class="masque-mobile">Type</th><th>Valeur ${puce("simule")}</th>${avecOff ? "<th>Officiel</th>" : ""}</tr></thead><tbody>${
    avec.map((c) => {
      const v = num(c.chiffres[cle.centre]!.v)!;
      return `<tr class="cliquable" data-code="${c.code}"><td><a href="#/centre/${c.code}">${echapper(c.nom)}</a></td><td class="masque-mobile">${c.type}</td>
        <td class="nombre">${nb(v, dec)} ${uniteTxt}<span class="barre" style="width:${Math.max(2, (100 * v) / maxi)}%"></span></td>
        ${avecOff ? `<td class="nombre">${c.officiel.non_reponse === null || c.officiel.non_reponse === undefined ? "non publié" : `${nb(c.officiel.non_reponse, 1)} %`}</td>` : ""}</tr>`;
    }).join("")
  }</tbody></table><p class="source">${etat.libelleSimule} : ${etat.sourceSimule}, ${etat.periode}. Les plus fragiles en premier.${
    masques ? ` ${masques} centre(s) non affiché(s) : moins de 11 interventions de secours à personne (secret statistique).` : ""}${avecOff ? " Officiel : SDACR 2026 p. 71 (tableau sans année)." : ""}</p>` : "";

  ecran.innerHTML = `<p><a href="#/">← Tableau de bord</a></p>
    <h1>${echapper(t.nom)}</h1>
    <p class="chapeau">${t.aide}</p>
    <div class="chiffres-cles">
      ${carteChiffre("Dernier mois", `${puce("simule")} ${nb(dernier.v, dec)} <small>${uniteTxt}</small>`, moisLibelle(dernier.mois, true))}
      ${carteChiffre("Sur l'année", `${puce("simule")} ${nb(t.simule.annee.v, dec)} <small>${uniteTxt}</small>`, etat.periode)}
      ${off.length ? carteChiffre("Publié par le SDIS", `${puce("officiel")} ${nb(off[off.length - 1].valeur, t.unite === "min" ? 2 : dec)} <small>${uniteTxt}</small>`, `en ${off[off.length - 1].annee}`) : ""}
    </div>
    <h2>Mois par mois</h2>
    <div class="graphes"><div class="courbe" id="courbe-indic"></div><div>${obj}<h3>Série publiée</h3>${tableOff}</div></div>
    ${cle ? `<h2>Par zone</h2>${tableZones}<h2>Centre par centre</h2><div class="defile-tableau">${tableCentres}</div>` : ""}
    ${def ? `<h2>Définition</h2><p>${echapper(def.definition)}</p>
      <p class="source">Du ${code(def.debut)} ${def.fin ? `au ${code(def.fin)}` : ""} · source de la définition : ${echapper(def.source_definition)}.
      <a href="#/definitions/${def.id}">Définition complète</a></p>` : ""}`;
  courbeMois(document.getElementById("courbe-indic")!, `${t.nom}, mois par mois`, serie.map((p) => p.mois),
    [{ nom: t.nom, couleur: "var(--serie-1)", valeurs: serie.map((p) => num(p.v)) }], t.unite,
    `${etat.libelleSimule} : ${etat.sourceSimule}, ${etat.periode}.`,
    t.objectif && t.objectif.valeur !== null ? { objectif: t.objectif.valeur_mensuelle ?? t.objectif.valeur, objectifLibelle: t.objectif.nature === "repere" ? "repère" : "objectif" } : {});
  document.querySelectorAll<HTMLElement>("tr.cliquable").forEach((tr) => tr.addEventListener("click", () => { location.hash = `#/centre/${tr.dataset.code}`; }));
}

async function ecranDefinitions(cible?: string) {
  const cat = await lire("catalogue.json");
  menuActif("definitions");
  bandeauSimule(false);
  const familles = [...new Set((cat.indicateurs as any[]).map((i) => i.famille))];
  const sens: Record<string, string> = { plus_bas_mieux: "plus bas est mieux", plus_haut_mieux: "plus haut est mieux", neutre: "ni bien ni mal en soi" };
  ecran.innerHTML = `<h1>Définitions des indicateurs</h1>
    <p class="chapeau">Chaque indicateur est défini une seule fois, avec ses horodatages de début et de fin au format ObSIS, la source de sa définition et la fonction qui le calcule.
      Version du catalogue : ${cat.version}.</p>
    <div class="encart"><strong>Secret statistique</strong> : ${echapper(cat.secret_statistique.regle)} Source : ${echapper(cat.secret_statistique.source)}.</div>
    ${familles.map((fam) => `<h2>${fam}</h2>${(cat.indicateurs as any[]).filter((i) => i.famille === fam).map((i) => `
      <section class="definition" id="def-${i.id}">
        <h3>${echapper(i.nom)} ${i.statut === "proposition à valider" ? puce("valider") : ""}${i.central ? ` <span class="puce puce-officiel">Indicateur central</span>` : ""}</h3>
        <p>${echapper(i.definition)}</p>
        <dl>
          <dt>Début</dt><dd>${code(i.debut)}</dd>
          <dt>Fin</dt><dd>${i.fin ? code(i.fin) : "sans objet"}</dd>
          <dt>Ce qui est compté</dt><dd>${echapper(i.compte)}</dd>
          <dt>Ce qui est exclu</dt><dd>${echapper(i.exclu)}</dd>
          <dt>Unité et sens</dt><dd>${echapper(i.unite)}, ${sens[i.sens] ?? i.sens}</dd>
          <dt>Objectif</dt><dd>${i.objectif ? echapper(i.objectif.libelle) : "aucun publié"}</dd>
          <dt>Source de la définition</dt><dd>${echapper(i.source_definition)}</dd>
          <dt>Maille</dt><dd>${(i.maille as string[]).join(", ").replace("demi_heure", "demi-heure").replace("departement", "département")}${i.secret ? " · secret statistique appliqué" : ""}</dd>
          <dt>Calcul</dt><dd>${code(`calcul/indicateurs.py, ${i.fonction}()`)}</dd>
        </dl>
      </section>`).join("")}`).join("")}`;
  if (cible) document.getElementById(`def-${cible}`)?.scrollIntoView();
}

// =================================================================================================
// Aiguillage (adresse après #) et démarrage
// =================================================================================================
async function aiguiller() {
  cacherBulle();
  const [, ecranNom, param] = location.hash.replace(/^#/, "").split("/");
  try {
    if (!ecranNom) await ecranDepartement();
    else if (ecranNom === "classement") await ecranClassement();
    else if (ecranNom === "centre" && param) await ecranCentre(decodeURIComponent(param));
    else if (ecranNom === "zone") await ecranZone(param ?? "est");
    else if (ecranNom === "ruptures") await ecranRuptures();
    else if (ecranNom === "equite") await ecranEquite();
    else if (ecranNom === "definitions") await ecranDefinitions(param);
    else if (ecranNom === "indicateur" && param) await ecranIndicateur(decodeURIComponent(param));
    else await ecranDepartement();
    if (!(ecranNom === "definitions" && param)) window.scrollTo(0, 0);
  } catch (e) {
    ecran.innerHTML = `<h1>Données indisponibles</h1><p>Les fichiers d'indicateurs n'ont pas pu être lus (${echapper(String(e))}).
      Ils se régénèrent avec <code>calcul/indicateurs.py</code>.</p>`;
  }
}

async function demarrer() {
  try {
    const meta = await lire<Meta>("meta.json");
    etat.meta = meta;
    etat.libelleSimule = meta.nature === "simule" ? "Simulé" : "Réel";
    etat.sourceSimule = meta.nature === "simule" ? "jeu simulé au format ObSIS" : "extraction ObSIS du SDIS";
    etat.periode = `du ${meta.periode_debut} au ${meta.periode_fin}`;
    fraicheur(meta);
  } catch {
    document.getElementById("fraicheur")!.textContent = "Fraîcheur inconnue : fichier meta.json introuvable.";
  }
  window.addEventListener("hashchange", aiguiller);
  await aiguiller();
}
demarrer();
