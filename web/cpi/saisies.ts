// Saisies de démonstration (manœuvres, inventaire, arrêtés envoyés, réglage des notifications, actions closes).
// Gardées dans ce navigateur seulement (localStorage, protégé) ; en vraie version : tables du schéma cpi.
// La fonction de droits décide avant chaque saisie (peutSaisir), et chaque saisie va au journal.
import type { DossierCpi } from "./types";

export interface SaisiesCpi {
  manoeuvres?: { date: string; theme: string; presents: number }[];
  arretes_envoyes?: Record<number, string>;
  actions?: Record<string, "ouverte" | "faite">;
  inventaire?: Record<number, number>;
  notification?: boolean;
}

const CLE = "boussole-cpi-saisies";
let memoire: Record<string, SaisiesCpi> = lire();

function lire(): Record<string, SaisiesCpi> {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(CLE) ?? "{}");
  } catch {
    return {};
  }
}

export function saisiesDe(cpi: string): SaisiesCpi {
  return memoire[cpi] ?? {};
}

export function enregistrer(cpi: string, modifier: (s: SaisiesCpi) => void): void {
  const s = (memoire[cpi] ??= {});
  modifier(s);
  try {
    globalThis.localStorage?.setItem(CLE, JSON.stringify(memoire));
  } catch {
    /* stockage indisponible : la saisie vit le temps de la visite */
  }
}

/** Applique les saisies au dossier chargé (le fichier, lui, ne change jamais). */
export function appliquer(d: DossierCpi): DossierCpi {
  const s = saisiesDe(d.id);
  if (s.manoeuvres) d.manoeuvres = [...d.manoeuvres, ...s.manoeuvres].sort((a, b) => a.date.localeCompare(b.date));
  for (const [i, date] of Object.entries(s.arretes_envoyes ?? {})) if (d.arretes[+i]) d.arretes[+i].envoye_sdis = date;
  for (const a of d.controle.actions) if (s.actions?.[a.id]) a.statut = s.actions[a.id];
  for (const [i, n] of Object.entries(s.inventaire ?? {})) if (d.inventaire[+i]) d.inventaire[+i].present = n;
  return d;
}
