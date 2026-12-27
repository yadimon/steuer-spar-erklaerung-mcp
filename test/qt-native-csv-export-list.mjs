import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadProductProfile } from "../dist/product-profiles.js";
import { compareUiaSnapshots } from "../dist/native-uia-reader.js";
import { parseApiOperationResult } from "../dist/result-contract.js";
import { QtNativeTransportError } from "../dist/qt-native-client.js";
import { CSV_EXPORT_BUTTON } from "../dist/qt-native-csv-export.js";
import { CSV_EXPORT_SUCCESS_TITLE, tryQtNativeCsvExportDialogList } from "../dist/qt-native-csv-export-list.js";

const profile = loadProductProfile("2025");
const binding = { pid: 7, hwnd: 42 };
const TITLE = "Export für das Finanzamt (*.csv) ";
// The worker's descriptor of this exact dialog, observed live; Qt must reproduce it.
const EXPORT_FINGERPRINT = "81798657DAC3C6CB0941F4663B086B54BFC2511F9D77E0C0A0F7EFD5A0BC5D08";
const SUCCESS_TEXT = "Die Dateien finden Sie im Verzeichnis: X:\\export";
const SUCCESS_FINGERPRINT = createHash("sha256")
  .update([CSV_EXPORT_SUCCESS_TITLE, "OK=1", "", SUCCESS_TEXT].join("\0")).digest("hex").toUpperCase();
const main = { ...binding, title: "SteuerSparErklärung 2025", class: "Qt692QWindowIcon",
  x: 0, y: 0, w: 1200, h: 800, order: 3, minimized: false, hung: false };
const exportWindow = { pid: binding.pid, hwnd: 91, title: TITLE, class: "Qt692QWindow",
  x: 1515, y: 792, w: 810, h: 540, order: 1, minimized: false, hung: false };
const success = { ...exportWindow, hwnd: 93, title: CSV_EXPORT_SUCCESS_TITLE, class: "Qt692QWindowIcon", x: 1700, y: 900, w: 400, h: 160, order: 0 };
const tips = { ...exportWindow, hwnd: 92, title: "Steuer-Spar-Tipps", x: 10, y: 10, w: 480, h: 330, order: 2 };
const overlay = { pid: binding.pid, hwnd: 95, class: "UAC_InputIndicatorOverlayWnd", x: 5, y: 5, w: 70, h: 70, order: 4, minimized: false, hung: false };
const node = (i, type, name, rid, x, y, w, h, extra = {}) => ({ i, p: -1, d: 0, type, name, aid: `dialog.n${i}`, rid,
  x, y, w, h, on: true, val: null, checked: null, selected: null, ro: null, scroll: null, ...extra });
const exportNodes = [
  node(0, "Button", "", "42.91.4.1", 2279, 802, 36, 36),
  node(1, "Hyperlink", CSV_EXPORT_BUTTON, "42.91.4.2", 1528, 1050, 463, 56),
  node(2, "Button", CSV_EXPORT_BUTTON, "42.91.4.3", 1528, 1050, 463, 56),
  node(3, "Button", "Schließen", "42.91.4.4", 2189, 1266, 118, 48),
];
const successNodes = [
  node(0, "Text", SUCCESS_TEXT, "42.93.4.1", 1720, 930, 300, 20),
  node(1, "Button", "OK", "42.93.4.2", 1950, 1010, 80, 30),
];
const page = (nodes, hwnd, activeModalHwnd = hwnd, extra = {}) => ({ scope: "qt-accessibility-content", hwnd, activeModalHwnd,
  windowEnabled: activeModalHwnd === hwnd, modalBlocked: activeModalHwnd !== hwnd, windowRect: { x: 0, y: 0, w: 100, h: 100 },
  nodes, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 }, ...extra });
const inventory = (listed, untitled = [], foreign = 0) => ({ windows: listed, untitledWindows: untitled,
  visibleWindowCount: listed.length + untitled.length, productWindowCount: listed.length + untitled.length + foreign });
const alone = { [TITLE]: page(exportNodes, exportWindow.hwnd) };
const underNotice = { [TITLE]: page(exportNodes, exportWindow.hwnd, success.hwnd), [CSV_EXPORT_SUCCESS_TITLE]: page(successNodes, success.hwnd) };

async function trial({ args = { pid: binding.pid }, before = inventory([exportWindow, main]), after = before, pages = alone,
  desktop = "Synthetic", nativeUia } = {}) {
  const calls = [];
  const inventories = [before, after];
  const client = {
    binding: { ...binding, desktop },
    async request(op, input) {
      calls.push(op);
      const read = { window_inventory: () => inventories.shift(), accessibility_snapshot: () => pages[input.toolTitle] }[op]();
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, ...read }, durationMs: 1 };
    },
    async requestAcknowledged(op) { throw new Error(`A list must not write: ${op}`); },
  };
  const result = await tryQtNativeCsvExportDialogList(args, { qtNativeClient: client, nativeUia }, 8000, undefined, profile);
  return { calls, result };
}
const unread = { buttons: [], texts: [], fingerprint: null, recoveryPrompt: false, requiresCaseBinding: false, updatePrompt: false,
  uiaReadOk: false, uiaError: null, msaaReadOk: false, msaaError: null };
const qtRead = { recoveryPrompt: false, requiresCaseBinding: false, updatePrompt: false,
  qtReadOk: true, uiaReadOk: false, uiaError: null, msaaReadOk: false, msaaError: null };
const exportDescriptor = { hwnd: 91, pid: 7, cls: "Qt692QWindow", title: TITLE, kind: "qt-dialog", x: 1515, y: 792, w: 810, h: 540, minimiert: false,
  buttons: [
    { name: CSV_EXPORT_BUTTON, enabled: true, rid: null, type: "Button", source: "qt-accessibility", path: null, x: 1528, y: 1050, w: 463, h: 56 },
    { name: "Schließen", enabled: true, rid: null, type: "Button", source: "qt-accessibility", path: null, x: 2189, y: 1266, w: 118, h: 48 },
  ], texts: [], fingerprint: EXPORT_FINGERPRINT, ...qtRead };

// The open export dialog is described with the worker's fingerprint; windows come largest first as the worker lists them.
{
  const { calls, result } = await trial({ before: inventory([exportWindow, tips, main], [overlay]) });
  assert.deepEqual(calls, ["window_inventory", "accessibility_snapshot", "window_inventory"]);
  assert.deepEqual([result.ok, result.backend, result.count, result.physicalInputUsed], [true, "qt", 4, false]);
  assert.deepEqual(result.windows.map(window => [window.hwnd, window.kind]), [[42, "main"], [91, "qt-dialog"], [92, "tips"], [95, "shadow"]]);
  assert.deepEqual(result.dialogs, [exportDescriptor]);
  assert.deepEqual(result.windows[0], { hwnd: 42, pid: 7, cls: "Qt692QWindowIcon", title: main.title, kind: "main",
    x: 0, y: 0, w: 1200, h: 800, minimiert: false, ...unread });
  assert.deepEqual(result.windows[3], { hwnd: 95, pid: 7, cls: overlay.class, title: "", kind: "shadow", x: 5, y: 5, w: 70, h: 70, minimiert: false, ...unread });
}

// Under its success notice the blocked export dialog stays described; the notice carries the worker's four-part fingerprint.
{
  const { calls, result } = await trial({ args: {}, before: inventory([success, exportWindow, main]), pages: underNotice });
  assert.deepEqual(calls, ["window_inventory", "accessibility_snapshot", "accessibility_snapshot", "window_inventory"]);
  assert.deepEqual(result.dialogs, [exportDescriptor, { hwnd: 93, pid: 7, cls: "Qt692QWindowIcon", title: CSV_EXPORT_SUCCESS_TITLE, kind: "qt-dialog",
    x: 1700, y: 900, w: 400, h: 160, minimiert: false,
    buttons: [{ name: "OK", enabled: true, rid: "42.93.4.2", type: "Button", source: "qt-accessibility", path: null }],
    texts: [SUCCESS_TEXT], fingerprint: SUCCESS_FINGERPRINT, ...qtRead }]);
  assert.equal(result.count, 3);
}

const folder = { ...exportWindow, hwnd: 96, title: "Ausgabe-Verzeichnis wählen", class: "#32770", order: 0 };
{
  const descriptor = { fingerprint: "A".repeat(64), texts: ["Ziel"],
    buttons: [{ name: "Abbrechen", enabled: true, rid: "42.3", type: "Button", source: "uia", path: null }] };
  const open = { desktop: "", before: inventory([folder, exportWindow, main]), pages: { [TITLE]: page(exportNodes, exportWindow.hwnd, 0) },
    nativeUia: async (target, handle, count, budget) => {
      assert.deepEqual([target.pid, target.hwnd, handle, count], [binding.pid, binding.hwnd, folder.hwnd, 0]);
      assert(budget > 0 && budget <= 8000);
      return descriptor;
    } };
  const { calls, result } = await trial(open);
  assert.deepEqual(calls, ["window_inventory", "accessibility_snapshot", "window_inventory"]);
  assert.deepEqual([result.backend, result.physicalInputUsed, result.dialogs.length], ["qt-win32-uia", false, 2]);
  assert.deepEqual(result.dialogs.find(dialog => dialog.hwnd === folder.hwnd),
    { ...unread, ...descriptor, hwnd: 96, pid: 7, cls: "#32770", title: folder.title, kind: "native-dialog",
      x: 1515, y: 792, w: 810, h: 540, minimiert: false, uiaReadOk: true });
  assert.deepEqual(result.dialogs.find(dialog => dialog.hwnd === exportWindow.hwnd), exportDescriptor);
  for (const [reason, kind] of [
    ["session-controller-busy", "busy"], ["controller-lock-abandoned", "worker-isolation-lost"],
    ["controller-lock-unavailable", "worker-isolation-lost"], ["controller-lock-thread-changed", "worker-isolation-lost"],
    ["controller-lock-release-failed", "worker-isolation-lost"], ["controller-lock-dispose-failed", "worker-isolation-lost"],
  ]) {
    const nativeUia = async () => ({ controllerError: reason });
    const denied = await trial({ ...open, nativeUia });
    assert.deepEqual(denied.calls, ["window_inventory", "accessibility_snapshot"]);
    const refusal = parseApiOperationResult("dialog_list", denied.result);
    assert.deepEqual([refusal.ok, refusal.kind, refusal.reason], [false, kind, reason]);
    const compared = await compareUiaSnapshots({ hwnd: binding.hwnd }, { qtNativeClient: { binding }, nativeUia }, 3000);
    assert.deepEqual(parseApiOperationResult("snapshot_compare", compared), refusal);
  }
  await assert.rejects(trial({ ...open, nativeUia: async () => ({ controllerError: "unknown" }) }), { kind: "worker-isolation-lost" });
  for (const kind of ["busy", "worker-busy", "worker-isolation-lost", "aborted"]) {
    const refusal = new QtNativeTransportError("Reader refused", kind);
    await assert.rejects(trial({ ...open, nativeUia: async () => { throw refusal; } }), error => error === refusal);
  }
  const uncertain = new QtNativeTransportError("Controller lost", "native-transport", true);
  await assert.rejects(trial({ ...open, nativeUia: async () => { throw uncertain; } }), error => error === uncertain);
  for (const change of [
    { desktop: "Synthetic" }, { after: inventory([exportWindow, main]) },
    { after: inventory([{ ...folder, hwnd: 97 }, exportWindow, main]) },
    { nativeUia: async () => ({ ...descriptor, fingerprint: "short" }) },
    { nativeUia: async () => ({ ...descriptor, raw: "unexpected" }) },
    { nativeUia: async () => ({ ...descriptor, buttons: [] }) },
  ]) assert.equal((await trial({ ...open, ...change })).result, undefined);
}

// An unsupported or changing window set cannot supply a native answer.
for (const [options, expected] of [
  [{ args: { pid: 7, hwnd: 91 } }, []],
  [{ args: { pid: 8 } }, []],
  [{ args: {}, before: inventory([exportWindow, main], [], 1) }, ["window_inventory"]],
  [{ before: inventory([folder, exportWindow, main]) }, ["window_inventory"]],
  [{ before: inventory([main]) }, ["window_inventory"]],
  [{ before: inventory([exportWindow, { ...exportWindow, hwnd: 94 }, main]) }, ["window_inventory"]],
  [{ before: inventory([exportWindow, { ...tips, title: "BelegManager" }, main]) }, ["window_inventory"]],
  [{ before: inventory([{ ...exportWindow, hung: true }, main]) }, ["window_inventory"]],
  [{ before: inventory([exportWindow, main], [{ ...overlay, w: 300 }]) }, ["window_inventory"]],
  [{ before: { ...inventory([exportWindow, main]), visibleWindowCount: 3, productWindowCount: 3 } }, ["window_inventory"]],
  [{ pages: { [TITLE]: page(exportNodes, exportWindow.hwnd, 0) } }, ["window_inventory", "accessibility_snapshot"]],
  [{ pages: { [TITLE]: page(exportNodes, 97) } }, ["window_inventory", "accessibility_snapshot"]],
  [{ pages: { [TITLE]: page(exportNodes.slice(0, 3), exportWindow.hwnd) } }, ["window_inventory", "accessibility_snapshot"]],
  [{ pages: { [TITLE]: { ...alone[TITLE], stats: { ...alone[TITLE].stats, truncated: true } } } }, ["window_inventory", "accessibility_snapshot"]],
  [{ before: inventory([success, exportWindow, main]),
    pages: { ...underNotice, [CSV_EXPORT_SUCCESS_TITLE]: page(successNodes.slice(0, 1), success.hwnd) } },
    ["window_inventory", "accessibility_snapshot", "accessibility_snapshot"]],
  [{ before: inventory([success, exportWindow, main]),
    pages: { ...underNotice, [CSV_EXPORT_SUCCESS_TITLE]: page(successNodes, success.hwnd, 98) } },
    ["window_inventory", "accessibility_snapshot", "accessibility_snapshot"]],
  // The export dialog itself must name the notice as the active modal window.
  [{ before: inventory([success, exportWindow, main]), pages: { ...underNotice, [TITLE]: page(exportNodes, exportWindow.hwnd, 98) } },
    ["window_inventory", "accessibility_snapshot", "accessibility_snapshot"]],
  [{ after: inventory([success, exportWindow, main]) }, ["window_inventory", "accessibility_snapshot", "window_inventory"]],
  // A further product window that appears during the read changes what the list would have to explain.
  [{ after: inventory([exportWindow, main], [], 1) }, ["window_inventory", "accessibility_snapshot", "window_inventory"]],
]) {
  const { calls, result } = await trial(options);
  assert.equal(result, undefined);
  assert.deepEqual(calls, expected);
}

// A failed native read is no answer either; the worker reads afresh.
{
  const client = { binding, async request() { throw new QtNativeTransportError("Pipe closed.", "native-transport"); } };
  assert.equal(await tryQtNativeCsvExportDialogList({}, { qtNativeClient: client }, 8000, undefined, profile), undefined);
}

console.log("Qt-CSV-Exportdialogliste mit Erfolgsmeldung, nativem Ordnerdialog und stabiler Fensterbindung");
