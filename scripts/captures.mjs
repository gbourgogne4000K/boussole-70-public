// Refait les captures du README et du plan (docs/images/), sur le serveur de développement.
// Usage : npm run dev, puis node scripts/captures.mjs
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const BASE = process.env.URL ?? "http://localhost:5170";
const SORTIE = new URL("../docs/images/", import.meta.url).pathname;
mkdirSync(SORTIE, { recursive: true });
const nav = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ouvrir = (hauteur = 900) => nav.newPage({ viewport: { width: 1400, height: hauteur }, deviceScaleFactor: 1.25 });
const image = (page, nom) => page.screenshot({ path: `${SORTIE}${nom}.png` });

async function pages() {
  const p = await ouvrir();
  for (const [adresse, nom] of [["accueil", "01-accueil"], ["indicateurs", "04-indicateurs-tableau"], ["methode", "08-methode-controles"]]) {
    await p.goto(`${BASE}/${adresse}/`);
    await p.waitForTimeout(3500);
    if (adresse === "methode") {
      await p.evaluate(() => [...document.querySelectorAll("h2")].find((h) => /retrouve|contrôle/i.test(h.textContent))?.scrollIntoView());
      await p.waitForTimeout(500);
    }
    await image(p, nom);
  }
  await p.goto(`${BASE}/indicateurs/#/centre/VESO`);
  await p.waitForTimeout(4000);
  await image(p, "05-indicateurs-centre");
  await p.close();
}

async function cpi() {
  const p = await ouvrir(1000);
  await p.goto(`${BASE}/cpi/`);
  await p.waitForSelector("body[data-pret='1']");
  await p.selectOption("#role", { label: "Maire de la commune" });
  await p.selectOption("#perimetre", { label: "Saulnot" });
  await p.click("#entrer");
  await p.waitForTimeout(1500);
  await image(p, "06-cpi-tableau");
  await p.selectOption("#role", { label: "Direction du SDIS" });
  await p.click("#entrer");
  await p.waitForTimeout(6000);
  await image(p, "07-cpi-vue-sdis");
  await p.close();
}

async function carte() {
  const p = await ouvrir();
  await p.goto(`${BASE}/carte/`);
  await p.waitForFunction(() => document.getElementById("phrase")?.textContent?.includes("%"), null, { timeout: 60000 });
  await p.waitForTimeout(4000);
  await image(p, "02-carte-couverture");
  await p.click('.onglets button[data-onglet="intervention"]');
  await p.fill("#adresse-sim", "grande rue rioz");
  await p.waitForSelector("#resultats-sim button", { timeout: 20000 });
  await p.click("#resultats-sim button");
  await p.selectOption("#qui-part", "tous");
  await p.click("#lancer-sim");
  await p.waitForFunction(() => document.querySelectorAll(".gantt-ligne").length >= 3, null, { timeout: 60000 });
  await p.click("#chrono-lecture");
  await p.$eval("#chrono-curseur", (el) => { el.value = String(Math.round(Number(el.max) * 0.6)); el.dispatchEvent(new Event("input")); });
  await p.waitForTimeout(6000);
  // Le numéro de rue n'apparaît pas dans l'image publiée : on ne désigne pas la maison de quelqu'un.
  await p.evaluate(() => {
    const parcours = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (parcours.nextNode()) parcours.currentNode.data = parcours.currentNode.data.replace(/\d+ ?(bis|ter)? (?=Grande Rue)/gi, "");
  });
  await image(p, "03-carte-intervention");
  await p.close();
}

const choix = process.argv[2]; // « pages », « cpi » ou « carte » pour n'en refaire qu'une partie
for (const etape of [pages, cpi, carte].filter((e) => !choix || e.name === choix)) { await etape(); console.log(`fait : ${etape.name}`); }
await nav.close();
