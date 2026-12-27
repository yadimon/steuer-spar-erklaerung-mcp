import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiExecutor } from "../dist/api-executor.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { QtNativeAcknowledgmentError } from "../dist/qt-native-client.js";
import { WERTE_INFO_TITLE } from "../dist/qt-native-projections.js";
import { diffResultRows } from "../dist/qt-native-public-results.js";

const root = mkdtempSync(join(tmpdir(), "qt-fields-"));
const file = join(root, "synthetic.GewErfass2026");
const content = "synthetic field binding";
const hash = createHash("sha256").update(content).digest("hex");
const title = "SteuerSparErklärung 2025 - " + file;
const rect = { x: 0, y: 0, w: 1300, h: 800 }, binding = { pid: 44, hwnd: 42 };
const linked = { ...binding, expectedCaseRef: "cases:synthetic.GewErfass2026", expectedCaseHash: hash };
const catalog = loadProductProfile("2025").pageObjectsCatalog.pages;
const pageId = "gew_erfass.allgemeine_angaben_unternehmen", topics = "gew_erfass.themenfilter_umsatzsteuer";
const checkbox = { expectedPage: catalog[topics].heading, aid: ".WeitereAngabenUnternehmen.Lohnsteuer",
  expectedBefore: false, value: true, expectedAfter: true };
const name = { fieldId: "name_unternehmer", expectedBefore: "", value: "Muster", expectedAfter: "Muster" };
const given = { fieldId: "vorname_unternehmer", expectedBefore: "", value: "Test", expectedAfter: "Test" };
const bulk = { ...linked, pageId, fields: [name, given] };
const single = { ...linked, pageId, ...name, trackResults: false };
function snapshot({ field = "", first = "", checked = false, page = pageId, dirty = false, extraValues = {} } = {}) {
  const nodes = [];
  function add(type, aid, extra = {}) {
    const i = nodes.length;
    nodes.push({ i, p: -1, d: 0, rid: "42.42.4." + (i + 1), aid: "window" + aid, name: "", type,
      x: 250, y: 60 + i * 22, w: 120, h: 20, on: true, val: null, ro: null,
      selected: null, checked: null, scroll: null, ...extra });
  }
  add("Group", ".ClientFrameSSE.ClientHeader");
  add("Text", catalog[page].headingAutomationIdRelative, { p: 0, d: 1, name: catalog[page].heading });
  add("Button", ".MainToolBar.tb_sichern", { on: dirty });
  const values = { [name.fieldId]: field, [given.fieldId]: first, ...extraValues };
  for (const [id, definition] of Object.entries(catalog[page].fields)) {
    add(definition.controlType, definition.automationIdRelative, { val: values[id] ?? "", ro: false, checked });
  }
  return { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: 42, windowRect: rect,
    windowEnabled: true, modalBlocked: false, exactMatches: {}, nodes, publicFieldProtocol: 1,
    stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
      valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
const clean = snapshot(), off = snapshot({ page: topics }), on = snapshot({ page: topics, checked: true, dirty: true });
const one = snapshot({ field: "Muster", dirty: true }), two = snapshot({ field: "Muster", first: "Test", dirty: true });
const cleared = snapshot({ dirty: true });
function ack({ action, aid, rid, expectedName, checked, value }) {
  return { receiptAcknowledged: true, durationMs: 2, result: { ok: true, mutationAttempted: true, controllerBound: true,
    action, aid, rid, name: expectedName, checked, value, plainLineEdit: true } };
}
function lost(args) { throw new QtNativeAcknowledgmentError("Lost", "native-mutation-receipt", ack(args).result); }
const werte = { hwnd: 84, pid: 44, title: WERTE_INFO_TITLE, class: "Qt692QWindowIcon", x: 0, y: 0, w: 600, h: 400,
  hung: false, minimized: false, order: 1 };
const resultCells = ["Beobachteter Wert", "Aktuell", "Festgehalten", "Differenz"];
/** One Werte-Info read: a complete model of rows [name, current, held, difference]. */
function results(...rows) {
  const nodes = [{ i: 0, p: -1, d: 0, rid: "42.800", aid: "werte.obj_Wertetabelle", name: "", type: "Table",
    x: 10, y: 40, w: 500, h: 300, on: true, val: null, ro: null, selected: null, checked: null, scroll: null },
  ...resultCells.map((name, i) => ({ ...nodesBase(i + 1, "Header", name), x: 20 + i * 120, y: 45 })),
  // The first model row is on screen; its cells carry the model's exact runtime IDs.
  ...rows[0].map((name, i) => ({ ...nodesBase(i + 5, "DataItem", name), rid: `42.${901 + i}`, x: 20 + i * 120, y: 70 }))];
  return { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: werte.hwnd, windowRect: rect,
    windowEnabled: true, modalBlocked: false, exactMatches: {}, nodes,
    tableProof: { tableAid: nodes[0].aid, tableRid: nodes[0].rid, rowCount: rows.length, columnCount: 5, complete: true,
      canFetchMore: false, incompleteReason: null, headers: ["Intern", ...resultCells], hiddenColumns: [0], hiddenRows: [],
      rows: rows.map((cells, row) => ({ row, rids: cells.concat("x").map((_, i) => `42.${900 + row * 10 + i}`), names: ["Intern", ...cells] })) },
    stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
      valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
function nodesBase(i, type, name) {
  return { i, p: 0, d: 1, rid: "42." + (800 + i), aid: "werte.item", name, type, x: 0, y: 0, w: 100, h: 20, on: true,
    val: null, ro: null, selected: null, checked: null, scroll: null };
}
const details = "window.TaxResultsWidgetSSE.hoverBtnMehrDetails";
/** The main page with the result panel's "Mehr Details" button that opens the Werte-Info. */
function withDetails(page) {
  const nodes = [...page.nodes, { ...page.nodes[0], i: page.nodes.length, rid: "42.42.4.90", aid: details, name: "Mehr Details",
    type: "Button", x: 1100, y: 700 }];
  return { ...page, nodes, stats: { ...page.stats, n: nodes.length } };
}
function fixture(pages, { actions = [ack, ack, ack, ack], desk = { desktop: "Synthetic" }, ticks = [], windowTitle = title,
  values = [], open = false, peers = [], detailsAck = ack } = {}) {
  const writes = [], workers = [], requests = [];
  const editTimes = [], resultTimes = [];
  function resultSnapshot() {
    resultTimes.push(performance.now());
    return values.length > 1 ? values.shift() : values[0];
  }
  const main = { ...binding, title: windowTitle, ...rect, class: "Qt692QWindowIcon", hung: false, minimized: false, order: 0 };
  const shown = () => [main, ...(open ? [werte] : []), ...peers];
  const auxiliary = () => ({ ok: true, controllerBound: true, auxiliaryProtocol: 1, targetHwnd: werte.hwnd, eligible: open, exists: open });
  const responses = {
    window_context: () => ({ ok: true, unique: true, boundMain: true, title: windowTitle, inputTick: ticks.shift() ?? 123,
      windows: [binding], exactLaunchCase: true, windowCaseMatch: null }),
    window_inventory: () => ({ ok: true, windows: shown(), untitledWindows: [],
      visibleWindowCount: shown().length, productWindowCount: shown().length }),
    accessibility_snapshot: params => params?.toolTitle === WERTE_INFO_TITLE ? resultSnapshot() : pages.shift(),
    auxiliary_state: auxiliary,
  };
  const client = {
    binding: { ...binding, ...desk },
    async request(op, params) { requests.push(op); return { result: responses[op](params), durationMs: 1 }; },
    async requestAcknowledged(op, args) {
      writes.push(args);
      if (op === "auxiliary_close") {
        assert.deepEqual(args.windows, shown());
        open = false;
        return { receiptAcknowledged: true, durationMs: 1, result: { ...auxiliary(), exists: true, eligible: true,
          controllerBound: true, accepted: true, mutationAttempted: true } };
      }
      assert.equal(op, "accessibility_action");
      if (args.aid === details) {
        open = true;
        return detailsAck(args);
      }
      editTimes.push(performance.now());
      return actions.shift()(args);
    },
  };
  const run = createApiExecutor({ host: "127.0.0.1", port: 1, profileId: "2025",
    configPath: join(root, "config.json"), caseDir: root, workspaceDir: root,
    resultDir: root, backupsDir: root, documentsDir: root,
  }, async op => { workers.push(op); return { ok: false, kind: "worker-route" }; }, { qtNativeClient: client });
  return { run, writes, workers, requests, editTimes, resultTimes, isOpen: () => open };
}

const estFile = join(root, "synthetic.ESt2025");
const estTitle = "SteuerSparErklärung 2025 - " + estFile;
const fees = "est.sonstige_werbungskosten_fahrten", feeId = "kontofuehrungsgebuehren_pauschal";
const feeBinding = { ...binding, expectedCaseRef: "cases:synthetic.ESt2025", expectedCaseHash: hash, pageId: fees };
const fee = (val, dirty = true) => snapshot({ page: fees, dirty, extraValues: { [feeId]: val } });
writeFileSync(file, content, { flag: "wx" });
writeFileSync(estFile, content, { flag: "wx" });
try {
  const toggle = fixture([off, on]);
  const changed = await toggle.run("toggle", checkbox);
  assert.equal(changed.verified, true, JSON.stringify(changed));
  assert.equal(changed.ungespeichertNachher, true);
  assert.equal(toggle.writes[0].action, "toggle-check-box");
  assert.equal(toggle.writes[0].expectedInputTick, null);
  assert.deepEqual(toggle.workers, []);
  const reversed = fixture([off, on, on, off]);
  const undo = await reversed.run("toggle", { ...checkbox, expectedAfter: false });
  assert.equal(undo.kind, "postcondition-failed");
  assert.equal(undo.rollback.erfolgreich, true);
  assert.deepEqual(reversed.writes.map(w => w.checked), [true, false]);
  const unchanged = fixture([on, on]);
  assert.equal((await unchanged.run("toggle", { ...checkbox, expectedBefore: true })).method, "noop-already-target");
  assert.deepEqual(unchanged.writes, []);
  const topic = fixture([off, on]);
  const flag = await topic.run("toggle", { ...checkbox, ...linked });
  assert.equal(flag.after, true, JSON.stringify(flag));
  assert.equal(topic.writes[0].expectedCasePath, file);
  const first = fixture([clean, one], { desk: {} });
  const edited = await first.run("tracked_set_value", single);
  assert.equal(edited.verified, true, JSON.stringify(edited));
  assert.equal(edited.feld.nachherRaw, "Muster");
  assert.notEqual(edited.epochVorher, edited.epochNachher);
  assert.equal(first.writes[0].expectedInputTick, 123);
  assert.equal(first.writes[0].requirePlainLineEdit, true);
  assert(!JSON.stringify(edited).includes(root));
  const raw = fixture([clean, one]);
  assert.equal((await raw.run("tracked_set_value", { ...linked, expectedPage: catalog[pageId].heading,
    aid: ".AngabenUnternehmen.NameUnternehmen.Text", expectedBefore: "", value: "Muster", expectedAfter: "Muster" })).verified, true);
  assert.equal(raw.writes.length, 1);
  const fail = fixture([clean, off, off, { ...clean, publicFieldProtocol: undefined }]);
  assert.equal((await fail.run("tracked_set_value", { ...single, expectedCaseHash: "0".repeat(64) })).kind, "case-mismatch");
  const mismatch = fixture([]);
  const denied = await mismatch.run("fill_fields", { ...bulk, expectedCaseHash: "0".repeat(64) });
  assert.equal(denied.kind, "case-mismatch");
  assert.equal(denied.mutationStarted, false);
  assert.equal(denied.resultingState, "unchanged");
  assert.equal(denied.cleanupRequired, false);
  assert.equal(denied.outcomeUnknown, false);
  assert.equal(denied.finalReadbackVerified, false);
  assert.equal(denied.finalReadback, null);
  assert.deepEqual(mismatch.writes, []);
  assert.deepEqual(mismatch.workers, []);
  assert.equal((await fail.run("tracked_set_value", { ...single, expectedEpoch: "A".repeat(64) })).kind, "precondition-failed");
  assert.equal((await fail.run("toggle", { ...checkbox, expectedBefore: true })).kind, "precondition-failed");
  assert.equal((await fail.run("toggle", { ...checkbox, rid: "42.123" })).kind, "stale");
  assert.equal((await fail.run("tracked_set_value", single)).kind, "unsupported");
  assert.deepEqual(fail.writes, []);
  assert.deepEqual(fail.workers, []);
  const blocked = fixture([{ ...off, modalBlocked: true }]);
  assert.equal((await blocked.run("toggle", checkbox)).kind, "dialog-open");
  assert.deepEqual(blocked.writes, []);
  const missing = fixture([off]);
  assert.equal((await missing.run("toggle", checkbox)).outcomeUnknown, true);
  assert.equal(missing.writes.length, 1);
  assert.deepEqual(missing.workers, []);
  const interruptedPipe = fixture([off], { actions: [() => { throw new Error("Broken transport"); }] });
  assert.equal((await interruptedPipe.run("toggle", checkbox)).outcomeUnknown, true);
  assert.equal(interruptedPipe.writes.length, 1);
  assert.deepEqual(interruptedPipe.workers, []);
  const refused = fixture([off], { actions: [() => ({ durationMs: 1, receiptAcknowledged: false,
    result: { ok: false, code: "stale", mutationAttempted: false, outcomeUnknown: false } })] });
  assert.equal((await refused.run("toggle", checkbox)).mutationStarted, false);
  assert.equal(refused.writes.length, 1);
  assert.deepEqual(refused.workers, []);
  const duplicate = snapshot({ page: topics });
  duplicate.nodes.push({ ...duplicate.nodes.find(n => n.aid.endsWith(checkbox.aid)), i: duplicate.nodes.length, rid: "42.42.4.99" });
  duplicate.stats.n++;
  const ambiguous = fixture([duplicate]);
  assert.equal((await ambiguous.run("toggle", checkbox)).kind, "ambiguous");
  assert.deepEqual(ambiguous.writes, []);
  const interrupted = fixture([clean, one], { desk: {}, ticks: [123, 123, 456] });
  assert.equal((await interrupted.run("tracked_set_value", single)).kind, "interference");
  assert.equal(interrupted.writes.length, 1);
  assert.deepEqual(interrupted.workers, []);
  const filled = fixture([clean, one, one, two, two]);
  const done = await filled.run("fill_fields", bulk);
  assert.equal(done.resultingState, "completed-verified", JSON.stringify(done));
  assert.equal(done.performance.workerProcessCount, 0);
  assert.equal(done.finalReadbackVerified, true);
  assert.deepEqual(filled.writes.map(w => w.value), ["Muster", "Test"]);
  const address = { art_des_unternehmens: "Beratung", strasse: "Musterstraße", adressergaenzung: "Hinterhaus" };
  const fields = Object.entries(address).map(([fieldId, value]) => ({ fieldId, value, expectedAfter: value, expectedBefore: "" }));
  const stages = fields.map((_, index) => snapshot({ dirty: true, extraValues: Object.fromEntries(Object.entries(address).slice(0, index + 1)) }));
  const company = fixture([clean, stages[0], stages[0], stages[1], stages[1], stages[2], stages[2]]);
  const addressResult = await company.run("fill_fields", { ...bulk, fields });
  assert.equal(addressResult.resultingState, "completed-verified", JSON.stringify(addressResult));
  assert.equal(addressResult.finalReadbackVerified, true);
  assert.deepEqual(company.workers, []);
  assert.deepEqual(company.writes.map(w => [w.action, w.aid, w.requirePlainLineEdit, w.expectedValue, w.value]),
    fields.map(f => ["replace-edit-text", "window" + catalog[pageId].fields[f.fieldId].automationIdRelative, true, "", f.value]));
  for (const step of fields) {
    const changed = snapshot({ dirty: true, extraValues: { [step.fieldId]: step.value } });
    const edit = fixture([clean, changed], { desk: {} });
    const result = await edit.run("tracked_set_value", { ...single, ...step });
    assert.equal(result.verified, true);
    assert.equal(result.feld.nachherRaw, step.value);
    assert.equal(edit.writes[0].expectedInputTick, 123);
    assert.deepEqual(edit.workers, []);
  }
  const modified = fixture([stages[0], snapshot({ dirty: true, extraValues: { ...address, ort: "Musterort" } })]);
  const conflict = await modified.run("tracked_set_value", { ...single, ...fields[1] });
  assert.equal(conflict.kind, "interference");
  assert.equal(conflict.outcomeUnknown, true);
  assert.equal(modified.writes.length, 1);
  assert.deepEqual(modified.workers, []);
  const postcode = fixture([]);
  await postcode.run("fill_fields", { ...bulk, fields: [fields[0], { ...fields[1], fieldId: "postleitzahl" }] });
  assert.deepEqual(postcode.workers, ["bulk_action"]);
  assert.deepEqual(postcode.writes, []);
  const rollback = fixture([clean, one, one, two, two, one, one, cleared, cleared]);
  const bad = await rollback.run("fill_fields", { ...bulk, fields: [name, { ...given, expectedAfter: "Unexpected" }] });
  assert.equal(bad.resultingState, "rolled-back-verified", JSON.stringify(bad));
  assert.equal(bad.failedIndex, 1);
  assert.deepEqual(rollback.writes.map(w => w.value), ["Muster", "Test", "", ""]);
  const broken = fixture([clean, one, one], { actions: [ack, lost] });
  const unknown = await broken.run("fill_fields", bulk);
  assert.equal(unknown.rollback.skippedReason, "failed-action-lost-context");
  assert.equal(unknown.resultingState, "unknown");
  assert.equal(unknown.retryable, false);
  assert.equal(broken.writes.length, 2);
  assert.deepEqual(broken.workers, []);
  const finalChanged = fixture([clean, one, one, two, one]);
  const replaced = await finalChanged.run("fill_fields", bulk);
  assert.equal(replaced.resultingState, "unknown");
  assert.equal(replaced.finalReadbackVerified, false);
  assert.equal(finalChanged.writes.length, 2);
  assert.deepEqual(finalChanged.workers, []);
  const otherEdit = fixture([clean, two]);
  assert.equal((await otherEdit.run("fill_fields", bulk)).resultingState, "unknown");
  assert.equal(otherEdit.writes.length, 1);
  assert.deepEqual(otherEdit.workers, []);
  const interruptedPlan = fixture([clean, one, two]);
  const midPlan = await interruptedPlan.run("fill_fields", bulk);
  assert.equal(midPlan.mutationStarted, true);
  assert.equal(midPlan.failedAction.result.mutationStarted, false);
  assert.equal(midPlan.rollback.skippedReason, "failed-action-lost-context");
  assert.equal(interruptedPlan.writes.length, 1);
  const invalid = fixture([]);
  const refusedPlan = await invalid.run("fill_fields", { ...bulk, fields: [name, { ...given, value: "A\nB" }] });
  assert.equal(refusedPlan.failedIndex, 1);
  assert.equal(refusedPlan.resultingState, "unchanged");
  assert.equal((await invalid.run("tracked_set_value", { ...single, value: "x".repeat(2049) })).kind, "bad-args");
  assert.deepEqual(invalid.workers, []);
  assert.deepEqual(invalid.writes, []);
  const other = fixture([], { desk: {} });
  await other.run("fill_fields", { ...bulk, trackResults: false, fields: [name, { ...given, fieldId: "gruendungsdatum" }] });
  await other.run("toggle", { ...checkbox, aid: ".MainToolBar.tb_pruefer" });
  await other.run("toggle", { ...checkbox, aid: ".MainToolBar.tb_faden" });
  assert.deepEqual(other.workers, ["bulk_action", "toggle", "toggle"]);
  assert.deepEqual(other.writes, []);
  // Like Test-SSEScalarEqual, a changed display form of the same value or an empty cell is no result change.
  const row = (name, current) => ({ beobachteterWert: name, aktuell: current, festgehalten: "", differenz: "" });
  assert.deepEqual(diffResultRows(
    [row("A", "1.234,00"), row("B", "5"), row("C", "x"), row("E", ""), row("F", "-0,00"), row("G", "12,00")],
    [row("A", "1234,00"), row("B", "5,00"), row("C", "X"), row("D", "1"), row("E", " "), row("F", "0"), row("G", "14,00")]),
  [{ name: "D", vorher: null, nachher: "1" }, { name: "G", vorher: "12,00", nachher: "14,00" }]);
  // Result comparison reads the Werte-Info before and 500 ms after each forward commit, like the worker.
  const before = results(["Abgabe", "12,00", "10,00", "2,00"], ["Betrag", "4", "3", "1"]);
  const after = results(["Abgabe", "14,00", "10,00", "4,00"], ["Betrag", "4", "3", "1"]);
  const visible = { ...linked, pageId, ...name };
  for (const [desk, args] of [[{}, visible], [{ desktop: "Synthetic" }, { ...visible, trackResults: true }]]) {
    const seen = fixture([clean, clean, one], { desk, open: true, values: [before, after] });
    const result = await seen.run("tracked_set_value", args);
    assert.equal(result.verified, true, JSON.stringify(result));
    assert.equal(result.ergebnisVerfolgt, true);
    assert.equal(result.ergebnisVollstaendig, true);
    assert.deepEqual(result.ergebnisDiff, [{ name: "Abgabe", vorher: "12,00", nachher: "14,00" }]);
    assert.deepEqual([result.ergebnisZeilenVorher, result.ergebnisZeilenNachher], [2, 2]);
    assert.equal(result.ergebnisFensterGeschlossen, true);
    assert.equal(seen.isOpen(), true);
    assert.deepEqual(seen.writes.map(w => w.value), ["Muster"]);
    assert.deepEqual(seen.workers, []);
  }
  const opened = fixture([clean, withDetails(clean), clean, one, one, two, two], { desk: {}, values: [before, before, after, after] });
  const plan = await opened.run("fill_fields", bulk);
  assert.equal(plan.resultingState, "completed-verified", JSON.stringify(plan));
  assert.deepEqual(plan.completed.map(item => item.result.ergebnisDiff.length), [1, 0]);
  assert.equal(opened.resultTimes.length, 4);
  assert.equal(opened.editTimes.length, 2);
  assert.ok(opened.resultTimes[2] - opened.editTimes[0] >= 500);
  assert.ok(opened.resultTimes[3] - opened.editTimes[1] >= 500);
  assert.deepEqual(plan.completed.map(item => item.result.ergebnisFensterGeschlossen), [true, true]);
  assert.equal(plan.ergebnisFensterGeschlossen, true);
  assert.deepEqual(opened.writes.map(w => w.action ?? "auxiliary_close"), ["press", "replace-edit-text", "replace-edit-text",
    "auxiliary_close"]);
  assert.equal(opened.isOpen(), false);
  assert.deepEqual(opened.workers, []);
  // A press receipt for another button leaves the Werte-Info possibly open: never "unchanged".
  const misnamed = fixture([clean, withDetails(clean)], { desk: {}, detailsAck: args => ack({ ...args, rid: "42.42.4.91" }) });
  const misnamedResult = await misnamed.run("tracked_set_value", visible);
  assert.deepEqual([misnamedResult.ok, misnamedResult.kind, misnamedResult.outcomeUnknown, misnamedResult.resultingState],
    [false, "native-contract", true, "unknown"], JSON.stringify(misnamedResult));
  assert.deepEqual(misnamed.writes.map(w => w.aid), [details]);
  assert.deepEqual(misnamed.workers, []);
  const noButton = fixture([clean, clean], { desk: {} });
  const unopened = await noButton.run("tracked_set_value", visible);
  assert.equal(unopened.kind, "precondition-failed");
  assert.equal(unopened.mutationStarted, false);
  assert.equal(unopened.resultingState, "unchanged");
  assert.deepEqual(noButton.writes, []);
  assert.deepEqual(noButton.workers, []);
  // A failed precondition opens nothing, as in the worker.
  const stale = fixture([clean, clean], { desk: {} });
  const staleResult = await stale.run("tracked_set_value", { ...visible, expectedBefore: "Alt" });
  assert.equal(staleResult.kind, "precondition-failed");
  assert.equal(staleResult.ergebnisVerfolgt, undefined);
  assert.deepEqual(stale.writes, []);
  assert.equal(stale.isOpen(), false);
  // Another tool window could keep our comparison open: the worker decides before anything is dispatched.
  const manager = { ...werte, hwnd: 126, order: 2, title: "BelegManager", w: 800, h: 600 };
  const crowded = fixture([clean], { desk: {}, peers: [manager] });
  await crowded.run("tracked_set_value", visible);
  assert.deepEqual(crowded.workers, ["tracked_set_value"]);
  assert.deepEqual(crowded.writes, []);
  // An incomplete reread fails the step and restores the own value; the opened window is closed again.
  const partial = results(["Abgabe", "14,00", "10,00", "9,00"]);
  const reverted = fixture([clean, withDetails(clean), clean, one, one, cleared], { desk: {}, values: [before, before, partial] });
  const unproven = await reverted.run("tracked_set_value", visible, 5000);
  assert.equal(unproven.kind, "postcondition-failed", JSON.stringify(unproven));
  assert.equal(unproven.ergebnisVollstaendig, false);
  assert.equal(unproven.resultingState, "rolled-back-verified");
  assert.equal(unproven.ergebnisFensterGeschlossen, true);
  assert.deepEqual(reverted.writes.map(w => w.action ?? "auxiliary_close"),
    ["press", "replace-edit-text", "replace-edit-text", "auxiliary_close"]);
  assert.equal(reverted.isOpen(), false);
  // An unreadable baseline closes the window it opened and reports that nothing changed.
  const blind = fixture([clean, withDetails(clean)], { desk: {}, values: [partial, partial] });
  const unread = await blind.run("tracked_set_value", visible, 5000);
  assert.equal(unread.kind, "precondition-failed", JSON.stringify(unread));
  assert.equal(unread.outcomeUnknown, false);
  assert.equal(unread.resultingState, "unchanged");
  assert.deepEqual(blind.writes.map(w => w.action ?? "auxiliary_close"), ["press", "auxiliary_close"]);
  assert.equal(blind.isOpen(), false);
  // Proven currency edits keep SSE's own display form; other input stays with the worker.
  for (const value of ["18,00", "1.234,00"]) {
    const currency = fixture([fee("16,00", false), fee(value), fee(value)], { windowTitle: estTitle });
    const written = await currency.run("fill_fields", { ...feeBinding,
      fields: [{ fieldId: feeId, expectedBefore: "16,00", value, expectedAfter: value }] });
    assert.equal(written.resultingState, "completed-verified", JSON.stringify(written));
    assert.equal(written.completed[0].result.valueKind, "currency");
    assert.deepEqual(currency.writes.map(w => [w.action, w.requirePlainLineEdit, w.expectedValue, w.value]),
      [["replace-edit-text", true, "16,00", value]]);
    assert.deepEqual(currency.workers, []);
  }
  const reformatted = fixture([], { windowTitle: estTitle });
  for (const [value, expectedAfter] of [["18", "18,00"], ["1234,00", "1.234,00"], ["18,0", "18,0"], ["-18,00", "-18,00"]]) {
    await reformatted.run("fill_fields", { ...feeBinding, fields: [{ fieldId: feeId, expectedBefore: "16,00", value, expectedAfter }] });
  }
  await reformatted.run("fill_fields", { ...feeBinding, pageId: "est.private_kranken_pflegeversicherung",
    fields: [{ fieldId: "erstattungen", expectedBefore: "", value: "18,00", expectedAfter: "18,00" }] });
  assert.deepEqual(reformatted.workers, Array(5).fill("bulk_action"));
  assert.deepEqual(reformatted.writes, []);
} finally {
  unlinkSync(estFile);
  unlinkSync(file);
  rmdirSync(root);
}
process.stdout.write("Qt public fields verified with independent snapshots and guarded reverse steps.\n");
