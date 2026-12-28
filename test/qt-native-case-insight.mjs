import assert from "node:assert/strict";
import { projectCaseChanges, projectCaseChecker } from "../dist/case-insight-projection.js";
import { CaseModelShapeError } from "../dist/case-model-projection.js";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { executeQtNativeCaseChanges, executeQtNativeCaseChecker } from "../dist/qt-native-case-insight.js";
import { testCaseFileStatus } from "./qt-native-case-file-status.mjs";
import { testCaseContentVersions } from "./qt-native-case-content-versions.mjs";
import { testCaseFileVersion } from "./qt-native-case-file-version.mjs";
import { testCaseNavigationSettings } from "./qt-native-case-navigation-settings.mjs";

// The projections and both executors run for real; only the Qt transport and the vendor model are synthetic.
const profile = loadProductProfile("2025");
const binding = { pid: 7, hwnd: 42 };
const title = "Synthetic case";
const window_context = { ok: true, windows: [binding], boundMain: true, unique: true, title, inputTick: 21,
  exactLaunchCase: false, windowCaseMatch: null };
const node = (path, caption, children = []) => ({ caption, name: path.split(".").at(-1), node_type: "NODE", path, has_red_thread: true,
  content_info: { type: "DIALOG", dialog: "Dlg" }, children });
const outline = {
  $schema: "./navigation.schema.json", version: "1.6", node_type: "ROOT", path: "/", name: "", caption: "", selected: "/.tdlFirm",
  content_info: { type: "NONE" }, children: [
    node("/.tdlFirm", "Company"),
    node("/.tdlCosts", "Costs", [node("/.tdlCosts.tdlBank", "Bank charges")]),
    node("@(1)/.tdlWork", "Employee B"),
    node("/.tdlSend", "ELSTER-Versand", [node("/.tdlSend.tdlBase", "Base data")]),
  ],
};
const places = [{ path: "/.tdlFirm", navigationPath: ["Company"] }, { path: "/.tdlCosts.tdlBank", navigationPath: ["Costs", "Bank charges"] }];
const message = (id, type, caption, text, targets) => ({ caption, content_caption: caption, id, is_elster_message: false, message: text,
  navigation_captions: [], noticed: false, source_type: "Schema", type, ...(targets && { targets }) });
const pageTarget = (caption, navigation_path, captions, content_path = "") => ({ caption, content_caption: "", content_path,
  goto_rep: "{" + navigation_path + "}", navigation_captions: captions, navigation_path });
const checker = {
  $schema: "./tax_checker.schema.json", version: "1.4", state: "UnNoticedMessagesAvailable", state_message: "", messages: [
    message("/.Inspect.Warn.Bank", "Warning", "Bank charges missing?", "First line.\r\nSecond line. <P>New »paragraph«.<BR>Last line. ",
      [pageTarget("Enter bank charges", "/.tdlCosts.tdlBank", ["Bank charges", "Costs"], "/.Bank.Tab.(1).Amount")]),
    message("/.Inspect.Warn.Work", "Warning", "Work at home (B)", "Text", [pageTarget("Open", "@(1)/.tdlWork", ["Employee B"])]),
    message("/.Inspect.Warn.Send", "Warning", "Before sending", "Text", [pageTarget("Open", "/.tdlSend.tdlBase", ["Base data", "ELSTER-Versand"])]),
    // A page the case does not offer right now is named by its captions only.
    message("/.Inspect.Warn.Gone", "Warning", "Closed topic", "Text", [pageTarget("Open", "/.tdlGone.tdlPage", ["Page", "Gone"])]),
    message("/.Inspect.Info.Compare", "Info", "Compare with last year", "", [{ caption: "Open comparison", command: "ShowDocumentCompare",
      content_caption: "" }, { caption: "Only a caption", content_caption: "" }]),
    { ...message("/.Inspect.Info.Plain", "Info", "No target", "\r\nPlain text.\r\n \r\nMore."), noticed: true, is_elster_message: true },
  ],
};
const changes = { Redo: [{ AppCmd: { GotoRep: "{/.tdlFirm->/.Firm.Name}" }, Description: "Eingabe: Example" }], Undo: [
  { AppCmd: { GotoRep: "{/.tdlCosts.tdlBank->/.Bank.Tab.(3).Amount}" }, Description: "Eingabe: 0,17 €" },
  { AppCmd: { GotoRep: "{/.tdlCosts.tdlBank->/.Bank.Tab.(3).Text}" }, Description: "Neue Zeile: Eingabe: Row " },
  { AppCmd: { GotoRep: "{/.tdlSend.tdlBase->/.Base.Name}" }, Description: "Eingabe: Sender" },
  { AppCmd: { GotoRep: "{/.tdlGone->/.Gone.Field}" }, Description: "Eingabe: elsewhere" },
  { AppCmd: { GotoRep: "{@(1)/.tdlWork}" }, Description: "Seite geleert" },
  { Description: "Without a place" }] };

async function trial(run, args, { extensions = { caseModel: true, caseInsight: true }, reply = {} } = {}) {
  const calls = [];
  const client = {
    binding, extensionsAvailable: extensions,
    async request(op, params) {
      calls.push([op, params]);
      const head = { ok: true, controllerBound: true, mutationAttempted: false, ...binding };
      const responses = { window_context, case_model: { ...head, caseModelProtocol: 1, outline, pages: [] },
        case_insight: { ...head, caseInsightProtocol: 1, ...(params.checker && { checker }),
          ...(params.changes && { changes, canUndo: true, canRedo: true }), ...reply } };
      return { result: structuredClone(responses[op]), durationMs: 1 };
    },
  };
  return { result: await run(client, args, 5000, undefined, profile), calls };
}

// Checker projection: plain text, lower-case kinds, targets tied to known pages.
const projected = projectCaseChecker(checker, places);
assert.deepEqual([projected.modelVersion, projected.state, "stateMessage" in projected, projected.messages.length],
  ["1.4", "UnNoticedMessagesAvailable", false, 6]);
assert.deepEqual(projected.messages[0], { id: "/.Inspect.Warn.Bank", type: "warning", caption: "Bank charges missing?",
  message: "First line.\nSecond line.\n\nNew »paragraph«.\nLast line.", elster: false, noticed: false, source: "schema",
  targets: [{ caption: "Enter bank charges", path: "/.tdlCosts.tdlBank", navigationPath: ["Costs", "Bank charges"],
    field: "/.Bank.Tab.(1).Amount" }] });
assert.deepEqual(projected.messages[3].targets, [{ caption: "Open", navigationPath: ["Gone", "Page"] }]);
assert.deepEqual(projected.messages[4].targets, [{ caption: "Open comparison", command: "ShowDocumentCompare" }, { caption: "Only a caption" }]);
assert.deepEqual([projected.messages[5].message, projected.messages[5].noticed, projected.messages[5].elster, projected.messages[5].targets],
  ["Plain text.\n\nMore.", true, true, []]);
assert.equal(projectCaseChecker({ ...checker, state_message: " Checked. " }, places).stateMessage, "Checked.");
for (const broken of [null, [], { ...checker, version: "one" }, { ...checker, state: "" }, { ...checker, messages: {} },
  { ...checker, messages: [{ ...checker.messages[0], id: "" }] }, { ...checker, messages: [{ ...checker.messages[0], type: "Very bad" }] },
  { ...checker, messages: [{ ...checker.messages[0], noticed: "no" }] }, { ...checker, messages: [{ ...checker.messages[0], targets: [7] }] },
  { ...checker, messages: [{ ...checker.messages[4], targets: [{ caption: "x", command: "rm -rf" }] }] },
  { ...checker, messages: [{ ...checker.messages[0], targets: [{ caption: "x", navigation_captions: [7] }] }] }]) {
  assert.throws(() => projectCaseChecker(broken, places), CaseModelShapeError);
}

// Undo list projection: newest first, the place split into page and field.
const listed = projectCaseChanges(changes, places);
assert.deepEqual(listed.changes.slice(0, 2), [
  { description: "Eingabe: 0,17 €", path: "/.tdlCosts.tdlBank", navigationPath: ["Costs", "Bank charges"], field: "/.Bank.Tab.(3).Amount" },
  { description: "Neue Zeile: Eingabe: Row", path: "/.tdlCosts.tdlBank", navigationPath: ["Costs", "Bank charges"], field: "/.Bank.Tab.(3).Text" }]);
assert.deepEqual(listed.changes.slice(2), [{ description: "Eingabe: Sender" }, { description: "Eingabe: elsewhere" },
  { description: "Seite geleert" }, { description: "Without a place" }]);
assert.deepEqual(listed.redo, [{ description: "Eingabe: Example", path: "/.tdlFirm", navigationPath: ["Company"], field: "/.Firm.Name" }]);
assert.deepEqual(projectCaseChanges({ Redo: [], Undo: [] }, places), { changes: [], redo: [] });
for (const broken of [null, [], { Undo: {} }, { Undo: [7] }, { Undo: [{ Description: 7 }] }, { Undo: [{ AppCmd: "x", Description: "x" }] },
  { Redo: [{ AppCmd: { GotoRep: 7 }, Description: "x" }] }, { Undo: [{ AppCmd: { GotoRep: "/.tdlFirm" }, Description: "x" }] }]) {
  assert.throws(() => projectCaseChanges(broken, places), CaseModelShapeError);
}

await testCaseFileStatus(trial);
await testCaseContentVersions(trial);
await testCaseFileVersion(trial);
await testCaseNavigationSettings(trial);

// case_checker: the outline first, then the checker alone; transmission targets are marked.
const read = await trial(executeQtNativeCaseChecker, {});
assert.deepEqual(read.calls.map(([op]) => op), ["window_context", "case_model", "case_insight"]);
assert.deepEqual(read.calls[2][1], { expectedRootHwnd: 42, expectedPid: 7, title, checker: true, changes: false });
assert.deepEqual([read.result.ok, read.result.backend, read.result.modelVersion, read.result.state, read.result.count],
  [true, "qt", "1.4", "UnNoticedMessagesAvailable", 6]);
assert.deepEqual(read.result.messages.map(entry => entry.targets.map(target => [target.path, target.gesperrt])), [
  [["/.tdlCosts.tdlBank", undefined]], [["@(1)/.tdlWork", undefined]], [["/.tdlSend.tdlBase", true]], [[undefined, undefined]],
  [[undefined, undefined], [undefined, undefined]], []]);
assert.deepEqual(read.result.messages[2].targets[0].navigationPath, ["ELSTER-Versand", "Base data"]);

// case_changes: the undo stack alone, with the pages of the open case.
const log = await trial(executeQtNativeCaseChanges, { hwnd: 42 });
assert.deepEqual(log.calls[2][1], { expectedRootHwnd: 42, expectedPid: 7, title, checker: false, changes: true });
assert.deepEqual([log.result.ok, log.result.backend, log.result.canUndo, log.result.canRedo, log.result.count, log.result.redoCount],
  [true, "qt", true, true, 6, 1]);
assert.deepEqual(log.result.changes.map(entry => [entry.description, entry.path, entry.field, entry.gesperrt]), [
  ["Eingabe: 0,17 €", "/.tdlCosts.tdlBank", "/.Bank.Tab.(3).Amount", undefined],
  ["Neue Zeile: Eingabe: Row", "/.tdlCosts.tdlBank", "/.Bank.Tab.(3).Text", undefined],
  ["Eingabe: Sender", "/.tdlSend.tdlBase", "/.Base.Name", true], ["Eingabe: elsewhere", undefined, undefined, undefined],
  ["Seite geleert", "@(1)/.tdlWork", undefined, undefined], ["Without a place", undefined, undefined, undefined]]);
assert.deepEqual(log.result.redo, [{ description: "Eingabe: Example", path: "/.tdlFirm", navigationPath: ["Company"], field: "/.Firm.Name" }]);

// Refusals: every doubt about the bridge or its reply ends the read; nothing was changed.
const refused = async (run, args, options) => {
  const { result, calls } = await trial(run, args, options);
  return [result.ok, result.kind, result.outcomeUnknown, calls.length];
};
for (const run of [executeQtNativeCaseChecker, executeQtNativeCaseChanges]) {
  assert.deepEqual(await refused(run, {}, { extensions: { caseModel: true, caseInsight: false } }), [false, "native-unsupported", false, 0]);
  assert.deepEqual(await refused(run, { hwnd: 43 }), [false, "stale-window", undefined, 0]);
  assert.deepEqual(await refused(run, {}, { reply: { ok: false, code: "case-model-stale", error: "changed" } }),
    [false, "case-model-stale", false, 3]);
  assert.deepEqual(await refused(run, {}, { reply: { ok: false, code: "Not A Code" } }), [false, "native-incomplete", false, 3]);
  assert.deepEqual(await refused(run, {}, { reply: { mutationAttempted: true } }), [false, "native-contract", false, 3]);
  assert.deepEqual(await refused(run, {}, { reply: { caseInsightProtocol: 2 } }), [false, "native-contract", false, 3]);
  assert.deepEqual(await refused(run, {}, { reply: { hwnd: 43 } }), [false, "native-contract", false, 3]);
}
assert.deepEqual(await refused(executeQtNativeCaseChecker, {}, { reply: { checker: null } }), [false, "native-contract", false, 3]);
assert.deepEqual(await refused(executeQtNativeCaseChanges, {}, { reply: { changes: null } }), [false, "native-contract", false, 3]);
assert.deepEqual(await refused(executeQtNativeCaseChanges, {}, { reply: { canUndo: 1 } }), [false, "native-contract", false, 3]);

// Both tools take the window and nothing else.
for (const operation of ["case_checker", "case_changes"]) {
  assert.deepEqual(parseApiOperationArgs(operation, {}), {});
  assert.deepEqual(parseApiOperationArgs(operation, { hwnd: 42 }), { hwnd: 42 });
  assert.throws(() => parseApiOperationArgs(operation, { update: true }));
}

process.stdout.write("Qt-Fallmodell: Prüfhinweise und Rückgängig-Liste synthetisch bestanden.\n");
