// Contrôle des petits écrans : téléphone (390 x 844) et tablette (820 x 1180).
// Ouverture (couches présentes), puis une intervention lancée avec Entrée, sans cliquer dans la liste.
// Usage : le serveur tourne, puis node tests/e2e/formats.mjs [adresse du site]
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const ADRESSE = process.argv[2] ?? "http://localhost:5170/carte/";
const SORTIE = new URL("./captures/", import.meta.url).pathname;
mkdirSync(SORTIE, { recursive: true });
const echecs = [];
const verifier = (ok, m) => { if (!ok) echecs.push(m); console.log(`${ok ? "OK   " : "ÉCHEC"} ${m}`); };
const navigateur = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });

for (const [nom, w, h, mobile] of [["telephone", 390, 844, true], ["tablette", 820, 1180, true]]) {
  const page = await navigateur.newPage({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: true, deviceScaleFactor: 2 });
  const erreurs = [];
  page.on("pageerror", (e) => erreurs.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) erreurs.push(m.text()); });
  await page.goto(ADRESSE);
  await page.waitForFunction(() => document.getElementById("phrase")?.textContent?.includes("%"), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SORTIE}${nom}-1-ouverture.png` });
  const carteVisible = await page.evaluate(() => { const r = document.getElementById("carte").getBoundingClientRect(); return r.height > 300 && r.top < 120; });
  verifier(carteVisible, `${nom} : la carte occupe l'écran dès l'ouverture`);
  verifier(await page.isVisible("#pastille-modele"), `${nom} : mention « modèle » visible dès l'ouverture`);
  await page.click('.onglets button[data-onglet="intervention"]');
  await page.fill("#adresse-sim", "grande rue fresne");
  await page.press("#adresse-sim", "Enter");
  await page.waitForFunction(() => document.querySelectorAll(".gantt-ligne").length >= 1, null, { timeout: 60000 });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${SORTIE}${nom}-2-intervention.png` });
  verifier(await page.isVisible("#chrono"), `${nom} : chrono visible pendant l'intervention`);
  // « ou cliquer sur la carte » : la carte se dégage, on touche un lieu, l'intervention se lance.
  if (await page.isVisible("#rouvrir-menu")) await page.click("#rouvrir-menu");
  await page.click('.onglets button[data-onglet="intervention"]');
  await page.click("#placer-sim");
  verifier(await page.isVisible("#consigne"), `${nom} : consigne « touchez la carte » affichée`);
  const boite = await page.$eval("#carte", (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width * 0.45, y: r.y + r.height * 0.4 }; });
  await page.mouse.click(boite.x, boite.y);
  await page.waitForFunction(() => document.getElementById("adresse-choisie").textContent.includes("Adresse"), null, { timeout: 30000 });
  await page.waitForTimeout(5000);
  verifier(await page.isVisible("#chrono"), `${nom} : toucher la carte lance l'intervention`);
  await page.screenshot({ path: `${SORTIE}${nom}-3-placement.png` });
  verifier(erreurs.length === 0, `${nom} : aucune erreur${erreurs.length ? ` (${erreurs[0]})` : ""}`);
  await page.close();
}
await navigateur.close();
console.log(echecs.length ? `\n${echecs.length} échec(s)` : "\nTout est bon.");
process.exit(echecs.length ? 1 : 0);
