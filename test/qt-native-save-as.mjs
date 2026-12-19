import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProductProfile } from "../dist/product-profiles.js";
import { isSaveAsDialog, SAVE_AS_LABEL, tryQtNativeSaveAs } from "../dist/qt-native-save-as.js";

// The real case parser, disk hashes and window projections run here; only the Qt transport is synthetic.
const profile = loadProductProfile("2025");
const sha = data => createHash("sha256").update(data).digest("hex").toUpperCase();
const length = buffer => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(buffer.length);
  return Buffer.concat([size, buffer]);
};
const text = value => length(Buffer.from(value + "\0", "utf8"));
const record = (key, value) => Buffer.concat([text(key), Buffer.from([4]), text(value)]);
const akad = ({ number = "Initial", build = "31.0.1" } = {}) => Buffer.concat([
  Buffer.from("AKAD"), Buffer.alloc(8), text("12345678-1234-1234-1234-123456789abc"), Buffer.from("FIIF"),
  record("FileType", "Gew"), record("VJahr", "2025"), record("Steuernummer", number), record("FileSavedBy", build),
  text("MitElsterVersendetText"), Buffer.from([6, 0]), record("ElsterTransferTime", "-"),
  text("svCrypted"), Buffer.from([12]), length(Buffer.alloc(16, 1)),
]);
const original = akad(), rewritten = akad({ build: "31.0.2" }), foreign = akad({ number: "Other" });
const binding = { pid: 7, hwnd: 42 };
const DIALOG_TITLE = "Gewinnermittlung speichern";
const window = (hwnd, title, cls, order) => ({ pid: binding.pid, hwnd, title, class: cls, x: 10, y: 10, w: 900, h: 600, order,
  minimized: false, hung: false });
const dialog = window(91, DIALOG_TITLE, "#32770", 1), tips = window(92, "Steuer-Spar-Tipps", "Qt692QWindow", 2);
const question = window(93, "Speichern unter bestätigen", "#32770", 1);
const popup = { pid: binding.pid, hwnd: 77, class: "Qt692QWindowPopupSaveBits", x: 0, y: 30, w: 300, h: 500, order: 3,
  minimized: false, hung: false };
const datei = { name: "Datei", rid: "42.42.4.10", on: true, x: 10, barId: 1, actionId: 2, menuId: 3 };
const entry = { name: SAVE_AS_LABEL, rid: "42.77.4.12", on: true, commandId: 4 };
const other = { name: "Drucken... Strg+P", rid: "42.77.4.13", on: true };
const closed = { foregroundReady: true, menuProtocol: 1, menus: [datei], activeRid: "", popupCount: 0, popupHwnd: 0 };
const opened = { ...closed, activeRid: datei.rid, popupCount: 1, popupHwnd: popup.hwnd };
const toolbar = (dirty) => {
  const nodes = [{ i: 0, p: -1, d: 0, type: "Button", name: "Sichern", aid: "main.MainToolBar.tb_sichern", rid: "42.42.4.1",
    x: 30, y: 40, w: 45, h: 30, on: dirty, val: null, checked: null, selected: null, ro: null, scroll: null }];
  return { scope: "qt-accessibility-content", hwnd: binding.hwnd, windowEnabled: true, modalBlocked: false,
    windowRect: { x: 0, y: 0, w: 100, h: 100 }, nodes, exactMatches: {},
    stats: { n: 1, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false, truncated: false, valErr: 0, scrollErr: 0,
      source: "qt", fallbackReason: "", snapshotMs: 1 } };
};
const accepted = { ok: true, mutationAttempted: true, fileDialogProtocol: 1, dialogHwnd: dialog.hwnd, pathShown: true, openPosted: true };
// What the program does once the dialog's Save command is posted.
const saves = (bytes, left = []) => (program, target) => {
  writeFileSync(target, bytes);
  Object.assign(program, { path: target, extra: left });
};

async function trial({ before = [], states = [closed, { ...opened, entries: [other, entry] }], shown = [[dialog]],
  effect = saves(rewritten), reply = accepted, extensions = { menuTrigger: true, saveAs: true }, change = {}, budget = 20000,
  dirty = false, prepare = () => {} } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "qt-save-as-")));
  const source = join(root, "source.Gew2025"), target = join(root, "target.Gew2025");
  writeFileSync(source, original);
  prepare({ root, target });
  const calls = [], writes = [], menu = [...states], afterTrigger = [...shown];
  // What the synthetic program shows: its document path, and the windows beside its main window.
  const program = { path: source, extra: before, untitled: [] };
  const titled = () => "SteuerSparErklärung 2025 - " + program.path;
  const client = {
    binding: { ...binding, desktop: "Synthetic" }, extensionsAvailable: extensions,
    async request(op, input) {
      calls.push(op);
      const main = window(binding.hwnd, titled(), "Qt692QWindowIcon", 0);
      const count = 1 + program.extra.length + program.untitled.length;
      const data = {
        window_context: () => ({ boundMain: true, unique: true, windows: [binding], title: titled(), inputTick: 21,
          exactLaunchCase: false, windowCaseMatch: input.expectedCasePath.toLowerCase() === program.path.toLowerCase() }),
        window_inventory: () => {
          const state = { windows: [main, ...program.extra], untitledWindows: program.untitled, visibleWindowCount: count,
            productWindowCount: count };
          program.extra = afterTrigger.shift() ?? program.extra;
          return state;
        },
        menu_state: () => menu.shift(),
        accessibility_snapshot: () => toolbar(dirty),
      }[op]();
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, ...data }, durationMs: 1 };
    },
    async requestAcknowledged(op, input) {
      calls.push(op); writes.push({ op, input });
      const result = {
        menu_open: () => ({ ok: true, mutationAttempted: true }),
        menu_close: () => ({ ok: true, mutationAttempted: true }),
        menu_trigger: () => ({ ok: true, mutationAttempted: true, entry, deferred: true }),
        file_dialog_open: {
          false: () => { effect(program, target); return reply; },
          true: () => { program.extra = []; return { ok: true, mutationAttempted: true, cancelPosted: true }; },
        }[String(input.cancel === true)],
      }[op]();
      return { receiptAcknowledged: true, durationMs: 1, result: { controllerBound: true, menuProtocol: 1, action: op,
        menuId: datei.menuId, rid: datei.rid, ...result } };
    },
  };
  const args = { expectedSourcePath: source, expectedSourceHash: sha(original), targetPath: target, hwnd: binding.hwnd, waitMs: 800,
    ...change };
  try {
    const result = await tryQtNativeSaveAs(args, { qtNativeClient: client }, budget, undefined, profile);
    const files = Object.fromEntries(readdirSync(root).map(name => [name, sha(readFileSync(join(root, name)))]));
    return { calls, writes, result, source, target, files };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

const dispatch = ["window_context", "window_inventory", "menu_state", "accessibility_snapshot", "menu_open", "menu_state", "menu_trigger"];

// The bound QAction is posted once, the exact target is entered once, and the window follows the stable target.
{
  const { calls, writes, result, source, target, files } = await trial({ before: [tips], shown: [[tips, dialog]], effect: saves(rewritten, [tips]), dirty: true });
  assert.deepEqual(calls, [...dispatch, "window_inventory", "file_dialog_open", "window_inventory", "window_inventory", "window_context"]);
  assert.deepEqual(writes.map(write => write.op), ["menu_open", "menu_trigger", "file_dialog_open"]);
  assert.deepEqual(writes[1].input.entry, entry);
  assert.equal(writes[1].input.expectedDirty, true);
  assert.deepEqual(writes[2].input, { expectedTitle: DIALOG_TITLE, expectedOwnerTitle: "SteuerSparErklärung 2025 - " + source,
    expectedOwnerHwnd: binding.hwnd, saveAs: true, path: target });
  assert.deepEqual([result.ok, result.savedAs, result.verified, result.backend, result.physicalInputUsed, result.method],
    [true, true, true, "qt", false, "qt-action-trigger"]);
  assert.deepEqual([result.sourcePath, result.targetPath, result.attachedPath, result.sourceHash, result.targetHash, result.transmitted],
    [source, target, target, sha(original), sha(rewritten), false]);
  assert.equal(result.header.FileSavedBy, "31.0.2");
  assert.deepEqual(files, { "source.Gew2025": sha(original), "target.Gew2025": sha(rewritten) });
}

// Whatever the worker refuses or treats differently stays with it before any popup opens.
const early = ["window_context", "window_inventory"];
for (const [options, expected] of [
  [{ extensions: { menuTrigger: true, saveAs: false } }, []],
  [{ change: { expectedSourceHash: sha(foreign) } }, []],
  [{ change: { waitMs: 100 } }, []],
  [{ change: { name: "x" } }, []],
  [{ prepare: ({ target }) => writeFileSync(target, original) }, []],
  [{ change: { targetPath: join(tmpdir(), "qt-save-as-missing", "target.Gew2025") } }, []],
  [{ change: { targetPath: join(tmpdir(), "target.ESt2025") } }, []],
  [{ before: [dialog] }, early],
  [{ before: [{ ...tips, title: "BelegManager" }] }, early],
  [{ states: [{ ...closed, foregroundReady: false }] }, [...early, "menu_state"]],
  [{ states: [{ ...closed, menus: [{ ...datei, on: false }] }] }, [...early, "menu_state"]],
  [{ states: [opened] }, [...early, "menu_state"]],
  // Too little budget for the menu, the dialog, the save and its read-back: nothing opens.
  [{ budget: 8000 }, [...early, "menu_state", "accessibility_snapshot"]],
]) {
  const { calls, writes, result, files } = await trial(options);
  assert.equal(result, undefined);
  assert.deepEqual(calls, expected);
  assert.equal(writes.length, 0);
  assert.equal(Object.values(files).includes(sha(rewritten)), false);
}

// A missing entry closes only the popup this request opened and leaves nothing changed.
{
  const { writes, result, files } = await trial({ states: [closed, { ...opened, entries: [other] }, opened, closed] });
  assert.deepEqual(writes.map(write => write.op), ["menu_open", "menu_close"]);
  assert.deepEqual([result.kind, result.outcomeUnknown, result.resultingState], ["not-found", false, "unchanged"]);
  assert.deepEqual(Object.keys(files), ["source.Gew2025"]);
}

// A dialog the bridge does not recognise is dismissed again; nothing was entered or saved.
{
  const refusal = { ok: false, mutationAttempted: false, outcomeUnknown: false, code: "dialog-unmapped", error: "no exact field" };
  const { writes, result, files } = await trial({ reply: refusal, effect: () => {} });
  assert.deepEqual(writes.map(write => [write.op, write.input.cancel === true]),
    [["menu_open", false], ["menu_trigger", false], ["file_dialog_open", false], ["file_dialog_open", true]]);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState, result.mutationAttempted],
    [false, "dialog-unmapped", false, "unchanged", true]);
  assert.deepEqual(Object.keys(files), ["source.Gew2025"]);
}

// A question that follows the save is reported open and never answered.
{
  const { writes, result } = await trial({ effect: saves(rewritten, [question]) });
  assert.equal(writes.length, 3);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState, result.cleanupRequired],
    [false, "confirmation-required", true, "dialog-open", true]);
  assert.deepEqual(result.dialogs, [{ hwnd: question.hwnd, pid: binding.pid, cls: "#32770", title: question.title }]);
}

// A target that is not the same case is never reported as saved.
{
  const { result } = await trial({ effect: saves(foreign) });
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.headerMatches, result.targetHash, result.sourceHashAfter],
    [false, "postcondition-failed", true, false, sha(foreign), sha(original)]);
}

// An acknowledged save whose receipt names another dialog is unknown, not repeated.
{
  const { writes, result } = await trial({ reply: { ...accepted, dialogHwnd: 5 } });
  assert.equal(writes.length, 3);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState], [false, "native-contract", true, "unknown"]);
}

assert.equal(isSaveAsDialog(dialog), true);
assert.equal(isSaveAsDialog({ ...dialog, class: "Qt692QWindow" }), false);
assert.equal(isSaveAsDialog({ ...dialog, title: "Speichern unter bestätigen" }), false);
console.log("qt-native-save-as: ok");
