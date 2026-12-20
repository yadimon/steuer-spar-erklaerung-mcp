import assert from "node:assert/strict";
import { loadProductProfile } from "../dist/product-profiles.js";
import { QtNativeAcknowledgmentError } from "../dist/qt-native-client.js";
import { executeQtNativeOperation, isQtNativeOperation } from "../dist/qt-native-executor.js";

const profile = loadProductProfile("2025");
const binding = { pid: 10, hwnd: 42 };
const title = "Synthetic case", heading = "Synthetic heading", aid = "main.form.Selection.ComboBox";
const rect = { x: 0, y: 0, w: 1380, h: 800 };
const node = (i, p, d, type, aid, extra = {}) => ({ i, p, d, type, aid, name: "", rid: "42.42.4." + (i + 1),
  x: 300, y: 100 + i * 25, w: 200, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
const combo = node(2, -1, 0, "ComboBox", aid, { name: "Synthetic dropdown", val: "A", ro: false });
const search = node(4, 3, 1, "Edit", "main.SearchSSE.QLineEdit", { val: "", ro: false });
const fields = [node(0, -1, 0, "Group", "main.ClientFrameSSE.ClientHeader"),
  node(1, 0, 1, "Text", "main.ClientFrameSSE.ClientHeader.QLabel", { name: heading }), combo,
  node(3, -1, 0, "Group", "main.SearchSSE"), search, node(5, -1, 0, "Edit", "main.form.Amount", { val: "", ro: false })];
const snapshot = (nodes = fields, extra = {}) => ({ ok: true, controllerBound: true, hwnd: 42,
  windowEnabled: true, modalBlocked: false, scope: "qt-accessibility-content", nodes, exactMatches: {}, windowRect: rect,
  stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
    valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 }, ...extra });
const options = ["A", "B", "C"].map((name, index) => ({ index, name, enabled: true }));
const model = { ok: true, controllerBound: true, mutationAttempted: false, hwnd: 42, aid, rid: combo.rid,
  current: "A", currentIndex: 0, modelId: 95, modelFingerprint: "a".repeat(64), complete: true,
  collapsedAfterRead: true, rowCount: options.length, options };
const context = { ok: true, boundMain: true, unique: true, windows: [binding], title, inputTick: 100,
  exactLaunchCase: false, windowCaseMatch: null };
const main = { ...binding, ...rect, title, class: "Qt692QWindowIcon", order: 0, minimized: false, hung: false };
const inventory = { ok: true, windows: [main], untitledWindows: [], visibleWindowCount: 1, productWindowCount: 1 };
const selection = { expectedPage: heading, aid: ".Selection.ComboBox", expectedCurrent: "A", value: "B", expectedAfter: "B" };
const selected = snapshot(fields.with(2, { ...combo, val: "B" }));
const finalModel = { ...model, current: "B", currentIndex: 1 };
const receipt = { ok: true, controllerBound: true, mutationAttempted: true, rid: combo.rid, aid,
  index: 1, value: "B", physicalInputUsed: false };
const searchArgs = { rid: search.rid, expectedBefore: "", value: "Prüfung", expectedAfter: "Prüfung" };
const searchReceipt = { ...receipt, rid: search.rid, aid: search.aid, action: "replace-edit-text", value: searchArgs.value };
const searched = snapshot(fields.with(4, { ...search, val: searchArgs.value }));

// Each read consumes the next independent observation. There is deliberately
// no linkage between a dispatched action and what a subsequent read reports.
async function exercise(operation, args, { snapshots = [snapshot()], models = [model], windows = [inventory, inventory],
  contexts = [context, context], action = async () => ({ durationMs: 1, result: receipt, receiptAcknowledged: true }) } = {}) {
  const changes = [], reads = [];
  const replies = { accessibility_snapshot: snapshots, combo_options: models, window_inventory: windows, window_context: contexts };
  const client = {
    binding,
    async request(op, input) {
      reads.push({ op, input });
      return { durationMs: 1, result: replies[op].shift() };
    },
    async requestAcknowledged(op, input) {
      changes.push({ op, input });
      return action();
    },
  };
  assert.equal(isQtNativeOperation(operation), true);
  const result = await executeQtNativeOperation(operation, args, { qtNativeClient: client }, 5000, undefined, profile);
  assert.equal(result.backend, "qt");
  return { changes, reads, result };
}

for (const selector of [{ aid: ".selection.COMBOBOX" }, { name: "dropdown", contains: true }, { rid: combo.rid }]) {
  const { changes, reads, result } = await exercise("combo_options", selector);
  assert.equal(result.ok, true);
  assert.deepEqual(result.options, options);
  assert.equal(result.collapsedAfterRead, true);
  assert.deepEqual(result.combo, { aid, rid: combo.rid });
  assert.deepEqual(changes, []);
  assert.deepEqual(reads[1].input, { expectedRootHwnd: 42, expectedPid: 10, aid, rid: combo.rid,
    expectedName: combo.name, expectedCurrent: "A" });
}
const duplicate = [...fields, node(6, -1, 0, "ComboBox", "second.Selection.ComboBox")];
for (const [args, frame, kind] of [
  [{ ...selection, rid: "42.42.4.99" }, {}, "not-found"],
  [selection, { snapshots: [snapshot(duplicate)] }, "ambiguous"],
  [selection, { snapshots: [snapshot(fields, { modalBlocked: true })] }, "dialog-open"],
  [selection, { models: [{ ...model, complete: false }] }, "native-contract"],
  [selection, { models: [{ ...model, rid: "42.42.4.99" }] }, "native-contract"],
  [selection, { models: [{ ...model, rowCount: 9 }] }, "native-contract"],
  [selection, { models: [{ ...model, currentIndex: 2 }] }, "precondition-failed"],
  [selection, { models: [{ ...model, options: options.with(1, { ...options[1], enabled: false }) }] }, "blocked"],
  [selection, { models: [{ ...model, options: options.with(2, { ...options[2], name: "B" }) }] }, "ambiguous"],
  [{ ...selection, expectedCurrent: "B" }, {}, "precondition-failed"],
  [{ ...selection, expectedPage: "Other" }, {}, "precondition-failed"],
  [{ ...selection, value: "Senden", expectedAfter: "Senden" }, {}, "blocked"],
  [{ ...selection, expectedAfter: "C" }, {}, "bad-args"],
  [{ ...selection, pid: 999 }, {}, "stale-window"],
]) {
  const { result, changes } = await exercise("combo_select", args, frame);
  assert.equal(result.kind, kind, JSON.stringify(result));
  assert.deepEqual(changes, []);
}
const selectedFrames = () => ({ snapshots: [snapshot(), selected], models: [model, finalModel] });
const success = await exercise("combo_select", selection, selectedFrames());
assert.equal(success.result.verified, true);
assert.equal(success.result.after, "B");
assert.deepEqual(success.changes, [{ op: "combo_select", input: {
  expectedRootHwnd: 42, expectedPid: 10, aid, rid: combo.rid, expectedName: combo.name, expectedCurrent: "A",
  expectedWindowTitle: title, expectedPage: heading, expectedInputTick: 100, index: 1, value: "B", modelId: 95,
  modelFingerprint: model.modelFingerprint, currentIndex: 0,
} }]);
const unchanged = await exercise("combo_select", { ...selection, value: "A", expectedAfter: "A" },
  { snapshots: [snapshot(), snapshot()], models: [model, model] });
assert.equal(unchanged.result.verified, true);
assert.deepEqual(unchanged.changes, []);
for (const [override, kind] of [
  [{ models: [model, { ...finalModel, currentIndex: 0 }] }, "postcondition-failed"],
  [{ contexts: [context, { ...context, inputTick: 1234 }] }, "interference"],
  [{ windows: [inventory, { ...inventory, windows: [{ ...main, x: 25 }] }] }, "interference"],
  [{ action: async () => { throw new QtNativeAcknowledgmentError("missing receipt", "native-mutation-receipt", receipt); } },
    "native-mutation-receipt"],
]) {
  const { changes, result } = await exercise("combo_select", selection, { ...selectedFrames(), ...override });
  assert.equal(changes.length, 1);
  assert.equal(result.kind, kind);
  assert.equal(result.retryable, false);
  assert.equal(result.outcomeUnknown, true);
}
for (const [args, kind] of [[{ ...searchArgs, rid: fields[5].rid }, "blocked"],
  [{ ...searchArgs, expectedBefore: "other" }, "precondition-failed"], [{ ...searchArgs, expectedAfter: "other" }, "bad-args"]]) {
  const { changes, result } = await exercise("set_value", args);
  assert.equal(result.kind, kind);
  assert.deepEqual(changes, []);
}
const edited = await exercise("set_value", searchArgs, { snapshots: [snapshot(), searched],
  action: async () => ({ durationMs: 1, receiptAcknowledged: true, result: searchReceipt }) });
assert.equal(edited.result.verified, true);
assert.equal(edited.result.after, searchArgs.value);
assert.equal(edited.changes.length, 1);
assert.equal(edited.changes[0].input.action, "replace-edit-text");
assert.equal(edited.changes[0].input.aid, search.aid);
assert.equal(edited.changes[0].input.requireSearchEdit, true);
console.log("Direct Qt dropdown model, exact activation and global search field contracts passed.");
