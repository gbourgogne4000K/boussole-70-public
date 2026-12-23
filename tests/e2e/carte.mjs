// Contrôle de l'écran carte dans un vrai navigateur (Chrome du système, rendu logiciel).
// - 10 situations de référence capturées dans tests/e2e/captures/ (à regarder à chaque version) ;
// - aucune erreur dans la console ;
// - bandeau « modèle » présent, phrase de synthèse chiffrée, fiche centre, écran Méthode ;
// - un scénario calculé de bout en bout.
// Usage : le serveur de développement tourne (npm run dev), puis node tests/e2e/carte.mjs
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const ADRESSE = process.env.URL ?? "http://localhost:5170/carte/";
const SORTIE = new URL("./captures/", import.meta.url).pathname;
mkdirSync(SORTIE, { recursive: true });

const echecs = [];
const verifier = (ok, message) => { if (!ok) echecs.push(message); console.log(`${ok ? "OK   " : "ÉCHEC"} ${message}`); };

const navigateur = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await navigateur.newPage({ viewport: { width: 1400, height: 860 } });
const erreurs = [];
page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) erreurs.push(m.text()); });
page.on("pageerror", (e) => erreurs.push(e.message));
page.on("response", (r) => { if (r.status() >= 400) erreurs.push(`${r.status()} ${r.url()}`); });

await page.goto(ADRESSE);
await page.waitForFunction(() => document.getElementById("phrase")?.textContent?.includes("%"), null, { timeout: 30000 });
await page.waitForTimeout(1500);

verifier(await page.isVisible("#pastille-modele") && (await page.textContent("#pastille-modele")).includes("modèle"), "mention « modèle sur données publiques » visible sur la carte");

const situations = [
  ["suap", "15", "semaine", 28, "01-suap-15min-semaine-14h"],
  ["suap", "15", "semaine", 6, "02-suap-15min-semaine-03h"],
  ["suap", "15", "week-end", 28, "03-suap-15min-weekend-14h"],
  ["suap", "10", "semaine", 28, "04-suap-10min-semaine-14h"],
  ["suap", "20", "semaine", 28, "05-suap-20min-semaine-14h"],
  ["incendie", "15", "semaine", 28, "06-incendie-15min-semaine-14h"],
  ["incendie", "20", "semaine", 6, "07-incendie-20min-semaine-03h"],
  ["premier_secours", "15", "semaine", 28, "08-premier-secours-15min-semaine-14h"],
  ["premier_secours", "10", "week-end", 20, "09-premier-secours-10min-weekend-10h"],
  ["suap", "delai", "semaine", 28, "09c-suap-delai-semaine-14h"],
];
for (const [mission, seuil, jour, dh, nom] of situations) {
  await page.selectOption("#mission", mission);
  await page.click(`#seuils button[data-seuil="${seuil}"]`);
  await page.click(`#jours button[data-jour="${jour}"]`);
  await page.$eval("#heure", (el, v) => { el.value = String(v); el.dispatchEvent(new Event("input")); }, dh);
  await page.waitForTimeout(1200);
  const phrase = await page.textContent("#phrase");
  verifier(/\d+,\d %/.test(phrase), `${nom} : phrase de synthèse chiffrée`);
  await page.screenshot({ path: `${SORTIE}${nom}.png` });
}

// Fiche d'un centre : Ronchamp, taux de non-réponse du SDACR.
await page.selectOption("#mission", "suap");
await page.evaluate(async () => {
  const c = (await (await fetch("/donnees/centres.json")).json()).find((x) => x.nom === "Ronchamp");
  const m = window.__carte;
  m.jumpTo({ center: [c.lon, c.lat], zoom: 10 });
  await new Promise((r) => setTimeout(r, 1500));
  const p = m.project([c.lon, c.lat]);
  m.fire("click", { point: p, lngLat: m.unproject(p), originalEvent: {} });
});
await page.waitForTimeout(800);
verifier((await page.textContent("#fiche-contenu")).includes("41,4 %"), "fiche Ronchamp : non-réponse 41,4 % (SDACR p. 71)");

// Plan de déploiement officiel (RO 2024) : Faverney a Port-sur-Saône en 1er appel (les secteurs déduits
// disaient Saint-Rémy-en-Comté). Fiche d'un carreau de Faverney, secteurs officiels, mission « opérations diverses ».
verifier((await page.$$eval("#mission option", (o) => o.map((x) => x.value))).includes("operations_diverses"), "mission « opérations diverses » proposée");
await page.evaluate(async () => {
  const car = await (await fetch("/donnees/carreaux.json")).json();
  const k = car.codes.indexOf("70228");
  let best = -1;
  car.com.forEach((v, i) => { if (v === k && (best < 0 || car.pop[i] > car.pop[best])) best = i; });
  const m = window.__carte;
  m.jumpTo({ center: [car.lon[best], car.lat[best]], zoom: 13 });
  await new Promise((r) => setTimeout(r, 1500));
  const p = m.project([car.lon[best], car.lat[best]]);
  m.fire("click", { point: p, lngLat: m.unproject(p), originalEvent: {} });
});
await page.waitForTimeout(1200);
const ficheFaverney = await page.textContent("#fiche-contenu");
verifier(ficheFaverney.includes("Plan de déploiement officiel") && ficheFaverney.includes("Port-sur-Saône"), "fiche d'un carreau de Faverney : plan officiel, 1er appel Port-sur-Saône");
await page.screenshot({ path: `${SORTIE}09d-fiche-plan-officiel-faverney.png` });
if (await page.isVisible("#rouvrir-menu")) await page.click("#rouvrir-menu");
await page.check("#couche-secteurs");
await page.evaluate(() => window.__carte.jumpTo({ center: [6.15, 47.63], zoom: 8.3 }));
await page.waitForTimeout(2500);
verifier(await page.evaluate(() => window.__carte.querySourceFeatures("secteurs").some((f) => f.properties.nom === "Port-sur-Saône")), "secteurs officiels affichés par défaut");
await page.screenshot({ path: `${SORTIE}09e-secteurs-officiels.png` });
await page.uncheck("#couche-secteurs");

const onglet = async (nom) => { await rouvrir(); await page.click(`.onglets button[data-onglet="${nom}"]`); };
// Pendant une simulation le menu se ferme : on le rouvre avant de s'en servir.
const rouvrir = async () => { if (await page.isVisible("#rouvrir-menu")) await page.click("#rouvrir-menu"); };

// Secteurs de premier appel déduits.
await page.check("#couche-secteurs");
await page.waitForTimeout(2000);
verifier(await page.evaluate(() => window.__carte.querySourceFeatures("secteurs").length >= 28), "secteurs de 1er appel déduits affichés");
await page.screenshot({ path: `${SORTIE}09b-secteurs-deduits.png` });
await page.uncheck("#couche-secteurs");

// Scénario de bout en bout.
await onglet("scenarios");
await page.selectOption("#action", "renforcer");
const valeur = await page.$eval("#f-centre", (s) => [...s.options].find((o) => o.text.startsWith("Ronchamp")).value);
await page.selectOption("#f-centre", valeur);
await page.click("#ajouter-modif");
await page.click("#calculer");
await page.waitForFunction(() => document.getElementById("resultat-scenario").textContent.includes("Scénario"), null, { timeout: 30000 });
verifier(/\+\d/.test(await page.textContent("#resultat-scenario")), "scénario « Ronchamp renforcé » : gain positif affiché");
await page.screenshot({ path: `${SORTIE}10-scenario-ronchamp-ecart.png` });
await page.click("#effacer");

// Tache d'huile : départs simultanés de tous les centres engagés, chrono en haut à droite.
await onglet("tache");
await page.click("#lancer-tache");
await page.waitForFunction(() => document.getElementById("resume-tache").textContent.includes("en moins de 20 min"), null, { timeout: 60000 });
verifier(await page.isVisible("#chrono"), "tache d'huile : chrono visible sur la carte");
await page.click("#chrono-lecture"); // la tache démarre seule : pause pour lire un instant précis
await page.$eval("#chrono-curseur", (el) => { el.value = "660"; el.dispatchEvent(new Event("input")); });
await page.waitForTimeout(1500);
verifier((await page.textContent("#chrono-temps")) === "11:00", "tache d'huile : chrono à 11:00");
verifier(/adresses atteintes/.test(await page.textContent("#chrono-info")), "tache d'huile : décompte des adresses atteintes");
verifier((await page.$$(".gantt-ligne")).length >= 5 && (await page.textContent("#rapport-sim")).includes("Rassemblement"), "tache d'huile : chronologie des étapes de chaque centre");
verifier((await page.$$(".gantt-ligne")).length > 40 && (await page.textContent("#rapport-sim")).includes("(CPI)"), "tache d'huile : les CPI partent aussi (prompt secours)");
await page.screenshot({ path: `${SORTIE}12-tache-tous-centres-11min.png` });
await rouvrir();
await page.selectOption("#sources-tache", "un");
const fresne = await page.$eval("#centre-tache", (s) => [...s.options].find((o) => o.text.startsWith("Fresne Saint Mames")).value);
await page.selectOption("#centre-tache", fresne);
await page.click("#lancer-tache");
await page.waitForFunction(() => document.getElementById("resume-tache").textContent.includes("1 centre part"), null, { timeout: 60000 });
await page.click("#chrono-lecture");
await page.$eval("#chrono-curseur", (el) => { el.value = "1080"; el.dispatchEvent(new Event("input")); });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${SORTIE}13-tache-fresne-18min.png` });
await rouvrir();
await page.fill("#recherche-adresse", "rue du moulin achey");
await page.waitForSelector("#resultats-adresse button", { timeout: 10000 });
await page.click("#resultats-adresse button");
await page.waitForTimeout(1000);
verifier((await page.textContent("#fiche-adresse")).includes("après l'appel"), "fiche d'une adresse : délai depuis l'appel");
await rouvrir();
await page.click("#arreter-tache");
await page.waitForTimeout(1500);
verifier(await page.evaluate(() => window.__carte.queryRenderedFeatures({ layers: ["carreaux"] }).length > 5000), "retour sur la couverture après la tache : les carrés de couleur sont redessinés");

// Intervention : feu à Fresne-Saint-Mamès, tous les centres, puis la chaîne d'alerte tirée au sort.
await onglet("intervention");
await page.selectOption("#mission", "incendie");
await page.fill("#adresse-sim", "grande rue fresne-saint-mames");
await page.waitForSelector("#resultats-sim button", { timeout: 10000 });
await page.click("#resultats-sim button");
await page.selectOption("#qui-part", "tous");
await page.click("#lancer-sim");
await page.waitForFunction(() => document.querySelectorAll(".gantt-ligne").length >= 3, null, { timeout: 60000 });
await page.click("#chrono-lecture"); // la simulation démarre seule : on la met en pause
await page.$eval("#chrono-curseur", (el) => { el.value = String(Math.round(Number(el.max) * 0.55)); el.dispatchEvent(new Event("input")); });
await page.waitForTimeout(1200);
verifier((await page.textContent("#chrono-fil")).includes("les bips sonnent"), "intervention : fil des événements");
// Le cadrage de la carte est animé : attendre que les engins soient dessinés (15 s au plus).
const enginsVus = await page.waitForFunction(() => window.__carte.querySourceFeatures("sim-engins").length >= 3, null, { timeout: 15000 }).then(() => true, () => false);
verifier(enginsVus, "intervention : engins placés sur la carte");
await page.screenshot({ path: `${SORTIE}14-intervention-feu-fresne.png` });
await rouvrir();
await page.selectOption("#mission", "suap");
await page.selectOption("#qui-part", "chaine");
await page.click("#lancer-sim");
await page.waitForFunction(() => document.getElementById("rapport-sim").textContent.includes("tiré au sort"), null, { timeout: 60000 });
verifier(true, "intervention : chaîne d'alerte tirée au sort");
verifier((await page.textContent("#rapport-sim")).includes("prompt secours"), "intervention : CPI de la commune en prompt secours");
await rouvrir();
await page.click("#couverture-sim");
await page.waitForFunction(() => document.getElementById("resultat-departs").textContent.includes("habitants"), null, { timeout: 60000 });
verifier(await page.isVisible("#onglet-couverture"), "intervention : couverture du département pendant l'intervention");
await page.screenshot({ path: `${SORTIE}15-couverture-pendant-intervention.png` });

// Lancer sans cliquer dans la liste : la première adresse trouvée est prise.
await onglet("intervention");
await page.fill("#adresse-sim", "");
await page.type("#adresse-sim", "grande rue fresne");
await page.press("#adresse-sim", "Enter");
await page.waitForFunction(() => document.querySelectorAll(".gantt-ligne").length >= 1, null, { timeout: 60000 });
verifier((await page.textContent("#adresse-choisie")).includes("Fresne-Saint-Mamès"), "intervention : Entrée lance avec la première adresse trouvée");
// Changer d'onglet remet la carte à zéro : plus de chronologie, de chrono ni de camion.
await onglet("tache");
await page.waitForTimeout(1000);
verifier(await page.isHidden("#chronologie") && await page.isHidden("#chrono") && await page.isVisible("#onglet-tache"), "changer d'onglet arrête l'intervention en cours");
await onglet("couverture");
await page.waitForTimeout(1500);
verifier(await page.evaluate(() => window.__carte.queryRenderedFeatures({ layers: ["carreaux"] }).length > 5000), "changer d'onglet recadre sur le département");


// La méthodologie (sources, hypothèses, contrôles) est une page à part.
verifier((await page.getAttribute("#ouvrir-methode", "href")) === "../methode/", "lien vers la page Méthodologie");

verifier(erreurs.length === 0, `aucune erreur dans la console${erreurs.length ? ` (${erreurs.slice(0, 3).join(" | ")})` : ""}`);
await navigateur.close();
console.log(echecs.length ? `\n${echecs.length} échec(s)` : "\nTout est bon.");
process.exit(echecs.length ? 1 : 0);
