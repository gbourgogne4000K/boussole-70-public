// Contrôle de l'écran « Indicateurs par centre » dans un vrai navigateur (Chrome du système, rendu logiciel).
// - aucune erreur dans la console, aucun fichier manquant ;
// - bandeau « DONNÉES SIMULÉES » présent sur chaque écran qui affiche du simulé (et absent du catalogue) ;
// - 8 tuiles sur le tableau de bord, bandeau de fraîcheur rempli ;
// - le classement s'affiche et un clic ouvre une fiche centre (heatmaps, voisins) ;
// - aucune fenêtre surgissante du navigateur (alert, confirm, prompt) ;
// - téléphone (390 px) : aucun défilement horizontal, sur chaque écran ;
// - tableaux : aucun mot coupé au milieu (une cellule n'est jamais plus étroite que son mot le plus long).
// Captures dans tests/e2e/captures/indicateurs-*.png.
// Usage : le serveur de développement tourne, puis node tests/e2e/indicateurs.mjs [adresse]
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const ADRESSE = process.argv[2] ?? process.env.URL ?? "http://localhost:5170/indicateurs/";
const SORTIE = new URL("./captures/", import.meta.url).pathname;
mkdirSync(SORTIE, { recursive: true });

const echecs = [];
const verifier = (ok, message) => { if (!ok) echecs.push(message); console.log(`${ok ? "OK   " : "ÉCHEC"} ${message}`); };

const navigateur = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });

function surveiller(page) {
  const erreurs = [];
  page.on("console", (m) => { if (m.type() === "error") erreurs.push(m.text()); });
  page.on("pageerror", (e) => erreurs.push(e.message));
  page.on("response", (r) => { if (r.status() >= 400) erreurs.push(`${r.status()} ${r.url()}`); });
  page.on("dialog", async (d) => { erreurs.push(`fenêtre surgissante interdite : ${d.type()}`); await d.dismiss(); });
  return erreurs;
}

const ECRANS = [
  ["#/", "departement", true],
  ["#/classement", "classement", true],
  ["#/zone/est", "zone", true],
  ["#/ruptures", "ruptures", true],
  ["#/equite", "equite", true],
  ["#/definitions", "definitions", false],
];

// Aucun mot coupé : dans chaque cellule, le mot le plus long tient sur une ligne.
const motsCoupes = (page) => page.evaluate(() => {
  const fautes = [];
  const ctx = document.createElement("canvas").getContext("2d");
  for (const td of document.querySelectorAll(".tableau td, .tableau th")) {
    const st = getComputedStyle(td);
    if (td.offsetParent === null) continue;
    ctx.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
    const largeur = td.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
    // Les noms composés peuvent se couper après « - » ou « / » : on mesure chaque morceau.
    const morceaux = td.innerText.split(/[\s\-/]+/).filter(Boolean);
    for (const m of morceaux) if (ctx.measureText(m).width > largeur + 1) fautes.push(`${m} (${Math.round(largeur)} px)`);
  }
  return fautes;
});

// --- Ordinateur -------------------------------------------------------------------------------------
{
  const page = await navigateur.newPage({ viewport: { width: 1400, height: 900 } });
  const erreurs = surveiller(page);
  await page.goto(ADRESSE);
  await page.waitForFunction(() => document.querySelectorAll(".tuile").length === 8, null, { timeout: 30000 });
  verifier(true, "tableau de bord : 8 tuiles");
  verifier((await page.textContent("#fraicheur")).includes("au 01/01/2026"), "bandeau de fraîcheur rempli (données au 01/01/2026)");
  // Cliquer sur le nom d'une tuile ouvre ses statistiques (pas la définition).
  await page.click(".tuile h3 a >> nth=1");
  await page.waitForFunction(() => document.querySelector("h1")?.textContent?.includes("Hors délai"), null, { timeout: 10000 });
  verifier(await page.locator("#courbe-indic svg").count() === 1 && (await page.textContent("main")).includes("Centre par centre"),
    "clic sur « Hors délai » : statistiques (mois par mois, zones, centres), pas la définition");
  await page.screenshot({ path: `${SORTIE}indicateurs-hors-delai.png`, fullPage: true });
  await page.goto(ADRESSE);
  await page.waitForFunction(() => document.querySelectorAll(".tuile").length === 8, null, { timeout: 30000 });
  for (const [hash, nom, simule] of ECRANS) {
    await page.goto(ADRESSE + hash);
    await page.waitForTimeout(700);
    const visible = await page.isVisible("#bandeau-simule");
    verifier(visible === simule, `${nom} : bandeau « DONNÉES SIMULÉES » ${simule ? "présent" : "absent (aucun chiffre simulé)"}`);
    if (simule) verifier((await page.textContent("#bandeau-simule")).includes("DONNÉES SIMULÉES"), `${nom} : texte du bandeau`);
    await page.screenshot({ path: `${SORTIE}indicateurs-${nom}.png`, fullPage: true });
  }
  // Classement -> fiche centre par un clic.
  await page.goto(ADRESSE + "#/classement");
  await page.waitForSelector("#tableau-classement tr.cliquable");
  await page.selectOption("#choix-indic", "non_reponse");
  await page.waitForTimeout(300);
  const premier = await page.textContent("#tableau-classement tbody tr:first-child td:first-child");
  verifier(premier.includes("Ronchamp"), `classement par non-réponse : Ronchamp en tête (${premier.trim()})`);
  await page.click("#tableau-classement tbody tr:first-child td:nth-child(3)");
  await page.waitForSelector("#hm-dispo .hm-case", { timeout: 10000 });
  verifier((await page.textContent("h1")).includes("Ronchamp"), "un clic ouvre la fiche centre");
  verifier((await page.textContent(".chiffres-cles")).includes("41,4 %"), "fiche : taux officiel du SDACR p. 71 (41,4 %)");
  verifier(await page.locator("#hm-dispo .hm-case").count() === 7 * 48, "fiche : heatmap jour x demi-heure (7 x 48)");
  verifier(await page.locator("#voisins tbody tr").count() >= 1, "fiche : voisins qui remplacent");
  verifier(await page.isVisible("#bandeau-simule"), "fiche : bandeau simulé présent");
  // Info-bulle au survol d'une case.
  const caseHm = page.locator("#hm-dispo .hm-case").nth(28);
  await caseHm.hover();
  verifier(await page.isVisible("#infobulle"), "info-bulle au survol de la heatmap");
  await page.click('#pas-depart button[data-pas="30"]');
  verifier(await page.locator("#hm-depart .hm-case").count() === 2 * 48, "délai de départ par demi-heure (2 x 48)");
  await page.screenshot({ path: `${SORTIE}indicateurs-fiche-ronchamp.png`, fullPage: true });
  const coupes = await motsCoupes(page);
  verifier(coupes.length === 0, `ordinateur : aucun mot coupé dans les tableaux ${coupes.slice(0, 3).join(", ")}`);
  verifier(erreurs.length === 0, `ordinateur : aucune erreur console ${erreurs.slice(0, 3).join(" | ")}`);
  await page.close();
}

// --- Téléphone (390 px) -------------------------------------------------------------------------------
{
  const page = await navigateur.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const erreurs = surveiller(page);
  for (const [hash, nom] of [...ECRANS, ["#/centre/RONC", "fiche"]]) {
    await page.goto(ADRESSE + hash);
    await page.waitForTimeout(900);
    const deborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    verifier(deborde <= 0, `téléphone, ${nom} : aucun défilement horizontal (${deborde} px)`);
    const coupes = await motsCoupes(page);
    verifier(coupes.length === 0, `téléphone, ${nom} : aucun mot coupé ${coupes.slice(0, 3).join(", ")}`);
    await page.screenshot({ path: `${SORTIE}indicateurs-telephone-${nom}.png`, fullPage: true });
  }
  verifier(erreurs.length === 0, `téléphone : aucune erreur console ${erreurs.slice(0, 3).join(" | ")}`);
  await page.close();
}

await navigateur.close();
if (echecs.length) {
  console.log(`\n${echecs.length} échec(s)`);
  process.exit(1);
}
console.log("\nTout est bon.");
