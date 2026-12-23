// Simulateur de scénarios.
// Construit les entrées modifiées puis appelle le moteur commun (shared/scenario.ts).
import { calculer, lireCandidats, regles, type Candidats, type EntreeMission, type Resultat, type SiteAjoute } from "../shared/scenario";

export type Modif =
  | { type: "fermer"; centre: number }
  | { type: "renforcer"; centre: number; jours: "semaine" | "week-end" | "tous"; de: number; a: number; p: number }
  | { type: "ajouter"; commune: string; nomCommune: string; comme: number }
  | { type: "fusionner"; garde: number; ferme: number };

export interface Scenario { nom: string; modifs: Modif[] }

interface Modele { penalite_min: number; missions: Record<string, EntreeMission>; regles: { role: number[]; garde_min: number } }

const cacheCand: Record<string, Candidats> = {};
const cacheMairie: Record<string, Uint16Array> = {};

async function binaire(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} : ${r.status}`);
  return r.arrayBuffer();
}

/** Candidats d'un profil (chargés une fois, partagés avec le simulateur de départs). */
export async function chargerCandidats(base: string, profil: string, n: number): Promise<Candidats> {
  if (!cacheCand[profil]) cacheCand[profil] = lireCandidats(await binaire(`${base}candidats_${profil}.bin`), n);
  return cacheCand[profil];
}

/** Inverse P(X >= n) d'une loi de Poisson pour retrouver la moyenne (fusion de deux CPI). */
function moyennePoisson(p: number, n: number): number {
  const sf = (m: number) => {
    let terme = Math.exp(-m), cumul = terme;
    for (let k = 1; k < n; k++) { terme *= m / k; cumul += terme; }
    return 1 - cumul;
  };
  let bas = 0, haut = 50;
  for (let k = 0; k < 60; k++) { const mil = (bas + haut) / 2; if (sf(mil) < p) bas = mil; else haut = mil; }
  return (bas + haut) / 2;
}
function sfPoisson(m: number, n: number): number {
  let terme = Math.exp(-m), cumul = terme;
  for (let k = 1; k < n; k++) { terme *= m / k; cumul += terme; }
  return 1 - cumul;
}

const demiHeureDans = (s: number, m: Extract<Modif, { type: "renforcer" }>) => {
  const jour = s < 48 ? "semaine" : "week-end";
  const h = s % 48;
  return (m.jours === "tous" || m.jours === jour) && h >= m.de && h < m.a;
};

export async function simuler(
  base: string, modele: Modele, mission: string, pop: Float64Array, scenario: Scenario,
  effectifCpi: number,
): Promise<Resultat> {
  const m = modele.missions[mission];
  const n = pop.length;
  if (!cacheCand[m.profil]) cacheCand[m.profil] = lireCandidats(await binaire(`${base}candidats_${m.profil}.bin`), n);
  const p: (number[] | undefined)[] = [], d: (number[] | undefined)[] = [];
  m.centres.forEach((c, k) => { p[c] = [...m.p[k]]; d[c] = [...m.d[k]]; });
  const ajouts: SiteAjoute[] = [];

  for (const mod of scenario.modifs) {
    if (mod.type === "fermer") {
      p[mod.centre] = undefined;
    } else if (mod.type === "renforcer" && p[mod.centre]) {
      p[mod.centre] = p[mod.centre]!.map((v, s) => (demiHeureDans(s, mod) ? Math.max(v, mod.p) : v));
    } else if (mod.type === "fusionner") {
      // Deux CPI réunis : on additionne leurs moyennes de pompiers disponibles (loi de Poisson,
      // même hypothèse que le calcul), le CPI gardé reçoit le tout, l'autre ferme.
      const pa = p[mod.garde], pb = p[mod.ferme];
      if (pa && pb) p[mod.garde] = pa.map((v, s) => sfPoisson(moyennePoisson(v, effectifCpi) + moyennePoisson(pb[s], effectifCpi), effectifCpi));
      p[mod.ferme] = undefined;
    } else if (mod.type === "ajouter") {
      const cle = `${mod.commune}_${m.profil}`;
      if (!cacheMairie[cle]) cacheMairie[cle] = new Uint16Array(await binaire(`${base}mairies/${cle}.bin`));
      const k = m.centres.indexOf(mod.comme);
      // Le nouveau centre reprend la disponibilité et les délais du centre « modèle ».
      if (k >= 0) ajouts.push({ temps: cacheMairie[cle], p: m.p[k], d: m.d[k] });
    }
  }
  // Laisse le navigateur afficher « calcul en cours » avant le calcul (environ 1 s).
  await new Promise((r) => setTimeout(r, 30));
  return calculer(cacheCand[m.profil], pop, p, d, ajouts, modele.penalite_min, regles(modele), m.premier);
}

export function decrire(mod: Modif, nomCentre: (i: number) => string): string {
  const h = (x: number) => `${String(Math.floor(x / 2)).padStart(2, "0")}:${x % 2 ? "30" : "00"}`;
  switch (mod.type) {
    case "fermer": return `Fermer ${nomCentre(mod.centre)}`;
    case "renforcer": return `${nomCentre(mod.centre)} disponible à ${Math.round(mod.p * 100)} % ${mod.jours === "tous" ? "tous les jours" : mod.jours === "semaine" ? "en semaine" : "le week-end"} de ${h(mod.de)} à ${h(mod.a)}`;
    case "ajouter": return `Nouveau centre à ${mod.nomCommune} (disponibilité de ${nomCentre(mod.comme)})`;
    case "fusionner": return `Fusionner ${nomCentre(mod.ferme)} dans ${nomCentre(mod.garde)}`;
  }
}

const CLE = "boussole70.scenarios";
export function scenariosEnregistres(): Scenario[] {
  try { return JSON.parse(localStorage.getItem(CLE) ?? "[]"); } catch { return []; }
}
export function enregistrer(s: Scenario): void {
  try {
    const liste = scenariosEnregistres().filter((x) => x.nom !== s.nom);
    localStorage.setItem(CLE, JSON.stringify([...liste, s]));
  } catch { /* stockage indisponible (navigation privée) : le scénario reste en mémoire */ }
}
