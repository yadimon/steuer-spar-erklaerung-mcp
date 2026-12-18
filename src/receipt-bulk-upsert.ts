import type { WorkerResult } from "./api-contract.js";
import type { NestedApiExecutor } from "./ustva-executor.js";

/** Receipt bulk upsert composed from the public single-receipt operations.
 * With a Qt backend every step (list, read, import, update, classify) runs
 * without physical input; only a best-effort rollback of an imported draft
 * still uses receipt_manager_delete. Semantics match the worker plan: fail
 * closed at the first unclear item, never force, verify the final list. */

type Row = Record<string, unknown> & { rowRid?: unknown; rowFingerprint?: unknown; contentFingerprint?: unknown };
type Item = {
  resourceRef: string; expectedHash: string;
  identity: { exactTitle: string; documentNumber?: string; date?: string; amount?: string };
  onExisting?: "update" | "skip" | "error"; values: Record<string, unknown>; classification?: Record<string, unknown>;
};
type Completed = {
  ok: true; index: number; action: "imported" | "updated" | "skipped"; resourceRef: string;
  identity: Item["identity"]; row: Row; verified: true; sha256?: string;
  import?: WorkerResult | null; update?: WorkerResult; classification?: WorkerResult | null;
};
type FailedAction = { index: number; stage: string; resourceRef?: string; result: WorkerResult };

const SHA256 = /^[A-F0-9]{64}$/u;

function rowTitle(row: Row): string {
  if (Object.hasOwn(row, "primaryText")) return String(row.primaryText ?? "");
  const cells = Array.isArray(row.cells) ? row.cells as { name?: unknown }[] : [];
  const named = cells.find(cell => String(cell?.name ?? ""));
  return named ? String(named.name) : "";
}

function isoDate(value: unknown): string {
  const text = String(value ?? "").trim();
  const german = /^(\d{2})\.(\d{2})\.(\d{4})$/u.exec(text);
  return german ? `${german[3]}-${german[2]}-${german[1]}` : text;
}

function canonicalAmount(value: unknown): string {
  let text = String(value ?? "").trim().replace(/\s+/gu, "");
  if (text.includes(",")) text = text.replaceAll(".", "").replace(",", ".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(text)) return text;
  return Number(text).toFixed(2);
}

function identityMatches(values: Record<string, unknown> | undefined, identity: Item["identity"]): boolean {
  if (!values || String(values.title ?? "") !== identity.exactTitle) return false;
  if (identity.documentNumber !== undefined) return String(values.documentNumber ?? "") === identity.documentNumber;
  return isoDate(values.date) === identity.date && canonicalAmount(values.amount) === canonicalAmount(identity.amount);
}

function rows(list: WorkerResult): Row[] {
  return Array.isArray(list.rows) ? list.rows as Row[] : [];
}

function listComplete(list: WorkerResult): boolean {
  return list.ok === true && list.rowsComplete === true;
}

export async function executeReceiptBulkUpsertComposite(
  args: Record<string, unknown>, timeoutMs: number | undefined, signal: AbortSignal | undefined, execute: NestedApiExecutor,
): Promise<WorkerResult> {
  const items = args.items as Item[];
  const waitMs = typeof args.waitMs === "number" ? args.waitMs : 3500;
  const common: Record<string, unknown> = args.hwnd === undefined ? {} : { hwnd: args.hwnd };
  const started = performance.now();
  const internalTimings: { index: number; operation: string; ms: number }[] = [];
  let immediateReadbackCount = 0;
  let fullUiReadbackCount = 0;
  const remaining = () => timeoutMs === undefined ? undefined : Math.max(1, Math.floor(timeoutMs - (performance.now() - started)));
  const step = async (operation: Parameters<NestedApiExecutor>[0], input: Record<string, unknown>): Promise<WorkerResult> => {
    const watch = performance.now();
    let result: WorkerResult;
    try {
      result = await execute(operation, { ...input, ...common }, remaining(), signal);
    } catch (error) {
      result = { ok: false, kind: "bad-args", error: error instanceof Error ? error.message : String(error) };
    }
    internalTimings.push({ index: internalTimings.length, operation, ms: Math.round(performance.now() - watch) });
    return result;
  };
  const performanceBlock = () => ({
    workerProcessCount: 0, internalOperationCount: internalTimings.length,
    immediateReadbackCount, fullUiReadbackCount, affectedItemReadbackCount: 0, foregroundRaiseCount: 0,
    sseActionMs: internalTimings.reduce((sum, entry) => sum + entry.ms, 0), internalTimings,
    planMs: Math.round(performance.now() - started), composition: "public-operations",
  });
  const skippedFrom = (first: number) => items.slice(first).map((item, offset) => ({
    index: first + offset, resourceRef: item.resourceRef, identity: item.identity, status: "skipped",
  }));

  const initialList = await step("receipt_manager_list", {});
  immediateReadbackCount++;
  if (!listComplete(initialList)) {
    return {
      ok: false, kind: initialList.kind ? String(initialList.kind) : "precondition-failed",
      error: "Beleg-Bulk konnte die vollstaendige Ausgangsliste nicht lesen.",
      schemaVersion: 1, planKind: "receipt-manager-bulk-upsert",
      requestedCount: items.length, completedCount: 0, completed: [], failedIndex: 0,
      failedAction: { index: 0, stage: "initial-list", result: initialList }, skipped: skippedFrom(0),
      rollback: { mode: "best-effort", attempted: false, ok: null, entries: [] },
      cleanupRequired: false, finalReadback: initialList, finalReadbackVerified: false,
      resultingState: "unknown", verified: false, performance: performanceBlock(),
    };
  }

  let currentList = initialList;
  const completed: Completed[] = [];
  let failedIndex: number | null = null;
  let failedAction: FailedAction | null = null;
  let failureCleanupRequired = false;
  const fail = (index: number, stage: string, result: WorkerResult, cleanup = false, resourceRef?: string) => {
    failedIndex = index;
    failedAction = { index, stage, ...(resourceRef === undefined ? {} : { resourceRef }), result };
    failureCleanupRequired = cleanup;
  };

  for (let index = 0; index < items.length; index++) {
    const item = items[index]!;
    const candidates = rows(currentList).filter(row => rowTitle(row) === item.identity.exactTitle);
    const matches: { row: Row; read: WorkerResult }[] = [];
    for (const row of candidates) {
      if (!String(row.rowRid ?? "") || !SHA256.test(String(row.rowFingerprint ?? "").toUpperCase())) {
        fail(index, "identity-binding", { ok: false, kind: "stale", error: "Titel-Treffer besitzt keine frische Zeilenbindung." });
        break;
      }
      const read = await step("receipt_manager_read", {
        rowRid: String(row.rowRid), rowFingerprint: String(row.rowFingerprint),
        expectedListFingerprint: String(currentList.listFingerprint), waitMs,
      });
      immediateReadbackCount++;
      if (read.ok !== true || !read.values) { fail(index, "identity-read", read); break; }
      if (identityMatches(read.values as Record<string, unknown>, item.identity)) matches.push({ row, read });
    }
    if (failedAction) break;
    if (matches.length > 1) {
      fail(index, "identity-ambiguous", { ok: false, kind: "ambiguous",
        error: `${matches.length} Belege passen exakt zur fachlichen Identitaet; force ist gesperrt.` });
      break;
    }

    let action: Completed["action"] = "imported";
    let imported: WorkerResult | null = null;
    let boundRow: Row;
    let bound: { listFingerprint: string; detailFingerprint: string };
    if (matches.length === 1) {
      const existing = matches[0]!;
      const onExisting = item.onExisting ?? "update";
      if (onExisting === "error") {
        fail(index, "existing", { ok: false, kind: "already-exists", error: "Der fachlich identische Beleg ist bereits vorhanden." });
        break;
      }
      if (onExisting === "skip") {
        completed.push({ ok: true, index, action: "skipped", resourceRef: item.resourceRef,
          identity: item.identity, row: existing.row, verified: true });
        if (index < items.length - 1) {
          currentList = await step("receipt_manager_list", {});
          immediateReadbackCount++;
          if (!listComplete(currentList)) { fail(index, "list-between-items", currentList); break; }
        }
        continue;
      }
      action = "updated";
      const readRow = existing.read.row as Row | undefined;
      boundRow = readRow && String(readRow.rowRid ?? "") ? readRow : existing.row;
      bound = { listFingerprint: String(existing.read.listFingerprint), detailFingerprint: String(existing.read.detailFingerprint) };
    } else {
      imported = await step("receipt_manager_import", {
        resourceRef: item.resourceRef, expectedHash: item.expectedHash,
        expectedListFingerprint: String(currentList.listFingerprint), expectedCountBefore: Number(currentList.count),
        acknowledgeImport: true, waitMs,
      });
      immediateReadbackCount++;
      if (imported.ok !== true || !imported.importedRow || !String(imported.detailFingerprint ?? "")) {
        fail(index, "import", imported, imported.cleanupRequired === undefined ? true : imported.cleanupRequired === true, item.resourceRef);
        break;
      }
      // The update binding needs the detail fingerprint in exactly the form
      // receipt_manager_read reports; reading the new draft once proves it.
      const importedRow = imported.importedRow as Row;
      const read = await step("receipt_manager_read", {
        rowRid: String(importedRow.rowRid), rowFingerprint: String(importedRow.rowFingerprint),
        expectedListFingerprint: String(imported.listFingerprintAfter), waitMs,
      });
      immediateReadbackCount++;
      if (read.ok !== true || !read.detailFingerprint) { fail(index, "import-read", read, true, item.resourceRef); break; }
      const readRow = read.row as Row | undefined;
      boundRow = readRow && String(readRow.rowRid ?? "") ? readRow : importedRow;
      bound = { listFingerprint: String(read.listFingerprint), detailFingerprint: String(read.detailFingerprint) };
    }

    const updated = await step("receipt_manager_update", {
      rowRid: String(boundRow.rowRid), rowFingerprint: String(boundRow.rowFingerprint),
      expectedListFingerprint: bound.listFingerprint, expectedDetailFingerprint: bound.detailFingerprint,
      values: item.values, acknowledgeUpdate: true, waitMs,
    });
    immediateReadbackCount++;
    if (updated.ok !== true || !updated.rowAfter) {
      fail(index, "update", updated, action === "imported" || updated.cleanupRequired === true, item.resourceRef);
      break;
    }
    let row = updated.rowAfter as Row;
    let classification: WorkerResult | null = null;
    if (item.classification) {
      classification = await step("receipt_manager_classify", {
        rowRid: String(row.rowRid), rowFingerprint: String(row.rowFingerprint),
        expectedListFingerprint: String(updated.listFingerprintAfter),
        expectedDetailFingerprint: String(updated.detailFingerprintAfter),
        values: item.classification, acknowledgeClassification: true, waitMs,
      });
      immediateReadbackCount++;
      if (classification.ok !== true || !classification.rowAfter) {
        // The verified field update cannot be rolled back plan-wide, so the
        // outcome must never be reported as unchanged.
        fail(index, "classify", classification, true, item.resourceRef);
        break;
      }
      row = classification.rowAfter as Row;
    }
    completed.push({ ok: true, index, action, resourceRef: item.resourceRef, sha256: item.expectedHash.toUpperCase(),
      identity: item.identity, import: imported, update: updated, classification, row, verified: true });
    if (index < items.length - 1) {
      currentList = await step("receipt_manager_list", {});
      immediateReadbackCount++;
      if (!listComplete(currentList)) { fail(index, "list-between-items", currentList); break; }
    }
  }

  const skipped = failedIndex === null ? [] : skippedFrom(failedIndex + 1);
  const rollbackEntries: Record<string, unknown>[] = [];
  let rollbackOk = true;
  if (failedIndex !== null) {
    for (const entry of [...completed].reverse()) {
      if (entry.action === "skipped") continue;
      if (entry.action !== "imported") {
        rollbackOk = false;
        rollbackEntries.push({ index: entry.index, action: entry.action, attempted: false, ok: false,
          reason: "Ein bereits vorhandener Beleg hat keinen katalogisierten planweiten Reverse-Upsert; Zustand bleibt im Abschlussreadback sichtbar." });
        continue;
      }
      const list = await step("receipt_manager_list", {});
      const bound = rows(list).filter(row => String(row.rowRid) === String(entry.row.rowRid));
      if (!listComplete(list) || bound.length !== 1) {
        rollbackOk = false;
        rollbackEntries.push({ index: entry.index, action: "imported", attempted: false, ok: false,
          reason: "Importierte Zeile ist fuer den best-effort Rollback nicht mehr eindeutig gebunden.", list });
        continue;
      }
      const deleted = await step("receipt_manager_delete", {
        rowRid: String(bound[0]!.rowRid), rowFingerprint: String(bound[0]!.rowFingerprint),
        expectedListFingerprint: String(list.listFingerprint), expectedCountBefore: Number(list.count),
        acknowledgeDelete: true, waitMs,
      });
      const ok = deleted.ok === true && deleted.verified === true;
      if (!ok) rollbackOk = false;
      rollbackEntries.push({ index: entry.index, action: "imported", attempted: true, ok, result: deleted });
    }
  }

  const finalList = await step("receipt_manager_list", {});
  fullUiReadbackCount++;
  const affected: Record<string, unknown>[] = [];
  let finalVerified = listComplete(finalList);
  if (finalVerified && failedIndex === null) {
    for (const entry of completed) {
      const item = items[entry.index]!;
      let found = rows(finalList).filter(row => String(row.rowRid) === String(entry.row.rowRid));
      if (found.length !== 1) {
        const title = item.values.title !== undefined ? String(item.values.title) : item.identity.exactTitle;
        const documentNumber = item.values.documentNumber !== undefined ? String(item.values.documentNumber)
          : item.identity.documentNumber ?? "";
        found = rows(finalList).filter(row => rowTitle(row) === title
          && (!documentNumber || String(row.documentNumber ?? "") === documentNumber));
      }
      // Each mutation already verified its values; the final pure list read
      // proves the same row persisted unchanged and rebinds uniquely.
      const expected = String(entry.row.contentFingerprint ?? "").toUpperCase();
      const actual = found.length === 1 ? String(found[0]!.contentFingerprint ?? "").toUpperCase() : "";
      const verified = found.length === 1 && SHA256.test(expected) && actual === expected;
      if (!verified) finalVerified = false;
      affected.push({ index: entry.index, action: entry.action, verified, row: found.length === 1 ? found[0] : null,
        expectedContentFingerprint: expected, actualContentFingerprint: actual });
    }
  }

  const initialCount = Number(initialList.count);
  const resultingState = !finalVerified ? "unknown"
    : failedIndex === null ? "completed-verified"
      : !completed.length && !failureCleanupRequired && Number(finalList.count) === initialCount ? "unchanged"
        : rollbackOk && rollbackEntries.length > 0 && rollbackEntries.every(entry => entry.ok === true)
          && Number(finalList.count) === initialCount ? "rolled-back-verified"
          : "partially-mutated-verified";
  const ok = failedIndex === null && finalVerified;
  const failure = failedAction as FailedAction | null;
  return {
    ok,
    ...(ok ? {} : {
      kind: resultingState === "unknown" ? "state-unknown" : failure?.result.kind ? String(failure.result.kind) : "partial-failure",
      error: resultingState === "unknown"
        ? "Beleg-Bulk oder Abschlussreadback ist unklar; vor einem Retry zuerst separat lesen."
        : `Beleg-Bulk stoppte bei Eintrag ${Number(failedIndex) + 1} in Phase '${failure?.stage}'.`,
    }),
    schemaVersion: 1, planKind: "receipt-manager-bulk-upsert",
    pid: finalList.pid, hwnd: finalList.hwnd, mainHwnd: finalList.mainHwnd, managerHwnd: finalList.managerHwnd,
    requestedCount: items.length, completedCount: completed.length, completed, items: completed,
    failedIndex, failedAction: failure, failure, skipped,
    rollback: { mode: "best-effort", attempted: rollbackEntries.length > 0,
      ok: rollbackEntries.length ? rollbackOk : null, entries: rollbackEntries },
    cleanupRequired: failureCleanupRequired || resultingState === "partially-mutated-verified" || resultingState === "unknown",
    finalReadback: { list: finalList, affected, stabilizationList: null, verified: finalVerified },
    finalReadbackVerified: finalVerified, resultingState, verified: resultingState !== "unknown",
    performance: performanceBlock(),
  };
}
