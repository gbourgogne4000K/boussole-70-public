// Forme des fichiers produits par calcul/cpi_demo.py (web/public/donnees/cpi/).
// Aucune donnée médicale, aucun motif, aucune disponibilité individuelle, aucune victime : ces champs n'existent pas.

/** Résultat du contrôle 2025 tel que publié par le SDIS (CA-2025-71, p. 3). Réel. */
export interface ControlePublie {
  couleur: "vert" | "orange" | "rouge" | "non contrôlé";
  convention: string | null;
  observation: string | null;
  numero: number;
  source: string;
}

/** Une ligne de la liste publique des CPI (index.json). Réel et public. */
export interface CpiPublic {
  id: string;
  nom: string;
  commune: string;
  insee: string;
  population: number;
  lat: number;
  lon: number;
  rattachement: string;
  convention: string | null;
  controle_2025: ControlePublie | null;
  effectif: number;
}

export interface Index {
  date_reference: string;
  minimums: Record<Mission, number>;
  sources: { liste: string; controle: string; effectif: string };
  cpi: CpiPublic[];
}

export type Mission = "SAP" | "INC" | "AVP";

export interface Pompier {
  id: string;
  nom: string;
  grade: string;
  chef_de_corps: boolean;
  engagement: string;
  fin_engagement: string;
  double_engagement: boolean;
  competences: string[];
  /** Conclusion du certificat seulement (arrêté du 10/04/2025) : jamais le dossier médical. */
  aptitude: { conclusion: "apte" | "inapte" | "à revoir"; visite: string; prochaine: string };
  fmpa_annee: boolean;
  /** Existence et date de début d'un arrêt, jamais son motif. */
  arret: { debut: string } | null;
}

export interface Action {
  id: string;
  libelle: string;
  responsable: string;
  echeance: string;
  statut: "ouverte" | "faite";
  preuve: string | null;
}

export interface DossierCpi {
  id: string;
  nom: string;
  date_reference: string;
  pompiers: Pompier[];
  manoeuvres: { date: string; theme: string; presents: number }[];
  arretes: { type: string; pompier: string; date: string | null; envoye_sdis: string | null }[];
  controle: {
    publie: ControlePublie | null;
    detail: { date: string; controleurs: string; volets: { volet: string; couleur: string; constats: string[] }[] } | null;
    actions: Action[];
  };
  vehicules: { libelle: string; proprietaire: string; statut_public: string | null; source: string | null; controle_technique: string; assurance: string }[];
  epi: { type: string; dotation: number; conformes: number; prochain_controle: string }[];
  inventaire: { mission: string; objet: string; attendu: number; present: number }[];
  controles_annuels: { objet: string; dernier: string; prochain: string; resultat: string }[];
  bips: { nombre: number; pompiers: number };
  peremptions: { objet: string; rayon: string; lot: string; date: string }[];
  finances: {
    annee: number;
    au: string;
    lignes: { ligne: string; detail: string; montant: number; nature: string }[];
    vacations: { periode: string; total: number; lignes: { pompier: string; grade: string; heures: number; taux: number; montant: number }[] }[];
    taux_source: string;
    dotations: { objet: string; valeur: number }[];
    minoration: { annee: number; euros_par_habitant: number; montant: number }[];
    minoration_source: string;
  };
  interventions: { annee: number; total: number; par_nature: Record<string, number>; par_mois: number[]; sur_la_commune: number; hors_commune: number };
  documents: { titre: string; date: string | null; etat: string; nature: string }[];
  comite: { date: string; objet: string }[];
}

/** Indicateurs d'un CPI pour la vue SDIS (synthese.json). Fictifs. */
export interface Indicateurs {
  effectif: number;
  a_jour_visite: number;
  fmpa: number;
  mobilisable: Record<Mission, number>;
  actions_ouvertes: number;
  echeances_90: number;
  en_retard: number;
  peremptions_30: number;
}
