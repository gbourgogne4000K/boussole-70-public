// Simulateur de départs : on place une ou plusieurs interventions sur la carte.
// Pour chacune : quels centres sont alertés, dans quel ordre, avec quelle probabilité de partir,
// et le détail des étapes (traitement de l'alerte, délai de départ, second appel, trajet).
// Puis : la couverture du département pendant que ces engins sont partis.
//
// Même modèle que la carte (calcul/couverture.py) :
//  - le centre le plus rapide est alerté d'abord ; s'il ne part pas, les suivants arrivent avec
//    la pénalité de second appel ;
//  - un centre parti garde ses autres pompiers : P(armer un 2e engin) = P(au moins e + n) / P(au moins e),
//    e = pompiers déjà partis, n = pompiers du nouvel engin ; et il faut encore un engin libre
//    (hypothèse « engins par centre », page Méthodologie).
import type { Candidats, EntreeMission } from "../shared/scenario";

export interface Intervention {
  carreau: number;
  mission: string;
  creneau: number; // 0..95
  chaine: Maillon[];
  partant?: number; // centre retenu (le plus probable), index dans centres.json
}

export interface Maillon {
  centre: number;
  rang: number;
  probaPartir: number; // probabilité que ce soit CE centre qui assure le départ
  pArmer: number;
  delaiDepartMin: number;
  trajetS: number;
  penaliteMin: number;
  arriveeMin: number; // délai de départ + trajet + pénalité, sans le traitement de l'alerte
}

export interface Contexte {
  modele: { penalite_min: number; missions: Record<string, EntreeMission>; effectifs: Record<string, number[][]>; regles: { role: number[]; garde_min: number } };
  hyp: any;
  types: string[]; // type de chaque centre (CIP, CI, CPI, VOISIN)
  candidats: (profil: string) => Promise<Candidats>;
}

/** Pompiers nécessaires pour une mission dans un centre donné. */
export function effectif(hyp: any, mission: string, type: string): number {
  const m = hyp.missions[mission];
  return type === "CPI" && m.effectif_cpi ? m.effectif_cpi : m.effectif;
}

/**
 * Engins d'un centre pour une mission : son inventaire s'il est connu (hypotheses.json,
 * engins_par_centre.par_centre[index du centre][mission]), sinon l'hypothèse par type de centre.
 */
export function engins(hyp: any, mission: string, type: string, centre: number): number {
  const e = hyp.simulateur_departs.engins_par_centre;
  return e.par_centre?.[String(centre)]?.[mission] ?? e[mission][type] ?? 0;
}

/** Créneaux occupés par un engagement : de la demi-heure de départ jusqu'à la fin de la durée moyenne. */
export function creneauxOccupes(hyp: any, iv: { mission: string; creneau: number }): number[] {
  const duree = hyp.simulateur_departs.duree_engagement_min[iv.mission];
  const nb = Math.ceil(duree / 30);
  const debut = iv.creneau % 48, base = iv.creneau - debut;
  return Array.from({ length: nb }, (_, k) => base + ((debut + k) % 48));
}

/**
 * Probabilité qu'un centre puisse armer un engin de la mission `mission` au créneau `s`,
 * compte tenu des interventions déjà en cours (pompiers et engins partis).
 */
export function pArmerApres(ctx: Contexte, centre: number, mission: string, s: number, enCours: Intervention[]): number | undefined {
  const m = ctx.modele.missions[mission];
  const k = m.centres.indexOf(centre);
  if (k < 0) return undefined;
  const pBase = m.p[k][s];
  const type = ctx.types[centre];
  if (type === "VOISIN") return pBase; // hors département : pas de détail sur ses effectifs
  let pompiersPartis = 0;
  const enginsPartis: Record<string, number> = {};
  for (const iv of enCours) {
    if (iv.partant !== centre || !creneauxOccupes(ctx.hyp, iv).includes(s)) continue;
    pompiersPartis += effectif(ctx.hyp, iv.mission, type);
    enginsPartis[iv.mission] = (enginsPartis[iv.mission] ?? 0) + 1;
  }
  if (!pompiersPartis) return pBase;
  // Engins : un VSAV parti occupe un engin « secours à personne » et un engin « premier secours », etc.
  const nbEngins = engins(ctx.hyp, mission, type, centre);
  const memeType = (enginsPartis[mission] ?? 0) + (mission === "premier_secours" ? Object.values(enginsPartis).reduce((a, b) => a + b, 0) - (enginsPartis[mission] ?? 0) : 0);
  if (memeType >= nbEngins) return 0;
  const dist = ctx.modele.effectifs[String(centre)]?.[s];
  if (!dist) return 0;
  const n = effectif(ctx.hyp, mission, type);
  const auMoins = (j: number) => (j <= 0 ? 1 : j > dist.length ? 0 : dist[j - 1]);
  const reste = auMoins(pompiersPartis + n) / Math.max(auMoins(pompiersPartis), 1e-9);
  return Math.min(reste, pBase);
}

/** Chaîne d'alerte d'une intervention, en tenant compte des interventions déjà placées. */
export async function chaine(ctx: Contexte, carreau: number, mission: string, s: number, enCours: Intervention[]): Promise<Maillon[]> {
  const m = ctx.modele.missions[mission];
  const cand = await ctx.candidats(m.profil);
  const liste: Omit<Maillon, "rang" | "probaPartir" | "penaliteMin">[] = [];
  const cPlan = m.premier?.[carreau] ?? -1;
  for (let k = cand.debuts[carreau]; k < cand.debuts[carreau + 1]; k++) {
    const c = cand.idx[k];
    const p = pArmerApres(ctx, c, mission, s, enCours);
    if (p === undefined) continue;
    const kk = m.centres.indexOf(c);
    const d = m.d[kk][s];
    liste.push({ centre: c, pArmer: p, delaiDepartMin: d, trajetS: cand.temps[k], arriveeMin: Math.ceil((cand.temps[k] + d * 60) / 60) });
  }
  if (!liste.length) return [];
  // Même règle que le calcul (calcul/couverture.py, web/shared/scenario.ts) : premier appelé = celui
  // du plan officiel, à défaut le plus rapide des CI et CIP ; second appel avec pénalité, sauf derrière
  // un CIP de garde ; CPI jamais retardé (prompt secours) ; caserne voisine toujours en second appel.
  const role = (c: number) => ctx.modele.regles.role[c] ?? 0;
  let iPremier = liste.findIndex((x) => x.centre === cPlan);
  if (iPremier < 0) liste.forEach((x, i) => {
    const r = role(x.centre);
    if ((r === 0 || r === 3) && (iPremier < 0 || x.arriveeMin < liste[iPremier].arriveeMin)) iPremier = i;
  });
  const premierEnGarde = iPremier >= 0 && role(liste[iPremier].centre) === 3 && liste[iPremier].delaiDepartMin === ctx.modele.regles.garde_min;
  const pen = ctx.modele.penalite_min;
  const penalite = (i: number) => {
    const r = role(liste[i].centre);
    return i === iPremier || r === 1 ? 0 : r === 2 ? pen : premierEnGarde ? 0 : pen;
  };
  const ordonnee = liste
    .map((x, i) => ({ ...x, penaliteMin: penalite(i), arriveeMin: x.arriveeMin + penalite(i) }))
    .sort((a, b) => a.arriveeMin - b.arriveeMin || a.centre - b.centre);
  let personne = 1;
  return ordonnee.slice(0, 8).map((x, rang) => {
    const probaPartir = personne * x.pArmer;
    personne *= 1 - x.pArmer;
    return { ...x, rang: rang + 1, probaPartir };
  });
}

/** Probabilités p (par centre et créneau) d'une mission, modifiées par les interventions en cours. */
export function pModifies(ctx: Contexte, mission: string, enCours: Intervention[]): { p: (number[] | undefined)[]; d: (number[] | undefined)[] } {
  const m = ctx.modele.missions[mission];
  const p: (number[] | undefined)[] = [], d: (number[] | undefined)[] = [];
  m.centres.forEach((c, k) => { p[c] = [...m.p[k]]; d[c] = m.d[k]; });
  const touches = new Set(enCours.map((iv) => iv.partant).filter((x): x is number => x !== undefined));
  for (const c of touches) {
    if (!p[c]) continue;
    for (let s = 0; s < 96; s++) p[c]![s] = pArmerApres(ctx, c, mission, s, enCours) ?? 0;
  }
  return { p, d };
}
