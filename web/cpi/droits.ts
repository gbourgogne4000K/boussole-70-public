// LA fonction de droits du guichet des CPI. Tout l'écran passe par elle : aucune autre règle d'accès ailleurs.
//
// Démonstration : elle s'applique dans le navigateur, sur un site statique. Elle montre le modèle, elle ne
// protège rien (n'importe qui peut lire les fichiers du site). Dans la vraie version, la même règle est
// appliquée trois fois côté serveur : lot web livré seulement à qui y a droit (404 sinon),
// contrôle de chaque route, puis sécurité par ligne (RLS) dans PostgreSQL.
//
// Testée par tests/cpi-droits.test.ts : pour chaque rôle, lire un autre CPI doit échouer.

export type Role = "maire" | "chef" | "compagnie" | "direction" | "admin";

/** Identité de démonstration. `cpi` pour le maire et le chef de corps, `centre` pour le chef de compagnie. */
export interface Identite {
  id: string;
  role: Role;
  libelle: string;
  cpi?: string;
  centre?: string;
}

/** Les modules d'un dossier de CPI. */
export const MODULES = ["tableau", "controles", "equipement", "personnel", "finances", "interventions", "documents"] as const;
export type Module = (typeof MODULES)[number];

/** Données interdites à tous les rôles. Elles n'existent pas dans les fichiers ; la règle le redit. */
export const INTERDITS = ["dossier-medical", "motif-inaptitude", "motif-arret", "disponibilite-temps-reel", "victimes"] as const;

export type Ressource =
  | { type: "cpi"; cpi: string; module: Module }
  | { type: "fiche-pompier"; cpi: string }
  | { type: "export-etat"; cpi: string } // état des effectifs au 31/12, envoyé par le maire
  | { type: "vue-sdis" }
  | { type: "synthese"; cpi: string } // une ligne de la vue SDIS
  | { type: "export-ca" } // export pour le conseil d'administration
  | { type: "journal" } // journal complet
  | { type: "journal-cpi"; cpi: string } // qui a consulté les fiches des pompiers de ce CPI
  | { type: "comptes" }
  | { type: "interdit"; quoi: (typeof INTERDITS)[number] };

export type Saisie = "manoeuvre" | "inventaire" | "arrete" | "notification" | "action";

/** Ce qu'il faut savoir des CPI pour décider : le centre de rattachement de chacun. */
export interface Contexte {
  rattachement: Record<string, string>;
}

/** Le CPI est-il dans le périmètre de cette identité ? Un CPI inconnu n'est dans aucun périmètre. */
export function dansPerimetre(qui: Identite, cpi: string, ctx: Contexte): boolean {
  if (!(cpi in ctx.rattachement)) return false;
  switch (qui.role) {
    case "maire":
    case "chef":
      return qui.cpi === cpi;
    case "compagnie":
      return qui.centre !== undefined && ctx.rattachement[cpi] === qui.centre;
    case "direction":
      return true;
    case "admin":
      return false; // l'administrateur technique ne voit aucune donnée métier
  }
}

/** Qui voit quel module, dans son périmètre. */
const MODULES_PAR_ROLE: Record<Role, readonly Module[]> = {
  maire: MODULES,
  chef: ["tableau", "controles", "equipement", "personnel", "interventions", "documents"], // finances : celles du maire
  compagnie: ["tableau", "controles", "equipement", "personnel", "interventions", "documents"],
  direction: MODULES,
  admin: [],
};

export function modulesVisibles(qui: Identite): readonly Module[] {
  return MODULES_PAR_ROLE[qui.role];
}

/** La règle unique : cette identité peut-elle lire cette ressource ? */
export function peutLire(qui: Identite, r: Ressource, ctx: Contexte): boolean {
  switch (r.type) {
    case "interdit":
      return false; // personne, jamais
    case "cpi":
      return dansPerimetre(qui, r.cpi, ctx) && MODULES_PAR_ROLE[qui.role].includes(r.module);
    case "fiche-pompier":
      return dansPerimetre(qui, r.cpi, ctx) && MODULES_PAR_ROLE[qui.role].includes("personnel");
    case "export-etat":
      return qui.role === "maire" && dansPerimetre(qui, r.cpi, ctx);
    case "vue-sdis":
      return qui.role === "compagnie" || qui.role === "direction";
    case "synthese":
      return (qui.role === "compagnie" || qui.role === "direction") && dansPerimetre(qui, r.cpi, ctx);
    case "export-ca":
      return qui.role === "direction";
    case "journal":
      return qui.role === "direction" || qui.role === "admin";
    case "journal-cpi":
      return qui.role === "maire" && dansPerimetre(qui, r.cpi, ctx);
    case "comptes":
      return qui.role === "admin";
  }
}

/** Qui saisit quoi : le maire ses arrêtés, le chef de corps les manœuvres et l'inventaire, le SDIS le plan d'action. */
const SAISIES_PAR_ROLE: Record<Role, readonly Saisie[]> = {
  maire: ["arrete", "notification"],
  chef: ["manoeuvre", "inventaire"],
  compagnie: ["action"],
  direction: ["action"],
  admin: [],
};

export function peutSaisir(qui: Identite, saisie: Saisie, cpi: string, ctx: Contexte): boolean {
  return dansPerimetre(qui, cpi, ctx) && SAISIES_PAR_ROLE[qui.role].includes(saisie);
}

/** Les CPI que cette identité peut ouvrir, dans l'ordre du contexte. */
export function cpisVisibles(qui: Identite, ctx: Contexte): string[] {
  return Object.keys(ctx.rattachement).filter((c) => dansPerimetre(qui, c, ctx));
}

/** Une ligne du journal est-elle visible ? Direction et administrateur : tout. Maire : qui a consulté les fiches de ses pompiers. */
export function ligneJournalVisible(qui: Identite, ligne: { action: string; cpi: string | null }, ctx: Contexte): boolean {
  if (peutLire(qui, { type: "journal" }, ctx)) return true;
  return ligne.action === "consultation-fiche-pompier" && ligne.cpi !== null && peutLire(qui, { type: "journal-cpi", cpi: ligne.cpi }, ctx);
}

/** Erreur levée quand une lecture est refusée. Le message est le même que pour une ressource inexistante (principe du 404). */
export class Refus extends Error {
  constructor() {
    super("Introuvable");
  }
}

export function exiger(qui: Identite, r: Ressource, ctx: Contexte): void {
  if (!peutLire(qui, r, ctx)) throw new Refus();
}
