import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { win32 } from "node:path";
import { z } from "zod";
import { unsupportedLoaderMode } from "./native-loader-mode.js";
import type { WorkerResult } from "./api-contract.js";
import { DesktopMarkerError, desktopMarkerPath, resolveDesktopMarkerForOperation, type DesktopMarker } from "./desktop-marker.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativePackage } from "./qt-native-package.js";
import { isNativeTipsWindow } from "./native-tips-window.js";
import { isSystemOverlay } from "./qt-native-projections.js";

const pid = z.number().int().positive().max(0x7fffffff);
const stamp = z.number().int().positive().safe();
const path = z.string().max(32767).regex(/^[A-Za-z]:\\[^"\u0000-\u001f]+$/u);
const probePlan = z.object({
  schemaVersion: z.literal(1), planKind: z.literal("launch-readiness"), pid, hasCase: z.boolean(),
  budgetMs: z.number().int().min(1000).max(300000), startedAfterMs: stamp, startedBeforeMs: stamp,
  expectedCreationTime: z.string().regex(/^[1-9][0-9]{0,19}$/u).optional(),
}).strict();
export type NativeLaunchProbePlan = z.infer<typeof probePlan> & { product: unknown };
export type NativeLaunchProbe = (plan: NativeLaunchProbePlan, timeoutMs: number, signal?: AbortSignal) => Promise<WorkerResult | undefined>;
export interface NativeLaunchProbeOptions {
  plan: NativeLaunchProbePlan;
  package: QtNativePackage;
  profile: ProductProfile;
  executable: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

const productReceipt = z.object({
  path, exists: z.literal(true), supported: z.literal(true), fileMajor: z.number().int(), taxYear: z.number().int(),
  fileVersion: z.string().min(1).max(4096),
});
const probeWindow = z.object({
  hwnd: stamp, pid, cls: z.string().min(1).max(255), title: z.string().max(510),
  x: z.number().int(), y: z.number().int(), w: z.number().int().nonnegative(), h: z.number().int().nonnegative(),
  hung: z.boolean(), minimiert: z.boolean(),
}).strict();
const observation = z.object({
  ok: z.literal(true), launchProbeProtocol: z.literal(1), loaderBuildIdentity: z.string(), loaderMs: z.number().finite().nonnegative(),
  plan: probePlan, createdMs: stamp,
  marker: z.object({ schemaVersion: z.union([z.literal(0), z.literal(1)]), owner: z.literal("sse"),
    name: z.string().regex(/^[a-z0-9_-]{1,64}$/iu), pid: pid.nullable() }).strict().nullable(),
  outcome: z.enum(["observed", "inspect", "deadline"]), mainWindowUnstable: z.boolean(),
  inspectReason: z.enum(["dialog", "multiple-main", "transient-window", "disabled-or-owned", "unknown-window"]).optional(),
  consecutive: z.number().int().min(0).max(3), windows: z.array(probeWindow).max(256),
}).strict();
const failure = (kind = "native-contract") => new QtNativeTransportError("Die native Startinventur konnte nicht sicher abgeschlossen werden.", kind);

/** Recheck the process, desktop and visible-window evidence before promoting
 * the loader's result to the private launch_probe contract. */
export function projectNativeLaunchProbe(value: unknown, marker: DesktopMarker | null, options: NativeLaunchProbeOptions): WorkerResult {
  const state = observation.parse(value);
  const plan = options.plan;
  if (state.loaderBuildIdentity !== options.package.manifest.buildIdentity || state.marker?.name !== marker?.name
    || state.marker?.pid !== marker?.pid || state.marker?.schemaVersion !== marker?.schemaVersion || state.marker?.owner !== marker?.owner
    || state.plan.pid !== plan.pid || state.plan.hasCase !== plan.hasCase || state.plan.budgetMs !== plan.budgetMs
    || state.plan.startedAfterMs !== plan.startedAfterMs || state.plan.startedBeforeMs !== plan.startedBeforeMs
    || state.plan.expectedCreationTime !== plan.expectedCreationTime
    || (plan.expectedCreationTime !== undefined && Number(BigInt(plan.expectedCreationTime) / 10000n - 11644473600000n) !== state.createdMs)
    || state.createdMs < plan.startedAfterMs || state.createdMs > plan.startedBeforeMs)
    throw failure("native-binding");
  if (state.outcome !== "inspect" && state.inspectReason) throw failure();
  if (state.outcome === "observed") {
    if (state.consecutive !== 3 || new Set(state.windows.map(w => w.hwnd)).size !== state.windows.length) throw failure();
    const mains = state.windows.filter(w => {
      if (w.pid !== plan.pid) throw failure("native-binding");
      if (!w.title && isSystemOverlay({ ...w, class: w.cls })) return false;
      if (isNativeTipsWindow(w)) return false;
      if (!/^Qt\d+QWindowIcon$/u.test(w.cls)) throw failure();
      if (w.hung || (w.w < 900 && !w.minimiert)
        || !(w.title.includes("SteuerSparErklärung") || (!plan.hasCase && w.title === "Steuerprogramm"))) throw failure();
      return true;
    });
    if (mains.length !== 1) throw failure();
  } else if (state.windows.length) throw failure();
  const windows = state.windows.map(window => ({ ...window,
    titleFingerprint: createHash("sha256").update(window.title, "utf8").digest("hex").toUpperCase() }));
  return { ok: true, backend: "win32", nativeMs: state.loaderMs, outcome: state.outcome, windows, dialogs: [],
    ...(state.inspectReason && { inspectReason: state.inspectReason }),
    mainWindowUnstable: state.mainWindowUnstable, startupPrompts: [], probeFailures: 0, windowProbeSucceeded: true };
}

function runLoader(options: NativeLaunchProbeOptions, input: string, timeout: number): Promise<unknown> {
  const { signal } = options;
  return new Promise((resolve, reject) => {
    const child = execFile(options.package.loaderPath, ["--stdin"], {
      windowsHide: true, encoding: "buffer", maxBuffer: 2 * 1024 * 1024, timeout, signal,
    }, (error, stdout, stderr) => {
      const decode = (buffer: Buffer): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
      if (error) {
        if (error.killed || signal?.aborted) return reject(failure(signal?.aborted ? "aborted" : "native-timeout"));
        if (unsupportedLoaderMode(error.code, error.signal, stdout.length, stderr)) return resolve(undefined);
        try {
          const diagnostic = decode(stderr) as { kind?: string; error?: string; ok?: boolean };
          if (diagnostic.ok === false && diagnostic.kind && ["worker-busy", "worker-isolation-lost", "desktop-marker-invalid",
            "ownership", "aborted", "startup-exited", "unsupported-product-state"].includes(diagnostic.kind)) return reject(failure(diagnostic.kind));
        } catch { /* Never return loader diagnostics or paths to the caller. */ }
        return reject(failure("native-binding"));
      }
      try { resolve(decode(stdout)); } catch { reject(failure()); }
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

export async function executeNativeLaunchProbe(options: NativeLaunchProbeOptions): Promise<WorkerResult | undefined> {
  const { plan, profile, executable, timeoutMs, signal } = options;
  const deadline = performance.now() + timeoutMs;
  try {
    if (signal?.aborted) throw failure("aborted");
    const { product, ...requestPlan } = plan;
    const request = probePlan.parse(requestPlan);
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs > 300000 || timeoutMs < request.budgetMs + 1000
      || request.startedBeforeMs < request.startedAfterMs) throw failure("native-deadline");
    const receipt = productReceipt.safeParse(product);
    const markerPath = desktopMarkerPath();
    if (!receipt.success || profile.status !== "supported" || profile.operationAccess !== "full" || !profile.nativeQtVersion
      || !path.safeParse(markerPath).success || !path.safeParse(executable).success
      || receipt.data.path.toLowerCase() !== executable.toLowerCase() || receipt.data.fileMajor !== profile.engineFileMajor
      || receipt.data.taxYear !== profile.taxYear || receipt.data.fileVersion.replace(/[^0-9.,]/gu, "").replaceAll(",", ".") !== profile.verifiedBuild
      || win32.basename(executable).toLowerCase() !== profile.executable.name.toLowerCase()
      || win32.basename(win32.dirname(executable)).toLowerCase() !== profile.executable.installationFolderName.toLowerCase()) return undefined;
    const readMarker = () => resolveDesktopMarkerForOperation(markerPath, "launch", false);
    const marker = readMarker();
    if (marker && request.expectedCreationTime !== undefined) throw failure("native-binding");
    const input = JSON.stringify({ mode: "launch-probe", plan: request, marker, markerPath, executable, fileVersion: receipt.data.fileVersion,
      profile: { product: profile.product, taxYear: profile.taxYear, engineFileMajor: profile.engineFileMajor, executable: profile.executable,
        startModes: profile.startModes, additionalCaseYears: profile.additionalCaseYears } });
    if (Buffer.byteLength(input, "utf8") > 65536) return undefined;
    const remaining = () => {
      if (signal?.aborted) throw failure("aborted");
      const ms = Math.floor(deadline - performance.now());
      if (ms < 1) throw failure("native-timeout");
      return ms;
    };
    const raw = await runLoader(options, input, remaining());
    const result = raw === undefined ? undefined : projectNativeLaunchProbe(raw, marker, options);
    if (JSON.stringify(readMarker()) !== JSON.stringify(marker)) throw failure("native-binding");
    remaining();
    return result;
  } catch (error) {
    const safe = error instanceof QtNativeTransportError || error instanceof DesktopMarkerError;
    const kind = signal?.aborted ? "aborted" : safe ? error.kind : "native-contract";
    if (kind === "worker-busy") return { ok: false, kind: "busy", reason: "session-controller-busy", retryable: true,
      waited: false, mutationStarted: false, resultingState: "unchanged", cleanupRequired: false };
    if (kind === "unsupported-product-state") return { ok: true, outcome: "retry-fresh", windows: [], dialogs: [],
      lastProbeError: "Die Fensterinventur ist unvollständig.", probeFailures: 1, windowProbeSucceeded: false };
    return { ok: false, backend: "win32", kind, error: (safe ? error.message : failure().message) + " (" + kind + ")" };
  }
}
