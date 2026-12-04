// Lance la recette croisée (test/atlas-cross.test.ts) avec le harnais Vitest du dépôt Atlas.
//   npm run test:atlas      ATLAS_REPO=C:/Atlas par défaut ; prérequis : Docker et `npm ci` dans Atlas.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const atlas = process.env.ATLAS_REPO || "C:/Atlas";
const config = path.join(path.dirname(fileURLToPath(import.meta.url)), "atlas-cross.vitest.config.mjs");
const result = spawnSync("npx", ["vitest", "run", "--config", config], { cwd: atlas, stdio: "inherit", shell: process.platform === "win32" });
process.exit(result.status ?? 1);
