import assert from "node:assert/strict";
import { loadProductProfile } from "../dist/product-profiles.js";
import { CSV_EXPORT_BUTTON } from "../dist/qt-native-csv-export.js";
import { tryQtNativeCsvExportAnswer } from "../dist/qt-native-csv-export-answer.js";

// The export link of the CSV dialog: the dialog's own page clicks it, and the native folder dialog is the proof.
// Window projections, the worker's dialog fingerprint and the case binding run here; only the Qt transport is synthetic.
const profile = loadProductProfile("2025");
const binding = { pid: 7, hwnd: 42 };
const TITLE = "Export für das Finanzamt (*.csv) ", FOLDER_TITLE = "Ausgabe-Verzeichnis wählen";
const MAIN_TITLE = "SteuerSparErklärung 2025";
// The worker's descriptor of this exact dialog, observed live.
const FINGERPRINT = "81798657DAC3C6CB0941F4663B086B54BFC2511F9D77E0C0A0F7EFD5A0BC5D08";
const main = { ...binding, title: MAIN_TITLE, class: "Qt692QWindowIcon", x: 0, y: 0, w: 1200, h: 800, order: 0, minimized: false,
  hung: false };
const exportWindow = { ...main, hwnd: 91, title: TITLE, class: "Qt692QWindow", x: 1515, y: 792, w: 810, h: 540, order: 1 };
const folder = { ...main, hwnd: 96, title: FOLDER_TITLE, class: "#32770", x: 300, y: 200, w: 940, h: 600, order: 2 };
const notice = { ...exportWindow, hwnd: 97, title: "Hinweis", x: 500, y: 400, w: 300, h: 150, order: 2 };
const node = (i, type, name, rid, x, y, w, h, extra = {}) => ({ i, p: -1, d: 0, type, name, aid: `dialog.n${i}`, rid,
  x, y, w, h, on: true, val: null, checked: null, selected: null, ro: null, scroll: null, ...extra });
const save = node(0, "Button", "Speichern", "42.42.4.1", 30, 40, 45, 30, { aid: "main.MainToolBar.tb_sichern", on: false });
const exportNodes = [
  node(0, "Button", "", "42.91.4.1", 2279, 802, 36, 36),
  node(1, "Hyperlink", CSV_EXPORT_BUTTON, "42.91.4.2", 1528, 1050, 463, 56),
  node(2, "Button", CSV_EXPORT_BUTTON, "42.91.4.3", 1528, 1050, 463, 56),
  node(3, "Button", "Schließen", "42.91.4.4", 2189, 1266, 118, 48),
];
const page = (nodes, hwnd) => ({ scope: "qt-accessibility-content", hwnd, activeModalHwnd: exportWindow.hwnd,
  windowEnabled: true, modalBlocked: false, windowRect: { x: 0, y: 0, w: 100, h: 100 }, nodes, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } });
const inventory = (listed, untitled = []) => ({ windows: [main, ...listed], untitledWindows: untitled,
  visibleWindowCount: 1 + listed.length + untitled.length, productWindowCount: 1 + listed.length + untitled.length });
const request = { hwnd: exportWindow.hwnd, fingerprint: FINGERPRINT, button: CSV_EXPORT_BUTTON, waitMs: 300 };
const clicked = { done: true, outcome: { clicked: true, ready: true, matches: 1, shown: true } };
const opened = [inventory([exportWindow]), inventory([exportWindow, folder])];

async function trial({ after = opened, answers = [{ done: false }, clicked], extensions = { exportLink: true },
  desktop = { desktop: "Synthetic" }, receipt = { ok: true, mutationAttempted: true, webLinkProtocol: 1, ticket: 3 },
  before = [exportWindow] } = {}) {
  const calls = [], writes = [];
  const reads = {
    window_inventory: [inventory(before), ...after],
    accessibility_snapshot: [page(exportNodes, exportWindow.hwnd), page([save], main.hwnd), page([save], main.hwnd)],
    window_context: [{ ok: true, unique: true, boundMain: true, title: MAIN_TITLE, inputTick: 77, windows: [binding],
      exactLaunchCase: false, windowCaseMatch: null }],
    web_link_result: answers.map(answer => ({ webLinkProtocol: 1, ...answer })),
  };
  const client = {
    binding: { ...binding, ...desktop }, extensionsAvailable: extensions,
    async request(op) {
      calls.push(op);
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, ...reads[op].shift() }, durationMs: 1 };
    },
    async requestAcknowledged(op, input) {
      calls.push(op); writes.push({ op, input });
      return { receiptAcknowledged: true, durationMs: 1, result: { controllerBound: true, outcomeUnknown: false, text: input.text, ...receipt } };
    },
  };
  const result = await tryQtNativeCsvExportAnswer(request, { qtNativeClient: client }, 8000, undefined, profile);
  return { calls, writes, result };
}
const prepared = ["window_inventory", "accessibility_snapshot", "accessibility_snapshot"];

// One script click in the bound modal dialog; the export dialog stays and exactly the folder dialog appears.
{
  const { calls, writes, result } = await trial();
  assert.deepEqual(calls, [...prepared, "window_context", "web_link_activate", "web_link_result", "web_link_result",
    "window_inventory", "window_inventory", "accessibility_snapshot"]);
  assert.deepEqual(writes, [{ op: "web_link_activate", input: { text: CSV_EXPORT_BUTTON, expectedRootHwnd: 42, expectedPid: 7,
    expectedWindowTitle: MAIN_TITLE, expectedInputTick: null, dialogTitle: TITLE, expectedDialogHwnd: exportWindow.hwnd } }]);
  assert.deepEqual([result.ok, result.backend, result.method, result.answered, result.closed, result.advancedToChildDialog, result.verified],
    [true, "qt", "qt-web-link-click", CSV_EXPORT_BUTTON, false, true, true]);
  assert.deepEqual([result.physicalInputUsed, result.outcomeUnknown, result.resultingState, result.ungespeichertVorher],
    [false, false, "child-dialog-open", false]);
  // The native dialog is reported as seen, not as read: no buttons, no fingerprint.
  assert.deepEqual(result.newDialogs.map(dialog => [dialog.hwnd, dialog.title, dialog.cls, dialog.kind, dialog.fingerprint, dialog.buttons]),
    [[folder.hwnd, FOLDER_TITLE, "#32770", "native-dialog", null, []]]);
  assert.deepEqual(result.windows.map(window => window.hwnd), [main.hwnd, exportWindow.hwnd, folder.hwnd]);
}

// On the interactive desktop the click is bound to the input epoch read with the main window.
{
  const { writes, result } = await trial({ desktop: {} });
  assert.deepEqual([writes[0].input.expectedInputTick, result.ok], [77, true]);
}

// Without the link protocol, or with another window beside the dialog, the worker answers; nothing is dispatched.
for (const options of [{ extensions: {} }, { extensions: { webLink: true } }, { before: [exportWindow, notice] }]) {
  const { writes, result } = await trial(options);
  assert.deepEqual([result, writes], [undefined, []]);
}

// A refusal before the script ran changed nothing and is left to the worker.
{
  const { calls, result } = await trial({ receipt: { ok: false, code: "stale-window", mutationAttempted: false } });
  assert.equal(result, undefined);
  assert.deepEqual(calls, [...prepared, "window_context", "web_link_activate"]);
}

// The page clicked nothing: the dialog is unchanged, and the worker is not asked again.
for (const [outcome, kind] of [[{ clicked: false, ready: true, matches: 0 }, "not-found"],
  [{ clicked: false, ready: true, matches: 1, shown: false }, "precondition-failed"]]) {
  const { result } = await trial({ answers: [{ done: true, outcome }] });
  assert.deepEqual([result.ok, result.kind, result.mutationAttempted, result.outcomeUnknown, result.resultingState],
    [false, kind, false, false, "unchanged"]);
}

// After the click only the one folder dialog over the open export dialog proves the answer; nothing is repeated.
for (const after of [
  Array(200).fill(inventory([exportWindow])),
  [inventory([exportWindow, notice])],
  [inventory([exportWindow, folder, notice])],
  [inventory([exportWindow, { ...folder, class: "Qt692QWindow" }])],
  [inventory([folder])],
  [inventory([])],
]) {
  const { writes, result } = await trial({ after });
  assert.equal(writes.length, 1);
  assert.deepEqual([result.ok, result.kind, result.mutationAttempted, result.outcomeUnknown, result.resultingState, result.retryable],
    [false, "postcondition-failed", true, true, "unknown", false]);
}

// Once the page has the script, a receipt for another link or an answer that never comes leaves the click unknown.
for (const options of [
  { receipt: { ok: true, mutationAttempted: true, webLinkProtocol: 1, ticket: 3, text: "Another link" } },
  { answers: Array(400).fill({ done: false }) },
]) {
  const { writes, result } = await trial(options);
  assert.equal(writes.length, 1);
  assert.deepEqual([result.ok, result.outcomeUnknown, result.resultingState, result.mutationAttempted, result.retryable],
    [false, true, "unknown", true, false]);
}

// A lost acknowledgement of the script leaves the outcome unknown.
{
  const { result } = await trial({ receipt: { ok: false, code: "native-timeout", mutationAttempted: true, outcomeUnknown: true } });
  assert.deepEqual([result.ok, result.outcomeUnknown, result.resultingState, result.mutationAttempted], [false, true, "unknown", true]);
}

console.log("qt-native-csv-export-link: ok");
