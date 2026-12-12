import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { win32 } from "node:path";
import { unsupportedLoaderMode } from "./native-loader-mode.js";
import type { WorkerResult } from "./api-contract.js";
import { desktopMarkerPath, DesktopMarkerError, resolveDesktopMarkerForOperation, type DesktopMarker } from "./desktop-marker.js";
import { projectSimpleDialogList } from "./native-desktop-status.js";
import { nativeProductPath, nativeProductStatus, type NativeProductOptions, type ProductInventory } from "./native-product-contract.js";
import { projectNativeInstances } from "./native-product-instances.js";
import { parseNativeRestore, restoreArguments } from "./native-product-restore.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { isNativeTipsWindow } from "./native-tips-window.js";
import { isSystemOverlay } from "./qt-native-projections.js";

export type { NativeProductOperation, NativeProductOptions, ProductInventory } from "./native-product-contract.js";

const titled = (w: ProductInventory["windows"][number]) =>
  ({ ...w, titleFingerprint: createHash("sha256").update(w.title).digest("hex").toUpperCase() });

function failure(kind = "native-contract", unknown = false) {
  return new QtNativeTransportError("Die native Produktabfrage konnte nicht sicher abgeschlossen werden.", kind, unknown);
}

function identity(file: ProductInventory["executable"], profile: ProductProfile) {
  if (!file.exists) return { ...file, supported: false, reason: "Programmdatei existiert nicht." };
  const name = win32.basename(file.path), folder = win32.basename(win32.dirname(file.path));
  const fileNameOk = name.toLowerCase() === profile.executable.name.toLowerCase();
  const folderOk = folder.toLowerCase() === profile.executable.installationFolderName.toLowerCase();
  const fallback = /^\s*(\d+)/u.exec(file.fileVersion)?.[1];
  const major = file.fileMajor || (fallback ? Number(fallback) : null);
  const supported = fileNameOk && folderOk && major === profile.engineFileMajor;
  const reason = !fileNameOk ? "Dateiname '" + name + "' ist nicht " + profile.executable.name + "."
    : !folderOk ? "Installationsordner '" + folder + "' ist nicht " + profile.executable.installationFolderName + "."
    : major !== profile.engineFileMajor ? "Engine-Hauptversion '" + (major ?? "") + "' ist nicht " + profile.engineFileMajor + "."
      : profile.product + " verifiziert.";
  return { ...file, folder, supported, reason, taxYear: profile.taxYear, expectedFileMajor: profile.engineFileMajor,
    fileMajor: major, fileMajorSource: file.fileMajor ? "FileMajorPart" : "FileVersion-fallback" };
}

function buildDrift(profile: ProductProfile, versionText = "") {
  const verified = profile.verifiedBuild, current = versionText.replace(/[^0-9.,]/gu, "").replaceAll(",", ".");
  return { verified, current, drifted: !verified || verified !== current };
}

function health(state: ProductInventory, profile: ProductProfile, supported: Set<number>) {
  const { windows, canary, title } = state;
  if (!supported.size) return { running: false, windows: [], buildDrift: buildDrift(profile),
    note: state.processes.length ? "Keine unterstuetzte Instanz von '" + profile.product + "'. Andere Produktprofile werden nicht gesteuert."
      : profile.product + " laeuft nicht." };
  // The full worker owns dialog classification, multi-process CPU/title selection
  // and startup states. A canary must target the first window in stable area order.
  const main = windows[0];
  if (supported.size !== 1 || !main || !(main.w >= 900 || main.minimiert)
    || !/SteuerSparErklärung/iu.test(main.title) || !/^Qt\d+QWindowIcon$/u.test(main.cls)
    || windows.slice(1).some(w => !(isSystemOverlay({ ...w, class: w.cls }) && !w.title)
      && !isNativeTipsWindow(w))) return undefined;
  // MainWindowTitle can be empty (for example, when a Windows input indicator
  // is the first unowned window), but a non-empty title must belong to this set.
  if (!canary || canary.hwnd !== main.hwnd || (canary.ok && canary.ms > 1500)
    || (title && !windows.some(window => window.title === title))) throw failure();
  const process = state.processes.find(p => p.pid === main.pid)!;
  if (!process.image.exists) throw failure();
  const ticks = BigInt(process.cpuTicks), tenths = ticks / 1000000n, remainder = ticks % 1000000n;
  const roundUp = remainder > 500000n || (remainder === 500000n && tenths % 2n === 1n);
  const advice = main.hung
    ? "Fenster haengt. Zielinstanz, Dialoge und ungespeicherten Zustand zuerst pruefen. "
      + "SSE nur nach ausdruecklichem Neustartauftrag kontrolliert schliessen und mit sse_launch starten; sse_api_control steuert nur die API."
    : !canary.ok
      ? "Traege UIA-Antwort. Zielinstanz, Dialoge und ungespeicherten Zustand zuerst pruefen. "
        + "Ein langsamer Read erlaubt keinen automatischen Neustart; ein ausdruecklicher SSE-Neustartauftrag ist von sse_api_control fuer die API getrennt."
      : "gesund";
  return { running: true, backend: "win32-uia", pid: main.pid, cpuSec: Number(tenths + BigInt(roundUp)) / 10, title,
    buildDrift: buildDrift(profile, process.image.fileVersion), canaryOk: canary.ok, canaryMs: canary.ms, dialogs: [], advice,
    windows: windows.map(titled) };
}

export async function projectNativeProduct(value: unknown, marker: DesktopMarker | null, options: NativeProductOptions) {
  const state = nativeProductStatus.parse(value), { operation, profile } = options;
  if (state.operation !== operation || state.loaderBuildIdentity !== options.package.manifest.buildIdentity
    || state.executable.path !== options.executable || state.marker?.name !== marker?.name || state.marker?.pid !== marker?.pid
    || state.marker?.owner !== marker?.owner || state.marker?.schemaVersion !== marker?.schemaVersion)
    throw failure("native-binding");
  if (new Set(state.processes.map(p => p.pid)).size !== state.processes.length
    || new Set(state.windows.map(w => w.hwnd)).size !== state.windows.length
    || state.windows.some((w, index, list) => index > 0 && w.w * w.h > list[index - 1]!.w * list[index - 1]!.h)
    || (operation !== "health" && state.canary) || (operation === "product_info" && state.windows.length)) throw failure();
  const supported = new Set<number>();
  const processes = state.processes.map(p => {
    const file = identity(p.image, profile);
    if (file.supported) supported.add(p.pid);
    const same = p.image.path.toLowerCase() === options.executable.toLowerCase();
    const installed = state.executable;
    if (same && (p.image.exists !== installed.exists || (p.image.exists && installed.exists
      && (p.image.fileMajor !== installed.fileMajor || p.image.fileVersion !== installed.fileVersion
        || p.image.productName !== installed.productName || p.image.companyName !== installed.companyName)))) throw failure("native-binding");
    const eligible = p.image.exists && same && p.image.fileMajor === profile.engineFileMajor;
    if (p.eligible !== eligible || (p.commandRead && (!eligible || operation !== "instances")) || (!p.commandRead && p.commandCase !== null))
      throw failure("native-binding");
    return { pid: p.pid, processName: p.name, path: file.path, supported: file.supported, reason: file.reason,
      fileMajor: file.exists ? file.fileMajor : null, fileMajorSource: file.exists ? file.fileMajorSource : null,
      fileVersion: file.exists ? file.fileVersion : null, folder: file.exists ? file.folder : null,
      productName: file.exists ? file.productName : null, taxYear: file.supported ? profile.taxYear : null };
  }).sort((a, b) => a.pid - b.pid);
  const common = { ok: true, backend: "win32", nativeMs: state.loaderMs, profileId: profile.id,
    product: profile.product, taxYear: profile.taxYear, ignoredRunning: processes.filter(p => !p.supported) };
  if (operation === "product_info") {
    const catalog = profile.pageObjectsCatalog, file = identity(state.executable, profile);
    const years = [...new Set([profile.taxYear, ...(profile.additionalCaseYears.einurvor ?? [])])].sort((a, b) => a - b);
    return { ...common, profileStatus: profile.status, operationAccess: profile.operationAccess, engineFileMajor: profile.engineFileMajor,
      supportedCaseYears: { einurvor: years }, defaultExecutable: file, buildDrift: buildDrift(profile, file.exists ? file.fileVersion : ""),
      catalogCompatibility: { compatible: catalog.schemaVersion === 1 && catalog.product === profile.product && catalog.taxYear === profile.taxYear
        && catalog.engineFileMajor === profile.engineFileMajor && catalog.compatibility.executableName.toLowerCase() === profile.executable.name.toLowerCase()
        && catalog.compatibility.installationFolderName.toLowerCase() === profile.executable.installationFolderName.toLowerCase(),
        taxYear: catalog.taxYear, engineFileMajor: catalog.engineFileMajor, executableName: catalog.compatibility.executableName,
        installationFolderName: catalog.compatibility.installationFolderName },
      workerInitializationMs: {}, interactionGuards: { lastInputInfoAvailable: state.lastInputInfoAvailable,
        windowSetFingerprint: true, noBlindRollbackAfterInterference: true }, supportedRunning: processes.filter(p => p.supported),
      policy: profile.policy };
  }
  if (state.processes.some(p => p.eligible !== supported.has(p.pid))) return undefined;
  if (state.windows.some(w => !supported.has(w.pid))) throw failure("native-binding");
  if (operation === "windows" || operation === "dialog_list") {
    if (marker || (options.args.process !== undefined && options.args.process !== "SSE")) return undefined;
    if (supported.size && state.windowCoordinates !== "system-aware") throw failure("native-binding");
    const metadata = { ok: true, backend: "win32", nativeMs: state.loaderMs };
    if (operation === "windows") return { ...metadata, windows: state.windows.map(titled) };
    const selected = state.windows.filter(w => options.args.pid === undefined || w.pid === options.args.pid);
    if (!selected.length) return { ...metadata, count: 0, windows: [], dialogs: [] };
    if (new Set(selected.map(w => w.pid)).size !== 1) return undefined;
    return projectSimpleDialogList(selected, metadata);
  }
  if (marker && (!marker.pid || !supported.has(marker.pid) || state.windows.some(w => w.pid !== marker.pid))) return undefined;
  const data = operation === "health" ? health(state, profile, supported) : await projectNativeInstances(state, options);
  return data && { ...common, ...data };
}

async function load(options: NativeProductOptions, marker: DesktopMarker | null, markerPath: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const { executable, operation, profile } = options;
    const restore = operation === "window_restore" ? restoreArguments(options) : undefined;
    const child = execFile(options.package.loaderPath, ["--stdin"], {
      windowsHide: true, encoding: "buffer", maxBuffer: 2 * 1024 * 1024, timeout: options.timeoutMs, signal: options.signal,
    }, (error, stdout, stderr) => {
      const decode = (buffer: Buffer): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
      const uncertain = !!(restore && marker && child.pid);
      if (error) {
        if (error.killed || options.signal?.aborted) return reject(failure(options.signal?.aborted ? "aborted" : "native-timeout", uncertain));
        if (unsupportedLoaderMode(error.code, error.signal, stdout.length, stderr)) return resolve(undefined);
        try {
          const diagnostic = decode(stderr) as { kind?: string; error?: string };
          if (!restore && diagnostic.kind === "unsupported-product-state") return resolve(undefined);
          if (["worker-busy", "worker-isolation-lost", "desktop-marker-invalid", "ownership"].includes(diagnostic.kind ?? ""))
            return reject(failure(diagnostic.kind));
        } catch { /* Do not forward native diagnostics or private paths. */ }
        return reject(failure("native-binding", uncertain));
      }
      try { resolve(decode(stdout)); } catch { reject(failure("native-contract", uncertain)); }
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(JSON.stringify({ mode: "product-status", operation, markerPath, marker, executable, ...restore, profile: {
      product: profile.product, taxYear: profile.taxYear, engineFileMajor: profile.engineFileMajor, executable: profile.executable,
      startModes: profile.startModes, additionalCaseYears: profile.additionalCaseYears,
    } }));
  });
}

export async function executeNativeProduct(options: NativeProductOptions): Promise<WorkerResult | undefined> {
  const start = performance.now();
  const restore = options.operation === "window_restore";
  let uncertain = false;
  try {
    if (options.signal?.aborted) throw failure("aborted");
    if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1 || options.timeoutMs > 60000) throw failure("native-deadline");
    const markerPath = desktopMarkerPath();
    if (!nativeProductPath.safeParse(markerPath).success || !nativeProductPath.safeParse(options.executable).success) return undefined;
    const readMarker = () => resolveDesktopMarkerForOperation(markerPath, options.operation, false);
    const marker = readMarker();
    // The existing desktop-status path owns the marked inventory, including any decision to decline.
    if ((options.operation === "windows" || options.operation === "dialog_list")
      && (marker || (options.args.process !== undefined && options.args.process !== "SSE"))) return undefined;
    if (restore && (options.timeoutMs < Number(options.args.waitMs ?? 800) + 600 || (marker && !marker.pid))) return undefined;
    const remaining = () => {
      if (options.signal?.aborted) throw failure("aborted");
      const ms = Math.floor(options.timeoutMs - (performance.now() - start));
      if (ms < 1) throw failure("native-timeout");
      return ms;
    };
    const raw = await load({ ...options, timeoutMs: remaining() }, marker, markerPath);
    uncertain = restore && raw !== undefined && marker !== null;
    const data: WorkerResult | undefined = raw === undefined ? undefined : restore ? parseNativeRestore(raw, marker, options)
      : await projectNativeProduct(raw, marker, { ...options, timeoutMs: remaining() });
    uncertain = restore && data?.mutationAttempted === true;
    remaining();
    if (JSON.stringify(readMarker()) !== JSON.stringify(marker)) throw failure("native-binding");
    return data && { ...data, ms: performance.now() - start };
  } catch (error) {
    const safe = error instanceof QtNativeTransportError || error instanceof DesktopMarkerError;
    uncertain ||= error instanceof QtNativeTransportError && error.outcomeUnknown;
    return { ok: false, backend: "win32", kind: options.signal?.aborted ? "aborted" : safe ? error.kind : "native-contract",
      ...(restore ? { outcomeUnknown: uncertain, reconciliationRequired: uncertain, retryable: false, physicalInputUsed: false } : {}),
      error: safe ? error.message : "Die native Produktabfrage ist unvollständig.", ms: performance.now() - start };
  }
}
