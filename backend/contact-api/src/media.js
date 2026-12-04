// Stockage des fichiers du CMS sur le volume MEDIA_DIR, adressé par empreinte SHA-256.
// Le type déclaré doit correspondre au contenu réel (signature binaire) ; SVG et HTML refusés.

import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, rename, stat, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";

export const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
export const storageKeyFor = (hash) => `${hash.slice(0, 2)}/${hash}`;

/** Type réel d'après les premiers octets ; null si non accepté. */
export function sniffType(buf) {
  const at = (offset, bytes) => bytes.every((b, i) => buf[offset + i] === b);
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (at(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at(0, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  if (at(4, [0x66, 0x74, 0x79, 0x70]) && ["avif", "avis"].includes(buf.subarray(8, 12).toString("latin1"))) return "image/avif";
  if (at(0, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  return null;
}

function fullPath(key) {
  if (!config.cms.mediaDir) return null;
  if (!/^[0-9a-f]{2}\/[0-9a-f]{64}$/.test(key)) return null;
  return path.join(config.cms.mediaDir, ...key.split("/"));
}

/** Écrit le fichier (atomique, idempotent) ; renvoie { sha256, storageKey, size }. */
export async function storeBytes(buffer) {
  if (!config.cms.mediaDir) throw Object.assign(new Error("MEDIA_DIR non configuré"), { code: "media_unavailable" });
  const hash = sha256(buffer);
  const key = storageKeyFor(hash);
  const target = fullPath(key);
  const existing = await stat(target).catch(() => null);
  if (!existing || existing.size !== buffer.length) {
    await mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${randomUUID()}.tmp`;
    await writeFile(temp, buffer, { flag: "wx" });
    await rename(temp, target).catch(async (error) => { await rm(temp, { force: true }); throw error; });
  }
  return { sha256: hash, storageKey: key, size: buffer.length };
}

/** Ouvre un fichier stocké ; null s'il est absent. */
export async function openStored(key) {
  const file = fullPath(key);
  if (!file) return null;
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return null;
  return { size: info.size, stream: createReadStream(file) };
}
