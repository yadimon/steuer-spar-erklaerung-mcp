import type { WorkerResult } from "./api-contract.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { Args, FieldSpec } from "./qt-native-public-profile.js";
import type { FieldSession } from "./qt-native-public-session.js";
import { executeFieldStep } from "./qt-native-public-step.js";

export type PlannedField = { id: string; args: Args };
export type BoundField = { id: string; spec: FieldSpec };

export function failedField(error: unknown, read?: FieldSession): WorkerResult {
  const known = error instanceof QtNativeTransportError;
  const attempted = read?.actionStarted === true
    || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
  const unknown = attempted || (known && error.outcomeUnknown);
  return { ok: false, verified: false, backend: "qt", physicalInputUsed: false,
    kind: read?.signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
    error: known ? error.message : "Die native Feldbindung konnte nicht bestätigt werden.",
    nativeDurationMs: read?.nativeDurationMs ?? 0, outcomeUnknown: unknown, retryable: false,
    ...(attempted || !unknown ? { mutationStarted: attempted } : {}),
    resultingState: unknown ? "unknown" : "unchanged", reconciliationRequired: unknown, cleanupRequired: unknown };
}

function finalValues(readback: WorkerResult | null, fields: readonly BoundField[], success: boolean) {
  if (!readback?.ok || !readback.onExpectedPage || !Array.isArray(readback.fields)) return false;
  const observed = readback.fields as Record<string, unknown>[];
  return fields.every(({ spec }) => {
    const matches = observed.filter(field => field.fieldId === spec.fieldId);
    const expected = success ? spec.args.expectedAfter : spec.args.expectedBefore;
    return matches.length === 1 && matches[0]?.present === true && matches[0].value === expected;
  });
}

/** One session spans the entire plan, including reverse steps and the final full-page verification. */
export async function executeFieldPlan(fields: readonly BoundField[], read: FieldSession | undefined,
  started: number, startupFailure?: WorkerResult): Promise<WorkerResult> {
  const completed: Array<{ id: string; index: number; status: string; operation: string; result: WorkerResult }> = [];
  const entries: Array<{ id: string; index: number; ok: boolean; result: WorkerResult }> = [];
  const operation = "tracked_set_value";
  let failure: WorkerResult | undefined = startupFailure, lost = !!startupFailure;
  let skippedReason: string | undefined, finalReadback: WorkerResult | null = null;
  if (read) {
    for (const [index, { id, spec }] of fields.entries()) {
      // The child's dispatch evidence must not inherit an earlier child's click.
      // The window, epoch, input and case guards remain plan-wide.
      read.actionStarted = false;
      try {
        const result = await executeFieldStep(read, spec);
        if (!result.ok || !result.verified) {
          failure = result;
          lost = result.outcomeUnknown === true || result.resultingState === "unknown";
          break;
        }
        completed.push({ id, index, operation, status: "completed", result });
      } catch (error) {
        failure = failedField(error, read);
        lost = true;
        break;
      }
    }
    if (failure && lost && completed.length) skippedReason = "failed-action-lost-context";
    if (failure && !lost) {
      for (const { id, index } of [...completed].reverse()) {
        let result: WorkerResult;
        read.actionStarted = false;
        try { result = await executeFieldStep(read, fields[index]!.spec, true); }
        catch (error) { result = failedField(error, read); }
        const ok = result.ok && result.verified === true;
        entries.push({ id, index, ok, result });
        if (!ok) {
          lost = true;
          skippedReason = "rollback-lost-context";
          break;
        }
      }
    }
    // A lost receipt, changed case or a broken transport is not permission
    // to rebind to another session or to report its values as our readback.
    if (!lost) {
      read.actionStarted = false;
      try { finalReadback = (await read.observe(fields[0]!.spec)).state; }
      catch (error) { finalReadback = failedField(error, read); lost = true; }
    }
  }
  const verified = !lost && finalValues(finalReadback, fields, !failure);
  // A rejected initial binding proves no change, even though no page can
  // safely be read back. Preserve the refusal separately from that readback.
  const refused = !completed.length && failure?.mutationStarted === false && failure.outcomeUnknown === false;
  const unknown = !verified && !refused;
  const resultingState = unknown ? "unknown" : !failure ? "completed-verified"
    : completed.length ? "rolled-back-verified" : "unchanged";
  const failedIndex = failure ? completed.length : null;
  const failedAction = failure ? { id: fields[completed.length]!.id, index: completed.length,
    operation, status: "failed", result: failure } : null;
  const skipped = failure ? fields.slice(completed.length + 1).map(({ id }, index) =>
    ({ id, index: index + completed.length + 1, operation, status: "skipped" })) : [];
  const ms = performance.now() - started;
  const startedWrite = completed.some(item => item.result.mutationStarted === true)
    || entries.some(item => item.result.mutationStarted === true) || failure?.mutationStarted === true;
  return { ok: verified && !failure, backend: "qt", schemaVersion: 1, planKind: "fill-fields", stopOnError: true,
    ...(unknown ? { kind: "state-unknown", error: "Feldplan oder Abschlusslesung unklar. Zustand neu lesen." }
      : failure ? { kind: failure.kind, error: failure.error } : {}),
    completed, failedAction, failedIndex, skipped, finalReadback, finalReadbackVerified: verified,
    rollback: { mode: "best-effort", attempted: entries.length > 0, ok: entries.length ? entries.every(e => e.ok) : null,
      entries, ...(skippedReason ? { skippedReason } : {}) },
    resultingState, verified, cleanupRequired: unknown, outcomeUnknown: unknown, retryable: false,
    physicalInputUsed: false, foregroundLeaseUsed: false, nativeDurationMs: read?.nativeDurationMs ?? 0,
    ...(startedWrite ? { mutationStarted: true } : !unknown ? { mutationStarted: false } : {}),
    performance: { workerProcessCount: 0, internalOperationCount: completed.length + Number(!!failure && !!read)
      + entries.length + Number(!!finalReadback), immediateReadbackCount: read?.immediateReadbacks ?? 0,
      fullUiReadbackCount: Number(!!finalReadback), foregroundRaiseCount: 0, sseActionMs: read?.nativeDurationMs ?? 0, planMs: ms } };
}
