// « Départ depuis un centre » : les secours partent d'un centre et avancent sur toutes les routes
// à la fois, comme une tache d'huile. Chaque adresse a son délai depuis l'appel :
//   traitement de l'alerte au CTA + délai de départ du centre + trajet.
// Les temps de trajet sont calculés d'avance pour chaque centre (calcul/routes_et_adresses.py).

export interface DonneesTache {
  routes: GeoJSON.FeatureCollection; // tronçons, propriétés a et b = index des carrefours
  adresses: Float32Array; // lon, lat alternés
  libelles: string[][]; // [numéro, voie, commune]
}

export interface TempsCentre {
  adresses: Uint16Array; // secondes de route vers chaque adresse
  carrefours: Uint16Array; // secondes de route vers chaque carrefour
}

const BASE_DEPARTS = `${import.meta.env.BASE_URL}donnees/departs/`;
let donnees: DonneesTache | undefined;
const cache: Record<string, TempsCentre> = {};

export async function chargerDonnees(): Promise<DonneesTache> {
  if (donnees) return donnees;
  const [routes, adr, lib] = await Promise.all([
    fetch(`${BASE_DEPARTS}routes.geojson`).then((r) => r.json()),
    fetch(`${BASE_DEPARTS}adresses.bin`).then((r) => r.arrayBuffer()),
    fetch(`${BASE_DEPARTS}adresses.json`).then((r) => r.json()),
  ]);
  donnees = { routes, adresses: new Float32Array(adr), libelles: lib };
  return donnees;
}

const cacheMeilleurs: Record<string, Uint16Array> = {};
/** Par adresse, les 3 centres les plus rapides que la mission engage : 3 x (centre, secondes). */
export async function meilleurs(mission: string): Promise<Uint16Array> {
  if (!cacheMeilleurs[mission]) {
    cacheMeilleurs[mission] = new Uint16Array(await (await fetch(`${BASE_DEPARTS}meilleurs_${mission}.bin`)).arrayBuffer());
  }
  return cacheMeilleurs[mission];
}

export async function tempsCentre(centre: number, profil: "vl" | "pl"): Promise<TempsCentre> {
  const cle = `${centre}_${profil}`;
  if (!cache[cle]) {
    const d = await chargerDonnees();
    const buf = await (await fetch(`${BASE_DEPARTS}${cle}.bin`)).arrayBuffer();
    const nAdr = d.libelles.length;
    cache[cle] = { adresses: new Uint16Array(buf, 0, nAdr), carrefours: new Uint16Array(buf, nAdr * 2) };
  }
  return cache[cle];
}

/** Libellé lisible d'une adresse. */
export function libelle(d: DonneesTache, i: number): string {
  const [num, voie, commune] = d.libelles[i];
  return `${num ? num + " " : ""}${voie}, ${commune}`;
}

/** Adresse la plus proche d'un point (recherche simple, 130 000 adresses : quelques ms). */
export function adresseProche(d: DonneesTache, lon: number, lat: number): number {
  const k = Math.cos((lat * Math.PI) / 180);
  let best = 0, d2 = Infinity;
  for (let i = 0; i < d.libelles.length; i++) {
    const dx = (d.adresses[2 * i] - lon) * k, dy = d.adresses[2 * i + 1] - lat;
    const v = dx * dx + dy * dy;
    if (v < d2) { d2 = v; best = i; }
  }
  return best;
}

/**
 * Recherche d'adresse par mots (« 12 rue du moulin achey ») : 10 résultats au plus, les meilleurs d'abord.
 * Ordre : 1) le texte est exactement le nom d'une commune -> les adresses de cette commune, celles du
 * centre-bourg en premier (les plus proches du centre de ses adresses) ; 2) la commune contient tous les
 * mots ; 3) les mots sont trouvés ailleurs (nom de rue). Ainsi « ronchamp » donne Ronchamp, et non la
 * « route de Ronchamp » d'une commune voisine (audit du 14/10/2026).
 */
export function chercher(d: DonneesTache, texte: string): number[] {
  const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[-']/g, " ").replace(/\s+/g, " ").trim();
  const requete = norm(texte);
  const mots = requete.split(/[\s,]+/).filter(Boolean);
  if (!mots.length) return [];
  const exacte: number[] = [], commune: number[] = [], ailleurs: number[] = [];
  for (let i = 0; i < d.libelles.length; i++) {
    const [num, voie, com] = d.libelles[i];
    const c = norm(com);
    if (c === requete) { exacte.push(i); continue; }
    const l = norm(`${num} ${voie} ${com}`);
    if (!mots.every((m) => l.includes(m))) continue;
    if (mots.every((m) => c.includes(m))) commune.push(i);
    else if (ailleurs.length < 10) ailleurs.push(i);
  }
  // Centre-bourg : adresses les plus proches du centre de gravité des adresses de la commune.
  const parBourg = (liste: number[]) => {
    if (liste.length < 2) return liste;
    let lon = 0, lat = 0;
    for (const i of liste) { lon += d.adresses[2 * i]; lat += d.adresses[2 * i + 1]; }
    lon /= liste.length; lat /= liste.length;
    const dist = (i: number) => (d.adresses[2 * i] - lon) ** 2 + (d.adresses[2 * i + 1] - lat) ** 2;
    return [...liste].sort((a, b) => dist(a) - dist(b));
  };
  return [...parBourg(exacte), ...commune, ...ailleurs].slice(0, 10);
}

/** Classes de temps depuis l'appel, en minutes : bleu avant 20 min (objectif maximal du SDACR), rouge après. */
export const CLASSES_TEMPS = [
  { max: 10, couleur: "--div-6", libelle: "< 10" },
  { max: 15, couleur: "--div-5", libelle: "10-15" },
  { max: 20, couleur: "--div-4", libelle: "15-20" },
  { max: 25, couleur: "--div-3", libelle: "20-25" },
  { max: 30, couleur: "--div-2", libelle: "25-30" },
  { max: 999, couleur: "--div-1", libelle: "≥ 30" },
];
