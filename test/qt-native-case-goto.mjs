import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { SSE_API_GOTO_SCHEMA } from "../dist/operation-schema-goto.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

// The API executor, the routing, the goto schema and the case-path executor run for real.
// Only the Qt transport, the vendor model and the window content are synthetic.
const dir = tmpdir();
const config = { profileId: "2025", caseDir: dir, workspaceDir: dir, documentsDir: dir, resultDir: dir, backupsDir: dir };
const binding = { pid: 7, hwnd: 42 };
const title = "Synthetic case";
const window_context = { ok: true, windows: [binding], boundMain: true, unique: true, title, inputTick: 21,
  exactLaunchCase: false, windowCaseMatch: null };
const node = (path, caption, node_type, type, children = []) => ({ caption, name: path.split(".").at(-1), node_type, path,
  has_red_thread: true, content_info: { type }, ...(type === "DIALOG" && { has_data: true }), children });
const tree = [
  node("/.tdlFirm", "Company", "NODE", "DIALOG"),
  node("/.tdlTax", "Tax office", "NODE", "DIALOG"),
  node("/.tdlCars", "Vehicles (1)", "MULTI", "GUIDE", [
    node("/.tdlCars.(1)", "Estate car", "RECORD", "DIALOG"),
    node("/.tdlCars.tdlSum", "Summary", "MULTI_OVERVIEW", "GUIDE"),
  ]),
  node("/.tdlGroup", "Group", "NODE", "NONE"),
  node("/.tdlSend", "ELSTER-Versand", "NODE", "DIALOG"),
];
const outline = selected => ({ $schema: "./navigation.schema.json", version: "1.6", node_type: "ROOT", path: "/", name: "", caption: "",
  selected, content_info: { type: "NONE" }, children: tree });
const dialog = caption => ({ $schema: "./dialog.schema.json", version: "1.19", node_type: "DIALOG", caption, name: "Dlg", children: [] });
const list = { $schema: "./guide.schema.json", topic_name: "Multi", parameters: [{ CaptionText: "Vehicles ", ButtonTextNeu: "Add vehicle" }] };
// What the program shows as heading: the page's own caption, else its name in the tree.
const contents = { "/.tdlFirm": dialog(""), "/.tdlTax": dialog("Tax number, tax office "), "/.tdlCars": list, "/.tdlCars.tdlSum": list,
  "/.tdlCars.(1)": dialog("1. Vehicle: Estate car"), "/.tdlGroup": null, "/.tdlSend": dialog("Send") };
const headings = { "/.tdlFirm": "Company", "/.tdlTax": "Tax number, tax office", "/.tdlCars": "Vehicles", "/.tdlCars.tdlSum": "Vehicles",
  "/.tdlCars.(1)": "1. Vehicle: Estate car", "": "" };
const window = (heading, blocked) => {
  const nodes = [["Group", "", "ClientFrameSSE.ClientHeader"], ["Text", heading, "ClientFrameSSE.ClientHeader.QLabel"],
    ["Tree", "", "NavWidgetSSE"]].map(([type, name, suffix], i) => ({
    type, name, aid: "main." + suffix, i, p: [-1, 0, -1][i], d: [0, 1, 0][i], rid: "42.42.4." + (i + 1),
    x: 10, y: 30 + 40 * i, w: 200, h: 28, on: true, val: null, ro: null, checked: null, selected: null, scroll: null,
  }));
  return { ok: true, controllerBound: true, mutationAttempted: false, scope: "qt-accessibility-content", hwnd: binding.hwnd,
    windowEnabled: !blocked, modalBlocked: blocked, windowRect: { x: 0, y: 0, w: 1200, h: 800 }, root: { aid: "main", name: title },
    nodes, exactMatches: {}, stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
      truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
};

/**
 * One goto through the API. `lag` counts the looks after the dispatch that still show the old page;
 * `stuck` keeps the old page for good, `shows` replaces the heading the window shows afterwards.
 */
async function trial(input, { start = "/.tdlFirm", lag = 0, stuck = false, shows, warning = false, extensions = { caseModel: true, caseGoto: true },
  action = {}, receipt = true, timeoutMs = 10_000, dependencies } = {}) {
  const calls = [], writes = [], workers = [];
  let open = start, target = null, looks = 0;
  const arrived = () => target !== null && !stuck && looks >= lag;
  const client = {
    binding, extensionsAvailable: extensions,
    async request(op, params) {
      calls.push([op, params]);
      const current = arrived() ? target : open;
      const responses = {
        window_context,
        window_inventory: { ok: true, untitledWindows: [], visibleWindowCount: 1, productWindowCount: 1,
          windows: [{ hwnd: 84, order: 0, pid: 7, title: "Die Prüfung hat ergeben...", class: "Qt6QWindow", x: 10, y: 10, w: 400, h: 200,
            minimized: false, hung: false }].slice(0, Number(warning)) },
        case_model: { ok: true, controllerBound: true, mutationAttempted: false, caseModelProtocol: 1, ...binding, outline: outline(current),
          pages: (params.paths ?? []).map(path => ({ path, found: path in contents, ...(path in contents && { content: contents[path] }) })) },
        accessibility_snapshot: window(arrived() ? shows ?? headings[target] : headings[open], warning && target !== null),
      };
      looks += Number(op === "accessibility_snapshot" && target !== null);
      return { result: structuredClone(responses[op]), durationMs: 1 };
    },
    async requestAcknowledged(op, params) {
      writes.push([op, params]);
      const result = { ok: true, controllerBound: true, mutationAttempted: true, physicalInputUsed: false, dispatch: "case-model-goto",
        accepted: true, ...action };
      target = [params.path].filter(() => result.ok)[0] ?? null;
      return { receiptAcknowledged: receipt, durationMs: 1, result };
    },
  };
  const exec = createApiExecutor(config, async op => { workers.push(op); assert.fail("Unexpected Worker"); },
    dependencies ?? { qtNativeClient: client });
  const result = parseApiOperationResult("goto", await exec("goto", input, timeoutMs));
  assert.deepEqual(workers, []);
  return { result, calls, writes };
}
const summary = ({ result, writes }) => [result.ok, result.kind, result.outcomeUnknown, writes.length];

// The schema: a model path stands alone.
assert.deepEqual(SSE_API_GOTO_SCHEMA.parse({ casePath: "/.tdlCars.(1)", hwnd: 42 }), { casePath: "/.tdlCars.(1)", hwnd: 42 });
for (const extra of [{ name: "Company" }, { ziel: "Company" }, { pageId: "gew.fahrzeug" }, { navigationPath: ["Company"] }, { direction: "Weiter" },
  { maxSteps: 3 }, { useSearch: false }, { viaSuche: true }]) {
  assert.equal(SSE_API_GOTO_SCHEMA.safeParse({ casePath: "/.tdlFirm", ...extra }).success, false, JSON.stringify(extra));
}
for (const casePath of ["Firm", "/", "/.tdl Firm", "@(2)/.tdlFirm", 7]) assert.equal(SSE_API_GOTO_SCHEMA.safeParse({ casePath }).success, false);
assert.equal(SSE_API_GOTO_SCHEMA.safeParse({}).success, false);

// A list page: one bound dispatch, then the model and the window both name the page.
const cars = await trial({ casePath: "/.tdlCars" });
assert.deepEqual(cars.writes, [["case_goto",
  { expectedRootHwnd: 42, expectedPid: 7, title, path: "/.tdlCars", expectedCurrent: "/.tdlFirm" }]]);
assert.deepEqual([cars.result.ok, cars.result.backend, cars.result.erreicht, cars.result.ueberschrift, cars.result.schritte, cars.result.weg,
  cars.result.pageId, cars.result.fokusfrei, cars.result.physicalInputUsed],
[true, "qt", true, "Vehicles", 1, ["Fallmodell Vehicles (1)"], null, true, false]);
assert.deepEqual(cars.calls.map(([op]) => op), ["window_context", "case_model", "accessibility_snapshot",
  "window_context", "case_model", "accessibility_snapshot"]);
assert.deepEqual(cars.calls.filter(([op]) => op === "case_model").map(([, params]) => params.paths), [[], ["/.tdlCars"]]);
// An entry, a summary, a page with its own caption and one that shows its tree name.
const visit = async (casePath, start) => {
  const { result, writes } = await trial({ casePath }, { start });
  return [result.ok, result.ueberschrift, result.weg, writes.length];
};
assert.deepEqual(await visit("/.tdlCars.(1)"), [true, "1. Vehicle: Estate car", ["Fallmodell Vehicles (1) / Estate car"], 1]);
assert.deepEqual(await visit("/.tdlCars.tdlSum"), [true, "Vehicles", ["Fallmodell Vehicles (1) / Summary"], 1]);
assert.deepEqual(await visit("/.tdlTax"), [true, "Tax number, tax office", ["Fallmodell Tax office"], 1]);
assert.deepEqual(await visit("/.tdlFirm", "/.tdlTax"), [true, "Company", ["Fallmodell Company"], 1]);
// No page is open yet: the bridge is told exactly that.
const first = await trial({ casePath: "/.tdlTax" }, { start: "" });
assert.deepEqual([first.result.ok, first.result.ueberschrift, first.writes[0][1].expectedCurrent], [true, "Tax number, tax office", ""]);
// Already open: nothing is dispatched.
const same = await trial({ casePath: "/.tdlTax" }, { start: "/.tdlTax" });
assert.deepEqual([same.result.ok, same.result.schritte, same.result.weg, same.result.ueberschrift, same.writes.length],
  [true, 0, ["schon dort"], "Tax number, tax office", 0]);
// The page appears a few looks later: the one dispatch is waited for, never repeated.
const late = await trial({ casePath: "/.tdlCars" }, { lag: 3 });
assert.deepEqual([late.result.ok, late.result.ueberschrift, late.writes.length], [true, "Vehicles", 1]);
assert.equal(late.calls.filter(([op]) => op === "accessibility_snapshot").length, 5);

// Refusals before anything is dispatched.
assert.deepEqual(summary(await trial({ casePath: "/.tdlGone" })), [false, "not-found", false, 0]);
assert.deepEqual(summary(await trial({ casePath: "/.tdlSend" })), [false, "blocked", false, 0]);
assert.deepEqual(summary(await trial({ casePath: "/.tdlGroup" })), [false, "bad-args", false, 0]);
assert.deepEqual(summary(await trial({ casePath: "/.tdlCars" }, { extensions: { caseModel: true, caseGoto: false } })),
  [false, "native-unsupported", false, 0]);
assert.deepEqual(summary(await trial({ casePath: "/.tdlCars", hwnd: 43 })), [false, "stale-window", undefined, 0]);
const withoutQt = await trial({ casePath: "/.tdlCars" }, { dependencies: {} });
assert.deepEqual([withoutQt.result.ok, withoutQt.result.kind, withoutQt.calls.length], [false, "bad-args", 0]);
// The bridge refuses: another page is open than the one just read.
const stale = await trial({ casePath: "/.tdlCars" },
  { action: { ok: false, mutationAttempted: false, outcomeUnknown: false, code: "case-model-stale", error: "changed" } });
assert.deepEqual([...summary(stale), stale.result.mutationStarted], [false, "case-model-stale", false, 1, undefined]);

// After the dispatch every doubt is reported as an unknown outcome, and nothing is sent again.
const unknown = async options => {
  const { result, writes } = await trial({ casePath: "/.tdlCars" }, options);
  return [result.ok, result.kind, result.outcomeUnknown, result.mutationStarted, writes.length];
};
assert.deepEqual(await unknown({ stuck: true, timeoutMs: 700 }), [false, "navigation-blocked", true, true, 1]);
assert.deepEqual(await unknown({ shows: "Another page", timeoutMs: 700 }), [false, "navigation-blocked", true, true, 1]);
assert.deepEqual(await unknown({ stuck: true, timeoutMs: 700, action: { accepted: false } }), [false, "navigation-blocked", true, true, 1]);
assert.deepEqual(await unknown({ receipt: false }), [false, "native-contract", true, true, 1]);
assert.deepEqual(await unknown({ action: { dispatch: "something-else" } }), [false, "native-contract", true, true, 1]);
assert.deepEqual(await unknown({ action: { physicalInputUsed: true } }), [false, "native-contract", true, true, 1]);
// The program answers the page change with a check notice: its window is named for the next step.
const notice = await trial({ casePath: "/.tdlCars" }, { warning: true });
assert.deepEqual([notice.result.ok, notice.result.kind, notice.result.outcomeUnknown, notice.writes.length], [false, "warning-dialog", true, 1]);
assert.deepEqual(notice.result.warnfenster, [{ hwnd: 84, pid: 7, title: "Die Prüfung hat ergeben..." }]);
assert.match(notice.result.naechsterSchritt, /sse_warning_popup_read/u);

console.log("qt-native-case-goto: ok");
