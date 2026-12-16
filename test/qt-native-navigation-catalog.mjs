import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const dir = tmpdir();
const config = { profileId: "2025", caseDir: dir, workspaceDir: dir, documentsDir: dir, resultDir: dir, backupsDir: dir };
const binding = { pid: 7, hwnd: 42 };
const title = "Synthetic case";
const read = { ok: true, controllerBound: true, mutationAttempted: false };
const window_context = { ok: true, windows: [binding], boundMain: true, unique: true, title, inputTick: 21,
  exactLaunchCase: false, windowCaseMatch: null };
const navigationPath = ["Forms", "Target page"];
const args = { navigationPath };
const candidate = { treeId: 31, modelId: 32, path: [{ row: 3, label: "Forms" }, { row: 0, label: "Target page" }] };
const lookup = { ...read, complete: true, visited: 12, hits: 1, candidate, pathProtocol: 1, selected: false };
const view = { visible: false, selection: "a".repeat(64), viewId: 1, selectionId: 2 };
const visible = { ...view, visible: true };
const nodes = [["Group", "", "ClientFrameSSE.ClientHeader"], ["Text", "Start page", "ClientFrameSSE.ClientHeader.QLabel"],
  ["Tree", "", "NavWidgetSSE"]].map(([type, name, suffix], i) => ({
  type, name, aid: "main." + suffix, i, p: [-1, 0, -1][i], d: [0, 1, 0][i], rid: "42.42.4." + (i + 1),
  x: 10, y: 30 + 40 * i, w: 200, h: 28, on: true, val: null, ro: null, checked: null, selected: null, scroll: null,
}));
const snapshot = { ...read, scope: "qt-accessibility-content", hwnd: binding.hwnd, navigationModelProtocol: 1,
  windowEnabled: true, modalBlocked: false, windowRect: { x: 0, y: 0, w: 1200, h: 800 },
  root: { aid: "main", name: title }, nodes, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
const catalog = (scope, items) => ({ ...binding, ...read, complete: true, catalogProtocol: 1, scope, items, count: items.length });
const row = (name, depth = 1) => ({ name, depth, selected: false, expanded: false, on: true });
const navigation = { scope: "navigation", type: "TreeItem" };
const button = { name: "Prüfer", type: "Button", on: true, checked: false, checkable: true };
const command = { ...button, name: "Baum komplett aufklappen", type: "MenuItem" };

async function trial(operation, input, options = {}) {
  const calls = [], writes = [], workers = [];
  const lookups = options.lookups ?? [{ ...lookup, view }, { ...lookup, view: visible }];
  const client = {
    binding,
    async request(op, params) {
      calls.push([op, params]);
      const responses = { window_context, accessibility_snapshot: snapshot,
        navigation_catalog: options.catalog, command_catalog: options.catalog,
        navigation_lookup: lookups[calls.filter(([key]) => key === "navigation_lookup").length - 1] };
      return { result: structuredClone(responses[op]), durationMs: 1 };
    },
    async requestAcknowledged(op, params) {
      writes.push([op, params]);
      return { receiptAcknowledged: options.receipt ?? true, durationMs: 1,
        result: { ok: true, controllerBound: true, mutationAttempted: true, physicalInputUsed: false,
          dispatch: "qt-navigation-reveal", ...options.action } };
    },
  };
  const exec = createApiExecutor(config, async op => { workers.push(op); assert.fail("Unexpected Worker"); },
    options.dependencies ?? { qtNativeClient: client });
  const result = parseApiOperationResult(operation, await exec(operation, input, 10_000));
  assert.deepEqual(workers, []);
  return { result, calls, writes };
}

const items = [row("Forms"), row("Target page", 2), row("Steuerdaten versenden"), row("Target page", 2)];
const inventory = catalog("navigation", items);
const found = await trial("find", { ...navigation, name: "arg", contains: true }, { catalog: inventory });
assert.equal(found.result.ok, true, JSON.stringify(found.result));
assert.deepEqual(found.result.hits.map(h => [h.path, h.gesperrt]), [[navigationPath, false], [["Steuerdaten versenden", "Target page"], true]]);
assert.deepEqual(found.calls.map(([op]) => op), ["window_context", "navigation_catalog"]);
assert.deepEqual(found.writes, []);
const current = { ...navigation, scope: "current" };
const currentRows = [row("Forms"), { ...row("Target page", 2), selected: true }];
const single = { ...catalog("current", currentRows), visible: false };
const cursor = await trial("find", current, { catalog: single });
assert.equal(cursor.result.ok, true, JSON.stringify(cursor.result));
assert.equal(cursor.calls[1][1].currentOnly, true);
assert.equal(cursor.result.count, 1);
assert.deepEqual(cursor.result.hits[0].path, navigationPath);
assert.equal(cursor.result.hits[0].visible, false);
assert.deepEqual(cursor.writes, []);
assert.equal((await trial("find", { ...current, name: "Forms" }, { catalog: single })).result.count, 0);
assert.equal((await trial("find", current, { catalog: catalog("current", []) })).result.count, 0);
for (const patch of [inventory, { visible: null }, catalog("current", items.slice(0, 2)),
  catalog("current", [row("Forms"), { ...row("Other"), selected: true }])]) {
  const refused = await trial("find", current, { catalog: { ...single, ...patch } });
  assert.equal(refused.result.kind, "native-contract");
  assert.deepEqual(refused.writes, []);
}
const empty = { hasData: false, hasDataInBranch: false, marked: "unmarked", visited: false, hasNote: false, hasExplanation: false };
const branch = { ...empty, hasDataInBranch: true, visited: true, marked: "unready", hasNote: true };
const direct = { ...empty, hasData: true, hasDataInBranch: true, marked: "ready", hasExplanation: true };
const statusArgs = { ...navigation, includeStatus: true };
const states = (rows) => ({ ...catalog("navigation", rows), statusProtocol: 1 });
const statusRows = [{ ...row("Forms"), status: branch }, { ...row("Target", 2), status: direct },
  ...Array.from({ length: 100 }, (_, i) => ({ ...row("Empty " + i), status: empty }))];
const withStatus = { catalog: states(statusRows) };
const marked = await trial("find", statusArgs, withStatus);
assert.equal(marked.result.ok, true, JSON.stringify(marked.result));
assert.equal(marked.calls.at(-1)[1].includeStatus, true);
assert.equal(marked.result.total, 102);
assert.equal(marked.result.nextOffset, 100);
assert.deepEqual(marked.result.hits[1].status, direct);
assert.deepEqual(marked.result.statusSummary, {
  withData: 1, branchOnly: 1, empty: 100, ready: 1, unready: 1, unmarked: 100, visited: 1, withNote: 1, withExplanation: 1,
});
assert.deepEqual(marked.writes, []);
const tail = await trial("find", { ...statusArgs, offset: marked.result.nextOffset }, withStatus);
assert.equal(tail.result.count, 2);
assert.deepEqual(tail.result.statusSummary, marked.result.statusSummary);
const filtered = await trial("find", { ...statusArgs, name: "Forms" }, withStatus);
assert.deepEqual(filtered.result.statusSummary, {
  withData: 0, branchOnly: 1, empty: 0, ready: 0, unready: 1, unmarked: 0, visited: 1, withNote: 1, withExplanation: 0,
});
const active = await trial("find", { ...current, includeStatus: true }, { catalog: {
  ...single, statusProtocol: 1, items: [{ ...currentRows[0], status: branch }, { ...currentRows[1], status: direct }],
} });
assert.deepEqual(active.result.hits[0].status, direct);
assert.equal(active.result.statusSummary.branchOnly, 0);
assert.equal(active.result.statusSummary.ready, 1);
assert.equal(found.calls.at(-1)[1].includeStatus, undefined);
assert.equal("statusSummary" in found.result, false);
assert.equal("status" in found.result.hits[0], false);
for (const status of [undefined, null, { ...empty, marked: "complete" }, { ...empty, hasData: true },
  { ...direct, visited: 1 }, { ...branch, noteText: "private" }]) {
  const wrong = await trial("find", { ...statusArgs, name: "unmatched" }, { catalog: states([{ ...row("Form"), status }]) });
  assert.equal(wrong.result.kind, "native-contract");
  assert.deepEqual(wrong.writes, []);
}
for (const patch of [inventory, { pid: 8 }, { statusProtocol: 2 }, { complete: false }, { scope: "current" }]) {
  const wrong = await trial("find", statusArgs, { catalog: { ...withStatus.catalog, ...patch } });
  assert.equal(wrong.result.kind, "native-contract");
}
assert.equal((await trial("find", navigation, withStatus)).result.kind, "native-contract");
assert.equal((await trial("find", statusArgs, { dependencies: {} })).result.kind, "bad-args");
for (const input of [{ type: "TreeItem" }, { scope: "commands", type: "Button" }]) {
  const wrong = await trial("find", { ...input, includeStatus: true });
  assert.equal(wrong.result.kind, "bad-args");
  assert.deepEqual(wrong.calls, []);
}

const many = { catalog: catalog("navigation", Array.from({ length: 141 }, (_, i) => row("Entry " + i))) };
const first = (await trial("find", navigation, many)).result;
assert.deepEqual([first.total, first.count, first.incomplete, first.nextOffset], [141, 100, true, 100]);
const last = (await trial("find", { ...navigation, offset: first.nextOffset }, many)).result;
assert.deepEqual([last.count, last.hits[0].name, last.incomplete, last.nextOffset], [41, "Entry 100", false, null]);
const large = (await trial("find", navigation, { catalog: catalog("navigation",
  Array.from({ length: 100 }, () => row("x".repeat(1024)))) })).result;
assert(large.count > 0 && large.count < 100);
assert.equal(large.nextOffset, large.count);
const tools = await trial("find", { scope: "commands", type: "MenuItem" }, { catalog: catalog("commands", [button, command]) });
assert.deepEqual(tools.result.hits, [command]);
assert.deepEqual(tools.writes, []);
for (const patch of [{ controllerBound: false }, { complete: false }, { outcomeUnknown: true }, { count: 99 },
  { pid: 8 }, { hwnd: 43 }, { catalogProtocol: 0 }, { scope: "commands" }, catalog("navigation", [row("Invalid", 2)]),
  catalog("navigation", [{ ...row("Invalid"), rid: "unexpected" }])]) {
  const refused = await trial("find", navigation, { catalog: { ...inventory, ...patch } });
  assert.equal(refused.result.kind, "native-contract");
  assert.deepEqual(refused.writes, []);
}
for (const [operation, input] of [["scroll", args], ["find", navigation], ["goto", { ...args, name: "Target page" }]]) {
  assert.equal((await trial(operation, input, { dependencies: {} })).result.kind, "bad-args");
}
assert.equal((await trial("find", { type: "TreeItem", offset: 0 })).result.kind, "bad-args");
const shown = await trial("scroll", args);
assert.equal(shown.result.ok, true, JSON.stringify(shown.result));
assert.equal(shown.result.verified, true);
assert.equal(shown.result.physicalInputUsed, false);
assert.deepEqual(shown.calls.map(([op]) => op), ["window_context", "accessibility_snapshot", "navigation_lookup", "navigation_lookup"]);
assert.deepEqual(shown.writes, [["navigation_reveal", { ...shown.calls[2][1], candidate, selected: false, view }]]);
const already = await trial("scroll", args, { lookups: [{ ...lookup, view: visible }] });
assert.equal(already.result.mutationAttempted, false);
assert.deepEqual(already.writes, []);
for (const input of [{ mode: "list" }, { vPercent: 0 }, { contains: true }, { name: "Other" }, { navigationPath: ["Steuerdaten versenden"] }]) {
  const refused = await trial("scroll", { ...args, ...input });
  assert.equal(refused.result.ok, false);
  assert.deepEqual(refused.writes, []);
}
for (const options of [{ lookups: [{ ...lookup, view }, { ...lookup, view: visible, selected: true }] },
  { action: { ok: false, code: "NATIVE_OPERATION_FAILED", outcomeUnknown: true } },
  { receipt: false }, { action: { physicalInputUsed: true } }, { action: { outcomeUnknown: true } },
  ...[view, { ...visible, selection: "b".repeat(64) }, { ...visible, selectionId: 4 }, { ...visible, viewId: 7 }]
    .map(after => ({ lookups: [{ ...lookup, view }, { ...lookup, view: after }] }))]) {
  const refused = await trial("scroll", args, options);
  assert.equal(refused.result.ok, false);
  assert.equal(refused.result.outcomeUnknown, true);
  assert.equal(refused.result.retryable, false);
  assert.equal(refused.writes.length, 1);
}
