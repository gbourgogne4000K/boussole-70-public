// Moteur du simulateur de scénarios : la même formule que calcul/couverture.py, appliquée
// dans le navigateur à des entrées modifiées (centre fermé, disponibilité renforcée, site ajouté).
// Sans aucune modification, il doit retrouver les résultats du calcul Python
// (contrôle automatique : tests/scenario.test.ts).

export const NB = 96;
const MINUTES = 46;

export interface Candidats { debuts: Uint32Array; idx: Uint16Array; temps: Uint16Array }
export interface EntreeMission { profil: "vl" | "pl"; centres: number[]; p: number[][]; d: number[][]; premier?: number[] }

/** Site supplémentaire : temps de route vers chaque carreau, probabilité et délai par créneau. */
export interface SiteAjoute { temps: Uint16Array; p: number[]; d: number[] }

export interface Resultat {
  p: Uint8Array[]; // 3 blocs (10, 15, 20 min) de [96 x N], en %
  pop: { p10: number; p15: number; p20: number; moyen: number }[]; // par créneau
}

/**
 * Rôle de chaque centre dans la chaîne d'alerte, même codage que calcul/couverture.py :
 * 0 = CI (peut être premier appelé), 3 = CIP (idem, avec une équipe de garde à certaines heures),
 * 1 = CPI (prompt secours : part avec le premier appelé, ne retarde personne),
 * 2 = caserne voisine (toujours en second appel).
 */
export const ROLE: Record<string, number> = { CI: 0, CIP: 3, CPI: 1, VOISIN: 2 };
export interface Regles { role: (number | undefined)[]; gardeMin: number }
/** Lit les règles exportées dans modele.json (calcul/exporter_web.py). */
export const regles = (modele: { regles: { role: number[]; garde_min: number } }): Regles =>
  ({ role: modele.regles.role, gardeMin: modele.regles.garde_min });

export function lireCandidats(buf: ArrayBuffer, n: number): Candidats {
  const debuts = new Uint32Array(buf, 0, n + 1);
  const total = debuts[n];
  const off = (n + 1) * 4;
  return { debuts, idx: new Uint16Array(buf, off, total), temps: new Uint16Array(buf, off + total * 2, total) };
}

/**
 * Calcule la couverture pour une mission.
 * @param p      probabilité d'armer, [centre global][créneau] (centres absents = non utiles)
 * @param d      délai de départ en minutes, même forme
 * @param ajouts sites ajoutés (index au-delà des centres existants)
 * @param premierPlan premier appelé du plan officiel par carreau (index de centre, -1 : le plus rapide)
 */
export function calculer(
  cand: Candidats, pop: Float64Array, p: (number[] | undefined)[], d: (number[] | undefined)[],
  ajouts: SiteAjoute[], penalite: number, regles: Regles, premierPlan?: ArrayLike<number>,
): Resultat {
  const n = pop.length;
  const blocs = [new Uint8Array(NB * n), new Uint8Array(NB * n), new Uint8Array(NB * n)];
  const popTotale = pop.reduce((a, b) => a + b, 0);
  const res: Resultat["pop"] = [];
  const logS = new Float64Array(MINUTES);
  const arr: number[] = [], lp: number[] = [], roles: number[] = [], dep: number[] = [];

  for (let s = 0; s < NB; s++) {
    let s10 = 0, s15 = 0, s20 = 0, sMoy = 0;
    for (let i = 0; i < n; i++) {
      arr.length = 0; lp.length = 0; roles.length = 0; dep.length = 0;
      let premier = Infinity, iPremier = -1, iPlan = -1;
      const cPlan = premierPlan ? premierPlan[i] : -1;
      // Centres existants à moins de 45 min de route, dans l'ordre de leur index
      // (même ordre que Python : en cas d'égalité, le premier index est « premier appelé »).
      // Premier appelé : celui du plan officiel s'il est là (pas fermé par le scénario), sinon le
      // plus rapide des CI et CIP (voir ROLE).
      for (let k = cand.debuts[i]; k < cand.debuts[i + 1]; k++) {
        const c = cand.idx[k];
        const pc = p[c];
        if (!pc) continue;
        const r = regles.role[c] ?? 0;
        const a = Math.ceil((cand.temps[k] + d[c]![s] * 60) / 60);
        if (c === cPlan) iPlan = arr.length;
        if ((r === 0 || r === 3) && a < premier) { premier = a; iPremier = arr.length; }
        arr.push(a); lp.push(Math.log1p(-Math.min(pc[s], 0.999999))); roles.push(r); dep.push(d[c]![s]);
      }
      if (iPlan >= 0) { iPremier = iPlan; premier = arr[iPlan]; }
      // Un site ajouté par un scénario se comporte comme un centre de volontaires. S'il arrive avant
      // le premier appelé, il le devient : le SDIS redécouperait les secteurs autour de lui.
      for (const site of ajouts) {
        const t = site.temps[i];
        if (t === 65535) continue;
        const a = Math.ceil((t + site.d[s] * 60) / 60);
        if (a < premier) { premier = a; iPremier = arr.length; }
        arr.push(a); lp.push(Math.log1p(-Math.min(site.p[s], 0.999999))); roles.push(0); dep.push(site.d[s]);
      }
      // Second appel : pénalité pour les CI, CIP et voisins qui ne sont pas premier appelé ; aucune
      // si le premier appelé est un CIP avec son équipe de garde (le CTA sait que l'engin est dehors) ;
      // jamais pour un CPI (prompt secours) ; toujours pour un voisin.
      const premierEnGarde = iPremier >= 0 && roles[iPremier] === 3 && dep[iPremier] === regles.gardeMin;
      logS.fill(0);
      for (let k = 0; k < arr.length; k++) {
        const r = roles[k];
        const ajout = k === iPremier || r === 1 ? 0 : r === 2 ? penalite : premierEnGarde ? 0 : penalite;
        const a = arr[k] + ajout;
        if (a < MINUTES) logS[a] += lp[k];
      }
      let cumul = 0, sommeSurvie = 0, v10 = 0, v15 = 0, v20 = 0;
      for (let t = 0; t < MINUTES; t++) {
        cumul += logS[t];
        const couvert = 1 - Math.exp(cumul);
        sommeSurvie += 1 - couvert;
        if (t === 10) v10 = couvert;
        else if (t === 15) v15 = couvert;
        else if (t === 20) v20 = couvert;
      }
      blocs[0][s * n + i] = Math.round(100 * v10);
      blocs[1][s * n + i] = Math.round(100 * v15);
      blocs[2][s * n + i] = Math.round(100 * v20);
      s10 += v10 * pop[i]; s15 += v15 * pop[i]; s20 += v20 * pop[i]; sMoy += sommeSurvie * pop[i];
    }
    res.push({ p10: (100 * s10) / popTotale, p15: (100 * s15) / popTotale, p20: (100 * s20) / popTotale, moyen: sMoy / popTotale });
  }
  return { p: blocs, pop: res };
}
