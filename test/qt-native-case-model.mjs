import assert from "node:assert/strict";
import {
  CaseModelShapeError, isCaseNoteText, isCasePagePath, isCaseSearchText, projectCaseOutline, projectCasePage, projectCaseSummary,
} from "../dist/case-model-projection.js";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { executeQtNativeCaseOutline, executeQtNativeCaseRead } from "../dist/qt-native-case-model.js";
import { testCasePageStatus } from "./qt-native-case-page-status.mjs";
import { testCaseExplanations } from "./qt-native-case-explanations.mjs";
import { testCasePageTopics } from "./qt-native-case-page-topics.mjs";
import { testCasePageActivation } from "./qt-native-case-page-activation.mjs";
import { testCaseFilterDetails } from "./qt-native-case-filter-details.mjs";
import { testCasePageNotes } from "./qt-native-case-page-notes.mjs";

// The projections and both executors run for real; only the Qt transport and the vendor model are synthetic.
const profile = loadProductProfile("2025");
const binding = { pid: 7, hwnd: 42 };
const title = "Synthetic case";
const window_context = { ok: true, windows: [binding], boundMain: true, unique: true, title, inputTick: 21,
  exactLaunchCase: false, windowCaseMatch: null };
const node = (path, caption, node_type, type, extra = {}, children = []) => ({
  caption, name: path.split(".").at(-1), node_type, path, has_red_thread: true,
  content_info: { type, ...(type === "DIALOG" && { dialog: "Dlg" + caption.replace(/\W/gu, "") }) }, ...extra, children,
});
const outline = {
  $schema: "./navigation.schema.json", version: "1.6", node_type: "ROOT", path: "/", name: "", caption: "", selected: "/.tdlFirm",
  binary_file_info: { name: "X:\\private\\place\\model.bin" }, content_info: { type: "NONE" }, children: [
    node("/.tdlFirm", "Company", "NODE", "DIALOG", { has_data: true }),
    node("/.tdlCars", "Vehicles (1)", "MULTI", "GUIDE", {}, [
      node("/.tdlCars.(1)", "Estate car", "RECORD", "DIALOG", { has_data: true }, [
        node("/.tdlCars.(1).tdlCost", "Running costs", "NODE", "DIALOG", { has_data: false }),
      ]),
      node("/.tdlCars.tdlSum", "Summary", "MULTI_OVERVIEW", "GUIDE"),
    ]),
    node("/.tdlTopics", "Topics", "NODE", "FILTER_ITEMS"),
    node("@(1)/.tdlWork", "Employee B", "NODE", "DIALOG", { person: "PersonB", has_data: false }),
    node("/.tdlCarsOld", "Former vehicles", "NODE", "NONE", {}, [
      node("@(0)/.tdlCarsOld.(1)", "Van", "RECORD", "DIALOG", { person: "PersonA", has_data: true }),
      node("/.tdlCarsOld.(10)", "Truck", "RECORD", "DIALOG", { has_data: false }),
    ]),
    node("/.tdlSend", "ELSTER-Versand", "NODE", "DIALOG", { has_data: false }, [
      node("/.tdlSend.tdlBase", "Base data", "NODE", "DIALOG", { has_data: true }),
    ]),
  ],
};
const label = caption => ({ node_type: "LABEL", name: "Caption", caption, path: "/.x.Caption" });
const input = (node_type, name, extra = {}) => ({ node_type, name, path: "/.Dlg." + name, is_writable: true, input_type: "Text", ...extra });
const group = (...children) => ({ node_type: "GROUP", name: "Group", path: "/.Dlg.Group", children });
const dialog = {
  $schema: "./dialog.schema.json", version: "1.19", node_type: "DIALOG", caption: "Company details", name: "DlgCompany",
  navigation_path: "/.tdlFirm", binary_file_info: { name: "X:\\private\\place\\dialog.bin" }, children: [
    group(label("Name"), input("LINEEDIT", "Name", { value: "Example Ltd" })),
    group(label("Street, number"), input("LINEEDIT", "Street", { value: "Main Road" }),
      input("LINEEDIT", "Number", { caption: "Number", value: "1" })),
    group(label("Turnover"), input("CURRENCY", "Turnover", { value: "1.234,50", current_value: 1234.5, units: "€", input_type: "Numeric" })),
    group(label("Founded"), input("DATEEDIT", "Founded", { value: "01.02.2020", is_readonly: true })),
    group(label("Legal form"), input("COMBOBOX", "Form", { value: "Sole trader", listitems: ["Sole trader", "Partnership"] })),
    group(label("Small business"), input("CHECKBOX", "Small", { is_checked: true, value: true })),
    group(label("Accounting"), { ...input("RADIOGROUP", "Method"), children: [
      { node_type: "RADIOITEM", name: "A", caption: "Cash basis", is_checked: false },
      { node_type: "RADIOITEM", name: "B", caption: "Accrual basis", is_checked: true }] }),
    group(label("Access code"), input("LINEEDIT", "Code", { value: "do-not-show", input_type: "Password" })),
    group(label("Number code"), input("NUMEDIT", "Pin", { value: "424242", current_value: 424242, input_type: "Password" })),
    group(label("Insurance"), { node_type: "TABLE", name: "Tab", path: "/.Dlg.Tab", is_writable: true,
      columns: [{ node_type: "TABLECOL", name: "Text", caption: "Description" }, { node_type: "TABLECOL", name: "Amount", caption: "Amount" },
        { node_type: "TABLECOL", name: "Paid", caption: "Paid" }, { node_type: "TABLECOL", name: "Secret", caption: "Secret" }],
      children: [
        { node_type: "TABLEROW", name: "(1)", path: "/.Dlg.Tab.(1)", children: [
          input("LINEEDIT", "Text", { value: "Liability" }), input("CURRENCY", "Amount", { value: "777,33" }),
          input("CHECKBOX", "Paid", { is_checked: false }), input("LINEEDIT", "Secret", { value: "do-not-show", input_type: "Password" }),
          { node_type: "VALIDATION", name: "val1", path: "/.Dlg.Tab.(1).val1", caption: "Incomplete", message: "Row is incomplete.",
            validation_type: "WARNING", target: { content_path: "/.Dlg.Tab.(1).Text", navigation_path: "" } }] },
        { node_type: "TABLEROW", name: "(2)", path: "/.Dlg.Tab.(2)", is_virtual: true, children: [
          input("LINEEDIT", "Text", { value: "" }), input("CURRENCY", "Amount", { value: "" }), input("CHECKBOX", "Paid", { is_checked: false })] },
      ] }),
    group({ node_type: "BUTTON", name: "Edit", caption: "Edit", path: "/.Dlg.Edit", target: { navigation_path: "/.tdlCars", content_path: "" } },
      { node_type: "BUTTON", name: "Web", caption: "Open site", path: "/.Dlg.Web", commands: [{ name: "OpenUrl" }],
        target: { navigation_path: "", content_path: "" } }),
  ],
};
const guide = { $schema: "./guide.schema.json", topic_name: "Overview", parameters: null };
// A list page names the heading the program shows for it.
const listGuide = { $schema: "./guide.schema.json", topic_name: "Multi", parameters: [{ CaptionText: "Vehicles ", ButtonTextNeu: "Add vehicle" }] };
const filter = { $schema: "./filter_items.schema.json", version: "1.1", caption: "Topics", description: "Choose what applies.",
  filter_items: [{ caption: "Vehicles", path: "/.tdlCars", is_active: true, is_assigned: false, is_deactivatable: true }] };
const contents = { "/.tdlFirm": dialog, "/.tdlCars": guide, "/.tdlTopics": filter, "/.tdlSend.tdlBase": dialog, "/.tdlSend": dialog };

// The counters as the program names them.
const counters = { NumberOfErrors: 1, NumberOfInfos: 4, NumberOfMarkedAsUnready: 2, NumberOfNodesWithOldData: 3, NumberOfNotes: 5,
  NumberOfSections: 18, NumberOfVisitedSections: 17, NumberOfWarnings: 6 };
const counted = { sections: 18, visitedSections: 17, errors: 1, warnings: 6, infos: 4, notes: 5, markedUnready: 2, withOldData: 3 };

// The notes the user left: on the company page, on a vehicle and inside the transmission area.
const noteTexts = { "/.tdlFirm": "Ask for the receipt\nbefore sending", "/.tdlCars.(1)": "Sold in May", "/.tdlSend.tdlBase": "private" };
const allOn = { caseModel: true, caseText: true, caseSummary: true, caseNote: true };

// `slices` are the parts of one search, keyed by the entry each call starts at: what it found and where the next continues.
async function trial(run, args, { model = outline, extensions = allOn, reply = {}, pages = contents, matches = [], notes = noteTexts,
  slices = { 0: { matches } }, later = {} } = {}) {
  const calls = [];
  const client = {
    binding, extensionsAvailable: extensions,
    async request(op, params) {
      calls.push([op, params]);
      const found = (params.paths ?? []).map(path => ({ path, found: path in pages, ...(path in pages && { content: pages[path] }),
        ...(params.notes === true && path in pages && path in notes && { note: notes[path] }) }));
      const responses = { window_context, case_model: { ok: true, controllerBound: true, mutationAttempted: false, caseModelProtocol: 1,
        ...binding, outline: model, pages: found, ...("text" in params && slices[params.searchFrom ?? 0]),
        ...(params.summary === true && { summary: counters }), ...(params.notes === true && { notes: Object.keys(notes) }), ...reply,
        ...("searchFrom" in params && later) } };
      return { result: structuredClone(responses[op]), durationMs: 1 };
    },
  };
  return { result: await run(client, args, 5000, undefined, profile), calls };
}

// Paths: plain, one of two persons, and everything that is no model path.
assert.deepEqual(["/.tdlA", "@(0)/.tdlA.(12).tdlB", "@(1)/.x"].map(isCasePagePath), [true, true, true]);
assert.deepEqual(["/", "tdlA", "/.tdl A", "/.tdlÄ", "@(2)/.tdlA", "/." + "a".repeat(600), 7, undefined].map(isCasePagePath),
  Array(8).fill(false));

// Outline projection: program order, caption chains, kinds, data flags and persons.
const projected = projectCaseOutline(outline);
assert.equal(projected.modelVersion, "1.6");
assert.equal(projected.current, "/.tdlFirm");
assert.deepEqual(projected.pages.map(page => page.path), ["/.tdlFirm", "/.tdlCars", "/.tdlCars.(1)", "/.tdlCars.(1).tdlCost",
  "/.tdlCars.tdlSum", "/.tdlTopics", "@(1)/.tdlWork", "/.tdlCarsOld", "@(0)/.tdlCarsOld.(1)", "/.tdlCarsOld.(10)", "/.tdlSend",
  "/.tdlSend.tdlBase"]);
assert.deepEqual(projected.pages[3], { path: "/.tdlCars.(1).tdlCost", caption: "Running costs",
  navigationPath: ["Vehicles (1)", "Estate car", "Running costs"], kind: "page", content: "dialog", dialog: "DlgRunningcosts", hasData: false });
assert.deepEqual(projected.pages.map(page => page.kind + "/" + page.content), ["page/dialog", "list/guide", "entry/dialog", "page/dialog",
  "summary/guide", "page/filter", "page/dialog", "page/none", "entry/dialog", "entry/dialog", "page/dialog", "page/dialog"]);
assert.equal(projected.pages[6].person, "B");
assert.equal("hasData" in projected.pages[1], false);
assert.doesNotMatch(JSON.stringify(projected), /private|binary_file_info/u);
for (const broken of [null, [], { ...outline, node_type: "NODE" }, { ...outline, selected: "/.tdlGone" },
  { ...outline, children: [node("/.tdlA", "A", "NODE", "DIALOG"), node("/.tdlB", "B", "STRANGE", "DIALOG")] },
  { ...outline, children: [node("relative", "A", "NODE", "DIALOG")] },
  { ...outline, children: [node("/.tdlA", "A", "NODE", "DIALOG", { has_data: "yes" })] }]) {
  assert.throws(() => projectCaseOutline(broken), CaseModelShapeError);
}

// Page projection: labels from the group's label line, typed values, tables without the entry row.
const page = projectCasePage(dialog);
assert.deepEqual([page.content, page.caption, page.dialog], ["dialog", "Company details", "DlgCompany"]);
assert.deepEqual(page.fields.map(field => [field.type, field.label, field.value, field.writable]), [
  ["text", "Name", "Example Ltd", true], ["text", "Street, number", "Main Road", true], ["text", "Street, number: Number", "1", true],
  ["currency", "Turnover", "1.234,50", true], ["date", "Founded", "01.02.2020", false], ["choice", "Legal form", "Sole trader", true],
  ["checkbox", "Small business", true, true], ["radio", "Accounting", "Accrual basis", true], ["text", "Access code", null, true],
  ["number", "Number code", null, true]]);
assert.equal("number" in page.fields[9], false);
assert.deepEqual([page.fields[3].number, page.fields[3].unit], [1234.5, "€"]);
assert.deepEqual(page.fields[5].options, ["Sole trader", "Partnership"]);
assert.deepEqual(page.fields[7].options, ["Cash basis", "Accrual basis"]);
assert.doesNotMatch(JSON.stringify(page), /do-not-show|424242|private/u);
assert.deepEqual(page.tables, [{ path: "/.Dlg.Tab", label: "Insurance", writable: true,
  columns: [{ name: "Text", caption: "Description" }, { name: "Amount", caption: "Amount" }, { name: "Paid", caption: "Paid" },
    { name: "Secret", caption: "Secret" }],
  rows: [{ path: "/.Dlg.Tab.(1)", values: ["Liability", "777,33", false, null] }] }]);
assert.deepEqual(page.links, [{ caption: "Edit", target: "/.tdlCars" }]);
assert.deepEqual(page.warnings, [{ type: "WARNING", caption: "Incomplete", message: "Row is incomplete.", path: "/.Dlg.Tab.(1).val1",
  target: "/.Dlg.Tab.(1).Text" }]);
assert.deepEqual(projectCasePage(guide), { content: "guide", topic: "Overview" });
assert.deepEqual(projectCasePage(listGuide), { content: "guide", topic: "Multi", caption: "Vehicles" });
assert.deepEqual(projectCasePage({ ...listGuide, parameters: [{ ButtonTextNeu: "Add vehicle" }] }), { content: "guide", topic: "Multi" });
// The caption is the heading as shown: without the padding the model file carries.
assert.equal(projectCasePage({ ...dialog, caption: "Company details " }).caption, "Company details");
assert.deepEqual(projectCasePage(filter), { content: "filter", caption: "Topics", description: "Choose what applies.",
  items: [{ path: "/.tdlCars", caption: "Vehicles", active: true, assigned: false, deactivatable: true }] });
const twoChecked = structuredClone(dialog);
twoChecked.children[6].children[1].children[0].is_checked = true;
const noColumns = structuredClone(dialog);
noColumns.children[9].children[1].columns = [];
for (const broken of [null, { $schema: "./other.schema.json" }, { ...dialog, node_type: "GROUP" }, twoChecked, noColumns,
  { ...filter, filter_items: [{ caption: "x", path: "nowhere" }] }]) {
  assert.throws(() => projectCasePage(broken), CaseModelShapeError);
}

// case_outline: one bound model read, filters, lock marks.
const whole = await trial(executeQtNativeCaseOutline, {});
assert.deepEqual(whole.calls.map(([op]) => op), ["window_context", "case_model"]);
assert.deepEqual(whole.calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title, outline: true, paths: [], summary: true, notes: true });
// The program's own counters come along, under plain names.
assert.deepEqual(projectCaseSummary(counters), counted);
assert.deepEqual(whole.result.summary, counted);
for (const broken of [null, [], {}, { ...counters, NumberOfNotes: -1 }, { ...counters, NumberOfNotes: 1.5 }, { ...counters, NumberOfNotes: "5" },
  { ...counters, NumberOfSections: 70000 }]) {
  assert.throws(() => projectCaseSummary(broken), CaseModelShapeError);
}
assert.deepEqual([whole.result.ok, whole.result.backend, whole.result.total, whole.result.count, whole.result.current, whole.result.modelVersion],
  [true, "qt", 12, 12, "/.tdlFirm", "1.6"]);
assert.deepEqual(whole.result.pages.filter(entry => entry.gesperrt).map(entry => entry.path), ["/.tdlSend", "/.tdlSend.tdlBase"]);
// Pages with a note are marked, whereever they are; the filter keeps only those.
assert.deepEqual(whole.result.pages.filter(entry => "note" in entry).map(entry => [entry.path, entry.note]),
  [["/.tdlFirm", true], ["/.tdlCars.(1)", true], ["/.tdlSend.tdlBase", true]]);
const annotated = await trial(executeQtNativeCaseOutline, { withNote: true, under: "/.tdlCars" });
assert.deepEqual([annotated.result.total, annotated.result.count, annotated.result.pages.map(entry => entry.path)], [12, 1, ["/.tdlCars.(1)"]]);
const bare = await trial(executeQtNativeCaseOutline, { withNote: true }, { notes: {} });
assert.deepEqual([bare.result.ok, bare.result.count, bare.result.pages], [true, 0, []]);
const cars = await trial(executeQtNativeCaseOutline, { under: "/.tdlCars" });
assert.deepEqual([cars.result.total, cars.result.count], [12, 4]);
assert.deepEqual(cars.result.pages.map(entry => entry.path), ["/.tdlCars", "/.tdlCars.(1)", "/.tdlCars.(1).tdlCost", "/.tdlCars.tdlSum"]);
const filled = await trial(executeQtNativeCaseOutline, { withData: true });
assert.deepEqual(filled.result.pages.map(entry => entry.path), ["/.tdlFirm", "/.tdlCars.(1)", "@(0)/.tdlCarsOld.(1)", "/.tdlSend.tdlBase"]);
// A subtree follows the tree: a longer sibling name, a record (10) next to (1) and a person prefix do not mislead it.
const old = await trial(executeQtNativeCaseOutline, { under: "/.tdlCarsOld" });
assert.deepEqual(old.result.pages.map(entry => entry.path), ["/.tdlCarsOld", "@(0)/.tdlCarsOld.(1)", "/.tdlCarsOld.(10)"]);
const van = await trial(executeQtNativeCaseOutline, { under: "@(0)/.tdlCarsOld.(1)" });
assert.deepEqual(van.result.pages.map(entry => entry.path), ["@(0)/.tdlCarsOld.(1)"]);
const last = await trial(executeQtNativeCaseOutline, { under: "/.tdlSend.tdlBase" });
assert.deepEqual(last.result.pages.map(entry => entry.path), ["/.tdlSend.tdlBase"]);
const refusedOutline = async (args, options) => {
  const { result, calls } = await trial(executeQtNativeCaseOutline, args, options);
  return [result.ok, result.kind, result.outcomeUnknown, calls.length];
};
assert.deepEqual(await refusedOutline({ under: "/.tdlGone" }), [false, "not-found", false, 2]);
assert.deepEqual(await refusedOutline({ under: "Cars" }), [false, "bad-args", false, 0]);
assert.deepEqual(await refusedOutline({ withData: "yes" }), [false, "bad-args", false, 0]);
assert.deepEqual(await refusedOutline({}, { extensions: { caseModel: false } }), [false, "native-unsupported", false, 0]);
assert.deepEqual(await refusedOutline({ hwnd: 43 }), [false, "stale-window", undefined, 0]);
assert.deepEqual(await refusedOutline({}, { reply: { ok: false, code: "case-model-stale", error: "changed" } }),
  [false, "case-model-stale", false, 2]);
assert.deepEqual(await refusedOutline({}, { reply: { ok: false, code: "Not A Code" } }), [false, "native-incomplete", false, 2]);
assert.deepEqual(await refusedOutline({}, { reply: { mutationAttempted: true } }), [false, "native-contract", false, 2]);
assert.deepEqual(await refusedOutline({}, { reply: { caseModelProtocol: 2 } }), [false, "native-contract", false, 2]);
assert.deepEqual(await refusedOutline({}, { reply: { pid: 8 } }), [false, "native-contract", false, 2]);
assert.deepEqual(await refusedOutline({}, { model: { ...outline, node_type: "NODE" } }), [false, "native-contract", false, 2]);

// case_outline with a text: the program's own search names the pages; a transmission area stays closed to it.
assert.deepEqual(["ab", "Gebühren", "€ 5", "»x«"].map(isCaseSearchText), [true, true, true, true]);
assert.deepEqual(["a", " ab", "ab ", "a\nb", "\u0000ab", "ab\u007f", "\u0081x", "x".repeat(101), "Ω-Wert", "😀x", 7, undefined]
  .map(isCaseSearchText), Array(12).fill(false));
const hits = ["/.tdlFirm", "/.tdlCars.(1)", "/.tdlCars.(1).tdlCost", "/.tdlSend.tdlBase"];
const sought = await trial(executeQtNativeCaseOutline, { text: "Estate car" }, { matches: hits });
assert.deepEqual(sought.calls[1][1],
  { expectedRootHwnd: 42, expectedPid: 7, title, outline: true, paths: [], text: "Estate car", summary: true, notes: true });
assert.deepEqual([sought.result.total, sought.result.count, sought.result.pages.map(entry => entry.path)],
  [12, 3, ["/.tdlFirm", "/.tdlCars.(1)", "/.tdlCars.(1).tdlCost"]]);
const narrowed = await trial(executeQtNativeCaseOutline, { text: "Estate car", under: "/.tdlCars", withData: true }, { matches: hits });
assert.deepEqual(narrowed.result.pages.map(entry => entry.path), ["/.tdlCars.(1)"]);
// A whole case is searched in several calls: each continues where the last one stopped, and only the first counts and reads notes.
const parts = { 0: { matches: [hits[0]], searchNext: 3 }, 3: { matches: [], searchNext: 4 }, 4: { matches: hits.slice(1) } };
const pieced = await trial(executeQtNativeCaseOutline, { text: "Estate car" }, { slices: parts });
assert.deepEqual(pieced.result.pages.map(entry => entry.path), ["/.tdlFirm", "/.tdlCars.(1)", "/.tdlCars.(1).tdlCost"]);
assert.deepEqual(pieced.calls.slice(1).map(([op, params]) => [op, params.searchFrom, params.summary, params.notes, params.text, params.paths]), [
  ["case_model", undefined, true, true, "Estate car", []], ["case_model", 3, undefined, undefined, "Estate car", []],
  ["case_model", 4, undefined, undefined, "Estate car", []]]);
// A search that does not move on, names a page twice or continues on another outline is a contradiction.
const piecedRefusal = async (slices, later) => (await refusedOutline({ text: "car" }, { slices, later })).slice(0, 3);
assert.deepEqual(await piecedRefusal({ 0: { matches: [], searchNext: 0 } }), [false, "native-contract", false]);
assert.deepEqual(await piecedRefusal({ 0: { matches: [], searchNext: 2.5 } }), [false, "native-contract", false]);
assert.deepEqual(await piecedRefusal({ 0: { matches: [], searchNext: 3 }, 3: { matches: [], searchNext: 3 } }), [false, "native-contract", false]);
assert.deepEqual(await piecedRefusal({ 0: { matches: [hits[0]], searchNext: 3 }, 3: { matches: [hits[0]] } }), [false, "native-contract", false]);
assert.deepEqual(await piecedRefusal({ 0: { matches: [], searchNext: 3 }, 3: { matches: "all" } }), [false, "native-contract", false]);
assert.deepEqual(await piecedRefusal({ 0: { matches: [], searchNext: 3 }, 3: { matches: [] } }, { outline: { ...outline, selected: "/.tdlCars" } }),
  [false, "native-contract", false]);
assert.deepEqual(await piecedRefusal({ 0: { matches: [], searchNext: 3 }, 3: { matches: [] } },
  { outline: { ...outline, children: outline.children.slice(1) } }), [false, "native-contract", false]);
assert.deepEqual(await piecedRefusal({ 0: { matches: [], searchNext: 3 }, 3: { matches: [] } }, { ok: false, code: "case-model-stale", error: "x" }),
  [false, "case-model-stale", false]);
const nowhere = await trial(executeQtNativeCaseOutline, { text: "nowhere" });
assert.deepEqual([nowhere.result.ok, nowhere.result.total, nowhere.result.count, nowhere.result.pages], [true, 12, 0, []]);
assert.equal("text" in whole.calls[1][1], false);
for (const text of ["a", " ab", "a\nb", "Ω-Wert", 7]) assert.deepEqual(await refusedOutline({ text }), [false, "bad-args", false, 0]);
assert.deepEqual(await refusedOutline({ text: "car" }, { extensions: { ...allOn, caseText: false } }), [false, "native-unsupported", false, 0]);
assert.equal((await trial(executeQtNativeCaseOutline, {}, { extensions: { ...allOn, caseText: false } })).result.ok, true);
// The outline always carries the counters and the note marks; a bridge without them does not serve it. Reading pages needs no counters.
assert.deepEqual(await refusedOutline({}, { extensions: { ...allOn, caseSummary: false } }), [false, "native-unsupported", false, 0]);
assert.deepEqual(await refusedOutline({}, { extensions: { ...allOn, caseNote: false } }), [false, "native-unsupported", false, 0]);
assert.deepEqual(await refusedOutline({ withNote: "yes" }), [false, "bad-args", false, 0]);
for (const notes of [undefined, ["/.tdlGone"], ["/.tdlFirm", "/.tdlFirm"], "all"]) {
  assert.deepEqual(await refusedOutline({}, { reply: { notes } }), [false, "native-contract", false, 2]);
}
assert.deepEqual(await refusedOutline({}, { reply: { summary: { ...counters, NumberOfNotes: -1 } } }), [false, "native-contract", false, 2]);
assert.deepEqual(await refusedOutline({}, { reply: { summary: undefined } }), [false, "native-contract", false, 2]);
const plainRead = await trial(executeQtNativeCaseRead, { paths: ["/.tdlFirm"] }, { extensions: { caseModel: true, caseNote: true } });
assert.deepEqual([plainRead.result.ok, "summary" in plainRead.calls[1][1], "summary" in plainRead.result], [true, false, false]);
assert.deepEqual(await refusedOutline({ text: "car" }, { reply: { matches: undefined } }), [false, "native-contract", false, 2]);
assert.deepEqual(await refusedOutline({ text: "car" }, { matches: ["/.tdlGone"] }), [false, "native-contract", false, 2]);
assert.deepEqual(await refusedOutline({ text: "car" }, { matches: ["/.tdlFirm", "/.tdlFirm"] }), [false, "native-contract", false, 2]);
assert.deepEqual(parseApiOperationArgs("case_outline", { text: "Estate car" }), { text: "Estate car" });
for (const text of ["a", " ab", "a\nb", "\u0000ab", "ab\u007f", "x".repeat(101)]) {
  assert.throws(() => parseApiOperationArgs("case_outline", { text }));
}

// case_read: named pages in request order, each with its place in the case.
const some = await trial(executeQtNativeCaseRead, { paths: ["/.tdlCars", "/.tdlFirm", "/.tdlTopics"] });
assert.deepEqual(some.calls[1][1].paths, ["/.tdlCars", "/.tdlFirm", "/.tdlTopics"]);
assert.deepEqual([some.result.ok, some.result.count, some.result.current], [true, 3, "/.tdlFirm"]);
assert.deepEqual(some.result.pages.map(entry => [entry.path, entry.kind, entry.content, entry.navigationPath]), [
  ["/.tdlCars", "list", "guide", ["Vehicles (1)"]], ["/.tdlFirm", "page", "dialog", ["Company"]], ["/.tdlTopics", "page", "filter", ["Topics"]]]);
assert.equal(some.result.pages[1].fields.length, 10);
// A page's note comes with its content; a page without one carries no such key.
assert.deepEqual(some.calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title, outline: true, paths: ["/.tdlCars", "/.tdlFirm", "/.tdlTopics"],
  notes: true });
assert.deepEqual(some.result.pages.map(entry => entry.note), [undefined, "Ask for the receipt\nbefore sending", undefined]);
assert.deepEqual(["note" in some.result.pages[0], "note" in some.result.pages[2]], [false, false]);
assert.doesNotMatch(JSON.stringify(some.result), /private|do-not-show|424242/u);
// A grouping node has a place in the case and no content; its neighbours in the same call still arrive.
const grouping = await trial(executeQtNativeCaseRead, { paths: ["/.tdlCarsOld", "/.tdlFirm"] }, { pages: { ...contents, "/.tdlCarsOld": null } });
assert.deepEqual(grouping.result.pages[0], { path: "/.tdlCarsOld", navigationPath: ["Former vehicles"], kind: "page", content: "none" });
assert.equal(grouping.result.pages[1].content, "dialog");
const refusedRead = async (args, options) => {
  const { result, calls } = await trial(executeQtNativeCaseRead, args, options);
  return [result.ok, result.kind, calls.length];
};
assert.deepEqual(await refusedRead({ paths: ["/.tdlFirm", "/.tdlGone"] }), [false, "not-found", 2]);
assert.deepEqual(await refusedRead({ paths: ["/.tdlSend.tdlBase"] }), [false, "blocked", 2]);
assert.deepEqual(await refusedRead({ paths: ["/.tdlSend"] }), [false, "blocked", 2]);
assert.deepEqual(await refusedRead({ paths: [] }), [false, "bad-args", 0]);
assert.deepEqual(await refusedRead({ paths: ["/.tdlFirm", "/.tdlFirm"] }), [false, "bad-args", 0]);
assert.deepEqual(await refusedRead({ paths: ["Firm"] }), [false, "bad-args", 0]);
assert.deepEqual(await refusedRead({ paths: Array.from({ length: 21 }, (_, index) => "/.tdl" + index) }), [false, "bad-args", 0]);
assert.deepEqual(await refusedRead({}), [false, "bad-args", 0]);
// The outline says dialog, the content is a guide: the two reads of one model disagree.
assert.deepEqual(await refusedRead({ paths: ["/.tdlFirm"] }, { pages: { "/.tdlFirm": guide } }), [false, "native-contract", 2]);
assert.deepEqual(await refusedRead({ paths: ["/.tdlFirm"] }, { pages: { "/.tdlFirm": { ...dialog, node_type: "GROUP" } } }),
  [false, "native-contract", 2]);
assert.deepEqual(await refusedRead({ paths: ["/.tdlFirm"] }, { reply: { pages: [] } }), [false, "native-contract", 2]);
// A page that should have content and has none is a contradiction, not an empty page.
assert.deepEqual(await refusedRead({ paths: ["/.tdlFirm"] }, { pages: { "/.tdlFirm": null } }), [false, "native-contract", 2]);
const huge = structuredClone(dialog);
huge.children.push(...Array.from({ length: 4000 }, (_, index) => group(label("Note " + index), input("TEXTEDIT", "Note" + index,
  { value: "x".repeat(200) }))));
assert.deepEqual(await refusedRead({ paths: ["/.tdlFirm"] }, { pages: { "/.tdlFirm": huge } }), [false, "too-large", 2]);

await testCasePageStatus(trial);
await testCaseExplanations(trial);
await testCasePageTopics(trial);
await testCasePageActivation(trial);
await testCaseFilterDetails(trial);
await testCasePageNotes(trial);
console.log("qt-native-case-model: ok");
