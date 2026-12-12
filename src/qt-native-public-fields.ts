import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { executeFieldPlan, failedField, type BoundField, type PlannedField } from "./qt-native-public-bulk.js";
import { publicFieldProfile, validFieldInput, type Args, type FieldOperation, type FieldSpec } from "./qt-native-public-profile.js";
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
  // The worker defaults result comparison on for visible desks, off for private ones.
  if (spec.type === "Edit" && !client.binding.desktop && spec.args.trackResults !== false) return;
  return new FieldSession(client, profile, budget - (performance.now() - started), signal);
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
    return { ...await executeFieldStep(read, spec), nativeDurationMs: read.nativeDurationMs };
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
  return executeFieldPlan(fields, read, started);
}
