// Indicateurs du tableau de bord d'un CPI. Même règle que la fonction indicateurs() de calcul/cpi_demo.py :
// tests/cpi-droits.test.ts vérifie que les deux donnent le même résultat pour les 59 CPI.
import type { DossierCpi, Indicateurs, Mission } from "./types";

export const MISSIONS: Record<Mission, string> = { SAP: "Secours à personne", INC: "Incendie", AVP: "Accident de la route" };

/** Nombre de jours entre deux dates ISO (b - a). */
export function jours(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

export function ajouterJours(d: string, n: number): string {
  return new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
}

/**
 * Pompiers aptes, sans arrêt en cours et formés pour la mission.
 * Ce n'est PAS la disponibilité en temps réel (interdite) : c'est la capacité du CPI sur le papier.
 */
export function mobilisable(d: DossierCpi, m: Mission): number {
  return d.pompiers.filter((p) => p.aptitude.conclusion === "apte" && p.arret === null && p.competences.includes(m)).length;
}

/** Toutes les dates à surveiller, avec ce qu'elles concernent. */
export function echeances(d: DossierCpi): { date: string; quoi: string; pour: string }[] {
  const l: { date: string; quoi: string; pour: string }[] = [];
  for (const p of d.pompiers) {
    l.push({ date: p.aptitude.prochaine, quoi: "Visite médicale d'aptitude", pour: p.nom });
    l.push({ date: p.fin_engagement, quoi: "Fin d'engagement (renouveler par arrêté)", pour: p.nom });
  }
  for (const v of d.vehicules) {
    l.push({ date: v.controle_technique, quoi: "Contrôle technique", pour: v.libelle });
    l.push({ date: v.assurance, quoi: "Assurance", pour: v.libelle });
  }
  for (const c of d.controles_annuels) l.push({ date: c.prochain, quoi: "Contrôle annuel", pour: c.objet });
  for (const e of d.epi) l.push({ date: e.prochain_controle, quoi: "Contrôle des EPI", pour: e.type });
  for (const a of d.controle.actions) if (a.statut === "ouverte") l.push({ date: a.echeance, quoi: "Action du plan", pour: a.libelle });
  return l.sort((a, b) => a.date.localeCompare(b.date));
}

export function indicateurs(d: DossierCpi): Indicateurs {
  const ref = d.date_reference;
  const fin = ajouterJours(ref, 90);
  const dates = echeances(d).map((e) => e.date);
  return {
    effectif: d.pompiers.length,
    a_jour_visite: d.pompiers.filter((p) => p.aptitude.prochaine >= ref).length,
    fmpa: d.pompiers.filter((p) => p.fmpa_annee).length,
    mobilisable: { SAP: mobilisable(d, "SAP"), INC: mobilisable(d, "INC"), AVP: mobilisable(d, "AVP") },
    actions_ouvertes: d.controle.actions.filter((a) => a.statut === "ouverte").length,
    echeances_90: dates.filter((x) => x >= ref && x <= fin).length,
    en_retard: dates.filter((x) => x < ref).length,
    peremptions_30: d.peremptions.filter((p) => p.date <= ajouterJours(ref, 30)).length,
  };
}

/** État d'un produit qui se périme, comme les DLC en magasin : on retire avant la date, pas après. */
export function etatPeremption(date: string, ref: string): { cle: "perime" | "30" | "90" | "ok"; texte: string } {
  const j = jours(ref, date);
  if (j < 0) return { cle: "perime", texte: `Périmé depuis ${-j} j : à retirer` };
  if (j <= 30) return { cle: "30", texte: `À remplacer sous ${j} j` };
  if (j <= 90) return { cle: "90", texte: `À commander (${j} j)` };
  return { cle: "ok", texte: "En date" };
}
