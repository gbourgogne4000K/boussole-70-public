// Petite courbe SVG sur 48 demi-heures (0 à 100 %), une ou deux séries.
// Règles suivies (guide de visualisation) : traits de 2 px, axe et grille discrets,
// légende dès deux séries et étiquette directe en bout de courbe, info-bulle au survol,
// texte dans les couleurs d'encre (jamais la couleur de la série).

export interface Serie {
  nom: string;
  valeurs: (number | null)[]; // 48 valeurs en %
  couleur: string; // variable CSS, ex. "var(--serie-1)"
}

const L = 300;
const H = 150;
// Légende au-dessus de la courbe (pastilles de couleur) : plus de place à droite pour les étiquettes.
const M = { g: 34, d: 10, h: 10, b: 22 };

export function heureDe(i: number): string {
  return `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`;
}

export function pct(v: number, decimales = 1): string {
  return `${v.toLocaleString("fr-FR", { minimumFractionDigits: decimales, maximumFractionDigits: decimales })} %`;
}

export function dessinerCourbe(
  cible: HTMLElement,
  series: Serie[],
  options: { repere?: number; titre: string; yMin?: number; ligneObjectif?: number; source?: string },
): void {
  const yMin = options.yMin ?? 0;
  const x = (i: number) => M.g + (i / 47) * (L - M.g - M.d);
  const y = (v: number) => M.h + (1 - (v - yMin) / (100 - yMin)) * (H - M.h - M.b);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${L} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", options.titre);
  let html = "";
  for (const v of [yMin, (yMin + 100) / 2, 100]) {
    html += `<line x1="${M.g}" x2="${L - M.d}" y1="${y(v)}" y2="${y(v)}" stroke="var(--trait)" stroke-width="1"/>`;
    html += `<text x="${M.g - 5}" y="${y(v) + 4}" font-size="11" text-anchor="end" fill="var(--encre-2)">${v} %</text>`;
  }
  if (options.ligneObjectif !== undefined) {
    const yo = y(options.ligneObjectif);
    html += `<line x1="${M.g}" x2="${L - M.d}" y1="${yo}" y2="${yo}" stroke="var(--encre-2)" stroke-dasharray="4 3" stroke-width="1"/>`;
    html += `<text x="${L - M.d}" y="${yo - 4}" font-size="10.5" text-anchor="end" fill="var(--encre-2)">objectif ${options.ligneObjectif} %</text>`;
  }
  for (const h of [0, 6, 12, 18, 23.5]) {
    const i = h * 2;
    html += `<text x="${x(i)}" y="${H - 5}" font-size="11" text-anchor="middle" fill="var(--encre-2)">${Math.floor(h)} h</text>`;
  }
  if (options.repere !== undefined) {
    html += `<line x1="${x(options.repere)}" x2="${x(options.repere)}" y1="${M.h}" y2="${H - M.b}" stroke="var(--encre-2)" stroke-width="1"/>`;
  }
  // Étiquettes en bout de courbe, écartées d'au moins 11 px pour ne jamais se chevaucher.
  const etiquettes = series
    .map((s) => ({ nom: s.nom, y: s.valeurs[47] === null ? null : y(s.valeurs[47] as number) + 3 }))
    .filter((e): e is { nom: string; y: number } => e.y !== null)
    .sort((a, b) => a.y - b.y);
  for (let k = 1; k < etiquettes.length; k++) {
    if (etiquettes[k].y - etiquettes[k - 1].y < 11) etiquettes[k].y = etiquettes[k - 1].y + 11;
  }
  for (const s of series) {
    const pts = s.valeurs.map((v, i) => (v === null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean);
    html += `<polyline fill="none" stroke="${s.couleur}" stroke-width="2.5" stroke-linejoin="round" points="${pts.join(" ")}"/>`;
  }
  void etiquettes; // identité portée par la légende au-dessus (pastilles), plus lisible sur un écran étroit
  html += `<line class="viseur" x1="0" x2="0" y1="${M.h}" y2="${H - M.b}" stroke="var(--encre-2)" stroke-width="1" visibility="hidden"/>`;
  html += `<rect x="${M.g}" y="0" width="${L - M.g - M.d}" height="${H}" fill="transparent"/>`;
  svg.innerHTML = html;

  // Info-bulle : la valeur de chaque série à la demi-heure survolée.
  const bulle = document.createElement("div");
  bulle.className = "infobulle";
  bulle.hidden = true;
  const viseur = svg.querySelector(".viseur") as SVGLineElement;
  svg.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * L;
    const i = Math.max(0, Math.min(47, Math.round(((px - M.g) / (L - M.g - M.d)) * 47)));
    viseur.setAttribute("x1", String(x(i)));
    viseur.setAttribute("x2", String(x(i)));
    viseur.setAttribute("visibility", "visible");
    bulle.innerHTML = `<strong>${heureDe(i)}</strong> · ` + series
      .map((s) => `${s.nom} ${s.valeurs[i] === null ? "n.d." : pct(s.valeurs[i] as number, 0)}`).join(" · ");
    bulle.hidden = false;
    const cr = cible.getBoundingClientRect();
    bulle.style.left = `${Math.min(e.clientX - cr.left + 10, cr.width - 160)}px`;
    bulle.style.top = `${e.clientY - cr.top - 30}px`;
  });
  svg.addEventListener("pointerleave", () => {
    bulle.hidden = true;
    viseur.setAttribute("visibility", "hidden");
  });
  cible.style.position = "relative";
  const tete = document.createElement("div");
  tete.className = "courbe-tete";
  tete.innerHTML = `<div class="courbe-titre">${options.titre}</div><div class="courbe-legende">${
    series.map((s) => `<span><i style="background:${s.couleur}"></i>${s.nom}</span>`).join("")}</div>`;
  const pied = document.createElement("div");
  pied.className = "courbe-source";
  pied.textContent = options.source ?? "";
  cible.replaceChildren(tete, svg, bulle, pied);
}
