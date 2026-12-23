import { resolve } from "node:path";
import { defineConfig } from "vite";

// Un point d'entrée par zone de droits : accueil, carte, méthode, indicateurs, guichet CPI.
export default defineConfig({
  root: resolve(import.meta.dirname),
  publicDir: resolve(import.meta.dirname, "public"),
  build: {
    outDir: resolve(import.meta.dirname, "..", "dist", "web"),
    emptyOutDir: true,
    sourcemap: false, // jamais de carte de source dans un lot livré
    rollupOptions: {
      input: {
        accueil: resolve(import.meta.dirname, "accueil", "index.html"),
        carte: resolve(import.meta.dirname, "carte", "index.html"),
        methode: resolve(import.meta.dirname, "methode", "index.html"),
        cpi: resolve(import.meta.dirname, "cpi", "index.html"),
        indicateurs: resolve(import.meta.dirname, "indicateurs", "index.html"),
        demarche: resolve(import.meta.dirname, "demarche", "index.html"),
      },
    },
  },
  // MapLibre 6 charge son worker par une URL relative à son propre module : ne pas le
  // pré-empaqueter, sinon le worker est introuvable (« Worker failed to load »).
  optimizeDeps: { exclude: ["maplibre-gl"] },
  server: { port: 5170, open: false },
});
