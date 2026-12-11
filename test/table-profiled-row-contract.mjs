import assert from "node:assert/strict";
import { executeTableCursorMutation } from "../dist/table-cursor-executor.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { QtNativeTransportError } from "../dist/qt-native-client.js";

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
console.log("table-profiled-row-contract: verified delayed deletion, preconditions, exact remaining cells and acknowledgment boundaries");
