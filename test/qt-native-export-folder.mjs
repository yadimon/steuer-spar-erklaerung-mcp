import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProductProfile } from "../dist/product-profiles.js";
import { QtNativeAcknowledgmentError } from "../dist/qt-native-client.js";
import { EXPORT_FOLDER_TITLE, tryQtNativeExportFolder } from "../dist/qt-native-export-folder.js";

const profile = loadProductProfile("2025");
const binding = { pid: 7, hwnd: 42 };
const main = { ...binding, title: "SteuerSparErklärung 2025", class: "Qt692QWindowIcon",
  x: 0, y: 0, w: 1200, h: 800, order: 0, minimized: false, hung: false };
const exportWindow = { ...main, hwnd: 91, title: "Export für das Finanzamt (*.csv) ", class: "Qt692QWindow", order: 1 };
const folderDialog = { ...main, hwnd: 95, title: EXPORT_FOLDER_TITLE, class: "#32770", order: 2 };
const inventory = listed => ({ windows: [main, ...listed], untitledWindows: [],
  visibleWindowCount: 1 + listed.length, productWindowCount: 1 + listed.length });
const empty = mkdtempSync(join(tmpdir(), "sse-folder-"));
const filled = mkdtempSync(join(tmpdir(), "sse-folder-"));
writeFileSync(join(filled, "a.csv"), "x");

const lostReceipt = async () => {
  throw new QtNativeAcknowledgmentError("Lost", "native-mutation-receipt", { ok: true, mutationAttempted: true });
};

async function trial({ args = { expectedDialogTitle: EXPORT_FOLDER_TITLE, expectedPath: empty, waitMs: 300 },
  before = [exportWindow, folderDialog], after = [inventory([exportWindow])], exportFolder = true,
  reply = { ok: true, mutationAttempted: true, dialogHwnd: folderDialog.hwnd, pathShown: true, openPosted: true },
  receipt = async result => ({ receiptAcknowledged: true, durationMs: 1, result: { controllerBound: true, outcomeUnknown: false, ...result } }),
} = {}) {
  const calls = [], writes = [];
  const reads = [inventory(before), ...after];
  const client = {
    binding: { ...binding, desktop: "Synthetic" }, extensionsAvailable: { exportFolder },
    async request(op) {
      calls.push(op);
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, ...reads.shift() }, durationMs: 1 };
    },
    async requestAcknowledged(op, input) {
      calls.push(op); writes.push(input);
      return receipt(reply);
    },
  };
  const result = await tryQtNativeExportFolder(args, { qtNativeClient: client }, 8000, undefined, profile);
  return { calls, writes, result };
}

try {
  // The exact path goes to the folder dialog the bound main window owns below the waiting export window.
  {
    const { calls, writes, result } = await trial();
    assert.deepEqual(calls, ["window_inventory", "file_dialog_open", "window_inventory"]);
    assert.deepEqual(writes, [{ expectedTitle: EXPORT_FOLDER_TITLE, expectedOwnerTitle: main.title, expectedOwnerHwnd: main.hwnd,
      expectedRequesterHwnd: exportWindow.hwnd, path: empty }]);
    assert.deepEqual([result.ok, result.selected, result.mode, result.dialogClosed, result.verified, result.physicalInputUsed],
      [true, empty, "select-folder", true, true, false]);
  }
  // Other dialogs, paths and states stay with the worker before anything is entered.
  for (const [options, calls] of [
    [{ args: { expectedDialogTitle: "Öffnen", expectedPath: empty } }, []],
    [{ args: { expectedDialogTitle: EXPORT_FOLDER_TITLE, expectedPath: filled } }, []],
    [{ args: { expectedDialogTitle: EXPORT_FOLDER_TITLE, expectedPath: empty, expectedHash: "A".repeat(64) } }, []],
    [{ exportFolder: false }, []],
    [{ before: [folderDialog] }, ["window_inventory"]],
    [{ before: [exportWindow, folderDialog, { ...exportWindow, hwnd: 96, title: "BelegManager" }] }, ["window_inventory"]],
    [{ reply: { ok: false, code: "dialog-unmapped", mutationAttempted: false } }, ["window_inventory", "file_dialog_open"]],
  ]) {
    const trace = await trial(options);
    assert.equal(trace.result, undefined);
    assert.deepEqual(trace.calls, calls);
  }
  // After the posted command, a dialog that stays open is unknown and never retried.
  {
    const { result } = await trial({ after: Array(100).fill(inventory([exportWindow, folderDialog])) });
    assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState], [false, "postcondition-failed", true, "unknown"]);
  }
  // A receipt that does not confirm path and command leaves the outcome unknown.
  {
    const { result } = await trial({ reply: { ok: true, mutationAttempted: true, dialogHwnd: folderDialog.hwnd, pathShown: true, openPosted: false } });
    assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState], [false, "native-contract", true, "unknown"]);
  }
  // A refusal after the path was written, or a lost receipt, is unknown and never handed to the worker.
  for (const options of [{ reply: { ok: false, code: "postcondition-failed", mutationAttempted: true } }, { receipt: lostReceipt }]) {
    const { calls, result } = await trial(options);
    assert.deepEqual(calls, ["window_inventory", "file_dialog_open"]);
    assert.deepEqual([result.ok, result.outcomeUnknown, result.resultingState, result.mutationAttempted], [false, true, "unknown", true]);
  }
} finally {
  rmSync(empty, { recursive: true, force: true });
  rmSync(filled, { recursive: true, force: true });
}
console.log("Qt-Exportordner: Ordnerauswahl ohne Mausklick, andere Dialoge und Pfade beim Worker");
