// Intégrée dans la fenêtre de la carte (?integre=1) : pas de lien « Retour à la carte ».
if (new URLSearchParams(location.search).has("integre")) document.getElementById("retour")?.remove();
// Page « Méthodologie » : les hypothèses et les contrôles sont lus dans les fichiers du modèle,
// pour que la page dise toujours ce que la carte utilise vraiment.
const BASE = `${import.meta.env.BASE_URL}donnees/`;
const json = async (n: string) => (await fetch(BASE + n)).json();
const nb = (v: number, d = 2) => v.toLocaleString("fr-FR", { maximumFractionDigits: d });

async function remplir() {
  const [h, v, meta] = await Promise.all([json("hypotheses.json"), json("verite.json"), json("meta.json")]);
  document.getElementById("date-calcul")!.textContent = `Calcul du ${new Date(meta.calcule_le).toLocaleDateString("fr-FR")}.`;
  const lignes: [string, string, string][] = [
    ["Délai de départ, garde de professionnels", `${h.delai_depart_min.garde_professionnels.valeur} min`, h.delai_depart_min.garde_professionnels.source],
    ["Délai de départ, volontaires d'astreinte", `${h.delai_depart_min.astreinte_volontaires.valeur} min`, h.delai_depart_min.astreinte_volontaires.source],
    ["Délai de départ, CPI", `${h.delai_depart_min.cpi.valeur} min`, h.delai_depart_min.cpi.source],
    ["Délai de départ, centre voisin", `${h.delai_depart_min.voisin.valeur} min`, h.delai_depart_min.voisin.source],
    ["Gardes de professionnels", "Vesoul jour et nuit ; autres centres principaux en semaine de 7 h à 18 h", h.garde_professionnels.source],
    ["Pénalité de second appel", `${h.penalite_second_appel_min.valeur} min`, h.penalite_second_appel_min.source],
    ["Calage des centres de volontaires sur leur non-réponse", h.calage_non_reponse_ci.valeur, h.calage_non_reponse_ci.source],
    ["Pompiers de CPI disponibles par jour", String(h.cpi_disponibles_par_jour.valeur), h.cpi_disponibles_par_jour.source],
    ["Disponibilité d'un centre voisin", `${nb(100 * h.voisins.probabilite_disponible.valeur)} %`, h.voisins.probabilite_disponible.source],
    ["Traitement de l'alerte", `${h.simulateur_departs.traitement_alerte_s.valeur} s`, h.simulateur_departs.traitement_alerte_s.source],
    ["Étapes de l'appel", `décroché ${h.etapes.decroche_s} s, questionnement ${h.etapes.questionnement_s} s, décision ${h.etapes.decision_alerte_s} s`, h.etapes._source],
    ["Bips, habillage et départ", `${h.etapes.transmission_bip_s} s, puis ${h.etapes.habillage_depart_s} s`, h.etapes._source],
    ["Durée d'engagement", `${h.simulateur_departs.duree_engagement_min.suap} / ${h.simulateur_departs.duree_engagement_min.incendie} / ${h.simulateur_departs.duree_engagement_min.premier_secours} / ${h.simulateur_departs.duree_engagement_min.operations_diverses} min (secours à personne / incendie / premier secours / opérations diverses)`, h.simulateur_departs.duree_engagement_min.source],
    ["Engins par centre", "VSAV : CIP 3, CI 1 ; FPT : CIP 2, CI 1 ; VTU : CIP 2, CI 1 ; secours routier : 7 centres dotés", h.simulateur_departs.engins_par_centre.source],
    ["Premier appelé", "centre de 1er appel du plan officiel, sinon le plus rapide", `${h.plan_deploiement.source}. ${h.plan_deploiement.regle}`],
    // Une ligne par mission : nom, équipage minimum et article du règlement opérationnel qui le fixe.
    ...Object.values<any>(h.missions).map((m): [string, string, string] => [m.nom.split(" (")[0], `${m.effectif} pompiers${m.effectif_cpi ? ` (CPI : ${m.effectif_cpi})` : ""}`,
      [m.source_effectif, m.source_effectif_cpi].filter(Boolean).join(" ; ") || "Hypothèse"]),
  ];
  document.getElementById("table-hypotheses")!.innerHTML = `<table><thead><tr><th>Paramètre</th><th>Valeur</th><th>Source</th></tr></thead><tbody>${
    lignes.map((l) => `<tr><td>${l[0]}</td><td class="chiffres">${l[1]}</td><td class="note">${l[2]}</td></tr>`).join("")}</tbody></table>`;
  // Une ligne par contrôle : quel chiffre, la valeur publiée, celle du modèle, le critère, et sa nature.
  // « Calage » : le modèle a été réglé sur ce chiffre, ce n'est donc pas une preuve.
  const libelle: Record<string, { nom: string; publie: (x: number) => string; modele: (x: number) => string; critere: (r: any) => string }> = {
    pct_20min: { nom: "Interventions incendie et secours à personne en moins de 20 minutes", publie: (x) => `${nb(x)} %`, modele: (x) => `${nb(x)} %`, critere: (r) => `± ${nb(r.tolerance)} points` },
    delai_suap: { nom: "Délai moyen d'arrivée, secours à personne (2025)", publie: (x) => `${nb(x)} min`, modele: (x) => `${nb(x)} min`, critere: (r) => `± ${nb(r.tolerance)} min` },
    delai_incendie: { nom: "Délai moyen d'arrivée, incendie (2025)", publie: (x) => `${nb(x)} min`, modele: (x) => `${nb(x)} min`, critere: (r) => `± ${nb(r.tolerance)} min` },
    non_reponse_spearman: { nom: "Non-réponse au premier appel, ordre des centres", publie: () => "taux par centre", modele: (x) => `corrélation ${nb(x)}`, critere: () => "réglé sur ces taux" },
    secteurs_ecart_median_pct: { nom: "Population des secteurs de premier appel (28 centres)", publie: () => "population par secteur", modele: (x) => `écart médian ${nb(x, 1)} %`, critere: (r) => `écart médian < ${nb(r.publie)} %` },
    communes_plus_20min: { nom: "Communes à plus de 20 minutes de tout centre", publie: (x) => `${nb(x)} communes`, modele: (x) => `${nb(x)} communes`, critere: (r) => `± ${nb(r.tolerance)} (méthode non publiée)` },
  };
  const nature: Record<string, string> = { preuve: "preuve", calage: "calage, pas une preuve", indicatif: "indicatif" };
  const verdict = (r: any) => {
    if (r.nature === "calage") return "réglé dessus";
    if (!r.ok) return "écart hors critère";
    // Réussite de justesse : moins de 10 % de marge par rapport au critère.
    const marge = r.test === "secteurs_ecart_median_pct" ? (r.publie - r.modele) / r.publie : r.tolerance ? 1 - Math.abs(r.modele - r.publie) / r.tolerance : 1;
    return marge < 0.1 ? "réussi de justesse" : "réussi";
  };
  document.getElementById("table-controles")!.innerHTML = `<table><thead><tr><th>Chiffre comparé</th><th>Publié</th><th>Modèle</th><th>Critère</th><th>Résultat</th></tr></thead><tbody>${
    v.resultats.map((r: any) => {
      const l = libelle[r.test] ?? { nom: r.test, publie: nb, modele: nb, critere: () => "" };
      return `<tr><td>${l.nom}<br><span class="note">${r.source}</span></td><td class="chiffres">${l.publie(r.publie)}</td><td class="chiffres">${l.modele(r.modele)}</td><td>${l.critere(r)}</td><td>${verdict(r)}<br><span class="note">${nature[r.nature]}</span></td></tr>`;
    }).join("")}</tbody></table>`;
}
remplir();
