import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { executeFieldPlan, failedField, type BoundField, type PlannedField } from "./qt-native-public-bulk.js";
import { publicFieldProfile, validFieldInput, type Args, type FieldOperation, type FieldSpec } from "./qt-native-public-profile.js";
import { TIPS_TITLE, WERTE_INFO_TITLE } from "./qt-native-projections.js";
import { ResultTracking } from "./qt-native-public-results.js";
import { FieldSession } from "./qt-native-public-session.js";
import { executeFieldStep } from "./qt-native-public-step.js";

const invalidInput = () => ({ ok: false, kind: "bad-args", backend: "qt", verified: false,
  error: "Dieses Textfeld erfordert einzeilige Werte ohne Steuerzeichen mit höchstens 2048 UTF-16-Einheiten.",
  mutationStarted: false, physicalInputUsed: false, resultingState: "unchanged", outcomeUnknown: false });

async function openSession(spec: FieldSpec, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile) {
  const started = performance.now();
  const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor?.(spec.args, budget, signal);
  if (!client) return;
  const session = new FieldSession(client, profile, budget - (performance.now() - started), signal);
  // Like the worker: result comparison is on for visible desks and off for private ones unless the caller decides.
  if (spec.type !== "Edit" || (spec.args.trackResults ?? !client.binding.desktop) !== true) return session;
  // The worker checks binding, page and preconditions before it opens the comparison. A failed
  // precondition opens nothing; the step then reports it. Another tool window keeps the worker path.
  const before = await session.observe(spec);
  const { owned } = await session.windows();
  if (owned.some(window => window.title !== TIPS_TITLE && window.title !== WERTE_INFO_TITLE)) return;
  if (before.value !== spec.args.expectedBefore
    || (spec.args.expectedEpoch !== undefined && before.state?.epoch !== spec.args.expectedEpoch)) return session;
  session.tracking = await ResultTracking.start(session);
  session.acceptWindowChange();
  return session;
}

/** A window opened for the comparison is closed after the step or plan, as the worker does per field. */
async function closeTracking(read: FieldSession, result: WorkerResult): Promise<WorkerResult> {
  if (!read.tracking) return result;
  const { closed: ergebnisFensterGeschlossen, outcomeUnknown } = await read.tracking.close();
  const completed = Array.isArray(result.completed) ? (result.completed as Array<Record<string, unknown>>)
    .map(item => ({ ...item, result: { ...(item.result as WorkerResult), ergebnisFensterGeschlossen } })) : undefined;
  // A close that may have changed windows needs inspection; the field values themselves stay proven.
  return { ...result, ergebnisFensterGeschlossen, ...(outcomeUnknown ? { cleanupRequired: true } : {}),
    ...(completed ? { completed } : {}) };
}

/** An unsupported variant may decline before the first dispatch. All Qt outcomes are terminal. */
export async function tryQtNativeField(operation: FieldOperation, args: Args, dependencies: QtNativeExecutorDependencies,
  budget: number, signal: AbortSignal | undefined, profile: ProductProfile): Promise<WorkerResult | undefined> {
  const spec = publicFieldProfile(operation, args, profile);
  if (!spec) return;
  if (!validFieldInput(spec)) return invalidInput();
  let read: FieldSession | undefined;
  try {
    read = await openSession(spec, dependencies, budget, signal, profile);
    if (!read) return;
    const result = await executeFieldStep(read, spec).catch((error: unknown) => failedField(error, read));
    return { ...await closeTracking(read, result), nativeDurationMs: read.nativeDurationMs };
  } catch (error) { return failedField(error, read); }
}

/** Receive only the already validated and resource-bound children of executeFillFieldsPlan. */
export async function tryQtNativeFillFields(actions: readonly PlannedField[], dependencies: QtNativeExecutorDependencies,
  budget: number, signal: AbortSignal | undefined, profile: ProductProfile): Promise<WorkerResult | undefined> {
  const started = performance.now();
  const first = actions[0]?.args;
  if (!first || actions.length > 20 || typeof first.pageId !== "string") return;
  const fields: BoundField[] = [];
  for (const { id, args } of actions) {
    const spec = publicFieldProfile("tracked_set_value", args, profile);
    if (!spec || ["pageId", "hwnd", "pid", "expectedCasePath", "expectedCaseHash", "trackResults"].some(key => args[key] !== first[key])
      || fields.some(field => field.id === id || field.spec.fieldId === spec.fieldId)) return;
    fields.push({ id, spec });
  }
  const invalid = fields.findIndex(({ spec }) => !validFieldInput(spec));
  if (invalid >= 0) {
    const records = fields.map(({ id }, index) => ({ id, index, operation: "tracked_set_value", status: "skipped" }));
    return { ...invalidInput(), schemaVersion: 1, planKind: "fill-fields", stopOnError: true, completed: [],
      failedIndex: invalid, failedAction: { ...records[invalid], status: "failed", result: invalidInput() },
      skipped: records.filter(record => record.index !== invalid), finalReadback: null, finalReadbackVerified: false,
      rollback: { mode: "best-effort", attempted: false, ok: null, entries: [] }, cleanupRequired: false,
      performance: { workerProcessCount: 0, internalOperationCount: 0, immediateReadbackCount: 0, fullUiReadbackCount: 0,
        foregroundRaiseCount: 0, sseActionMs: 0, planMs: performance.now() - started } };
  }
  let read: FieldSession | undefined;
  try { read = await openSession(fields[0]!.spec, dependencies, budget, signal, profile); }
  catch (error) { return executeFieldPlan(fields, undefined, started, failedField(error)); }
  if (!read) return;
  return closeTracking(read, await executeFieldPlan(fields, read, started));
}
