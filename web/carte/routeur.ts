// Calcul d'itinéraire dans le navigateur, sur le réseau de simulation (calcul/reseau_simulation.py).
// Une seule recherche depuis l'adresse, en remontant les sens de circulation, donne le temps de
// chaque nœud du département vers l'adresse : on connaît d'un coup le trajet de tous les centres.

export interface Graphe {
  nNoeuds: number; nAretes: number;
  lonlat: Float32Array; // [2 x nNoeuds]
  de: Int32Array; vers: Int32Array;
  t: { vl: Uint16Array; pl: Uint16Array; pl_libre: Uint16Array };
  plat: Uint8Array; feux: Uint8Array; ral: Uint8Array; barr: Uint8Array; gue: Uint8Array; restr: Uint8Array;
  nonRev: Uint16Array;
  geoDebut: Uint32Array; points: Float32Array; nPoints: number;
  entrantes: { debut: Int32Array; aretes: Int32Array }; // arêtes qui arrivent à chaque nœud
  sortantes: { debut: Int32Array; aretes: Int32Array }; // arêtes qui partent de chaque nœud
}

export const INTERDIT = 65535;

export function lireGraphe(buf: ArrayBuffer): Graphe {
  const en = new Uint32Array(buf, 0, 3);
  const [n, m, p] = [en[0], en[1], en[2]];
  let o = 12;
  const prendre = <T>(C: { new (b: ArrayBuffer, o: number, l: number): T; BYTES_PER_ELEMENT: number }, l: number): T => {
    const v = new C(buf.slice(o, o + l * C.BYTES_PER_ELEMENT), 0, l); o += l * C.BYTES_PER_ELEMENT; return v;
  };
  const lonlat = prendre(Float32Array, 2 * n);
  const de = prendre(Int32Array, m), vers = prendre(Int32Array, m);
  const t = { vl: prendre(Uint16Array, m), pl: prendre(Uint16Array, m), pl_libre: prendre(Uint16Array, m) };
  const plat = prendre(Uint8Array, m), feux = prendre(Uint8Array, m), ral = prendre(Uint8Array, m);
  const barr = prendre(Uint8Array, m), gue = prendre(Uint8Array, m), restr = prendre(Uint8Array, m);
  const nonRev = prendre(Uint16Array, m);
  const geoDebut = prendre(Uint32Array, m);
  const points = prendre(Float32Array, 2 * p);
  // Index des arêtes entrantes (remonter depuis l'adresse) et sortantes (partir des centres).
  const index = (bout: Int32Array) => {
    const compte = new Int32Array(n + 1);
    for (let e = 0; e < m; e++) compte[bout[e] + 1]++;
    for (let i = 0; i < n; i++) compte[i + 1] += compte[i];
    const aretes = new Int32Array(m), pos = compte.slice(0, n);
    for (let e = 0; e < m; e++) aretes[pos[bout[e]]++] = e;
    return { debut: compte, aretes };
  };
  return { nNoeuds: n, nAretes: m, lonlat, de, vers, t, plat, feux, ral, barr, gue, restr, nonRev, geoDebut, points, nPoints: p,
    entrantes: index(vers), sortantes: index(de) };
}

/** Tas binaire minimal (nœud, distance). */
class Tas {
  private n: number[] = []; private d: number[] = [];
  get taille() { return this.n.length; }
  ajouter(noeud: number, dist: number) {
    this.n.push(noeud); this.d.push(dist);
    let i = this.n.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.d[p] <= this.d[i]) break;
      [this.n[p], this.n[i]] = [this.n[i], this.n[p]]; [this.d[p], this.d[i]] = [this.d[i], this.d[p]]; i = p;
    }
  }
  retirer(): [number, number] {
    const r: [number, number] = [this.n[0], this.d[0]];
    const ln = this.n.pop()!, ld = this.d.pop()!;
    if (this.n.length) {
      this.n[0] = ln; this.d[0] = ld;
      let i = 0;
      for (;;) {
        const g = 2 * i + 1, dr = g + 1;
        let m = i;
        if (g < this.n.length && this.d[g] < this.d[m]) m = g;
        if (dr < this.n.length && this.d[dr] < this.d[m]) m = dr;
        if (m === i) break;
        [this.n[m], this.n[i]] = [this.n[i], this.n[m]]; [this.d[m], this.d[i]] = [this.d[i], this.d[m]]; i = m;
      }
    }
    return r;
  }
}

export interface ArbreVersCible { dist: Float64Array; suivante: Int32Array } // suivante = arête à prendre depuis ce nœud

/** Temps de chaque nœud vers la cible, et l'arête à suivre (arbre des plus courts chemins inversé). */
export function versCible(g: Graphe, cible: number, profil: "vl" | "pl" | "pl_libre", limite = 3600): ArbreVersCible {
  const dist = new Float64Array(g.nNoeuds).fill(Infinity);
  const suivante = new Int32Array(g.nNoeuds).fill(-1);
  const t = g.t[profil];
  dist[cible] = 0;
  const tas = new Tas();
  tas.ajouter(cible, 0);
  while (tas.taille) {
    const [u, du] = tas.retirer();
    if (du > dist[u] || du > limite) continue;
    for (let k = g.entrantes.debut[u]; k < g.entrantes.debut[u + 1]; k++) {
      const e = g.entrantes.aretes[k];
      const te = t[e];
      if (te === INTERDIT) continue;
      const v = g.de[e], nd = du + te;
      if (nd < dist[v]) { dist[v] = nd; suivante[v] = e; tas.ajouter(v, nd); }
    }
  }
  return { dist, suivante };
}

export interface Trajet {
  aretes: number[];
  coords: [number, number][]; // tracé complet
  tempsCumule: number[]; // temps (s) au début de chaque point du tracé, pour animer
  contraintes: { passagesNiveau: number; feux: number; ralentisseurs: number; barrieres: number; gues: number; nonRevetuM: number; restrictionsPL: number };
}

/** Itinéraire d'un nœud de départ vers la cible, avec son tracé et les contraintes rencontrées. */
export function trajet(g: Graphe, arbre: ArbreVersCible, depart: number, profil: "vl" | "pl" | "pl_libre"): Trajet | undefined {
  if (!Number.isFinite(arbre.dist[depart])) return undefined;
  const aretes: number[] = [];
  const coords: [number, number][] = [[g.lonlat[2 * depart], g.lonlat[2 * depart + 1]]];
  const tempsCumule = [0];
  const c = { passagesNiveau: 0, feux: 0, ralentisseurs: 0, barrieres: 0, gues: 0, nonRevetuM: 0, restrictionsPL: 0 };
  let u = depart, t = 0, garde = 0;
  while (arbre.suivante[u] >= 0 && garde++ < 100000) {
    const e = arbre.suivante[u];
    aretes.push(e);
    const fin = e + 1 < g.nAretes ? g.geoDebut[e + 1] : g.nPoints;
    const pts: [number, number][] = [];
    for (let k = g.geoDebut[e]; k < fin; k++) pts.push([g.points[2 * k], g.points[2 * k + 1]]);
    // Temps de l'arête réparti le long du tracé selon la distance (approximation de vitesse constante).
    const lg: number[] = [0];
    for (let k = 1; k < pts.length; k++) {
      const dx = (pts[k][0] - pts[k - 1][0]) * Math.cos((pts[k][1] * Math.PI) / 180), dy = pts[k][1] - pts[k - 1][1];
      lg.push(lg[k - 1] + Math.hypot(dx, dy));
    }
    const te = g.t[profil][e];
    for (let k = 1; k < pts.length; k++) { coords.push(pts[k]); tempsCumule.push(t + (lg[k] / (lg[lg.length - 1] || 1)) * te); }
    t += te;
    c.passagesNiveau += g.plat[e]; c.feux += g.feux[e]; c.ralentisseurs += g.ral[e]; c.barrieres += g.barr[e];
    c.gues += g.gue[e]; c.nonRevetuM += g.nonRev[e]; c.restrictionsPL += g.restr[e];
    u = g.vers[e];
  }
  return { aretes, coords, tempsCumule, contraintes: c };
}

/** Position sur le tracé à t secondes après le départ de l'engin. */
export function positionA(tr: Trajet, t: number): [number, number] {
  const tc = tr.tempsCumule;
  if (t <= 0) return tr.coords[0];
  if (t >= tc[tc.length - 1]) return tr.coords[tr.coords.length - 1];
  let lo = 0, hi = tc.length - 1;
  while (hi - lo > 1) { const mi = (lo + hi) >> 1; if (tc[mi] <= t) lo = mi; else hi = mi; }
  const f = (t - tc[lo]) / Math.max(tc[hi] - tc[lo], 1e-6);
  return [tr.coords[lo][0] + f * (tr.coords[hi][0] - tr.coords[lo][0]), tr.coords[lo][1] + f * (tr.coords[hi][1] - tr.coords[lo][1])];
}

/**
 * Départs simultanés : chaque source part de son nœud à son propre instant (délais avant de rouler).
 * Renvoie l'instant d'arrivée en chaque nœud (secondes depuis l'appel) et la source arrivée la première.
 */
export function depuisSources(g: Graphe, sources: { noeud: number; t0: number; id: number }[], profil: "vl" | "pl", limite = 3600) {
  const dist = new Float64Array(g.nNoeuds).fill(Infinity);
  const premier = new Int32Array(g.nNoeuds).fill(-1);
  const t = g.t[profil];
  const tas = new Tas();
  for (const s of sources) if (s.t0 < dist[s.noeud]) { dist[s.noeud] = s.t0; premier[s.noeud] = s.id; tas.ajouter(s.noeud, s.t0); }
  while (tas.taille) {
    const [u, du] = tas.retirer();
    if (du > dist[u] || du > limite) continue;
    for (let k = g.sortantes.debut[u]; k < g.sortantes.debut[u + 1]; k++) {
      const e = g.sortantes.aretes[k];
      const te = t[e];
      if (te === INTERDIT) continue;
      const v = g.vers[e], nd = du + te;
      if (nd < dist[v]) { dist[v] = nd; premier[v] = premier[u]; tas.ajouter(v, nd); }
    }
  }
  return { dist, premier };
}
