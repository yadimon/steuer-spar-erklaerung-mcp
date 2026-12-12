import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const root = tmpdir();
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const main = { hwnd: 42, pid: 7, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025",
  order: 0, x: 0, y: 0, w: 1200, h: 800, minimized: false, hung: false };
const inventory = { ok: true, windows: [main], untitledWindows: [], visibleWindowCount: 1, productWindowCount: 1 };
const rect = { x: 30, y: 24, w: 70, h: 28 };
const empty = { val: null, ro: null, checked: null, selected: null, scroll: null };
const bar = { i: 0, type: "MenuBar", rid: "42.20", p: -1, d: 0, aid: "main.menu", name: "", on: true, ...rect, ...empty };
const menu = { i: 1, type: "MenuItem", rid: "42.20.4.-121", p: 0, d: 1, aid: "main.menu.&Datei", name: "Datei", on: true, ...rect, ...empty };
const edit = { ...menu, i: 2, type: "Edit", rid: "42.23", p: -1, d: 0, aid: "main.input", name: "" };
const nodes = [bar, menu, edit];
const snapshot = {
  ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: main.hwnd, activeModalHwnd: 0,
  windowEnabled: true, modalBlocked: false, windowRect: { x: 0, y: 0, w: main.w, h: main.h },
  root: { aid: "main", name: main.title }, nodes, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 },
};
const ancestors = [
  { depth: 0, type: menu.type, rid: menu.rid, aid: menu.aid, processId: 7, nativeWindowHandle: 0 },
  { depth: 1, type: bar.type, rid: bar.rid, aid: bar.aid, processId: 7, nativeWindowHandle: 20 },
  { depth: 2, type: "Window", rid: "42.42", aid: "main", processId: 7, nativeWindowHandle: 42 },
];
const control = {
  ancestors, rect, rawLeaf: true, patternIds: [10000, 10005], name: menu.name, localizedType: "Menüelement", enabled: true,
  helpText: "  Eintrag lesen ", itemStatus: "datei", offscreen: false, keyboardFocusable: true, hasKeyboardFocus: false,
};
const provider = { title: main.title, order: nodes.map(n => n.rid), control };
const args = { hwnd: 42, rid: menu.rid };
const older = { ok: false, code: "UNSUPPORTED_OPERATION" };
assert.equal((await trial(args, control, older)).workers.length, 1);
assert.deepEqual((await trial(args, control, { ...older, outcomeUnknown: true })).workers, []);
async function trial(input = args, data = control, patch = {}, page = snapshot, windows = inventory) {
  const calls = [], writes = [], workers = [];
  const client = {
    binding: { hwnd: main.hwnd, pid: main.pid },
    async request(op, params) {
      calls.push([op, params]);
      const responses = {
        window_inventory: windows, accessibility_snapshot: page,
        accessibility_probe: { ok: true, controllerBound: true, mutationAttempted: false, accessibilityProbeProtocol: 1,
          hwnd: main.hwnd, pid: main.pid, targetRid: params.targetRid, timeoutMs: params.timeoutMs,
          includeRaw: params.includeRaw, includePatterns: params.includePatterns,
          provider: { ...provider, control: data }, ...patch },
      };
      return { result: responses[op], durationMs: 1 };
    },
    async requestAcknowledged(op) { writes.push(op); assert.fail("An accessibility probe cannot submit actions."); },
  };
  const execute = createApiExecutor(config, async (op, params) => {
    workers.push([op, params]);
    return { ok: false, kind: "synthetic-worker", error: "Worker route selected." };
  }, { qtNativeClient: client });
  const result = parseApiOperationResult("accessibility_probe", await execute("accessibility_probe", input, 10_000));
  assert.deepEqual(writes, []);
  return { result, calls, workers };
}
const live = await trial();
assert.deepEqual(live.workers, []);
assert.deepEqual(live.calls, [["window_inventory", {}], ["accessibility_snapshot", { maxNodes: 5000, withValues: false }],
  ["accessibility_probe", { expectedRootHwnd: 42, expectedPid: 7, expectedWindowTitle: main.title, targetRid: menu.rid,
    timeoutMs: 5000, includePatterns: true, includeRaw: true }]]);
assert.equal(live.result.ok, true);
assert.deepEqual(live.result.node, menu);
assert.deepEqual(live.result.uia, { ...ancestors[0], name: menu.name, localizedType: control.localizedType, rect, offscreen: false,
  keyboardFocusable: true, hasKeyboardFocus: false, patterns: ["InvokePatternIdentifiers.Pattern", "ExpandCollapsePatternIdentifiers.Pattern"],
  texts: [{ source: "Current.Name", text: "Datei" }, { source: "Current.HelpText", text: "Eintrag lesen" }],
  ownRootAncestry: { source: "uia-control-view-own-root", nodes: ancestors, bound: true, complete: true, stopReason: "exact-bound-main-window" } });
assert.deepEqual(live.result.textCandidates, [{ source: "UIA.Current.Name", text: "Datei" }, { source: "UIA.Current.HelpText", text: "Eintrag lesen" }]);
assert.deepEqual(live.result.rawDescendants, []);
assert.equal(live.result.rawTruncated, false);
assert.deepEqual(live.result.msaaOverlaps, []);
assert.match(live.result.fazit, /^Zusaetzlicher/u);
const noExtras = await trial({ ...args, includeRaw: false, includePatterns: false },
  { ...control, helpText: "", rawLeaf: null, patternIds: [] });
assert.equal(noExtras.result.ok, true);
assert.deepEqual(noExtras.result.uia.patterns, []);
assert.match(noExtras.result.fazit, /^Kein/u);
const emptyValue = await trial({ ...args, includeRaw: true, includePatterns: true, maxDepth: 2, maxNodes: 50 },
  { ...control, patternIds: [10000, 10002, 10005], helpText: "", itemStatus: "", valueText: "", keyboardFocusable: false });
assert.deepEqual(emptyValue.result.uia.patterns, [
  "InvokePatternIdentifiers.Pattern", "ValuePatternIdentifiers.Pattern", "ExpandCollapsePatternIdentifiers.Pattern",
]);
assert.deepEqual(emptyValue.result.textCandidates, [{ source: "UIA.Current.Name", text: "Datei" }]);
assert.equal(emptyValue.result.node.val, null);
assert.equal(emptyValue.result.uia.keyboardFocusable, false);
assert.match(emptyValue.result.fazit, /^Kein/u);
const rich = await trial({ ...args, includeRaw: false, maxDepth: 1, maxNodes: 50, includePatterns: true },
  { ...control, patternIds: [10002, 10014], valueText: "Test", documentText: "Probe", rawLeaf: null });
assert.deepEqual(rich.result.textCandidates.slice(2), [
  { source: "UIA.ValuePattern.Value", text: "Test" }, { source: "UIA.TextPattern.DocumentRange", text: "Probe" }]);
const button = { ...menu, type: "Button" };
const buttonRead = await trial(args, { ...control, ancestors: ancestors.with(0, { ...ancestors[0], type: button.type }) },
  {}, { ...snapshot, nodes: nodes.with(1, button) });
assert.deepEqual(buttonRead.result.node, button);
for (const input of [{ ...args, includeMsaa: true }, { name: menu.name }, { aid: menu.aid }, { ...args, type: "MenuItem" }]) {
  const declined = await trial(input);
  assert.deepEqual(declined.calls, []);
  assert.deepEqual(declined.workers, [["accessibility_probe", input]]);
}
assert.equal((await trial({ ...args, rid: edit.rid })).workers.length, 1);
assert.equal((await trial({ ...args, rid: "42.123" })).result.kind, "not-found");
assert.equal((await trial(args, control, {}, { ...snapshot, modalBlocked: true })).result.kind, "dialog-open");
const unsupported = { ok: false, code: "probe-unsupported", provider: undefined, error: "Non-leaf raw view" };
assert.deepEqual((await trial(args, control, unsupported)).workers, [["accessibility_probe", args]]);
for (const change of [
  { rawLeaf: null }, { patternIds: [10002] }, { patternIds: [10014] }, { patternIds: [10005, 10000] },
  { patternIds: [10000, 10000] }, { patternIds: [10018] }, { name: "Changed" }, { rect: { ...rect, x: 2 } },
  { ancestors: ancestors.slice(0, 2) }, { ancestors: ancestors.with(2, { ...ancestors[2], nativeWindowHandle: 1 }) },
  { ancestors: ancestors.with(1, { ...ancestors[1], processId: 1 }) }, { ancestors: ancestors.with(1, { ...ancestors[1], aid: "other" }) },
  { ancestors: ancestors.with(0, { ...ancestors[0], rid: "42.1" }) }, { valueText: "Undeclared" },
]) {
  const failure = await trial(args, { ...control, ...change });
  assert.equal(failure.result.kind, "native-contract");
  assert.equal(failure.result.uia, undefined);
  assert.deepEqual(failure.workers, []);
}
for (const change of [
  { controllerBound: false }, { mutationAttempted: true }, { includeRaw: false }, { targetRid: "42.10" }, { pid: 10 },
  { provider: { ...provider, order: provider.order.slice(1) } }, { provider: { ...provider, title: "Changed" } },
  { ...unsupported, controllerBound: false }, { ...unsupported, outcomeUnknown: true }, { ...unsupported, provider },
]) {
  const failure = await trial(args, control, change);
  assert.equal(failure.result.kind, "native-contract");
  assert.deepEqual(failure.workers, []);
}
