// Recette croisée : exécutée avec le harnais de test du dépôt Atlas (base PostgreSQL de test, migrations, helpers).
import path from "node:path";
import { fileURLToPath } from "node:url";


const atlas = (process.env.ATLAS_REPO || "C:/Atlas").replace(/\\/g, "/");
const here = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, "/");

export default {
  root: atlas,
  server: { fs: { allow: [atlas, path.resolve(here, "../../..").replace(/\\/g, "/")] } },
  test: {
    include: [`${here}/atlas-cross.test.ts`],
    globalSetup: [`${atlas}/tests/global-setup.ts`],
    testTimeout: 30000,
    hookTimeout: 120000,
    fileParallelism: false,
    pool: "forks",
  },
};
