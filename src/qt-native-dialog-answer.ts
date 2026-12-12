import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { tryQtNativeWarning } from "./qt-native-warning.js";

/** Recovery, export, update, case-bound and affirmative answers keep the
 * existing worker policies. Only a dual-bound passive warning can enter. */
export async function tryQtNativeDialogAnswer(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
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
  return tryQtNativeWarning(args, dependencies, budget, signal, profile, "list");
}
