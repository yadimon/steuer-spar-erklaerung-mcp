import { isDeepStrictEqual as same } from "node:util";
import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import type { PageObjectsCatalog } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { amountCents, rawValue } from "./qt-native-receipt-update-values.js";
import { readQtNativeCompleteTable } from "./qt-native-tables.js";
import { CursorProofFailure, rejectProof, type CompleteModel } from "./table-cursor-proofs.js";
import { isProfiledTable, readPageGuard, requireProfiledTable } from "./table-profiled-row.js";
import { TABLE_NATIVE_POSTCONDITION_RESERVE_MS } from "./table-write-budget.js";

type Add = "table_add" | "table_add_rows";
type Plan = { values: string[]; date: string; description: string; value: string; cents: bigint };
const receipt = z.object({
  ok: z.literal(true), controllerBound: z.literal(true), mutationAttempted: z.literal(true),
  row: z.number().int().nonnegative(), physicalInputUsed: z.literal(false),
  targetForegroundBefore: z.boolean(), targetForegroundAfter: z.boolean(),
  cellRids: z.record(z.string(), z.string().regex(/^42\.-?\d+\.4\.-?\d+$/u)),
});

// Only the previously profiled, untaxed layout has a predictable net delta.
// Validate the whole batch before communicating with a window.
function plan(values: string[]): Plan | undefined {
  const [, date = "", description = "", amount = ""] = values;
  if (values.length > 7 || values.some((text, i) => text !== "" && (i < 1 || i > 3))
    || !/^[^\u0000-\u001f\u007f]{0,160}$/u.test(description) || amount.length > 18) return;
  if (date) {
    if (!/^\d\d\.\d\d$/u.test(date)) return;
    const day = Number(date.slice(0, 2)), month = Number(date.slice(3));
    if (month < 1 || month > 12 || day < 1 || day > new Date(Date.UTC(2025, month, 0)).getUTCDate()) return;
  }
  const cents = amountCents(amount);
  if (!cents || cents <= -1_000_000_000_000n || cents >= 1_000_000_000_000n) return;
  return { values, date, description, value: rawValue("amount", amount), cents };
}

function checkAppend(before: CompleteModel, after: CompleteModel, entry: Plan, total: bigint) {
  const old = requireProfiledTable(before), fresh = requireProfiledTable(after);
  if (old.tableAid !== fresh.tableAid || old.tableId !== fresh.tableId || old.modelId !== fresh.modelId
    || after.tableCount !== before.tableCount || after.rows !== before.rows + 1
    || !same(before.values.slice(0, -1), after.values.slice(0, -2))
    || !same(before.values.at(-1), after.values.at(-1))) rejectProof("append-untouched-model");
  const row = after.values[before.rows - 1]!, slot = before.values.at(-1)!;
  for (const [column, cell] of row.entries()) {
    if (column === 3 || column === 6) {
      if (cell.flags !== slot[column]!.flags || cell.checkState !== null || typeof cell.display !== "string"
        || typeof cell.edit !== "string" || amountCents(cell.display) !== entry.cents || amountCents(cell.edit) !== entry.cents)
        rejectProof("append-gross-net");
    } else if (column === 1 || column === 2) {
      const expected = column === 1 ? entry.date : entry.description;
      if (!same(cell, { ...slot[column], display: expected, edit: expected })) rejectProof("append-text-readback");
    } else if (!same(cell, slot[column])) rejectProof("append-defaults");
  }
  if (amountCents(after.summary) !== total) rejectProof("append-total-readback");
  return row;
}

/** One controller-fenced dispatch per entry. Use only a verified post-image as the next pre-image. */
export async function tryProfiledAdd(operation: Add, args: Record<string, unknown>, catalog: PageObjectsCatalog | undefined,
  dependencies: QtNativeExecutorDependencies, remaining: () => number, signal?: AbortSignal): Promise<WorkerResult | undefined> {
  if (!catalog || !isProfiledTable(args, catalog)) return;
  const rows = operation === "table_add" ? [{ werte: args.werte as string[] }] : args.zeilen as { werte: string[] }[];
  const plans: Plan[] = [];
  for (const row of rows) {
    const next = plan(row.werte);
    if (!next) return;
    plans.push(next);
  }
  const requestedCount = plans.length;
  const written: { index: number; modelRow: number; zellen: { spalte: number; rid: string; ist: string; gewuenscht: string; ok: true }[] }[] = [];
  let submitted = false, confirmed = false, refusal: string | undefined;
  const common = { backend: "qt", expectedPage: args.expectedPage, sumLabel: args.sumLabel,
    physicalInputUsed: false, foregroundLeaseUsed: false, retryable: false };
  try {
    const expected = amountCents(args.expectedBefore);
    if (expected === null || !requestedCount || requestedCount > 50) return rejectProof("append-request");
    const predicted = plans.reduce((sum, item) => sum + item.cents, expected);
    if (args.expectedAfter !== undefined && amountCents(args.expectedAfter) !== predicted)
      rejectProof("append-expected-total");
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, remaining(), signal);
    const { hwnd, pid } = client.binding;
    if (args.hwnd !== undefined && args.hwnd !== hwnd) rejectProof("append-window");
    const ping = (await client.request("ping", {}, remaining(), signal)).result;
    if (ping.ok !== true || ping.hwnd !== hwnd || ping.pid !== pid || ping.recoveryRequired !== false
      || ping.mutationAcknowledgmentRequired !== false) rejectProof("append-session");
    if (!z.object({ profiledRowAddProtocol: z.literal(1) }).safeParse(ping.capabilities).success) return;
    const read = () => readQtNativeCompleteTable(client, { hwnd, sumLabel: "Summe", sumOccurrence: 1 }, remaining(), signal);
    const heading = z.object({ headingContainerAutomationIdSuffix: z.string().min(1) }).parse(catalog.windows.main);
    const page = () => readPageGuard(client, heading.headingContainerAutomationIdSuffix, remaining, signal);
    const before = await read(), first = requireProfiledTable(before);
    if (before.rows < 1 || before.rows + requestedCount > 1000 || amountCents(before.summary) !== expected)
      rejectProof("append-initial-table");
    const guard = await page();
    let model = before, state = guard, total = expected;
    let foregroundBefore = false, foregroundAfter = false;
    for (const [index, item] of plans.entries()) {
      const binding = requireProfiledTable(model), row = model.rows - 1;
      const budget = remaining();
      if (budget < 200) rejectProof("append-deadline-reserve");
      submitted = true;
      const reply = await client.requestAcknowledged("profiled_row_mutation", {
        kind: "add", expectedRootHwnd: hwnd, expectedPid: pid, objectId: binding.tableId,
        modelId: binding.modelId, tableAid: binding.tableAid, modelFingerprint: binding.modelFingerprint,
        summary: model.summary, windowTitle: state.title, dirty: state.dirty, row, column: 3,
        date: item.date, description: item.description, value: item.value,
      }, budget - Math.min(TABLE_NATIVE_POSTCONDITION_RESERVE_MS, Math.floor(budget / 3)), signal);
      if (reply.result.ok !== true && reply.result.mutationAttempted === false && reply.result.outcomeUnknown !== true) {
        submitted = false;
        refusal = String(reply.result.code ?? "precondition-failed");
        rejectProof("append-precondition");
      }
      confirmed = reply.result.mutationAttempted === true;
      const proof = receipt.parse(reply.result);
      const columns = [1, 2, 3].filter(column => !!item.values[column]);
      if (!reply.receiptAcknowledged || proof.row !== row || !same(Object.keys(proof.cellRids), columns.map(String))
        || new Set(Object.values(proof.cellRids)).size !== columns.length) rejectProof("append-receipt");
      foregroundBefore ||= proof.targetForegroundBefore;
      foregroundAfter ||= proof.targetForegroundAfter;
      const after = await read();
      total += item.cents;
      const actual = checkAppend(model, after, item, total);
      state = await page();
      if (!state.dirty || state.title !== guard.title) rejectProof("append-window-dirty");
      if (state.checker.some(message => !guard.checker.includes(message))) rejectProof("append-checker");
      written.push({ index, modelRow: row, zellen: columns.map(spalte => ({ spalte, rid: proof.cellRids[spalte]!,
        gewuenscht: item.values[spalte]!, ist: String(actual[spalte]!.display), methode: "qt-edit-role", ok: true })) });
      model = after;
    }
    const result = { ...common, ok: true, verified: true, page: args.expectedPage, mutationStarted: true,
      outcomeUnknown: false, reconciliationRequired: false, resultingState: "completed-verified",
      sumBefore: before.summary, sumAfter: model.summary, checkerMessagesBefore: guard.checker,
      checkerMessagesAfter: state.checker, newCheckerMessages: [], ungespeichertVorher: guard.dirty, ungespeichertNachher: state.dirty,
      inputGuard: { physicalInputUsed: false, targetForegroundBefore: foregroundBefore, targetForegroundAfter: foregroundAfter } };
    if (operation === "table_add") return { ...result, zellen: written[0]!.zellen,
      geaenderteSpalten: written[0]!.zellen.map(c => c.spalte), tableBinding: { ...model.binding, row: written[0]!.modelRow } };
    return { ...result, requestedCount, completedCount: written.length, zeilen: written,
      mutationPostProof: { schemaVersion: 1, method: "qt-item-model", outcome: "appended-exact",
        rowsBefore: before.rows, rowsAfter: model.rows, beforeFingerprint: first.modelFingerprint,
        afterFingerprint: model.cursorFocusBinding!.modelFingerprint } };
  } catch (error) {
    const transport = error instanceof QtNativeTransportError ? error : undefined;
    const attempted = written.length > 0 || confirmed
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    const unknown = attempted || submitted || transport?.outcomeUnknown === true;
    return { ...common, ok: false, verified: false, kind: unknown ? "row-outcome-unknown" : refusal ?? transport?.kind ?? "precondition-failed",
      error: unknown ? "Die Zeilenanlage ist nicht vollständig bestätigt. Tabelle vor weiteren Änderungen abgleichen."
        : "Die Voraussetzungen für die Zeilenanlage sind nicht erfüllt.",
      proofCheck: error instanceof CursorProofFailure ? error.proofCheck : transport?.kind ?? "append-contract",
      mutationStarted: attempted ? true : submitted ? null : false, outcomeUnknown: unknown,
      resultingState: unknown ? "unknown" : "unchanged", reconciliationRequired: unknown,
      ...(operation === "table_add_rows" ? { requestedCount, completedCount: written.length, zeilen: written } : {}) };
  }
}
