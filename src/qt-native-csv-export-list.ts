import type { WorkerResult } from "./api-contract.js";
import { SSE_DIALOG_BUTTONS } from "./operation-schema-primitives.js";
import { folderDescriptor, uiaControllerFailure } from "./native-uia-reader.js";
import { EXPORT_FOLDER_TITLE } from "./qt-native-export-folder.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { csvExportDescriptor, isCsvExportTitle, type Inventory } from "./qt-native-csv-export.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { auxiliaryWindowKind, isSystemOverlay, readProcessWindowInventory, type QtProcessWindow } from "./qt-native-projections.js";
import { receiptLinkDialogFingerprint } from "./qt-native-receipt-link-dialog.js";
import { readQtNativeSnapshot, type QtSnapshotNode } from "./qt-native-snapshot.js";

export const CSV_EXPORT_SUCCESS_TITLE = "Export erfolgreich durchgeführt!";
const normalized = (text: string) => text.replace(/[\s\u0085]+/gu, " ").trim();
const canonical = (name: string) => SSE_DIALOG_BUTTONS.find(button => button.toLowerCase() === name.toLowerCase());
const QT_READ = { recoveryPrompt: false, requiresCaseBinding: false, updatePrompt: false,
  qtReadOk: true, uiaReadOk: false, uiaError: null, msaaReadOk: false, msaaError: null };
const UNREAD = { buttons: [], texts: [], fingerprint: null, recoveryPrompt: false, requiresCaseBinding: false, updatePrompt: false,
  uiaReadOk: false, uiaError: null, msaaReadOk: false, msaaError: null };
const frame = ({ hwnd, pid, class: cls, x, y, w, h, minimized }: Omit<QtProcessWindow, "title">, title: string, kind: string) =>
  ({ hwnd, pid, cls, title, kind, x, y, w, h, minimiert: minimized });

/** The worker's four-part descriptor of the success notice, read from the Qt tree instead of UIA. */
function noticeDescriptor(window: QtProcessWindow, nodes: QtSnapshotNode[]) {
  const actions = nodes.filter(node => node.name && ["Button", "Pane"].includes(node.type) && canonical(node.name));
  if (!actions.length || nodes.some(node => node.type === "Window")) return undefined;
  const texts = [...new Set(nodes.filter(node => ["Text", "TreeItem"].includes(node.type) && node.name)
    .map(node => normalized(node.name)).filter(Boolean))];
  return { ...frame(window, window.title, "qt-dialog"),
    buttons: actions.map(node => ({ name: canonical(node.name)!, enabled: node.on, rid: node.rid, type: node.type,
      source: "qt-accessibility", path: null })),
    texts, fingerprint: receiptLinkDialogFingerprint(window.title, nodes), ...QT_READ };
}

/** Main window, the one export dialog, at most its success notice, tips and input indicators; nothing else. */
function exportScope(inventory: Inventory, client: QtNativeClient, bound: boolean, profile: ProductProfile) {
  const { windows, untitledWindows, visibleWindowCount, productWindowCount } = inventory, { pid, hwnd } = client.binding;
  const all = [...windows, ...untitledWindows];
  if (all.length !== visibleWindowCount || (!bound && productWindowCount !== visibleWindowCount)
    || new Set(all.map(window => window.hwnd)).size !== all.length || all.some(window => window.pid !== pid || window.hung)
    || untitledWindows.some(window => !isSystemOverlay(window)) || windows.some(window => window.title.length === 4095)) return undefined;
  const main = windows.filter(window => window.hwnd === hwnd);
  const exports = windows.filter(window => isCsvExportTitle(window.title));
  const notices = windows.filter(window => window.title === CSV_EXPORT_SUCCESS_TITLE);
  const folders = windows.filter(window => window.title === EXPORT_FOLDER_TITLE && window.class === "#32770");
  const dialogs = [...exports, ...notices, ...folders];
  if (main.length !== 1 || exports.length !== 1 || notices.length + folders.length > 1 || dialogs.includes(main[0]!)
    || dialogs.some(window => window.minimized || window.w <= 0 || window.h <= 0
      || (window !== folders[0] && !/^Qt\d+QWindow(?:Icon)?$/u.test(window.class)))
    || windows.some(window => window !== main[0] && !dialogs.includes(window)
      && auxiliaryWindowKind(window, profile) !== "steuer-tipps")) return undefined;
  return { main: main[0]!, exported: exports[0]!, notice: notices[0], folder: folders[0] };
}
const counted = (inventory: Inventory) => JSON.stringify([inventory.windows, inventory.untitledWindows, inventory.visibleWindowCount,
  inventory.productWindowCount]);
const same = (left: Inventory, right: Inventory) => counted(left) === counted(right);

/**
 * sse_dialog_list while the CSV export dialog is open, alone or under its
 * success notice. Both descriptors carry the fingerprints the worker forms, so
 * either backend accepts the following answer. The native folder requires a
 * separate, owner-bound UIA read inside the same two inventories.
 */
export async function tryQtNativeCsvExportDialogList(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  if (profile.status !== "supported" || profile.operationAccess !== "full" || Object.keys(args).some(key => key !== "pid")) return undefined;
  const started = performance.now();
  const left = () => {
    const value = Math.floor(budget - (performance.now() - started));
    if (value < 1) throw new QtNativeTransportError("Zeitbudget für die Dialogliste abgelaufen.", "native-timeout");
    return value;
  };
  let nativeDurationMs = 0;
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!({}, budget, signal);
    if (args.pid !== undefined && args.pid !== client.binding.pid) return undefined;
    const inventory = async () => {
      const read = await readProcessWindowInventory(client, left(), signal);
      nativeDurationMs += read.durationMs;
      return read;
    };
    const tree = async (window: QtProcessWindow) => {
      const snapshot = await readQtNativeSnapshot(client, { toolTitle: window.title, maxNodes: 1200 }, left(), signal);
      nativeDurationMs += snapshot.nativeDurationMs;
      return snapshot.hwnd === window.hwnd && !snapshot.stats.truncated ? snapshot : undefined;
    };
    const before = await inventory();
    const scope = exportScope(before, client, args.pid !== undefined, profile);
    if (!scope || (scope.folder && (!dependencies.nativeUia || client.binding.desktop))) return undefined;
    const exportTree = await tree(scope.exported);
    const exported = exportTree && csvExportDescriptor(scope.exported, exportTree.nodes);
    if (!exported) return undefined;
    let notice: ReturnType<typeof noticeDescriptor>;
    let folder;
    if (scope.folder && dependencies.nativeUia) {
      const start = performance.now();
      const raw = await dependencies.nativeUia(client.binding, scope.folder.hwnd, 0, left(), signal);
      nativeDurationMs += performance.now() - start;
      const refusal = uiaControllerFailure(raw);
      if (refusal) return refusal;
      const read = folderDescriptor.safeParse(raw);
      if (!read.success) return undefined;
      folder = { ...frame(scope.folder, scope.folder.title, "native-dialog"), ...UNREAD, ...read.data, uiaReadOk: true };
    } else if (scope.notice) {
      const noticeTree = await tree(scope.notice);
      if (!noticeTree?.windowEnabled || noticeTree.modalBlocked || noticeTree.activeModalHwnd !== scope.notice.hwnd
        || exportTree.activeModalHwnd !== scope.notice.hwnd) return undefined;
      notice = noticeDescriptor(scope.notice, noticeTree.nodes);
      if (!notice) return undefined;
    } else if (!exportTree.windowEnabled || exportTree.modalBlocked || exportTree.activeModalHwnd !== scope.exported.hwnd) return undefined;
    if (!same(before, await inventory())) return undefined;
    const described = new Map<number, Record<string, unknown>>([
      [scope.exported.hwnd, { ...frame(scope.exported, scope.exported.title, "qt-dialog"), buttons: exported.buttons,
        texts: exported.texts, fingerprint: exported.fingerprint, ...QT_READ }],
      ...(notice ? [[scope.notice!.hwnd, notice] as const] : []),
      ...(folder ? [[folder.hwnd, folder] as const] : []),
    ]);
    // Get-Windows lists by descending area and breaks ties by enumeration order.
    const listed = [...before.windows, ...before.untitledWindows.map(window => ({ ...window, title: "" }))]
      .sort((first, second) => second.w * second.h - first.w * first.h || first.order - second.order);
    const windows = listed.map(window => described.get(window.hwnd)
      ?? { ...frame(window, window.title, window === scope.main ? "main" : window.title ? "tips" : "shadow"), ...UNREAD });
    return { ok: true, count: windows.length, dialogs: windows.filter(window => window.kind === "qt-dialog" || window.kind === "native-dialog"), windows,
      backend: folder ? "qt-win32-uia" : "qt", nativeDurationMs, physicalInputUsed: false };
  } catch (error) {
    // A fresh worker may resolve an unreadable dialog, but must never
    // consume a controller refusal or an abandoned lease by trying again.
    if (error instanceof QtNativeTransportError && !signal?.aborted && !error.outcomeUnknown
      && !["busy", "worker-busy", "worker-isolation-lost", "aborted"].includes(error.kind)) return undefined;
    throw error;
  }
}
