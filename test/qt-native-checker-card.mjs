import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { parseApiOperationResult } from "../dist/result-contract.js";
import { QtNativeAcknowledgmentError } from "../dist/qt-native-client.js";

const root = tmpdir();
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const main = { hwnd: 42, pid: 7, class: "Qt692QWindowIcon", title: "Test - C:\\synthetic\\sample.Gew2025",
  order: 0, x: 0, y: 0, w: 1200, h: 800, minimized: false, hung: false };
const inventory = { ok: true, windows: [main], untitledWindows: [], visibleWindowCount: 1, productWindowCount: 1 };
const aid = "main.NavFrameSSE.PrueferWidgetSSE.SteuerPruefer", title = "ELSTER-Hinweis zur Prüfung", other = "Zweite Meldung";
const text = "Ein reiner Prüferhinweis.\nDer Link am Ende des Texts darf niemals ausgelöst werden.";
const args = { name: title, hwnd: main.hwnd };
const card = { treeId: 7, modelId: 8, labelId: 9, rows: 3, row: 1 };
const next = { ...card, row: 2, labelId: 10 };
const rid = id => "42.42.4." + id;
const context = { expectedWindowTitle: main.title, expectedRootHwnd: 42, expectedPid: 7, expectedPage: "Beispiel",
  expectedDirty: false, expectedInputTick: null, treeAid: aid, treeRid: rid(5), rid: rid(7), expectedName: title };
const expand = { ...context, card, expectedExpanded: false, detailRid: null };
const collapse = { ...expand, expectedExpanded: true, detailRid: rid(11) };
const second = { ...collapse, expectedName: other, rid: rid(8), detailRid: rid(12), card: next };

function page(open = [], first = title) {
  const nodes = [];
  function add(id, type, name, extra = {}) {
    nodes.push({ i: nodes.length, p: -1, d: 0, rid: rid(id), type, name, aid, x: 30, y: 100 + nodes.length * 100,
      w: 280, h: 22, on: true, val: null, ro: null, selected: null, checked: null, scroll: null, ...extra });
  }
  add(0, "Group", "", { aid: "main.ClientFrameSSE.ClientHeader" });
  add(1, "Text", "Beispiel", { aid: "main.ClientFrameSSE.ClientHeader.QLabel", p: 0, d: 1 });
  add(2, "ToolBar", "", { aid: "main.MainToolBar" });
  add(3, "Button", "Sichern", { aid: "main.MainToolBar.tb_sichern", p: 2, d: 1, on: false });
  add(4, "CheckBox", "Prüfer", { aid: "main.MainToolBar.tb_pruefer", p: 2, d: 1, checked: true });
  add(5, "Tree", "", { h: 460 });
  const row = { p: 5, d: 1 };
  add(6, "TreeItem", "2 Tipps oder Zusatzinformationen", row);
  add(7, "TreeItem", first, row);
  add(8, "TreeItem", other, { ...row, y: 1040 });
  for (const [id, name, y] of open) add(id, "TreeItem", name, { ...row, x: 55, y, h: 100 });
  return { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: main.hwnd, checkerStartProtocol: 1,
    windowEnabled: true, modalBlocked: false, windowRect: { x: 0, y: 0, w: main.w, h: main.h },
    root: { aid: "main", name: main.title }, nodes, exactMatches: {},
    stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
      truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
const firstOpen = [11, title, 900], both = page([firstOpen, [12, other, 1100]]), active = page([firstOpen]), closed = page();
const proof = (expanded, extra = {}) => ({ action: "checker_card", expanded, name: title, rid: rid(7), card, text, ...extra });
const receipt = (action, expanded, extra = {}) => ({ action, expanded, name: title, rid: rid(7), card, ...extra });
const opened = receipt("checker_expand", true), collapsed = receipt("checker_collapse", false);

async function trial(operation, pages, proofs, mutations = [], { input = args, ticks = [123, 123], desktop = "Synthetic", checkerCard = true } = {}) {
  const calls = [], writes = [], workers = [];
  const reads = {
    window_context: () => ({ windows: [main], unique: true, boundMain: true, title: main.title,
      inputTick: ticks.shift(), exactLaunchCase: false, windowCaseMatch: null }),
    window_inventory: () => inventory,
    accessibility_snapshot: () => pages.shift(),
    checker_card: () => proofs.shift(),
  };
  const client = {
    extensionsAvailable: { checkerCard },
    binding: { hwnd: 42, pid: 7, desktop },
    async request(op, params) {
      calls.push([op, params]);
      return { result: { ok: true, controllerBound: true, checkerProtocol: 1, mutationAttempted: false, ...reads[op]() }, durationMs: 2 };
    },
    async requestAcknowledged(op, params) {
      writes.push([op, params]);
      const response = await mutations.shift();
      return { result: { ok: true, controllerBound: true, checkerProtocol: 1, mutationAttempted: true, ...response },
        receiptAcknowledged: true, durationMs: 3 };
    },
  };
  const execute = createApiExecutor(config, async (op, params) => {
    workers.push([op, params]);
    return { ok: false, kind: "synthetic-worker", error: "Unsupported on Qt." };
  }, { qtNativeClient: client });
  const result = await execute(operation, ({ checker_reset: { hwnd: 42 }, checker_open: input, checker_detail: input })[operation], 4000);
  return { result: parseApiOperationResult(operation, result), calls, writes, workers };
}
const legacy = await trial("checker_open", [], [], [], { checkerCard: false });
assert.deepEqual(legacy.calls, []);
assert.deepEqual(legacy.writes, []);
assert.equal(legacy.workers.length, 1);
const start = await trial("checker_open", [closed, active], [proof(false), proof(true)], [opened]);
assert.equal(start.result.ok, true, JSON.stringify(start.result));
assert.equal(start.result.text, text);
assert.equal(start.result.zeilen, 2);
assert.equal(start.result.backend, "qt");
assert.equal(start.result.ocrVerwendet, false);
assert.equal(start.result.resultingState, "detail-verified");
assert.equal(start.result.performance.workerProcessCount, 0);
assert.equal(start.result.kontrollbildEnthalten, false);
assert.deepEqual(start.writes, [["checker_expand", expand]]);
assert.deepEqual(start.workers, []);
assert.deepEqual(start.calls.filter(([op]) => op === "checker_card").map(([, p]) => [p.expectedExpanded, p.readText]),
  [[false, true], [true, true]]);
const passive = await trial("checker_detail", [active], [proof(true)]);
assert.equal(passive.result.text, text);
assert.deepEqual(passive.writes, []);
const inactive = { ...closed, nodes: closed.nodes.slice(0, 5).with(4, { ...closed.nodes[4], checked: false }),
  stats: { ...closed.stats, n: 5 } };
const fromClosed = await trial("checker_open", [inactive, inactive, closed, closed, closed, active], [proof(false), proof(true)],
  [{ action: "press", rid: rid(4), aid: "main.MainToolBar.tb_pruefer", name: "Prüfer", checkerWasOff: true }, opened]);
assert.equal(fromClosed.result.ok, true, JSON.stringify(fromClosed.result));
assert.deepEqual(fromClosed.writes.map(([op]) => op), ["accessibility_action", "checker_expand"]);
assert.deepEqual(fromClosed.workers, []);
const unsupported = await trial("checker_open", [closed], [{ ok: false, code: "checker-unsupported" }]);
assert.deepEqual(unsupported.workers, [["checker_open_plan", { schemaVersion: 1, planKind: "checker-open", ...args }]]);
assert.deepEqual(unsupported.writes, []);
assert.deepEqual((await trial("checker_open", [active], [proof(true)])).writes, []);
assert.equal((await trial("checker_detail", [closed], [])).result.kind, "precondition-failed");
assert.equal((await trial("checker_open", [closed], [], [], { input: { name: "ELSTER" } })).result.kind, "checker-message");
const reset = await trial("checker_reset", [both, active, closed],
  [proof(true, { name: other, rid: rid(8), card: next }), proof(true)],
  [{ ...collapsed, name: other, rid: rid(8), card: next }, collapsed]);
assert.equal(reset.result.ok, true, JSON.stringify(reset.result));
assert.deepEqual(reset.result.geschlossen, [other, title]);
assert.equal(reset.result.ohneOffeneKarten, true);
assert.deepEqual(reset.writes, [["checker_collapse", second], ["checker_collapse", collapse]]);

const refused = await trial("checker_open", [closed], [proof(false)], [{ ok: false, mutationAttempted: false, code: "stale" }]);
assert.equal(refused.result.kind, "stale");
assert.equal(refused.writes.length, 1);
assert.deepEqual(refused.workers, []);
assert.equal(refused.result.outcomeUnknown, false);
const unsafe = await trial("checker_open", [page([], "Daten löschen")], [], [], { input: { name: "Daten löschen" } });
assert.equal(unsafe.result.kind, "blocked");
assert.deepEqual(unsafe.writes, []);
const lost = { then(resolve, reject) { reject(new QtNativeAcknowledgmentError("Lost", "receipt", { mutationAttempted: true })); } };
for (const failed of [
  await trial("checker_open", [closed], [proof(false)], [lost]),
  await trial("checker_open", [closed], [proof(false)], [{ ...opened, rid: rid(111) }]),
  await trial("checker_open", [closed, active], [proof(false), proof(true, { text: "Fremder Text" })], [opened]),
  await trial("checker_open", [closed, active], [proof(false), proof(true)], [opened], { desktop: "", ticks: [3, 4] }),
  await trial("checker_reset", [active, { ...closed, modalBlocked: true }], [proof(true)], [collapsed]),
]) {
  assert.equal(failed.result.ok, false);
  assert.equal(failed.result.outcomeUnknown, true);
  assert.equal(failed.result.retryable, false);
  assert.equal(failed.result.cleanupRequired, true);
  assert.equal(failed.writes.length, 1);
  assert.deepEqual(failed.workers, []);
}
