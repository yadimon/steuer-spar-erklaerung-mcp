import { setMaxListeners } from "node:events";
import { realpathSync } from "node:fs";
import type { Server } from "node:http";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { SseApiOperation, WorkerResult } from "./api-contract.js";
import {
  environmentForExplicitApiConfig,
  loadApiServerConfig,
  SSE_API_CONFIG_ENVIRONMENT_KEYS,
} from "./api-config.js";
import { createApiExecutor } from "./api-executor.js";
import { createSseApiServer, listenSseApiServer } from "./api-server.js";
import { callWorker } from "./worker.js";
import {
  enableWorkerPrewarm,
  isWarmSpareReady,
  lastPrewarmFailure,
  shutdownWarmSpare,
  warmSparePoolStatus,
} from "./worker-prewarm.js";
import { configurationFingerprint } from "./workspace-status.js";
import {
  SSE_EXPECTED_API_BASE_URL,
  SSE_EXPECTED_API_CONFIGURATION_FINGERPRINT,
} from "./api-supervisor-contract.js";
import { withCombinedAbortSignal } from "./abort.js";
import { readFileBounded } from "./bounded-files.js";
import { createRotatingJsonlLogger } from "./jsonl-logger.js";
import { createQtNativeRuntime, type QtNativeRuntimeDependencies } from "./qt-native-runtime.js";
import { withQtNativeLifecycle } from "./qt-native-worker.js";
import { loadProductProfile } from "./product-profiles.js";
import type { ScenarioExecutor } from "./scenario.js";

export const MAX_SCREENSHOT_IMAGE_BYTES = 20 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface ApiShutdownLifecycle {
  requestShutdown: () => void;
  closed: Promise<void>;
  dispose: () => void;
}

export interface ApiShutdownOptions {
  forceAfterMs?: number;
  registerProcessSignals?: boolean;
}

export interface ApiRuntimeOverrides {
  caseDir?: string;
  /** Internal test seam; cannot be supplied through the API or its configuration file. */
  qtNativeDependencies?: QtNativeRuntimeDependencies;
  worker?: ScenarioExecutor;
}

export interface ApiRuntimeReady {
  baseUrl: string;
  configPath: string;
  caseDirectoryConfigured: boolean;
}

/**
 * Installiert genau einen kontrollierten Shutdown-Pfad fuer Prozesssignale.
 *
 * Der gemeinsame AbortSignal ist absichtlich ein Fan-out-Signal fuer alle
 * laufenden bzw. wartenden API-Aufrufe. Seine Listener werden je Aufruf wieder
 * entfernt; eine unbegrenzte Listenerzahl verhindert hier nur eine falsche
 * MaxListeners-Leakwarnung bei vielen gleichzeitig wartenden Aufrufen.
 */
export function installApiShutdown(
  server: Server,
  shutdown: AbortController,
  log: (record: Record<string, unknown>) => void,
  options: ApiShutdownOptions = {},
): ApiShutdownLifecycle {
  const forceAfterMs = options.forceAfterMs ?? 10_000;
  if (!Number.isFinite(forceAfterMs) || forceAfterMs < 1) {
    throw new Error("forceAfterMs muss eine positive Zahl sein.");
  }
  setMaxListeners(0, shutdown.signal);
  const safeLog = (record: Record<string, unknown>): void => {
    try { log(record); } catch { /* Shutdown und Socket-Cleanup haben Vorrang vor Diagnose. */ }
  };

  let closing = false;
  let completed = false;
  let forceTimer: NodeJS.Timeout | undefined;
  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolvePromise) => { resolveClosed = resolvePromise; });

  const disposeSignals = () => {
    process.off("SIGINT", requestShutdown);
    process.off("SIGTERM", requestShutdown);
  };
  const finish = (error?: Error | null) => {
    if (completed) return;
    completed = true;
    if (forceTimer) clearTimeout(forceTimer);
    disposeSignals();
    safeLog({
      event: "shutdown-complete",
      ...(error ? { errorName: error.name, message: error.message } : {}),
    });
    resolveClosed();
  };
  const requestShutdown = () => {
    if (closing) return;
    closing = true;
    process.exitCode = 0;
    disposeSignals();
    safeLog({ event: "shutdown-requested" });
    shutdown.abort(new Error("SSE-API wird kontrolliert beendet."));

    server.close((error) => finish(error));
    // Seit Node 18 verfuegbar; nach server.close aufrufen, damit keine neue
    // Verbindung zwischen beiden Schritten dem Schliessen entgeht.
    server.closeIdleConnections();
    forceTimer = setTimeout(() => {
      if (completed) return;
      safeLog({ event: "shutdown-forced", afterMs: forceAfterMs });
      server.closeAllConnections();
    }, forceAfterMs);
    forceTimer.unref();
  };

  if (options.registerProcessSignals !== false) {
    process.once("SIGINT", requestShutdown);
    process.once("SIGTERM", requestShutdown);
  }
  return {
    requestShutdown,
    closed,
    dispose: () => {
      disposeSignals();
      if (forceTimer) clearTimeout(forceTimer);
    },
  };
}

/**
 * Haengt ein Kontrollbild nur aus dem konfigurierten Ergebnisbereich an.
 * Ein verschwundenes Bild oder ein alter direkter API-Pfad ausserhalb dieses
 * Bereichs darf den bereits erfolgreichen Worker-Aufruf nicht nachtraeglich
 * in einen 502-Fehler verwandeln; in diesem Fall bleibt das strukturierte
 * Ergebnis erhalten und nur der optionale Bildanhang fehlt.
 */
export function attachScreenshotImage(
  resultDir: string,
  operation: SseApiOperation,
  args: Record<string, unknown>,
  result: WorkerResult,
): WorkerResult {
  if (operation !== "screenshot" || args.includeImage !== true || result.ok === false) return result;
  const shot = result.shot as { path?: unknown } | undefined;
  const path = typeof shot?.path === "string" ? shot.path : "";
  if (!path) return result;
  try {
    const safeRoot = realpathSync(resultDir);
    const imagePath = realpathSync(path);
    const fromRoot = relative(safeRoot, imagePath);
    if (fromRoot.startsWith("..") || isAbsolute(fromRoot)) {
      return {
        ...result,
        imageReadError: "Kontrollbild liegt ausserhalb des konfigurierten Ergebnisbereichs; Bildinhalt wurde nicht gelesen.",
      };
    }
    const bytes = readFileBounded(imagePath, MAX_SCREENSHOT_IMAGE_BYTES);
    if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
      return {
        ...result,
        imageReadError: "Kontrollbild besitzt keine gueltige PNG-Signatur; Bildinhalt wurde nicht angehaengt.",
      };
    }
    return { ...result, imageBase64: bytes.toString("base64") };
  } catch {
    return {
      ...result,
      imageReadError: "Kontrollbild konnte nach erfolgreichem Worker-Aufruf nicht gelesen werden; Ergebnis bleibt erhalten.",
    };
  }
}

export async function runApiRuntime(
  configPath?: string,
  overrides: ApiRuntimeOverrides = {},
): Promise<ApiRuntimeReady> {
  const runtimeEnvironment = configPath
    ? environmentForExplicitApiConfig(configPath)
    : { ...process.env };
  if (overrides.caseDir) runtimeEnvironment.SSE_CASE_DIR = overrides.caseDir;
  const config = loadApiServerConfig(runtimeEnvironment);
  const expectedConfigurationFingerprint = process.env[SSE_EXPECTED_API_CONFIGURATION_FINGERPRINT];
  const expectedBaseUrl = process.env[SSE_EXPECTED_API_BASE_URL];
  delete process.env[SSE_EXPECTED_API_CONFIGURATION_FINGERPRINT];
  delete process.env[SSE_EXPECTED_API_BASE_URL];
  const configIdentity = configurationFingerprint(config);
  const configuredHost = config.host === "::1" ? "[::1]" : config.host;
  const configuredBaseUrl = `http://${configuredHost}:${config.port}`;
  if (
    expectedConfigurationFingerprint !== undefined &&
    (!/^[0-9a-f]{64}$/u.test(expectedConfigurationFingerprint) ||
      expectedConfigurationFingerprint !== configIdentity)
  ) {
    throw new Error("Supervisor-Startvertrag stimmt nicht mit der gelesenen API-Konfiguration ueberein.");
  }
  if (expectedBaseUrl !== undefined && expectedBaseUrl !== configuredBaseUrl) {
    throw new Error("Supervisor-Startvertrag stimmt nicht mit dem gelesenen API-Endpunkt ueberein.");
  }
  const explicitConfigEnvironment = configPath ? runtimeEnvironment : undefined;
  if (explicitConfigEnvironment) {
    for (const key of SSE_API_CONFIG_ENVIRONMENT_KEYS) delete process.env[key];
    process.env.SSE_API_CONFIG = config.configPath;
  }
  process.env.SSE_PROFILE_ID = config.profileId;
  if (config.caseDir) process.env.SSE_CASE_DIR = config.caseDir;
  if (config.sseExecutable) process.env.SSE_EXECUTABLE = config.sseExecutable;
  if (config.operateExperimental === true) process.env.SSE_OPERATE_EXPERIMENTAL = "1";
  const shutdown = new AbortController();

  const worker = async (operation: SseApiOperation, args: Record<string, unknown>, timeoutMs?: number, signal?: AbortSignal) => {
    const result = await withCombinedAbortSignal([signal, shutdown.signal], (combinedSignal) =>
      (overrides.worker ?? callWorker)(operation, args, timeoutMs, combinedSignal));
    return attachScreenshotImage(config.resultDir, operation, args, result);
  };
  const native = config.qtNativeRuntime
    ? createQtNativeRuntime(config, loadProductProfile(config.profileId), shutdown.signal, overrides.qtNativeDependencies)
    : undefined;
  // With the full native package the normal journey needs no worker. Keep
  // PowerShell on demand for unsupported variants instead of starting a pool.
  const prewarmWorkers = !native?.uia;
  const execute = createApiExecutor(config, native ? withQtNativeLifecycle(worker, native) : worker,
    native ? { qtNativeClientFor: native.client, nativeDesktopStatus: native.desktopStatus,
      ...(native.uia ? { nativeUia: native.uia } : {}),
      nativeDesktopStart: native.desktopStart, nativeDesktopStop: native.desktopStop, nativeProduct: native.product,
      nativeLaunch: native.launchVisible, nativeLaunchProbe: native.launchProbe, nativeClose: native.closeVisible } : {});

  const logDir = join(dirname(config.configPath), "logs");
  const logPath = join(logDir, "api.jsonl");
  const maxLogBytes = 5 * 1024 * 1024;
  const { log } = createRotatingJsonlLogger({ logPath, maxBytes: maxLogBytes });

  let lifecycle: ApiShutdownLifecycle;
  const server = createSseApiServer({
    execute,
    log,
    requestShutdown: () => lifecycle.requestShutdown(),
    configurationFingerprint: configIdentity,
    ...(prewarmWorkers ? {
      prewarmStatus: () => ({ ready: isWarmSpareReady(), failure: lastPrewarmFailure(), poolTarget: warmSparePoolStatus().target }),
    } : {}),
  });
  lifecycle = installApiShutdown(server, shutdown, log);
  try { await listenSseApiServer(server, config.host, config.port); }
  catch (error) {
    lifecycle.dispose();
    try { await native?.close(); } catch { /* Preserve the listen error; the stopped runtime retains unresolved owners. */ }
    throw error;
  }
  // Der Reservearbeiter darf den beendeten Server nicht ueberleben.
  shutdown.signal.addEventListener("abort", shutdownWarmSpare, { once: true });
  // Erst nach dem erfolgreichen Binden vorwaermen: bei einem Portkonflikt
  // waere der Reservearbeiter sofort wieder ueberfluessig. Die Umgebung
  // (Profil-Id, Programmpfad, Fallordner) steht zu diesem Zeitpunkt fest.
  if (prewarmWorkers) enableWorkerPrewarm();
  log({ event: "ready", host: config.host, port: config.port });
  return {
    baseUrl: configuredBaseUrl,
    configPath: config.configPath,
    caseDirectoryConfigured: Boolean(config.caseDir),
  };
}
