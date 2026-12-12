import type { WorkerResult } from "./api-contract.js";
import { SSE_DIALOG_BUTTONS } from "./operation-schema-primitives.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { warningTransaction, type WarningMode } from "./qt-native-dialog-proof.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { readMainWindowBinding } from "./qt-native-owned-windows.js";
import { auxiliaryWindowKind, isSystemOverlay, psEquals, type QtProcessWindow } from "./qt-native-projections.js";
import { receiptLinkDialogFingerprint } from "./qt-native-receipt-link-dialog.js";
import { readQtNativeSnapshot, type QtSnapshotNode } from "./qt-native-snapshot.js";

const warningTitle = (title: string) => /^Die Prüfung hat ergeben/iu.test(title);
const normalized = (text: string) => text.replace(/[\s\u0085]+/gu, " ").trim();

function warningContent(dialog: QtProcessWindow, nodes: QtSnapshotNode[]) {
  const warnings = [...new Set(nodes.filter(node => node.type === "TreeItem").map(node => normalized(node.name)).filter(Boolean))];
  const actions = new Set<string>();
  for (const node of nodes) {
    if (!node.on || (node.type !== "Button" && node.type !== "Pane")) continue;
    const name = SSE_DIALOG_BUTTONS.find(label => psEquals(label, node.name));
    if (name) actions.add(name);
  }
  if (!warnings.length || !actions.size || nodes.some(node => node.type === "Window"))
    throw new QtNativeTransportError("Die Warnungstitel oder Aktionen sind nicht eindeutig lesbar.", "dialog-unreadable");
  return {
    ok: true, active: true, hwnd: dialog.hwnd, pid: dialog.pid, title: dialog.title,
    fingerprint: receiptLinkDialogFingerprint(dialog.title, nodes), warnings, actions: [...actions],
    leseweg: "qt-title-actions", ocrVerwendet: false, ocrOk: null, sprache: null, zeilen: 0,
    text: "", bodyFingerprint: null, ocrFehler: null, bildBase64: null,
    qtReadOk: true, uiaReadOk: false, uiaError: null, msaaReadOk: false, msaaError: null,
    hinweis: "Nur strukturierte Warnungstitel und Aktionen gelesen; OCR wurde auf Wunsch uebersprungen.",
  };
}

/**
 * An explicit handle can denote the case window or the warning itself.
 * The bridge binds only a main window. Select the unique session first, then
 * resolve the requested handle within its own process. The optional OCR and
 * UIA provider calls run outside the GUI thread in the verified broker.
 */
export async function tryQtNativeWarning(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile, mode: WarningMode = "read",
): Promise<WorkerResult | undefined> {
  const started = performance.now();
  let client: QtNativeClient | undefined;
  let read: PageRead | undefined;
  try {
    if (signal?.aborted || budget < 1) throw new QtNativeTransportError("Zeitbudget für Warnfenster abgelaufen.", "native-timeout");
    client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!({}, budget, signal);
    read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const bound = await readMainWindowBinding(client, read.budget, signal);
    if (bound.failure) return bound.failure.kind === "minimized" ? undefined : bound.failure;
    const { main, inventory } = bound.binding;
    if (args.pid !== undefined && args.pid !== main.pid) return undefined;
    read.nativeDurationMs += inventory.durationMs;
    read.budget();
    const { windows, untitledWindows, visibleWindowCount, productWindowCount } = inventory;
    const all = [...windows, ...untitledWindows];
    if (all.some(window => window.pid !== main.pid) || new Set(all.map(window => window.hwnd)).size !== all.length)
      throw new QtNativeTransportError("Die Fensterliste gehört nicht eindeutig zum gebundenen Prozess.", "native-contract");
    // The DLL counts shadows but omits their titles. A process-local inventory
    // also cannot prove absence in another product process for an unbound call.
    if (visibleWindowCount !== all.length || untitledWindows.some(window => !isSystemOverlay(window))
      || (args.hwnd === undefined && productWindowCount !== visibleWindowCount)
      || windows.some(window => window.hung || window.title.length === 4095)) return undefined;
    const candidates = windows.filter(window => warningTitle(window.title));
    const specific = args.hwnd !== undefined && args.hwnd !== main.hwnd;
    const matches = specific ? candidates.filter(window => window.hwnd === args.hwnd) : candidates;
    if (specific && !matches.length) return undefined;
    if (matches.length > 1 && mode === "list") return undefined;
    if (matches.length > 1) throw new QtNativeTransportError("Warnfenster ist nicht eindeutig.", "ambiguous");
    const dialog = matches[0];
    if (mode !== "read" && (!dialog || (mode === "answer" && args.hwnd !== dialog.hwnd))) return undefined;
    const broker = mode !== "read" || args.ocr !== false;
    if (dialog && broker && (inventory.warningProtocol !== 1 || windows.length !== 2 || productWindowCount !== visibleWindowCount
      || !/^Qt692QWindow(?:Icon)?$/u.test(dialog.class) || !dialog.title.startsWith("Die Prüfung hat ergeben")
      || (mode === "answer" && !["Die Prüfung hat ergeben ...", "Die Prüfung hat ergeben...", "Die Prüfung hat ergeben …"].includes(dialog.title)))) return undefined;
    if (dialog && (dialog.hwnd === main.hwnd || dialog.minimized || !dialog.w || !dialog.h
      || !/^Qt\d+QWindow(?:Icon)?$/u.test(dialog.class) || candidates.some(w => w !== dialog && w.title === dialog.title))) return undefined;
    if (!dialog && windows.some(w => w !== main && !auxiliaryWindowKind(w, profile))) return undefined;

    // Read the exact modal root, or check the main root and Qt's modal state
    // without collecting field values when the inventory found no warning.
    const snapshot = await readQtNativeSnapshot(client, dialog
      ? { toolTitle: dialog.title, maxNodes: 1200, withValues: false }
      : { hwnd: main.hwnd, aidSuffixes: [".MainToolBar"], withValues: false }, read.budget(), signal);
    read.nativeDurationMs += snapshot.nativeDurationMs;
    read.budget();
    const target = dialog ?? main;
    if (snapshot.hwnd !== target.hwnd || snapshot.root?.name !== target.title)
      throw new QtNativeTransportError("Das Fenster hat sich während der Prüfung geändert.", "stale-window");
    if (snapshot.stats.truncated || !snapshot.windowEnabled || snapshot.modalBlocked
      || (snapshot.activeModalHwnd !== 0 && (!dialog || snapshot.activeModalHwnd !== dialog.hwnd)))
      throw new QtNativeTransportError("Der gebundene Fensterzustand ist unvollständig oder blockiert.", "dialog-unreadable");
    if (dialog && broker) {
      if (snapshot.activeModalHwnd !== dialog.hwnd) return undefined;
      const content = warningContent(dialog, snapshot.nodes);
      const result = await warningTransaction(read, mode, args, bound.binding, dialog, snapshot.nodes, content);
      return { ...result, backend: "qt", nativeDurationMs: read.nativeDurationMs, physicalInputUsed: false };
    }
    const content = dialog ? warningContent(dialog, snapshot.nodes) : {
      ok: true, active: false, warnings: [], actions: [], text: "", bildBase64: null,
      hinweis: 'Kein offenes Fenster "Die Pruefung hat ergeben ..." gefunden.',
    };
    return { ...content, backend: "qt", nativeDurationMs: read.nativeDurationMs, physicalInputUsed: false };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    if (!client && known && !signal?.aborted && !error.outcomeUnknown && ["no-window", "ambiguous"].includes(error.kind)) return undefined;
    const dispatched = !!read?.actionStarted || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    return {
      ok: false, backend: "qt", nativeDurationMs: read?.nativeDurationMs ?? 0,
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Das native Warnfenster konnte nicht sicher gelesen werden.",
      outcomeUnknown: dispatched || (known && error.outcomeUnknown), retryable: false,
      ...(dispatched || !known || !error.outcomeUnknown ? { mutationAttempted: dispatched } : {}),
      ...(dispatched ? { mutationStarted: true, resultingState: "unknown", newDialogsComplete: false } : {}),
    };
  }
}
