import { performance } from "node:perf_hooks";
import { win32 } from "node:path";
import { z } from "zod";
import { isProfileCaseFileName, readCaseFileInfo } from "./case-file.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";

const fieldContext = z.object({
  ok: z.literal(true), boundMain: z.literal(true), unique: z.boolean(),
  windows: z.array(z.object({ pid: z.number().int().positive(), hwnd: z.number().int().positive() })).min(1).max(64),
  title: z.string().min(1).max(4094), inputTick: z.number().int().min(0).max(0xffffffff), exactLaunchCase: z.boolean(),
  windowCaseMatch: z.boolean().nullable(),
});

function matchesCaseTitle(title: string, expected: string, exactLaunch: boolean): boolean {
  const observed = /[a-z]:\\.*$/iu.exec(title.replaceAll("/", "\\"))?.[0].toLowerCase();
  const path = expected.replaceAll("/", "\\").toLowerCase();
  if (!observed || /wiederhergestellt|recovered/iu.test(title)) return false;
  if (observed === path) return true;
  // SSE can abbreviate a long folder in its title. The original process
  // argument alone is stale after Save As, so also require all visible parts
  // of the current path, including the complete case name, to agree.
  const parts = observed.split(/\.{3}|…/u);
  return exactLaunch && parts.length === 2 && path.startsWith(parts[0]!) && path.endsWith(parts[1]!)
    && parts[1]!.endsWith("\\" + win32.basename(path)) && parts[0]!.length + parts[1]!.length <= path.length;
}

/** Private guard for configured field actions. Never expose a case path or a raw launch argument. */
export async function verifyQtCaseBinding(
  client: QtNativeClient, args: Readonly<Record<string, unknown>>, timeoutMs: number, signal: AbortSignal | undefined,
  profile: ProductProfile,
): Promise<{ title: string; inputTick: number; currentCase: boolean; nativeDurationMs: number }> {
  const started = performance.now();
  if ((args.hwnd !== undefined && args.hwnd !== client.binding.hwnd)
    || (args.pid !== undefined && args.pid !== client.binding.pid)) {
    throw new QtNativeTransportError("Die angeforderte Instanz stimmt nicht mit der Qt-Sitzung überein.", "stale-window");
  }
  const path = args.expectedCasePath, hash = args.expectedCaseHash;
  if (path !== undefined || hash !== undefined || args.expectedCaseRef !== undefined) {
    if (typeof path !== "string" || !win32.isAbsolute(path) || !isProfileCaseFileName(path, profile, false)
      || typeof hash !== "string" || !/^[a-f0-9]{64}$/iu.test(hash)) {
      throw new QtNativeTransportError("Die Bindung an Falldatei und Disk-Hash ist unvollständig.", "bad-args");
    }
    const disk = await readCaseFileInfo(path, profile, { timeoutMs, ...(signal ? { signal } : {}) }).catch(() => undefined);
    if (!disk || disk.sha256 !== hash.toUpperCase()) {
      throw new QtNativeTransportError("Der aktuelle Disk-Hash der Falldatei ist nicht bestätigt.",
        signal?.aborted ? "aborted" : performance.now() - started >= timeoutMs ? "timeout" : "case-mismatch");
    }
  }
  const remaining = Math.floor(timeoutMs - (performance.now() - started));
  if (remaining < 1) throw new QtNativeTransportError("Zeitbudget für Fallbindung erschöpft.", "timeout");
  const measured = await client.request("window_context", { fieldContext: true, expectedCasePath: path }, remaining, signal);
  const context = fieldContext.safeParse(measured.result);
  if (!context.success || context.data.windows.filter(w => w.pid === client.binding.pid && w.hwnd === client.binding.hwnd).length !== 1
    || (args.hwnd === undefined && args.pid === undefined && (!context.data.unique || context.data.windows.length !== 1))) {
    throw new QtNativeTransportError("Das aktuelle Qt-Hauptfenster ist nicht eindeutig gebunden.", "stale-window");
  }
  const { title, inputTick, exactLaunchCase, windowCaseMatch } = context.data;
  if (typeof path === "string" && (windowCaseMatch === false || !matchesCaseTitle(title, path, windowCaseMatch === true || exactLaunchCase))) {
    throw new QtNativeTransportError("Der offene Steuerfall stimmt nicht mit der Dateibindung überein.", "case-mismatch");
  }
  const currentCase = typeof path === "string" && (windowCaseMatch === true || matchesCaseTitle(title, path, false));
  return { title, inputTick, currentCase, nativeDurationMs: measured.durationMs };
}
