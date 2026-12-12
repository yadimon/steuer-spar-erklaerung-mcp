import assert from "node:assert/strict";
import "./qt-native-checker-card.mjs";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const root = tmpdir();
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const main = { hwnd: 42, pid: 7, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025",
  order: 0, x: 0, y: 0, w: 1200, h: 800, minimized: false, hung: false };
const inventory = (windows = [main]) => ({ ok: true, windows, untitledWindows: [],
  visibleWindowCount: windows.length, productWindowCount: windows.length });
const treeAid = "window.centralWidget.PrueferWidgetSSE.SteuerPruefer";
const node = (i, p, d, type, name, extra = {}) => ({ i, p, d, type, name, aid: treeAid,
  rid: "42.42.4." + i, x: 300, y: 100 + 20 * i, w: 300, h: 18, on: true,
  val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
const save = node(0, -1, 0, "Button", "Sichern", { aid: "window.MainToolBar.tb_sichern" });
const tree = node(1, -1, 0, "Tree", "", { h: 400 });
const nodes = [
  save, tree,
  node(2, 1, 1, "TreeItem", "1 Frage oder Warnung"),
  node(3, 1, 1, "TreeItem", "Angabe prüfen"),
  node(4, 1, 1, "TreeItem", "1 Tipp oder Zusatzinformation"),
  node(5, 1, 1, "TreeItem", "Hinweis lesen", { x: 306 }),
];
const snapshot = (items, changes = {}) => ({
  ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: main.hwnd, activeModalHwnd: 0,
  windowEnabled: true, modalBlocked: false, windowRect: { x: 0, y: 0, w: main.w, h: main.h },
  root: { aid: "window", name: main.title }, nodes: items, exactMatches: {},
  stats: { n: items.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 },
  ...changes,
});
const reads = ["window_inventory", "accessibility_snapshot"];
const input = { hwnd: 42 };
async function run(page, { windows = inventory(), args = input, signal } = {}) {
  const calls = [], writes = [], workers = [];
  const replies = { window_inventory: windows, accessibility_snapshot: page };
  const client = {
    extensionsAvailable: { checkerCard: true },
    binding: { hwnd: 42, pid: 7 },
    request: async (operation, payload) => {
      calls.push({ operation, payload });
      return { result: replies[operation], durationMs: 2 };
    },
    requestAcknowledged: async operation => { writes.push(operation); assert.fail("A passive reset must never issue an action."); },
  };
  const execute = createApiExecutor(config, async (operation, request, timeoutMs) => {
    workers.push({ operation, request, timeoutMs });
    return { ok: false, kind: "synthetic-worker", error: "Worker route selected." };
  }, { qtNativeClient: client });
  const result = parseApiOperationResult("checker_reset", await execute("checker_reset", args, 4000, signal));
  assert.deepEqual(writes, []);
  return { result, calls, workers, operations: calls.map(call => call.operation) };
}

const complete = await run(snapshot(nodes));
assert.deepEqual(complete.calls, [
  { operation: "window_inventory", payload: {} }, { operation: "accessibility_snapshot", payload: { maxNodes: 5000 } },
]);
assert.deepEqual(complete.workers, []);
assert.deepEqual(complete.result, {
  ok: true, backend: "qt", nativeDurationMs: 4, physicalInputUsed: false,
  geschlossen: [], anzahlGeschlossen: 0, konsistent: true,
  fragenWarnungenAngekuendigt: 1, tippsAngekuendigt: 1,
  fragenWarnungen: [{ text: "Angabe prüfen", rid: "42.42.4.3", y: 160, aktiviert: true, aufgeklappt: false }],
  tippsZusatzinfos: [{ text: "Hinweis lesen", rid: "42.42.4.5", y: 200, aktiviert: true, aufgeklappt: false }],
  sonstige: [], aufgeklappt: [], navigationSchritte: 0, fokusVerwendet: false, technischeFokusKarten: [],
  nichtGeschlossen: [], ohneOffeneKarten: true, ungespeichert: true,
  hinweis: "Prueferbaum ist wieder vollstaendig und ohne offene Detailkarten.",
});
const empty = await run(snapshot([{ ...save, on: false }, tree]), { args: {} });
assert.deepEqual(empty.workers, []);
assert.equal(empty.result.ohneOffeneKarten, true);
assert.equal(empty.result.ungespeichert, false);
assert.deepEqual(empty.result.fragenWarnungen, []);
assert.deepEqual(empty.result.tippsZusatzinfos, []);

// An actual card needs a verified collapse. A partially exposed card, unnamed
// child or inconsistent total is also insufficient evidence of an empty list.
for (const items of [
  [...nodes, node(6, 5, 2, "TreeItem", "Hinweis lesen", { x: 340, h: 90 })],
  [...nodes, node(6, 5, 2, "TreeItem", "Hinweis lesen", { x: 340, h: 30 })],
  [...nodes, node(6, 5, 2, "TreeItem", "", { x: 340, h: 100 })],
  nodes.slice(0, -1), [save, { ...tree, on: false }], [save, { ...tree, h: 0 }],
]) {
  const reset = await run(snapshot(items));
  assert.equal(reset.result.kind, "synthetic-worker");
  assert.deepEqual(reset.operations, reads);
  assert.deepEqual(reset.workers.map(({ operation, request }) => [operation, request]), [["checker_reset", input]]);
  assert(reset.workers[0].timeoutMs > 0 && reset.workers[0].timeoutMs <= 4000);
}

for (const [page, options, kind, expected] of [
  [snapshot([save]), {}, "precondition-failed", reads],
  [snapshot([...nodes, { ...tree, i: 6, rid: "42.42.4.6" }]), {}, "ambiguous", reads],
  [snapshot(nodes, { modalBlocked: true }), {}, "dialog-open", reads],
  [snapshot(nodes, { activeModalHwnd: 43 }), {}, "dialog-open", reads],
  [snapshot(nodes, { root: { aid: "window", name: "Changed" } }), {}, "stale-window", reads],
  [snapshot(nodes, { windowEnabled: false }), {}, "dialog-open", reads],
  [snapshot(nodes, { stats: { ...snapshot(nodes).stats, truncated: true } }), {}, "native-incomplete", reads],
  [snapshot(nodes, { hwnd: 43 }), {}, "native-contract", reads],
  [{ ok: false, code: "busy", error: "Busy" }, {}, "busy", reads],
  [snapshot(nodes), { args: { hwnd: 43 } }, "stale-window", []],
  [snapshot(nodes), { windows: inventory([{ ...main, hung: true }]) }, "hung", ["window_inventory"]],
  [snapshot(nodes), { windows: inventory([main, { ...main, hwnd: 43, title: "Unknown" }]) }, "dialog-open", ["window_inventory"]],
]) {
  const reset = await run(page, options);
  assert.equal(reset.result.ok, false);
  assert.equal(reset.result.kind, kind);
  assert.deepEqual(reset.operations, expected);
  assert.deepEqual(reset.workers, []);
  assert.equal(reset.result.ohneOffeneKarten, undefined);
}
