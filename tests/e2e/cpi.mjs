// Contrôle du guichet des CPI dans un vrai navigateur (Chrome du système, rendu logiciel).
// - aucune erreur dans la console, aucune fenêtre du navigateur (alert, confirm, prompt) ;
// - bandeau « démonstration » toujours visible ;
// - le maire de X ne voit que X : pas de requête vers un autre CPI, « Introuvable » s'il tape l'adresse d'un autre ;
// - même cloisonnement pour le chef de corps, le chef de compagnie et l'administrateur technique ;
// - journal chaîné : recalcul des empreintes SHA-256 ici, hors du navigateur, et contrôle affiché à l'écran ;
// - le maire voit que la direction a consulté la fiche d'un de ses pompiers ;
// - export CSV pour le conseil d'administration, avec son empreinte notée au journal ;
// - aucun mot coupé dans les tableaux ; téléphone 390 px sans défilement horizontal.
// Usage : le serveur de développement tourne, puis node tests/e2e/cpi.mjs [adresse]
//   (par défaut http://localhost:5170/cpi/)
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";

const ADRESSE = process.argv[2] ?? process.env.URL ?? "http://localhost:5170/cpi/";
const SORTIE = new URL("./captures/", import.meta.url).pathname;
mkdirSync(SORTIE, { recursive: true });

const echecs = [];
const verifier = (ok, message) => { if (!ok) echecs.push(message); console.log(`${ok ? "OK   " : "ÉCHEC"} ${message}`); };

const navigateur = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });

/** Ouvre une page neuve (stockage vide) et surveille erreurs, fenêtres du navigateur et fichiers de CPI demandés. */
async function nouvellePage(options) {
  const contexte = await navigateur.newContext({ acceptDownloads: true, ...options });
  const page = await contexte.newPage();
  page.erreurs = [];
  page.fichiersCpi = [];
  page.on("console", (m) => { if (m.type() === "error") page.erreurs.push(m.text()); });
  page.on("pageerror", (e) => page.erreurs.push(e.message));
  page.on("response", (r) => { if (r.status() >= 400) page.erreurs.push(`${r.status()} ${r.url()}`); });
  page.on("dialog", async (d) => { page.erreurs.push(`fenêtre du navigateur interdite : ${d.type()} « ${d.message()} »`); await d.dismiss(); });
  page.on("request", (r) => { const m = r.url().match(/\/donnees\/cpi\/([^/?]+)\.json/); if (m) page.fichiersCpi.push(m[1]); });
  await page.goto(ADRESSE);
  await page.waitForSelector("body[data-pret='1']", { timeout: 30000 });
  return page;
}

async function seConnecter(page, role, perimetre) {
  await page.selectOption("#role", role);
  if (perimetre) await page.selectOption("#perimetre", perimetre);
  await page.click("#entrer");
  await page.waitForTimeout(400);
}

async function aller(page, hash, attendu) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  if (attendu) await page.waitForFunction((t) => document.getElementById("contenu").textContent.includes(t), attendu, { timeout: 30000 });
  await page.waitForTimeout(250);
}

const titre = (page) => page.textContent("#contenu h1");
/** Cellules de tableau dont le contenu déborde : un mot trop long pour sa colonne (il serait coupé ou caché). */
const coupures = (page) => page.evaluate(() => [...document.querySelectorAll(".t td, .t th")]
  .filter((c) => c.offsetParent !== null && c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent.trim().slice(0, 40)));
const defilementHorizontal = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);

// Recalcul de la chaîne, indépendant du code de l'écran : même texte haché que web/cpi/journal.ts (texteDeLaLigne).
function chaineValide(lignes) {
  let precedente = "0".repeat(64);
  for (const [i, l] of lignes.entries()) {
    const texte = JSON.stringify([l.n, l.horodatage, l.qui, l.qui_libelle, l.action, l.cible, l.cpi, l.precedente]);
    if (l.n !== i + 1 || l.precedente !== precedente || createHash("sha256").update(texte).digest("hex") !== l.empreinte) return false;
    precedente = l.empreinte;
  }
  return lignes.length > 0;
}

const index = await (await fetch(new URL("../donnees/cpi/index.json", ADRESSE))).json();
const X = index.cpi.find((c) => c.id === "saulnot");
const AUTRE = index.cpi.find((c) => c.rattachement !== X.rattachement);
const MODULES_MAIRE = ["tableau", "controles", "equipement", "personnel", "finances", "interventions", "documents", "journal"];

// ------------------------------------------------------------------ ordinateur
const page = await nouvellePage({ viewport: { width: 1280, height: 900 } });
verifier((await page.textContent("#bandeau-demo")).includes("DÉMONSTRATION : données fictives, sauf noms, positions, conventions et contrôles 2025 publiés"), "bandeau permanent « démonstration »");
verifier((await page.textContent("#badge-connexion")).includes("pas de vraie connexion"), "sélecteur d'identité marqué « pas de vraie connexion »");

// Maire de X
await seConnecter(page, "maire", `maire:${X.id}`);
await page.waitForFunction((n) => document.querySelector("#contenu h1")?.textContent === `CPI ${n}`, X.nom, { timeout: 30000 });
verifier(true, `maire de ${X.commune} : arrive sur le tableau de bord de son CPI`);
for (const m of MODULES_MAIRE) {
  await aller(page, `#/cpi/${X.id}/${m}`);
  await page.waitForTimeout(200);
  const c = await coupures(page);
  verifier(c.length === 0, `maire, ${m} : aucun mot coupé dans les tableaux${c.length ? ` (${c.slice(0, 3).join(" | ")})` : ""}`);
  await page.screenshot({ path: `${SORTIE}cpi-maire-${m}.png`, fullPage: true });
}
await aller(page, `#/cpi/${AUTRE.id}/tableau`, "Introuvable");
verifier((await titre(page)) === "Introuvable", `maire de ${X.commune} : l'adresse du CPI ${AUTRE.nom} répond « Introuvable »`);
await aller(page, "#/sdis", "Introuvable");
verifier((await titre(page)) === "Introuvable", "maire : la vue SDIS répond « Introuvable »");
await aller(page, "#/journal", "Introuvable");
verifier((await titre(page)) === "Introuvable", "maire : le journal complet répond « Introuvable »");
verifier(page.fichiersCpi.every((f) => f === "index" || f === X.id), `maire : aucun fichier d'un autre CPI demandé (${[...new Set(page.fichiersCpi)].join(", ")})`);
const texteMaire = await page.evaluate(() => document.body.innerText);
verifier(!/diagnostic|motif d'inaptitude :|victime :/i.test(texteMaire), "aucune donnée médicale ni de victime affichée");

// Direction : vue SDIS, carte, fiche d'un pompier de X, export, journal.
await seConnecter(page, "direction");
await page.waitForFunction(() => document.querySelector("#contenu h1")?.textContent.startsWith("Vue SDIS"), null, { timeout: 30000 });
verifier((await page.$$("#contenu table.t tbody tr")).length === 59, "direction : tableau des 59 CPI");
// En développement on lit la carte (window.__carteCpi) ; en version construite, on vérifie que le canevas occupe le cadre.
const carteOk = await page.waitForFunction(() => {
  const m = window.__carteCpi;
  if (m) return m.getSource("cpi") !== undefined;
  const c = document.querySelector("#carte-cpi canvas.maplibregl-canvas"), cadre = document.getElementById("carte-cpi");
  return !!c && c.clientWidth >= cadre.clientWidth - 2 && c.clientHeight >= cadre.clientHeight - 2;
}, null, { timeout: 30000 }).then(() => true, () => false);
verifier(carteOk, "direction : carte des CPI chargée (MapLibre)");
await page.waitForTimeout(1500);
verifier((await page.getAttribute('a[href="../carte/"] >> nth=-1', "href")) === "../carte/", "lien vers la carte de couverture");
const c8 = await coupures(page);
verifier(c8.length === 0, `vue SDIS : aucun mot coupé${c8.length ? ` (${c8.slice(0, 3).join(" | ")})` : ""}`);
await page.screenshot({ path: `${SORTIE}cpi-direction-vue-sdis.png`, fullPage: true });

const [telechargement] = await Promise.all([page.waitForEvent("download"), page.click('[data-action="export-ca"]')]);
const contenuCsv = readFileSync(await telechargement.path());
const lignesCsv = contenuCsv.toString("utf-8").trim().split("\r\n");
verifier(lignesCsv.length === 61 && lignesCsv[0].includes("Contrôle 2025 (publié, CA-2025-71)"), "export CSV : en-tête + 59 CPI + mention de nature");
const empreinteCsv = createHash("sha256").update(contenuCsv.toString("utf-8")).digest("hex");
verifier((await page.textContent("#modale-corps")).includes(empreinteCsv), "export CSV : l'empreinte SHA-256 affichée est celle du fichier");
await page.click("#fermer-modale");

await page.click(`[data-action="ouvrir-cpi"][data-id="${X.id}"]`);
await page.waitForFunction((n) => document.querySelector("#contenu h1")?.textContent === `CPI ${n}`, X.nom);
await aller(page, `#/cpi/${X.id}/personnel`, "Pompiers");
await page.click('[data-action="fiche"][data-id="P03"]');
await page.waitForSelector("#modale[open]");
verifier((await page.textContent("#modale-corps")).includes("Jamais affichés : dossier médical"), "fiche d'un pompier : rappel de ce qui n'est jamais affiché");
await page.screenshot({ path: `${SORTIE}cpi-direction-fiche-pompier.png` });
await page.click("#fermer-modale");

await aller(page, "#/journal", "Journal d'audit");
await page.waitForSelector("#etat-chaine");
verifier((await page.textContent("#etat-chaine")).startsWith("Chaîne vérifiée"), "journal : la chaîne est vérifiée à l'écran");
const journal = await page.evaluate(() => JSON.parse(localStorage.getItem("boussole-cpi-journal")));
verifier(chaineValide(journal), `journal : ${journal.length} lignes, empreintes SHA-256 recalculées hors du navigateur`);
const actions = new Set(journal.map((l) => l.action));
verifier(["changement-identite", "consultation-cpi", "consultation-fiche-pompier", "export", "refus"].every((a) => actions.has(a)),
  "journal : connexion, consultation, fiche de pompier, export et refus sont notés");
await page.click('[data-action="falsifier"]');
await page.waitForSelector("#modale[open]");
verifier((await page.textContent("#modale-corps")).includes("chaîne rompue"), "journal : une ligne modifiée (sur une copie) casse la chaîne");
await page.click("#fermer-modale");
await page.screenshot({ path: `${SORTIE}cpi-direction-journal.png`, fullPage: true });

// Retour au maire : il voit que la direction a consulté la fiche de son pompier.
await seConnecter(page, "maire", `maire:${X.id}`);
await aller(page, `#/cpi/${X.id}/journal`, "Qui a consulté");
const texteJournalMaire = await page.textContent("#module");
verifier(texteJournalMaire.includes("Direction du SDIS 70") && texteJournalMaire.includes("Pompier 03"), "maire : voit que la direction a consulté la fiche de Pompier 03");

// Chef de corps : pas de finances ; saisie d'une manœuvre notée au journal.
await seConnecter(page, "chef", `chef:${X.id}`);
await page.waitForFunction((n) => document.querySelector("#contenu h1")?.textContent === `CPI ${n}`, X.nom);
verifier(!(await page.textContent(".onglets-cpi")).includes("Finances"), "chef de corps : pas d'onglet Finances");
await aller(page, `#/cpi/${X.id}/finances`, "Introuvable");
verifier((await titre(page)) === "Introuvable", "chef de corps : les finances répondent « Introuvable »");
await aller(page, `#/cpi/${X.id}/personnel`, "Pompiers");
await page.click('[data-action="ajouter-manoeuvre"]');
await page.fill('#form-manoeuvre input[name="theme"]', "Essai automatique : lot de sauvetage");
await page.click('#form-manoeuvre button[type="submit"]');
await page.waitForFunction(() => document.getElementById("module")?.textContent.includes("Essai automatique"), null, { timeout: 10000 });
const journal2 = await page.evaluate(() => JSON.parse(localStorage.getItem("boussole-cpi-journal")));
verifier(journal2.some((l) => l.action === "saisie" && l.cible.includes("Essai automatique")) && chaineValide(journal2), "chef de corps : saisie d'une manœuvre notée, chaîne toujours valide");
await aller(page, `#/cpi/${AUTRE.id}/tableau`, "Introuvable");
verifier((await titre(page)) === "Introuvable", `chef de corps : le CPI ${AUTRE.nom} répond « Introuvable »`);

// Chef de compagnie du centre de rattachement de X.
await seConnecter(page, "compagnie", `compagnie:${X.rattachement}`);
await page.waitForFunction(() => document.querySelector("#contenu h1")?.textContent.startsWith("Compagnie"), null, { timeout: 30000 });
const attendus = index.cpi.filter((c) => c.rattachement === X.rattachement).length;
verifier((await page.$$("#contenu table.t tbody tr")).length === attendus, `chef de compagnie (${X.rattachement}) : ses ${attendus} CPI seulement`);
await aller(page, `#/cpi/${AUTRE.id}/tableau`, "Introuvable");
verifier((await titre(page)) === "Introuvable", `chef de compagnie : le CPI ${AUTRE.nom} (autre centre) répond « Introuvable »`);
await aller(page, `#/cpi/${X.id}/finances`, "Introuvable");
verifier((await titre(page)) === "Introuvable", "chef de compagnie : les finances communales répondent « Introuvable »");

// Administrateur technique : comptes et journal, aucune donnée métier.
await seConnecter(page, "admin");
await page.waitForFunction(() => document.querySelector("#contenu h1")?.textContent === "Administration technique", null, { timeout: 30000 });
await aller(page, `#/cpi/${X.id}/tableau`, "Introuvable");
verifier((await titre(page)) === "Introuvable", "administrateur : aucun dossier de CPI");
verifier(page.erreurs.length === 0, `ordinateur : aucune erreur ni fenêtre du navigateur${page.erreurs.length ? ` (${page.erreurs.slice(0, 3).join(" | ")})` : ""}`);
await page.context().close();

// ------------------------------------------------------------------ téléphone 390 px
const tel = await nouvellePage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
verifier(!(await defilementHorizontal(tel)), "téléphone : accueil sans défilement horizontal");
await seConnecter(tel, "maire", `maire:${X.id}`);
await tel.waitForFunction((n) => document.querySelector("#contenu h1")?.textContent === `CPI ${n}`, X.nom, { timeout: 30000 });
for (const m of MODULES_MAIRE) {
  await aller(tel, `#/cpi/${X.id}/${m}`);
  await tel.waitForTimeout(200);
  const c = await coupures(tel);
  verifier(!(await defilementHorizontal(tel)) && c.length === 0, `téléphone, maire, ${m} : ni défilement horizontal ni mot coupé${c.length ? ` (${c.slice(0, 3).join(" | ")})` : ""}`);
  await tel.screenshot({ path: `${SORTIE}cpi-telephone-${m}.png`, fullPage: true });
}
await seConnecter(tel, "direction");
await tel.waitForFunction(() => document.querySelector("#contenu h1")?.textContent.startsWith("Vue SDIS"), null, { timeout: 30000 });
await tel.waitForTimeout(1500);
const c8t = await coupures(tel);
verifier(!(await defilementHorizontal(tel)) && c8t.length === 0, "téléphone, vue SDIS : ni défilement horizontal ni mot coupé");
await tel.screenshot({ path: `${SORTIE}cpi-telephone-vue-sdis.png`, fullPage: true });
await aller(tel, "#/journal", "Journal d'audit");
verifier(!(await defilementHorizontal(tel)), "téléphone, journal : pas de défilement horizontal");
await tel.screenshot({ path: `${SORTIE}cpi-telephone-journal.png`, fullPage: true });
verifier(tel.erreurs.length === 0, `téléphone : aucune erreur ni fenêtre du navigateur${tel.erreurs.length ? ` (${tel.erreurs.slice(0, 3).join(" | ")})` : ""}`);

await navigateur.close();
console.log(echecs.length ? `\n${echecs.length} échec(s)` : "\nTout est bon.");
process.exit(echecs.length ? 1 : 0);
