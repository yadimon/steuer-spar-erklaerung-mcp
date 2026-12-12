import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { unsupportedLoaderMode } from "./native-loader-mode.js";
import type { WorkerResult } from "./api-contract.js";
import { DesktopMarkerError, desktopMarkerPath, resolveDesktopMarkerForOperation } from "./desktop-marker.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativePackage } from "./qt-native-package.js";

export const MAX_NATIVE_CLOSE_TIMEOUT_MS = 120_000;

export interface NativeCloseOptions {
  package: QtNativePackage;
  executable: string;
  args: Readonly<Record<string, unknown>>;
  timeoutMs: number;
  creationTime?: string;
  signal?: AbortSignal;
}

const fail = (kind: string, message: string, unknown = false) => new QtNativeTransportError(message, kind, unknown);
const pid = z.number().int().positive().max(0xffffffff);
const hwnd = z.number().int().positive().safe();
const creationTime = z.string().regex(/^[1-9]\d{0,19}$/u);
const argsSchema = z.object({
  hwnd, pid: pid.optional(), force: z.boolean().optional(), discardChanges: z.boolean().optional(), save: z.boolean().optional(),
}).strict();
const receipt = z.object({
  closeProtocol: z.literal(1), loaderBuildIdentity: z.string().min(1), loaderMs: z.number().finite().nonnegative(),
  ok: z.boolean(), hwnd, pid: pid.optional(), creationTime: creationTime.optional(),
  mutationAttempted: z.boolean(), closeRequested: z.boolean(), outcomeUnknown: z.boolean(),
  wasHung: z.boolean(), killed: z.boolean(), stillRunning: z.boolean().nullable(),
  discardChanges: z.boolean(), sollteSpeichern: z.literal(false), speichernAntwort: z.string().max(64).nullable(),
  tipsVerified: z.literal(true).optional(),
  unsavedChanges: z.boolean().optional(), kind: z.string().min(1).max(128).optional(), error: z.string().min(1).max(4096).optional(),
}).strict();

/** Only an explicit pre-dispatch scope rejection permits the worker to take over. */
export function parseNativeClose(value: unknown, options: NativeCloseOptions): WorkerResult | undefined {
  const parsed = receipt.safeParse(value);
  if (!parsed.success) throw fail("native-contract", "Die Schließbestätigung ist unvollständig.", true);
  const r = parsed.data;
  const hard = r.wasHung || options.args.force === true;
  if (r.loaderBuildIdentity !== options.package.manifest.buildIdentity || r.hwnd !== options.args.hwnd
    || (r.pid !== undefined && options.args.pid !== undefined && r.pid !== options.args.pid)
    || (r.creationTime !== undefined && options.creationTime !== undefined && r.creationTime !== options.creationTime)
    || (r.pid !== undefined) !== (r.creationTime !== undefined)
    || (!r.outcomeUnknown && (r.pid !== undefined) !== (r.stillRunning !== null))
    || r.discardChanges !== (options.args.discardChanges === true) || options.args.save === true
    || (r.tipsVerified && (hard || r.discardChanges || !r.pid || r.kind === "close-unsupported"))
    || (r.ok ? r.kind || r.error || !r.mutationAttempted || r.closeRequested === r.killed : !r.kind || !r.error)
    || r.outcomeUnknown !== (r.mutationAttempted && !r.ok) || r.ok !== (r.stillRunning === false)
    || (r.mutationAttempted && (!r.pid || (hard ? !r.discardChanges || r.unsavedChanges !== undefined
      : r.unsavedChanges === undefined || (r.unsavedChanges && !r.discardChanges))))
    || (r.killed && (!r.ok || !r.mutationAttempted || !hard)) || (r.closeRequested && (!r.mutationAttempted || hard))
    || (r.speichernAntwort !== null && (!r.closeRequested || !r.unsavedChanges || !r.discardChanges
      || !["nein", "nicht speichern", "verwerfen"].includes(r.speichernAntwort.toLowerCase()))))
    throw fail("native-contract", "Widersprüchliche Prozess- oder Schließbestätigung.", true);
  if (r.kind === "close-unsupported") {
    if (!r.mutationAttempted && r.pid && r.unsavedChanges === undefined) return undefined;
    throw fail("native-contract", "Der Wechsel zum Worker ist nach einem Schließversuch gesperrt.", true);
  }
  const { loaderBuildIdentity: _build, closeProtocol: _protocol, creationTime: _birth, loaderMs, kind, error, ...status } = r;
  return { ...status, backend: "win32-uia", nativeMs: loaderMs, retryable: false, reconciliationRequired: r.outcomeUnknown,
    ...(kind && { kind }), ...(error && { error }),
    ...(r.ok && { dialogInspectionError: null, dialogInspectionKind: null,
      note: r.killed ? "Exakt gebundener SSE-Prozess wurde ohne Speichern hart beendet."
        : r.speichernAntwort ? "Speicherrückfrage mit ausdrücklicher Freigabe zum Verwerfen beantwortet." : "SSE wurde geschlossen." }) };
}

export async function executeNativeClose(options: NativeCloseOptions): Promise<WorkerResult | undefined> {
  const started = performance.now();
  try {
    if (options.signal?.aborted) throw fail("aborted", "Schließen vor dem Auftrag abgebrochen.");
    const parsed = argsSchema.safeParse(options.args);
    if (!parsed.success || (options.creationTime !== undefined && !creationTime.safeParse(options.creationTime).success))
      throw fail("bad-args", "Ein exakt gebundenes SSE-Hauptfenster mit gültigen Schließoptionen ist erforderlich.");
    const { save, discardChanges = false, force = false, hwnd, pid } = parsed.data;
    if (save && discardChanges) throw fail("bad-args", "save und discardChanges dürfen nicht gleichzeitig true sein.");
    if (force && save) throw fail("bad-args", "force=true ist mit save=true unvereinbar.");
    if (save) throw fail("confirmation-required", "Zuerst sse_save mit expectedHashBefore verwenden, danach sauber schließen.");
    if (force && !discardChanges) throw fail("confirmation-required", "force=true verlangt discardChanges=true.");
    const markerPath = desktopMarkerPath();
    if (resolveDesktopMarkerForOperation(markerPath, "close", false)) return;
    const image = win32.normalize(options.executable);
    if (!/^[A-Za-z]:\\/u.test(image) || /["\u0000-\u001f]/u.test(image)) throw fail("bad-args", "Ein absoluter Programmpfad ist erforderlich.");
    const remaining = Math.floor(options.timeoutMs - (performance.now() - started));
    if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs > MAX_NATIVE_CLOSE_TIMEOUT_MS || remaining < 7500)
      throw fail("native-deadline", "Die Zeit reicht für Bindung und verifiziertes Schließen nicht aus.");
    const input = JSON.stringify({ mode: "close", hwnd, pid, force, discardChanges, creationTime: options.creationTime,
      expectedImage: image, expectedProfile: options.package.manifest.profile, markerPath, deadlineUnixMs: Date.now() + remaining - 500 });
    const result = await new Promise<WorkerResult | undefined>((resolve, reject) => {
      const child = execFile(options.package.loaderPath, ["--stdin"], {
        windowsHide: true, encoding: "buffer", maxBuffer: 64 * 1024, timeout: remaining, signal: options.signal,
      }, (error, stdout, stderr) => {
        try {
          if (error && !options.signal?.aborted && !error.killed && unsupportedLoaderMode(error.code, error.signal, stdout.length, stderr))
            return resolve(undefined);
          if (error || options.signal?.aborted) throw fail(options.signal?.aborted ? "aborted" : error?.killed ? "native-timeout" : "native-transport",
            "Die Schließbestätigung fehlt. Instanzen und Dialoge vor weiteren Schritten prüfen.", Boolean(child.pid));
          resolve(parseNativeClose(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(stdout)), options));
        } catch (error) {
          reject(error instanceof QtNativeTransportError ? error : fail("native-contract", "Ungültige Schließbestätigung.", true));
        }
      });
      child.stdin?.on("error", () => {});
      child.stdin?.end(input);
    });
    return result && { ...result, ms: performance.now() - started };
  } catch (error) {
    const known = error instanceof QtNativeTransportError || error instanceof DesktopMarkerError;
    const unknown = error instanceof QtNativeTransportError && error.outcomeUnknown;
    return { ok: false, backend: "win32-uia", ms: performance.now() - started, kind: known ? error.kind : "native-contract",
      error: known ? error.message : "Schließen konnte nicht bestätigt werden.", outcomeUnknown: unknown,
      ...(unknown ? { reconciliationRequired: true } : { mutationAttempted: false }), retryable: false };
  }
}
