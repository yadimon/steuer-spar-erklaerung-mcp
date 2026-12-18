import { existsSync, readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { SSE_DIALOG_BUTTONS } from "./operation-schema-primitives.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { MenuSession, requireMenu } from "./qt-native-menu-session.js";
import {
  findContainerNode, isSystemOverlay, readProcessWindowInventory, splitWindowScope, textSha256,
  TIPS_TITLE, WERTE_INFO_TITLE, type QtProcessWindow,
} from "./qt-native-projections.js";
import { readQtNativeSnapshot, type QtSnapshotNode } from "./qt-native-snapshot.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

export const CSV_EXPORT_LABEL = "Export für das Finanzamt (CSV-Dateien)";
export const CSV_EXPORT_BUTTON = "Klicken Sie hier, um Ihre Daten zu exportieren";
const CLOSE_BUTTON = "Schließen";
const OPEN_WAIT_MS = 3000;

/** The worker's PowerShell pattern -like 'Export für das Finanzamt (*.csv)*'. */
export const isCsvExportTitle = (title: string) => /^Export für das Finanzamt \(.*\.csv\).*$/isu.test(title);

/** PowerShell's [int] cast of a double rounds half to even. */
function psInt(value: number): number {
  const floor = Math.floor(value), fraction = value - floor;
  return fraction > 0.5 || (fraction === 0.5 && floor % 2 !== 0) ? floor + 1 : floor;
}
const normalized = (text: string) => text.replace(/[\s\u0085]+/gu, " ").trim();
const canonical = (name: string) => SSE_DIALOG_BUTTONS.find(button => button.toLowerCase() === name.toLowerCase());

export interface CsvExportButton {
  name: string; enabled: boolean; rid: null; type: "Button"; source: "qt-accessibility"; path: null;
  x: number; y: number; w: number; h: number;
}
export interface CsvExportDialog {
  hwnd: number; pid: number; cls: string; title: string; kind: "qt-dialog";
  buttons: CsvExportButton[]; texts: string[]; fingerprint: string;
}

export type Inventory = Awaited<ReturnType<typeof readProcessWindowInventory>>;
export const listed = (inventory: Inventory) => [...inventory.windows, ...inventory.untitledWindows];
/** Complete, own, responsive, and without popups: what a press may start from and a result may rest on. */
export const settled = (inventory: Inventory, pid: number) => listed(inventory).length === inventory.visibleWindowCount
  && listed(inventory).every(window => window.pid === pid && !window.hung && !/Popup|Shadow/iu.test(window.class))
  && inventory.untitledWindows.every(isSystemOverlay);

/**
 * Reproduces the worker's CSV-export descriptor: its two relative MSAA point
 * probes, read here as the Qt buttons under the same points. The worker binds
 * this dialog without texts, so the decision fingerprint is identical and its
 * dialog_answer accepts it. Anything else is no descriptor.
 */
export function csvExportDescriptor(window: QtProcessWindow, nodes: readonly QtSnapshotNode[]): CsvExportDialog | undefined {
  return csvExportProbe(window, nodes)?.dialog;
}

/** The descriptor and the two Qt buttons under the worker's probe points. */
export function csvExportProbe(window: QtProcessWindow, nodes: readonly QtSnapshotNode[]) {
  if (!isCsvExportTitle(window.title) || !/^Qt/u.test(window.class) || window.minimized
    || window.w <= 400 || window.w > 850 || window.h <= 250 || window.h > 650) return undefined;
  const hits: QtSnapshotNode[] = [];
  for (const [rx, ry] of [[0.30, 0.53], [0.90, 0.91]] as const) {
    const px = psInt(window.x + window.w * rx), py = psInt(window.y + window.h * ry);
    const at = nodes.filter(node => node.type === "Button" && node.w > 0 && node.h > 0
      && px >= node.x && py >= node.y && px < node.x + node.w && py < node.y + node.h);
    if (at.length !== 1 || !canonical(at[0]!.name)) return undefined;
    hits.push(at[0]!);
  }
  const names = hits.map(node => canonical(node.name)!);
  if (new Set(names).size !== 2 || !names.includes(CSV_EXPORT_BUTTON) || !names.includes(CLOSE_BUTTON)) return undefined;
  const buttons = hits.map((node, index): CsvExportButton => ({ name: names[index]!, enabled: node.on, rid: null,
    type: "Button", source: "qt-accessibility", path: null, x: node.x, y: node.y, w: node.w, h: node.h }));
  const decisions = buttons.map(button => `${button.name}=${button.enabled ? 1 : 0}`)
    .sort((left, right) => left.localeCompare(right, "de", { sensitivity: "accent" }));
  const dialog: CsvExportDialog = { hwnd: window.hwnd, pid: window.pid, cls: window.class, title: window.title, kind: "qt-dialog",
    buttons, texts: [], fingerprint: textSha256([normalized(window.title), decisions.join("|"), "", ""].join("\0")) };
  return { dialog, nodes: hits };
}

function existingCsvCount(dir: unknown): number {
  if (typeof dir !== "string" || !existsSync(dir)) return 0;
  return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile() && /\.csv$/iu.test(entry.name)).length;
}

/**
 * Datei > Export für das Finanzamt without physical input: the exact QAction
 * under the accessible popup row is posted once by the bridge. Any state the
 * worker would refuse or treat differently declines before the menu opens.
 */
export async function tryQtNativeCsvExport(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  if (profile.status !== "supported" || profile.operationAccess !== "full"
    || Object.keys(args).some(key => key !== "dir" && key !== "hwnd")) return undefined;
  const started = performance.now();
  let read: PageRead | undefined, session: MenuSession | undefined;
  let triggered = false, dialogShown = false;
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    if (!client.extensionsAvailable?.csvExport) return undefined;
    read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const context = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
    read.nativeDurationMs += context.nativeDurationMs;
    const { binding } = client;
    const windowsBefore = await readProcessWindowInventory(client, read.budget(), signal);
    read.nativeDurationMs += windowsBefore.durationMs;
    const others = windowsBefore.windows.filter(window => window.hwnd !== binding.hwnd);
    if (!windowsBefore.windows.some(window => window.hwnd === binding.hwnd && !window.minimized && !window.hung)
      || windowsBefore.windows.some(window => window.pid !== binding.pid || window.hung)
      || others.some(window => window.title !== TIPS_TITLE && window.title !== WERTE_INFO_TITLE)
      || windowsBefore.untitledWindows.some(window => !isSystemOverlay(window))) return undefined;
    const filesBefore = existingCsvCount(args.dir);
    session = new MenuSession(read, context.title, context.inputTick);
    let before;
    try { before = await session.observe(); }
    catch (error) {
      if (error instanceof QtNativeTransportError && !error.outcomeUnknown
        && (error.kind === "menu-unsupported" || error.kind === "UNSUPPORTED_OPERATION")) return undefined;
      throw error;
    }
    const menus = before.menus.filter(menu => menu.name === "Datei");
    if (!before.foregroundReady || before.popupCount || menus.length !== 1 || !menus[0]!.on) return undefined;
    const { own } = splitWindowScope((await read.snapshot()).nodes);
    const dirty = findContainerNode(own, ".MainToolBar.tb_sichern", "Button")?.on;
    if (typeof dirty !== "boolean") return undefined;
    // Decline while nothing is open: opening, triggering and the dialog wait share one budget.
    if (read.budget() <= OPEN_WAIT_MS + 2500) return undefined;
    const menu = menus[0]!;
    const { after, entries } = await session.entries(menu, false);
    session.cleanupRequired = true;
    const matches = entries.filter(entry => entry.name === CSV_EXPORT_LABEL);
    if (matches.length !== 1 || !matches[0]!.on || !matches[0]!.commandId) {
      const closed = await session.close(menu, after);
      session.cleanupRequired = closed.popupCount !== 0;
      requireMenu(matches.length, "not-found", `Menueeintrag '${CSV_EXPORT_LABEL}' nicht gefunden.`);
      requireMenu(matches.length === 1, "ambiguous", "CSV-Exporteintrag ist nicht eindeutig. Nichts angeklickt.");
      requireMenu(false, "precondition-failed", "CSV-Exporteintrag ist nicht eindeutig identifiziert und aktiv.");
    }
    triggered = true;
    await session.trigger(menu, after, matches[0]!, dirty);
    // The posted command opens an application-modal dialog, so the menu state
    // can no longer be read. The complete inventory proves the popup closed.
    const until = performance.now() + OPEN_WAIT_MS;
    let popupClosed = false;
    let dialog: CsvExportDialog | undefined;
    let window: QtProcessWindow | undefined;
    // The posted command builds the dialog on the GUI thread; read only, until it is complete.
    for (;;) {
      const inventory = await readProcessWindowInventory(client, read.budget(), signal);
      read.nativeDurationMs += inventory.durationMs;
      const listed = [...inventory.windows, ...inventory.untitledWindows];
      popupClosed = listed.length === inventory.visibleWindowCount && listed.every(entry => !/Popup|Shadow/iu.test(entry.class));
      const exports = inventory.windows.filter(candidate => isCsvExportTitle(candidate.title));
      requireMenu(exports.length <= 1, "ambiguous", "Exporteintrag fuehrte nicht zu genau einem CSV-Exportdialog.");
      window = exports[0];
      if (popupClosed && window && window.pid === binding.pid && window.hwnd !== binding.hwnd) {
        try {
          const snapshot = await readQtNativeSnapshot(client, { toolTitle: window.title, maxNodes: 1200 }, read.budget(), signal);
          read.nativeDurationMs += snapshot.nativeDurationMs;
          if (snapshot.hwnd === window.hwnd && snapshot.windowEnabled && !snapshot.stats.truncated)
            dialog = csvExportDescriptor(window, snapshot.nodes);
        } catch (error) {
          if (!(error instanceof QtNativeTransportError) || error.outcomeUnknown) throw error;
        }
        if (dialog) break;
      }
      if (performance.now() >= until) break;
      await delay(Math.min(40, Math.max(1, until - performance.now())), undefined, { signal });
    }
    session.cleanupRequired = !popupClosed;
    if (!dialog) {
      dialogShown = !!window && popupClosed;
      throw new QtNativeTransportError(window
        ? "CSV-Exportfenster wurde geoeffnet, ist aber nicht sicher als fingerprintgebundener Dialog lesbar."
        : "Exporteintrag fuehrte nicht zu genau einem CSV-Exportdialog.", window ? "dialog-unreadable" : "postcondition-failed", !window);
    }
    return { ok: true, ausgeloest: CSV_EXPORT_LABEL, invokeReportedError: null, dialog, offeneDialoge: 1, dateienVorher: filesBefore,
      hinweis: "Der Exportdialog ist direkt fingerprintgebunden zurueckgegeben. Dessen Export-Schalter bewusst mit sse_dialog_answer "
        + "beantworten; den danach gemeldeten Ordnerdialog separat behandeln.",
      method: "qt-action-trigger", physicalInputUsed: false, backend: "qt", nativeDurationMs: read.nativeDurationMs };
  } catch (error) {
    // Opening the popup is already a dispatched change; only a proven close or
    // the shown export dialog makes the resulting state known again.
    const known = error instanceof QtNativeTransportError;
    const attempted = read?.actionStarted === true
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    const unknown = !dialogShown && ((known && error.outcomeUnknown) || triggered || session?.cleanupRequired === true);
    return { ok: false, backend: "qt", nativeDurationMs: read?.nativeDurationMs ?? 0,
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Der native CSV-Export konnte nicht bestätigt werden.",
      outcomeUnknown: unknown, reconciliationRequired: unknown, retryable: false,
      ...((unknown || dialogShown) && { cleanupRequired: true }),
      ...(attempted || !unknown ? { mutationStarted: attempted, mutationAttempted: attempted } : {}),
      resultingState: unknown ? "unknown" : dialogShown ? "dialog-open" : "unchanged" };
  }
}
