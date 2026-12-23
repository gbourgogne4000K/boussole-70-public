// Guichet des CPI : la fonction de droits, le journal chaîné et la cohérence des données de démonstration.
// Règle d'or : pour chaque rôle, essayer de lire un autre CPI doit échouer.
// Les données viennent de calcul/cpi_demo.py (web/public/donnees/cpi/), comme scenario.test.ts lit celles de la carte.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { cpisVisibles, INTERDITS, ligneJournalVisible, MODULES, peutLire, peutSaisir, Refus, type Identite, type Saisie } from "../web/cpi/droits";
import { chargerDossier, chargerSynthese, contexteDe, filtrerDossier } from "../web/cpi/donnees";
import { indicateurs } from "../web/cpi/indicateurs";
import { Journal, ORIGINE, sha256, texteDeLaLigne, verifierChaine } from "../web/cpi/journal";
import type { DossierCpi, Index } from "../web/cpi/types";

const D = resolve(import.meta.dirname, "..", "web", "public", "donnees", "cpi");
const json = <T>(n: string): T => JSON.parse(readFileSync(resolve(D, n), "utf-8"));
const index = json<Index>("index.json");
const ctx = contexteDe(index);
const ids = index.cpi.map((c) => c.id);

// Un CPI « à soi » et un autre CPI, rattaché à un autre centre (pour que le chef de compagnie ne le voie pas non plus).
const A = index.cpi.find((c) => c.id === "saulnot")!;
const B = index.cpi.find((c) => c.rattachement !== A.rattachement)!;

const identites: Record<string, Identite> = {
  maire: { id: `maire:${A.id}`, role: "maire", cpi: A.id, libelle: "Maire de démonstration" },
  chef: { id: `chef:${A.id}`, role: "chef", cpi: A.id, libelle: "Chef de corps de démonstration" },
  compagnie: { id: `compagnie:${A.rattachement}`, role: "compagnie", centre: A.rattachement, libelle: "Chef de compagnie de démonstration" },
  direction: { id: "direction", role: "direction", libelle: "Direction" },
  admin: { id: "admin", role: "admin", libelle: "Administrateur" },
};

/** Faux lecteur de fichiers : compte les appels, pour prouver qu'un refus ne va même pas chercher le fichier. */
function lecteur() {
  return vi.fn(async (url: string) => {
    const nom = decodeURIComponent(url.split("/").pop()!);
    return new Response(readFileSync(resolve(D, nom), "utf-8"), { status: 200 });
  });
}

describe("données de démonstration", () => {
  it("59 CPI, chacun avec un centre de rattachement et une position en Haute-Saône", () => {
    expect(index.cpi).toHaveLength(59);
    for (const c of index.cpi) {
      expect(c.rattachement).toBeTruthy();
      expect(c.lat).toBeGreaterThan(47.2);
      expect(c.lat).toBeLessThan(48.1);
    }
  });

  it("les 34 résultats publiés du contrôle 2025 sont tous rattachés à un CPI", () => {
    expect(index.cpi.filter((c) => c.controle_2025).length).toBe(34);
  });

  it("aucune donnée interdite dans les fichiers (médical, motif, victime, disponibilité, adresse)", () => {
    const interdit = /medic|diagnost|motif|victim|disponib|adresse|telephone|geoloc|opinion|casier/i;
    for (const f of readdirSync(D).filter((n) => n.endsWith(".json"))) {
      const cles = new Set<string>();
      JSON.parse(readFileSync(resolve(D, f), "utf-8"), (k, v) => (cles.add(k), v));
      for (const k of cles) expect(interdit.test(k), `clé « ${k} » dans ${f}`).toBe(false);
    }
  });

  it("les indicateurs du navigateur sont ceux du calcul Python (synthese.json), pour les 59 CPI", () => {
    const synthese = json<{ cpi: ({ id: string } & ReturnType<typeof indicateurs>)[] }>("synthese.json").cpi;
    for (const s of synthese) {
      const { id, ...attendu } = s;
      expect(indicateurs(json<DossierCpi>(`${id}.json`)), id).toEqual(attendu);
    }
  });
});

describe.each(["maire", "chef", "compagnie", "direction", "admin"])("rôle %s", (role) => {
  const qui = identites[role];

  it("ne peut lire aucun module d'un autre CPI", () => {
    const autre = role === "direction" ? "cpi-inexistant" : B.id; // la direction voit les 59 : l'« autre » est un CPI inconnu
    for (const module of MODULES) expect(peutLire(qui, { type: "cpi", cpi: autre, module }, ctx)).toBe(false);
    expect(peutLire(qui, { type: "fiche-pompier", cpi: autre }, ctx)).toBe(false);
    expect(peutLire(qui, { type: "export-etat", cpi: autre }, ctx)).toBe(false);
    expect(peutLire(qui, { type: "journal-cpi", cpi: autre }, ctx)).toBe(false);
    expect(peutLire(qui, { type: "synthese", cpi: autre }, ctx)).toBe(false);
  });

  it("le chargement du dossier d'un autre CPI échoue sans même lire le fichier", async () => {
    const lire = lecteur();
    const autre = role === "direction" ? "cpi-inexistant" : B.id;
    await expect(chargerDossier(qui, autre, ctx, lire)).rejects.toBeInstanceOf(Refus);
    expect(lire).not.toHaveBeenCalled();
  });

  it("ne peut saisir dans un autre CPI", () => {
    const autre = role === "direction" ? "cpi-inexistant" : B.id;
    for (const s of ["manoeuvre", "inventaire", "arrete", "notification", "action"] as Saisie[]) expect(peutSaisir(qui, s, autre, ctx)).toBe(false);
  });

  it("n'a jamais accès aux données interdites", () => {
    for (const quoi of INTERDITS) expect(peutLire(qui, { type: "interdit", quoi }, ctx)).toBe(false);
  });
});

describe("périmètres", () => {
  it("maire et chef de corps : leur CPI seulement", () => {
    expect(cpisVisibles(identites.maire, ctx)).toEqual([A.id]);
    expect(cpisVisibles(identites.chef, ctx)).toEqual([A.id]);
  });

  it("chef de compagnie : exactement les CPI rattachés à son centre", () => {
    const attendus = index.cpi.filter((c) => c.rattachement === A.rattachement).map((c) => c.id);
    expect(cpisVisibles(identites.compagnie, ctx)).toEqual(attendus);
    expect(attendus.length).toBeGreaterThan(1);
  });

  it("direction : les 59 ; administrateur technique : aucun", () => {
    expect(cpisVisibles(identites.direction, ctx)).toEqual(ids);
    expect(cpisVisibles(identites.admin, ctx)).toEqual([]);
  });

  it("le chef de corps ne voit pas les finances ; le maire et la direction les voient", async () => {
    expect(peutLire(identites.chef, { type: "cpi", cpi: A.id, module: "finances" }, ctx)).toBe(false);
    expect(peutLire(identites.maire, { type: "cpi", cpi: A.id, module: "finances" }, ctx)).toBe(true);
    expect(peutLire(identites.direction, { type: "cpi", cpi: A.id, module: "finances" }, ctx)).toBe(true);
    const d = await chargerDossier(identites.chef, A.id, ctx, lecteur());
    expect(d.finances.vacations).toEqual([]);
    expect(d.finances.lignes).toEqual([]);
  });

  it("filtrerDossier refuse un dossier hors périmètre", () => {
    expect(() => filtrerDossier(identites.maire, json<DossierCpi>(`${B.id}.json`), ctx)).toThrow(Refus);
  });

  it("vue SDIS : refusée au maire, au chef de corps et à l'administrateur ; limitée au périmètre du chef de compagnie", async () => {
    for (const r of ["maire", "chef", "admin"]) await expect(chargerSynthese(identites[r], ctx, lecteur())).rejects.toBeInstanceOf(Refus);
    const s = await chargerSynthese(identites.compagnie, ctx, lecteur());
    expect(s.map((l) => l.id)).toEqual(cpisVisibles(identites.compagnie, ctx));
    expect((await chargerSynthese(identites.direction, ctx, lecteur())).length).toBe(59);
  });

  it("export pour le conseil d'administration : direction seulement", () => {
    for (const [r, qui] of Object.entries(identites)) expect(peutLire(qui, { type: "export-ca" }, ctx)).toBe(r === "direction");
  });

  it("l'administrateur technique ne voit aucune donnée métier, mais le journal et les comptes", () => {
    for (const id of ids) for (const module of MODULES) expect(peutLire(identites.admin, { type: "cpi", cpi: id, module }, ctx)).toBe(false);
    expect(peutLire(identites.admin, { type: "journal" }, ctx)).toBe(true);
    expect(peutLire(identites.admin, { type: "comptes" }, ctx)).toBe(true);
  });

  it("journal : le maire ne voit que les consultations des fiches de SES pompiers", () => {
    const lignes = [
      { action: "consultation-fiche-pompier", cpi: A.id },
      { action: "consultation-fiche-pompier", cpi: B.id },
      { action: "consultation-cpi", cpi: A.id },
      { action: "changement-identite", cpi: null },
    ];
    expect(lignes.map((l) => ligneJournalVisible(identites.maire, l, ctx))).toEqual([true, false, false, false]);
    expect(lignes.map((l) => ligneJournalVisible(identites.direction, l, ctx))).toEqual([true, true, true, true]);
    expect(lignes.map((l) => ligneJournalVisible(identites.chef, l, ctx))).toEqual([false, false, false, false]);
    expect(lignes.map((l) => ligneJournalVisible(identites.compagnie, l, ctx))).toEqual([false, false, false, false]);
  });
});

describe("journal d'audit chaîné", () => {
  /** Stockage en mémoire, pour tester sans navigateur. */
  function stockage(): Storage {
    const m = new Map<string, string>();
    return {
      get length() { return m.size; }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null,
      getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k),
    };
  }
  const entree = (i: number) => ({ qui: "maire:saulnot", qui_libelle: "Maire", action: "consultation-fiche-pompier" as const, cible: `Pompier 0${i}`, cpi: "saulnot" });

  it("chaque ligne porte l'empreinte SHA-256 de la précédente ; la chaîne se vérifie", async () => {
    const j = new Journal(stockage());
    await Promise.all([1, 2, 3, 4, 5].map((i) => j.ajouter(entree(i)))); // ajouts simultanés : la file les ordonne
    const l = j.tout();
    expect(l.map((x) => x.n)).toEqual([1, 2, 3, 4, 5]);
    expect(l[0].precedente).toBe(ORIGINE);
    for (let i = 1; i < l.length; i++) expect(l[i].precedente).toBe(l[i - 1].empreinte);
    expect(l[2].empreinte).toBe(await sha256(texteDeLaLigne(l[2])));
    expect(await verifierChaine(l)).toEqual({ ok: true, rupture: null });
  });

  it("une ligne modifiée ou retirée casse la chaîne, au bon endroit", async () => {
    const j = new Journal(stockage());
    for (const i of [1, 2, 3, 4]) await j.ajouter(entree(i));
    const modifiee = j.tout();
    modifiee[1] = { ...modifiee[1], cible: "Pompier 99" };
    expect(await verifierChaine(modifiee)).toEqual({ ok: false, rupture: 2 });
    const retiree = j.tout().filter((x) => x.n !== 3);
    expect((await verifierChaine(retiree)).rupture).toBe(3);
  });

  it("le journal est relu depuis le stockage, et marche sans stockage du tout", async () => {
    const s = stockage();
    const j1 = new Journal(s);
    await j1.ajouter(entree(1));
    expect(new Journal(s).tout()).toHaveLength(1);
    const sans = new Journal(null);
    expect(sans.persistant).toBe(false);
    await sans.ajouter(entree(1));
    expect(await verifierChaine(sans.tout())).toEqual({ ok: true, rupture: null });
  });
});
