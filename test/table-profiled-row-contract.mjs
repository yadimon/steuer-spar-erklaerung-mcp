import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { executeTableCursorMutation } from "../dist/table-cursor-executor.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "../dist/qt-native-client.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const catalog = loadProductProfile("2025").pageObjectsCatalog;
const heading = "Beiträge, Gebühren und Abgaben", tableName = "/.Bankgebuehren.Tab";
const headers = ["Nr.", "Datum", "Bezeichnung", "Betrag", "N", "%", "Netto"];
const cell = value => ({ display: value, edit: value, flags: 35, checkState: null });
const row = (number, name, amount) => [cell(number), cell(""), cell(name), cell(amount),
  { display: null, edit: null, flags: 49, checkState: 0 }, cell("0"), { ...cell(amount), flags: 1 }];
const rows = [row("31", "First", "3,00"), row("75", "Second", "7,00"), row("", "", "0,00")];
const rid = "42.111.4.-5", fieldRid = "42.111.4.-6";
const snapshot = (values, total, fingerprint) => ({
  ok: true, controllerBound: true, windowEnabled: true, modalBlocked: false, rows: values.length,
  readRows: values.length, columns: 7, headers, values, rowFingerprints: values.map(() => fingerprint.repeat(64)),
  hiddenColumns: [], hiddenRows: [], complete: true, canFetchMore: false, tableCount: 1,
  table: { id: 8, name: tableName, class: "DialogUITable", modelClass: "DialogUITableModel", visible: true, rows: values.length },
  summary: total, binding: {}, summaries: [], cursorFocusBinding: { tableId: 8, modelId: 9, tableName,
    tableAid: "Synthetic.RedThreadContent." + tableName, currentIndex: [-1, -1], selectedIndexes: [], modelFingerprint: fingerprint.repeat(64) },
});
const before = snapshot(rows, "10,00", "a"), removed = snapshot(rows.slice(1), "7,00", "b");
function guard(dirty) {
  const node = (i, p, type, aid, name, on) => ({ i, p, d: p < 0 ? 0 : 1, type, aid, name, on,
    rid: "42.111.4.-" + (10 + i), x: 100, y: 30, w: 200, h: 30, val: null, ro: null, checked: null, selected: null, scroll: null });
  const suffix = catalog.windows.main.headingContainerAutomationIdSuffix;
  return { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: 111, windowEnabled: true, modalBlocked: false, foreground: false,
    root: { aid: "Synthetic", name: "Synthetic window" }, windowRect: { x: 0, y: 0, w: 1200, h: 700 }, exactMatches: {},
    nodes: [node(0, -1, "Group", "Synthetic" + suffix, "", true), node(1, 0, "Text", "", heading, true),
      node(2, -1, "Button", "Synthetic.MainToolBar.tb_sichern", "", dirty)],
    stats: { n: 3, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
      valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
const command = { hwnd: 111, expectedPage: heading, sumLabel: "Summe", text: "First", expectedBefore: "10,00", expectedAfter: "7,00" };
const success = { ok: true, controllerBound: true, mutationAttempted: true, row: 0, column: 2, targetRid: rid,
  fieldRid, physicalInputUsed: false, targetForegroundBefore: false, targetForegroundAfter: false };
async function run({ operation = "table_delete", args = command, models = [before], guards = [guard(false)],
  dispatch = () => ({ result: success, receiptAcknowledged: true }) } = {}) {
  const writes = [], reads = [];
  const client = { binding: { hwnd: 111, pid: 7 }, request: async op => {
    reads.push(op);
    if (op === "ping") return { result: { ok: true, pid: 7, hwnd: 111, recoveryRequired: false,
      mutationAcknowledgmentRequired: false, capabilities: { profiledRowMutationProtocol: 1, tableTargetIdentityProtocol: 1 } } };
    if (op === "accessibility_snapshot") return { result: guards.shift(), durationMs: 1 };
    assert.equal(op, "table_snapshot"); return { result: models.shift(), durationMs: 1 };
  }, requestAcknowledged: async (op, input) => {
    assert.equal(op, "profiled_row_mutation"); writes.push(input);
    assert.equal(input.modelFingerprint, input.requireBackground ? "b".repeat(64) : before.cursorFocusBinding.modelFingerprint);
    return dispatch(input);
  } };
  const result = await executeTableCursorMutation(operation, args, async () => assert.fail("Unexpected Worker or write replay"),
    { qtNativeClient: client }, 2000, undefined, catalog);
  return { result, writes, reads };
}

const pending = await run({ models: [before, before, removed], guards: [guard(false), guard(true)] });
assert.equal(pending.writes.length, 1, JSON.stringify(pending)); assert.equal(pending.result.verified, true);
assert.equal(pending.result.physicalInputUsed, false); assert.equal(pending.result.geloescht, true);
assert.equal(pending.result.nativeUntouchedRowsVerified, true);
assert.equal(pending.reads.filter(op => op === "table_snapshot").length, 3);

const wrongRow = await run({ models: [before, snapshot([rows[0], rows[2]], "7,00", "b")] });
assert.equal(wrongRow.writes.length, 1); assert.equal(wrongRow.result.outcomeUnknown, true);
assert.equal(wrongRow.result.geloescht, null); assert.equal(wrongRow.result.retryable, false);

const ackLost = await run({ dispatch: () => { throw Error("Reply lost"); } });
assert.equal(ackLost.writes.length, 1); assert.equal(ackLost.result.reconciliationRequired, true);

const expectedMismatch = await run({ args: { ...command, expectedAfter: "8,00" } });
assert.equal(expectedMismatch.writes.length, 0); assert.equal(expectedMismatch.result.mutationStarted, false);
const stale = await run({ args: { ...command, targetRid: "42.111.4.-99" },
  dispatch: () => ({ result: { ok: false, code: "stale", mutationAttempted: false, outcomeUnknown: false }, receiptAcknowledged: false }) });
assert.equal(stale.writes.length, 1); assert.equal(stale.result.outcomeUnknown, false);
const unavailable = await executeTableCursorMutation("table_delete", command, async () => assert.fail("Unexpected Worker"),
  { qtNativeClientFor: async () => { throw new QtNativeTransportError("Binding unavailable", "native-startup", true); } },
  2000, undefined, catalog);
assert.equal(unavailable.mutationStarted, false); assert.equal(unavailable.kind, "native-startup");
assert.equal(unavailable.reconciliationRequired, true);

for (const operation of ["table_update", "table_delete"]) {
  const strict = { ...command, focuslessOnly: true, ...(operation === "table_update" ? { werte: [null, null, "Revised"] } : {}) };
  const noWorker = async () => assert.fail("A focusless-only request entered the Worker");
  const absent = await executeTableCursorMutation(operation, strict, noWorker, {}, 2000, undefined, catalog);
  assert.equal(absent.kind, "focusless-unavailable"); assert.equal(absent.mutationStarted, false);
  const oldQt = { binding: { pid: 7, hwnd: 111 }, request: async op => {
    assert.equal(op, "ping"); return { result: { ok: true, pid: 7, hwnd: 111,
      recoveryRequired: false, mutationAcknowledgmentRequired: false, capabilities: {} } };
  } };
  const unsupported = await executeTableCursorMutation(operation, strict, noWorker, { qtNativeClient: oldQt }, 2000, undefined, catalog);
  assert.equal(unsupported.kind, "focusless-unavailable"); assert.equal(unsupported.foregroundLeaseUsed, false);
  const page = await executeTableCursorMutation(operation, { ...strict, expectedPage: "Another page" }, noWorker,
    { qtNativeClientFor: async () => assert.fail("Unexpected Qt connection") }, 2000, undefined, catalog);
  assert.equal(page.resultingState, "unchanged"); assert.equal(page.physicalInputUsed, false);
}
const optOut = await executeTableCursorMutation("table_update", { ...command, focuslessOnly: false }, async (op, args) => {
  assert.equal(op, "table_update"); assert.deepEqual(args, command); return { ok: true };
}, {}, 2000, undefined, catalog);
assert.equal(optOut.ok, true);

const wrongAck = await run({ dispatch: () => ({ result: success, receiptAcknowledged: false }) });
assert.equal(wrongAck.result.outcomeUnknown, true); assert.equal(wrongAck.writes.length, 1);
const editArgs = { ...command, expectedAfter: "10,00", werte: [null, null, "First"] };
const noop = await run({ operation: "table_update", args: editArgs, models: [before, before], guards: [guard(false), guard(false)],
  dispatch: () => ({ result: { ...success, mutationAttempted: false }, receiptAcknowledged: false }) });
assert.equal(noop.result.verified, true); assert.equal(noop.result.mutationStarted, false); assert.deepEqual(noop.result.geaenderteSpalten, []);
const grouped = snapshot([row("31", "First", "1.234,56"), ...rows.slice(1)], "1.241,56", "a");
const sameAmount = await run({ operation: "table_update", models: [grouped, grouped], guards: [guard(false), guard(false)],
  args: { ...command, expectedBefore: "1241.56", expectedAfter: "1.241,56", werte: [null, null, null, "1234.56"] },
  dispatch: input => {
    assert.equal(input.value, "1234,56"); assert.equal(input.verifyOnly, true);
    return { result: { ...success, mutationAttempted: false }, receiptAcknowledged: false };
  } });
assert.equal(sameAmount.result.verified, true); assert.equal(sameAmount.result.mutationStarted, false);
assert.equal(sameAmount.result.ungespeichertNachher, false); assert.equal(sameAmount.result.zellen[0].ist, "1.234,56");
const unexpectedEdit = await run({ operation: "table_update", args: editArgs, dispatch: () => ({ result: success, receiptAcknowledged: true }) });
assert.equal(unexpectedEdit.result.outcomeUnknown, true); assert.equal(unexpectedEdit.writes.length, 1);
const flagged = guard(true);
flagged.nodes.push({ ...flagged.nodes[2], i: 3, rid: "42.111.4.-97", type: "TreeItem", aid: "Synthetic.Checker", name: "Synthetic warning", x: 1100 });
flagged.stats.n++;
const changed = snapshot([row("31", "Revised", "3,00"), ...rows.slice(1)], "10,00", "b");
const restore = await run({ operation: "table_update", args: { ...editArgs, werte: [null, null, "Revised"] },
  models: [before, changed, before], guards: [guard(false), flagged, guard(true)],
  dispatch: input => ({ result: { ...success, targetRid: input.requireBackground ? fieldRid : rid }, receiptAcknowledged: true }) });
assert.equal(restore.result.rolledBack, true); assert.equal(restore.result.rollback.dirtyStateUnchanged, false);
assert.equal(restore.writes.length, 2); assert.equal(restore.writes[1].value, "First");
assert.equal(restore.writes[1].text, "Revised"); assert.equal(restore.writes[1].targetRid, fieldRid);

// Exercise the public route, including the boundary between a missing capability
// and a failed native attempt. All model images and receipts are independent of
// the request payload, so a wrong row or amount cannot validate itself.
const config = { profileId: "2025", caseDir: tmpdir(), workspaceDir: tmpdir(), documentsDir: tmpdir(),
  resultDir: tmpdir(), backupsDir: tmpdir() };
const appendArgs = { hwnd: 111, expectedPage: heading, sumLabel: "Summe", expectedBefore: "10,00" };
const firstValues = ["", "28.02", "Third", "1.234,56"], secondValues = ["", "", "", "-4.56"];
const single = { ...appendArgs, werte: firstValues };
const batch = { ...appendArgs, zeilen: [{ werte: firstValues }, { werte: secondValues }], expectedAfter: "1.240,00" };
const third = row("", "Third", "1.234,56");
third[1] = cell("28.02");
const plusOne = snapshot([...rows.slice(0, -1), third, rows.at(-1)], "1.244,56", "b");
const plusTwo = snapshot([...plusOne.values.slice(0, -1), row("", "", "-4,56"), rows.at(-1)], "1.240,00", "c");
const addReceipt = (row, cellRids) => ({ result: { ok: true, controllerBound: true, mutationAttempted: true,
  row, cellRids, physicalInputUsed: false, targetForegroundBefore: false, targetForegroundAfter: false },
  receiptAcknowledged: true });
const receiptOne = addReceipt(2, { 1: rid, 2: fieldRid, 3: "42.111.4.-7" });
const receiptTwo = addReceipt(3, { 3: "42.111.4.-8" });
const refused = { result: { ok: false, code: "editor-open", mutationAttempted: false, outcomeUnknown: false },
  receiptAcknowledged: false };
async function append(operation, args, { ping = {}, models = [before, plusOne, plusTwo],
  guards = [guard(false), guard(true), guard(true)], replies = [() => receiptOne, () => receiptTwo],
  dependencies = qtNativeClient => ({ qtNativeClient }), workerCalls = [] } = {}) {
  const writes = [], reads = [], worker = [];
  const images = { ping: [{ ok: true, pid: 7, hwnd: 111, recoveryRequired: false, mutationAcknowledgmentRequired: false,
    capabilities: { profiledRowAddProtocol: 1 }, ...ping }], table_snapshot: models, accessibility_snapshot: guards };
  const qtNativeClient = { binding: { hwnd: 111, pid: 7 }, request: async op => {
    reads.push(op);
    return { result: images[op].shift(), durationMs: 1 };
  }, requestAcknowledged: async (op, input) => {
    writes.push({ op, ...input });
    return replies.shift()();
  } };
  const execute = createApiExecutor(config, async (op, input) => {
    worker.push({ op, input });
    return { ok: true, backend: "worker" };
  }, dependencies(qtNativeClient));
  const result = parseApiOperationResult(operation, await execute(operation, args, 2000));
  assert.deepEqual(worker, workerCalls, "Only an unsupported, non-strict request may reach the Worker");
  assert.deepEqual(writes.map(write => [write.op, write.kind]), writes.map(() => ["profiled_row_mutation", "add"]));
  return { result, reads, writes };
}
const singleAdded = await append("table_add", single);
const batchAdded = await append("table_add_rows", { ...batch, focuslessOnly: true });
for (const { result } of [singleAdded, batchAdded]) {
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.backend, "qt");
  assert.equal(result.verified, true);
  assert.equal(result.resultingState, "completed-verified");
  assert.equal(result.sumBefore, "10,00");
  assert.equal(result.ungespeichertVorher, false);
  assert.equal(result.ungespeichertNachher, true);
  assert.equal(result.physicalInputUsed, false);
  assert.equal(result.foregroundLeaseUsed, false);
  assert.deepEqual(result.newCheckerMessages, []);
}
const addRequest = { op: "profiled_row_mutation", kind: "add", expectedRootHwnd: 111, expectedPid: 7, objectId: 8,
  modelId: 9, tableAid: before.cursorFocusBinding.tableAid, modelFingerprint: "a".repeat(64), summary: "10,00",
  windowTitle: "Synthetic window", dirty: false, row: 2, column: 3, date: "28.02", description: "Third", value: "1234,56" };
assert.deepEqual(singleAdded.writes, [addRequest]);
assert.equal(singleAdded.result.sumAfter, "1.244,56");
assert.equal(singleAdded.result.tableBinding.row, 2);
assert.deepEqual(singleAdded.result.geaenderteSpalten, [1, 2, 3]);
assert.deepEqual(singleAdded.result.zellen.map(c => [c.rid, c.ist]), [[rid, "28.02"], [fieldRid, "Third"], ["42.111.4.-7", "1.234,56"]]);
assert.deepEqual(batchAdded.writes, [addRequest, { ...addRequest, modelFingerprint: "b".repeat(64), summary: "1.244,56",
  dirty: true, row: 3, date: "", description: "", value: "-4,56" }]);
assert.equal(batchAdded.result.sumAfter, "1.240,00");
assert.equal(batchAdded.result.completedCount, 2);
assert.equal(batchAdded.result.requestedCount, 2);
assert.deepEqual(batchAdded.result.zeilen.map(entry => [entry.index, entry.modelRow, entry.zellen.map(c => c.spalte)]),
  [[0, 2, [1, 2, 3]], [1, 3, [3]]]);
assert.deepEqual(batchAdded.result.mutationPostProof, { schemaVersion: 1, method: "qt-item-model", outcome: "appended-exact",
  rowsBefore: 3, rowsAfter: 5, beforeFingerprint: "a".repeat(64), afterFingerprint: "c".repeat(64) });

for (const [operation, args] of [["table_add", single], ["table_add_rows", batch]]) {
  for (const [options, kind] of [
    [{ dependencies: () => ({}) }, "focusless-unavailable"],
    [{ ping: { capabilities: { profiledRowMutationProtocol: 1 } } }, "focusless-unavailable"],
    [{ ping: { recoveryRequired: true } }, "precondition-failed"],
    [{ ping: { mutationAcknowledgmentRequired: true } }, "precondition-failed"],
  ]) {
    const denied = await append(operation, { ...args, focuslessOnly: true }, options);
    assert.equal(denied.result.kind, kind);
    assert.equal(denied.result.mutationStarted, false);
    assert.equal(denied.result.resultingState, "unchanged");
    assert.deepEqual(denied.writes, []);
  }
  const mismatch = await append(operation, { ...args, expectedAfter: "1.240,01" });
  assert.equal(mismatch.result.proofCheck, "append-expected-total");
  assert.deepEqual(mismatch.reads, []);
  assert.deepEqual(mismatch.writes, []);
  const staleSum = await append(operation, args, { models: [{ ...before, summary: "10,01" }] });
  assert.equal(staleSum.result.proofCheck, "append-initial-table");
  assert.deepEqual(staleSum.writes, []);
  const pendingAck = await append(operation, args, { ping: { mutationAcknowledgmentRequired: true } });
  assert.equal(pendingAck.result.proofCheck, "append-session");
  assert.deepEqual(pendingAck.reads, ["ping"]);
  assert.deepEqual(pendingAck.writes, []);
  const fallback = await append(operation, { ...args, focuslessOnly: false }, { ping: { capabilities: {} },
    workerCalls: [{ op: operation, input: args }] });
  assert.equal(fallback.result.backend, "worker");
  assert.deepEqual(fallback.writes, []);
}
const invalidTail = await append("table_add_rows", { ...batch, focuslessOnly: true,
  zeilen: [batch.zeilen[0], { werte: ["", "31.02", "Invalid", "-4,56"] }] });
assert.equal(invalidTail.result.kind, "focusless-unavailable");
assert.deepEqual(invalidTail.reads, []);
assert.deepEqual(invalidTail.writes, []);
const editorOpen = await append("table_add", single, { replies: [() => refused] });
assert.equal(editorOpen.result.kind, "editor-open");
assert.equal(editorOpen.result.mutationStarted, false);
assert.equal(editorOpen.result.outcomeUnknown, false);
assert.deepEqual(editorOpen.writes, [addRequest]);

function assertUncertain(result) {
  assert.equal(result.ok, false);
  assert.equal(result.verified, false);
  assert.equal(result.kind, "row-outcome-unknown");
  assert.equal(result.outcomeUnknown, true);
  assert.equal(result.resultingState, "unknown");
  assert.equal(result.reconciliationRequired, true);
  assert.equal(result.retryable, false);
  assert.equal(result.rollback, undefined);
}
for (const [reply, started] of [
  [() => ({ ...receiptOne, receiptAcknowledged: false }), true],
  [() => addReceipt(3, receiptOne.result.cellRids), true],
  [() => addReceipt(2, { 1: rid, 2: rid, 3: fieldRid }), true],
  [() => addReceipt(2, { 1: rid, 3: fieldRid }), true],
  [() => ({ ...receiptOne, result: { ...receiptOne.result, controllerBound: false } }), true],
  [() => { throw new QtNativeAcknowledgmentError("Lost receipt", "native-ack", receiptOne.result); }, true],
  [() => { throw new QtNativeTransportError("Lost reply", "native-connection", true); }, null],
]) {
  const failed = await append("table_add", single, { replies: [reply] });
  assertUncertain(failed.result);
  assert.equal(failed.result.mutationStarted, started);
  assert.deepEqual(failed.writes, [addRequest]);
}
const altered = structuredClone(plusOne);
altered.values[0][2] = cell("Foreign change");
const wrongNet = structuredClone(plusOne);
wrongNet.values[2][6].edit = "1.234,55";
const wrongDate = structuredClone(plusOne);
wrongDate.values[2][1].display = "27.02";
const wrongDefault = structuredClone(plusOne);
wrongDefault.values[2][4].checkState = 2;
const wrongWindow = guard(true);
wrongWindow.root.name = "Other synthetic window";
for (const [options, check] of [
  [{ models: [before, altered] }, "append-untouched-model"],
  [{ models: [before, wrongNet] }, "append-gross-net"],
  [{ models: [before, wrongDate] }, "append-text-readback"],
  [{ models: [before, wrongDefault] }, "append-defaults"],
  [{ models: [before, { ...plusOne, summary: "1.244,55" }] }, "append-total-readback"],
  [{ guards: [guard(false), flagged] }, "append-checker"],
  [{ guards: [guard(false), guard(false)] }, "append-window-dirty"],
  [{ guards: [guard(false), wrongWindow] }, "append-window-dirty"],
]) {
  const failed = await append("table_add_rows", batch, options);
  assertUncertain(failed.result);
  assert.equal(failed.result.proofCheck, check);
  assert.equal(failed.result.completedCount, 0);
  assert.deepEqual(failed.result.zeilen, []);
  assert.deepEqual(failed.writes, [addRequest], "A failed postcondition must stop the batch at its first row");
}
const triple = { ...batch, zeilen: [...batch.zeilen, { werte: ["", "", "", "1,00"] }], expectedAfter: "1.241,00" };
for (const options of [
  { replies: [() => receiptOne, () => refused] },
  { replies: [() => receiptOne, () => ({ ...receiptTwo, receiptAcknowledged: false })] },
  { models: [before, plusOne, { ...plusTwo, summary: "1.240,01" }] },
]) {
  const partial = await append("table_add_rows", triple, options);
  assertUncertain(partial.result);
  assert.equal(partial.result.mutationStarted, true);
  assert.equal(partial.result.requestedCount, 3);
  assert.equal(partial.result.completedCount, 1);
  assert.deepEqual(partial.result.zeilen, batchAdded.result.zeilen.slice(0, 1));
  assert.deepEqual(partial.writes, batchAdded.writes, "No third row, automatic rollback or retry after a partial batch");
}
console.log("table-profiled-row-contract: verified deletion, updates, single and batch additions, postconditions and acknowledgment boundaries");
