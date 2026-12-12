import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { win32 } from "node:path";
import { abortable } from "./abortable.js";
import { isProfileCaseFileName, readCaseFileInfo } from "./case-file.js";
import type { NativeProductOptions, ProductInventory } from "./native-product-contract.js";
import { QtNativeTransportError } from "./qt-native-client.js";

type CaseIdentity = { path: string | null; name: string | null; source: "title" | "command-line" | "title-leaf" | null; truncated: boolean };

// Keep the evidence rules in powershell/instance-identity.ps1. The command
// line documents launch only; a different current filename wins after Save As.
function caseIdentity(title: string, command: string | null, options: NativeProductOptions): CaseIdentity | undefined {
  const raw = /[a-z]:\\.*$/iu.exec(title)?.[0];
  if (command && !isProfileCaseFileName(command, options.profile)) throw new QtNativeTransportError("Ungültige Fallbindung.", "native-binding");
  const candidate = raw && isProfileCaseFileName(raw, options.profile) ? raw : null;
  if ([candidate, command].some(value => value && (/[:*?"<>|\0]/u.test(value.slice(2)) || value.includes("…")))) return;
  const truncated = !!candidate?.includes("...");
  if (candidate && !truncated) return { path: candidate, name: win32.basename(candidate), source: "title", truncated };
  const name = candidate && win32.basename(candidate);
  if (command && (!name || win32.basename(command).toUpperCase() === name.toUpperCase()))
    return { path: command, name: win32.basename(command), source: "command-line", truncated };
  return { path: null, name, source: name ? "title-leaf" : null, truncated };
}

async function observeCase(path: string | null, options: NativeProductOptions, signal: AbortSignal) {
  if (!path) return { caseSha256: null, caseFileMissing: null };
  try {
    const info = await abortable(stat(path), signal);
    if (!info.isFile()) return { caseSha256: null, caseFileMissing: true };
    const caseSha256 = options.args.includeHash === true
      ? (await readCaseFileInfo(path, options.profile, { timeoutMs: options.timeoutMs, signal })).sha256 : null;
    return { caseSha256, caseFileMissing: false };
  } catch (error) {
    if (signal.aborted) throw new QtNativeTransportError("Fallabfrage abgebrochen.", options.signal?.aborted ? "aborted" : "native-timeout");
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return { caseSha256: null, caseFileMissing: true };
    throw new QtNativeTransportError("Der Dateistand der offenen Instanz ist nicht sicher lesbar.", "resource-changed");
  }
}

export async function projectNativeInstances(state: ProductInventory, options: NativeProductOptions) {
  const deadline = AbortSignal.timeout(options.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  const candidates = state.windows.filter(w => w.w >= 900 || w.minimiert);
  const loaded = candidates.filter(w => /SteuerSparErklärung/iu.test(w.title));
  const mains = loaded.length ? loaded : candidates.filter(w => /^Steuerprogramm$/iu.test(w.title));
  const instances = [];
  for (const window of mains) {
    const { pid, hwnd, title, x, y, w, h, hung, minimiert } = window;
    const process = state.processes.find(p => p.pid === pid);
    if (!process?.commandRead) throw new QtNativeTransportError("Startzustand der offenen Instanz ungeklärt.", "native-binding");
    const identity = caseIdentity(title, process.commandCase, options);
    if (!identity) return undefined;
    const match = identity.name && /\.([a-z]+)(\d{4})(?:_Backup)?$/iu.exec(identity.name);
    const caseType = match ? match[1]! : null;
    const startMode = Object.entries(options.profile.startModes).find(([, type]) => type.toLowerCase() === caseType?.toLowerCase())?.[0] ?? null;
    if (identity.name && !startMode) return undefined;
    const file = await observeCase(identity.path, options, signal);
    instances.push({ hwnd, pid, title, titleFingerprint: createHash("sha256").update(title).digest("hex").toUpperCase(),
      x, y, w, h, minimized: minimiert, hung, foreground: hwnd === state.foregroundHwnd,
      casePath: identity.path, caseName: identity.name, casePathSource: identity.source,
      casePathFromTitle: identity.source === "title" ? identity.path : null, casePathFromCommandLine: process.commandCase,
      titleTruncated: identity.truncated, caseType, caseYear: match ? Number(match[2]) : null, startMode,
      ...file, recoveredState: /\(Wiederhergestellt\)/iu.test(title) });
  }
  const count = instances.length;
  return { count, instances, ambiguous: count > 1, foregroundHwnd: state.foregroundHwnd || null,
    hashesIncluded: options.args.includeHash === true,
    advice: !count ? "Keine steuerbare Instanz von '" + options.profile.product + "' offen."
      : count > 1 ? "Mehrere Steuerfaelle sind offen. Jede fallbezogene Operation braucht jetzt hwnd aus dieser Liste."
        : "Genau ein Steuerfall ist offen; hwnd ist optional, schadet aber nie." };
}
