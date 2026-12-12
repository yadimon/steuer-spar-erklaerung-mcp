import type { WorkerResult } from "./api-contract.js";
import { executeNativeProduct, type NativeProductOptions } from "./native-product.js";
import type { QtNativeSession } from "./qt-native-broker.js";

/** Only look at retained sessions. A cold product check must neither attach
 * to SSE nor mistake a UIA name read for an acknowledged Qt mutation. */
export async function inspectNativeProduct(sessions: ReadonlyMap<number, QtNativeSession>,
  options: NativeProductOptions): Promise<WorkerResult | undefined> {
  const { operation, signal } = options;
  if (!sessions.size || (operation !== "health" && operation !== "window_restore")) return executeNativeProduct(options);
  const started = performance.now();
  const left = () => Math.floor(options.timeoutMs - (performance.now() - started));
  const unknown = (): WorkerResult => ({ ok: false, kind: signal?.aborted ? "aborted" : "native-binding", backend: "qt",
    error: "Die vorhandene Qt-Sitzung ist nicht verlässlich gebunden. Vor Änderungen zuerst den Zustand prüfen.",
    mutationAttempted: false, retryable: false, reconciliationRequired: true });
  for (const [hwnd, session] of sessions) {
    if (operation === "window_restore" && options.args.hwnd !== hwnd) continue;
    if (signal?.aborted || left() < 1) return unknown();
    const { client } = session;
    try {
      const { result } = await client.request("ping", {}, left(), signal);
      if (result.ok !== true || result.guiThread !== true || result.bridgeProtocol !== 1 || result.pid !== client.binding.pid
        || result.hwnd !== hwnd || result.creationTime !== client.binding.creationTime || sessions.get(hwnd) !== session
        || typeof result.recoveryRequired !== "boolean" || typeof result.mutationAcknowledgmentRequired !== "boolean") return unknown();
      if (result.recoveryRequired || result.mutationAcknowledgmentRequired) return {
        ...unknown(), kind: "native-recovery", recoveryRequired: result.recoveryRequired,
        mutationAcknowledgmentRequired: result.mutationAcknowledgmentRequired,
        error: "Eine frühere Qt-Aktion ist nicht abschließend bestätigt. Zustand prüfen und die Aktion nicht wiederholen.",
      };
    } catch { return unknown(); }
  }
  if (signal?.aborted || left() < 1) return unknown();
  return executeNativeProduct({ ...options, timeoutMs: left() });
}
