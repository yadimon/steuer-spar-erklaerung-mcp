import { spawn } from "node:child_process";
import { win32 } from "node:path";
import { z } from "zod";
import { unsupportedLoaderMode } from "./native-loader-mode.js";
import type { WorkerResult } from "./api-contract.js";
import { DesktopMarkerError, desktopMarkerPath, resolveDesktopMarkerForOperation } from "./desktop-marker.js";
import { withVisibleGuiLaunchGuard } from "./gui-launch-lifetime.js";
import { prepareNativeDesktopStart, type NativeDesktopStartOptions } from "./native-desktop-start.js";
import { QtNativeTransportError } from "./qt-native-client.js";

export type NativeLaunch = (args: Readonly<Record<string, unknown>>, timeoutMs: number, signal?: AbortSignal) => Promise<WorkerResult | undefined>;
type Options = NativeDesktopStartOptions;
type Prepared = ReturnType<typeof prepareNativeDesktopStart>;
const pid = z.number().int().positive().max(0x7fffffff);
const common = {
  nativeLaunchProtocol: z.literal(1), loaderBuildIdentity: z.string(), loaderMs: z.number().finite().nonnegative(),
};
const receipt = z.discriminatedUnion("ok", [
  z.object({
    ...common, ok: z.literal(true), pid, creationTime: z.string().regex(/^[1-9][0-9]{0,19}$/u),
    args: z.array(z.string()).min(1).max(2),
    product: z.object({ image: z.string(), fileMajor: z.number().int().positive(), fileVersion: z.string(),
      productName: z.string().max(4096), companyName: z.string().max(4096) }).strict(),
  }).strict(),
  z.object({
    ...common, ok: z.literal(false), mutationStarted: z.boolean(), pid: z.union([z.literal(0), pid]),
    kind: z.enum(["bad-args", "unsupported-version", "unsupported-case", "unsupported-year", "mode-mismatch", "not-found",
      "desktop-marker-invalid", "native-binding", "worker-busy", "worker-isolation-lost", "launch-error", "aborted"]),
  }).strict(),
]);
const refused = (kind: string, error: string): WorkerResult => ({
  ok: false, backend: "win32", kind, error, mutationStarted: false, resultingState: "unchanged", retryable: false,
});
const uncertain = (kind: string, launchedPid?: number): WorkerResult => ({
  ok: false, backend: "win32", kind, error: "Der native SSE-Start konnte nicht sicher bestätigt werden.",
  ...(launchedPid && { pid: launchedPid }), outcomeUnknown: true, retryable: false, reconciliationRequired: true,
});
const unsupportedMode = refused("unsupported-loader-mode", "Das Paket kennt den Startmodus nicht.");

export function projectNativeLaunch(raw: unknown, prepared: Prepared, options: Options): WorkerResult {
  const parsed = receipt.safeParse(raw);
  if (!parsed.success || parsed.data.loaderBuildIdentity !== options.package.manifest.buildIdentity) return uncertain("native-contract");
  const state = parsed.data;
  if (!state.ok) {
    if (state.mutationStarted || state.pid !== 0) return uncertain(state.kind, state.pid);
    if (state.kind === "worker-busy") return { ...refused("busy", "Ein anderer Controller ist aktiv."), reason: "session-controller-busy",
      retryable: true, waited: false, cleanupRequired: false };
    return refused(state.kind, "Vorprüfung oder Prozessstart fehlgeschlagen. Es wurde kein SSE-Prozess gestartet.");
  }
  const { profile } = options;
  const { image, fileVersion, fileMajor, productName, companyName } = state.product;
  const args = ["-m" + prepared.mode, ...(prepared.caseIdentity ? ['"' + prepared.caseIdentity.path + '"'] : [])];
  if (image !== prepared.executable || fileMajor !== profile.engineFileMajor
    || fileVersion.replaceAll(" ", "").replaceAll(",", ".") !== profile.verifiedBuild
    || JSON.stringify(args) !== JSON.stringify(state.args)) return uncertain("native-binding", state.pid);
  const product = { path: image, exists: true, supported: true, reason: profile.product + " verifiziert.", taxYear: profile.taxYear,
    expectedFileMajor: profile.engineFileMajor, fileMajor, fileMajorSource: "FileMajorPart", fileVersion, productName, companyName,
    folder: win32.basename(win32.dirname(image)) };
  return { ok: true, backend: "win32", nativeMs: state.loaderMs, ms: Math.round(state.loaderMs),
    launched: true, launchCreationTime: state.creationTime, pid: state.pid, args, product, case: prepared.caseIdentity,
    waitedSec: 0, windows: [], instance: null, ready: false, blockedByDialog: false, dialogs: [] };
}

// Detached matches the lifetime probe. A non-detached libuv child can inherit
// an additional kill-on-close job that would terminate the user's SSE later.
// Only the short-lived loader is signalled on timeout, never a process tree.
export function runVisibleLauncher(loader: string, input: Buffer, timeoutMs: number, signal?: AbortSignal,
  spawnProcess: typeof spawn = spawn): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(loader, ["--stdin"], { windowsHide: true, detached: true, stdio: "pipe" });
    const chunks: Buffer[] = [], diagnostics: Buffer[] = [];
    let bytes = 0, stopped = false, settled = false;
    let cleanup: ReturnType<typeof setTimeout>;
    const fail = () => {
      if (settled) return;
      settled = true;
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      signal?.removeEventListener("abort", stop);
      reject(new Error("Native startup receipt missing."));
    };
    const stop = () => {
      if (stopped || settled) return;
      stopped = true;
      clearTimeout(timer);
      cleanup = setTimeout(fail, 750);
      try { child.kill(); } catch { /* No retry. The process state is unknown. */ }
    };
    const timer = setTimeout(stop, timeoutMs);
    child.on("error", stop);
    child.stdin.on("error", stop);
    child.stdout.on("error", stop);
    child.stderr.on("error", stop);
    const capture = (target: Buffer[]) => (chunk: Buffer) => {
      if (stopped || settled) return;
      bytes += chunk.length;
      if (bytes > 256 * 1024) return stop();
      target.push(chunk);
    };
    child.stderr.on("data", capture(diagnostics));
    child.stdout.on("data", capture(chunks));
    child.once("close", (code, exitSignal) => {
      clearTimeout(timer);
      clearTimeout(cleanup);
      signal?.removeEventListener("abort", stop);
      if (stopped || signal?.aborted || exitSignal) return fail();
      const read = (buffers: Buffer[]): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(buffers)));
      try {
        if (unsupportedLoaderMode(code, exitSignal, chunks.length, Buffer.concat(diagnostics))) {
          settled = true;
          return resolve(undefined);
        }
        if (code !== 0 || diagnostics.length) return fail();
        const reply = read(chunks);
        settled = true;
        resolve(reply);
      } catch { fail(); }
    });
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    else child.stdin.end(input);
  });
}

/** Only unsupported pre-dispatch scopes decline. A submitted start is never replayed. */
export async function executeNativeLaunch(options: Options): Promise<WorkerResult | undefined> {
  const { args, profile, timeoutMs, signal } = options;
  if (signal?.aborted) return refused("aborted", "Der SSE-Start wurde vorab abgebrochen.");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 5000 || timeoutMs > 30000)
    return refused("native-deadline", "Der native Start erfordert ein begrenztes Startbudget.");
  if (profile.status !== "supported" || profile.operationAccess !== "full" || !profile.nativeQtVersion) return undefined;
  if (Object.keys(args).some(key => !["exe", "mode", "file"].includes(key))) return undefined;
  // Network shares use the established worker path. Do not treat device
  // namespaces or their extended variants as ordinary server/share paths.
  if (typeof args.file === "string" && /^\\\\[^\\/?."*:<>|\x00-\x1f][^\\/?":*<>|\x00-\x1f]*\\[^\\/?":*<>|\x00-\x1f]+\\/u.test(args.file))
    return undefined;
  if (args.exe !== undefined && args.exe !== options.executable)
    return refused("native-binding", "Der Startpfad stimmt nicht mit der Konfiguration überein.");
  const markerPath = desktopMarkerPath();
  let prepared: Prepared;
  try {
    if (resolveDesktopMarkerForOperation(markerPath, "launch", false)) return undefined;
    prepared = prepareNativeDesktopStart(options);
  } catch (error) {
    if (error instanceof DesktopMarkerError || error instanceof QtNativeTransportError) return refused(error.kind, error.message);
    return refused("bad-args", "Die Startparameter sind ungültig.");
  }
  const input = Buffer.from(JSON.stringify({ mode: "launch", markerPath, startMode: prepared.mode, expectedImage: prepared.executable,
    expectedBuildIdentity: options.package.manifest.buildIdentity, expectedProfile: options.package.manifest.profile,
    ...(prepared.caseIdentity && { casePath: prepared.caseIdentity.path }) }));
  if (input.length > 65536) return refused("native-request-size", "Die Startparameter überschreiten die erlaubte Größe.");
  const result = await withVisibleGuiLaunchGuard("launch", null, signal, async remaining => {
    if (!remaining || signal?.aborted) return refused("aborted", "Der SSE-Start wurde vorab abgebrochen.");
    try {
      const raw = await runVisibleLauncher(options.package.loaderPath, input, remaining, signal);
      if (raw === undefined) return unsupportedMode;
      return projectNativeLaunch(raw, prepared, options);
    } catch { return uncertain(signal?.aborted ? "aborted" : "native-contract"); }
  }, undefined, { timeoutMs });
  return result === unsupportedMode ? undefined : result;
}
