import assert from "node:assert/strict";
import { executeReceiptBulkUpsertComposite } from "../dist/receipt-bulk-upsert.js";

const HASH = "A".repeat(64);
const fp = (seed) => seed.repeat(64).slice(0, 64);

function row(rid, title, number, content) {
  return { rowRid: rid, rowFingerprint: fp(content), contentFingerprint: fp(content), primaryText: title, documentNumber: number };
}

/** A scripted public API: every call is recorded, each operation answers
 * from its own queue so a test states exactly what SSE reports. */
function scripted(answers) {
  const calls = [];
  const execute = async (operation, args) => {
    calls.push({ operation, args });
    const queue = answers[operation];
    assert(queue && queue.length, `unexpected ${operation}`);
    return queue.shift();
  };
  return { calls, execute };
}

const item = (overrides = {}) => ({
  resourceRef: "documents:beleg.pdf", expectedHash: HASH.toLowerCase(),
  identity: { exactTitle: "Bürobedarf", documentNumber: "R-1" },
  values: { title: "Bürobedarf", documentNumber: "R-1", amount: "12,50" }, ...overrides,
});

const list = (rows, listFingerprint) => ({ ok: true, rowsComplete: true, rows, count: rows.length, listFingerprint,
  pid: 7, hwnd: 11, mainHwnd: 5, managerHwnd: 11 });

// A new identity is imported, read once for the update binding, updated and
// proven in the final list; nothing reaches the delete path.
{
  const imported = row("1.1", "", "", "1");
  const updatedRow = row("1.1", "Bürobedarf", "R-1", "2");
  const api = scripted({
    receipt_manager_list: [list([], fp("A")), list([updatedRow], fp("C"))],
    receipt_manager_import: [{ ok: true, importedRow: imported, detailFingerprint: fp("D"), listFingerprintAfter: fp("B") }],
    receipt_manager_read: [{ ok: true, row: imported, values: {}, listFingerprint: fp("B"), detailFingerprint: fp("E") }],
    receipt_manager_update: [{ ok: true, rowAfter: updatedRow, listFingerprintAfter: fp("C"), detailFingerprintAfter: fp("F") }],
  });
  const result = await executeReceiptBulkUpsertComposite(
    { items: [item()], acknowledgeBulkUpsert: true, hwnd: 5 }, 60_000, undefined, api.execute);
  assert.equal(result.ok, true);
  assert.equal(result.resultingState, "completed-verified");
  assert.equal(result.completed[0].action, "imported");
  assert.deepEqual(api.calls.map(call => call.operation), [
    "receipt_manager_list", "receipt_manager_import", "receipt_manager_read", "receipt_manager_update", "receipt_manager_list",
  ]);
  assert.equal(api.calls[1].args.resourceRef, "documents:beleg.pdf");
  assert.equal(api.calls[1].args.expectedCountBefore, 0);
  assert.equal(api.calls[3].args.expectedDetailFingerprint, fp("E"));
  assert.equal(api.calls[3].args.expectedListFingerprint, fp("B"));
  assert(api.calls.every(call => call.args.hwnd === 5));
  assert.equal(result.performance.workerProcessCount, 0);
}

// An exact identity with onExisting=skip is only read, never mutated.
{
  const existing = row("1.1", "Bürobedarf", "R-1", "2");
  const api = scripted({
    receipt_manager_list: [list([existing], fp("A")), list([existing], fp("A"))],
    receipt_manager_read: [{ ok: true, row: existing, values: { title: "Bürobedarf", documentNumber: "R-1" },
      listFingerprint: fp("A"), detailFingerprint: fp("E") }],
  });
  const result = await executeReceiptBulkUpsertComposite(
    { items: [item({ onExisting: "skip" })], acknowledgeBulkUpsert: true }, 60_000, undefined, api.execute);
  assert.equal(result.ok, true);
  assert.equal(result.completed[0].action, "skipped");
  assert.deepEqual(api.calls.map(call => call.operation), ["receipt_manager_list", "receipt_manager_read", "receipt_manager_list"]);
}

// Date and amount identities compare canonically: German date, comma amount.
{
  const existing = row("1.1", "Fahrt", "", "2");
  const api = scripted({
    receipt_manager_list: [list([existing], fp("A")), list([existing], fp("A"))],
    receipt_manager_read: [{ ok: true, row: existing, values: { title: "Fahrt", date: "03.02.2025", amount: "1.234,50" },
      listFingerprint: fp("A"), detailFingerprint: fp("E") }],
  });
  const result = await executeReceiptBulkUpsertComposite({
    items: [item({ identity: { exactTitle: "Fahrt", date: "2025-02-03", amount: "1234.5" }, onExisting: "skip" })],
    acknowledgeBulkUpsert: true,
  }, 60_000, undefined, api.execute);
  assert.equal(result.completed[0].action, "skipped");
}

// Two exact identities are ambiguous: no mutation, state unchanged.
{
  const first = row("1.1", "Bürobedarf", "R-1", "2");
  const second = row("1.2", "Bürobedarf", "R-1", "3");
  const values = { title: "Bürobedarf", documentNumber: "R-1" };
  const api = scripted({
    receipt_manager_list: [list([first, second], fp("A")), list([first, second], fp("A"))],
    receipt_manager_read: [
      { ok: true, row: first, values, listFingerprint: fp("A"), detailFingerprint: fp("E") },
      { ok: true, row: second, values, listFingerprint: fp("A"), detailFingerprint: fp("E") },
    ],
  });
  const result = await executeReceiptBulkUpsertComposite(
    { items: [item()], acknowledgeBulkUpsert: true }, 60_000, undefined, api.execute);
  assert.equal(result.ok, false);
  assert.equal(result.kind, "ambiguous");
  assert.equal(result.resultingState, "unchanged");
  assert.equal(result.cleanupRequired, false);
  assert(!api.calls.some(call => call.operation === "receipt_manager_update" || call.operation === "receipt_manager_import"));
}

// A failed identity read stops before any mutation and names the stage.
{
  const existing = row("1.1", "Bürobedarf", "R-1", "2");
  const api = scripted({
    receipt_manager_list: [list([existing], fp("A")), list([existing], fp("A"))],
    receipt_manager_read: [{ ok: false, kind: "stale", error: "moved" }],
  });
  const result = await executeReceiptBulkUpsertComposite(
    { items: [item(), item({ resourceRef: "documents:b.pdf", identity: { exactTitle: "X", documentNumber: "2" } })],
      acknowledgeBulkUpsert: true }, 60_000, undefined, api.execute);
  assert.equal(result.kind, "stale");
  assert.equal(result.failedAction.stage, "identity-read");
  assert.equal(result.skipped.length, 1);
  assert.equal(result.resultingState, "unchanged");
}

// A failed update after an import of the first item rolls the draft back
// through receipt_manager_delete on the second item's failure.
{
  const imported = row("1.1", "", "", "1");
  const updatedRow = row("1.1", "Bürobedarf", "R-1", "2");
  const secondImported = row("1.2", "", "", "4");
  const api = scripted({
    receipt_manager_list: [list([], fp("A")), list([updatedRow], fp("C")), list([updatedRow, secondImported], fp("G")), list([], fp("A"))],
    receipt_manager_import: [
      { ok: true, importedRow: imported, detailFingerprint: fp("D"), listFingerprintAfter: fp("B") },
      { ok: true, importedRow: secondImported, detailFingerprint: fp("D"), listFingerprintAfter: fp("G") },
    ],
    receipt_manager_read: [
      { ok: true, row: imported, values: {}, listFingerprint: fp("B"), detailFingerprint: fp("E") },
      { ok: true, row: secondImported, values: {}, listFingerprint: fp("G"), detailFingerprint: fp("E") },
    ],
    receipt_manager_update: [
      { ok: true, rowAfter: updatedRow, listFingerprintAfter: fp("C"), detailFingerprintAfter: fp("F") },
      { ok: false, kind: "postcondition-failed", error: "value differs" },
    ],
    receipt_manager_delete: [{ ok: true, verified: true }],
  });
  const result = await executeReceiptBulkUpsertComposite({
    items: [item(), item({ resourceRef: "documents:b.pdf", identity: { exactTitle: "Miete", documentNumber: "M-1" },
      values: { title: "Miete", documentNumber: "M-1" } })],
    acknowledgeBulkUpsert: true,
  }, 60_000, undefined, api.execute);
  assert.equal(result.ok, false);
  assert.equal(result.failedAction.stage, "update");
  assert.equal(result.rollback.attempted, true);
  assert.equal(result.rollback.ok, true);
  assert.equal(result.cleanupRequired, true);
  const deleteCall = api.calls.find(call => call.operation === "receipt_manager_delete");
  assert.equal(deleteCall.args.rowRid, "1.1");
  assert.equal(deleteCall.args.acknowledgeDelete, true);
}

// An incomplete initial list refuses the whole plan before any read.
{
  const api = scripted({ receipt_manager_list: [{ ok: true, rowsComplete: false, rows: [] }] });
  const result = await executeReceiptBulkUpsertComposite(
    { items: [item()], acknowledgeBulkUpsert: true }, 60_000, undefined, api.execute);
  assert.equal(result.ok, false);
  assert.equal(result.failedAction.stage, "initial-list");
  assert.equal(api.calls.length, 1);
}

console.log("receipt-bulk-upsert ok");
