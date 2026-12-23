// Le simulateur du navigateur, sans aucune modification, doit retrouver le calcul Python
// (calcul/couverture.py). Sinon un scénario comparerait deux modèles différents.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { calculer, lireCandidats, NB, regles } from "../web/shared/scenario";

// DONNEES : autre jeu de données à contrôler (par défaut, celui du site).
const D = process.env.DONNEES ?? resolve(import.meta.dirname, "..", "web", "public", "donnees");
const json = (n: string) => JSON.parse(readFileSync(resolve(D, n), "utf-8"));
const bin = (n: string) => { const b = readFileSync(resolve(D, n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

const carreaux = json("carreaux.json");
const modele = json("modele.json");
const synthese = json("synthese.json");
const n = carreaux.lon.length;
const pop = Float64Array.from(carreaux.pop as number[]);

describe.each(Object.keys(modele.missions))("mission %s sans modification", (mission) => {
  const m = modele.missions[mission];
  const cand = lireCandidats(bin(`candidats_${m.profil}.bin`), n);
  const p: (number[] | undefined)[] = [], d: (number[] | undefined)[] = [];
  m.centres.forEach((c: number, k: number) => { p[c] = m.p[k]; d[c] = m.d[k]; });
  const r = calculer(cand, pop, p, d, [], modele.penalite_min, regles(modele), m.premier);
  const ref = new Uint8Array(bin(`couverture_${mission}.bin`));

  it("retrouve la part de population couverte de chaque créneau (à 0,1 point près)", () => {
    const lignes = synthese.filter((l: any) => l.mission === mission);
    for (let s = 0; s < NB; s++) {
      expect(Math.abs(r.pop[s].p15 - Number(lignes[s].pop_15))).toBeLessThan(0.1);
      expect(Math.abs(r.pop[s].p20 - Number(lignes[s].pop_20))).toBeLessThan(0.1);
    }
  });

  it("retrouve la probabilité de chaque carreau (écart de 1 point au plus, 99,9 % identiques)", () => {
    let differents = 0, pire = 0;
    for (let b = 0; b < 3; b++) {
      for (let k = 0; k < NB * n; k++) {
        const e = Math.abs(r.p[b][k] - ref[b * NB * n + k]);
        if (e > pire) pire = e;
        if (e) differents++;
      }
    }
    expect(pire).toBeLessThanOrEqual(1);
    expect(differents / (3 * NB * n)).toBeLessThan(0.001);
  }, 60_000);
});
