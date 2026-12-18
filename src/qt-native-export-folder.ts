import { readdirSync, statSync } from "node:fs";
import { win32 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { isCsvExportTitle, settled, type Inventory } from "./qt-native-csv-export.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { readProcessWindowInventory, TIPS_TITLE, WERTE_INFO_TITLE } from "./qt-native-projections.js";

export const EXPORT_FOLDER_TITLE = "Ausgabe-Verzeichnis wählen";
const ARGUMENTS = new Set(["expectedDialogTitle", "expectedPath", "waitMs"]);
// The bridge's own bound for a path it may enter: absolute, drive-rooted, without wildcards or controls.
const ENTERABLE = /^[A-Za-z]:\\[^"*?<>|%\u0000-\u001f]{1,1020}$/u;

/** An existing, empty folder, as the worker requires before it selects the export target. */
function emptyFolder(path: string) {
  try { return statSync(path).isDirectory() && readdirSync(path).length === 0; }
  catch { return false; }
}

/**
 * Selects the CSV export's output folder without a cursor click: the bridge
 * enters the exact path into the folder dialog's own editor and posts its
 * "Ordner auswählen" command. The dialog must be the only folder dialog, owned
 * by the bound main window while exactly one CSV export window waits. Every
 * other dialog, path or state stays with the worker before anything is entered.
 */
export async function tryQtNativeExportFolder(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const waitMs = args.waitMs ?? 1800;
  if (profile.status !== "supported" || profile.operationAccess !== "full" || Object.keys(args).some(key => !ARGUMENTS.has(key))
    || args.expectedDialogTitle !== EXPORT_FOLDER_TITLE || typeof args.expectedPath !== "string"
    || !Number.isInteger(waitMs) || Number(waitMs) < 200 || Number(waitMs) > 30000) return undefined;
  const path = win32.resolve(args.expectedPath);
  if (!ENTERABLE.test(path) || !emptyFolder(path)) return undefined;
  const started = performance.now();
  const left = () => {
    const value = Math.floor(budget - (performance.now() - started));
    if (value < 1) throw new QtNativeTransportError("Zeitbudget für die Ordnerauswahl abgelaufen.", "native-timeout");
    return value;
  };
  let client: QtNativeClient | undefined, nativeDurationMs = 0, entered = false, dispatched = false;
  const inventory = async () => {
    const read = await readProcessWindowInventory(client!, left(), signal);
    nativeDurationMs += read.durationMs;
    return read;
  };
  try {
    client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!({}, budget, signal);
    if (!client.extensionsAvailable.exportFolder) return undefined;
    const { binding } = client;
    const before: Inventory = await inventory();
    const main = before.windows.find(window => window.hwnd === binding.hwnd);
    const dialogs = before.windows.filter(window => window.title === EXPORT_FOLDER_TITLE);
    const exports = before.windows.filter(window => isCsvExportTitle(window.title));
    const dialog = dialogs[0], requester = exports[0];
    if (!main || main.minimized || !dialog || !requester || dialogs.length !== 1 || exports.length !== 1
      || dialog.class !== "#32770" || dialog.minimized || !settled(before, binding.pid)
      || before.windows.some(window => ![main, dialog, requester].includes(window)
        && window.title !== TIPS_TITLE && window.title !== WERTE_INFO_TITLE)
      || left() < Number(waitMs) + 500) return undefined;

    entered = true;
    const reply = await client.requestAcknowledged("file_dialog_open", { expectedTitle: EXPORT_FOLDER_TITLE,
      expectedOwnerTitle: main.title, expectedOwnerHwnd: main.hwnd, expectedRequesterHwnd: requester.hwnd, path }, left(), signal);
    nativeDurationMs += reply.durationMs;
    const { result } = reply;
    // A refusal before entering anything changed nothing; the worker may still select.
    if (result.ok !== true && result.mutationAttempted === false && result.outcomeUnknown === false) return undefined;
    if (result.ok !== true) throw new QtNativeTransportError(String(result.error ?? "Die Ordnerauswahl wurde abgelehnt."),
      String(result.code ?? "native-action"), result.mutationAttempted === true || result.outcomeUnknown === true);
    dispatched = true;
    if (result.dialogHwnd !== dialog.hwnd || result.pathShown !== true || result.openPosted !== true)
      throw new QtNativeTransportError("Die Quittung bestätigt Ordnerpfad und Auswahl nicht.", "native-contract", true);
    // Same bound as the worker: the bound dialog disappears within waitMs.
    const deadline = performance.now() + Number(waitMs);
    for (;;) {
      const after = await inventory();
      if (!after.windows.some(window => window.hwnd === dialog.hwnd)) break;
      if (performance.now() >= deadline) {
        return { ok: false, backend: "qt", kind: "postcondition-failed", physicalInputUsed: false, nativeDurationMs,
          error: "Ordnerdialog ist nach der Auswahl noch vorhanden; keine Wiederholung.", dialogTitle: EXPORT_FOLDER_TITLE,
          expectedPath: path, mutationAttempted: true, outcomeUnknown: true, resultingState: "unknown", retryable: false };
      }
      await delay(Math.min(50, Math.max(1, deadline - performance.now())), undefined, { signal });
    }
    return { ok: true, selected: path, sha256: null, dialogTitle: EXPORT_FOLDER_TITLE, mode: "select-folder", dialogClosed: true,
      verified: true, method: "qt-file-dialog", backend: "qt", physicalInputUsed: false, nativeDurationMs };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    const attempted = dispatched || entered && (!known || error.outcomeUnknown
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true));
    return { ok: false, backend: "qt", nativeDurationMs, kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Die native Ordnerauswahl konnte nicht bestätigt werden.",
      outcomeUnknown: attempted, reconciliationRequired: attempted, retryable: false, mutationAttempted: attempted,
      resultingState: attempted ? "unknown" : "unchanged", physicalInputUsed: false };
  }
}
