import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { loadProductProfile } from "../dist/product-profiles.js";
import { CSV_EXPORT_BUTTON } from "../dist/qt-native-csv-export.js";
import { tryQtNativeCsvExportAnswer } from "../dist/qt-native-csv-export-answer.js";
import { CSV_EXPORT_SUCCESS_TITLE } from "../dist/qt-native-csv-export-list.js";

const profile = loadProductProfile("2025");
const binding = { pid: 7, hwnd: 42 };
const TITLE = "Export für das Finanzamt (*.csv) ";
// The worker's descriptor of this exact dialog, observed live; Qt must reproduce it.
const EXPORT_FINGERPRINT = "81798657DAC3C6CB0941F4663B086B54BFC2511F9D77E0C0A0F7EFD5A0BC5D08";
const SUCCESS_TEXT = "Die Dateien finden Sie im Verzeichnis: X:\\export";
// The worker's four-part descriptor: title, canonical buttons, other buttons, texts.
const SUCCESS_FINGERPRINT = createHash("sha256")
  .update([CSV_EXPORT_SUCCESS_TITLE, "OK=1", "", SUCCESS_TEXT].join("\0")).digest("hex").toUpperCase();
const main = { ...binding, title: "SteuerSparErklärung 2025", class: "Qt692QWindowIcon",
  x: 0, y: 0, w: 1200, h: 800, order: 0, minimized: false, hung: false };
const exportWindow = { pid: binding.pid, hwnd: 91, title: TITLE, class: "Qt692QWindow",
  x: 1515, y: 792, w: 810, h: 540, order: 1, minimized: false, hung: false };
const success = { ...exportWindow, hwnd: 93, title: CSV_EXPORT_SUCCESS_TITLE, x: 1700, y: 900, w: 400, h: 160, order: 2 };
const tips = { ...exportWindow, hwnd: 92, title: "Steuer-Spar-Tipps", x: 10, y: 10, w: 480, h: 330, order: 3 };
const node = (i, type, name, rid, x, y, w, h, extra = {}) => ({ i, p: -1, d: 0, type, name, aid: `dialog.n${i}`, rid,
  x, y, w, h, on: true, val: null, checked: null, selected: null, ro: null, scroll: null, ...extra });
const save = node(0, "Button", "Speichern", "42.42.4.1", 30, 40, 45, 30, { aid: "main.MainToolBar.tb_sichern", on: false });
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
const page = (nodes, hwnd, activeModalHwnd = hwnd) => ({ scope: "qt-accessibility-content", hwnd, activeModalHwnd,
  windowEnabled: true, modalBlocked: false, windowRect: { x: 0, y: 0, w: 100, h: 100 }, nodes, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } });
const inventory = (listed, untitled = []) => ({ windows: [main, ...listed], untitledWindows: untitled,
  visibleWindowCount: 1 + listed.length + untitled.length, productWindowCount: 1 + listed.length + untitled.length });
const closeArgs = { hwnd: exportWindow.hwnd, fingerprint: EXPORT_FINGERPRINT, button: "Schließen", waitMs: 300 };

async function trial({ args = closeArgs, before = [exportWindow], after = [inventory([]), inventory([])],
  dialog = page(exportNodes, exportWindow.hwnd), action = { ok: true, mutationAttempted: true } } = {}) {
  const calls = [], writes = [];
  const reads = { window_inventory: [inventory(before), ...after], accessibility_snapshot: [dialog, page([save], main.hwnd), page([save], main.hwnd)] };
  const client = {
    binding: { ...binding, desktop: "Synthetic" },
    async request(op, input) {
      calls.push(op);
      if (op === "accessibility_snapshot" && input.toolTitle) assert.equal(input.toolTitle, dialog.hwnd === success.hwnd ? success.title : TITLE);
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, ...reads[op].shift() }, durationMs: 1 };
    },
    async requestAcknowledged(op, input) {
      calls.push(op); writes.push({ op, input });
      return { receiptAcknowledged: true, durationMs: 1, result: { controllerBound: true, outcomeUnknown: false, ...action } };
    },
  };
  const result = await tryQtNativeCsvExportAnswer(args, { qtNativeClient: client }, 8000, undefined, profile);
  return { calls, writes, result };
}

const dispatch = ["window_inventory", "accessibility_snapshot", "accessibility_snapshot", "accessibility_action"];

// "Schließen" presses the exact Qt button under the worker's probe point; the closed dialog is proved by the inventory.
{
  const { calls, writes, result } = await trial();
  assert.deepEqual(calls, [...dispatch, "window_inventory", "window_inventory", "accessibility_snapshot"]);
  assert.deepEqual(writes[0].input, { toolTitle: TITLE, expectedRootHwnd: exportWindow.hwnd, action: "press",
    rid: "42.91.4.4", aid: "dialog.n3", expectedName: "Schließen" });
  assert.deepEqual([result.ok, result.answered, result.closed, result.advancedToChildDialog, result.verified],
    [true, "Schließen", true, false, true]);
  assert.deepEqual([result.backend, result.physicalInputUsed, result.resultingState, result.outcomeUnknown, result.newDialogs],
    ["qt", false, "dialog-closed", false, []]);
  assert.deepEqual([result.ungespeichertVorher, result.ungespeichertNachher, result.ungespeichertEingefuehrt], [false, false, false]);
}

// "OK" on the success notice uses the worker's four-part fingerprint; the export dialog below it stays.
{
  const { writes, result } = await trial({ args: { hwnd: success.hwnd, fingerprint: SUCCESS_FINGERPRINT, button: "OK" },
    before: [exportWindow, success, tips], after: [inventory([exportWindow, tips]), inventory([exportWindow, tips])],
    dialog: page(successNodes, success.hwnd) });
  assert.deepEqual(writes.map(write => [write.input.toolTitle, write.input.rid]), [[CSV_EXPORT_SUCCESS_TITLE, "42.93.4.2"]]);
  assert.deepEqual([result.ok, result.answered, result.resultingState], [true, "OK", "dialog-closed"]);
  assert.deepEqual(result.windows.map(window => window.hwnd), [main.hwnd, exportWindow.hwnd, tips.hwnd]);
}

// The export link on a bridge without its link protocol, foreign answers and every state the worker judges
// differently decline before the press.
for (const [options, expected] of [
  [{ args: { ...closeArgs, button: CSV_EXPORT_BUTTON } }, ["window_inventory", "accessibility_snapshot", "accessibility_snapshot"]],
  [{ args: { ...closeArgs, pid: 7 } }, []],
  [{ args: { ...closeArgs, button: "OK" } }, ["window_inventory"]],
  [{ args: { ...closeArgs, fingerprint: SUCCESS_FINGERPRINT } }, ["window_inventory", "accessibility_snapshot"]],
  [{ before: [exportWindow, { ...tips, title: "BelegManager" }] }, ["window_inventory"]],
  [{ before: [exportWindow, { ...exportWindow, hwnd: 94 }] }, ["window_inventory"]],
  [{ dialog: page(exportNodes, exportWindow.hwnd, 0) }, ["window_inventory", "accessibility_snapshot"]],
  [{ dialog: page(exportNodes.map(entry => entry.name === "Schließen" ? { ...entry, on: false } : entry), exportWindow.hwnd) },
    ["window_inventory", "accessibility_snapshot"]],
]) {
  const { calls, writes, result } = await trial(options);
  assert.equal(result, undefined);
  assert.deepEqual(calls, expected);
  assert.equal(writes.length, 0);
}

// A press the bridge refused before dispatch changed nothing and is left to the worker.
{
  const { calls, result } = await trial({ action: { ok: false, code: "ACTION_UNSUPPORTED", mutationAttempted: false } });
  assert.equal(result, undefined);
  assert.deepEqual(calls, dispatch);
}

// After the press, a dialog that stays open is reported with an unknown outcome and never retried.
{
  const { writes, result } = await trial({ after: Array(200).fill(inventory([exportWindow])) });
  assert.equal(writes.length, 1);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState, result.retryable],
    [false, "postcondition-failed", true, "unknown", false]);
}

// A window that appears after the close is not described by Qt; it must be read fresh.
{
  const { result } = await trial({ after: [inventory([]), inventory([{ ...tips, hwnd: 95, title: "Hinweis" }])] });
  assert.deepEqual([result.ok, result.kind, result.closed, result.cleanupRequired, result.resultingState],
    [false, "dialog-unreadable", true, true, "unknown"]);
}

// A refusal that leaves the bridge's own state unknown is never handed to the worker.
{
  const { result } = await trial({ action: { ok: false, code: "RECOVERY_REQUIRED", mutationAttempted: false, outcomeUnknown: true } });
  assert.deepEqual([result.ok, result.outcomeUnknown, result.resultingState, result.mutationAttempted], [false, true, "unknown", true]);
}

// A lost acknowledgement after dispatch leaves the outcome unknown.
{
  const { result } = await trial({ action: { ok: false, code: "native-timeout", mutationAttempted: true, outcomeUnknown: true } });
  assert.deepEqual([result.ok, result.outcomeUnknown, result.resultingState, result.mutationAttempted], [false, true, "unknown", true]);
}

console.log("Qt-CSV-Exportantwort: Schließen und Erfolgsmeldung ohne Mausklick, fremde Zustände beim Worker");
