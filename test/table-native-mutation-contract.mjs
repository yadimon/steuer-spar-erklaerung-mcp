import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { mock } from "node:test";
import { executeTableCursorMutation, executeTableCursorRead } from "../dist/table-cursor-executor.js";
import { QtNativeAcknowledgmentError } from "../dist/qt-native-client.js";
import { findQtNativeTableTarget } from "../dist/qt-native-tables.js";
import { SSE_API_OPERATION_SCHEMAS } from "../dist/operation-catalog.js";
import { SSE_MCP_UI_SCHEMAS } from "../dist/mcp-schemas-ui.js";
import { parseApiOperationResult } from "../dist/result-contract.js";
import { tableAddCursorFailure } from "../dist/table-add-cursor-result.js";

// Synthetic complete Qt model and workers; no API, process or desktop.
const copy = value => structuredClone(value);
const headers = ["Nr.", "Datum", "Bezeichnung", "Betrag", "N", "%", "Netto"];
const name = "/.Synthetic.Expenses", aid = `Synthetic.RedThreadContent.DialogUI.${name}`;
const scalar = display => ({ display, edit: display, flags: 35, checkState: null });
const base = { ok: true, controllerBound: true, windowEnabled: true, modalBlocked: false,
  rows: 10, readRows: 10, columns: 7, headers,
  values: Array.from({ length: 10 }, (_, row) => ["", "01.01", row === 7 ? "Target" : `Synthetic ${row}`, "10,00", "", "0", "10,00"]
    .map((value, column) => column === 4 ? { display: "", edit: false, flags: 49, checkState: 0 }
      : column === 6 ? { ...scalar(value), flags: 1 } : scalar(value))),
  rowFingerprints: Array.from({ length: 10 }, (_, row) => String(row).repeat(64)), hiddenColumns: [], hiddenRows: [],
  complete: true, canFetchMore: false, tableCount: 1, table: { id: 9, name, class: "DialogUITable", visible: true, rows: 10, columns: 7 },
  summary: "100,00", binding: {}, summaries: [{ label: "Summe", vorkommen: 1, wert: "100,00" }],
  cursorFocusBinding: { tableId: 9, modelId: 10, tableName: name, tableAid: aid,
    currentIndex: [2, 0], selectedIndexes: [[2, 0]], modelFingerprint: "c".repeat(64) } };
const baseBinding = { hwnd: 111, pid: 7, inputEpoch: 123, dirty: true, dpi: 96, clientOrigin: [100, 200],
  windowTitle: "Synthetic case", windowFingerprint: "a".repeat(64), snapshot: { kopf: headers, navigationBinding: {
    complete: true, editorFree: true, heading: "EDV-Kosten", tableRootAid: aid, tableRootRid: "42.777.4.-20",
    contentSignature: "b".repeat(64), scopePrefix: "Synthetic.Scope", selectionMethod: "synthetic",
    summaryIdentity: "Synthetic.Sum", summaryValue: "100,00", summaryRid: "42.777.4.-21", summaryAid: "Synthetic.Sum",
    headers: headers.map((name, column) => ({ name, aid: `${aid}.${column}`, rid: `42.777.4.-${30 + column}` })) } } };
const duplicateCalculated = copy(base);
duplicateCalculated.values[7][3] = scalar('0,17');
duplicateCalculated.values[7][6] = { ...scalar('0,17'), flags: 1 };
assert.deepEqual(findQtNativeTableTarget(duplicateCalculated, '0,17'), { row: 7, column: 3 });
const duplicateEnabled = copy(duplicateCalculated); duplicateEnabled.values[7][6].flags = 35;
assert.equal(findQtNativeTableTarget(duplicateEnabled, '0,17'), null, 'Two enabled cells remain ambiguous.');
const duplicateRows = copy(duplicateCalculated); duplicateRows.values[8][3] = scalar('0,17');
assert.equal(findQtNativeTableTarget(duplicateRows, '0,17'), null, 'Two eligible rows must remain ambiguous.');
const disabledTarget = copy(duplicateCalculated); disabledTarget.values[7][3].flags = 1;
assert.equal(findQtNativeTableTarget(disabledTarget, '0,17'), null, 'Disabled cells cannot supply cursor authority.');
const unselectableTarget = copy(duplicateCalculated); unselectableTarget.values[7][3].flags = 32;
assert.equal(findQtNativeTableTarget(unselectableTarget, '0,17'), null, 'Enabled alone does not prove selection capability.');
const originalArgs = { hwnd: 111, expectedPage: "EDV-Kosten", text: "Target", sumLabel: "Summe", expectedBefore: "100,00",
  expectedAfter: "100,00", werte: [null, null, "Updated", null, null, null, null] };
const enumCatalog = { pages: { synthetic: { tables: { exact: {
  automationIdSection: "grpEmpf13b", sumLabel: "Summe", sumOccurrence: 1, columns: [
    { index: 3, header: "Kategorie", controlType: "ComboBox", valueKind: "enum", writePolicy: "typed-selection-required" },
  ],
} } } } };
function nativeGeometry(op, model, binding) {
  const node = (value, index) => ({ i: index, p: index ? 0 : -1, d: index ? 1 : 0, name: "", on: true,
    val: null, ro: null, checked: null, selected: null, scroll: null, ...value });
  const expected = binding.snapshot.navigationBinding;
  if (op === "objects") return { ok: true, complete: true, windowEnabled: true, modalBlocked: false, objects: [
    { id: model.table.id, parentId: 0, name: model.table.name, class: "DialogUITable", visible: true, enabled: true,
      rootRect: [0, 0, 700, 240], nativeScreenRect: [100, 200, 700, 240] },
    { id: 11, parentId: model.table.id, name: "qt_scrollarea_viewport", class: "QWidget", visible: true, enabled: true,
      rootRect: [4, 24, 692, 212], nativeScreenRect: [104, 224, 692, 212] },
  ] };
  const nodes = [node({ type: "Table", rid: expected.tableRootRid, aid: expected.tableRootAid, x: 100, y: 200, w: 700, h: 240 }, 0),
    ...expected.headers.map((header, column) => node({ ...header, type: "Header", x: 100 + 80 * column, y: 200, w: 80, h: 24 }, column + 1))];
  return { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: 111, windowEnabled: true, modalBlocked: false, nodes,
    windowRect: { x: 100, y: 200, w: 900, h: 600 }, exactMatches: {}, stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "",
      truncated: false, depthLimited: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}

async function run(options = {}) {
  const targetRow = options.targetRow ?? 7;
  const model = copy(base), binding = copy(baseBinding), keys = [], positions = [], mutations = [], focuses = [], probes = [], locations = [], releases = [], releasePhases = [], preparations = [], phases = [];
  const live = { inputEpoch: binding.inputEpoch, dirty: binding.dirty, windowFingerprint: binding.windowFingerprint, editorFree: true };
  let positionCheckpointed = false;
  const targetColumn = options.hiddenColumnBeforeTarget ? 3 : 2;
  const activeHeaders = options.category ? ["Nr.", "Datum", "Bezeichnung", "Kategorie", "%", "Netto"] : headers;
  if (options.category) {
    model.columns = 6; model.headers = activeHeaders; model.table.name = "/.grpEmpf13b.Empf13b";
    binding.snapshot.kopf = activeHeaders; binding.snapshot.navigationBinding.heading = "Synthetic category page";
    const categoryAid = `Synthetic.RedThreadContent.DialogUI.${model.table.name}`;
    binding.snapshot.navigationBinding.tableRootAid = categoryAid;
    binding.snapshot.navigationBinding.headers = activeHeaders.map((name, column) => ({ name, aid: `${categoryAid}.${column}`, rid: `42.777.4.-${30 + column}` }));
    model.cursorFocusBinding.tableName = model.table.name; model.cursorFocusBinding.tableAid = categoryAid;
    model.values = model.values.map((cells, row) => [cells[0], cells[1], cells[2],
      { ...scalar(row === 0 ? "Sonst. Leistung Drittland" : "Sonst. Leistung EU"), edit: row === 0 ? 2 : 1 }, scalar("19"), { ...scalar("10,00"), flags: 1 }]);
    if (options.enumUnknown) model.values[0][3] = { ...scalar("Sonst. Leistung EU"), edit: 1 };
    if (options.enumAmbiguous) model.values[1][3] = { ...scalar("Sonst. Leistung Drittland"), edit: "2" };
  }
  let lease = { schemaVersion: 1, nonce: randomUUID(), rootHwnd: 111, targetPid: 7, inputEpoch: 123,
    previous: { hwnd: 222, pid: 8, start: "133000000000000001", class: "SyntheticCaller" }, previousCursor: null };
  const initialNonce = lease.nonce;
  const selected = () => [`Synthetic.cell.${model.cursorFocusBinding.currentIndex[0]}`];
  if (options.hiddenColumn) {
    model.columns = 8; model.headers = [...headers, "Hidden metadata"]; model.hiddenColumns = [7];
    for (const row of model.values) row.push(scalar("Unchanged hidden metadata"));
  }
  if (options.hiddenColumnBeforeTarget) {
    model.columns = 8; model.table.columns = 8;
    model.headers = [...headers]; model.headers.splice(1, 0, "Hidden metadata"); model.hiddenColumns = [1];
    for (const row of model.values) row.splice(1, 0, scalar("Unchanged hidden metadata"));
  }
  options.initial?.(model, binding);
  const positionRow = options.appendSeek
    ? Array.from({ length: model.rows }, (_, row) => row).filter(row => !model.hiddenRows.includes(row)).at(-1) : targetRow;
  const client = { binding: { hwnd: 111, pid: 7 }, request: async (op, args) => {
    if (op === "ping") return { result: { ok: true, pid: 7, hwnd: 111, recoveryRequired: false,
      mutationAcknowledgmentRequired: false, capabilities: { tableFocusOnlyProtocol: 1, tablePositionNumberProtocol: options.noPositionProtocol ? 0 : 1,
        tableTargetIdentityProtocol: options.nativeIdentity ? 1 : 0 } } };
    if (op === "table_target_identity") {
      assert.equal(args.modelFingerprint, model.cursorFocusBinding.modelFingerprint);
      assert.equal(args.tableAid, model.cursorFocusBinding.tableAid);
      assert.equal(args.text, model.values[targetRow][targetColumn].display);
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, row: targetRow,
        column: targetColumn, targetRid: options.identityRid ?? args.targetRid ?? "Synthetic.target.7" } };
    }
    if (["objects", "accessibility_snapshot"].includes(op)) {
      const result = nativeGeometry(op, model, binding);
      options.geometryDone?.(op, positions.length, focuses.length);
      return { result };
    }
    assert.equal(op, "table_snapshot");
    const value = copy(model); options.read?.(value, keys.length, mutations.length, probes.length);
    if (positionCheckpointed && !releases.length) options.afterPositionVerify?.();
    return { result: value };
  }, requestAcknowledged: async (op, args) => {
    if (op === "table_position_number") {
      positions.push(copy(args)); assert.equal(positions.length, 1, "Direct positioning must never replay.");
      assert.equal(args.targetRow, positionRow); assert.deepEqual(args.binding, model.cursorFocusBinding);
      assert.equal(args.expectedInputTick, 123, "Positioning must retain the original input epoch.");
      if (options.positionThrows) throw new Error("Synthetic unknown positioning transport outcome");
      if (options.positionAckThrows) throw new QtNativeAcknowledgmentError("Do not project raw transport messages", "native-mutation-receipt",
        { id: 4, ok: true, positioned: true, mutationAttempted: true, mutationReceipt: "987654321", physicalInputUsed: false,
          inputTick: 123, numberEditorPending: false, binding: copy(model.cursorFocusBinding) });
      if (options.positionRejects) {
        const result = { ok: false, mutationAttempted: false, outcomeUnknown: false, controllerBound: true,
          code: "editor-open", error: "The currently focused widget is not a proven owned passive focus source",
          ...(options.nativePayload ?? {}) };
        if (options.missingNativeEvidence) delete result[options.missingNativeEvidence];
        return { result, receiptAcknowledged: options.rejectedReceiptAcknowledged === true };
      }
      model.cursorFocusBinding.currentIndex = [options.wrongPosition ? positionRow - 1 : positionRow, 0];
      model.cursorFocusBinding.selectedIndexes = [[positionRow, options.wrongSelection ? 1 : 0]];
      if (options.positionUnknown) return { result: { ok: false, mutationAttempted: true, outcomeUnknown: true,
        code: options.nativeCode ?? "position-outcome-unknown",
        error: options.nativeReason ?? "The fresh Nr. delegate has no exact profiled accessible identity",
        ...(options.nativePayload ?? {}) }, receiptAcknowledged: false };
      if (options.positionModelChanged) model.values[0][2].edit = "Synthetic callback changed model";
      if (options.positionFlagsChanged) model.values[0][4].checkState = 2;
      return { result: { ok: true, positioned: !options.positionNoop, physicalInputUsed: false, mutationAttempted: true,
        numberEditorPending: options.freshNumberEditor === true,
        inputTick: options.positionEpochChanged ? 124 : binding.inputEpoch, binding: copy(model.cursorFocusBinding) }, receiptAcknowledged: !options.noPositionAck };
    }
    assert.equal(op, "table_focus_only"); focuses.push(copy(args));
    assert.deepEqual(args.binding, model.cursorFocusBinding);
    return { result: { ok: true, focused: !options.focusNoop, physicalInputUsed: false, mutationAttempted: true,
      inputTick: binding.inputEpoch, binding: copy(model.cursorFocusBinding) }, receiptAcknowledged: true };
  } };
  const worker = async (op, args, timeoutMs, signal) => {
    if (op !== "table_read") {
      mutations.push({ op, args: copy(args), timeoutMs });
      assert.equal(mutations.length, 1, "Only one mutation worker may be submitted.");
      assert.equal(args.__tableCursorPlan, undefined);
      assert.equal(args.__tableMutationBinding.operation, op);
      assert.equal(args.__tableMutationBinding.target.row, targetRow);
      assert.equal(args.__tableMutationBinding.target.column, targetColumn);
      assert.equal(args.__tableMutationBinding.target.cells.length, activeHeaders.length);
      assert.equal(args.targetRid, options.targetRid ?? "Synthetic.target.7");
      assert.deepEqual(args.__tableMutationBinding.binding, binding);
      if (options.workerFails) return { ok: false, mutationStarted: true, kind: "interference" };
      if (options.workerRefuses) return { ok: false, mutationStarted: false, outcomeUnknown: false, resultingState: "unchanged", kind: "stale" };
      if (options.workerThrows) throw new Error("Synthetic unknown mutation outcome");
      if (op === "table_update") {
        if (options.category) model.values[targetRow][3] = { ...scalar("Sonst. Leistung Drittland"),
          edit: options.enumWrongRole === "type" ? "2" : options.enumWrongRole ? 9 : 2 };
        else if (options.date) {
          const observed = model.values.find(cells => cells[1].display === options.date);
          assert(observed, "The synthetic date worker needs an observed display/edit pair.");
          model.values[targetRow][1] = { ...scalar(options.date), edit: options.dateWrongRole ? "Unexpected date edit" : observed[1].edit };
        }
        else if (options.numeric) model.values[targetRow][3] = { ...scalar("10,00"), edit: 10 };
        else if (options.checkbox) model.values[targetRow][4] = { display: "", edit: true, flags: 49, checkState: 2 };
        else model.values[targetRow][targetColumn] = scalar("Updated");
      }
      else {
        const removed = options.deleteOtherRow ? (targetRow === 0 ? 1 : 0) : targetRow;
        model.values.splice(removed, 1); model.rowFingerprints.splice(removed, 1); model.rows--; model.readRows--;
        if (Object.hasOwn(model.table, "rows")) model.table.rows--;
        model.summary = "90,00"; model.summaries[0].wert = "90,00";
      }
      if (options.otherRowChanged) model.values[0][2].edit = "Unexpected other row";
      if (options.tableIdentityChanged) model.table.id++;
      if (options.tableRowsChanged) model.table.rows++;
      if (options.tableRowsRemoved) delete model.table.rows;
      if (options.tableRowsAdded) model.table.rows = model.rows;
      if (options.targetChanged) model.values[targetRow][2] = scalar("Unexpected target");
      if (options.targetEditChanged) model.values[targetRow][2].edit = "Unexpected target edit";
      if (options.targetOtherColumnChanged) model.values[targetRow][1] = scalar("02.01");
      if (options.targetHiddenChanged) model.values[targetRow][options.hiddenColumnBeforeTarget ? 1 : 7].edit = "Changed hidden metadata";
      if (options.wrongDeleteSummary) { model.summary = "80,00"; model.summaries[0].wert = "80,00"; }
      if (options.workerReply) return copy(options.workerReply);
      if (op === "table_delete") return { ok: true, verified: options.prematureDeleteSuccess === true,
        geloescht: options.prematureDeleteSuccess ? true : null, nochVorhanden: options.prematureDeleteSuccess ? false : null,
        mutationPostProof: { inputEpoch: binding.inputEpoch, dirty: true,
          ...(!options.missingDeletePending ? { nativeVerificationPending: true } : {}) } };
      return { ok: true, verified: !options.unverified, mutationStarted: true,
        mutationPostProof: { inputEpoch: binding.inputEpoch, dirty: true } };
    }
    const plan = args.__tableCursorPlan; phases.push(plan.phase);
    if (plan.phase === "prebind") return { ok: true, cursorBinding: copy(binding) };
    if (plan.phase === "mutation-target-locate") {
      locations.push(copy(plan));
      assert.deepEqual(Object.keys(plan).sort(), ["schemaVersion", "phase", "binding", "text", "targetRid"].sort());
      assert.equal(plan.text, "Target");
      options.located?.(model);
      return options.locationReply ?? { ok: true, physicalInputUsed: false, steps: 0,
        mutationTarget: { row: targetRow, column: targetColumn, targetRid: plan.targetRid } };
    }
    if (plan.phase === "mutation-target") {
      probes.push(copy(plan));
      if (options.probeFails || (plan.targetRid && options.staleRid)) return { ok: false, kind: "stale" };
      assert.equal(plan.target.row, targetRow); assert.equal(plan.target.column, targetColumn); assert.equal(plan.target.cells.length, activeHeaders.length);
      if (options.hiddenColumnBeforeTarget) assert.deepEqual(plan.target.cells.map(cell => cell.nativeColumn), [0, 2, 3, 4, 5, 6, 7]);
      return { ok: true, mutationTarget: { row: targetRow, column: targetColumn, targetRid: plan.targetRid ?? "Synthetic.target.7" } };
    }
    if (plan.phase === "native-acquire" || plan.phase === "native-position-acquire") {
      assert.deepEqual(plan.numberPolicy, { tableName: model.table.name, headers: activeHeaders });
      if (options.acquireFocusFails) return { ok: false, kind: "cursor-proof-failed", outcomeUnknown: false,
        cursorActivation: { footerFocus: { focusAttempted: true } } };
      const acquired = { ok: true, cursorBinding: copy(binding), cursorLease: copy(lease), selectedRids: selected(),
        activationSubmitted: options.acquireFocusSubmitted === true, physicalInputUsed: false, steps: 0 };
      if (options.missingAcquireEvidence) delete acquired[options.missingAcquireEvidence];
      if (options.acquireEvidence) Object.assign(acquired, options.acquireEvidence);
      return acquired;
    }
    if (["native-release", "native-revoke-noop"].includes(plan.phase)) {
      releases.push(plan.lease.nonce); releasePhases.push(plan.phase);
      assert.equal(timeoutMs, 5_000); assert.equal(signal, undefined, "Cleanup must ignore only the cancelled request signal.");
      if (positionCheckpointed) {
        options.beforeNativeRelease?.(live);
        if (live.inputEpoch !== plan.binding.inputEpoch || live.dirty !== plan.binding.dirty ||
            live.windowFingerprint !== plan.binding.windowFingerprint || !live.editorFree) return { ok: false, kind: "interference" };
        options.duringNativeRelease?.();
      }
      if (options.releaseMissingReply) return undefined;
      if (options.releaseThrows) throw new Error("PRIVATE_RELEASE_ERROR");
      if (options.releaseReply) return copy(options.releaseReply);
      if (plan.phase === "native-revoke-noop") return { ok: true, cursorLeaseRevoked: true, focusTelemetry: {
        releasedByEmit: true, foregroundRestored: false, cursorRestored: false,
        restoreSkippedReason: "cursor-source-not-proven-editor-free", foreground: { afterRestoreHwnd: 111 },
      } };
      return { ok: true, cursorLeaseReleased: true, focusTelemetry: { releasedByEmit: true } };
    }
    if (plan.phase === "checkpoint") return { ok: true, cursorCheckpoint: true };
    if (plan.phase === "native-position-prepare") {
      preparations.push(copy(plan)); assert.equal(preparations.length, 1);
      assert.equal(options.freshNumberEditor, true); assert.equal(plan.position.targetRow, positionRow);
      assert.equal(plan.binding.inputEpoch, 123); assert.equal(plan.lease.nonce, lease.nonce);
      assert.equal(focuses.length, 0, "No focus-only operation may close the fresh Nr. delegate before its proof.");
      if (options.numberClosureFails) return { ok: false, kind: "interference" };
      binding.snapshot.navigationBinding.contentSignature = "e".repeat(64);
      lease = { ...lease, nonce: options.replayedNumberLease ? lease.nonce : randomUUID() };
      return { ok: true, cursorBinding: copy(binding), cursorLease: copy(lease), cursorCheckpoint: true };
    }
    if (plan.phase === "native-position-checkpoint") {
      assert.equal(plan.position.targetRow, positionRow); assert.equal(plan.position.numberModel.length, 10);
      assert.equal(plan.binding.inputEpoch, 123); assert.equal(plan.lease.nonce, lease.nonce);
      if (options.positionCheckpointFails || options.clipped) return { ok: false, kind: "interference", cursorActivation: {positionCheckpoint: {
        reason: "target-proof", proofReason: options.clipped ? "current-number-row-outside-native-viewport" : "current-number-cell-not-selected", targetProven: false,
        desktop: null, inputEpoch: null, foreground: null, windowSet: null, dirtyState: null,
        leaseImported: null, leasePublished: null, nonce: "synthetic-private-checkpoint-authority",
      } } };
      binding.snapshot.navigationBinding.contentSignature = "d".repeat(64);
      if (options.positionCheckpointEpochChanged) binding.inputEpoch++;
      lease = { ...lease, nonce: options.replayedPositionInitialLease ? initialNonce : options.replayedPositionLease ? lease.nonce : randomUUID(),
        inputEpoch: binding.inputEpoch };
      positionCheckpointed = true;
      return { ok: true, cursorBinding: copy(binding), cursorLease: copy(lease), cursorCheckpoint: true };
    }
    if (plan.phase === "mutation-checkpoint") {
      assert.equal(plan.binding.inputEpoch, binding.inputEpoch);
      assert.equal(plan.binding.snapshot.navigationBinding.summaryValue, model.summary);
      return { ok: !options.finalEpochChanged, cursorCheckpoint: !options.finalEpochChanged };
    }
    assert.equal(plan.phase, "native-step", "No old resume/HOME reset or arbitrary input fallback.");
    assert.deepEqual(plan.step.numberPolicy, { tableName: model.table.name, headers: activeHeaders });
    assert.equal(plan.step.numberModel.length, 10);
    assert.equal(plan.step.currentIndex[1], 0);
    keys.push(plan.step.key);
    if (options.stepFails && keys.length === options.stepFails) return { ok: false, steps: 0, kind: "interference", focusTelemetry: { releasedByEmit: true } };
    const row = plan.step.expectedRow;
    model.cursorFocusBinding.currentIndex = [row, 0]; model.cursorFocusBinding.selectedIndexes = [[row, 0]];
    binding.inputEpoch++; binding.snapshot.navigationBinding.contentSignature = String(row).repeat(64);
    lease = { ...lease, nonce: randomUUID(), inputEpoch: binding.inputEpoch };
    return { ok: true, steps: 1, cursorBinding: copy(binding), cursorLease: copy(lease), selectedRids: selected(), cursorStep: {
      transactionNonce: plan.step.transactionNonce, stepNonce: plan.step.stepNonce, parentLeaseNonce: plan.step.parentLeaseNonce,
      sequence: plan.step.sequence, key: plan.step.key, modelFingerprint: plan.step.modelFingerprint,
      row, column: 0, rowFullyContained: !options.clipped } };
  };
  const operation = options.operation ?? "table_update", args = { ...originalArgs,
    ...(operation === "table_delete" ? { expectedAfter: "90,00" } : {}),
    ...(Object.hasOwn(options, "targetRid") ? { targetRid: options.targetRid } : {}),
    ...(options.category ? { expectedPage: "Synthetic category page", werte: [null, null, null, "Sonst. Leistung Drittland", null, null] } : {}),
    ...(options.date ? { werte: [null, options.date, null, null, null, null, null] } : {}),
    ...(options.numeric ? { werte: [null, null, null, "10.00", null, null, null] } : {}),
    ...(options.checkbox ? { werte: [null, null, null, null, "true", null, null] } : {}),
    ...(options.callerCatalog ? { pageObjectsCatalog: copy(enumCatalog) } : {}),
    ...(options.requestArgs ?? {}) };
  const catalog = options.catalogMissing ? undefined : copy(enumCatalog);
  if (options.profileWrongSection) catalog.pages.synthetic.tables.exact.automationIdSection = "OtherSection";
  if (options.profileWrongOccurrence) catalog.pages.synthetic.tables.exact.sumOccurrence = 2;
  if (options.profileAmbiguous) catalog.pages.synthetic.tables.duplicate = copy(catalog.pages.synthetic.tables.exact);
  const result = options.publicRead || options.appendSeek
    ? await executeTableCursorRead({ hwnd: 111, noKeys: false, sumLabel: "Summe" }, worker, { qtNativeClient: client }, 30000, options.signal, options.appendSeek === true)
    : await executeTableCursorMutation(operation, args, worker, { qtNativeClient: client }, options.timeoutMs ?? 30000, options.signal, catalog);
  return { result, keys, positions, mutations, focuses, probes, locations, releases, releasePhases, preparations, phases, finalModel: copy(model) };
}
for (const operation of ["table_update", "table_delete"]) {
  const result = await run({ operation });
  assert.equal(result.result.ok, true); assert.equal(result.result.nativeUntouchedRowsVerified, true);
  assert.deepEqual(result.keys, []); assert.equal(result.positions.length, 1); assert.equal(result.focuses.length, 1); assert.equal(result.mutations.length, 1);
  assert.equal(result.releases.length, 1); assert.equal(result.probes.length, 1);
  assert.deepEqual(result.phases, ["prebind", "native-position-acquire", "native-position-checkpoint", "native-release",
    "mutation-target", "mutation-checkpoint"], "Remove only the duplicate generic Worker; retain both final mutation proofs.");
  assert.equal(JSON.stringify(result.result).includes("SyntheticCaller"), false);
  for (const field of ["cursorBinding", "mutationTarget", "__tableMutationBinding", "__tableTransportCapability"]) assert.equal(Object.hasOwn(result.result, field), false);
}
for (const operation of ["table_update", "table_delete"]) {
  const directIdentity = await run({ operation, nativeIdentity: true, targetRid: "Synthetic.target.7" });
  assert.equal(directIdentity.result.verified, true);
  assert.equal(directIdentity.probes.length, 0);
  assert.equal(directIdentity.mutations.length, 1);
  assert.deepEqual(directIdentity.phases, ["prebind", "native-position-acquire", "native-position-checkpoint", "native-release", "mutation-checkpoint"]);
  const identityMismatch = await run({ operation, nativeIdentity: true, targetRid: "Synthetic.target.7", identityRid: "Synthetic.stale" });
  assert.equal(identityMismatch.result.mutationStarted, false);
  assert.equal(identityMismatch.positions.length, 0);
  assert.equal(identityMismatch.mutations.length, 0);
  const unselected = await run({ operation, initial: model => {
    model.cursorFocusBinding.currentIndex = [-1, -1]; model.cursorFocusBinding.selectedIndexes = [];
  } });
  assert.equal(unselected.result.ok, true);
  assert.equal(unselected.positions.length, 1);
  assert.equal(unselected.mutations.length, 1);
  const acquired = await run({ operation, acquireFocusFails: true });
  assert.equal(acquired.result.outcomeUnknown, true);
  assert.equal(acquired.result.activationSubmitted, true);
  assert.equal(acquired.result.mutationStarted, null);
  assert.equal(acquired.result.resultingState, "unknown");
  assert.equal(acquired.positions.length, 0);
  assert.equal(acquired.mutations.length, 0);
}
// Interference injected after the last native model proof, at passive release.
// The producer's actual shared guards are covered in table-cursor-lease-contract.ps1.
for (const operation of ["table_update", "table_delete"]) {
  for (const [name, change] of [
    ["input epoch", live => { live.inputEpoch++; }],
    ["dirty state", live => { live.dirty = !live.dirty; }],
    ["window set", live => { live.windowFingerprint = "f".repeat(64); }],
    ["editor", live => { live.editorFree = false; }],
  ]) {
    const rejected = await run({ operation, beforeNativeRelease: change });
    assert.equal(parseApiOperationResult(operation, rejected.result).ok, false);
    assert.equal(rejected.result.ok, false, name);
    assert.equal(rejected.result.kind, "cursor-proof-failed");
    assert.equal(rejected.result.phase, "native-position-release");
    assert.equal(rejected.result.outcomeUnknown, true);
    assert.equal(rejected.result.cleanupRequired, true, "Rejected release is not proof of completed cleanup.");
    assert.equal(rejected.result.reconciliationRequired, true);
    assert.equal(rejected.result.mutationStarted, null, "Lost release authority must not claim a known mutation outcome.");
    assert.equal(rejected.result.resultingState, "unknown");
    assert.equal(rejected.mutations.length, 0);
    assert.equal(rejected.releases.length, 1); assert.equal(rejected.positions.length, 1);
    assert.deepEqual(rejected.keys, []);
    assert.deepEqual(rejected.phases, ["prebind", "native-position-acquire", "native-position-checkpoint", "native-release"],
      "A release rejection must not be retried or followed by target proof/mutation.");
  }
  for (const releaseFailure of [
    { releaseReply: { ok: false, cursorLeaseReleased: true, focusTelemetry: { releasedByEmit: true } } },
    { releaseReply: { ok: true, cursorLeaseReleased: false, focusTelemetry: { releasedByEmit: true } } },
    { releaseReply: { ok: true, focusTelemetry: { releasedByEmit: true } } },
    { releaseReply: { ok: true, cursorLeaseReleased: true, focusTelemetry: {} } },
    { releaseMissingReply: true },
    { releaseThrows: true },
  ]) {
    const rejected = await run({ operation, ...releaseFailure });
    assert.equal(parseApiOperationResult(operation, rejected.result).ok, false);
    assert.equal(rejected.result.ok, false);
    assert.equal(rejected.result.kind, "cursor-proof-failed");
    assert.equal(rejected.result.phase, "native-position-release");
    assert.equal(rejected.result.outcomeUnknown, true);
    assert.equal(rejected.result.mutationStarted, null);
    assert.equal(rejected.result.resultingState, "unknown");
    assert.equal(rejected.result.cleanupRequired, true); assert.equal(rejected.result.reconciliationRequired, true);
    assert.equal(rejected.mutations.length, 0); assert.equal(rejected.releases.length, 1);
    assert.deepEqual(rejected.keys, []);
    assert(!JSON.stringify(rejected.result).includes("PRIVATE_RELEASE_ERROR"));
  }
  for (const when of ["afterPositionVerify", "duringNativeRelease"]) {
    const controller = new AbortController();
    const cancelled = await run({ operation, signal: controller.signal, [when]: () => controller.abort() });
    assert.equal(controller.signal.aborted, true);
    assert.equal(cancelled.result.ok, false);
    assert.equal(cancelled.result.reconciliationRequired, true);
    assert.equal(cancelled.mutations.length, 0); assert.equal(cancelled.releases.length, 1);
    assert.notEqual(cancelled.result.cleanupRequired, true, "Cancellation must still allow confirmed passive cleanup.");
    assert.deepEqual(cancelled.phases, ["prebind", "native-position-acquire", "native-position-checkpoint", "native-release"],
      "Independent cleanup cannot authorize continuation of a cancelled write.");
  }
}
const appendReleaseLost = await run({ appendSeek: true, releaseThrows: true });
assert.equal(parseApiOperationResult("table_read", appendReleaseLost.result).ok, false);
assert.equal(appendReleaseLost.result.kind, "cursor-proof-failed");
assert.equal(appendReleaseLost.result.phase, "native-position-release");
assert.equal(appendReleaseLost.result.outcomeUnknown, true);
assert.equal(appendReleaseLost.result.cleanupRequired, true);
assert.equal(appendReleaseLost.result.reconciliationRequired, true);
assert.equal(appendReleaseLost.positions.length, 1); assert.equal(appendReleaseLost.releases.length, 1);
assert.equal(appendReleaseLost.mutations.length, 0); assert.deepEqual(appendReleaseLost.keys, []);
const appendReleaseProjection = tableAddCursorFailure({ ok: false, kind: "not-found", error: "Synthetic append row absent",
  mutationStarted: false, outcomeUnknown: false }, appendReleaseLost.result);
assert.equal(parseApiOperationResult("table_add", appendReleaseProjection).ok, false);
assert.equal(appendReleaseProjection.freeRowSearch.cursorResult.phase, "native-position-release");
// This seek-only caller has no later mutation gate: the local remaining() must
// itself reject cancellation/deadline as the final model read resolves.
{
  const controller = new AbortController();
  const cancelled = await run({ appendSeek: true, signal: controller.signal, afterPositionVerify: () => controller.abort() });
  assert.equal(cancelled.result.ok, false); assert.equal(cancelled.result.reconciliationRequired, true);
  assert.equal(cancelled.releases.length, 1); assert.equal(cancelled.mutations.length, 0);
  assert.notEqual(cancelled.result.cleanupRequired, true);
}
{
  let now = 0;
  mock.method(performance, "now", () => now);
  try {
    const expired = await run({ appendSeek: true, afterPositionVerify: () => { now = 30_000; } });
    assert.equal(expired.result.ok, false); assert.equal(expired.result.reconciliationRequired, true);
    assert.equal(expired.releases.length, 1); assert.equal(expired.mutations.length, 0);
    assert.notEqual(expired.result.cleanupRequired, true);
  } finally { mock.restoreAll(); }
}

const rejectedCheckpoint = await run({ positionCheckpointFails: true });
assert.equal(rejectedCheckpoint.result.outcomeUnknown, true);
assert.equal(rejectedCheckpoint.result.activationSubmitted, true);
assert.equal(rejectedCheckpoint.result.phase, "native-position-checkpoint");
assert.equal(rejectedCheckpoint.result.proofCheck, "native-position-checkpoint-worker-result");
assert.equal(rejectedCheckpoint.result.cursorActivation.nativePosition.operation, "table_focus_only");
assert.equal(rejectedCheckpoint.result.cursorActivation.positionCheckpoint.reason, "target-proof");
assert.equal(rejectedCheckpoint.result.cursorActivation.positionCheckpoint.proofReason, "current-number-cell-not-selected");
assert.equal(rejectedCheckpoint.result.cursorActivation.positionCheckpoint.targetProven, false);
assert.equal(JSON.stringify(rejectedCheckpoint.result).includes("synthetic-private-checkpoint-authority"), false);
assert.equal(rejectedCheckpoint.result.mutationStarted, null);
assert.equal(rejectedCheckpoint.positions.length, 1);
assert.equal(rejectedCheckpoint.mutations.length, 0);
const clippedCheckpoint = await run({ clipped: true });
assert.equal(clippedCheckpoint.result.cursorActivation.positionCheckpoint.proofReason, "current-number-row-outside-native-viewport");
for (const operation of ["table_update", "table_delete"]) {
  const changedIdentity = await run({ operation, tableIdentityChanged: true });
  assert.equal(changedIdentity.result.ok, false);
  assert.equal(changedIdentity.result.proofCheck, "mutation-native-structure-summary");
  assert.equal(changedIdentity.result.outcomeUnknown, true);
  assert.equal(changedIdentity.mutations.length, 1);
  const badRowCount = await run({ operation, tableRowsChanged: true });
  assert.equal(badRowCount.result.ok, false);
  assert.equal(badRowCount.result.proofCheck, "mutation-native-table-row-count");
  const absent = await run({ operation, initial: model => { delete model.table.rows; } });
  assert.equal(absent.result.ok, true);
  for (const drift of [
    { tableRowsRemoved: true },
    { tableRowsAdded: true, initial: model => { delete model.table.rows; } },
  ]) {
    const presenceChanged = await run({ operation, ...drift });
    assert.equal(presenceChanged.result.ok, false);
    assert.equal(presenceChanged.result.proofCheck, "mutation-native-table-row-count");
    assert.equal(presenceChanged.mutations.length, 1);
  }
  const priorMismatch = await run({ operation, initial: model => { model.table.rows++; } });
  assert.equal(priorMismatch.result.ok, false);
  assert.equal(priorMismatch.result.proofCheck, "mutation-native-table-row-count");
  assert.equal(priorMismatch.result.outcomeUnknown, false);
  assert.equal(priorMismatch.result.mutationStarted, false);
  assert.equal(priorMismatch.positions.length, 0);
  assert.equal(priorMismatch.mutations.length, 0);
}
const profiledRead = await run({ publicRead: true });
assert.equal(profiledRead.result.ok, true); assert.deepEqual(profiledRead.keys, ["home", ...Array(9).fill("down")]);
assert.equal(profiledRead.mutations.length, 0);
for (const operation of ["table_update", "table_delete"]) {
  const insufficient = await run({ operation, timeoutMs: 6_499 });
  assert.equal(insufficient.result.mutationStarted, false);
  assert.equal(insufficient.result.outcomeUnknown, false);
  assert.equal(insufficient.result.phase, "mutation-prebind");
  assert.equal(insufficient.positions.length, 0);
  assert.equal(insufficient.probes.length, 0);
  assert.equal(insufficient.mutations.length, 0);
  for (const available of [0, 4_999, 5_000]) {
    let now = 0;
    mock.method(performance, "now", () => now);
    try {
      const finalBudget = await run({ operation, read: (_model, _keys, mutations, probes) => {
        if (mutations === 0 && probes === 1) now = 30_000 - available;
      } });
      assert.equal(finalBudget.result.ok, available === 5_000);
      assert.equal(finalBudget.mutations.length, available === 5_000 ? 1 : 0);
      if (available < 5_000) {
        assert.equal(finalBudget.result.proofCheck, "mutation-deadline-reserve");
        assert.equal(finalBudget.result.mutationStarted, false);
        assert.equal(finalBudget.result.outcomeUnknown, false);
        assert.equal(finalBudget.result.resultingState, "unchanged");
      } else assert.equal(finalBudget.mutations[0].timeoutMs, 3_000, "Keep a separate complete-model/checkpoint reserve.");
    } finally { mock.restoreAll(); }
  }
}
for (const options of [{ positionModelChanged: true }, { wrongSelection: true }]) {
  const append = await run({ ...options, appendSeek: true });
  assert.equal(append.result.ok, false);
  assert.equal(append.result.outcomeUnknown, true, "A dispatched position with failed model/selection proof cannot retain the initial unchanged claim.");
  assert.equal(append.result.reconciliationRequired, true);
  assert.equal(append.mutations.length, 0);
  const mutation = await run(options);
  assert.equal(mutation.result.ok, false);
  assert.equal(mutation.result.outcomeUnknown, true);
  assert.equal(mutation.result.mutationStarted, null, "An unknown cursor outcome must not claim globally that no mutation occurred.");
  assert.equal(mutation.mutations.length, 0);
}
const unknownCursorMutation = await run({ positionUnknown: true });
assert.equal(unknownCursorMutation.result.outcomeUnknown, true);
assert.equal(unknownCursorMutation.result.mutationStarted, null);
for (const expireAt of [2, 3]) {
  let now = 0, reads = 0;
  mock.method(performance, "now", () => now);
  try {
    const expired = await run({ appendSeek: true, read: () => { if (++reads === expireAt) now = 30_000; } });
    assert.equal(expired.result.ok, false);
    assert.equal(expired.positions.length, expireAt === 2 ? 0 : 1);
    assert.equal(expired.focuses.length, 0);
    assert.equal(expired.releases.length, 1, "A budget rejected before dispatch must release its owned passive lease.");
    assert.notEqual(expired.result.cleanupRequired, true);
    assert.equal(expired.result.activationSubmitted, expireAt !== 2);
    assert.equal(expired.result.outcomeUnknown, expireAt !== 2);
  } finally { mock.restoreAll(); }
}
for (const appendSeek of [true, false]) {
  let now = 0;
  mock.method(performance, "now", () => now);
  try {
    const expired = await run({ appendSeek, geometryDone: (op, positionCount, focusCount) => {
      if (op === "objects" && positionCount === 1 && focusCount === 1) now = 30_000;
    } });
    assert.equal(expired.result.ok, false);
    assert.equal(expired.result.phase, "native-position-checkpoint");
    assert.equal(expired.positions.length, 1); assert.equal(expired.focuses.length, 1);
    assert.equal(expired.releases.length, 1, "A checkpoint not dispatched because of the deadline must retain and release its own lease.");
    assert.notEqual(expired.result.cleanupRequired, true);
  } finally { mock.restoreAll(); }
}
for (const options of [{}, { freshNumberEditor: true }, { initial: model => { model.hiddenRows = [9]; } },
  { initial: model => { model.cursorFocusBinding.currentIndex = [-1, -1]; model.cursorFocusBinding.selectedIndexes = []; } }]) {
  const append = await run({ ...options, appendSeek: true });
  assert.equal(append.result.ok, true);
  assert.equal(append.result.vollstaendig, true);
  assert.equal(append.result.nativeWholeModelUnchanged, true);
  assert.equal(append.result.physicalInputUsed, false);
  assert.deepEqual(append.keys, []);
  assert.equal(append.positions.length, 1);
  assert.equal(append.probes.length, 0);
  assert.equal(append.mutations.length, 0);
  assert.equal(append.releases.length, 1);
  for (const field of ["cursorBinding", "cursorLease", "numberModel", "numberPolicy", "cursorActivation"]) {
    assert.equal(Object.hasOwn(append.result, field), false);
  }
}
for (const options of [{ noPositionProtocol: true }, { noPositionAck: true }, { wrongPosition: true },
  { positionModelChanged: true }, { clipped: true }, { freshNumberEditor: true, numberClosureFails: true }]) {
  const failedAppend = await run({ ...options, appendSeek: true });
  assert.equal(failedAppend.result.ok, false);
  assert.deepEqual(failedAppend.keys, []);
  assert.equal(failedAppend.mutations.length, 0);
}
const freshNumber = await run({ freshNumberEditor: true });
assert.equal(freshNumber.result.ok, true); assert.equal(freshNumber.preparations.length, 1);
assert.equal(freshNumber.positions.length, 1); assert.equal(freshNumber.focuses.length, 1); assert.equal(freshNumber.mutations.length, 1);
assert.deepEqual(freshNumber.keys, []); assert.equal(freshNumber.releases.length, 1);
for (const options of [{ freshNumberEditor: true, numberClosureFails: true }, { freshNumberEditor: true, replayedNumberLease: true }]) {
  const failedNumber = await run(options); assert.equal(failedNumber.result.ok, false);
  assert.equal(failedNumber.focuses.length, 0); assert.equal(failedNumber.mutations.length, 0); assert.equal(failedNumber.releases.length, 0);
  assert.equal(failedNumber.result.cleanupRequired, true); assert.deepEqual(failedNumber.keys, []);
}
const pendingChangedModel = await run({ freshNumberEditor: true, positionModelChanged: true });
assert.equal(pendingChangedModel.result.ok, false); assert.equal(pendingChangedModel.releases.length, 0);
assert.equal(pendingChangedModel.mutations.length, 0); assert.equal(pendingChangedModel.result.cleanupRequired, true);
const replayedOldAuthority = await run({ freshNumberEditor: true, replayedPositionInitialLease: true });
assert.equal(replayedOldAuthority.result.ok, false); assert.equal(replayedOldAuthority.mutations.length, 0);
assert.equal(replayedOldAuthority.result.cleanupRequired, true); assert.deepEqual(replayedOldAuthority.keys, []);
const nativeUnknown = await run({ positionUnknown: true });
assert.equal(nativeUnknown.result.proofCheck, "native-position-acknowledgment");
assert.equal(nativeUnknown.result.outcomeUnknown, true);
assert.equal(nativeUnknown.result.cursorActivation.activationAttempted, true);
const nativeProof = nativeUnknown.result.cursorActivation.nativePosition;
assert.equal(nativeProof.operation, "table_position_number");
assert.equal(nativeProof.replyReceived, true); assert.equal(nativeProof.code, "position-outcome-unknown");
assert.equal(nativeProof.reason, "new-number-accessible-identity");
assert.equal(nativeProof.mutationAttempted, true); assert.equal(nativeProof.outcomeUnknown, true);
assert.equal(nativeProof.receiptPresent, false); assert.equal(nativeProof.receiptAcknowledged, false);
assert.equal(nativeProof.ok, false); assert.equal(nativeProof.completed, null);
assert.equal(nativeProof.inputEpochMatches, null); assert.equal(nativeProof.numberEditorPending, null);
assert.equal(nativeUnknown.positions.length, 1); assert.equal(nativeUnknown.focuses.length, 0);
assert.equal(nativeUnknown.mutations.length, 0); assert.equal(nativeUnknown.releases.length, 0); assert.deepEqual(nativeUnknown.keys, []);
const nativeTimeout = await run({ positionUnknown: true, nativeCode: "GUI_OPERATION_TIMEOUT",
  nativeReason: "Operation is still executing on the GUI thread; verify its outcome before retry" });
assert.equal(nativeTimeout.result.cursorActivation.nativePosition.reason, "gui-operation-running");
assert.equal(nativeTimeout.result.cursorActivation.nativePosition.code, "GUI_OPERATION_TIMEOUT");
assert.equal(nativeTimeout.positions.length, 1); assert.equal(nativeTimeout.releases.length, 0);
const untrustedNative = await run({ positionUnknown: true, nativeCode: "Synthetic private code", nativeReason: "Synthetic private text",
  nativePayload: { nonce: "Synthetic authority", mutationReceipt: "987654321", binding: copy(base.cursorFocusBinding),
    values: ["Synthetic private value"], positioned: "true", inputTick: "123", physicalInputUsed: "false" } });
const untrustedProof = untrustedNative.result.cursorActivation.nativePosition;
assert.equal(untrustedProof.code, "unrecognized"); assert.equal(untrustedProof.reason, "unrecognized");
assert.equal(untrustedProof.completed, null); assert.equal(untrustedProof.inputEpochMatches, null); assert.equal(untrustedProof.physicalInputUsed, null);
assert.equal(untrustedProof.receiptPresent, true); assert.equal(untrustedProof.receiptFormatValid, true);
assert.deepEqual(Object.keys(untrustedProof).sort(), ["operation", "replyReceived", "code", "reason", "ok", "completed", "physicalInputUsed",
  "inputEpochMatches", "mutationAttempted", "outcomeUnknown", "receiptPresent", "receiptFormatValid", "receiptAcknowledged",
  "numberEditorPending", "transportKind"].sort());
for (const forbidden of ["Synthetic private", "Synthetic authority", "987654321", "modelFingerprint", "selectedIndexes", "currentIndex"])
  assert.equal(JSON.stringify(untrustedNative.result).includes(forbidden), false, "Raw result values or authority must never enter the diagnostic.");
const lostNativeAck = await run({ positionAckThrows: true });
const lostProof = lostNativeAck.result.cursorActivation.nativePosition;
assert.equal(lostProof.replyReceived, true); assert.equal(lostProof.receiptAcknowledged, null);
assert.equal(lostProof.receiptPresent, true); assert.equal(lostProof.receiptFormatValid, true);
assert.equal(lostProof.transportKind, "native-mutation-receipt"); assert.equal(lostProof.inputEpochMatches, true);
assert.equal(lostNativeAck.result.outcomeUnknown, true); assert.equal(lostNativeAck.positions.length, 1);
assert.equal(lostNativeAck.releases.length, 0); assert.equal(lostNativeAck.mutations.length, 0);
assert.equal(JSON.stringify(lostNativeAck.result).includes("987654321"), false);
const rid = await run({ targetRid: "Caller.exact.rid" });
assert.equal(rid.result.ok, true); assert.equal(rid.probes.length, 2);
assert.equal(rid.mutations[0].args.targetRid, "Caller.exact.rid", "A supplied RID is never discarded or substituted.");
const duplicateInitial = model => {
  model.values[1][2] = scalar("Target"); model.values[1][1] = scalar("02.01");
};
const duplicateRid = await run({ targetRid: "Caller.exact.rid", initial: duplicateInitial });
assert.equal(duplicateRid.result.ok, true, "A fresh caller RuntimeId must resolve duplicate text before one guarded mutation.");
assert.equal(duplicateRid.positions.length, 1); assert.equal(duplicateRid.mutations.length, 1);
assert.equal(duplicateRid.mutations[0].args.targetRid, "Caller.exact.rid");
assert.equal(duplicateRid.locations.length, 1, "Duplicate disambiguation uses one passive location, not one worker per candidate.");
assert.equal(duplicateRid.probes.length, 2, "Both existing full-row proofs remain mandatory.");
assert.equal(rid.locations.length, 0, "An already unique native cell retains its existing phase sequence.");
assert.deepEqual(duplicateRid.phases, ["prebind", "mutation-target-locate", "mutation-target", "native-position-acquire",
  "native-position-checkpoint", "native-release", "mutation-target", "mutation-checkpoint"]);
function assertNoTargetAction(value) {
  assert.equal(value.result.ok, false); assert.equal(value.result.mutationStarted, false);
  assert.equal(value.positions.length, 0); assert.equal(value.mutations.length, 0); assert.equal(value.focuses.length, 0);
  assert.equal(value.phases.includes("native-position-acquire"), false, "Disambiguation must finish before footer focus.");
  assert.equal(value.result.retryable, false);
}
for (const target of [{}, { targetRid: "" }, { targetRid: 0 }]) {
  const refused = await run({ ...target, initial: duplicateInitial }); assertNoTargetAction(refused);
  assert.equal(refused.result.proofCheck, "mutation-unique-native-target"); assert.equal(refused.locations.length, 0);
}
for (const mutationTarget of [
  { row: -1, column: 2 }, { row: 1000, column: 2 }, { row: 7, column: 100 }, { row: 7.5, column: 2 },
  { row: 7, column: 3 }, { row: 2, column: 2 }, { row: 7, column: 4 },
  { row: 7, column: 2, extra: "Synthetic private authority" }, { row: 7, column: 2, targetRid: "Other.rid" },
]) {
  const refused = await run({ targetRid: "Caller.exact.rid", initial: duplicateInitial, locationReply: {
    ok: true, physicalInputUsed: false, steps: 0, mutationTarget: { targetRid: "Caller.exact.rid", ...mutationTarget },
  } });
  assertNoTargetAction(refused); assert.equal(refused.probes.length, 0);
  assert.equal(JSON.stringify(refused.result).includes("Synthetic private authority"), false);
}
const locationStale = await run({ targetRid: "Caller.exact.rid", initial: duplicateInitial,
  locationReply: { ok: false, kind: "stale", mutationTarget: { targetRid: "Synthetic private authority" }, physicalInputUsed: false, steps: 0 } });
assertNoTargetAction(locationStale); assert.equal(locationStale.result.kind, "stale");
assert.equal(Object.hasOwn(locationStale.result, "mutationTarget"), false);
const locatedOtherCandidate = await run({ targetRid: "Caller.exact.rid", initial: duplicateInitial, probeFails: true,
  locationReply: { ok: true, physicalInputUsed: false, steps: 0, mutationTarget: { row: 1, column: 2, targetRid: "Caller.exact.rid" } } });
assertNoTargetAction(locatedOtherCandidate); assert.equal(locatedOtherCandidate.probes.length, 1,
  "A preliminary location cannot replace the full native/UIA row proof.");
assert.equal(locatedOtherCandidate.probes[0].target.row, 1);
const changedDuringLocation = await run({ targetRid: "Caller.exact.rid", initial: duplicateInitial,
  located: model => { model.values[0][1] = scalar("03.01"); } });
assertNoTargetAction(changedDuringLocation); assert.equal(changedDuringLocation.result.proofCheck, "mutation-rid-target-model");
assert.equal(changedDuringLocation.result.outcomeUnknown, false); assert.equal(changedDuringLocation.probes.length, 1);
const identicalVisible = await run({ targetRid: "Caller.exact.rid", initial: model => { model.values[1][2] = scalar("Target"); } });
assertNoTargetAction(identicalVisible); assert.equal(identicalVisible.result.proofCheck, "mutation-rid-visible-row-ambiguous");
assert.equal(identicalVisible.probes.length, 0);
for (const difference of ["edit", "flags", "normalized-display"]) {
  const indistinguishable = await run({ targetRid: "Caller.exact.rid", initial: model => {
    model.values[1][2] = scalar("Target");
    if (difference === "edit") model.values[1][3].edit = 10;
    if (difference === "flags") model.values[1][3].flags = 33;
    if (difference === "normalized-display") model.values[1][1] = scalar("01.01\r\n\t ");
  } });
  assertNoTargetAction(indistinguishable);
  assert.equal(indistinguishable.result.proofCheck, "mutation-rid-visible-row-ambiguous");
  assert.equal(indistinguishable.probes.length, 0);
}
for (const operation of ["table_update", "table_delete"]) {
  const alternate = await run({ operation, targetRow: 1, targetRid: "Caller.row.one", initial: duplicateInitial });
  assert.equal(alternate.result.ok, true); assert.equal(alternate.locations.length, 1); assert.equal(alternate.probes.length, 2);
  assert(alternate.probes.every(probe => probe.target.row === 1)); assert.equal(alternate.positions[0].targetRow, 1);
  assert.equal(alternate.mutations[0].args.__tableMutationBinding.target.row, 1);
  assert.deepEqual(alternate.finalModel.values[operation === "table_delete" ? 6 : 7], base.values[7], "The other duplicate row remains completely unchanged.");
  assert.equal(alternate.result.nativeUntouchedRowsVerified, true);
  assert.equal(alternate.result.verified, true);
  assert.equal(JSON.stringify(alternate.result).includes("nativeVerificationPending"), false);
  if (operation === "table_delete") {
    assert.equal(alternate.result.geloescht, true); assert.equal(alternate.result.nochVorhanden, false);
  }
}
for (const options of [{ deleteOtherRow: true }, { otherRowChanged: true }, { finalEpochChanged: true }, { wrongDeleteSummary: true },
  { missingDeletePending: true }, { prematureDeleteSuccess: true }]) {
  const rejected = await run({ operation: "table_delete", targetRow: 1, targetRid: "Caller.row.one", initial: duplicateInitial, ...options });
  assert.equal(rejected.result.ok, false); assert.equal(rejected.mutations.length, 1);
  assert.equal(rejected.result.outcomeUnknown, true); assert.equal(rejected.result.retryable, false);
  assert.equal(JSON.stringify(rejected.result).includes("nativeVerificationPending"), false);
  if (options.deleteOtherRow || options.otherRowChanged) assert.equal(rejected.result.proofCheck, "mutation-native-untouched-rows");
  if (options.prematureDeleteSuccess) assert.equal(rejected.result.proofCheck, "mutation-worker-native-delete-pending");
  if (options.wrongDeleteSummary) assert.equal(rejected.result.proofCheck, "mutation-native-structure-summary");
}
for (const workerReply of [{ ok: false, kind: "interference" },
  { ok: false, kind: "interference", mutationStarted: true, nochVorhanden: true, geloescht: false },
  { ok: false, kind: "interference", mutationStarted: false, outcomeUnknown: true }]) {
  const failed = await run({ operation: "table_delete", targetRow: 1, targetRid: "Caller.row.one", initial: duplicateInitial, workerReply });
  assert.equal(failed.mutations.length, 1); assert.equal(failed.finalModel.rows, base.rows - 1);
  assert.equal(failed.result.ok, false); assert.equal(failed.result.verified, false); assert.equal(failed.result.outcomeUnknown, true);
  assert.equal(failed.result.reconciliationRequired, true); assert.equal(failed.result.resultingState, "unknown");
  assert.equal(failed.result.retryable, false); assert.equal(failed.result.geloescht, null); assert.equal(failed.result.nochVorhanden, null);
  assert.equal(failed.result.mutationStarted, workerReply.mutationStarted === true ? true : null);
}
for (const operation of ["table_update", "table_delete"]) {
  const refused = await run({ operation, workerRefuses: true });
  assert.equal(refused.result.ok, false); assert.equal(refused.result.mutationStarted, false); assert.equal(refused.result.outcomeUnknown, false);
  assert.equal(refused.result.resultingState, "unchanged"); assert.equal(refused.mutations.length, 1); assert.deepEqual(refused.finalModel.values, base.values);
  const args = { ...originalArgs }; if (operation === "table_delete") delete args.werte;
  for (const schema of [SSE_API_OPERATION_SCHEMAS[operation], SSE_MCP_UI_SCHEMAS[`sse_${operation}`]]) {
    assert.equal(schema.safeParse(args).success, true);
    for (const privateField of ["__tableMutationBinding", "__tableCursorPlan", "__tableTransportCapability"]) {
      assert.equal(schema.safeParse({ ...args, [privateField]: { synthetic: true } }).success, false);
    }
  }
}
for (const [verified, nativePending, expected] of [[false, true, false], [true, false, true], [true, true, false], [false, false, false]]) {
  let calls = 0;
  const pending = await executeTableCursorMutation("table_delete", originalArgs, async () => {
    calls++; return { ok: true, verified, mutationStarted: true, outcomeUnknown: false,
      before: "100,00", after: "100,00", geloescht: verified ? true : null, nochVorhanden: verified ? false : null,
      mutationPostProof: { schemaVersion: 1, method: "uia-grid-logical-model", outcome: "deleted-exact",
        removedRow: 1, rowsBefore: 2, rowsAfter: 1, beforeFingerprint: "a".repeat(64), afterFingerprint: "b".repeat(64),
        inputEpoch: 123, dirtyBefore: false, dirtyAfter: true, dirtyAfterDelete: true, ...(nativePending ? { nativeVerificationPending: true } : {}) } };
  }, {});
  assert.equal(calls, 1); assert.equal(pending.ok, expected); assert.equal(Object.hasOwn(pending, "mutationPostProof"), false);
  if (!expected) { assert.equal(pending.outcomeUnknown, true); assert.equal(pending.reconciliationRequired, true); }
}
const abortedLocationController = new AbortController();
const abortedLocation = await run({ targetRid: "Caller.exact.rid", initial: duplicateInitial, signal: abortedLocationController.signal,
  located: () => abortedLocationController.abort() });
assertNoTargetAction(abortedLocation); assert.equal(abortedLocation.locations.length, 1);
for (const excluded of ["hidden-row", "disabled", "unselectable", "checkbox"]) {
  const unique = await run({ operation: "table_delete", targetRid: "Caller.exact.rid", initial: model => {
    duplicateInitial(model);
    if (excluded === "hidden-row") model.hiddenRows = [1];
    if (excluded === "disabled") model.values[1][2].flags = 1;
    if (excluded === "unselectable") model.values[1][2].flags = 32;
    if (excluded === "checkbox") Object.assign(model.values[1][2], { flags: 49, edit: false, checkState: 0 });
  } });
  assert.equal(unique.result.ok, true, `${excluded}: ${unique.result.phase}/${unique.result.proofCheck}`); assert.equal(unique.locations.length, 0);
}
const manyDuplicateRows = await run({ targetRid: "Caller.exact.rid", initial: model => {
  for (const [row, values] of model.values.entries()) { values[2] = scalar("Target"); values[1] = scalar(`${String(row + 1).padStart(2, "0")}.01`); }
} });
assert.equal(manyDuplicateRows.result.ok, true); assert.equal(manyDuplicateRows.locations.length, 1); assert.equal(manyDuplicateRows.probes.length, 2);
const duplicateDelete = await run({ operation: "table_delete", targetRid: "Caller.exact.rid", initial: duplicateInitial });
assert.equal(duplicateDelete.result.ok, true); assert.equal(duplicateDelete.locations.length, 1); assert.equal(duplicateDelete.mutations.length, 1);
const duplicateDate = await run({ targetRid: "Caller.exact.rid", date: "02.01", initial: model => {
  duplicateInitial(model); model.values[1][1].edit = "2026-01-02";
} });
assert.equal(duplicateDate.result.ok, true, "Edit roles must be preflighted for the resolved row.");
const duplicateHiddenColumn = await run({ targetRid: "Caller.exact.rid", hiddenColumnBeforeTarget: true, initial: model => {
  model.values[1][3] = scalar("Target"); model.values[1][2] = scalar("02.01");
} });
assert.equal(duplicateHiddenColumn.result.ok, true); assert.equal(duplicateHiddenColumn.probes[0].target.column, 3);
const hidden = await run({ hiddenColumn: true });
assert.equal(hidden.result.ok, true); assert.equal(hidden.result.nativeTargetRowVerified, true);
assert.equal(hidden.mutations.length, 1, "An unchanged hidden target cell remains part of the complete model proof.");
const hiddenBeforeTarget = await run({ hiddenColumnBeforeTarget: true, targetRid: "Synthetic.target.7" });
assert.equal(hiddenBeforeTarget.result.ok, true); assert.equal(hiddenBeforeTarget.result.nativeTargetRowVerified, true);
assert.equal(hiddenBeforeTarget.mutations.length, 1, "A hidden column before the target must preserve visible-to-native column binding.");
const category = await run({ category: true });
assert.equal(category.result.ok, true, "Known typed category numeric EditRole is bound before writing.");
assert.equal(category.mutations.length, 1);
const date = await run({ date: "02.01", initial: model => { model.values[0][1] = { ...scalar("02.01"), edit: "2026-01-02" }; } });
assert.equal(date.result.ok, true, "A concrete existing native date display/edit pair is preserved exactly.");
assert.equal(date.mutations.length, 1);
assert.equal((await run({ numeric: true })).result.ok, true, "Proven native amount roles retain numeric equivalence.");
assert.equal((await run({ checkbox: true })).result.ok, true, "Requested checkbox state and native bool role are both proven.");
for (const [expectedProofCheck, options] of [
  ["mutation-requested-edit-role-unknown-or-ambiguous", { category: true, enumUnknown: true }],
  ["mutation-requested-edit-role-unknown-or-ambiguous", { category: true, enumAmbiguous: true }],
  ["mutation-requested-enum-profile-missing", { category: true, catalogMissing: true }],
  ["mutation-requested-enum-profile-missing", { category: true, profileWrongSection: true }],
  ["mutation-requested-enum-profile-missing", { category: true, profileWrongOccurrence: true }],
  ["mutation-requested-enum-profile-ambiguous", { category: true, profileAmbiguous: true }],
  ["mutation-requested-enum-profile-missing", { category: true, catalogMissing: true, callerCatalog: true }],
  ["mutation-requested-edit-role-unknown-or-ambiguous", { date: "03.01" }],
  ["mutation-requested-edit-role-unknown-or-ambiguous", { date: "02.01", initial: model => {
    model.values[0][1] = { ...scalar("02.01"), edit: "2026-01-02" };
    model.values[1][1] = { ...scalar("02.01"), edit: "Other role" };
  } }],
  ["mutation-requested-text-edit-format", { initial: model => { model.values[7][2].edit = 99; } }],
  ["mutation-requested-values-shape", { requestArgs: { werte: {} } }],
  ["mutation-requested-values-shape", { requestArgs: { werte: Array(8).fill(null) } }],
  ["mutation-requested-value-type", { requestArgs: { werte: [null, null, 17] } }],
  ["mutation-requested-checkbox-value", { requestArgs: { werte: [null, null, null, null, "yes"] } }],
  ["mutation-requested-numeric-edit-format", { numeric: true, initial: model => {
    model.values[7][3].edit = true;
  } }],
  ["mutation-requested-numeric-edit-format", { numeric: true, initial: model => {
    model.values[7][3].edit = "11,00";
  } }],
  ["mutation-requested-numeric-edit-format", { requestArgs: { werte: [null, null, null, "not-an-amount"] } }],
]) {
  const failure = await run(options); assert.equal(failure.result.ok, false);
  assert.equal(failure.result.phase, "mutation-requested-role-preflight");
  assert.equal(failure.result.proofCheck, expectedProofCheck, "Each rejected role must reach its intended guard.");
  assert.deepEqual(failure.keys, []); assert.equal(failure.focuses.length, 0); assert.equal(failure.mutations.length, 0);
  assert.equal(failure.positions.length, 0, "Role rejection must precede cursor positioning.");
  assert.deepEqual(failure.phases, ["prebind"], "Role rejection must precede even cursor acquisition.");
  assert.equal(failure.probes.length, 0);
  assert.equal(failure.releases.length, 0);
  assert.equal(failure.result.mutationStarted, false);
  assert.equal(failure.result.outcomeUnknown, false, "Missing format authority is rejected before any write.");
}
for (const options of [
  { initial: model => { model.values[1][2] = scalar("Target"); } },
  { initial: model => { model.hiddenRows = [7]; } },
  { targetRid: "Caller.stale.rid", staleRid: true },
  { initial: (model, binding) => { binding.snapshot.navigationBinding.heading = "Other page"; } },
  { initial: model => { model.summary = "101,00"; } },
]) {
  const failure = await run(options); assert.equal(failure.result.ok, false); assert.deepEqual(failure.keys, []);
  assert.equal(failure.mutations.length, 0);
}
const cleanNativeRejection = await run({ positionRejects: true });
assert.equal(cleanNativeRejection.result.ok, false);
assert.equal(cleanNativeRejection.result.outcomeUnknown, false);
assert.equal(cleanNativeRejection.result.activationSubmitted, false);
assert.equal(cleanNativeRejection.result.reconciliationRequired, false);
assert.equal(cleanNativeRejection.mutations.length, 0);
assert.equal(cleanNativeRejection.positions.length, 1);
assert.equal(cleanNativeRejection.releases.length, 1, "Proven no-op must revoke its existing lease without restoring focus.");
assert.deepEqual(cleanNativeRejection.releasePhases, ["native-revoke-noop"]);
assert.equal(cleanNativeRejection.focuses.length, 0); assert.deepEqual(cleanNativeRejection.keys, []);
assert.deepEqual(cleanNativeRejection.result.cursorActivation.nativeRelease,
  { attempted: true, workerOk: true, leaseReleased: true, releasedByEmit: true, threw: false });
for (const reply of [
  { ok: false, cursorLeaseRevoked: true, focusTelemetry: { releasedByEmit: true } },
  { ok: true, cursorLeaseRevoked: false, focusTelemetry: { releasedByEmit: true } },
  { ok: true, cursorLeaseRevoked: true, focusTelemetry: { releasedByEmit: false } },
  { ok: true, cursorLeaseRevoked: true },
  { ok: true, cursorLeaseReleased: true, focusTelemetry: { releasedByEmit: true } },
]) {
  const rejected = await run({ positionRejects: true, releaseReply: { ...reply, privateError: "PRIVATE_RELEASE_ERROR" } });
  assert.equal(parseApiOperationResult("table_update", rejected.result).ok, false);
  for (const field of ["kind", "error", "phase", "proofCheck"]) {
    assert.equal(rejected.result[field], cleanNativeRejection.result[field], "Cleanup cannot replace the original positioning failure.");
  }
  assert.equal(rejected.result.outcomeUnknown, false);
  assert.equal(rejected.result.activationSubmitted, false);
  assert.equal(rejected.result.cleanupRequired, true);
  assert.equal(rejected.result.reconciliationRequired, true);
  assert.equal(rejected.result.mutationStarted, null);
  assert.deepEqual(rejected.result.cursorActivation.nativeRelease, { attempted: true, workerOk: reply.ok,
    leaseReleased: reply.cursorLeaseRevoked ?? null, releasedByEmit: reply.focusTelemetry?.releasedByEmit ?? null, threw: false });
  assert.equal(rejected.positions.length, 1); assert.equal(rejected.focuses.length, 0);
  assert.equal(rejected.mutations.length, 0); assert.equal(rejected.releases.length, 1); assert.deepEqual(rejected.keys, []);
  assert(!JSON.stringify(rejected.result).includes("PRIVATE_RELEASE_ERROR"));
}
const preservedRevoke = { ok: true, cursorLeaseRevoked: true, focusTelemetry: {
  releasedByEmit: true, foregroundRestored: false, cursorRestored: false,
  restoreSkippedReason: "cursor-source-not-proven-editor-free", foreground: { afterRestoreHwnd: 111 },
} };
for (const change of [{ foregroundRestored: true }, { cursorRestored: true },
  { restoreSkippedReason: "already-restored" }, { foreground: { afterRestoreHwnd: 222 } }]) {
  const reply = copy(preservedRevoke); Object.assign(reply.focusTelemetry, change);
  const rejected = await run({ positionRejects: true, releaseReply: reply });
  assert.equal(rejected.result.ok, false); assert.equal(rejected.result.outcomeUnknown, true,
    "An unexpected restoration can commit an editor and must not retain a known no-op outcome.");
  assert.equal(rejected.result.cleanupRequired, true); assert.equal(rejected.result.reconciliationRequired, true);
  assert.equal(rejected.mutations.length, 0); assert.deepEqual(rejected.keys, []);
}
for (const field of ["foregroundRestored", "cursorRestored", "restoreSkippedReason", "foreground"]) {
  const reply = copy(preservedRevoke); delete reply.focusTelemetry[field];
  const rejected = await run({ positionRejects: true, releaseReply: reply });
  assert.equal(rejected.result.ok, false); assert.equal(rejected.result.cleanupRequired, true);
  assert.equal(rejected.result.reconciliationRequired, true, "Missing preserve proof cannot become a clean release.");
}
const releaseThrew = await run({ positionRejects: true, releaseThrows: true });
assert.equal(parseApiOperationResult("table_update", releaseThrew.result).ok, false);
for (const field of ["kind", "error", "phase", "proofCheck"]) {
  assert.equal(releaseThrew.result[field], cleanNativeRejection.result[field]);
}
assert.equal(releaseThrew.result.outcomeUnknown, false);
assert.equal(releaseThrew.result.cleanupRequired, true); assert.equal(releaseThrew.result.reconciliationRequired, true);
assert.deepEqual(releaseThrew.result.cursorActivation.nativeRelease,
  { attempted: true, workerOk: null, leaseReleased: null, releasedByEmit: null, threw: true });
assert.equal(releaseThrew.positions.length, 1); assert.equal(releaseThrew.releases.length, 1);
assert.equal(releaseThrew.focuses.length, 0); assert.equal(releaseThrew.mutations.length, 0); assert.deepEqual(releaseThrew.keys, []);
assert(!JSON.stringify(releaseThrew.result).includes("PRIVATE_RELEASE_ERROR"));
assert.deepEqual(nativeUnknown.result.cursorActivation.nativeRelease,
  { attempted: false, workerOk: null, leaseReleased: null, releasedByEmit: null, threw: false });
const commonBridgePreflight = readFileSync("native/qt/bridge.cpp", "utf8");
assert.match(commonBridgePreflight,
  /return noMutationError\("window-obstructed", "The bound window is disabled or blocked by a modal dialog"\)/u);
const noMutationProducer = commonBridgePreflight.match(
  /static Json noMutationError\([^)]*\)\s*\{(?<body>[\s\S]*?)^\}/mu);
assert(noMutationProducer, "The actual no-mutation producer must remain identifiable.");
assert.match(noMutationProducer.groups.body, /result\["mutationAttempted"\]\s*=\s*false\s*;/u,
  "The producer must explicitly acknowledge that no mutation was attempted.");
assert.match(noMutationProducer.groups.body, /result\["outcomeUnknown"\]\s*=\s*false\s*;/u,
  "A completed no-mutation rejection must explicitly acknowledge its known outcome.");
const commonBlocked = await run({ positionRejects: true, nativePayload: {
  code: "window-obstructed", error: "The bound window is disabled or blocked by a modal dialog",
  outcomeUnknown: false, physicalInputUsed: false, nonce: "PRIVATE_NONCE", values: ["PRIVATE_VALUE"],
} });
assert.equal(commonBlocked.result.cursorActivation.nativePosition.code, "window-obstructed");
assert.equal(commonBlocked.result.cursorActivation.nativePosition.reason, "window-disabled-or-modal");
assert.equal(commonBlocked.result.activationSubmitted, false); assert.equal(commonBlocked.result.outcomeUnknown, false);
assert.equal(commonBlocked.result.mutationStarted, false);
assert.equal(commonBlocked.positions.length, 1); assert.equal(commonBlocked.releases.length, 1);
assert.deepEqual(commonBlocked.releasePhases, ["native-revoke-noop"]);
assert.equal(commonBlocked.focuses.length, 0); assert.equal(commonBlocked.mutations.length, 0); assert.deepEqual(commonBlocked.keys, []);
assert(!JSON.stringify(commonBlocked.result).includes("PRIVATE_"));
const changedCommonText = await run({ positionRejects: true, nativePayload: {
  code: "window-obstructed", error: "The bound window is disabled or blocked by a modal dialog PRIVATE_VALUE",
} });
assert.equal(changedCommonText.result.cursorActivation.nativePosition.code, "window-obstructed");
assert.equal(changedCommonText.result.cursorActivation.nativePosition.reason, "unrecognized");
assert(!JSON.stringify(changedCommonText.result).includes("PRIVATE_VALUE"));
for (const options of [
  { positionRejects: true, acquireFocusSubmitted: true },
  { positionRejects: true, nativePayload: { outcomeUnknown: true } },
  { positionRejects: true, nativePayload: { mutationReceipt: "12" } },
  { positionRejects: true, rejectedReceiptAcknowledged: true },
]) {
  const rejected = await run(options);
  assert.equal(rejected.result.outcomeUnknown, true, "Earlier/uncertain/receipted actions cannot become a no-op.");
  assert.equal(rejected.releasePhases.includes("native-revoke-noop"), false,
    "Prior actions, unknown results and receipts cannot authorize no-op revocation.");
  assert.equal(rejected.mutations.length, 0);
  assert.equal(rejected.positions.length, 1);
}

// Contradictory success/action evidence must not authorize a no-op revocation.
for (const missingNativeEvidence of ["outcomeUnknown", "controllerBound", "code"]) {
  const rejected = await run({ positionRejects: true, missingNativeEvidence });
  assert.equal(rejected.releasePhases.includes("native-revoke-noop"), false);
}
for (const code of ["GUI_OPERATION_TIMEOUT", "GUI_QUEUE_TIMEOUT", "GUI_DISPATCH_FAILED", "SESSION_OWNER_GONE",
  "SESSION_RELEASING", "RECOVERY_REQUIRED", "MUTATION_ACK_REQUIRED", "busy", "worker-isolation-lost", "unrecognized"]) {
  const rejected = await run({ positionRejects: true, nativePayload: { code } });
  assert.equal(rejected.result.ok, false); assert.equal(rejected.releasePhases.includes("native-revoke-noop"), false,
    "A global recovery/session/controller or unrecognized outcome is not a clean current-table rejection.");
}
for (const missingAcquireEvidence of ["activationSubmitted", "physicalInputUsed", "steps"]) {
  const rejected = await run({ positionRejects: true, missingAcquireEvidence });
  assert.equal(rejected.result.ok, false);
  assert.equal(rejected.releasePhases.includes("native-revoke-noop"), false,
    "Absent acquire evidence cannot be manufactured as a proven no-action handover.");
}
for (const acquireEvidence of [{ activationSubmitted: null }, { activationSubmitted: "false" },
  { physicalInputUsed: null }, { physicalInputUsed: true }, { steps: null }, { steps: 1 }]) {
  const rejected = await run({ positionRejects: true, acquireEvidence });
  assert.equal(rejected.result.ok, false); assert.equal(rejected.releasePhases.includes("native-revoke-noop"), false);
}
for (const nativePayload of [{ positioned: true }, { numberEditorPending: true }, { physicalInputUsed: true }]) {
  const rejected = await run({ positionRejects: true, nativePayload });
  assert.equal(rejected.result.ok, false); assert.equal(rejected.positions.length, 1);
  assert.equal(rejected.releasePhases.includes("native-revoke-noop"), false);
  assert.equal(rejected.mutations.length, 0); assert.deepEqual(rejected.keys, []);
}

for (const options of [{ focusNoop: true }, { clipped: true }, { probeFails: true }, { noPositionProtocol: true },
  { positionNoop: true }, { positionRejects: true }, { noPositionAck: true }, { positionThrows: true },
  { wrongPosition: true }, { wrongSelection: true }, { positionEpochChanged: true }, { positionModelChanged: true },
  { positionFlagsChanged: true }, { positionCheckpointFails: true }, { positionCheckpointEpochChanged: true }, { replayedPositionLease: true }]) {
  const failure = await run(options); assert.equal(failure.result.ok, false); assert.equal(failure.mutations.length, 0);
  assert.deepEqual(failure.keys, [], "Positioning has no physical-key or stepped-reader fallback.");
  assert.ok(failure.positions.length <= 1, "No positioning replay after failed proof.");
  if (options.positionThrows) {
    assert.equal(failure.releases.length, 0, "Unknown native completion must not trigger focus restore.");
    assert.equal(failure.result.cleanupRequired, true); assert.equal(failure.result.outcomeUnknown, true);
  }
}
for (const options of [{ workerFails: true }, { workerThrows: true }, { otherRowChanged: true },
  { targetChanged: true }, { targetEditChanged: true }, { targetOtherColumnChanged: true },
  { hiddenColumn: true, targetHiddenChanged: true }, { hiddenColumnBeforeTarget: true, targetHiddenChanged: true },
  { unverified: true }, { finalEpochChanged: true }]) {
  const failure = await run(options); assert.equal(failure.result.ok, false); assert.equal(failure.mutations.length, 1);
  assert.equal(failure.result.retryable, false);
}
for (const options of [{ category: true, enumWrongRole: true }, { category: true, enumWrongRole: "type" }, { date: "01.01", dateWrongRole: true }]) {
  const failure = await run(options); assert.equal(failure.result.ok, false); assert.equal(failure.mutations.length, 1);
  assert.equal(failure.result.proofCheck, "mutation-native-target-requested-edit"); assert.equal(failure.result.retryable, false);
}
console.log("table-native-mutation-contract: EDV7 exact native seek, immutable model, caller RID, one mutation and no retry passed");
