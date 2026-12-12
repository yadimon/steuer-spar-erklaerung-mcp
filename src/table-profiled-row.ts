import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import type { PageObjectsCatalog } from "./product-profiles.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { qtNativePageCheckerMessages } from "./qt-native-page.js";
import { qtNativeContentBounds } from "./qt-native-pages.js";
import { containerDescendants, dirtyState } from "./qt-native-projections.js";
import { amountCents, equalValue } from "./qt-native-receipt-update-values.js";
import { readQtNativeSnapshot } from "./qt-native-snapshot.js";
import { findQtNativeTableTargets, readQtNativeCompleteTable, readQtNativeTargetIdentity } from "./qt-native-tables.js";
import { CursorProofFailure, rejectProof, type CompleteModel } from "./table-cursor-proofs.js";
import { TABLE_NATIVE_POSTCONDITION_RESERVE_MS } from "./table-write-budget.js";

const page = "Beiträge, Gebühren und Abgaben";
const headers = ["Nr.", "Datum", "Bezeichnung", "Betrag", "N", "%", "Netto"];
const policy = z.object({ heading: z.literal(page), controlType: z.literal("DataItem"), valueKind: z.literal("currency"),
  automationIdSuffix: z.literal(".Bankgebuehren.Tab"), columnHeader: z.literal("Betrag"),
  requiredSumChecks: z.tuple([z.object({ label: z.literal("Summe"), occurrence: z.literal(1) })]) });
const nativeResult = z.object({ ok: z.literal(true), controllerBound: z.literal(true), mutationAttempted: z.boolean(),
  physicalInputUsed: z.literal(false), row: z.number().int().nonnegative(), column: z.number().int().nonnegative(),
  targetForegroundBefore: z.boolean(), targetForegroundAfter: z.boolean(), targetRid: z.string().min(1), fieldRid: z.string().min(1) });
type RowOperation = "table_update" | "table_delete";
type RowEdit = { column: 2 | 3; value: string };
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

function singleEdit(values: unknown): RowEdit | undefined {
  if (!Array.isArray(values) || values.length > headers.length || values.filter(value => value !== null).length !== 1) return;
  const description: unknown = values[2], amount: unknown = values[3];
  if (typeof description === "string" && /^[^\u0000-\u001f\u007f]{1,160}$/u.test(description)) return { column: 2, value: description };
  if (typeof amount !== "string" || amount.length > 18) return;
  const cents = amountCents(amount);
  if (cents === null || cents <= -1_000_000_000_000n || cents >= 1_000_000_000_000n) return;
  const magnitude = cents < 0n ? -cents : cents;
  return { column: 3, value: `${cents < 0n ? "-" : ""}${magnitude / 100n},${String(magnitude % 100n).padStart(2, "0")}` };
}

export async function readPageGuard(client: QtNativeClient, headingSuffix: string, remaining: () => number, signal?: AbortSignal) {
  const snapshot = await readQtNativeSnapshot(client, { hwnd: client.binding.hwnd, maxNodes: 5000, withValues: false },
    remaining(), signal, { rowGuard: true });
  const headings = containerDescendants(snapshot.nodes, headingSuffix, "Text").filter(node => node.w > 0 && node.h > 0 && node.name);
  const dirty = dirtyState(snapshot.nodes);
  if (snapshot.stats.truncated || !snapshot.windowEnabled || snapshot.modalBlocked || headings.length !== 1
    || headings[0]!.name !== page || dirty === null || !snapshot.root?.name) return rejectProof("profiled-row-page-state");
  return { dirty, title: snapshot.root.name, foreground: snapshot.foreground,
    checker: qtNativePageCheckerMessages(snapshot.nodes, qtNativeContentBounds(snapshot.nodes, snapshot.windowRect)) };
}

export function isProfiledTable(args: Record<string, unknown>, catalog?: PageObjectsCatalog) {
  return args.expectedPage === page && args.sumLabel === "Summe" && (args.sumOccurrence ?? 1) === 1
    && args.comboExpectedBefore === undefined && !!catalog
    && Object.values(catalog.focuslessCommits ?? {}).some(entry => policy.safeParse(entry).success);
}

export function requireProfiledTable(before: CompleteModel) {
  const binding = before.cursorFocusBinding;
  if (!binding || binding.tableName !== "/.Bankgebuehren.Tab" || !binding.tableAid.endsWith("/.Bankgebuehren.Tab")
    || before.table.class !== "DialogUITable" || before.table.modelClass !== "DialogUITableModel" || before.table.rows !== before.rows
    || !same(before.headers, headers) || before.hiddenColumns.length || before.hiddenRows.length || !before.windowEnabled || before.modalBlocked)
    return rejectProof("profiled-row-table");
  return binding;
}

function checkModel(before: CompleteModel, after: CompleteModel, row: number, edit?: RowEdit) {
  const binding = before.cursorFocusBinding, fresh = after.cursorFocusBinding;
  if (!binding || !fresh || binding.tableId !== fresh.tableId || binding.modelId !== fresh.modelId
    || binding.tableAid !== fresh.tableAid || before.tableCount !== after.tableCount || !after.windowEnabled || after.modalBlocked
    || after.table.rows !== after.rows || before.table.modelClass !== after.table.modelClass
    || !same(before.headers, after.headers) || !same(before.hiddenColumns, after.hiddenColumns)
    || !same(before.hiddenRows, after.hiddenRows) || after.rows !== before.rows - (edit ? 0 : 1)) {
    rejectProof("profiled-row-model-structure");
  }
  for (let i = 0; i < after.rows; i++) {
    const oldIndex = !edit && i >= row ? i + 1 : i;
    const prior = before.values[oldIndex]!, actual = after.values[i]!;
    for (let column = 0; column < headers.length; column++) {
      const was = prior[column]!, now = actual[column]!;
      if (edit?.column === 3 && i === row && (column === 3 || column === 6)) {
        if (typeof now.display !== "string" || typeof now.edit !== "string" || was.flags !== now.flags || was.checkState !== now.checkState
          || amountCents(now.display) !== amountCents(edit.value) || amountCents(now.edit) !== amountCents(edit.value)) rejectProof("profiled-row-amount-readback");
      } else if (edit?.column === 2 && i === row && column === 2) {
        if (now.display !== edit.value || now.edit !== edit.value || was.flags !== now.flags || was.checkState !== now.checkState)
          rejectProof("profiled-row-description-readback");
      } else if (!same(was, now)) rejectProof("profiled-row-untouched-cell");
    }
  }
}

/** Handle supported single-field corrections and deletes. Never replay a dispatched write. */
export async function tryProfiledRowMutation(operation: RowOperation, args: Record<string, unknown>, catalog: PageObjectsCatalog | undefined,
  dependencies: QtNativeExecutorDependencies, remaining: () => number, signal?: AbortSignal): Promise<WorkerResult | undefined> {
  if (!catalog || !isProfiledTable(args, catalog)) return;
  const edit = operation === "table_update" ? singleEdit(args.werte) : undefined;
  if (operation === "table_update" && !edit) return;
  let submitted = false, refusal: { kind: string; error: string } | undefined;
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args.hwnd === undefined ? {} : { hwnd: args.hwnd }, remaining(), signal);
    const ping = (await client.request("ping", {}, remaining(), signal)).result;
    if (ping.ok !== true || ping.pid !== client.binding.pid || ping.hwnd !== client.binding.hwnd
      || ping.recoveryRequired !== false || ping.mutationAcknowledgmentRequired !== false) rejectProof("profiled-row-native-session");
    if (z.object({ profiledRowMutationProtocol: z.literal(1) }).safeParse(ping.capabilities).success === false) return;
    const nativeArgs = { hwnd: client.binding.hwnd, sumLabel: args.sumLabel, sumOccurrence: 1 };
    const before = await readQtNativeCompleteTable(client, nativeArgs, remaining(), signal);
    const binding = requireProfiledTable(before);
    const start = amountCents(before.summary), end = amountCents(args.expectedAfter);
    if (start === null || start !== amountCents(args.expectedBefore) || end === null) return rejectProof("profiled-row-summary-before");
    const candidates = findQtNativeTableTargets(before, String(args.text));
    let target = candidates.length === 1 ? candidates[0] : undefined;
    if (!target && candidates.length > 1 && typeof args.targetRid === "string")
      target = await readQtNativeTargetIdentity(client, before, String(args.text), args.targetRid, remaining(), signal);
    if (!target || target.row === before.rows - 1) return rejectProof("profiled-row-unique-target");
    const { row, column } = target;
    const cells = before.values[row]!, net = amountCents(cells[6]!.display);
    if (candidates.length > 1 && before.values.some((other, index) => index !== row
      && other.every((cell, index) => cell.display === cells[index]!.display && cell.checkState === cells[index]!.checkState)))
      return rejectProof("profiled-row-ambiguous-row");
    if (net === null) return rejectProof("profiled-row-net-format");
    // This profile gives the net total. Only an untaxed, gross-equals-net
    // amount can be predicted directly without reproducing product tax logic.
    if (edit?.column === 3 && (cells[4]!.checkState !== 0 || amountCents(cells[5]!.display) !== 0n
      || amountCents(cells[3]!.display) !== net)) return;
    const contribution = !edit ? 0n : edit.column === 3 ? amountCents(edit.value)! : net;
    if (start - net + contribution !== end) rejectProof("profiled-row-expected-net-total");
    const noChange = !!edit && [cells[edit.column]!.display, cells[edit.column]!.edit].every(value =>
      equalValue(edit.column === 3 ? "amount" : "title", value, edit.value));
    const oldEdit = edit ? singleEdit(Array.from({ length: edit.column + 1 }, (_, index) =>
      index === edit.column ? cells[index]!.edit : null)) : undefined;
    if (edit && !noChange && (!oldEdit || cells[edit.column]!.edit !== cells[edit.column]!.display)) return;
    const headingSuffix = z.object({ headingContainerAutomationIdSuffix: z.string().min(1) }).parse(catalog.windows.main).headingContainerAutomationIdSuffix;
    const guard = await readPageGuard(client, headingSuffix, remaining, signal);
    const budget = remaining();
    if (budget < 200) rejectProof("profiled-row-deadline-reserve");
    submitted = true;
    const request = { kind: !edit ? "delete" : edit.column === 2 ? "description" : "amount",
      expectedRootHwnd: client.binding.hwnd, expectedPid: client.binding.pid, objectId: binding.tableId,
      modelId: binding.modelId, modelFingerprint: binding.modelFingerprint, tableAid: binding.tableAid, summary: before.summary,
      windowTitle: guard.title, dirty: guard.dirty, row, column, text: args.text,
      ...(args.targetRid !== undefined ? { targetRid: args.targetRid } : {}), ...(edit ? { value: edit.value } : {}),
      ...(noChange ? { verifyOnly: true } : {}) };
    const reserve = Math.min(TABLE_NATIVE_POSTCONDITION_RESERVE_MS, Math.floor(budget / 3));
    const reply = await client.requestAcknowledged("profiled_row_mutation", request, budget - reserve, signal);
    if (reply.result.ok !== true && reply.result.mutationAttempted === false && reply.result.outcomeUnknown !== true) {
      submitted = false;
      refusal = { kind: String(reply.result.code ?? "precondition-failed"), error: String(reply.result.error ?? "The table has changed.") };
      return rejectProof(String(reply.result.code ?? "profiled-row-precondition"));
    }
    const proof = nativeResult.parse(reply.result);
    if (proof.mutationAttempted === noChange || reply.receiptAcknowledged !== proof.mutationAttempted || proof.row !== row || proof.column !== column
      || (args.targetRid !== undefined && proof.targetRid !== args.targetRid)) rejectProof("profiled-row-dispatch-receipt");
    // SSE queues its own delete after the slot returns. Poll only while the
    // complete pre-image is still present. A different change is interference.
    let after = await readQtNativeCompleteTable(client, nativeArgs, remaining(), signal);
    if (operation === "table_delete") {
      for (const wait of [15, 30, 55, 90, 150, 250, 400, 600, 800]) {
        if (after.rows !== before.rows || after.cursorFocusBinding?.modelFingerprint !== binding.modelFingerprint
          || after.cursorFocusBinding?.modelId !== binding.modelId || after.summary !== before.summary) break;
        if (remaining() <= wait) break;
        await delay(wait, undefined, { signal });
        after = await readQtNativeCompleteTable(client, nativeArgs, remaining(), signal);
      }
    }
    checkModel(before, after, row, edit);
    if (amountCents(after.summary) !== end) rejectProof("profiled-row-summary-after");
    const final = await readPageGuard(client, headingSuffix, remaining, signal);
    if (final.title !== guard.title || final.dirty !== (noChange ? guard.dirty : true)) rejectProof("profiled-row-window-dirty");
    const newMessages = final.checker.filter(message => !guard.checker.includes(message));
    if (newMessages.length) {
      // Compensate only a known, exact edit on a still-background case. The
      // inverse compares the complete post-image and the exact edited cell.
      if (!oldEdit || !edit || noChange || guard.foreground !== false || final.foreground !== false
        || proof.targetForegroundBefore || proof.targetForegroundAfter) return rejectProof("profiled-row-checker");
      const inverse = await client.requestAcknowledged("profiled_row_mutation", { ...request, modelFingerprint: after.cursorFocusBinding!.modelFingerprint,
        summary: after.summary, dirty: final.dirty, column: edit.column, text: after.values[row]![edit.column]!.display,
        targetRid: proof.fieldRid, value: oldEdit.value, requireBackground: true }, remaining(), signal);
      const restored = nativeResult.parse(inverse.result);
      if (!inverse.receiptAcknowledged || !restored.mutationAttempted || restored.row !== row || restored.column !== edit.column
        || restored.targetRid !== proof.fieldRid || restored.fieldRid !== proof.fieldRid) rejectProof("profiled-row-rollback-receipt");
      const reread = await readQtNativeCompleteTable(client, nativeArgs, remaining(), signal);
      const state = await readPageGuard(client, headingSuffix, remaining, signal);
      if (reread.cursorFocusBinding?.modelFingerprint !== binding.modelFingerprint || reread.cursorFocusBinding.modelId !== binding.modelId
        || reread.cursorFocusBinding.tableId !== binding.tableId || reread.summary !== before.summary || !same(reread.values, before.values)
        || state.title !== guard.title || !same(state.checker, guard.checker)) rejectProof("profiled-row-rollback-readback");
      return { ok: false, kind: "checker-regression", backend: "qt", verified: false, error: "The edit produced a new checker message. The original values were restored.",
        mutationStarted: true, outcomeUnknown: false, retryable: false, physicalInputUsed: false, foregroundLeaseUsed: false,
        resultingState: "values-restored", rolledBack: true,
        rollback: { versucht: true, erfolgreich: true, summe: reread.summary, dirtyStateUnchanged: state.dirty === guard.dirty },
        ungespeichertVorher: guard.dirty, ungespeichertNachher: state.dirty, newCheckerMessages: newMessages };
    }
    const common = { ok: true, backend: "qt", verified: true, page, expectedPage: page, physicalInputUsed: false,
      foregroundLeaseUsed: false, mutationStarted: proof.mutationAttempted, outcomeUnknown: false, reconciliationRequired: false, retryable: false,
      inputGuard: { physicalInputUsed: false, targetForegroundBefore: proof.targetForegroundBefore, targetForegroundAfter: proof.targetForegroundAfter },
      nativeTargetRowVerified: true, nativeUntouchedRowsVerified: true, cursorSteps: 0,
      ungespeichertVorher: guard.dirty, ungespeichertNachher: final.dirty,
      tableBinding: { ...after.binding, targetRid: proof.targetRid, row, column } };
    return !edit ? { ...common, geloescht: true, nochVorhanden: false, target: args.text, before: before.summary,
      after: after.summary, expectedBefore: args.expectedBefore, expectedAfter: args.expectedAfter, sumLabel: args.sumLabel } : {
      ...common, ziel: args.text, summeVorher: before.summary, summeNachher: after.summary, geaenderteSpalten: noChange ? [] : [edit.column],
      zellen: [{ spalte: edit.column, rid: proof.fieldRid, vorher: cells[edit.column]!.display, gewuenscht: (args.werte as string[])[edit.column],
        ist: after.values[row]![edit.column]!.display, methode: noChange ? "unchanged" : "qt-edit-role", ok: true }],
      versteckterDesktop: !!client.binding.desktop && client.binding.desktop.toLowerCase() !== "default",
      checkerMessagesBefore: guard.checker, checkerMessagesAfter: final.checker, newCheckerMessages: [] };
  } catch (error) {
    const transport = error instanceof QtNativeTransportError ? error : undefined;
    const unknown = submitted || transport?.outcomeUnknown === true;
    return { ok: false, backend: "qt", verified: false,
      kind: submitted ? "row-outcome-unknown" : refusal?.kind ?? transport?.kind ?? "precondition-failed",
      error: refusal?.error ?? transport?.message ?? "The profiled row transaction could not verify its preconditions or its result.",
      proofCheck: error instanceof CursorProofFailure ? error.proofCheck : transport?.kind ?? "profiled-row-contract",
      physicalInputUsed: false, foregroundLeaseUsed: false, retryable: false, mutationStarted: submitted ? null : false,
      outcomeUnknown: unknown, resultingState: unknown ? "unknown" : "unchanged", reconciliationRequired: unknown,
      ...(operation === "table_delete" && unknown ? { geloescht: null, nochVorhanden: null } : {}) };
  }
}
