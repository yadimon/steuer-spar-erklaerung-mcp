import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiExecutor } from "../dist/api-executor.js";
import { QtNativeAcknowledgmentError } from "../dist/qt-native-client.js";
import { USTVA_FLAGS, USTVA_SECTIONS, USTVA_VALUE_FIELDS } from "../dist/ustva.js";

const root = mkdtempSync(join(tmpdir(), "qt-ustva-"));
const file = join(root, "synthetic.Gew2025");
const content = "synthetic case binding";
const hash = createHash("sha256").update(content).digest("hex");
const title = "SteuerSparErklärung 2025 - " + file;
const heading = "Umsatzsteuer-Voranmeldungen 2025";
const caseArgs = { hwnd: 42, expectedCaseRef: "cases:synthetic.Gew2025", expectedCaseHash: hash, expectedPage: heading };
const flag = { ...caseArgs, flag: "documents", expectedBefore: false, value: true, expectedAfter: true };
const amount = { ...caseArgs, field: "special_advance_payment", expectedBefore: "0,00", value: "30,00", expectedAfter: "30,00" };
const section = { hwnd: 42, section: "input_tax", expectedPage: heading };
const rect = { x: 0, y: 0, w: 1000, h: 700 };

function snapshot({ page = heading, checked = false, paid = "0,00", balance = "100,00", dirty = false,
  flagName = "Belege", buttonName = "", ro = false } = {}) {
  const nodes = [];
  function add(type, name, aid, extra = {}) {
    const i = nodes.length;
    nodes.push({ i, p: -1, d: 0, type, name, aid: "window" + aid, rid: "42.42.4." + (i + 1),
      x: 320, y: 40 + i * 30, w: 120, h: 20, on: true, val: null, ro: null,
      checked: null, selected: null, scroll: null, ...extra });
    return i;
  }
  add("Group", "", ".centralWidget", rect);
  add("Group", "", ".centralWidget.SearchSplitter.TopLevelHSplitter.LibraryFrameSSE", { x: 800, w: 200 });
  const header = add("Group", "", ".ClientFrameSSE.ClientHeader");
  add("Text", page, ".ClientFrameSSE.ClientHeader.QLabel", { p: header, d: 1 });
  add("Button", "Sichern", ".MainToolBar.tb_sichern", { on: dirty });
  add("CheckBox", flagName, USTVA_FLAGS.documents, { checked });
  add("Button", buttonName, USTVA_SECTIONS.input_tax.aid);
  add("Edit", "", USTVA_VALUE_FIELDS.special_advance_payment.aid, { val: paid, ro });
  add("Text", "Umsatzsteuerzahllast", ".Settlement.Caption", { x: 301, y: 400 });
  add("Edit", "", ".Settlement.Wert", { x: 520, y: 400, val: balance, ro: true });
  add("Text", "Voranmeldezeitraum", ".Period.Caption", { x: 301, y: 450 });
  add("ComboBox", "", ".Period.Combobox", { x: 520, y: 450, val: "vierteljährlich", ro: false });
  add("Text", "Auswahl Quartal", ".Quarter.Caption", { x: 301, y: 480 });
  add("ComboBox", "", ".Quarter.Combobox", { x: 520, y: 480, val: "1. Vierteljahr", ro: false });
  return { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: 42, windowRect: rect,
    windowEnabled: true, modalBlocked: false, exactMatches: {}, nodes,
    stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
      valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
const context = { ok: true, boundMain: true, unique: true, windows: [{ pid: 99, hwnd: 42 }], title,
  inputTick: 101, exactLaunchCase: true, windowCaseMatch: null };
function acknowledge({ action, aid, rid, expectedName, checked, value }) {
  return { durationMs: 2, receiptAcknowledged: true,
    result: { ok: true, controllerBound: true, mutationAttempted: true, action, aid, rid, name: expectedName, checked, value } };
}

function fixture({ pages = [snapshot()], contexts = [context, context], action = acknowledge, observedTitle = title } = {}) {
  const calls = [], writes = [], workers = [];
  const responses = {
    window_context: () => contexts.shift(),
    window_inventory: () => ({ ok: true, windows: [{ ...rect, hwnd: 42, pid: 99, order: 0,
      title: observedTitle, class: "Qt692QWindowIcon", hung: false, minimized: false }],
    untitledWindows: [], visibleWindowCount: 1, productWindowCount: 1 }),
    accessibility_snapshot: () => pages.shift(),
  };
  const client = {
    binding: { hwnd: 42, pid: 99 },
    async request(op, args) {
      calls.push({ op, args });
      return { durationMs: 1, result: responses[op]() };
    },
    async requestAcknowledged(op, args) {
      writes.push({ op, args });
      return action(args);
    },
  };
  const execute = createApiExecutor({ host: "127.0.0.1", port: 1, profileId: "2025",
    configPath: join(root, "config.json"), caseDir: root, workspaceDir: root, resultDir: root,
    documentsDir: root, backupsDir: root,
  }, async operation => { workers.push(operation); throw new Error("Unexpected Worker"); }, { qtNativeClient: client });
  return { calls, writes, workers, run: (operation, args) => execute(operation, args, 2000) };
}

writeFileSync(file, content, { flag: "wx" });
try {
  const checked = snapshot({ checked: true, dirty: true });
  const toggle = fixture({ pages: [snapshot(), checked] });
  const changed = await toggle.run("ustva_set_flag", flag);
  assert.equal(changed.ok, true, JSON.stringify(changed));
  assert.equal(changed.backend, "qt");
  assert.equal(changed.verified, true);
  assert.equal(changed.after, true);
  assert.equal(changed.ungespeichertNachher, true);
  assert.equal(changed.ustva.flag, "documents");
  assert.deepEqual(changed.ustva.effects, { taxDataChanged: true, savePerformed: false, submissionPerformed: false });
  assert.deepEqual(toggle.workers, []);
  assert.equal(toggle.writes.length, 1);
  assert.equal(toggle.writes[0].op, "accessibility_action");
  assert.equal(toggle.writes[0].args.action, "toggle-check-box");
  assert.equal(toggle.writes[0].args.expectedWindowTitle, title);
  assert.equal(toggle.writes[0].args.expectedCasePath, file);
  assert.equal(toggle.writes[0].args.expectedInputTick, 101);
  assert.equal(toggle.writes[0].args.expectedChecked, false);
  assert.equal(toggle.calls.filter(call => call.op === "window_context").length, 2);

  const unchanged = fixture({ pages: [checked, checked] });
  const noop = await unchanged.run("ustva_set_flag", { ...flag, expectedBefore: true });
  assert.equal(noop.ok, true, JSON.stringify(noop));
  assert.equal(noop.mutationStarted, false);
  assert.equal(noop.ustva.effects.taxDataChanged, false);
  assert.deepEqual(unchanged.writes, []);

  const change = fixture({ pages: [snapshot(), snapshot({ paid: "30,00", balance: "70,00", dirty: true })] });
  const result = await change.run("ustva_change_value", amount);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.feld.nachher, "30,00");
  assert.equal(change.writes[0].args.action, "replace-edit-text");
  assert.equal(change.writes[0].args.expectedValue, "0,00");
  assert.equal(change.writes.length, 1);
  assert.deepEqual(change.workers, []);
  const open = fixture({ pages: [snapshot(), snapshot({ page: "Abziehbare Vorsteuer" })] });
  const opened = await open.run("ustva_open_section", section);
  assert.equal(opened.ok, true, JSON.stringify(opened));
  assert.equal(opened.ueberschriftNachher, "Abziehbare Vorsteuer");
  assert.equal(open.writes[0].args.action, "press");
  assert.equal(open.writes.length, 1);
  assert.deepEqual(open.workers, []);

  const alternate = title.replace("synthetic.Gew2025", "other\\synthetic.Gew2025");
  const shortened = title.slice(0, title.indexOf(":\\") + 3) + ".../synthetic.Gew2025";
  for (const [operation, args, options, expected] of [
    ["ustva_set_flag", { ...flag, expectedCaseHash: "0".repeat(64) }, {}, "case-mismatch"],
    ["ustva_set_flag", flag, { contexts: [{ ...context, title: alternate }] }, "case-mismatch"],
    ["ustva_set_flag", flag, { contexts: [{ ...context, title: shortened, exactLaunchCase: false }] }, "case-mismatch"],
    ["ustva_set_flag", flag, { contexts: [{ ...context, title: shortened, windowCaseMatch: false }] }, "case-mismatch"],
    ["ustva_set_flag", flag, { contexts: [{ ...context, windowCaseMatch: false }] }, "case-mismatch"],
    ["ustva_set_flag", flag, { pages: [checked] }, "precondition-failed"],
    ["ustva_set_flag", { ...flag, pid: 100 }, {}, "stale-window"],
    ["ustva_set_flag", { ...flag, expectedAfter: false }, {}, "bad-args"],
    ["ustva_set_flag", flag, { pages: [snapshot({ flagName: "ELSTER senden" })] }, "blocked"],
    ["ustva_open_section", section, { pages: [snapshot({ buttonName: "Übermitteln" })] }, "blocked"],
    ["ustva_change_value", amount, { pages: [snapshot({ ro: true })] }, "blocked"],
    ["ustva_change_value", { ...amount, expectedAfter: "40,00" }, {}, "bad-args"],
    ["ustva_change_value", { ...amount, field: "taxable_19_base", manualInputConfirmed: true },
      {}, "manual-amount-scope-unconfirmed"],
    ["ustva_change_value", { ...amount, field: "taxable_19_base", manualInputConfirmed: true,
      acknowledgeSharedManualAmounts: true }, {}, "manual-input-disabled"],
  ]) {
    const denied = fixture(options);
    const refusal = await denied.run(operation, args);
    assert.equal(refusal.ok, false, JSON.stringify(refusal));
    assert.equal(refusal.kind, expected, JSON.stringify(refusal));
    assert.deepEqual(denied.writes, []);
    assert.deepEqual(denied.workers, []);
  }
  for (const [operation, args, options, expected] of [
    ["ustva_set_flag", flag, { pages: [snapshot(), checked], contexts: [context, { ...context, inputTick: 102 }] }, "interference"],
    ["ustva_set_flag", flag, { pages: [snapshot(), checked], contexts: [context, { ...context, title: alternate }] }, "case-mismatch"],
    ["ustva_set_flag", flag, { action: () => { throw new QtNativeAcknowledgmentError("ack lost", "native-timeout",
      { ok: true, mutationAttempted: true }); } }, "native-timeout"],
    ["ustva_change_value", amount, { pages: [snapshot(), snapshot({ paid: "30,00", dirty: true })] }, "postcondition-failed"],
  ]) {
    const interrupted = fixture(options);
    const error = await interrupted.run(operation, args);
    assert.equal(error.kind, expected, JSON.stringify(error));
    assert.equal(error.ok, false);
    assert.equal(error.outcomeUnknown, true);
    assert.equal(error.retryable, false);
    assert.equal(interrupted.writes.length, 1);
    assert.deepEqual(interrupted.workers, []);
  }
} finally {
  unlinkSync(file);
  rmdirSync(root);
}
console.log("OK: Qt UStVA binds the case, field and exact readback without replaying a mutation.");
