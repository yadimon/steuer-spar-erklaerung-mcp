import type { WorkerResult } from "./api-contract.js";
import { QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { diagnosticDestination, publishDiagnostic } from "./qt-native-diagnostic-file.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";

const fail = (kind: string, message: string) => new QtNativeTransportError(message, kind);
const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const end = Buffer.from("0000000049454e44ae426082", "hex");

/** The GUI thread never sees a filename. Only publish the confirmed bytes after
 * rechecking the bound PID and HWND, dimensions, format and byte limit. */
export async function tryQtNativeScreenshot(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number, signal?: AbortSignal,
): Promise<WorkerResult | undefined> {
  const started = performance.now();
  const remaining = () => {
    const ms = Math.floor(budget - (performance.now() - started));
    if (ms < 1 || signal?.aborted) throw fail(signal?.aborted ? "aborted" : "timeout", "Zeitbudget für das Kontrollbild erschöpft.");
    return ms;
  };
  let client: QtNativeClient | undefined;
  try {
    const output = await diagnosticDestination(args, ".png");
    if (!output) return;
    client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, remaining(), signal);
    const { pid, hwnd } = client.binding;
    if (args.hwnd !== undefined && hwnd !== args.hwnd) throw fail("stale-window", "Das gebundene Fenster stimmt nicht überein.");
    const { result, durationMs } = await client.request("window_png", { expectedRootHwnd: hwnd, expectedPid: pid }, remaining(), signal);
    if (!result.ok && result.code === "UNSUPPORTED_OPERATION" && result.mutationAttempted === false) return;
    if (!result.ok) throw fail("capture-failed", "Das gebundene Fenster konnte nicht aufgenommen werden.");
    const { image, w, h } = result;
    if (result.screenshotProtocol !== 1 || result.controllerBound !== true || result.mutationAttempted !== false
      || result.hwnd !== hwnd || result.pid !== pid || typeof w !== "number" || typeof h !== "number"
      || !(w > 0 && h > 0 && w <= 16384 && h <= 16384 && w * h <= 16777216)
      || typeof image !== "string" || image.length > 16 * 1024 * 1024)
      throw fail("native-contract", "Unvollständige Fensterbindung oder Bildabmessungen.");
    const bytes = Buffer.from(image, "base64");
    if (bytes.length < 45 || bytes.length > 11 * 1024 * 1024 || bytes.toString("base64") !== image
      || !bytes.subarray(0, png.length).equals(png) || !bytes.subarray(-end.length).equals(end)
      || bytes.readUInt32BE(16) !== w || bytes.readUInt32BE(20) !== h)
      throw fail("native-contract", "Die Aufnahme passt nicht zum angekündigten PNG.");
    remaining();
    await publishDiagnostic(output, bytes, remaining);
    return { ok: true, backend: "qt", nativeDurationMs: durationMs, hwnd,
      shot: { ok: true, path: output.path, w, h }, ...(args.includeImage === true ? { imageBase64: image } : {}) };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    // Explicit secondary/dialog HWNDs are outside the main-window binding.
    if (!client && args.hwnd !== undefined && known && error.kind === "no-window" && !error.outcomeUnknown) return;
    return { ok: false, backend: "qt", kind: known ? error.kind : "capture-failed",
      error: known ? error.message : "Das Kontrollbild konnte nicht sicher erstellt werden.",
      outcomeUnknown: known && error.outcomeUnknown, retryable: false };
  }
}
