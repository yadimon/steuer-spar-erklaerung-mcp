import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProductProfile } from "../dist/product-profiles.js";
import { SAVE_AS_LABEL, tryQtNativeCaseSaveDialog, tryQtNativeSaveNewDialog } from "../dist/qt-native-save-dialog.js";

// The real case parser, disk hashes and page projections run here; only the Qt transport is synthetic.
const profile = loadProductProfile("2025");
const sha = data => createHash("sha256").update(data).digest("hex").toUpperCase();
const length = buffer => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(buffer.length);
  return Buffer.concat([size, buffer]);
};
const text = value => length(Buffer.from(value + "\0", "utf8"));
const record = (key, value) => Buffer.concat([text(key), Buffer.from([4]), text(value)]);
const created = Buffer.concat([
  Buffer.from("AKAD"), Buffer.alloc(8), text("12345678-1234-1234-1234-123456789abc"), Buffer.from("FIIF"),
  record("FileType", "GewErfass"), record("VJahr", "2026"), record("Steuernummer", ""), record("FileSavedBy", "31.0.1"),
  text("MitElsterVersendetText"), Buffer.from([6, 0]), record("ElsterTransferTime", "-"),
  text("svCrypted"), Buffer.from([12]), length(Buffer.alloc(16, 1)),
]);
const binding = { pid: 7, hwnd: 42 };
const TITLE = "Gewinn-Erfassung/Umsatz-/Gewerbesteuer 2026: SteuerSparErklärung für das Steuerjahr 2025 [31.32] - Gewinn-Erfassung";
const DIALOG_TITLE = "Gewinn-Erfassung speichern", PAGE = "Allgemeine Angaben zum Unternehmen";
const window = (hwnd, title, cls, order) => ({ pid: binding.pid, hwnd, title, class: cls, x: 10, y: 10, w: 900, h: 600, order,
  minimized: false, hung: false });
const main = window(binding.hwnd, TITLE, "Qt692QWindowIcon", 0);
const dialog = window(91, DIALOG_TITLE, "#32770", 1), tips = window(92, "Steuer-Spar-Tipps", "Qt692QWindow", 2);
const question = window(93, "Speichern unter bestätigen", "#32770", 1);
const inventory = (...beside) => ({ windows: [main, ...beside], untitledWindows: [], visibleWindowCount: 1 + beside.length,
  productWindowCount: 1 + beside.length });

// --- Opening the save dialog of a case that has no file yet ---
const header = profile.pageObjectsCatalog.pages["gew_erfass.allgemeine_angaben_unternehmen"].headingAutomationIdRelative;
function snapshot(heading, dirty = false) {
  const node = (i, p, type, aid, more) => ({ i, p, d: p + 1, rid: "42.42.4." + (i + 1), aid, name: "", type, x: 300, y: 70 + 30 * i,
    w: 180, h: 22, on: true, val: null, ro: null, selected: null, checked: null, scroll: null, ...more });
  const nodes = [node(0, -1, "Group", "main" + header.replace(/\.QLabel$/u, "")), node(1, 0, "Text", "main" + header, { name: heading }),
    node(2, -1, "Button", "main.MainToolBar.tb_sichern", { name: "Speichern", on: dirty })];
  return { scope: "qt-accessibility-content", hwnd: binding.hwnd, windowRect: { x: 0, y: 0, w: 1280, h: 800 },
    windowEnabled: true, modalBlocked: false, publicFieldProtocol: 1, exactMatches: {}, nodes,
    stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
      valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
const datei = { name: "Datei", rid: "42.42.4.10", on: true, x: 10, barId: 1, actionId: 2, menuId: 3 };
const entry = { name: SAVE_AS_LABEL, rid: "42.77.4.12", on: true, commandId: 4 };
const other = { name: "Drucken... Strg+P", rid: "42.77.4.13", on: true };
const closed = { foregroundReady: true, menuProtocol: 1, menus: [datei], activeRid: "", popupCount: 0, popupHwnd: 0 };
const shown = { ...closed, activeRid: datei.rid, popupCount: 1, popupHwnd: 77, entries: [other, entry] };
const opener = { name: SAVE_AS_LABEL, hwnd: binding.hwnd,
  __caseCreateSaveDialog: { kind: "case-create", expectedPage: PAGE, expectedDialogTitle: DIALOG_TITLE } };

// `beside` lists the windows next to the main window before and after the posted menu command.
async function open({ args = opener, page = snapshot(PAGE), menus = [closed, shown], beside = [[], [dialog]],
  extensions = { saveAs: true }, trigger = { ok: true, mutationAttempted: true, entry, deferred: true }, budget = 20000 } = {}) {
  const calls = [], writes = [], states = [...menus];
  let visible = beside[0];
  const client = {
    binding: { ...binding, desktop: "Synthetic" }, extensionsAvailable: extensions,
    async request(op) {
      calls.push(op);
      const data = {
        window_context: () => ({ boundMain: true, unique: true, windows: [binding], title: TITLE, inputTick: 21,
          exactLaunchCase: false, windowCaseMatch: null }),
        window_inventory: () => inventory(...visible),
        accessibility_snapshot: () => page,
        menu_state: () => states.shift(),
      }[op]();
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, ...data }, durationMs: 1 };
    },
    async requestAcknowledged(op, input) {
      calls.push(op); writes.push({ op, input });
      const result = { menu_open: { ok: true, mutationAttempted: true }, menu_close: { ok: true, mutationAttempted: true },
        menu_trigger: trigger }[op];
      visible = { menu_trigger: beside.at(-1) }[op] ?? visible;
      return { receiptAcknowledged: true, durationMs: 1, result: { controllerBound: true, menuProtocol: 1, action: op,
        menuId: datei.menuId, rid: datei.rid, ...result } };
    },
  };
  const result = await tryQtNativeCaseSaveDialog(args, { qtNativeClient: client }, budget, undefined, profile);
  return { result, calls, writes: writes.map(write => write.op), inputs: writes.map(write => write.input) };
}

{
  const { result, writes, inputs } = await open();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual([result.backend, result.saveDialogOpened, result.dialogTitle, result.dialogHwnd, result.cleanupRequired,
    result.physicalInputUsed, result.method], ["qt", true, DIALOG_TITLE, dialog.hwnd, false, false, "qt-action-trigger"]);
  assert.deepEqual(writes, ["menu_open", "menu_trigger"]);
  assert.deepEqual([inputs[1].entry, inputs[1].expectedDirty, inputs[1].expectedWindowTitle], [entry, false, TITLE]);
}
// The product's own tips window beside the case window does not change the route.
assert.equal((await open({ beside: [[tips], [tips, dialog]] })).result.ok, true);

// Anything the route does not bind is left to the worker before the menu opens.
for (const options of [
  { args: { name: SAVE_AS_LABEL, hwnd: binding.hwnd } },
  { args: { ...opener, name: "Speichern Strg+S" } },
  { args: { ...opener, waitMs: 500 } },
  { args: { ...opener, __caseCreateSaveDialog: { ...opener.__caseCreateSaveDialog, kind: "other" } } },
  { extensions: { saveAs: false } },
  { page: snapshot("Beginn der Datenbearbeitung") },
  { beside: [[question]] },
  { menus: [{ ...closed, foregroundReady: false }] },
  { menus: [{ ...closed, menus: [{ ...datei, on: false }] }] },
  { budget: 7000 },
]) {
  const { result, writes } = await open(options);
  assert.deepEqual([result, writes], [undefined, []], JSON.stringify(options));
}

// A menu without the entry is closed again; that proven state is final and nothing was triggered.
{
  const { result, writes } = await open({ menus: [closed, { ...shown, entries: [other] }, closed] });
  assert.deepEqual(writes, ["menu_open", "menu_close"]);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.mutationStarted, result.cleanupRequired, result.resultingState],
    [false, "not-found", false, true, undefined, "unchanged"]);
}
// After the command only the expected dialog is a known state.
for (const [options, kind] of [
  [{ beside: [[], [window(91, "Gewinnermittlung speichern", "#32770", 1)]] }, "postcondition-failed"],
  [{ beside: [[], [dialog, window(94, "Einnahmenüberschussrechnung speichern", "#32770", 2)]] }, "ambiguous"],
  [{ trigger: { ok: false, code: "interference", error: "Synthetic refusal.", mutationAttempted: false, outcomeUnknown: false } }, "interference"],
]) {
  const { result, writes } = await open(options);
  assert.deepEqual(writes, ["menu_open", "menu_trigger"]);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.reconciliationRequired, result.mutationStarted, result.retryable],
    [false, kind, true, true, true, false], JSON.stringify(result));
}

// --- Saving the new case through the open dialog ---
const accepted = { ok: true, mutationAttempted: true, fileDialogProtocol: 1, dialogHwnd: dialog.hwnd, pathShown: true, openPosted: true };
// What the program does once the dialog's Save command is posted: the windows it leaves and the file it writes.
const saves = (left = []) => (program, target) => {
  writeFileSync(target, created);
  program.beside = left;
};

async function save({ change = {}, beside = [dialog], effect = saves(), reply = accepted, extensions = { saveAs: true },
  name = "neu.GewErfass2026", prepare = () => {}, budget = 20000 } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "qt-save-new-")));
  const target = join(root, name);
  prepare(target);
  const writes = [], program = { beside };
  const client = {
    binding: { ...binding, desktop: "Synthetic" }, extensionsAvailable: extensions,
    async request() {
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, ...inventory(...program.beside) }, durationMs: 1 };
    },
    async requestAcknowledged(op, input) {
      writes.push({ op, input });
      effect(program, target);
      return { receiptAcknowledged: true, durationMs: 1, result: { controllerBound: true, ...reply } };
    },
  };
  try {
    // Sibling test modules run interleaved: a success returns as soon as the file is stable, so its bound is generous.
    const result = await tryQtNativeSaveNewDialog({ expectedDialogTitle: DIALOG_TITLE, expectedPath: target, waitMs: 8000, ...change },
      { qtNativeClient: client }, budget, undefined, profile);
    return { result, writes, target };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

{
  const { result, writes, target } = await save();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual([result.selected, result.sha256, result.mode, result.dialogClosed, result.verified, result.backend, result.method,
    result.dialogTitle, result.physicalInputUsed], [target, sha(created), "save-new", true, true, "qt", "qt-file-dialog", DIALOG_TITLE, false]);
  assert.deepEqual(writes, [{ op: "file_dialog_open", input: { expectedTitle: DIALOG_TITLE, expectedOwnerTitle: TITLE,
    expectedOwnerHwnd: binding.hwnd, saveAs: true, path: target } }]);
}
assert.equal((await save({ beside: [dialog, tips], effect: saves([tips]) })).result.ok, true);

// Other dialogs, paths and window states stay with the worker before anything is entered.
for (const options of [
  { change: { expectedDialogTitle: "Öffnen" } },
  { change: { expectedDialogTitle: "Ausgabe-Verzeichnis wählen" } },
  { change: { expectedHash: "A".repeat(64) } },
  { change: { waitMs: 100 } },
  { change: { waitMs: 30001 } },
  { name: "neu.txt" },
  { name: join("fehlt", "neu.GewErfass2026") },
  { prepare: target => writeFileSync(target, created) },
  { beside: [] },
  { beside: [dialog, window(95, DIALOG_TITLE, "#32770", 2)] },
  { beside: [window(91, DIALOG_TITLE, "Qt692QWindow", 1)] },
  { beside: [dialog, question] },
  { extensions: { saveAs: false } },
  { change: { waitMs: 400 }, budget: 600 },
]) {
  const { result, writes } = await save(options);
  assert.deepEqual([result, writes], [undefined, []], JSON.stringify(options));
}
// The bridge refused before entering anything: the worker may still save.
{
  const { result, writes } = await save({ effect: () => {},
    reply: { ok: false, code: "stale-window", error: "Synthetic refusal.", mutationAttempted: false, outcomeUnknown: false } });
  assert.deepEqual([result, writes.length], [undefined, 1]);
}
// Once the path was entered every outcome is final and names the unknown state.
const brief = { change: { waitMs: 300 } };
const failures = await Promise.all([
  [{ ...brief, effect: () => {} }, "postcondition-failed"],
  [{ ...brief, effect: program => { program.beside = []; } }, "postcondition-failed"],
  [{ ...brief, effect: saves([question]) }, "postcondition-failed"],
  [{ reply: { ...accepted, dialogHwnd: 5 } }, "native-contract"],
  [{ reply: { ...accepted, openPosted: false } }, "native-contract"],
  [{ effect: () => {}, reply: { ok: false, code: "RECOVERY_REQUIRED", error: "Synthetic.", mutationAttempted: true, outcomeUnknown: true } },
    "RECOVERY_REQUIRED"],
].map(async ([options, kind]) => ({ kind, ...await save(options) })));
for (const { kind, result, writes } of failures) {
  assert.deepEqual([writes.length, result.ok, result.kind, result.outcomeUnknown, result.mutationAttempted, result.retryable,
    result.resultingState], [1, false, kind, true, true, false, "unknown"], JSON.stringify(result));
}
console.log("qt-native-save-dialog: ok");
