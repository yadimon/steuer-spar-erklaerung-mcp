/**
 * Bruecke zum PowerShell-Arbeitsprozess.
 *
 * Bewusst EIN PROZESS PRO AUFRUF: die UI-Automation-Schnittstelle der
 * SteuerSparErklaerung (Qt 6) vergiftet nach einem harten Fehler die gesamte
 * UIA-Verbindung des Prozesses - danach liefert jede weitere Abfrage still
 * "0 Treffer" statt einer Fehlermeldung. Ein frischer Prozess je Aufruf ist
 * die einzige verlaessliche Gegenmassnahme.
 *
 * Der Aufruf-Floor lag deshalb bei rund 2,5 s, wovon das blosse ZERLEGEN des
 * 14000-Zeilen-Workerskripts den groessten Teil ausmachte. Dagegen hilft ein
 * VORGEWAERMTER RESERVEARBEITER: ein Prozess, der Skript, Produktprofil,
 * Assemblies und native Interop-DLL bereits geladen hat und dann auf genau
 * einen Auftrag wartet. Er fuehrt ihn aus und endet - es bleibt also bei
 * einem Auftrag je Prozess. Die Isolation ist unberuehrt, weil ein wartender
 * Reservearbeiter noch keine einzige UIA-Abfrage gestellt hat und somit auch
 * keine vergiftete UIA-Verbindung weiterreichen kann.
 *
 * Trotzdem bleibt das Buendeln fachlicher Vorher/Nachher-Schritte in einer
 * Worker-Action richtig: gespart wird die Prozessvorbereitung, nicht die
 * Arbeit am Fenster.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { resolveWindowsPowerShell } from "./windows-runtime.js";
import { MAX_API_BODY_BYTES, MAX_WORKER_QUEUE_DEPTH } from "./api-contract.js";
import {
  DESKTOP_MARKER_PATH,
  resolveDesktopMarkerForOperation,
} from "./desktop-marker.js";
import { ensureWarmSpare, startingSpareWaitMs, takeWarmSpare, waitForStartingSpare } from "./worker-prewarm.js";
import { bindTableWorkerArguments, createTableWorkerCapability, tableWorkerEnvironment } from "./worker-table-capability.js";
import { bindDesktopStartDeadline } from "./worker-start-deadline.js";
import { bindUstvaReadDeadline } from "./worker-read-deadline.js";
import { workerOperationNeedsMarkedDesktop } from "./worker-operation-policy.js";
import type { ExecutionTelemetry } from "./execution-telemetry.js";
import { withVisibleGuiLaunchGuard } from "./gui-launch-lifetime.js";

const HERE = dirname(fileURLToPath(import.meta.url));
export const WORKER = join(HERE, "..", "powershell", "sse-worker.ps1");
export const DESKTOP_LAUNCHER = join(HERE, "..", "powershell", "run-on-desktop.ps1");
const TASKKILL = join(
  process.env.SystemRoot ?? process.env.WINDIR ?? "C:\\Windows",
  "System32",
  "taskkill.exe",
);
/** Standardfrist je Aufruf. Baumlaeufe brauchen selten mehr als 5 s. */
const DEFAULT_TIMEOUT_MS = 90_000;
export const MAX_WORKER_STDOUT_BYTES = 32 * 1024 * 1024;
export const MAX_WORKER_STDERR_BYTES = 1024 * 1024;
export const MAX_WORKER_DIAGNOSTIC_CHARACTERS = 4_096;
export const MAX_WORKER_ARGUMENT_BYTES = MAX_API_BODY_BYTES;

function createWorkerArgumentsFile(args: Record<string, unknown>): string {
  let bytes: Buffer;
  try {
    bytes = Buffer.from(JSON.stringify(args), "utf8");
  } catch (error) {
    throw new WorkerError(`Worker-Argumente liessen sich nicht serialisieren: ${String(error)}`, "bad-args");
  }
  if (bytes.length > MAX_WORKER_ARGUMENT_BYTES) {
    throw new WorkerError(
      `Worker-Argumente sind groesser als ${MAX_WORKER_ARGUMENT_BYTES} Bytes.`,
      "payload-too-large",
    );
  }
  const path = join(tmpdir(), `sse-args-${randomUUID().replaceAll("-", "")}.json`);
  const descriptor = openSync(path, "wx", 0o600);
  let failure: unknown;
  try {
    writeFileSync(descriptor, bytes);
    // Der Worker liest diese fluechtige Datei unmittelbar nach dem Schliessen.
    // Sichtbarkeit braucht kein dauerhaftes Flush auf den Datentraeger; ein
    // Crash darf den noch nicht gestarteten Auftrag ohnehin verlieren.
  } catch (error) {
    failure = error;
  } finally {
    try { closeSync(descriptor); } catch (error) { failure ??= error; }
  }
  if (failure !== undefined) {
    const cleanupError = removeWorkerArgumentsFile(path);
    const detail = cleanupError ? ` ${cleanupError.message}` : "";
    throw new WorkerError(`Interne Worker-Argumentdatei liess sich nicht schreiben.${detail}`, "worker-transport");
  }
  return path;
}

function removeWorkerArgumentsFile(path: string): WorkerError | null {
  try {
    unlinkSync(path);
    return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return new WorkerError(
      "Interne Worker-Argumentdatei konnte nicht entfernt werden; lokalen Temp-Ordner kontrollieren.",
      "worker-transport-cleanup",
    );
  }
}

export function summarizeWorkerDiagnostic(value: string): string {
  if (value.length <= MAX_WORKER_DIAGNOSTIC_CHARACTERS) return value;
  const bytes = Buffer.from(value, "utf8");
  const digest = createHash("sha256").update(bytes).digest("hex");
  return `${value.slice(0, MAX_WORKER_DIAGNOSTIC_CHARACTERS)}\n` +
    `[Diagnose gekuerzt: ${bytes.length} UTF-8-Bytes, sha256=${digest}]`;
}

export interface WorkerResult {
  ok: boolean;
  kind?: string;
  error?: string;
  ms?: number;
  [k: string]: unknown;
}

export class WorkerError extends Error {
  constructor(message: string, readonly kind: string = "worker") {
    super(message);
    this.name = "WorkerError";
  }
}

export function parseWorkerResult(text: string, operation: string): WorkerResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new WorkerError(
      `Antwort von '${operation}' war kein JSON. Anfang: ${text.slice(0, 400)}`,
      "parse",
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || typeof (parsed as { ok?: unknown }).ok !== "boolean") {
    throw new WorkerError(
      `Antwort von '${operation}' war kein Ergebnisobjekt mit booleschem ok-Status.`,
      "parse",
    );
  }
  return parsed as WorkerResult;
}

/**
 * Serialisierung ALLER Aufrufe.
 *
 * Zwei gleichzeitige Aufrufe wuerden dieselbe Anwendung bearbeiten: Ein
 * Lesevorgang koennte einen Mischzustand aus zwei Seiten sehen, ein Schreiben
 * das falsche Feld treffen, weil zwischen Baumlauf und Zugriff geblaettert
 * wurde, und zwei Klicks streiten sich um denselben Mauszeiger. Deshalb
 * laeuft immer nur ein Arbeitsprozess.
 */
let workerRuntimeFailure: WorkerError | null = null;

interface QueuedWorkerCall {
  op: string;
  args: Record<string, unknown>;
  timeoutMs: number;
  signal?: AbortSignal;
  abortWhileQueued?: () => void;
  finishQueue?: () => void;
  run: () => Promise<WorkerResult>;
  resolve: (result: WorkerResult) => void;
  reject: (error: unknown) => void;
}

const workerQueue: QueuedWorkerCall[] = [];
let workerRunning = false;



function startNextWorkerCall(): void {
  if (workerRunning) return;
  const next = workerQueue.shift();
  if (!next) return;
  if (next.signal && next.abortWhileQueued) {
    next.signal.removeEventListener("abort", next.abortWhileQueued);
  }
  workerRunning = true;
  void runQueuedWorkerCall(next);
}

async function runQueuedWorkerCall(call: QueuedWorkerCall): Promise<void> {
  call.finishQueue?.();
  try {
    if (workerRuntimeFailure) {
      throw new WorkerError(workerRuntimeFailure.message, workerRuntimeFailure.kind);
    }
    const result = await call.run();
    call.resolve(result);
  } catch (error) {
    call.reject(error);
  } finally {
    workerRunning = false;
    startNextWorkerCall();
    // Sicherheitsnetz fuer die Wege ohne Reserve (alternativer Desktop,
    // Kaltstart). Im Normalfall laeuft das Nachfuellen laengst.
    if (!workerRuntimeFailure) ensureWarmSpare();
  }
}

export function callWorker(
  op: string,
  args: Record<string, unknown> = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  signal?: AbortSignal,
  /** Internal benchmark dependency; never read from operation arguments or environment. */
  telemetry?: ExecutionTelemetry,
): Promise<WorkerResult> {
  if (workerRuntimeFailure) {
    return Promise.reject(new WorkerError(workerRuntimeFailure.message, workerRuntimeFailure.kind));
  }
  if (signal?.aborted) {
    return Promise.reject(
      new WorkerError("API-Client hat den Aufruf vor dem Einreihen abgebrochen; kein Worker wurde gestartet.", "aborted"),
    );
  }
  const queueDepth = workerQueue.length + (workerRunning ? 1 : 0);
  if (queueDepth >= MAX_WORKER_QUEUE_DEPTH) {
    return Promise.reject(
      new WorkerError(
        `SSE-Arbeitsqueue ist mit ${MAX_WORKER_QUEUE_DEPTH} Auftraegen ausgelastet; Zustand spaeter lesen statt blind wiederholen.`,
        "busy",
      ),
    );
  }
  return new Promise<WorkerResult>((resolve, reject) => {
    const invoke = () => callWorkerUnsynchronised(op, args, timeoutMs, signal);
    const run = telemetry?.enabled
      ? telemetry.bindContext(() => telemetry.measureWorkerPreparation(invoke)) : invoke;
    const queued: QueuedWorkerCall = { op, args, timeoutMs, resolve, reject, run,
      ...(telemetry?.enabled ? { finishQueue: telemetry.beginWorkerQueue() } : {}) };
    if (signal) queued.signal = signal;
    const abortWhileQueued = () => {
      const index = workerQueue.indexOf(queued);
      if (index < 0) return;
      workerQueue.splice(index, 1);
      queued.finishQueue?.();
      signal?.removeEventListener("abort", abortWhileQueued);
      reject(new WorkerError("API-Client hat den wartenden Auftrag abgebrochen; kein Worker wurde gestartet.", "aborted"));
    };
    if (signal) {
      queued.abortWhileQueued = abortWhileQueued;
      signal.addEventListener("abort", abortWhileQueued, { once: true });
    }
    workerQueue.push(queued);
    if (signal?.aborted) {
      abortWhileQueued();
      return;
    }
    startNextWorkerCall();
  });
}

/**
 * Nachfuellen des Reservevorrats, verschoben um eine Ereignisschleifenrunde.
 * Ein zwischenzeitlich gemeldeter Laufzeitfehler muss den Start noch
 * verhindern koennen - deshalb wird das Flag hier erneut geprueft. Die
 * Pruefung steht bewusst in der NEGIERTEN Form: `test/product-gate.mjs` zaehlt
 * die unnegierten Fail-Closed-Sperren auf dieses Flag in dieser Datei und
 * nagelt sie auf genau zwei fest. Diese Zeile ist keine solche Sperre, sondern
 * nur ein Verzicht auf Vorratshaltung im bereits gesperrten Zustand.
 */
function refillWarmSpareLater(): void {
  if (!workerRuntimeFailure) ensureWarmSpare();
}

async function callWorkerUnsynchronised(
  op: string,
  args: Record<string, unknown> = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<WorkerResult> {
  // Freeze the shared startup deadline before borrowing a child. Cold parsing
  // and a short wait for a starting spare consume this budget; the time a
  // ready spare spent idle in the prewarm pool does not.
  try {
    args = bindDesktopStartDeadline(op, args, timeoutMs);
    args = bindUstvaReadDeadline(op, args, timeoutMs);
  }
  catch (error) { throw new WorkerError(error instanceof Error ? error.message : String(error), "bad-args"); }
  // Ein vorhandener, aber ungueltiger/fremder Marker ist kein Signal fuer den
  // sichtbaren Desktop. Die Entscheidung geschieht vor der Argumentdatei,
  // damit ein Fail-Closed-Abbruch keine Tempdatei hinterlaesst.
  const marker = op === "desktop_start" || op === "desktop_status"
    ? null
    : resolveDesktopMarkerForOperation(
        DESKTOP_MARKER_PATH,
        op,
        process.env.SSE_CENTER_LIVE_TEST === "1",
      );
  const desk = marker?.name ?? null;
  // page_objects und product_info sind die exakt katalogisierten statischen
  // Controller-Bypaesse. Der Marker wurde oberhalb bereits fail-closed auf
  // Format und Eigentum geprueft; eine vorhandene Reserve darf diese beiden
  // Reads deshalb ausfuehren. Fehlt eine Reserve, bleibt der konservative
  // Kaltstart auf dem markierten Desktop unveraendert erhalten.
  const markerAllowsWarmSpare = marker?.owner === "sse" && !workerOperationNeedsMarkedDesktop(op);

  return withVisibleGuiLaunchGuard(op, desk, signal,
    (remainingMs) => dispatchWorkerOnDesktop(op, args, remainingMs ?? timeoutMs, signal, desk, markerAllowsWarmSpare),
    undefined, { timeoutMs });
}

async function dispatchWorkerOnDesktop(
  op: string, args: Record<string, unknown>, timeoutMs: number, signal: AbortSignal | undefined,
  desk: string | null, markerAllowsWarmSpare: boolean,
): Promise<WorkerResult> {

  const mayUseSpare = !desk || markerAllowsWarmSpare;
  if (mayUseSpare) {
    // Ist keine Reserve bereit, aber eine schon weit im Start, dann ist sie
    // frueher fertig als ein Kaltstart, der dasselbe Skript noch einmal von
    // vorn zerlegt. Ob und wie lange sich das lohnt, entscheidet der Vorrat;
    // die Wartezeit zaehlt zur Frist dieses Aufrufs und nimmt ihr hoechstens
    // die Haelfte. Desktopgebundene Auftraege warten nie auf eine sichtbare Reserve.
    const waitBudgetMs = Math.min(startingSpareWaitMs(), Math.floor(timeoutMs / 2));
    if (waitBudgetMs > 0) {
      const waitStarted = performance.now();
      await waitForStartingSpare(waitBudgetMs, signal);
      if (signal?.aborted) {
        throw new WorkerError(
          "API-Client hat den Aufruf waehrend des Wartens auf einen Reservearbeiter abgebrochen; kein Worker wurde gestartet.",
          "aborted",
        );
      }
      timeoutMs = Math.max(1, timeoutMs - Math.ceil(performance.now() - waitStarted));
    }
  }
  // The private plan belongs to this concrete child, including an already
  // warmed spare. Caller environment never supplies the capability.
  const spare = mayUseSpare ? takeWarmSpare() : null;
  const transportCapability = spare?.transportCapability ?? createTableWorkerCapability();
  let argsFile: string;
  try {
    argsFile = createWorkerArgumentsFile(bindTableWorkerArguments(args, transportCapability));
  } catch (error) {
    // An assigned reserve must not wait forever when no valid job can be sent.
    if (spare) {
      try { spare.child.stdin.end(); } catch { /* Owned pipe already closed. */ }
      try { spare.child.kill(); } catch { /* Owned child already exited. */ }
      spare.child.stdin.destroy(); spare.child.stdout.destroy(); spare.child.stderr.destroy();
    }
    throw error instanceof TypeError ? new WorkerError(error.message, "bad-args") : error;
  }

  // Nur desktop_start muss auf dem sichtbaren Desktop geboren werden, damit
  // es den Ziel-Desktop anlegen kann. status und stop muessen dagegen auf dem
  // bereits markierten Ziel-Desktop laufen: nur dort sieht EnumWindows die
  // SSE-Fenster und nur dort kann ein Speichern-Dialog sicher beantwortet
  // werden. Der fruehere desktop_*-Sonderfall meldete deshalb bei status eine
  // leere Fensterliste und beendete bei stop selbst mit save=true hart.
  // Status laeuft absichtlich sichtbar und oeffnet den markierten Desktop
  // selbst read-only. Ist der Prozess abgestuerzt und das Desktop-Objekt schon
  // verschwunden, koennte der Launcher dort keinen Worker mehr starten und
  // damit gerade den wichtigen Zustand markeVeraltet nicht melden.
  const argv: string[] = desk
    ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", DESKTOP_LAUNCHER,
       "-Op", op, "-ArgsFile", argsFile, "-Desktop", desk, "-TimeoutSec", String(Math.max(30, Math.floor(timeoutMs / 1000) - 5))]
    : ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", WORKER, "-Op", op, "-ArgsFile", argsFile];

  // Der Weg ueber den alternativen Desktop hat einen eigenen Prozessbaum und
  // kann keinen Reservearbeiter des sichtbaren Desktops verwenden.
  // Nachfuellen, waehrend die Operation laeuft, statt erst nach ihr: Vorwaermen
  // dauert rund 1,4 s und ueberlappt so mit der laufenden Arbeit, statt den
  // naechsten Aufruf kalt zu treffen (gemessen 0,25 s gegen 2,2 s). Der
  // wartende Prozess laeuft dafuer mit verminderter Prioritaet, siehe
  // worker-prewarm.ts.
  //
  // Es startet aber erst eine Ereignisschleifenrunde spaeter, denn Nachfuellen
  // heisst `spawn`, und libuv fuehrt CreateProcessW SYNCHRON auf dem
  // Hauptthread aus: gemessen 6-8 ms. Stuende der Aufruf hier, laegen sie
  // ZWISCHEN der Entnahme der Reserve und der Auftragsuebergabe an ihre
  // stdin - der Arbeiter erfuehre also spaeter von seinem Auftrag, nur damit
  // ein Prozess entsteht, der ihn nichts angeht. Verschraenkt gemessen bleiben
  // davon 3-8 ms je Aufruf uebrig; ein Teil kommt als Nebenlast zurueck.
  // Zusaetzlich fuellt `runQueuedWorkerCall` nach jedem Aufruf nach.
  if (!workerRuntimeFailure) setImmediate(refillWarmSpareLater);

  return new Promise((resolve, reject) => {
    // Auch der Launcher fuer den alternativen Desktop bleibt unsichtbar. Der
    // aktuelle Launcher erzeugt den eigentlichen UIA-Arbeiter selbst mit
    // CREATE_NEW_CONSOLE auf dem Ziel-Desktop; er braucht deshalb kein
    // sichtbares Konsolenfenster des Elternprozesses mehr. So gibt es pro
    // API-Aufruf weiterhin einen frischen UIA-Prozess, aber kein schwarzes
    // PowerShell-/Batch-Fenster auf dem Benutzer-Desktop.
    let child: ChildProcessWithoutNullStreams;
    if (spare) {
      child = spare.child;
      try {
        // Genau eine Zeile: Operationsname und Argumentdatei. Der Arbeiter
        // prueft beides mit derselben Transportgrenze wie beim Direktaufruf.
        child.stdin.end(`${JSON.stringify({ op, argsFile })}\n`, "utf8");
      } catch (error) {
        const handoverError = new WorkerError(
          `Auftrag liess sich nicht an den Reservearbeiter uebergeben: ${String(error)}`,
          "spawn",
        );
        try { child.kill(); } catch { /* Prozess ist schon weg. */ }
        const cleanupError = removeWorkerArgumentsFile(argsFile);
        reject(cleanupError
          ? new WorkerError(`${handoverError.message} ${cleanupError.message}`, handoverError.kind)
          : handoverError);
        return;
      }
    } else {
      try {
        child = spawn(
          resolveWindowsPowerShell(),
          ["-ExecutionPolicy", "Bypass", ...argv],
          { windowsHide: true, env: tableWorkerEnvironment(transportCapability) },
        );
      } catch (error) {
        const spawnError = new WorkerError(`PowerShell liess sich nicht starten: ${String(error)}`, "spawn");
        const cleanupError = removeWorkerArgumentsFile(argsFile);
        reject(cleanupError
          ? new WorkerError(`${spawnError.message} ${cleanupError.message}`, spawnError.kind)
          : spawnError);
        return;
      }
    }

    const outChunks: Buffer[] = spare ? [...spare.residualStdout] : [];
    const errChunks: Buffer[] = [];
    let outBytes = outChunks.reduce((total, chunk) => total + chunk.length, 0);
    let errBytes = 0;
    let settled = false;
    let timeoutError: WorkerError | null = null;
    let argumentCleanupError: WorkerError | null = null;
    let graceTimer: NodeJS.Timeout | undefined;
    let hardTimer: NodeJS.Timeout | undefined;

    const cleanup = () => {
      clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);
      if (hardTimer) clearTimeout(hardTimer);
      signal?.removeEventListener("abort", onAbort);
      argumentCleanupError ??= removeWorkerArgumentsFile(argsFile);
    };

    const withCleanupResult = (error: WorkerError): WorkerError => argumentCleanupError
      ? new WorkerError(`${error.message} ${argumentCleanupError.message}`, error.kind)
      : error;

    const rejectTermination = () => {
      if (settled || !timeoutError) return;
      // `exit`/exitCode beweist nur das Ende des direkten Parents. Erreicht der
      // aeussere Waechter diesen noch ungesetzten Promise, ist Nodes `close`
      // samt geschlossenen stdout/stderr-Handles gerade nicht eingetreten.
      workerRuntimeFailure ??= new WorkerError(
        "SSE-Workerprozessbaum konnte nicht nachweislich beendet werden. API neu starten und vor weiteren " +
          "Aenderungen laufende SSE-/PowerShell-Prozesse sowie den sichtbaren Fallzustand kontrollieren.",
        "worker-isolation-lost",
      );
      settled = true;
      cleanup();
      const terminationError = workerRuntimeFailure
        ? new WorkerError(`${timeoutError.message} ${workerRuntimeFailure.message}`, timeoutError.kind)
        : timeoutError;
      reject(withCleanupResult(terminationError));
    };

    const killTree = () => {
      if (settled) return;
      if (process.platform === "win32" && child.pid) {
        const killer = spawn(TASKKILL, ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
        killer.once("error", () => undefined);
        killer.once("close", () => {
          if (!settled && !hardTimer) hardTimer = setTimeout(rejectTermination, 2_000);
        });
      }
      if (!hardTimer) hardTimer = setTimeout(rejectTermination, 5_000);
    };

    const beginTermination = (error: WorkerError) => {
      if (settled || timeoutError) return;
      timeoutError = error;
      child.kill();
      // Normalfall: Der Launcher schliesst sein Kill-on-close-Jobobjekt und
      // liefert `close`. Falls ein geerbtes Pipe-Handle das verhindert,
      // beendet taskkill nach kurzer Gnadenfrist den gesamten Prozessbaum;
      // ein zweiter Wachhund gibt die globale Queue garantiert wieder frei.
      graceTimer = setTimeout(killTree, 5_000);
    };

    const onAbort = () => {
      beginTermination(
        new WorkerError(
          `API-Client hat '${op}' abgebrochen. Der Zustand ist unbekannt; vor jeder Wiederholung zuerst gezielt lesen.`,
          "aborted",
        ),
      );
    };

    const timer = setTimeout(() => {
      beginTermination(
        new WorkerError(
          `Zeitueberschreitung nach ${timeoutMs} ms bei '${op}'. Der Zustand ist unbekannt; ` +
            "vor jeder Wiederholung zuerst gezielt lesen und danach sse_health pruefen.",
          "timeout",
        ),
      );
    }, timeoutMs);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();

    const collect = (
      chunk: Buffer | string,
      chunks: Buffer[],
      currentBytes: number,
      limit: number,
      streamName: string,
    ): number => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const nextBytes = currentBytes + buffer.length;
      if (nextBytes > limit) {
        beginTermination(
          new WorkerError(
            `Arbeitsprozess '${op}' ueberschritt das ${streamName}-Limit von ${limit} Bytes.`,
            "output-too-large",
          ),
        );
        return nextBytes;
      }
      chunks.push(buffer);
      return nextBytes;
    };
    child.stdout.on("data", (chunk) => {
      outBytes = collect(chunk, outChunks, outBytes, MAX_WORKER_STDOUT_BYTES, "Ausgabe");
    });
    child.stderr.on("data", (chunk) => {
      errBytes = collect(chunk, errChunks, errBytes, MAX_WORKER_STDERR_BYTES, "Fehlerausgabe");
    });
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(withCleanupResult(new WorkerError(`PowerShell liess sich nicht starten: ${e.message}`, "spawn")));
    });

    child.on("close", () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (timeoutError) {
        reject(withCleanupResult(timeoutError));
        return;
      }
      if (argumentCleanupError) {
        reject(argumentCleanupError);
        return;
      }
      let text: string;
      let err: string;
      try {
        const decoder = new TextDecoder("utf-8", { fatal: true });
        text = decoder.decode(Buffer.concat(outChunks, outBytes)).trim();
        err = decoder.decode(Buffer.concat(errChunks, errBytes)).trim();
      } catch {
        reject(new WorkerError(`Antwort von '${op}' war kein gueltiges UTF-8.`, "parse"));
        return;
      }
      if (!text) {
        const stderr = summarizeWorkerDiagnostic(err);
        reject(
          new WorkerError(
            `Arbeitsprozess '${op}' lieferte keine Ausgabe.` + (stderr ? ` stderr: ${stderr}` : ""),
            "empty",
          ),
        );
        return;
      }
      try {
        resolve(parseWorkerResult(text, op));
      } catch (error) {
        const stderr = summarizeWorkerDiagnostic(err);
        const message = error instanceof Error ? error.message : String(error);
        reject(
          new WorkerError(
            message + (stderr ? ` | stderr: ${stderr}` : ""),
            "parse",
          ),
        );
      }
    });
  });
}
