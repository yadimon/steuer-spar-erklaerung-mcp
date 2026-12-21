import { performance } from "node:perf_hooks";
import { asArray, type SseApiOperation, type WorkerResult } from "./api-contract.js";
import { operationError } from "./executor-errors.js";
import type { NativeLaunch } from "./native-launch.js";
import type { NativeLaunchProbe } from "./native-launch-probe.js";
import type { ScenarioExecutor } from "./scenario.js";

export const MINIMUM_LAUNCH_TIMEOUT_MS = 30_000;
// Der Skill empfiehlt fuer den ersten sichtbaren Start auf langsamen PCs und in
// VMs ausdruecklich 280 Sekunden. Eine Obergrenze darunter haette diesen Wert
// stillschweigend gekappt und den dokumentierten Weg unerreichbar gemacht.
const MAXIMUM_LAUNCH_TIMEOUT_MS = 300_000;
const LAUNCH_PROBE_HANDOVER_ALLOWANCE_MS = 1_000;
const MAXIMUM_LAUNCH_PROBE_HANDOVER_RETRIES = 3;
// Date.now() advances from a coarse sample of the system clock and can trail the kernel's
// process creation time by one timer tick. The start window is widened by that tick, so a
// process created just before the receipt arrived is not taken for a foreign one.
const WALL_CLOCK_TICK_MS = 16;

/**
 * SteuerSparErklaerung haengt nach einem unsauberen Ende `(Wiederhergestellt)`
 * an den Fenstertitel, sobald es eine Wiederherstellungsdatei geladen hat.
 */
const RECOVERED_STATE_TITLE = /\(Wiederhergestellt\)/iu;
/**
 * Ein Fallfenster ist breit. Schmaler als das ist entweder der Startbildschirm
 * oder ein Qt-Meldungsfenster - beide tragen denselben Programmtitel wie ein
 * Fallfenster und duerfen deshalb nie als Hauptfenster gebunden werden.
 * Live gemessen: Startbildschirm 854 Pixel, Wiederherstellungsfrage 518 Pixel,
 * Fallfenster 2062 Pixel.
 */
const MIN_MAIN_WINDOW_WIDTH = 900;

interface LaunchProbePlan {
  schemaVersion: 1;
  planKind: "launch-readiness";
  pid: number;
  hasCase: boolean;
  budgetMs: number;
}

/** Interne Worker-Oberflaeche; launch_probe ist absichtlich keine API-Operation. */
type LaunchWorkerExecutor = (
  operation: SseApiOperation | "launch_probe",
  args: Record<string, unknown>,
  timeoutMs: number | undefined,
  signal?: AbortSignal,
) => Promise<WorkerResult>;

/** Preservation proves that this executor did not close; it does not prove liveness. */
function preservedLaunchState(pid?: number, processStillRunning: boolean | null = null): Record<string, unknown> {
  return {
    ...(pid === undefined ? {} : { pid }),
    ready: false,
    processPreserved: true,
    processStillRunning,
    outcomeUnknown: true,
    reconciliationRequired: true,
    retryable: false,
  };
}

const PRESERVED_LAUNCH_NOTICE = "Ein moeglicherweise gestarteter SSE-Prozess wird nicht automatisch geschlossen oder verworfen. " +
  "Vor weiteren Aktionen PID, Fenster und einen moeglichen Wiederherstellungszustand frisch lesen; den Start nicht wiederholen.";

export async function executeLaunchOperation(
  args: Record<string, unknown>,
  timeoutMs: number | undefined,
  signal: AbortSignal | undefined,
  worker: ScenarioExecutor,
  nativeProbe?: NativeLaunchProbe,
  nativeLaunch?: NativeLaunch,
): Promise<WorkerResult> {
  if (timeoutMs !== undefined && timeoutMs < MINIMUM_LAUNCH_TIMEOUT_MS) {
    return operationError(
      `SSE-Start verlangt timeoutMs >= ${MINIMUM_LAUNCH_TIMEOUT_MS}, damit nach dem Prozessstart eine PID- und Fensterbindung moeglich bleibt.`,
      "bad-args",
    );
  }

  const startedAt = performance.now();
  const launchBudgetMs = Math.min(timeoutMs ?? MAXIMUM_LAUNCH_TIMEOUT_MS, MAXIMUM_LAUNCH_TIMEOUT_MS);
  const deadline = startedAt + launchBudgetMs;
  const startedAfterMs = Date.now();
  let started: WorkerResult;
  let expectedCreationTime: string | undefined;
  try {
    // Only a pre-dispatch decline permits the established worker start. No
    // failure or missing acknowledgement can submit a second process.
    const native = await nativeLaunch?.(args, MINIMUM_LAUNCH_TIMEOUT_MS, signal);
    if (native === undefined) {
      if (signal?.aborted) return { ...operationError("Start abgebrochen.", "aborted"),
        mutationStarted: false, resultingState: "unchanged", retryable: false };
      started = await worker("launch", args, MINIMUM_LAUNCH_TIMEOUT_MS, signal);
    } else {
      const { launchCreationTime, ...receipt } = native;
      expectedCreationTime = typeof launchCreationTime === "string" ? launchCreationTime : undefined;
      started = receipt;
    }
  } catch (error) {
    return {
      ok: false,
      kind: signal?.aborted ? "aborted" : "startup-launch",
      error: `${error instanceof Error ? error.message : String(error)} ${PRESERVED_LAUNCH_NOTICE}`,
      ...preservedLaunchState(),
      effectiveTimeoutMs: launchBudgetMs,
    };
  }
  if (started.ok === false) {
    if (started.mutationStarted === false && started.resultingState === "unchanged") return started;
    const reportedPid = Number(started.pid);
    const failedStart = { ...started };
    delete failedStart.pid;
    return {
      ...failedStart,
      error: `${String(started.error ?? "Der Prozessstart wurde nicht bestaetigt.")} ${PRESERVED_LAUNCH_NOTICE}`,
      ...preservedLaunchState(Number.isInteger(reportedPid) && reportedPid > 0 ? reportedPid : undefined),
      effectiveTimeoutMs: launchBudgetMs,
    };
  }

  const startedBeforeMs = Date.now() + WALL_CLOCK_TICK_MS;
  const pid = Number(started.pid);
  if (!Number.isInteger(pid) || pid <= 0) {
    return {
      ...operationError(`SSE-Start lieferte keine verifizierbare PID. ${PRESERVED_LAUNCH_NOTICE}`, "startup-pid"),
      ...preservedLaunchState(),
      effectiveTimeoutMs: launchBudgetMs,
    };
  }

  let lastProbeError: string | undefined;
  let probeFailures = 0;
  let probeHandoverRetries = 0;
  let lastStartupPrompts: Record<string, unknown>[] = [];
  let mainWindowSeenUnstable = false;
  try {
    if (signal?.aborted) {
      return {
        ok: false,
        kind: "aborted",
        error: `API-Client hat den Start abgebrochen. ${PRESERVED_LAUNCH_NOTICE}`,
        ...preservedLaunchState(pid),
        effectiveTimeoutMs: launchBudgetMs,
      };
    }

    let observed: WorkerResult = { ok: true, outcome: "deadline", windows: [], dialogs: [] };
    while (performance.now() < deadline) {
      let remainingMs = deadline - performance.now();
      if (remainingMs < 2_000) break;
      const launchProbePlan = {
        schemaVersion: 1,
        planKind: "launch-readiness",
        pid,
        hasCase: typeof args.file === "string" && args.file.length > 0,
        budgetMs: Math.floor(remainingMs - LAUNCH_PROBE_HANDOVER_ALLOWANCE_MS),
      } satisfies LaunchProbePlan;
      let probe: WorkerResult | undefined;
      if (nativeProbe && started.ok === true && started.launched === true) {
        probe = await nativeProbe({ ...launchProbePlan, startedAfterMs, startedBeforeMs, product: started.product,
          ...(expectedCreationTime && { expectedCreationTime }) },
          Math.floor(remainingMs), signal);
        // A window that needs UIA/MSAA is handed over once. Later fresh-worker
        // reads stay on that path and share the original absolute deadline.
        if (probe === undefined || (probe.ok === true && probe.outcome === "inspect")) {
          mainWindowSeenUnstable ||= probe?.mainWindowUnstable === true;
          nativeProbe = undefined;
          remainingMs = deadline - performance.now();
          if (signal?.aborted || remainingMs < 2_000) break;
          launchProbePlan.budgetMs = Math.floor(remainingMs - LAUNCH_PROBE_HANDOVER_ALLOWANCE_MS);
          probe = undefined;
        }
      }
      // launch_probe ist ein privater Worker-Vertrag und deshalb bewusst kein
      // SseApiOperation. Der Cast bleibt an genau dieser internen Grenze.
      observed = probe ?? await (worker as LaunchWorkerExecutor)("launch_probe", launchProbePlan, remainingMs, signal);
      if (observed.ok === false && observed.kind === "startup-exited") {
        return {
          ok: false, kind: "startup-exited", ...preservedLaunchState(pid, false),
          error: "SSE wurde vor der Fensterbereitschaft beendet. Vor einem erneuten Start den Fall und die Wiederherstellung prüfen.",
          effectiveTimeoutMs: launchBudgetMs, probeFailures,
        };
      }
      mainWindowSeenUnstable ||= observed.mainWindowUnstable === true;
      if (observed.ok === false) {
        lastProbeError = `launch_probe: ${String(observed.error ?? observed.kind ?? "Startinventur fehlgeschlagen.")}`;
        probeFailures += 1;
        // launch_probe liest ausschliesslich den frischen Fensterzustand. Ein
        // Worker, dessen sitzungsweiter Controller beim Beenden verloren ging,
        // hat keine Mutation ausgefuehrt und darf deshalb durch einen neuen
        // Probe-Worker ersetzt werden. Direkt nach dem getrennten Startworker
        // kann Windows dessen Mutex noch fuer wenige Millisekunden als belegt
        // melden. Nur der streng ausgewiesene, unveraenderte Zero-Wait-Busy-
        // Zustand ist ebenfalls sicher wiederholbar. Fuer normale API-
        // Operationen bleiben beide Ergebnisse unveraendert terminal.
        const retryableControllerHandover = observed.kind === "busy" &&
          observed.reason === "session-controller-busy" &&
          observed.retryable === true && observed.waited === false &&
          observed.mutationStarted === false && observed.resultingState === "unchanged" &&
          observed.cleanupRequired === false;
        if ((observed.kind === "worker-isolation-lost" || retryableControllerHandover) && !signal?.aborted
          && probeHandoverRetries < MAXIMUM_LAUNCH_PROBE_HANDOVER_RETRIES) {
          probeHandoverRetries += 1;
          await waitForNextProbe();
          continue;
        }
        break;
      }
      probeHandoverRetries = 0;
      const reportedFailures = Number(observed.probeFailures);
      if (Number.isSafeInteger(reportedFailures) && reportedFailures >= 0) probeFailures += reportedFailures;
      if (typeof observed.lastProbeError === "string" && observed.lastProbeError.length > 0) {
        lastProbeError = observed.lastProbeError;
      }
      if (observed.outcome === "observed" || observed.outcome === "deadline") break;
      if (observed.outcome !== "retry-fresh") {
        lastProbeError = "launch_probe: Worker lieferte keinen bekannten Probe-Ausgang.";
        probeFailures += 1;
        observed = { ok: false, kind: "launch-probe-contract", error: lastProbeError };
        break;
      }

      // Nach einer UIA-Ausnahme gilt auch eine rein lesende Verbindung als
      // vergiftet. Der Worker beendet sich deshalb selbst und nur ein neuer
      // launch_probe darf innerhalb derselben absoluten Frist weiterpollten.
      if (observed.windowProbeSucceeded === true) {
        lastStartupPrompts = asArray<Record<string, unknown>>(observed.startupPrompts)
          .filter((window) => Number(window.pid) === pid && Number(window.hwnd) > 0
            && Number(window.w) > 0 && Number(window.w) < MIN_MAIN_WINDOW_WIDTH && window.minimiert !== true);
      }
      if (!signal?.aborted) await waitForNextProbe();
    }

    if (signal?.aborted || observed.kind === "aborted") {
      return {
        ok: false,
        kind: "aborted",
        error: `API-Client hat den Start abgebrochen. ${PRESERVED_LAUNCH_NOTICE}`,
        ...preservedLaunchState(pid),
        effectiveTimeoutMs: launchBudgetMs,
        lastProbeError,
        probeFailures,
      };
    }

    const terminalProbeResult = observed.ok === true && ["observed", "deadline"].includes(String(observed.outcome));
    const windows = (terminalProbeResult ? asArray<Record<string, unknown>>(observed.windows) : [])
      .filter((window) => Number(window.pid) === pid && Number(window.hwnd) > 0);
    const hasCase = typeof args.file === "string" && args.file.length > 0;
    const titledLikeSse = windows.filter((window) => {
      const title = String(window.title ?? "");
      return title.includes("SteuerSparErklärung") || (!hasCase && title === "Steuerprogramm");
    });
    // Qts Meldungsfenster tragen denselben Programmtitel wie das Fallfenster.
    // Die Startrueckfrage nach einer Wiederherstellungsdatei ist rund 520
    // Pixel breit; ein Fallfenster ist es nie. Ohne diese Groessenpruefung
    // band der Start diese Box als Hauptfenster und meldete ready=true,
    // waehrend die Frage noch offen stand - genau der Zustand, vor dem der
    // Skill warnt, denn ein 'Ja' laedt Daten, die zum geprueften Hash nicht
    // mehr passen.
    const wideCandidates = titledLikeSse
      .filter((window) => Number(window.w) >= MIN_MAIN_WINDOW_WIDTH || window.minimiert === true)
      .sort((left, right) => Number(right.w) * Number(right.h) - Number(left.w) * Number(left.h));
    const loadedCases = wideCandidates.filter((window) => String(window.title ?? "").includes("SteuerSparErklärung"));
    const mainCandidates = observed.outcome === "observed" ? (loadedCases.length ? loadedCases : wideCandidates) : [];
    // Der Startbildschirm verschwindet von selbst, eine Rueckfrage nicht.
    // Beide sehen bis dahin gleich aus, deshalb wird hier nur gemerkt statt
    // geraten; entschieden wird erst, wenn das Startbudget abgelaufen ist.
    if (terminalProbeResult) {
      lastStartupPrompts = titledLikeSse.filter((window) => !mainCandidates.includes(window)
        && Number(window.w) > 0 && Number(window.w) < MIN_MAIN_WINDOW_WIDTH && window.minimiert !== true);
    }

    const dialogs = (terminalProbeResult ? asArray<Record<string, unknown>>(observed.dialogs) : [])
      .filter((dialog) => Number(dialog.pid) === pid && ["native-dialog", "qt-dialog"].includes(String(dialog.kind)));

    if (mainCandidates.length > 0 || dialogs.length > 0) {
      const mainCandidate = mainCandidates[0];
      const instance = mainCandidates.length === 1
        ? {
            pid,
            hwnd: Number(mainCandidate!.hwnd),
            title: String(mainCandidate!.title ?? ""),
            bindingMode: "launch-window",
          }
        : null;
      // Laedt SteuerSparErklaerung nach einem unsauberen Ende eine
      // Wiederherstellungsdatei, markiert es das im Fenstertitel. Der
      // geoeffnete Inhalt entspricht dann nicht mehr der zuvor per Hash
      // verifizierten Datei, und ein Report daraus waere fachlich falsch.
      // Deshalb hier fail-closed statt ready=true.
      if (instance && RECOVERED_STATE_TITLE.test(instance.title)) {
        return {
          ok: false,
          kind: "recovered-state",
          error:
            "SteuerSparErklaerung hat eine Wiederherstellungsdatei geladen; der geoeffnete Fall entspricht " +
            "nicht mehr der verifizierten Datei. Wiederhergestellte Daten erhalten und mit dem Menschen " +
            "klaeren, welcher Stand weiterbearbeitet werden soll; weder speichern noch verwerfen oder schliessen.",
          ...preservedLaunchState(pid, true),
          windows,
          instance,
          dialogs,
          effectiveTimeoutMs: launchBudgetMs,
          probeFailures,
        };
      }
      return {
        ...started,
        ...(dialogs.length > 0 || instance === null ? preservedLaunchState(pid, true) : {}),
        waitedSec: Math.round((performance.now() - startedAt) / 100) / 10,
        windows,
        instance,
        ready: instance !== null && dialogs.length === 0,
        blockedByDialog: dialogs.length > 0,
        dialogs,
        effectiveTimeoutMs: launchBudgetMs,
        probeFailures,
      };
    }

    // Blieb bis zuletzt nur ein schmales Fenster stehen, wartet SteuerSpar-
    // Erklaerung auf eine Antwort - fast immer die Startfrage nach einer
    // Wiederherstellungsdatei nach einem unsauberen Ende. Diesen Prozess zu
    // beenden waere das Schlimmste: der harte Abbruch erzeugt die naechste
    // Wiederherstellungsdatei, und der naechste Start endet genauso.
    if (lastStartupPrompts.length > 0 && !mainWindowSeenUnstable) {
      return {
        ok: false,
        kind: "startup-question",
        error:
          "SteuerSparErklaerung zeigt statt des Fallfensters ein schmales Fenster und wartet auf eine Antwort. " +
          "Meist ist das die Startfrage nach einer Wiederherstellungsdatei nach einem unsauberen Ende. Diese Frage " +
          "und ihren Wiederherstellungszustand frisch lesen und die Entscheidung mit dem Menschen klaeren. " +
          "Der gestartete Prozess bleibt erhalten; keine automatische Antwort und kein Verwerfen.",
        ...preservedLaunchState(pid, terminalProbeResult ? true : null),
        windows: lastStartupPrompts,
        startupPrompts: lastStartupPrompts,
        instance: null,
        ready: false,
        effectiveTimeoutMs: launchBudgetMs,
        lastProbeError,
        probeFailures,
      };
    }

    return {
      ok: false,
      kind: observed.ok === false ? "startup-probe" : "startup-timeout",
      error: `SSE-PID ${pid} lieferte kein verifiziertes Fallfenster. ${PRESERVED_LAUNCH_NOTICE}`,
      ...preservedLaunchState(pid),
      effectiveTimeoutMs: launchBudgetMs,
      lastProbeError,
      probeFailures,
    };
  } catch (error) {
    const kind = error && typeof error === "object" && typeof (error as { kind?: unknown }).kind === "string"
      ? String((error as { kind: string }).kind)
      : "startup-probe";
    if (signal?.aborted || kind === "aborted") {
      return {
        ok: false,
        kind: "aborted",
        error: `API-Client hat den Start abgebrochen. ${PRESERVED_LAUNCH_NOTICE}`,
        ...preservedLaunchState(pid),
        effectiveTimeoutMs: launchBudgetMs,
      };
    }
    return {
      ok: false,
      kind,
      error: `${error instanceof Error ? error.message : String(error)} ${PRESERVED_LAUNCH_NOTICE}`,
      ...preservedLaunchState(pid),
      effectiveTimeoutMs: launchBudgetMs,
      lastProbeError,
      probeFailures,
    };
  }
}

function waitForNextProbe(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 250));
}
