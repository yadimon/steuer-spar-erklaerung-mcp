import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import { withCombinedAbortSignal } from "./abort.js";
import type { ExecutionTelemetry } from "./execution-telemetry.js";
import { SSE_DIALOG_BUTTONS } from "./operation-schema-primitives.js";
import type { QtNativeBinding } from "./qt-native-binding.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { verifiedUiaReader, type QtNativePackage } from "./qt-native-package.js";

const count = z.number().int().nonnegative();
const stats = z.object({
  n: count.positive(), err: z.literal(0), cyc: count, cycleRid: z.string(), cycleName: z.literal(""),
  truncated: z.literal(false), valErr: z.literal(0), scrollErr: count,
}).strict();
const sample = z.array(z.object({ type: z.string(), aid: z.string() }).strict()).max(5);
const timing = z.object({ count: count.positive(), ms: count, runs: z.array(count).min(1).max(10), stats }).strict();
const comparison = z.object({
  equivalent: z.boolean(), legacy: timing,
  bulk: timing.extend({ stats: stats.extend({ source: z.literal("cache"), snapshotMs: count, fallbackReason: z.literal(""), depthLimited: z.boolean() }) }),
  canaryAfter: z.object({ ok: z.boolean(), ms: count, msg: z.literal("") }).strict(),
  runtimeIdChurnCount: count, missingCount: count, extraCount: count, metadataMismatchCount: count, valueMismatchCount: count,
  samples: z.object({ missing: sample, extra: sample, metadata: sample, values: sample }).strict(), privateValuesReturned: z.literal(false),
}).strict();
export const folderDescriptor = z.object({
  fingerprint: z.string().regex(/^[A-F0-9]{64}$/u),
  buttons: z.array(z.object({ name: z.enum(SSE_DIALOG_BUTTONS), enabled: z.boolean(), rid: z.string().nullable(),
    type: z.enum(["Button", "Pane"]), source: z.literal("uia"), path: z.null() }).strict()).min(1).max(1200),
  texts: z.array(z.string()).max(1200),
}).strict();
const invoke = promisify(execFile);
export type NativeUiaReader = (binding: Readonly<QtNativeBinding>, folder: number, repetitions: number,
  budget: number, signal?: AbortSignal) => Promise<unknown>;

const controllerRefusal = z.object({ controllerError: z.enum([
  "session-controller-busy", "controller-lock-abandoned", "controller-lock-unavailable",
  "controller-lock-thread-changed", "controller-lock-release-failed", "controller-lock-dispose-failed",
]) }).strict();

/** Match the worker's zero-wait refusal contract for both UIA operations. */
export function uiaControllerFailure(raw: unknown): WorkerResult | undefined {
  if (!raw || typeof raw !== "object" || !Object.hasOwn(raw, "controllerError")) return;
  const refusal = controllerRefusal.safeParse(raw);
  if (!refusal.success) throw new QtNativeTransportError("Invalid UIA controller evidence.", "worker-isolation-lost", true);
  const reason = refusal.data.controllerError;
  const common = { ok: false, backend: "win32-uia", reason, mutationStarted: false, physicalInputUsed: false, foregroundLeaseUsed: false };
  if (reason === "session-controller-busy") return { ...common, kind: "busy", error: "Another controller owns the session.",
    retryable: true, waited: false, resultingState: "unchanged", cleanupRequired: false };
  return { ...common, kind: "worker-isolation-lost", error: "UIA controller isolation lost.",
    retryable: false, resultingState: "unknown", cleanupRequired: true };
}

export function createUiaReader(pkg: QtNativePackage, stop: AbortSignal, telemetry?: ExecutionTelemetry): NativeUiaReader {
  return (binding, folder, repetitions, budget, signal) => {
    const run = async () => {
      const start = performance.now();
      const { pid, hwnd, creationTime } = binding;
      const path = verifiedUiaReader(pkg);
      const timeout = Math.floor(budget - (performance.now() - start));
      if (timeout < 1) throw new QtNativeTransportError("UIA read deadline exceeded.", "timeout");
      try {
        const { stdout } = await withCombinedAbortSignal([stop, signal], combined => invoke(path,
          [String(pid), String(hwnd), String(folder), String(repetitions), SSE_DIALOG_BUTTONS.join("|"), creationTime],
          { windowsHide: true, signal: combined, timeout, encoding: "utf8", maxBuffer: 1024 * 1024 }));
        return z.object({ pid: z.literal(pid), hwnd: z.literal(hwnd), folder: z.literal(folder), result: z.unknown() })
          .strict().parse(JSON.parse(stdout)).result;
      } catch {
        throw new QtNativeTransportError("UI Automation returned no verified read.",
          signal?.aborted || stop.aborted ? "aborted" : performance.now() - start >= budget ? "timeout" : "native-contract");
      }
    };
    return telemetry?.enabled ? telemetry.runWin32(run) : run();
  };
}

export async function compareUiaSnapshots(args: Readonly<Record<string, unknown>>, deps: QtNativeExecutorDependencies,
  budget: number, signal?: AbortSignal): Promise<WorkerResult | undefined> {
  // Only the managed provider proves uniqueness for an implicit target.
  if (!deps.nativeUia || (args.hwnd === undefined && (deps.qtNativeClient || !deps.qtNativeClientFor))) return;
  const start = performance.now();
  const client = deps.qtNativeClient ?? await deps.qtNativeClientFor!(args, budget, signal);
  const { hwnd } = client.binding;
  if (client.binding.desktop) return;
  const reps = Number(args.repetitions ?? 3);
  if (args.hwnd !== undefined && hwnd !== args.hwnd) throw new QtNativeTransportError("Wrong snapshot window.", "stale-window");
  const raw = await deps.nativeUia(client.binding, 0, reps, budget - (performance.now() - start), signal);
  const refusal = uiaControllerFailure(raw);
  if (refusal) return refusal;
  const parsed = comparison.safeParse(raw);
  if (!parsed.success) throw new QtNativeTransportError("Invalid snapshot evidence.", "native-contract");
  const data = parsed.data;
  if ([data.legacy, data.bulk].some(s => s.runs.length !== reps || s.stats.n !== s.count)
    || !data.legacy.runs.some((ms, i) => ms === data.legacy.ms && data.bulk.runs[i] === data.bulk.ms)
    || data.canaryAfter.ok !== (data.canaryAfter.ms <= 1500)
    || data.equivalent !== (data.missingCount + data.extraCount + data.metadataMismatchCount + data.valueMismatchCount === 0)
    || (data.equivalent && data.bulk.count !== data.legacy.count))
    throw new QtNativeTransportError("Inconsistent snapshot evidence.", "native-contract");
  return { ok: true, hwnd, ...data, backend: "win32-uia", nativeDurationMs: performance.now() - start, physicalInputUsed: false };
}
