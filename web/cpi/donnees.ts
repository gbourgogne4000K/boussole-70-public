// Chargement des données du guichet, toujours APRÈS la décision de la fonction de droits.
// Un refus lève Refus avant toute requête : l'écran ne va même pas chercher le fichier d'un autre CPI.
// (Sur un site statique, quelqu'un qui tape l'adresse du fichier le lit quand même : c'est la limite de la
// démonstration. En vraie version, le serveur répond 404 et la base refuse la ligne.)
import { exiger, peutLire, type Contexte, type Identite } from "./droits";
import type { DossierCpi, Index, Indicateurs } from "./types";

const BASE = `${import.meta.env?.BASE_URL ?? "/"}donnees/cpi/`;

type Lecteur = (url: string) => Promise<Response>;

async function lireJson<T>(nom: string, lire: Lecteur): Promise<T> {
  const r = await lire(BASE + nom);
  if (!r.ok) throw new Error(`Fichier introuvable : ${nom} (${r.status})`);
  return r.json() as Promise<T>;
}

/** Liste publique des CPI : noms, communes, positions, rattachement, convention, contrôle publié. Lisible par tous. */
export function chargerIndex(lire: Lecteur = fetch): Promise<Index> {
  return lireJson<Index>("index.json", lire);
}

export function contexteDe(index: Index): Contexte {
  return { rattachement: Object.fromEntries(index.cpi.map((c) => [c.id, c.rattachement])) };
}

/**
 * Dossier d'un CPI, réduit à ce que l'identité a le droit de voir.
 * Refus (même message qu'un dossier inexistant) si le CPI est hors périmètre.
 */
export async function chargerDossier(qui: Identite, cpi: string, ctx: Contexte, lire: Lecteur = fetch): Promise<DossierCpi> {
  exiger(qui, { type: "cpi", cpi, module: "tableau" }, ctx);
  return filtrerDossier(qui, await lireJson<DossierCpi>(`${encodeURIComponent(cpi)}.json`, lire), ctx);
}

/** Retire du dossier les parties que l'identité ne voit pas (ex. : les finances pour le chef de corps). */
export function filtrerDossier(qui: Identite, d: DossierCpi, ctx: Contexte): DossierCpi {
  exiger(qui, { type: "cpi", cpi: d.id, module: "tableau" }, ctx);
  const copie: DossierCpi = structuredClone(d);
  if (!peutLire(qui, { type: "cpi", cpi: d.id, module: "finances" }, ctx)) {
    copie.finances = { ...copie.finances, lignes: [], vacations: [], dotations: [], minoration: [] };
  }
  if (!peutLire(qui, { type: "cpi", cpi: d.id, module: "personnel" }, ctx)) copie.pompiers = [];
  return copie;
}

/** Indicateurs de la vue SDIS, limités au périmètre (chef de compagnie : ses CPI ; direction : les 59). */
export async function chargerSynthese(qui: Identite, ctx: Contexte, lire: Lecteur = fetch): Promise<(Indicateurs & { id: string })[]> {
  exiger(qui, { type: "vue-sdis" }, ctx);
  const s = await lireJson<{ cpi: (Indicateurs & { id: string })[] }>("synthese.json", lire);
  return s.cpi.filter((l) => peutLire(qui, { type: "synthese", cpi: l.id }, ctx));
}
