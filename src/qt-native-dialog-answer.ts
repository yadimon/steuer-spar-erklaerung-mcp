import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { tryQtNativeWarning } from "./qt-native-warning.js";
import { tryQtNativeCsvExportAnswer } from "./qt-native-csv-export-answer.js";
import { tryQtNativeCsvExportDialogList } from "./qt-native-csv-export-list.js";

/** Recovery, update, case-bound and affirmative answers keep the existing
 * worker policies. A dual-bound passive warning and the fingerprint-bound
 * CSV export dialogs can enter. */
export async function tryQtNativeDialogAnswer(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  if (args.button !== "Jetzt ignorieren") return tryQtNativeCsvExportAnswer(args, dependencies, budget, signal, profile);
  if (profile.status !== "supported" || profile.operationAccess !== "full" || profile.id !== "2025"
    || args.button !== "Jetzt ignorieren" || !Number.isSafeInteger(args.hwnd)
    || Object.keys(args).some(key => !["hwnd", "fingerprint", "bodyFingerprint", "button", "waitMs"].includes(key))
    || ![args.fingerprint, args.bodyFingerprint].every(value => typeof value === "string" && /^[a-f0-9]{64}$/iu.test(value))
    || (args.waitMs !== undefined && (!Number.isInteger(args.waitMs) || Number(args.waitMs) < 200 || Number(args.waitMs) > 10000))) return undefined;
  return tryQtNativeWarning(args, dependencies, budget, signal, profile, "answer");
}

export async function tryQtNativeDialogList(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  if (Object.keys(args).some(key => key !== "pid")) return undefined;
  const start = performance.now();
  const warning = await tryQtNativeWarning(args, dependencies, budget, signal, profile, "list");
  if (warning) return warning;
  const left = Math.floor(budget - (performance.now() - start));
  if (left < 1 || signal?.aborted) return undefined;
  return tryQtNativeCsvExportDialogList(args, dependencies, left, signal, profile);
}
