// Journal d'audit de démonstration, chaîné par empreinte SHA-256.
//
// Chaque ligne porte l'empreinte de la ligne précédente : modifier ou retirer une ligne casse la chaîne,
// et verifierChaine() dit à quelle ligne. Démonstration : le journal vit dans ce navigateur (localStorage),
// donc quelqu'un qui efface tout repart de zéro sans trace. Dans la vraie version, la table est en ajout
// seul dans PostgreSQL (aucun droit de modification ni de suppression, même pour l'application).
//
// La page doit marcher sans localStorage (navigation privée, stockage bloqué) : tout accès est protégé,
// et le journal reste alors en mémoire le temps de la visite.

export type ActionJournal =
  | "changement-identite"
  | "consultation-cpi"
  | "consultation-fiche-pompier"
  | "saisie"
  | "export"
  | "refus";

export interface Ligne {
  n: number;
  horodatage: string;
  qui: string;
  qui_libelle: string;
  action: ActionJournal;
  cible: string;
  cpi: string | null;
  precedente: string;
  empreinte: string;
}

export const ORIGINE = "0".repeat(64); // « empreinte précédente » de la toute première ligne
const CLE = "boussole-cpi-journal";

/** Texte haché : les champs dans un ordre fixe, pour que n'importe qui puisse refaire le calcul. */
export function texteDeLaLigne(l: Omit<Ligne, "empreinte">): string {
  return JSON.stringify([l.n, l.horodatage, l.qui, l.qui_libelle, l.action, l.cible, l.cpi, l.precedente]);
}

export async function sha256(texte: string): Promise<string> {
  const octets = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte));
  return [...new Uint8Array(octets)].map((o) => o.toString(16).padStart(2, "0")).join("");
}

/** Vérifie toute la chaîne. Rend le numéro de la première ligne fautive, ou null si tout est intact. */
export async function verifierChaine(lignes: Ligne[]): Promise<{ ok: boolean; rupture: number | null }> {
  let precedente = ORIGINE;
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    if (l.n !== i + 1 || l.precedente !== precedente || (await sha256(texteDeLaLigne(l))) !== l.empreinte) {
      return { ok: false, rupture: i + 1 };
    }
    precedente = l.empreinte;
  }
  return { ok: true, rupture: null };
}

/** Le journal : ajout seul, écritures mises en file pour que deux ajouts rapprochés ne se chevauchent pas. */
export class Journal {
  private lignes: Ligne[] = [];
  private file: Promise<unknown> = Promise.resolve();
  readonly persistant: boolean;

  constructor(private stockage: Storage | null = Journal.stockageDisponible()) {
    this.persistant = this.stockage !== null;
    try {
      const brut = this.stockage?.getItem(CLE);
      if (brut) this.lignes = JSON.parse(brut);
    } catch {
      this.lignes = []; // stockage illisible : on repart d'un journal vide, en mémoire
    }
  }

  static stockageDisponible(): Storage | null {
    try {
      const s = globalThis.localStorage;
      if (!s) return null;
      s.setItem("boussole-essai", "1");
      s.removeItem("boussole-essai");
      return s;
    } catch {
      return null;
    }
  }

  tout(): Ligne[] {
    return this.lignes.slice();
  }

  /** Ajoute une ligne. L'horodatage est celui du poste (en vraie version : celui du serveur). */
  ajouter(champs: { qui: string; qui_libelle: string; action: ActionJournal; cible: string; cpi: string | null }): Promise<Ligne> {
    const tache = this.file.then(async () => {
      const sans: Omit<Ligne, "empreinte"> = {
        n: this.lignes.length + 1,
        horodatage: new Date().toISOString(),
        ...champs,
        precedente: this.lignes.length ? this.lignes[this.lignes.length - 1].empreinte : ORIGINE,
      };
      const ligne: Ligne = { ...sans, empreinte: await sha256(texteDeLaLigne(sans)) };
      this.lignes.push(ligne);
      try {
        this.stockage?.setItem(CLE, JSON.stringify(this.lignes));
      } catch {
        /* stockage plein ou bloqué : la ligne reste en mémoire */
      }
      return ligne;
    });
    this.file = tache.catch(() => undefined);
    return tache;
  }

  /** Attend que toutes les écritures en cours soient faites. */
  async attendre(): Promise<void> {
    await this.file;
  }
}
