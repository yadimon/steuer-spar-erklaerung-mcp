import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import type { ProductProfile } from "./product-profiles.js";
import type { ScenarioExecutor } from "./scenario.js";
import { PRODUCT_LETTER_FILENAME } from "./operation-schema-primitives.js";

const installedProduct = z.object({
  profileId: z.string(), profileStatus: z.literal("supported"),
  defaultExecutable: z.object({ exists: z.literal(true), supported: z.literal(true), path: z.string() }),
  catalogCompatibility: z.object({ compatible: z.literal(true) }),
});

export async function installedLetterDirectory(
  worker: ScenarioExecutor, profile: ProductProfile, timeoutMs: number, signal?: AbortSignal,
): Promise<string> {
  const result = await worker("product_info", {}, timeoutMs, signal);
  if (!result.ok) throw Object.assign(new Error("Produktinstallation fuer Musterbriefe konnte nicht geprueft werden."), { kind: result.kind });
  const product = installedProduct.safeParse(result);
  if (!product.success || product.data.profileId !== profile.id) throw new Error("Keine verifizierte SSE-Installation fuer Musterbriefe.");
  const executable = product.data.defaultExecutable.path;
  if (!/^[A-Za-z]:[\\/]/u.test(executable) || basename(executable).toLowerCase() !== profile.executable.name.toLowerCase()
      || basename(dirname(executable)).toLowerCase() !== profile.executable.installationFolderName.toLowerCase()) {
    throw new Error("Musterbriefe lassen sich nicht an die profilierte Programmdatei binden.");
  }
  try {
    if (!lstatSync(executable).isFile() || relative(resolve(executable), realpathSync(executable)) !== "") {
      throw new Error();
    }
  } catch {
    throw new Error("Die verifizierte Programmdatei ist nicht mehr am Installationsort vorhanden.");
  }
  return join(dirname(executable), "vorlagen");
}

/** Recheck the installation boundary before and after each read. Neither a
 * redirected directory nor a linked document is a product template. */
export function assertInstalledLetterPath(root: string, name: string): void {
  const path = name === "." ? root : join(root, name);
  try {
    const stat = lstatSync(path);
    if (relative(resolve(path), realpathSync(path)) === "" && (name === "." ? stat.isDirectory()
      : PRODUCT_LETTER_FILENAME.test(name) && stat.isFile() && stat.nlink === 1)) return;
  } catch { /* Missing or replaced while reading. */ }
  throw new Error("Briefvorlage oder Vorlagenordner ist nicht regulaer und direkt an die Produktinstallation gebunden.");
}
