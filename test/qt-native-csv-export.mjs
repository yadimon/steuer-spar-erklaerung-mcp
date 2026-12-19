import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { loadProductProfile } from "../dist/product-profiles.js";
import { CSV_EXPORT_BUTTON, CSV_EXPORT_LABEL, csvExportDescriptor, tryQtNativeCsvExport } from "../dist/qt-native-csv-export.js";

const profile = loadProductProfile("2025");
const binding = { pid: 7, hwnd: 42 };
const TITLE = "Export für das Finanzamt (*.csv) ";
// The worker's descriptor of this exact dialog, observed live; Qt must reproduce it.
const WORKER_FINGERPRINT = "81798657DAC3C6CB0941F4663B086B54BFC2511F9D77E0C0A0F7EFD5A0BC5D08";
const main = { ...binding, title: "SteuerSparErklärung 2025", class: "Qt692QWindowIcon",
  x: 0, y: 0, w: 1200, h: 800, order: 0, minimized: false, hung: false };
const exportWindow = { pid: binding.pid, hwnd: 91, title: TITLE, class: "Qt692QWindow",
  x: 1515, y: 792, w: 810, h: 540, order: 1, minimized: false, hung: false };
const tips = { ...exportWindow, hwnd: 92, title: "Steuer-Spar-Tipps", x: 10, y: 10, w: 480, h: 330, order: 2 };
const popup = { pid: binding.pid, hwnd: 77, class: "Qt692QWindowPopupSaveBits",
  x: 0, y: 30, w: 300, h: 500, order: 3, minimized: false, hung: false };
const datei = { name: "Datei", rid: "42.42.4.10", on: true, x: 10, barId: 1, actionId: 2, menuId: 3 };
const entry = { name: CSV_EXPORT_LABEL, rid: "42.77.4.12", on: true, commandId: 4 };
const other = { name: "Drucken... Strg+P", rid: "42.77.4.13", on: true };
const closed = { foregroundReady: true, menuProtocol: 1, menus: [datei], activeRid: "", popupCount: 0, popupHwnd: 0 };
const opened = { ...closed, activeRid: datei.rid, popupCount: 1, popupHwnd: popup.hwnd };
const node = (i, type, name, rid, x, y, w, h, extra = {}) => ({ i, p: -1, d: 0, type, name, aid: `dialog.n${i}`, rid,
  x, y, w, h, on: true, val: null, checked: null, selected: null, ro: null, scroll: null, ...extra });
const save = node(0, "Button", "Speichern", "42.42.4.1", 30, 40, 45, 30, { aid: "main.MainToolBar.tb_sichern", on: false });
const dialogNodes = [
  node(0, "Button", "", "42.91.4.1", 2279, 802, 36, 36),
  node(1, "Hyperlink", CSV_EXPORT_BUTTON, "42.91.4.2", 1528, 1050, 463, 56),
  node(2, "Button", CSV_EXPORT_BUTTON, "42.91.4.3", 1528, 1050, 463, 56),
  node(3, "Button", "Schließen", "42.91.4.4", 2189, 1266, 118, 48),
];
const page = (nodes, hwnd = main.hwnd) => ({ scope: "qt-accessibility-content", hwnd, windowEnabled: true, modalBlocked: false,
  windowRect: { x: 0, y: 0, w: 100, h: 100 }, nodes, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } });
const inventory = (listed, untitled = []) => ({ windows: [main, ...listed], untitledWindows: untitled,
  visibleWindowCount: 1 + listed.length + untitled.length, productWindowCount: 1 + listed.length + untitled.length });

async function trial({ before = [], states = [closed, { ...opened, entries: [other, entry] }], after = [inventory([exportWindow])],
  dialog = [page(dialogNodes, exportWindow.hwnd)], extensions = { menuTrigger: true, csvExport: true }, args = {}, budget = 8000 } = {}) {
  const calls = [], writes = [];
  const reads = { window_inventory: [inventory(before), ...after], menu_state: [...states], accessibility_snapshot: [page([save]), ...dialog] };
  const client = {
    binding: { ...binding, desktop: "Synthetic" }, extensionsAvailable: extensions,
    async request(op, input) {
      calls.push(op);
      if (op === "accessibility_snapshot" && input.toolTitle) assert.equal(input.toolTitle, TITLE);
      const data = op === "window_context" ? { boundMain: true, unique: true, windows: [binding],
        title: main.title, inputTick: 21, exactLaunchCase: false, windowCaseMatch: null } : reads[op].shift();
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, ...data }, durationMs: 1 };
    },
    async requestAcknowledged(op, input) {
      calls.push(op); writes.push({ op, input });
      return { receiptAcknowledged: true, durationMs: 1, result: { ok: true, controllerBound: true, mutationAttempted: true,
        menuProtocol: 1, action: op, menuId: datei.menuId, rid: datei.rid, ...(op === "menu_trigger" && { entry, deferred: true }) } };
    },
  };
  const result = await tryQtNativeCsvExport(args, { qtNativeClient: client }, budget, undefined, profile);
  return { calls, writes, result };
}

const dispatch = ["window_context", "window_inventory", "menu_state", "accessibility_snapshot", "menu_open", "menu_state", "menu_trigger"];

// The exact QAction is posted once; the popup's closure and the dialog come from the complete inventory.
{
  const dir = mkdtempSync(join(tmpdir(), "sse-csv-"));
  writeFileSync(join(dir, "a.csv"), "x"); writeFileSync(join(dir, "b.txt"), "x");
  try {
    const { calls, writes, result } = await trial({ before: [tips], after: [inventory([tips], [popup]), inventory([tips, exportWindow]), inventory([tips, exportWindow])],
      dialog: [page(dialogNodes.slice(0, 2), exportWindow.hwnd), page(dialogNodes, exportWindow.hwnd)], args: { dir } });
    assert.deepEqual(calls, [...dispatch, "window_inventory", "window_inventory", "accessibility_snapshot",
      "window_inventory", "accessibility_snapshot"]);
    assert.deepEqual(writes.map(write => write.op), ["menu_open", "menu_trigger"]);
    assert.deepEqual(writes[1].input.entry, entry);
    assert.equal(writes[1].input.expectedDirty, false);
    assert.equal(result.ok, true);
    assert.equal(result.dialog.fingerprint, WORKER_FINGERPRINT);
    assert.deepEqual(result.dialog.buttons.map(button => [button.name, button.enabled, button.x, button.y, button.w, button.h]),
      [[CSV_EXPORT_BUTTON, true, 1528, 1050, 463, 56], ["Schließen", true, 2189, 1266, 118, 48]]);
    assert.deepEqual([result.dialog.hwnd, result.dialog.kind, result.dialog.texts, result.offeneDialoge, result.dateienVorher],
      [exportWindow.hwnd, "qt-dialog", [], 1, 1]);
    assert.deepEqual([result.method, result.physicalInputUsed, result.backend], ["qt-action-trigger", false, "qt"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
assert.equal(createHash("sha256").update(["Export für das Finanzamt (*.csv)", `${CSV_EXPORT_BUTTON}=1|Schließen=1`, "", ""].join("\0"))
  .digest("hex").toUpperCase(), WORKER_FINGERPRINT);

// Every state the worker treats differently stays with it before any popup opens.
for (const [options, expected] of [
  [{ extensions: { menuTrigger: true, csvExport: false } }, []],
  [{ args: { dir: "x", pid: 7 } }, []],
  [{ before: [exportWindow] }, ["window_context", "window_inventory"]],
  [{ before: [{ ...tips, title: "BelegManager" }] }, ["window_context", "window_inventory"]],
  [{ before: [], states: [{ ...closed, foregroundReady: false }] }, ["window_context", "window_inventory", "menu_state"]],
  [{ states: [{ ...closed, menus: [{ ...datei, on: false }] }] }, ["window_context", "window_inventory", "menu_state"]],
  [{ states: [opened] }, ["window_context", "window_inventory", "menu_state"]],
  // Too little budget for opening, triggering and the dialog wait: nothing opens.
  [{ budget: 5000 }, ["window_context", "window_inventory", "menu_state", "accessibility_snapshot"]],
]) {
  const { calls, writes, result } = await trial(options);
  assert.equal(result, undefined);
  assert.deepEqual(calls, expected);
  assert.equal(writes.length, 0);
}

// A missing entry closes only the popup this request opened and leaves nothing changed.
{
  const { calls, writes, result } = await trial({ states: [closed, { ...opened, entries: [other] }, opened, closed] });
  assert.deepEqual(writes.map(write => write.op), ["menu_open", "menu_close"]);
  assert.deepEqual(calls.slice(-3), ["menu_close", "menu_state", "menu_state"]);
  assert.deepEqual([result.kind, result.outcomeUnknown, result.resultingState], ["not-found", false, "unchanged"]);
}

// A shown dialog that never matches the worker's descriptor is reported open, never answered.
{
  const unreadable = page(dialogNodes.slice(0, 3), exportWindow.hwnd);
  const { writes, result } = await trial({ after: Array(200).fill(inventory([exportWindow])), dialog: Array(200).fill(unreadable) });
  assert.deepEqual(writes.map(write => write.op), ["menu_open", "menu_trigger"]);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState, result.cleanupRequired],
    [false, "dialog-unreadable", false, "dialog-open", true]);
}

// The worker's [int] cast rounds probe coordinates half to even.
{
  const window = { ...exportWindow, x: 1, y: 0, w: 405, h: 300 };
  const probe = (x) => [node(0, "Button", CSV_EXPORT_BUTTON, "42.91.4.1", x, 150, 1, 20),
    node(1, "Button", "Schließen", "42.91.4.2", 360, 260, 20, 20)];
  assert.equal(csvExportDescriptor(window, probe(122))?.buttons.length, 2);
  assert.equal(csvExportDescriptor(window, probe(123)), undefined);
  assert.equal(csvExportDescriptor({ ...window, title: "Export" }, probe(122)), undefined);
}
console.log("qt-native-csv-export: ok");
