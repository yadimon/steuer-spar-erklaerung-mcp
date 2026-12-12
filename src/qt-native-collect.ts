import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { MAX_JSON_FILE_BYTES } from "./json-files.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import { diagnosticDestination, publishDiagnostic } from "./qt-native-diagnostic-file.js";
import { collectForward, collectPage, type CollectPage } from "./qt-native-collect-page.js";
import { CollectSession } from "./qt-native-collect-session.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { psEquals } from "./qt-native-projections.js";

type Args = Readonly<Record<string, unknown>>;
const edge = (from: string, to: string) => JSON.stringify([from.toLowerCase(), to.toLowerCase()]);
const stop = (kind: string, message: string) => new QtNativeTransportError(message, kind);
const uncertain = (error: unknown) => error instanceof QtNativeTransportError && error.outcomeUnknown;

/** Match Get-Date -Format s, which describes local wall time without a zone. */
function timestamp(now: Date) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

async function segment(read: CollectSession, args: Args, limit: number) {
  const seiten: CollectPage[] = [];
  const seen = new Set<string>();
  let from = "(Start)", currentHeadingAfter: string | null = null, advancedAfterLastCaptured = false;
  let navigating = false, submitted = false, unknown = false, bytes = 0;
  let pending: Awaited<ReturnType<CollectSession["observe"]>> | undefined;
  let stopKind = "limit-reached", stopReason = `Seitenlimit ${limit} erreicht. Vollständigkeit ist nicht bewiesen.`;
  try {
    for (let nr = 1; nr <= limit; nr++) {
      const state = pending ?? await read.observe(`vor Seite ${nr}`, true, args);
      pending = undefined;
      const page = collectPage(nr, state.own, state.foreign, state.rect, read.profile);
      const head = page.ueberschrift;
      if (advancedAfterLastCaptured && currentHeadingAfter !== head) {
        currentHeadingAfter = null;
        advancedAfterLastCaptured = false;
        throw stop("interference", "Die bestätigte Folgeseite wurde vor der Erfassung ausgetauscht.");
      }
      currentHeadingAfter = head;
      advancedAfterLastCaptured = false;
      const path = edge(from, head);
      if (seen.has(path)) throw stop("cycle", `Seite '${head}' erneut über denselben Weg von '${from}' erreicht.`);
      // Leave space for the document metadata and bounded heading/stop reason.
      bytes += Buffer.byteLength(JSON.stringify(page)) + 1;
      if (bytes > MAX_JSON_FILE_BYTES - 256 * 1024)
        throw stop("output-limit", "Der Sammelstand überschreitet die Prüfgrenze. Kleineres Segment wählen.");
      seiten.push(page);
      seen.add(path);
      if (state.truncated) throw stop("snapshot-truncated", `Unvollständiger Baum auf '${head}'. Kein Zweigende bewiesen.`);
      const button = collectForward(state.own, state.rootAid, state.heading);
      if (!button) {
        stopKind = "end-of-branch";
        stopReason = `Auf '${head}' ist kein aktivierter Weiter-Schalter vorhanden. Der Blätterpfad ist beendet.`;
        break;
      }
      if (state.heading !== head) throw stop("stale-navigation", "Die sichtbare Überschrift ist nicht eindeutig gebunden.");
      // Even at the page limit the worker advances once, then reports where
      // the next segment should start. An acknowledged action is never replayed.
      navigating = true;
      await read.advance(button, head);
      navigating = false;
      submitted = true;
      currentHeadingAfter = null;
      await delay(950, undefined, { signal: read.signal });
      const after = await read.observe(`nach Weiter auf '${head}'`, false, args);
      if (after.truncated) throw stop("snapshot-truncated", "Unvollständiger Baum nach Weiter. Folgeseite nicht bestätigt.");
      currentHeadingAfter = after.heading || null;
      if (!after.heading || psEquals(after.heading, head))
        throw stop("no-progress", `Weiter auf '${head}' ergab keinen bestätigten Seitenwechsel. Keine automatische Wiederholung.`);
      submitted = false;
      advancedAfterLastCaptured = true;
      if (seen.has(edge(head, after.heading)))
        throw stop("cycle", `Weiter auf '${head}' führte erneut über denselben Weg zur Seite '${after.heading}'.`);
      // No await separates this verified readback from the next capture.
      // Owned windows need their full subtree read and a fresh binding.
      if (nr < limit && !after.needsOwnedCapture) pending = after;
      from = head;
    }
  } catch (error) {
    if (read.signal?.aborted) throw error;
    const known = error instanceof QtNativeTransportError;
    unknown = submitted || uncertain(error) || (navigating && !known);
    if (navigating && unknown) currentHeadingAfter = null;
    stopKind = known ? error.kind : "native-contract";
    if (stopKind === "stale") stopKind = "stale-navigation";
    if (stopKind === "ACTION_UNSUPPORTED" || stopKind === "ACTION_DISPATCH_FAILED") stopKind = "navigation-pattern-failed";
    if (stopKind === "window-obstructed") stopKind = "dialog-open";
    stopReason = known ? error.message : "Die native Seitenaufnahme konnte nicht sicher bestätigt werden.";
    read.actionStarted ||= error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true;
  }
  const document = { erstellt: timestamp(new Date()), vollstaendig: stopKind === "end-of-branch", stopKind, stopReason,
    currentHeadingAfter, advancedAfterLastCaptured, anzahl: seiten.length, seiten };
  return { document, unknown };
}

/** Restrict worker selection to unsupported profiles/packages before any
 * navigation or output. All other outcomes, including partial files, are final. */
export async function tryQtNativeCollect(
  args: Args, dependencies: QtNativeExecutorDependencies, budget: number, signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  if (profile.id !== "2025") return;
  const start = performance.now(), limit = args.maxPages ?? 3;
  let read: CollectSession | undefined;
  try {
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 5)
      throw stop("bad-args", "maxPages muss zwischen 1 und 5 liegen.");
    const output = await diagnosticDestination(args, ".json");
    const remaining = () => Math.floor(budget - (performance.now() - start));
    if (remaining() < 1 || signal?.aborted) throw stop("timeout", "Zeitbudget vor der Erfassung erschöpft.");
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, remaining(), signal);
    if (args.hwnd !== undefined && args.hwnd !== client.binding.hwnd) throw stop("stale-window", "Das Fenster ist nicht gebunden.");
    read = new CollectSession(client, profile, remaining(), signal);
    try { await read.begin(); }
    catch (error) {
      if (error instanceof QtNativeTransportError && error.kind === "UNSUPPORTED_OPERATION" && !error.outcomeUnknown) return;
      throw error;
    }
    const { document, unknown } = await segment(read, args, limit);
    read.budget();
    const dateiHash = output ? await publishDiagnostic(output, Buffer.from(JSON.stringify(document), "utf8"), read.budget) : null;
    const { vollstaendig, stopKind, stopReason, currentHeadingAfter, advancedAfterLastCaptured, anzahl, seiten } = document;
    return { ok: vollstaendig, backend: "qt", nativeDurationMs: read.nativeDurationMs,
      ...(!vollstaendig && { kind: "collection-incomplete", error: stopReason, retryable: false }),
      vollstaendig, stopKind, stopReason, currentHeadingAfter, advancedAfterLastCaptured, anzahl,
      datei: output?.path ?? "", dateiHash, ueberschriften: seiten.map(page => page.ueberschrift),
      seiten: output ? null : seiten, fortsetzenAb: seiten.at(-1)?.ueberschrift ?? null,
      ...(!unknown || read.actionStarted ? { mutationStarted: read.actionStarted } : {}),
      outcomeUnknown: unknown, reconciliationRequired: unknown, physicalInputUsed: false,
      // The window guard detects blockers without reading a verified dialog descriptor.
      ...(stopKind === "dialog-open" ? { dialoge: null, dialogsComplete: false } : { dialoge: [] }),
      inputGuard: read.inputGuard, resourceGuard: read.resourceGuard,
      hinweis: stopKind === "dialog-open" ? "Dialog mit sse_dialog_list prüfen. Weiter nicht wiederholen. Danach sse_ui_state neu lesen."
        : vollstaendig ? "Der ab der Startseite erreichbare Blätterpfad ist beendet."
          : "Teilstand ist nicht vollständig. sse_ui_state lesen und gezielt an der gemeldeten Lage fortsetzen." };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    const unknown = read?.actionStarted === true || uncertain(error);
    return { ok: false, backend: "qt", nativeDurationMs: read?.nativeDurationMs ?? 0, retryable: false,
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Die Sammlung konnte nicht sicher abgeschlossen werden.",
      outcomeUnknown: unknown, reconciliationRequired: unknown, physicalInputUsed: false,
      ...(!unknown || read?.actionStarted ? { mutationStarted: read?.actionStarted === true } : {}) };
  }
}
