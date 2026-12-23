// Guichet des CPI (outil 3 de Boussole 70). Écran unique, sans framework.
//
// Principe : une identité de démonstration (« Se connecter en tant que »), une seule fonction de droits
// (droits.ts) consultée avant chaque lecture, chaque saisie et chaque export, et un journal d'audit chaîné
// (journal.ts). Navigation par l'adresse (#/cpi/<id>/<module>, #/sdis, #/journal, #/admin) : taper l'adresse
// d'un autre CPI ne contourne rien, la fonction de droits répond « introuvable » comme le ferait le serveur.
import { cpisVisibles, MODULES, modulesVisibles, peutLire, peutSaisir, Refus, ligneJournalVisible, type Contexte, type Identite, type Module, type Saisie } from "./droits";
import { chargerDossier, chargerIndex, chargerSynthese, contexteDe } from "./donnees";
import { echeances, etatPeremption, indicateurs, jours, MISSIONS } from "./indicateurs";
import { Journal, sha256, verifierChaine, type ActionJournal, type Ligne } from "./journal";
import { appliquer, enregistrer, saisiesDe } from "./saisies";
import type { CpiPublic, DossierCpi, Index, Indicateurs, Mission } from "./types";

// ---------------------------------------------------------------- petits outils d'affichage

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const dateFr = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString("fr-FR") : "non renseignée");
const heureFr = (iso: string) => new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" });
const euros = (n: number) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)} %` : "-");

/** Étiquette de nature : chaque chiffre dit s'il est publié, déduit ou fictif. */
const nature = (n: "publie" | "fictif" | "deduit", texte?: string) =>
  `<span class="nature nature-${n}">${texte ?? { publie: "publié", fictif: "fictif", deduit: "déduit" }[n]}</span>`;

const COULEURS: Record<string, string> = { vert: "vert", orange: "orange", rouge: "rouge", "non contrôlé": "non-controle" };
const cleCouleur = (c: CpiPublic) => (c.controle_2025 ? COULEURS[c.controle_2025.couleur] : "non-publie");
const texteCouleur = (c: CpiPublic) => (c.controle_2025 ? c.controle_2025.couleur : "pas dans la liste publiée");
const pastille = (cle: string, texte: string) => `<span class="pastille p-${cle}">${esc(texte)}</span>`;

/**
 * Tableau lisible sur téléphone : chaque cellule porte le nom de sa colonne (data-l), affiché quand le
 * tableau passe en fiches sous 640 px. Les cellules reçoivent du HTML déjà échappé.
 */
function tableau(entetes: string[], lignes: string[][], classe = ""): string {
  if (!lignes.length) return `<p class="note">Rien à afficher.</p>`;
  return `<table class="t ${classe}"><thead><tr>${entetes.map((e) => `<th scope="col">${e}</th>`).join("")}</tr></thead><tbody>${lignes
    .map((l) => `<tr>${l.map((c, i) => `<td data-l="${esc(entetes[i])}">${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;
}

// ---------------------------------------------------------------- état

let index: Index;
let ctx: Contexte;
let parId: Record<string, CpiPublic> = {};
let qui: Identite | null = null;
const journal = new Journal();
const dossiers = new Map<string, DossierCpi>(); // dossiers déjà chargés pour l'identité courante
let dernierDossierNote = ""; // pour noter l'ouverture d'un dossier une fois, pas à chaque onglet
let detruireCarte: (() => void) | null = null;
let periodeVacations = -1;
let filtreCouleur = "";

const LIBELLES_MODULES: Record<Module | "journal", string> = {
  tableau: "Tableau de bord", controles: "Contrôles", equipement: "Équipement", personnel: "Personnel",
  finances: "Finances", interventions: "Interventions", documents: "Documents", journal: "Qui a consulté",
};
const LIBELLES_ACTIONS: Record<ActionJournal, string> = {
  "changement-identite": "Connexion (démonstration)", "consultation-cpi": "Ouverture d'un dossier",
  "consultation-fiche-pompier": "Consultation d'une fiche de pompier", saisie: "Saisie", export: "Export", refus: "Accès refusé",
};

function noter(action: ActionJournal, cible: string, cpi: string | null): Promise<Ligne> | undefined {
  if (!qui) return;
  return journal.ajouter({ qui: qui.id, qui_libelle: qui.libelle, action, cible, cpi });
}

// ---------------------------------------------------------------- identités de démonstration

function identiteDe(id: string): Identite | null {
  const [role, cle] = id.split(":");
  if (role === "direction") return { id, role, libelle: "Direction du SDIS 70" };
  if (role === "admin") return { id, role, libelle: "Administrateur technique" };
  if ((role === "maire" || role === "chef") && cle && parId[cle]) {
    const c = parId[cle];
    return role === "maire"
      ? { id, role, cpi: cle, libelle: `Maire de ${c.commune} (CPI ${c.nom})` }
      : { id, role, cpi: cle, libelle: `Chef de corps du CPI ${c.nom}` };
  }
  if (role === "compagnie" && cle && index.cpi.some((c) => c.rattachement === cle)) {
    return { id, role, centre: cle, libelle: `Chef de compagnie, centre de ${cle}` };
  }
  return null;
}

function remplirPerimetre() {
  const role = $<HTMLSelectElement>("role").value;
  const sel = $<HTMLSelectElement>("perimetre");
  sel.innerHTML = "";
  const avecPerimetre = role === "maire" || role === "chef" || role === "compagnie";
  $("champ-perimetre").hidden = !avecPerimetre;
  if (role === "maire") {
    $("etiquette-perimetre").textContent = "Commune";
    for (const c of index.cpi) sel.add(new Option(c.commune === c.nom ? c.commune : `${c.commune} (CPI ${c.nom})`, `maire:${c.id}`));
  } else if (role === "chef") {
    $("etiquette-perimetre").textContent = "CPI";
    for (const c of index.cpi) sel.add(new Option(c.nom, `chef:${c.id}`));
  } else if (role === "compagnie") {
    $("etiquette-perimetre").textContent = "Centre de rattachement";
    const centres = [...new Set(index.cpi.map((c) => c.rattachement))].sort((a, b) => a.localeCompare(b, "fr"));
    for (const ce of centres) sel.add(new Option(`${ce} (${index.cpi.filter((c) => c.rattachement === ce).length} CPI)`, `compagnie:${ce}`));
  }
  $<HTMLButtonElement>("entrer").disabled = !role;
}

async function entrer() {
  const role = $<HTMLSelectElement>("role").value;
  const id = role === "direction" || role === "admin" ? role : $<HTMLSelectElement>("perimetre").value;
  const nouvelle = identiteDe(id);
  if (!nouvelle) return;
  qui = nouvelle;
  dossiers.clear();
  dernierDossierNote = "";
  try {
    localStorage.setItem("boussole-cpi-identite", qui.id);
  } catch {
    /* sans stockage : l'identité vaut pour cette visite */
  }
  await noter("changement-identite", qui.libelle, qui.cpi ?? null);
  afficherIdentite();
  const accueil = routeAccueil();
  if (location.hash === accueil) rendre();
  else location.hash = accueil;
}

function afficherIdentite() {
  $("identite").innerHTML = qui
    ? `Connecté (démonstration) : <strong>${esc(qui.libelle)}</strong>. ${journal.persistant ? "" : "Journal gardé en mémoire seulement (stockage du navigateur indisponible)."}`
    : "Personne n'est connecté.";
}

function routeAccueil(): string {
  if (!qui) return "#/";
  if (qui.role === "maire" || qui.role === "chef") return `#/cpi/${qui.cpi}/tableau`;
  if (qui.role === "admin") return "#/admin";
  return "#/sdis";
}

// ---------------------------------------------------------------- aiguillage

async function rendre() {
  detruireCarte?.();
  detruireCarte = null;
  const zone = $("contenu");
  if (!qui) {
    if (location.hash && location.hash !== "#/") location.hash = "#/";
    return;
  }
  const morceaux = location.hash.replace(/^#\/?/, "").split("/");
  try {
    if (morceaux[0] === "cpi" && morceaux[1]) await rendreCpi(zone, decodeURIComponent(morceaux[1]), morceaux[2] || "tableau");
    else if (morceaux[0] === "sdis") await rendreVueSdis(zone);
    else if (morceaux[0] === "journal") await rendreJournal(zone);
    else if (morceaux[0] === "admin") rendreAdmin(zone);
    else location.hash = routeAccueil();
  } catch (e) {
    if (e instanceof Refus) {
      // Même réponse qu'une page inexistante : on ne dit pas si le CPI existe.
      await noter("refus", `Adresse demandée : ${location.hash}`, null);
      zone.innerHTML = `<section class="refus"><h1>Introuvable</h1><p>Cette page n'existe pas, ou vous n'y avez pas accès avec votre identité.</p>
        <p><a href="${routeAccueil()}">Revenir à mon espace</a></p></section>`;
    } else {
      console.error(e);
      zone.innerHTML = `<section class="refus"><h1>Données indisponibles</h1><p>${esc((e as Error).message)}</p>
        <p class="note">Les données de démonstration se génèrent avec calcul/cpi_demo.py.</p></section>`;
    }
  }
  zone.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- dossier d'un CPI (modules 1 à 7)

async function dossier(id: string): Promise<DossierCpi> {
  if (!dossiers.has(id)) dossiers.set(id, await chargerDossier(qui!, id, ctx));
  return appliquer(structuredClone(dossiers.get(id)!));
}

async function rendreCpi(zone: HTMLElement, id: string, onglet: string) {
  const estJournal = onglet === "journal";
  if (estJournal) {
    if (!peutLire(qui!, { type: "journal-cpi", cpi: id }, ctx)) throw new Refus();
  } else if (!(MODULES as readonly string[]).includes(onglet) || !peutLire(qui!, { type: "cpi", cpi: id, module: onglet as Module }, ctx)) {
    throw new Refus();
  }
  const d = await dossier(id);
  const c = parId[id];
  if (dernierDossierNote !== id) {
    dernierDossierNote = id;
    await noter("consultation-cpi", `Dossier du CPI ${c.nom}`, id);
  }
  const onglets = [...modulesVisibles(qui!)] as (Module | "journal")[];
  if (peutLire(qui!, { type: "journal-cpi", cpi: id }, ctx)) onglets.push("journal");
  const retour = peutLire(qui!, { type: "vue-sdis" }, ctx) ? `<p class="retour"><a href="#/sdis">← Vue SDIS</a></p>` : "";
  const convention = c.convention ? `convention signée le ${dateFr(c.convention)}` : "convention pas encore signée";
  zone.innerHTML = `${retour}
    <h1>CPI ${esc(c.nom)}</h1>
    <p class="sous-titre">Commune siège : ${esc(c.commune)} · centre de rattachement : ${esc(c.rattachement)} · ${convention} ${nature("publie")}</p>
    <nav class="onglets-cpi" aria-label="Rubriques du CPI">${onglets
      .map((o) => `<a href="#/cpi/${id}/${o}" ${o === onglet ? 'aria-current="page"' : ""}>${LIBELLES_MODULES[o]}</a>`)
      .join("")}</nav>
    <div class="module" id="module"></div>`;
  const m = $("module");
  const vue: Record<string, () => string | Promise<string>> = {
    tableau: () => vueTableau(d, c), controles: () => vueControles(d, c), equipement: () => vueEquipement(d),
    personnel: () => vuePersonnel(d), finances: () => vueFinances(d), interventions: () => vueInterventions(d),
    documents: () => vueDocuments(d), journal: () => vueJournalCpi(id),
  };
  m.innerHTML = await vue[onglet]();
}

// 1. Tableau de bord
function vueTableau(d: DossierCpi, c: CpiPublic): string {
  const ind = indicateurs(d);
  const ref = d.date_reference;
  const pub = c.controle_2025;
  const controle = pub
    ? `${pastille(cleCouleur(c), pub.couleur)}<p class="note">${esc(pub.observation ?? "")} ${pub.convention ? `· convention ${esc(pub.convention)}` : ""}</p>
       <p class="source">Source : ${esc(pub.source)} ${nature("publie")}</p>`
    : `${pastille("non-publie", "pas de résultat publié")}<p class="note">Ce CPI ne figure pas dans la liste du contrôle 2025.</p>
       <p class="source">Source : ${esc(index.sources.controle)} ${nature("publie")}</p>`;
  const mission = (Object.keys(MISSIONS) as Mission[]).map((m) => {
    const n = ind.mobilisable[m], min = index.minimums[m];
    return [esc(MISSIONS[m]), `<span class="chiffres">${n}</span>`, `<span class="chiffres">${min}</span>`,
      n >= min ? pastille("vert", "suffisant") : pastille("rouge", "sous le minimum")];
  });
  const liste = echeances(d);
  const fin = new Date(Date.parse(ref) + 90 * 86400000).toISOString().slice(0, 10);
  const retard = liste.filter((e) => e.date < ref);
  const proches = liste.filter((e) => e.date >= ref && e.date <= fin);
  const ligne = (e: { date: string; quoi: string; pour: string }) => [`<span class="chiffres">${dateFr(e.date)}</span>`, esc(e.quoi), esc(e.pour)];
  return `
    <p class="note">Situation au ${dateFr(ref)} (date de la démonstration).</p>
    <div class="tuiles">
      <section class="tuile"><h2>Dernier contrôle du SDIS</h2>${controle}</section>
      <section class="tuile"><h2>Actions ouvertes</h2><p class="grand chiffres">${ind.actions_ouvertes}</p>
        <p class="note"><a href="#/cpi/${d.id}/controles">Voir le plan d'action</a> ${nature("fictif")}</p></section>
      <section class="tuile"><h2>Effectif</h2><p class="grand chiffres">${ind.effectif}</p>
        <p class="source">pompiers volontaires, ${esc(index.sources.effectif)} ${nature("publie")}</p></section>
      <section class="tuile"><h2>Visite médicale à jour</h2><p class="grand chiffres">${pct(ind.a_jour_visite, ind.effectif)}</p>
        <p class="note">${ind.a_jour_visite} sur ${ind.effectif} ${nature("fictif")}</p></section>
      <section class="tuile"><h2>Manœuvre faite cette année</h2><p class="grand chiffres">${pct(ind.fmpa, ind.effectif)}</p>
        <p class="note">${ind.fmpa} sur ${ind.effectif} ${nature("fictif")}</p></section>
    </div>
    <h2>Pompiers mobilisables par mission</h2>
    <p class="note">Pompiers aptes, sans arrêt en cours et formés pour la mission, comparés au minimum de la convention (SDIS 70, CA-2025-71).
      Ce n'est pas la présence en temps réel : celle-ci n'est jamais affichée ici. ${nature("fictif")}</p>
    ${tableau(["Mission", "Aptes et formés", "Minimum", "État"], mission)}
    <h2>Échéances des 90 prochains jours</h2>
    ${tableau(["Date", "Quoi", "Pour qui ou quoi"], proches.map(ligne))}
    ${retard.length ? `<h2>Déjà dépassées</h2>${tableau(["Date", "Quoi", "Pour qui ou quoi"], retard.map(ligne), "en-retard")}` : ""}
    <p class="note">${nature("fictif")} Visites, engagements, contrôles techniques, assurances, contrôles annuels, EPI et actions du plan.</p>`;
}

// 2. Contrôles et plan d'action
function vueControles(d: DossierCpi, c: CpiPublic): string {
  const pub = d.controle.publie;
  const peutAgir = peutSaisir(qui!, "action", d.id, ctx);
  const publie = pub
    ? `<p>Résultat publié par le SDIS : ${pastille(cleCouleur(c), pub.couleur)} ${pub.observation ? `· « ${esc(pub.observation)} »` : ""}</p>
       <p>Convention : ${esc(pub.convention ?? "non renseignée")}${c.convention ? `, signée le ${dateFr(c.convention)}` : ""}.</p>`
    : `<p>Ce CPI ne figure pas dans la liste publiée du contrôle 2025 (34 CPI contrôlés ou programmés).</p>
       <p>Convention : ${c.convention ? `signée le ${dateFr(c.convention)}` : "pas de date publiée"}.</p>`;
  const detail = d.controle.detail
    ? `<p class="note">Contrôle du ${dateFr(d.controle.detail.date)} par les ${esc(d.controle.detail.controleurs)}. ${nature("fictif", "détail fictif")}</p>
       ${tableau(["Volet", "Couleur", "Constats"], d.controle.detail.volets.map((v) => [esc(v.volet), pastille(COULEURS[v.couleur], v.couleur), esc(v.constats.join(" "))]))}`
    : `<p class="note">Pas de grille détaillée pour ce CPI.</p>`;
  const actions = d.controle.actions.map((a) => {
    const etat = a.statut === "faite" ? pastille("vert", "faite") : a.echeance < d.date_reference ? pastille("rouge", "en retard") : pastille("orange", "ouverte");
    const bouton = peutAgir ? `<button type="button" class="lien" data-action="statut-action" data-id="${a.id}">${a.statut === "faite" ? "Rouvrir" : "Marquer faite"}</button>` : "";
    return [esc(a.libelle), esc(a.responsable), `<span class="chiffres">${dateFr(a.echeance)}</span>`, `${etat} ${bouton}`,
      a.preuve ? `<span class="fichier">${esc(a.preuve)}</span>` : "aucune"];
  });
  return `
    <h2>Contrôle 2025 du SDIS</h2>
    ${publie}
    <p class="source">Source : ${esc(index.sources.controle)}. Vert : conforme. Orange : ajustements techniques. Rouge : l'équipement incendie
      ne permet pas un engagement en sécurité. ${nature("publie")}</p>
    <h2>Grille du contrôle</h2>
    ${detail}
    <h2>Plan d'action</h2>
    <p class="note">Chaque action a un responsable, une échéance et ses preuves (photo, facture). Le suivi va jusqu'à la signature de la convention.
      ${peutAgir ? "Vous pouvez clore ou rouvrir une action (noté au journal)." : ""} ${nature("fictif")}</p>
    ${tableau(["Action", "Responsable", "Échéance", "État", "Preuve"], actions)}`;
}

// 3. Équipement
function vueEquipement(d: DossierCpi): string {
  const ref = d.date_reference;
  const etatDate = (x: string) => (x < ref ? pastille("rouge", `dépassé (${dateFr(x)})`) : `<span class="chiffres">${dateFr(x)}</span>`);
  const vehicules = d.vehicules.map((v) => [
    `${esc(v.libelle)}${v.statut_public ? `<br><span class="note">${esc(v.statut_public)} ${nature("publie")}</span>` : ""}`,
    esc(v.proprietaire), etatDate(v.controle_technique), etatDate(v.assurance)]);
  const epi = d.epi.map((e) => [esc(e.type), `<span class="chiffres">${e.dotation}</span>`,
    e.conformes < e.dotation ? `<span class="chiffres">${e.conformes}</span> ${pastille("orange", `${e.dotation - e.conformes} à remplacer`)}` : `<span class="chiffres">${e.conformes}</span>`,
    etatDate(e.prochain_controle)]);
  const missions = [...new Set(d.inventaire.map((i) => i.mission))];
  const inventaire = missions.map((mi) => `<h3>${esc(mi)}</h3>${tableau(["Objet", "Attendu", "Présent", "État"],
    d.inventaire.filter((i) => i.mission === mi).map((i) => [esc(i.objet), `<span class="chiffres">${i.attendu}</span>`, `<span class="chiffres">${i.present}</span>`,
      i.present >= i.attendu ? pastille("vert", "complet") : pastille("rouge", `manque ${i.attendu - i.present}`)]))}`).join("");
  const annuels = d.controles_annuels.map((c) => [esc(c.objet), `<span class="chiffres">${dateFr(c.dernier)}</span>`, etatDate(c.prochain),
    c.resultat === "conforme" ? pastille("vert", "conforme") : pastille("orange", "réserve")]);
  const dlc = [...d.peremptions].sort((a, b) => a.date.localeCompare(b.date)).map((p) => {
    const e = etatPeremption(p.date, ref);
    const cle = { perime: "rouge", "30": "orange", "90": "jaune", ok: "vert" }[e.cle];
    return [esc(p.objet), esc(p.rayon), esc(p.lot), `<span class="chiffres">${dateFr(p.date)}</span>`, pastille(cle, e.texte)];
  });
  const pointer = peutSaisir(qui!, "inventaire", d.id, ctx) ? `<button type="button" class="bouton" data-action="pointer-inventaire">Pointer l'inventaire</button>` : "";
  return `
    <p class="note">Tout l'équipement est ${nature("fictif")}, sauf les engins mis à disposition cités par le SDIS (CA-2025-71) ${nature("publie")}.</p>
    <h2>Véhicules</h2>${tableau(["Véhicule", "Propriétaire", "Contrôle technique", "Assurance"], vehicules)}
    <h2>Équipements de protection (EPI)</h2>${tableau(["Type", "Dotation", "Conformes", "Prochain contrôle"], epi)}
    <h2>Inventaire par fiche mission</h2>${pointer}${inventaire}
    <h2>Contrôles annuels</h2>${tableau(["Matériel", "Dernier", "Prochain", "Résultat"], annuels)}
    <h2>Bips</h2><p><span class="chiffres">${d.bips.nombre}</span> bips pour <span class="chiffres">${d.bips.pompiers}</span> pompiers
      ${d.bips.nombre < d.bips.pompiers ? pastille("orange", `${d.bips.pompiers - d.bips.nombre} à fournir`) : pastille("vert", "chacun a le sien")}</p>
    <h2>Péremptions</h2>
    <p class="note">Comme les dates limites en magasin : on retire avant la date. Rouge : périmé ; orange : moins de 30 jours ; jaune : moins de 90 jours.</p>
    ${tableau(["Produit", "Rayon", "Lot", "Date limite", "État"], dlc)}`;
}

// 4. Personnel
function vuePersonnel(d: DossierCpi): string {
  const ref = d.date_reference;
  const lignes = d.pompiers.map((p) => {
    const apt = { apte: "vert", "à revoir": "orange", inapte: "rouge" }[p.aptitude.conclusion];
    return [`<button type="button" class="lien nom-pompier" data-action="fiche" data-id="${p.id}">${esc(p.nom)}</button>${p.chef_de_corps ? '<br><span class="note">chef de corps</span>' : ""}`,
      esc(p.grade), p.fin_engagement < ref ? pastille("rouge", `${dateFr(p.fin_engagement)}`) : `<span class="chiffres">${dateFr(p.fin_engagement)}</span>`,
      `${pastille(apt, p.aptitude.conclusion)}${p.arret ? ' <span class="note">arrêt en cours</span>' : ""}`,
      p.aptitude.prochaine < ref ? pastille("rouge", dateFr(p.aptitude.prochaine)) : `<span class="chiffres">${dateFr(p.aptitude.prochaine)}</span>`];
  });
  const maire = peutSaisir(qui!, "arrete", d.id, ctx);
  const arretes = d.arretes.map((a, i) => [esc(a.type), esc(a.pompier), a.date ? `<span class="chiffres">${dateFr(a.date)}</span>` : pastille("orange", "à prendre"),
    a.envoye_sdis ? `<span class="chiffres">${dateFr(a.envoye_sdis)}</span>`
      : `${pastille("orange", "pas encore")}${maire && a.date ? ` <button type="button" class="lien" data-action="arrete-envoye" data-i="${i}">Noter l'envoi</button>` : ""}`]);
  const chef = peutSaisir(qui!, "manoeuvre", d.id, ctx);
  const manoeuvres = d.manoeuvres.map((m) => [`<span class="chiffres">${dateFr(m.date)}</span>`, esc(m.theme), `<span class="chiffres">${m.presents}</span>`]);
  return `
    <p class="encadre">Aucune donnée médicale ici : seulement la conclusion d'aptitude (apte, inapte, à revoir) et sa date.
      Le dossier médical reste au service de santé du SDIS. Ouvrir une fiche est noté au journal, et le maire voit qui l'a ouverte.</p>
    <h2>Pompiers <span class="note">(${d.pompiers.length}, identités fictives)</span></h2>
    ${tableau(["Pompier", "Grade", "Fin d'engagement", "Aptitude", "Prochaine visite"], lignes)}
    <h2>Arrêtés du maire et envoi au SDIS</h2>
    ${tableau(["Arrêté", "Pompier", "Date", "Envoyé au SDIS"], arretes)}
    ${peutLire(qui!, { type: "export-etat", cpi: d.id }, ctx) ? `<p><button type="button" class="bouton" data-action="export-etat">Préparer l'état des effectifs au 31/12 (CSV)</button>
      <span class="note">à envoyer au SDIS avant le 31/01</span></p>` : ""}
    <h2>Manœuvres de l'année</h2>
    ${chef ? `<p><button type="button" class="bouton" data-action="ajouter-manoeuvre">Saisir une manœuvre</button></p>` : ""}
    ${tableau(["Date", "Thème", "Présents"], manoeuvres)}
    <p class="note">${nature("fictif")} Personnel, arrêtés et manœuvres.</p>`;
}

// 5. Finances
function vueFinances(d: DossierCpi): string {
  const f = d.finances;
  if (periodeVacations < 0 || periodeVacations >= f.vacations.length) periodeVacations = f.vacations.length - 1;
  const v = f.vacations[periodeVacations];
  const lignes = f.lignes.map((l) => [`<strong>${esc(l.ligne)}</strong>`, `<span class="chiffres">${euros(l.montant)}</span>`, `${esc(l.detail)}<br>${nature(l.nature.startsWith("fictif (") ? "deduit" : "fictif", l.nature)}`]);
  const max = Math.max(...f.minoration.map((m) => m.montant), 1);
  return `
    <h2>Fiche ${f.annee} en cinq lignes</h2>
    <p class="note">Au ${dateFr(f.au)}. Montants ${nature("fictif")}.</p>
    ${tableau(["Ligne", "Montant", "Détail"], lignes, "finances")}
    <h2>Relevé des vacations extra-muros</h2>
    <p class="note">Le SDIS paie directement les heures de vos pompiers hors de la commune, tous les deux mois. Aujourd'hui le maire ne les voit pas
      (CA-2023-40) : ce relevé lui est envoyé à chaque paiement.</p>
    <label class="champ">Période <select data-change="periode">${f.vacations.map((p, i) => `<option value="${i}" ${i === periodeVacations ? "selected" : ""}>${esc(p.periode)}</option>`).join("")}</select></label>
    ${tableau(["Pompier", "Grade", "Heures", "Taux horaire", "Montant"], v.lignes.map((l) => [esc(l.pompier), esc(l.grade), `<span class="chiffres">${l.heures}</span>`,
      `<span class="chiffres">${euros(l.taux)}</span>`, `<span class="chiffres">${euros(l.montant)}</span>`]))}
    <p><strong>Total de la période : <span class="chiffres">${euros(v.total)}</span></strong> ${nature("fictif", "heures fictives")}</p>
    <p class="source">Taux horaires : ${esc(f.taux_source)} ${nature("publie")}</p>
    <h2>Ce que le SDIS fournit en nature</h2>
    ${tableau(["Dotation", "Valeur"], f.dotations.map((x) => [esc(x.objet), `<span class="chiffres">${euros(x.valeur)}</span>`]))}
    <p class="note">${nature("fictif")}</p>
    <h2>Minoration de la contribution jusqu'en 2028</h2>
    ${tableau(["Année", "Par habitant", "Minoration", ""], f.minoration.map((m) => [String(m.annee), `<span class="chiffres">${euros(m.euros_par_habitant)}</span>`,
      `<span class="chiffres">${euros(m.montant)}</span>`, `<span class="barre" style="--l:${Math.round((100 * m.montant) / max)}%"></span>`]))}
    <p class="source">${esc(f.minoration_source)}. Un CPI intercommunal couvre plus d'habitants que sa commune siège. ${nature("deduit")}</p>`;
}

// 6. Interventions
function vueInterventions(d: DossierCpi): string {
  const it = d.interventions;
  const mois = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  const max = Math.max(...it.par_mois, 1);
  const notif = peutSaisir(qui!, "notification", d.id, ctx);
  return `
    <p class="encadre">En chiffres seulement : jamais de nom, d'adresse ni de bilan de victime.</p>
    <div class="tuiles">
      <section class="tuile"><h2>Sorties en ${it.annee}</h2><p class="grand chiffres">${it.total}</p></section>
      <section class="tuile"><h2>Sur la commune</h2><p class="grand chiffres">${it.sur_la_commune}</p></section>
      <section class="tuile"><h2>Hors de la commune</h2><p class="grand chiffres">${it.hors_commune}</p><p class="note">base des vacations extra-muros</p></section>
    </div>
    <h2>Par nature</h2>
    ${tableau(["Nature", "Sorties"], Object.entries(it.par_nature).map(([n, k]) => [esc(n), `<span class="chiffres">${k}</span>`]))}
    <h2>Par mois</h2>
    ${tableau(["Mois", "Sorties", ""], it.par_mois.map((k, i) => [mois[i], `<span class="chiffres">${k}</span>`, `<span class="barre" style="--l:${Math.round((100 * k) / max)}%"></span>`]), "mois")}
    <p class="note">${nature("fictif")}</p>
    ${notif ? `<h2>Être prévenu</h2><label class="case"><input type="checkbox" data-change="notification" ${saisiesDe(d.id).notification ? "checked" : ""}>
      Me prévenir par courriel à chaque intervention sur ma commune (modèle du SDIS 71). Démonstration : aucun courriel n'est envoyé.</label>` : ""}`;
}

// 7. Documents et instances
function vueDocuments(d: DossierCpi): string {
  return `
    <h2>Documents</h2>
    ${tableau(["Document", "Date", "État"], d.documents.map((x) => [`${esc(x.titre)}<br><span class="note">${esc(x.nature)}</span>`,
      x.date ? `<span class="chiffres">${dateFr(x.date)}</span>` : "-", esc(x.etat)]))}
    <p class="note">Démonstration : les documents ne sont pas joints. Attestations d'intervention : l'application existante du SDIS.</p>
    <h2>Comité consultatif des pompiers volontaires</h2>
    <p class="note">Présidé par le maire, au moins une réunion par semestre, procès-verbal affiché (CGCT R1424-33-1).</p>
    ${tableau(["Réunion", "Objet"], d.comite.map((x) => [`<span class="chiffres">${dateFr(x.date)}</span>`, esc(x.objet)]))}
    <p class="note">${nature("fictif")}</p>`;
}

// Journal du maire : qui a consulté les fiches de ses pompiers.
async function vueJournalCpi(id: string): Promise<string> {
  const lignes = journal.tout().filter((l) => ligneJournalVisible(qui!, l, ctx) && l.cpi === id).reverse();
  const etat = await verifierChaine(journal.tout());
  return `
    <h2>Qui a consulté les fiches de vos pompiers</h2>
    <p class="note">Chaque ouverture d'une fiche de pompier est notée, par qui que ce soit (chef de corps, compagnie, direction).</p>
    ${etatChaine(etat, journal.tout().length)}
    ${tableau(["Date et heure", "Qui", "Fiche consultée", "Empreinte"], lignes.map((l) => [`<span class="chiffres">${heureFr(l.horodatage)}</span>`, esc(l.qui_libelle), esc(l.cible), `<code>${l.empreinte.slice(0, 10)}</code>`]))}`;
}

// ---------------------------------------------------------------- vue SDIS (module 8)

async function rendreVueSdis(zone: HTMLElement) {
  const synthese = await chargerSynthese(qui!, ctx); // lève Refus pour le maire, le chef de corps, l'administrateur
  const ind: Record<string, Indicateurs> = Object.fromEntries(synthese.map((s) => [s.id, s]));
  const visibles = cpisVisibles(qui!, ctx).map((id) => parId[id]);
  const comptes: Record<string, number> = {};
  for (const c of visibles) comptes[cleCouleur(c)] = (comptes[cleCouleur(c)] ?? 0) + 1;
  const titre = qui!.role === "direction" ? `Vue SDIS : les ${visibles.length} CPI` : `Compagnie de ${qui!.centre} : ${visibles.length} CPI`;
  const choix = [["", "Tous"], ["rouge", "Rouge"], ["orange", "Orange"], ["vert", "Vert"], ["non-controle", "Non contrôlé"], ["non-publie", "Pas dans la liste"]];
  const filtres = visibles.filter((c) => !filtreCouleur || cleCouleur(c) === filtreCouleur);
  const lignes = filtres.map((c) => {
    const i = ind[c.id];
    const sous = (Object.keys(MISSIONS) as Mission[]).filter((m) => i.mobilisable[m] < index.minimums[m]);
    return [`<button type="button" class="lien nom-cpi" data-action="ouvrir-cpi" data-id="${c.id}">${esc(c.nom)}</button><br><span class="note">${esc(c.commune)}</span>`,
      pastille(cleCouleur(c), texteCouleur(c)),
      `<span class="chiffres">${c.effectif}</span>${sous.length ? `<br>${pastille("rouge", `${sous.join(", ")} sous le minimum`)}` : ""}`,
      `<span class="chiffres">${i.actions_ouvertes}</span>`,
      `<span class="chiffres">${i.echeances_90}</span>${i.en_retard ? ` <span class="note">(${i.en_retard} dépassées)</span>` : ""}`];
  });
  zone.innerHTML = `
    <h1>${esc(titre)}</h1>
    <p class="chapeau">Quels CPI remettre à niveau en priorité ? La couleur est le contrôle 2025 publié par le SDIS ${nature("publie")} ;
      actions, échéances et pompiers mobilisables sont ${nature("fictif")}.</p>
    <div class="resume">${Object.entries(comptes).sort().map(([k, n]) => pastille(k, `${n} ${choix.find((x) => x[0] === k)?.[1].toLowerCase() ?? k}`)).join(" ")}</div>
    <div class="carte-cpi" id="carte-cpi" role="region" aria-label="Carte des CPI"></div>
    <p class="legende">${pastille("vert", "vert")} ${pastille("orange", "orange")} ${pastille("rouge", "rouge")} ${pastille("non-controle", "non contrôlé")}
      ${pastille("non-publie", "pas dans la liste publiée")} <span class="note">Touchez un point pour ouvrir le CPI.</span></p>
    <div class="actions-sdis">
      ${peutLire(qui!, { type: "export-ca" }, ctx) ? `<button type="button" class="bouton" data-action="export-ca">Exporter pour le conseil d'administration (CSV)</button>` : ""}
      ${peutLire(qui!, { type: "journal" }, ctx) ? `<a href="#/journal">Journal d'audit</a>` : ""}
      <a href="../carte/">Carte de couverture : l'apport de chaque CPI</a>
    </div>
    <label class="champ">Contrôle 2025 <select data-change="filtre">${choix.map(([v, t]) => `<option value="${v}" ${v === filtreCouleur ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    ${tableau(["CPI", "Contrôle 2025", "Effectif", "Actions ouvertes", "Échéances à 90 j"], lignes)}
    <p class="source">Liste : ${esc(index.sources.liste)}. Contrôle : ${esc(index.sources.controle)}. Effectif : ${esc(index.sources.effectif)}.</p>`;
  const { afficherCarte } = await import("./carte-cpi");
  detruireCarte = afficherCarte($("carte-cpi"), visibles.map((c) => ({ id: c.id, nom: c.nom, lon: c.lon, lat: c.lat, couleur: cleCouleur(c) })),
    (id) => (location.hash = `#/cpi/${id}/tableau`));
}

// ---------------------------------------------------------------- journal complet et administration

function etatChaine(etat: { ok: boolean; rupture: number | null }, n: number): string {
  return etat.ok
    ? `<p class="chaine chaine-ok" id="etat-chaine">Chaîne vérifiée : ${n} lignes, aucune modification ni suppression détectée (empreintes SHA-256).</p>`
    : `<p class="chaine chaine-ko" id="etat-chaine">Chaîne rompue à la ligne ${etat.rupture} : une ligne a été modifiée ou retirée.</p>`;
}

async function rendreJournal(zone: HTMLElement) {
  if (!peutLire(qui!, { type: "journal" }, ctx)) throw new Refus();
  const tout = journal.tout();
  const etat = await verifierChaine(tout);
  zone.innerHTML = `
    ${qui!.role === "direction" ? `<p class="retour"><a href="#/sdis">← Vue SDIS</a></p>` : `<p class="retour"><a href="#/admin">← Administration</a></p>`}
    <h1>Journal d'audit</h1>
    <p class="chapeau">Chaque connexion, consultation de dossier ou de fiche de pompier, saisie, export et refus est noté. Chaque ligne porte
      l'empreinte de la précédente : une ligne modifiée ou retirée se voit.</p>
    ${etatChaine(etat, tout.length)}
    <p><button type="button" class="lien" data-action="falsifier">Voir ce qui se passe si une ligne est modifiée</button></p>
    <p class="note">Démonstration : le journal vit dans ce navigateur. Vraie version : table en ajout seul dans PostgreSQL, lisible par la direction
      et le délégué à la protection des données, conservée 12 mois.</p>
    ${tableau(["Date et heure", "Qui", "Action", "Cible", "Empreinte"], tout.slice().reverse().map((l) => [`<span class="chiffres">${heureFr(l.horodatage)}</span>`,
      esc(l.qui_libelle), esc(LIBELLES_ACTIONS[l.action]), esc(l.cible), `<code title="${l.empreinte}">${l.empreinte.slice(0, 10)}</code>`]), "journal")}`;
}

function rendreAdmin(zone: HTMLElement) {
  if (!peutLire(qui!, { type: "comptes" }, ctx)) throw new Refus();
  const centres = new Set(index.cpi.map((c) => c.rattachement)).size;
  zone.innerHTML = `
    <h1>Administration technique</h1>
    <p class="chapeau">Comptes, journal et paramètres. Aucune donnée métier : l'administrateur ne voit ni les pompiers, ni les contrôles, ni les finances.</p>
    <h2>Comptes de démonstration</h2>
    ${tableau(["Rôle", "Comptes", "Périmètre"], [
      ["Maire", String(index.cpi.length), "son CPI"], ["Chef de corps", String(index.cpi.length), "son CPI"],
      ["Chef de compagnie", String(centres), "les CPI rattachés à son centre"], ["Direction du SDIS", "1", "les 59 CPI"],
      ["Administrateur technique", "1", "comptes, journal, paramètres"]])}
    <h2>Paramètres de la vraie version</h2>
    ${tableau(["Paramètre", "Valeur"], [
      ["Connexion des maires et chefs de corps", "lien par courriel (15 min, usage unique), puis code à 6 chiffres"],
      ["Codes de secours", "10 codes à usage unique"],
      ["Durée de session", "7 jours pour les maires, 12 heures pour le SDIS"],
      ["Refus", "réponse « introuvable » (404), noté au journal"],
      ["Conservation du journal", "12 mois"]])}
    <p><a href="#/journal">Ouvrir le journal d'audit</a></p>`;
}

// ---------------------------------------------------------------- fenêtres (modales maison)

function ouvrirModale(html: string) {
  $("modale-corps").innerHTML = html;
  $<HTMLDialogElement>("modale").showModal();
}
function fermerModale() {
  $<HTMLDialogElement>("modale").close();
}

async function ficheDePompier(cpi: string, idPompier: string) {
  if (!peutLire(qui!, { type: "fiche-pompier", cpi }, ctx)) throw new Refus();
  const d = await dossier(cpi);
  const p = d.pompiers.find((x) => x.id === idPompier);
  if (!p) return;
  await noter("consultation-fiche-pompier", `${p.nom}, CPI ${parId[cpi].nom}`, cpi);
  const ref = d.date_reference;
  const arret = p.arret
    ? `Arrêt en cours depuis le ${dateFr(p.arret.debut)} (${jours(p.arret.debut, ref)} jours). Le motif n'est jamais affiché.${jours(p.arret.debut, ref) >= 91 ? " Arrêté de suspension à prendre (91e jour)." : ""}`
    : "Aucun arrêt en cours.";
  ouvrirModale(`
    <h2 id="modale-titre">${esc(p.nom)} <span class="note">(identité fictive)</span></h2>
    <dl class="fiche">
      <dt>Grade</dt><dd>${esc(p.grade)}${p.chef_de_corps ? ", chef de corps" : ""}</dd>
      <dt>Engagement</dt><dd>du ${dateFr(p.engagement)} au ${dateFr(p.fin_engagement)}${p.double_engagement ? " · double engagement" : ""}</dd>
      <dt>Compétences</dt><dd>${esc(p.competences.map((c) => MISSIONS[c as Mission] ?? c).join(", "))}</dd>
      <dt>Aptitude</dt><dd>${esc(p.aptitude.conclusion)}, visite du ${dateFr(p.aptitude.visite)}, prochaine le ${dateFr(p.aptitude.prochaine)}</dd>
      <dt>Manœuvre de l'année</dt><dd>${p.fmpa_annee ? "faite" : "pas encore"}</dd>
      <dt>Arrêt</dt><dd>${esc(arret)}</dd>
    </dl>
    <p class="encadre">Jamais affichés : dossier médical, motif d'inaptitude ou d'arrêt, adresse, disponibilité en temps réel.</p>
    <p class="note">Cette consultation vient d'être notée au journal ; le maire de la commune peut la voir.</p>`);
}

function formulaireManoeuvre(cpi: string) {
  ouvrirModale(`
    <h2 id="modale-titre">Saisir une manœuvre</h2>
    <form id="form-manoeuvre" class="formulaire">
      <label>Date <input type="date" name="date" required max="${index.date_reference}" value="${index.date_reference}"></label>
      <label>Thème <input type="text" name="theme" required maxlength="80" placeholder="Ex. secours à personne : bilan"></label>
      <label>Pompiers présents <input type="number" name="presents" required min="1" max="99" value="4"></label>
      <p class="erreur" id="erreur-form" hidden></p>
      <button type="submit" class="bouton">Enregistrer</button>
    </form>`);
  $<HTMLFormElement>("form-manoeuvre").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const m = { date: String(f.get("date")), theme: String(f.get("theme")).trim(), presents: Number(f.get("presents")) };
    if (!m.theme || !m.date || !(m.presents >= 1)) {
      $("erreur-form").hidden = false;
      $("erreur-form").textContent = "Indiquez la date, le thème et le nombre de présents.";
      return;
    }
    if (!saisir("manoeuvre", cpi)) return;
    enregistrer(cpi, (s) => (s.manoeuvres ??= []).push(m));
    await noter("saisie", `Manœuvre du ${dateFr(m.date)} : ${m.theme}, CPI ${parId[cpi].nom}`, cpi);
    fermerModale();
    rendre();
  });
}

async function formulaireInventaire(cpi: string) {
  const d = await dossier(cpi);
  ouvrirModale(`
    <h2 id="modale-titre">Pointer l'inventaire</h2>
    <form id="form-inventaire" class="formulaire">
      ${d.inventaire.map((i, k) => `<label>${esc(i.objet)} <span class="note">(${esc(i.mission)}, attendu ${i.attendu})</span>
        <input type="number" name="i${k}" min="0" max="99" value="${i.present}"></label>`).join("")}
      <button type="submit" class="bouton">Enregistrer</button>
    </form>`);
  $<HTMLFormElement>("form-inventaire").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!saisir("inventaire", cpi)) return;
    const f = new FormData(e.target as HTMLFormElement);
    enregistrer(cpi, (s) => {
      s.inventaire ??= {};
      d.inventaire.forEach((_, k) => (s.inventaire![k] = Math.max(0, Number(f.get(`i${k}`)) || 0)));
    });
    await noter("saisie", `Inventaire pointé, CPI ${parId[cpi].nom}`, cpi);
    fermerModale();
    rendre();
  });
}

/** Contrôle de droit avant toute saisie. Un refus est noté au journal. */
function saisir(type: Saisie, cpi: string): boolean {
  if (peutSaisir(qui!, type, cpi, ctx)) return true;
  noter("refus", `Saisie « ${type} » refusée, CPI ${parId[cpi]?.nom ?? cpi}`, cpi);
  return false;
}

// ---------------------------------------------------------------- exports

function telecharger(nom: string, contenu: string) {
  const url = URL.createObjectURL(new Blob([contenu], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: nom });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const csv = (lignes: (string | number)[][]) => "﻿" + lignes.map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n") + "\r\n";

async function exporter(nom: string, contenu: string, cible: string, cpi: string | null) {
  const empreinte = await sha256(contenu);
  await noter("export", `${cible}, SHA-256 ${empreinte.slice(0, 16)}`, cpi);
  telecharger(nom, contenu);
  ouvrirModale(`<h2 id="modale-titre">Export prêt</h2><p>${esc(cible)}.</p>
    <p>Empreinte SHA-256 du fichier, notée au journal :</p><p><code class="empreinte">${empreinte}</code></p>
    <p class="note">Le fichier contient des données fictives, sauf ce qui est marqué « publié ».</p>`);
}

async function exportCa() {
  if (!peutLire(qui!, { type: "export-ca" }, ctx)) throw new Refus();
  const synthese = await chargerSynthese(qui!, ctx);
  const ind = Object.fromEntries(synthese.map((s) => [s.id, s]));
  const lignes: (string | number)[][] = [[
    "CPI", "Commune siège", "Centre de rattachement", "Convention signée le (publié)", "Contrôle 2025 (publié, CA-2025-71)", "Observation publiée",
    "Pompiers 2026 (publié, SDACR p. 51)", "Aptes et formés SAP (fictif)", "Aptes et formés INC (fictif)", "Aptes et formés AVP (fictif)",
    "Actions ouvertes (fictif)", "Échéances à 90 jours (fictif)", "Échéances dépassées (fictif)"]];
  for (const id of cpisVisibles(qui!, ctx)) {
    const c = parId[id], i = ind[id];
    lignes.push([c.nom, c.commune, c.rattachement, c.convention ? dateFr(c.convention) : "", texteCouleur(c), c.controle_2025?.observation ?? "",
      c.effectif, i.mobilisable.SAP, i.mobilisable.INC, i.mobilisable.AVP, i.actions_ouvertes, i.echeances_90, i.en_retard]);
  }
  lignes.push([`Boussole 70, démonstration du ${dateFr(index.date_reference)} : données fictives sauf colonnes marquées « publié ».`]);
  await exporter(`boussole-cpi-conseil-administration-${index.date_reference}.csv`, csv(lignes), `Export pour le conseil d'administration (${lignes.length - 2} CPI)`, null);
}

async function exportEtat(cpi: string) {
  if (!peutLire(qui!, { type: "export-etat", cpi }, ctx)) throw new Refus();
  const d = await dossier(cpi);
  const lignes: (string | number)[][] = [["Pompier (fictif)", "Grade", "Engagement", "Fin d'engagement", "Double engagement", "Aptitude", "Date de la visite"]];
  for (const p of d.pompiers) {
    lignes.push([p.nom, p.grade, dateFr(p.engagement), dateFr(p.fin_engagement), p.double_engagement ? "oui" : "non", p.aptitude.conclusion, dateFr(p.aptitude.visite)]);
  }
  await exporter(`etat-effectifs-${cpi}-31-12.csv`, csv(lignes), `État des effectifs au 31/12, CPI ${parId[cpi].nom}`, cpi);
}

// ---------------------------------------------------------------- démonstration de la falsification

async function montrerFalsification() {
  const tout = journal.tout();
  if (tout.length < 2) {
    ouvrirModale(`<h2 id="modale-titre">Pas encore assez de lignes</h2><p>Consultez une ou deux fiches, puis revenez.</p>`);
    return;
  }
  // Copie seulement : le vrai journal n'est jamais touché.
  const copie = structuredClone(tout);
  const k = Math.max(0, copie.length - 2);
  copie[k].qui_libelle = "Quelqu'un d'autre";
  const etat = await verifierChaine(copie);
  ouvrirModale(`<h2 id="modale-titre">Une ligne modifiée se voit</h2>
    <p>Sur une copie du journal, on remplace « ${esc(tout[k].qui_libelle)} » par « Quelqu'un d'autre » à la ligne ${k + 1}.</p>
    <p class="chaine chaine-ko">Résultat du contrôle : chaîne rompue à la ligne ${etat.rupture}.</p>
    <p class="note">L'empreinte recalculée de cette ligne ne correspond plus à celle qui est enregistrée, ni à celle que porte la ligne suivante.
      Le vrai journal n'a pas été touché.</p>`);
}

// ---------------------------------------------------------------- événements

function cpiCourant(): string | null {
  const m = location.hash.match(/^#\/cpi\/([^/]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

async function surClic(e: Event) {
  const cible = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (!cible || !qui) return;
  const action = cible.dataset.action;
  const cpi = cpiCourant();
  try {
    if (action === "ouvrir-cpi") location.hash = `#/cpi/${cible.dataset.id}/tableau`;
    else if (action === "fiche" && cpi) await ficheDePompier(cpi, cible.dataset.id!);
    else if (action === "ajouter-manoeuvre" && cpi) formulaireManoeuvre(cpi);
    else if (action === "pointer-inventaire" && cpi) await formulaireInventaire(cpi);
    else if (action === "export-ca") await exportCa();
    else if (action === "export-etat" && cpi) await exportEtat(cpi);
    else if (action === "falsifier") await montrerFalsification();
    else if (action === "statut-action" && cpi && saisir("action", cpi)) {
      const d = await dossier(cpi);
      const a = d.controle.actions.find((x) => x.id === cible.dataset.id);
      if (!a) return;
      const nouveau = a.statut === "faite" ? "ouverte" : "faite";
      enregistrer(cpi, (s) => ((s.actions ??= {})[a.id] = nouveau));
      await noter("saisie", `Action « ${a.libelle} » ${nouveau === "faite" ? "marquée faite" : "rouverte"}, CPI ${parId[cpi].nom}`, cpi);
      rendre();
    } else if (action === "arrete-envoye" && cpi && saisir("arrete", cpi)) {
      const i = Number(cible.dataset.i);
      const d = await dossier(cpi);
      enregistrer(cpi, (s) => ((s.arretes_envoyes ??= {})[i] = index.date_reference));
      await noter("saisie", `Arrêté « ${d.arretes[i]?.type} » de ${d.arretes[i]?.pompier} noté envoyé au SDIS, CPI ${parId[cpi].nom}`, cpi);
      rendre();
    }
  } catch (err) {
    if (err instanceof Refus) {
      await noter("refus", `Action « ${action} » refusée`, cpi);
      ouvrirModale(`<h2 id="modale-titre">Introuvable</h2><p>Vous n'avez pas accès à cette information avec votre identité.</p>`);
    } else throw err;
  }
}

async function surChangement(e: Event) {
  const champ = e.target as HTMLInputElement;
  const quoi = champ.dataset.change;
  const cpi = cpiCourant();
  if (quoi === "periode") {
    periodeVacations = Number(champ.value);
    rendre();
  } else if (quoi === "filtre") {
    filtreCouleur = champ.value;
    rendre();
  } else if (quoi === "notification" && cpi && saisir("notification", cpi)) {
    enregistrer(cpi, (s) => (s.notification = champ.checked));
    await noter("saisie", `Notification des interventions ${champ.checked ? "activée" : "désactivée"}, CPI ${parId[cpi].nom}`, cpi);
  }
}

// ---------------------------------------------------------------- démarrage

async function demarrer() {
  try {
    index = await chargerIndex();
  } catch {
    $("contenu").innerHTML = `<section class="refus"><h1>Données indisponibles</h1><p>Générer les données de démonstration avec calcul/cpi_demo.py.</p></section>`;
    return;
  }
  ctx = contexteDe(index);
  parId = Object.fromEntries(index.cpi.map((c) => [c.id, c]));
  $<HTMLSelectElement>("role").addEventListener("change", remplirPerimetre);
  $("entrer").addEventListener("click", () => entrer());
  $("fermer-modale").addEventListener("click", fermerModale);
  $("contenu").addEventListener("click", (e) => surClic(e));
  $("contenu").addEventListener("change", (e) => surChangement(e));
  $("contenu").tabIndex = -1;
  window.addEventListener("hashchange", () => rendre());
  try {
    const memo = localStorage.getItem("boussole-cpi-identite");
    if (memo) qui = identiteDe(memo);
  } catch {
    /* pas de stockage : personne n'est connecté */
  }
  if (qui) {
    $<HTMLSelectElement>("role").value = qui.role;
    remplirPerimetre();
    if (qui.role !== "direction" && qui.role !== "admin") $<HTMLSelectElement>("perimetre").value = qui.id;
  }
  afficherIdentite();
  document.body.dataset.pret = "1"; // repère pour les tests automatiques
  rendre();
}

// Accès pour les tests automatiques (Playwright), en développement seulement.
if (import.meta.env.DEV) (window as any).__cpi = { journal, verifierChaine };
demarrer();
