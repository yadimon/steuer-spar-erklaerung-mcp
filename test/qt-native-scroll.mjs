import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const root = tmpdir();
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const main = { hwnd: 42, pid: 7, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025",
  order: 0, x: 0, y: 0, w: 1200, h: 800, minimized: false, hung: false };
const inventory = { ok: true, windows: [main], untitledWindows: [], visibleWindowCount: 1, productWindowCount: 1 };
const types = ["Pane", "Custom", "Group", "Table", "List", "Tree", "Document", "ScrollBar", "Text"];
const nodes = types.map((type, i) => ({
  i, type, rid: "42.42.4." + i, p: -1, d: 0, aid: "main." + type, name: type + " Element", on: true,
  x: 100, y: 30 + 40 * i, w: 200, h: 28, val: null, ro: null, checked: null, selected: null, scroll: null,
}));
const snapshot = {
  ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: main.hwnd, activeModalHwnd: 0,
  windowEnabled: true, modalBlocked: false, windowRect: { x: 0, y: 0, w: main.w, h: main.h },
  root: { aid: "main", name: main.title }, nodes, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 },
};
const order = nodes.map(n => n.rid);
const absent = nodes.slice(0, 7).map(({ type, rid }) => ({ rid, type, present: false }));
const vertical = { vScrollable: true, hScrollable: false, vPercent: 70, vView: 20 };
const horizontal = { vScrollable: false, hScrollable: true, vPercent: -1, vView: 100 };
const observed = (i, values) => ({ ...absent[i], name: nodes[i].name, aid: nodes[i].aid, present: true, values });
const tested = absent.with(1, observed(1, horizontal)).with(3, observed(3, vertical));
const target = nodes[8];
const item = { name: target.name, aid: target.aid, rid: target.rid, present: false };
const exact = { ...snapshot, exactMatches: { name: [8] } };
const list = { mode: "list" }, percent = { mode: "percent", vPercent: 25 }, into = { name: target.name, hwnd: 42 };

async function trial(args, patterns, page = snapshot, probe = {}, changes = {}, windows = inventory) {
  const calls = [], writes = [], workers = [];
  const client = {
    binding: { hwnd: main.hwnd, pid: main.pid },
    async request(op, input) {
      calls.push([op, input]);
      const responses = {
        window_inventory: windows, accessibility_snapshot: page,
        scroll_probe: { ok: true, controllerBound: true, mutationAttempted: false, scrollProbeProtocol: 1,
          hwnd: main.hwnd, pid: main.pid, targetRid: input.targetRid, timeoutMs: input.timeoutMs,
          provider: { order, tested: patterns, title: main.title, ...probe }, ...changes },
      };
      return { result: responses[op], durationMs: 1 };
    },
    async requestAcknowledged(op) { writes.push(op); assert.fail("A provider inventory may not perform any action."); },
  };
  const execute = createApiExecutor(config, async (op, params) => {
    workers.push([op, params]);
    return { ok: false, kind: "synthetic-worker", error: "Worker route selected." };
  }, { qtNativeClient: client });
  const result = parseApiOperationResult("scroll", await execute("scroll", args, 10_000));
  assert.deepEqual(writes, []);
  return { result, calls, workers };
}

const older = { ok: false, code: "UNSUPPORTED_OPERATION" };
assert.deepEqual((await trial(list, [], snapshot, {}, older)).workers, [["scroll", list]]);
assert.deepEqual((await trial(list, [], snapshot, {}, { ...older, outcomeUnknown: true })).workers, []);
const all = await trial(list, tested);
assert.deepEqual(all.calls, [["window_inventory", {}], ["accessibility_snapshot", { maxNodes: 4000, withValues: false }],
  ["scroll_probe", { expectedRootHwnd: 42, expectedPid: 7, expectedWindowTitle: main.title, targetRid: "", timeoutMs: 5000 }]]);
const projected = all.result;
assert.equal(projected.ok, true);
assert.deepEqual(all.workers, []);
assert.equal(projected.count, 2);
assert.deepEqual(projected.scrollables.map(({ node }) => node.type), ["Custom", "Table"]);
assert.deepEqual(projected.scrollables[1], { node: { type: "Table", rid: order[3], aid: "main.Table",
  name: "Table Element", x: 100, y: 150, w: 200, h: 28 }, ...vertical });
assert.deepEqual((await trial(list, absent)).result.scrollables, []);
assert.equal((await trial(percent, absent.with(1, observed(1, horizontal)))).result.kind, "no-scroll-pattern");
assert.deepEqual((await trial(percent, tested)).workers, [["scroll", percent]]);
const missing = await trial(into, [item], exact);
assert.equal(missing.result.kind, "no-scroll-pattern");
assert.deepEqual(missing.calls[1][1].equalitySelectors, { name: target.name });
assert.equal(missing.calls[2][1].targetRid, target.rid);
assert.equal((await trial({ name: "Tex? Ele", contains: true }, [item])).result.kind, "no-scroll-pattern");
assert.deepEqual((await trial(into, [{ ...item, present: true }], exact)).workers, [["scroll", into]]);
assert.equal((await trial(into, [], { ...snapshot, exactMatches: { name: [] } })).result.kind, "bad-args");
const extra = await trial(list, [], snapshot, {}, {}, { ...inventory, visibleWindowCount: 2, productWindowCount: 2 });
assert.deepEqual(extra.workers, [["scroll", list]]);
assert.deepEqual(extra.calls, [["window_inventory", {}]]);
const overlay = { ...main, hwnd: 91, class: "UAC_Indicator", title: "Input", w: 25, h: 25, order: 1 };
const withPeers = { ...inventory, windows: [main, overlay], visibleWindowCount: 2, productWindowCount: 2 };
assert.deepEqual((await trial(list, tested, snapshot, {}, {}, withPeers)).workers, []);
const tips = { ...overlay, class: main.class, title: "Steuer-Spar-Tipps", w: 460, h: 300 };
const tools = await trial(list, tested, snapshot, {}, {}, { ...withPeers, windows: [main, tips] });
assert.deepEqual(tools.workers, [["scroll", list]]);
assert.deepEqual(tools.calls, [["window_inventory", {}]]);
const caption = await trial(list, tested, { ...snapshot, nodes: nodes.with(0, { ...nodes[0], type: "TitleBar" }) });
assert.deepEqual(caption.workers, [["scroll", list]]);
assert.deepEqual(caption.calls.map(([op]) => op), ["window_inventory", "accessibility_snapshot"]);

// Missing, duplicate, reordered or contradictory UIA data cannot prove even
// an empty list. A provider failure is not an absent ScrollPattern.
for (const reply of [
  await trial(list, absent.slice(1)),
  await trial(list, absent.with(6, absent[1])),
  await trial(list, absent, snapshot, { order: [...order].reverse() }),
  await trial(list, absent, snapshot, { title: "Other window" }),
  await trial(list, tested.with(3, { ...tested[3], name: "Other table" })),
  await trial(list, tested.with(3, { ...tested[3], values: undefined })),
  await trial(list, absent, snapshot, {}, { controllerBound: false }),
  await trial(list, absent, snapshot, {}, { mutationAttempted: true }),
  await trial(list, absent, snapshot, {}, { pid: 8 }),
  await trial(into, [{ ...item, rid: order[3] }], exact),
]) {
  assert.equal(reply.result.ok, false);
  assert.equal(reply.result.kind, "native-contract");
  assert.deepEqual(reply.workers, []);
  assert.equal(reply.result.scrollables, undefined);
}
assert.equal((await trial(list, absent, snapshot, {}, { ok: false, code: "scroll-incomplete" })).result.kind, "scroll-incomplete");
const unsupported = { ok: false, code: "scroll-unsupported", provider: undefined, error: "Unsupported provider identity" };
assert.deepEqual((await trial(list, absent, snapshot, {}, unsupported)).workers, [["scroll", list]]);
for (const patch of [{ mutationAttempted: true }, { controllerBound: false }, { outcomeUnknown: true }, { pid: 5 }, { provider: {} }]) {
  const refusal = await trial(list, absent, snapshot, {}, { ...unsupported, ...patch });
  assert.equal(refusal.result.kind, "native-contract");
  assert.deepEqual(refusal.workers, []);
}
