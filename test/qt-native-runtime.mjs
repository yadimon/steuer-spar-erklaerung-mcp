import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createExecutionTelemetry } from "../dist/execution-telemetry.js";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { parseQtNativeRuntimeConfig } from "../dist/qt-native-config.js";
import { loadQtNativePackage } from "../dist/qt-native-package.js";
import { nativeExecutorDependencies } from "../dist/qt-native-worker.js";
import { createQtNativeRuntime } from "../dist/qt-native-runtime.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { loadApiServerConfig } from "../dist/api-config.js";
import { configurationFingerprint } from "../dist/configuration-fingerprint.js";
import { createApiExecutor } from "../dist/api-executor.js";
import { QtNativeTransportError } from "../dist/qt-native-client.js";
import { startQtNativeBroker } from "../dist/qt-native-broker.js";
import { discoverQtNativeTarget, parseQtNativeDiscovery } from "../dist/qt-native-discovery.js";
import { DesktopMarkerError } from "../dist/desktop-marker.js";
import { executeNativeDesktopStatus, parseNativeDesktopStatus } from "../dist/native-desktop-status.js";
import { verifyNativeDesktopStartContract } from "./native-desktop-start-contract.mjs";
import { verifyNativeDesktopInventory } from "./native-desktop-inventory-contract.mjs";
import { verifyNativeDesktopStopContract } from "./native-desktop-stop-contract.mjs";
import { verifyBrokerExitOwnership } from "./qt-native-broker-failures.mjs";
import { verifyNativeRetirement } from "./qt-native-retirement.mjs";
import { parseApiOperationResult } from "../dist/result-contract.js";

await verifyNativeDesktopStartContract();
await verifyNativeDesktopStopContract();

const temporary = mkdtempSync(join(tmpdir(), "sse-native-runtime-"));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const profile = loadProductProfile("2025");
const nativeDirectory = join(temporary, "native");
mkdirSync(nativeDirectory);
const manifest = {
  schemaVersion: 1, startupAbi: 2, bridgeProtocol: 1, discoveryProtocol: 1, buildIdentity: `SSE_NATIVE_BRIDGE_V2:${"a".repeat(64)}`,
  profile: { id: profile.id, taxYear: profile.taxYear, engineFileMajor: profile.engineFileMajor,
    verifiedBuild: profile.verifiedBuild, qtVersion: profile.nativeQtVersion },
  loader: { file: "bridge-load.exe", sha256: digest("loader-fixture") },
  bridge: { file: "sse-qt-read.dll", sha256: digest("bridge-fixture") },
};
function packageConfig(value = manifest) {
  const bytes = Buffer.from(JSON.stringify(value));
  writeFileSync(join(nativeDirectory, "manifest.json"), bytes);
  return { directory: nativeDirectory, manifestSha256: digest(bytes) };
}
const configPath = join(temporary, "config.json");
const deferred = () => {
  let resolvePending, rejectPending;
  const promise = new Promise((resolvePromise, rejectPromise) => { resolvePending = resolvePromise; rejectPending = rejectPromise; });
  return { promise, resolve: resolvePending, reject: rejectPending };
};
const kind = expected => error => error instanceof QtNativeTransportError && error.kind === expected;

try {
  writeFileSync(join(nativeDirectory, "bridge-load.exe"), "loader-fixture");
  writeFileSync(join(nativeDirectory, "sse-qt-read.dll"), "bridge-fixture");
  const nativeConfig = packageConfig();
  assert.equal(parseQtNativeRuntimeConfig(undefined), undefined);
  assert.deepEqual(parseQtNativeRuntimeConfig(nativeConfig), nativeConfig);
  for (const invalid of [null, {}, { ...nativeConfig, extra: true }, { ...nativeConfig, directory: "relative" },
    { ...nativeConfig, directory: "\\\\server\\share" }, { ...nativeConfig, directory: `${temporary}\n` },
    { ...nativeConfig, manifestSha256: "A".repeat(64) }]) {
    assert.throws(() => parseQtNativeRuntimeConfig(invalid), /qtNativeRuntime/);
  }
  const nativePackage = loadQtNativePackage(nativeConfig, profile);
  // A legacy package remains valid for normal use. Mega requires native snapshot
  // comparison, so reject it before the interactive probe or the first mutation.
  const legacyMega = spawnSync(process.execPath, ["test/with-api.mjs", process.execPath, "--version"], {
    encoding: "utf8", windowsHide: true, timeout: 15_000,
    env: { ...process.env, SSE_PROFILE_ID: profile.id, SSE_TEST_INTERACTIVE_RECEIPTS: "1",
      SSE_TEST_NATIVE_PACKAGE: nativeConfig.directory, SSE_TEST_NATIVE_MANIFEST_SHA256: nativeConfig.manifestSha256,
      SSE_MEGA_RAW_REPORT: join(temporary, "legacy.json"), SSE_CASE_DIR: join(temporary, "cases") },
  });
  assert.equal(legacyMega.status, 1);
  assert.match(legacyMega.stderr, /vollständige native Paket mit sse-uia\.exe/u);
  const statusMarker = { schemaVersion: 1, owner: "sse", name: "Owned", pid: 99 };
  const statusOptions = { package: nativePackage, profile, timeoutMs: 1000 };
  const rawStatus = { ok: true, desktop: "Owned", pid: 99, reachable: true, additionalInstances: [], loaderBuildIdentity: manifest.buildIdentity, loaderMs: 1,
    process: { image: "C:\\Product\\Steuerjahr 2025\\SSE.exe", creationTime: "1", fileMajor: 31, fileVersion: profile.verifiedBuild, productName: "SSE" },
    windows: [{ hwnd: 42, pid: 99, x: 0, y: 0, w: 1200, h: 800, cls: "Qt692QWindowIcon", title: "Synthetic", hung: false, minimiert: false }] };
  const activeStatus = parseNativeDesktopStatus(rawStatus, statusMarker, statusOptions);
  assert.equal(activeStatus.aktiv, true); assert.equal(activeStatus.sseLaeuft, true); assert.equal(activeStatus.markeVeraltet, false);
  assert.equal(activeStatus.processIdentity.taxYear, 2025); assert.equal(activeStatus.fenster[0].titleFingerprint, digest("Synthetic").toUpperCase());
  const peer = { ...rawStatus.windows[0], hwnd: 43, pid: 100, title: "Second" };
  assert.deepEqual(parseNativeDesktopStatus({ ...rawStatus, additionalInstances: [peer] }, statusMarker, statusOptions).weitereInstanzen, [peer]);
  for (const additionalInstances of [[rawStatus.windows[0]], [{ ...peer, pid: 0 }], Array(256).fill(peer)])
    assert.throws(() => parseNativeDesktopStatus({ ...rawStatus, additionalInstances }, statusMarker, statusOptions));
  for (const patch of [{ fileMajor: 30 }, { image: "C:\\Product\\Steuerjahr 2024\\SSE.exe" }, { image: "C:\\Product\\Steuerjahr 2025\\Other.exe" }]) {
    const status = parseNativeDesktopStatus({ ...rawStatus, process: { ...rawStatus.process, ...patch } }, statusMarker, statusOptions);
    assert.equal(status.aktiv, false); assert.equal(status.markeVeraltet, true); assert.deepEqual(status.fenster, []);
  }
  for (const patch of [{ desktop: "Other" }, { pid: 98 }, { loaderBuildIdentity: "other" }, { reachable: false },
    { windows: [{ ...rawStatus.windows[0], pid: 98 }] }]) assert.throws(() => parseNativeDesktopStatus({ ...rawStatus, ...patch }, statusMarker, statusOptions));
  const absent = await executeNativeDesktopStatus({ ...statusOptions, readMarker: () => null });
  assert.equal(absent.ok, true); assert.equal(absent.aktiv, false); assert.equal(absent.markeVeraltet, false);
  assert.equal((await executeNativeDesktopStatus({ ...statusOptions, timeoutMs: 0, readMarker: () => null })).kind, "native-deadline");
  const cancelStatus = new AbortController(); cancelStatus.abort();
  assert.equal((await executeNativeDesktopStatus({ ...statusOptions, signal: cancelStatus.signal, readMarker: () => null })).kind, "aborted");
  let markerReads = 0;
  assert.equal((await executeNativeDesktopStatus({ ...statusOptions, readMarker: () => ++markerReads === 1 ? null : statusMarker })).kind, "native-binding");
  assert.equal((await executeNativeDesktopStatus({ ...statusOptions, readMarker: () => { throw new DesktopMarkerError("Malformed", "desktop-marker-invalid"); } })).kind,
    "desktop-marker-invalid");
  assert.equal(nativePackage.loaderPath, join(nativeDirectory, "bridge-load.exe"));
  assert.throws(() => loadQtNativePackage({ ...nativeConfig, manifestSha256: "0".repeat(64) }, profile), /digest mismatch/);
  assert.throws(() => loadQtNativePackage(nativeConfig, { ...profile, nativeQtVersion: "0.0.0" }), /compatibility/);
  assert.throws(() => loadQtNativePackage(nativeConfig, { ...profile, status: "experimental" }), /no supported/);
  assert.throws(() => loadQtNativePackage(packageConfig({ ...manifest, extra: true }), profile));
  assert.throws(() => loadQtNativePackage(packageConfig({ ...manifest, discoveryProtocol: undefined }), profile));
  assert.throws(() => loadQtNativePackage(packageConfig({ ...manifest, loader: { ...manifest.loader, file: "../loader.exe" } }), profile));
  packageConfig();
  writeFileSync(nativePackage.bridgePath, "tampered-fixture");
  assert.throws(() => loadQtNativePackage(nativeConfig, profile), /digest mismatch/);
  writeFileSync(nativePackage.bridgePath, "bridge-fixture");
  writeFileSync(configPath, JSON.stringify({ qtNativeRuntime: nativeConfig, sseExecutable: join(temporary, "SSE.exe") }));
  const config = loadApiServerConfig({ SSE_API_CONFIG: configPath });
  await verifyNativeDesktopInventory(config, statusOptions, statusMarker, rawStatus);
  assert.deepEqual(config.qtNativeRuntime, nativeConfig);
  assert.notEqual(configurationFingerprint(config), configurationFingerprint({ ...config, qtNativeRuntime: undefined }));
  assert.notEqual(configurationFingerprint(config), configurationFingerprint({ ...config, qtNativeRuntime: { ...nativeConfig, manifestSha256: "b".repeat(64) } }));
  assert.notEqual(configurationFingerprint(config), configurationFingerprint({ ...config, qtNativeRuntime: { ...nativeConfig, directory: temporary } }));
  assert.equal(configurationFingerprint(config), configurationFingerprint({ ...config, qtNativeRuntime: { ...nativeConfig, directory: resolve(nativeDirectory, ".") } }));
  writeFileSync(configPath, "{}");
  const legacy = loadApiServerConfig({ SSE_API_CONFIG: configPath, SSE_QT_NATIVE_RUNTIME: JSON.stringify(nativeConfig) });
  assert.equal(legacy.qtNativeRuntime, undefined, "An unrecognized environment variable must not enable native injection.");
  assert.equal(configurationFingerprint(legacy), configurationFingerprint({ ...legacy, qtNativeRuntime: undefined }));

  function harness(options = {}) {
    const shutdown = new AbortController(), calls = [], starts = [], sessions = [];
    const state = { target: { pid: 99, hwnd: 42, creationTime: "1" }, marker: null,
      context: { ok: true, boundMain: true, unique: true }, closed: 0, reads: 0,
      processPresence: () => true, processProbes: [] };
    const runtime = createQtNativeRuntime(config, profile, shutdown.signal, {
      telemetry: options.telemetry,
      loadPackage: () => nativePackage,
      readMarker: () => { if (state.markerError) throw state.markerError; return state.marker; },
      ...(!options.useDefaultProcessProbe ? { processExists: pid => {
        state.processProbes.push(pid); return state.processPresence(pid);
      } } : {}),
      discoverTarget: async request => {
        calls.push("discover");
        await options.inventoryWait?.("discover", request.signal);
        if (state.discoveryFailures?.length) throw state.discoveryFailures.shift();
        if (state.discoveryError) throw state.discoveryError;
        return { ...state.target, ...(request.marker ? { desktop: request.marker.name } : {}) };
      },
      startSession: async request => {
        starts.push(request);
        await options.startWait?.(request);
        if (state.startFailures?.length) throw state.startFailures.shift();
        if (state.startError) throw state.startError;
        const session = {
          client: { binding: request.target, async request(operation) {
            assert.equal(operation, "window_context"); state.reads++;
            if (state.connectionError) throw state.connectionError;
            return { result: state.context };
          } },
          // Most contracts assume an exited synthetic relay. Retirement tests
          // explicitly keep it alive and model close/exit as separate events.
          brokerPid: 123, exited: Promise.resolve(), processExited: options.brokerProcessExited ?? true,
          markExited() { this.processExited = true; },
          async close() {
            state.closed++; await options.closeWait?.(this);
            if (!options.keepBrokerAliveOnClose) this.processExited = true;
          },
        };
        sessions.push(session); return session;
      },
    });
    return { runtime, shutdown, calls, starts, sessions, state };
  }

  for (const [method, operation] of [["desktopStart", "desktop_start"], ["desktopStop", "desktop_stop"]]) {
    const closeGate = deferred(), cancel = new AbortController();
    const hung = harness({ closeWait: () => closeGate.promise, brokerProcessExited: false });
    await hung.runtime.client({}, 1000);
    const pending = hung.runtime[method]({}, 30, cancel.signal);
    let watchdog;
    try {
      const result = await Promise.race([pending,
        new Promise(resolveWatchdog => { watchdog = setTimeout(() => resolveWatchdog("outer-watchdog"), 2_000); })]);
      assert.notEqual(result, "outer-watchdog", "A hanging native close escaped the lifecycle caller deadline.");
      assert.equal(result.kind, "native-session-retiring", "Teardown must stop before helper dispatch.");
      assert.equal(result.outcomeUnknown, false);
      assert.deepEqual(parseApiOperationResult(operation, result), result);
    } finally {
      clearTimeout(watchdog); cancel.abort(); closeGate.resolve();
      await pending; await hung.runtime.close();
    }
  }

  await verifyBrokerExitOwnership(nativePackage, config.sseExecutable);
  await verifyNativeRetirement(harness, config);

  const measured = createExecutionTelemetry({ enabled: true });
  const measuredHarness = harness({ telemetry: measured });
  const runtime = measuredHarness.runtime;
  const capabilities = nativeExecutorDependencies(runtime);
  assert.deepEqual(capabilities, {
    qtNativeClientFor: runtime.client, nativeDesktopStatus: runtime.desktopStatus, nativeDesktopStart: runtime.desktopStart,
    nativeDesktopStop: runtime.desktopStop, nativeProduct: runtime.product, nativeLaunch: runtime.launchVisible,
    nativeLaunchProbe: runtime.launchProbe, nativeClose: runtime.closeVisible,
  });
  const reader = async () => { throw new Error("Binding capabilities must not start a read."); };
  assert.deepEqual(nativeExecutorDependencies({ ...runtime, uia: reader }), { ...capabilities, nativeUia: reader });
  await measured.runApi("get_value", () => capabilities.qtNativeClientFor({}, 1000));
  assert.deepEqual(measured.consumeCompleted()[0].spans.map(span => span.phase), ["api", "discovery", "bind"]);
  await measured.runApi("get_value", () => measuredHarness.runtime.client({}, 1000));
  assert.deepEqual(measured.consumeCompleted()[0].spans.map(span => span.phase), ["api"],
    "Warm bound reads must not be reported as a new discovery or bind");
  await measuredHarness.runtime.close();

  const longStart = harness();
  assert.equal((await longStart.runtime.desktopStart({ name: "Default\\Other" }, 180_000)).kind, "bad-args",
    "A valid MCP deadline must reach argument validation within the native helper's shorter ceiling");
  await longStart.runtime.close();
  const previousTemp = process.env.TEMP;
  const emptyDesktopTemp = mkdtempSync(join(temporary, "desktop-stop-"));
  try {
    process.env.TEMP = emptyDesktopTemp;
    const longStop = harness();
    assert.equal((await longStop.runtime.desktopStop({}, 180_000)).kind, "ownership",
      "A larger direct API ceiling must reach marker validation after capping the native helper deadline.");
    assert.equal((await longStop.runtime.desktopStop({}, 11_999)).kind, "native-deadline",
      "Capping must not extend a caller budget below the helper minimum.");
    const stopped = new AbortController(); stopped.abort();
    assert.equal((await longStop.runtime.desktopStop({}, 180_000, stopped.signal)).kind, "aborted");
    await longStop.runtime.close();
  } finally {
    if (previousTemp === undefined) delete process.env.TEMP;
    else process.env.TEMP = previousTemp;
  }
  const markerOwner = { schemaVersion: 1, owner: "sse", name: "Owned", pid: 99 };
  const selectedSibling = harness(); selectedSibling.state.marker = markerOwner;
  selectedSibling.state.target = { pid: 100, hwnd: 43, creationTime: "2" };
  assert.equal((await selectedSibling.runtime.client({ hwnd: 43 }, 1000)).binding.pid, 100);
  await assert.rejects(selectedSibling.runtime.client({}, 1000), kind("native-binding"),
    "A sole remaining cached sibling cannot acquire the marker owner's implicit authority.");
  assert.equal(selectedSibling.starts.length, 1, "A rejected implicit selection must not create a broker.");
  await selectedSibling.runtime.close();

  const reachableOwner = harness(); reachableOwner.state.marker = markerOwner;
  reachableOwner.state.target = { pid: 100, hwnd: 43, creationTime: "2" };
  await reachableOwner.runtime.client({ hwnd: 43 }, 1000);
  reachableOwner.state.target = { pid: 99, hwnd: 42, creationTime: "1" };
  assert.equal((await reachableOwner.runtime.client({}, 1000)).binding.pid, 99,
    "Implicit discovery must still bind the actual marker owner when it remains available.");
  await reachableOwner.runtime.close();

  const movedMarker = harness(); movedMarker.state.marker = markerOwner;
  await movedMarker.runtime.client({ hwnd: 42 }, 1000);
  movedMarker.state.marker = { ...markerOwner, name: "Other" };
  await assert.rejects(movedMarker.runtime.client({ hwnd: 42 }, 1000), kind("native-binding"),
    "A retained HWND cannot be reused across a changed desktop marker.");
  assert.equal(movedMarker.starts.length, 1); await movedMarker.runtime.close();

  const foreignCached = harness(); foreignCached.state.marker = markerOwner;
  await foreignCached.runtime.client({ hwnd: 42 }, 1000);
  foreignCached.state.markerError = new DesktopMarkerError("Foreign cached marker", "desktop-marker-owner");
  await assert.rejects(foreignCached.runtime.client({ hwnd: 42 }, 1000), kind("desktop-marker-owner"));
  await foreignCached.runtime.close();

  const h = harness();
  const first = await h.runtime.client({}, 1000);
  assert.equal(await h.runtime.client({}, 1000), first);
  assert.equal(await h.runtime.client({ hwnd: 42 }, 1000), first);
  assert.deepEqual(h.calls, ["discover"]);
  assert.equal(h.starts.length, 1);
  assert.equal(h.state.reads, 3, "Every cached use must verify current native window context.");
  h.state.context.unique = false;
  await assert.rejects(h.runtime.client({}, 1000), kind("ambiguous"));
  assert.equal(await h.runtime.client({ hwnd: 42 }, 1000), first);
  h.state.context.boundMain = false;
  await assert.rejects(h.runtime.client({ hwnd: 42 }, 1000), kind("stale-window"));
  h.state.context = { ok: false, code: "worker-isolation-lost", outcomeUnknown: true };
  await assert.rejects(h.runtime.client({}, 1000), error => kind("worker-isolation-lost")(error) && error.outcomeUnknown);
  h.state.context = { ok: true, boundMain: true, unique: true };
  h.state.connectionError = new QtNativeTransportError("Disconnected", "native-connection", true);
  await assert.rejects(h.runtime.client({}, 1000), kind("native-connection"));
  await assert.rejects(h.runtime.client({}, 1000), kind("native-connection"));
  assert.equal(h.starts.length, 1, "Failed bound sessions must not automatically reconnect.");
  const refused = await h.runtime.closeVisible({ hwnd: 42, save: true }, 10000);
  assert.equal(refused.kind, "confirmation-required");
  assert.equal(h.state.closed, 0, "A rejected native close must not invalidate a failed binding.");
  await assert.rejects(h.runtime.client({}, 1000), kind("native-connection"));
  assert.equal(h.starts.length, 1);
  await h.runtime.afterWorker("close", { ok: true, pid: 99, outcomeUnknown: true });
  assert.equal(h.state.closed, 0, "Contradictory ok/unknown must retain the failed binding.");
  await h.runtime.afterWorker("close", { ok: false, pid: 99, outcomeUnknown: true });
  assert.equal(h.state.closed, 0, "An uncertain close must not clear and silently reconnect a failed binding.");
  await h.runtime.afterWorker("window_close", { ok: false });
  assert.equal(h.state.closed, 0);
  await h.runtime.afterWorker("window_close", { ok: true });
  assert.equal(h.state.closed, 1);
  delete h.state.connectionError;
  await h.runtime.client({}, 1000);
  assert.equal(h.starts.length, 2);
  h.shutdown.abort(); await h.runtime.close();
  assert.equal(h.state.closed, 2);
  await assert.rejects(h.runtime.client({}, 1000), kind("aborted"));

  const lifecycle = harness();
  const mainClient = await lifecycle.runtime.client({ hwnd: 42 }, 1000);
  await lifecycle.runtime.afterWorker("window_close", { ok: true, pid: 99, hwnd: 77, onlyTargetRemoved: true, verified: true });
  assert.equal(lifecycle.state.closed, 0, "Closing a proven auxiliary window must retain its healthy main session.");
  assert.equal(await lifecycle.runtime.client({ hwnd: 42 }, 1000), mainClient);
  lifecycle.state.target = { pid: 100, hwnd: 43, creationTime: "2" };
  const otherClient = await lifecycle.runtime.client({ hwnd: 43 }, 1000);
  await lifecycle.runtime.afterWorker("close", { ok: true, pid: 99, stillRunning: false });
  assert.equal(lifecycle.state.closed, 1, "Successful close must retire all bindings to the exited PID.");
  assert.equal(await lifecycle.runtime.client({ hwnd: 43 }, 1000), otherClient);
  await lifecycle.runtime.afterWorker("save_as", { ok: true, savedAs: true }, { hwnd: 43 });
  assert.equal(lifecycle.state.closed, 2, "Save-as must invalidate the addressed case binding even without a result PID.");
  lifecycle.state.target = { pid: 101, hwnd: 44, creationTime: "3" };
  await lifecycle.runtime.client({ hwnd: 44 }, 1000);
  await lifecycle.runtime.afterWorker("launch", { ok: true, pid: 102 });
  assert.equal(lifecycle.state.closed, 2, "A new process launch must not retire an unrelated explicitly addressed process.");
  lifecycle.state.target = { pid: 102, hwnd: 45, creationTime: "4" };
  const newlySelected = await lifecycle.runtime.client({}, 1000);
  assert.equal(newlySelected.binding.pid, 102, "Implicit target must be rediscovered after a new process launch.");
  await lifecycle.runtime.afterWorker("case_create", { ok: true });
  assert.equal(lifecycle.state.closed, 4, "A case lifecycle result without target identity invalidates unprovable bindings.");
  await lifecycle.runtime.close();

  const rediscovered = harness();
  const retained = await rediscovered.runtime.client({}, 1000);
  await rediscovered.runtime.afterWorker("launch", { ok: true, pid: 100 });
  assert.equal(await rediscovered.runtime.client({}, 1000), retained);
  assert.equal(rediscovered.starts.length, 1, "Rediscovery of the same identity must not attach a second broker.");
  assert.equal(rediscovered.state.reads, 2, "Rediscovered cached clients still need a fresh window context.");
  rediscovered.state.connectionError = new QtNativeTransportError("Disconnected", "native-connection", true);
  await rediscovered.runtime.afterWorker("launch", { ok: true, pid: 100 });
  await assert.rejects(rediscovered.runtime.client({}, 1000), kind("native-connection"));
  assert.equal(rediscovered.starts.length, 1, "Rediscovery must not reconnect a failed retained session.");
  delete rediscovered.state.connectionError;
  await rediscovered.runtime.afterWorker("launch", { ok: true, pid: 100 });
  rediscovered.state.target.creationTime = "2";
  await assert.rejects(rediscovered.runtime.client({}, 1000), kind("native-binding"));
  rediscovered.state.target = { pid: 101, hwnd: 42, creationTime: "1" };
  await assert.rejects(rediscovered.runtime.client({}, 1000), kind("native-binding"));
  assert.equal(rediscovered.starts.length, 1, "Recycled process/window identity must not overwrite a retained binding.");
  await rediscovered.runtime.close();

  const exited = harness();
  await exited.runtime.client({}, 1000);
  exited.state.processPresence = () => null;
  assert.equal((await exited.runtime.product("health", {}, 1)).kind, "native-binding");
  assert.deepEqual(exited.state.processProbes, [99]);
  exited.state.processPresence = () => false;
  await exited.runtime.product("health", {}, 0);
  assert.deepEqual(exited.state.processProbes, [99, 99]);
  exited.state.target = { pid: 101, hwnd: 42, creationTime: "2" };
  assert.equal((await exited.runtime.client({}, 1000)).binding.pid, 101);
  assert.equal(exited.starts.length, 2);
  await exited.runtime.close();

  const atCapacity = harness();
  for (let index = 0; index < 4; index++) {
    atCapacity.state.target = { pid: 200 + index, hwnd: 300 + index, creationTime: String(index + 1) };
    await atCapacity.runtime.client({ hwnd: 300 + index }, 1000);
  }
  await atCapacity.runtime.afterWorker("launch", { ok: true, pid: 999 });
  assert.equal((await atCapacity.runtime.client({}, 1000)).binding.hwnd, 303);
  assert.equal(atCapacity.starts.length, 4, "The attachment limit must not reject reuse of an existing session.");
  atCapacity.state.target = { pid: 204, hwnd: 304, creationTime: "5" };
  await assert.rejects(atCapacity.runtime.client({ hwnd: 304 }, 1000), kind("native-session-limit"));
  assert.equal(atCapacity.starts.length, 4, "Exited brokers alone must not free live target-process slots.");
  assert.deepEqual(atCapacity.state.processProbes, [200, 201, 202, 203]);
  await atCapacity.runtime.close();

  async function capacityHarness(options = {}) {
    const retained = harness(options);
    for (let index = 0; index < 4; index++) {
      retained.state.target = { pid: 400 + index, hwnd: 500 + index, creationTime: String(index + 1) };
      await retained.runtime.client({ hwnd: 500 + index }, 1000);
    }
    retained.state.target = { pid: 404, hwnd: 504, creationTime: "5" };
    return retained;
  }
  const deadTarget = await capacityHarness();
  deadTarget.state.processPresence = pid => pid !== 400;
  const freshTarget = await deadTarget.runtime.client({ hwnd: 504 }, 1000);
  assert.equal(freshTarget.binding.pid, 404);
  assert.equal(deadTarget.starts.length, 5, "A proven exited broker and absent former target free one slot for a different process.");
  assert.equal(deadTarget.state.closed, 0, "Capacity cleanup must not kill a broker, target or any live session.");
  await deadTarget.runtime.close();
  assert.equal(deadTarget.state.closed, 4, "Exactly four retained slots remain after dead-target eviction.");

  for (const [label, presence] of [["unknown existence", () => null],
    ["unreadable existence", () => { throw Error("Synthetic probe failure"); }], ["reused live PID", () => true]]) {
    const retained = await capacityHarness(); retained.state.processPresence = presence;
    await assert.rejects(retained.runtime.client({ hwnd: 504 }, 1000), kind("native-session-limit"), label);
    assert.equal(retained.starts.length, 4); assert.equal(retained.state.closed, 0);
    await retained.runtime.close();
  }
  const unprovenExit = await capacityHarness({ brokerProcessExited: false });
  unprovenExit.state.processPresence = () => false;
  await assert.rejects(unprovenExit.runtime.client({ hwnd: 504 }, 1000), kind("native-session-limit"));
  assert.deepEqual(unprovenExit.state.processProbes, [], "An error-fulfilled completion Promise cannot prove an alive broker exited.");
  await unprovenExit.runtime.close();

  const failedExit = await capacityHarness({ brokerProcessExited: "true" });
  failedExit.state.processPresence = () => false;
  await assert.rejects(failedExit.runtime.client({ hwnd: 504 }, 1000), kind("native-session-limit"));
  assert.deepEqual(failedExit.state.processProbes, [], "Malformed exit metadata must not authorize capacity cleanup.");
  await failedExit.runtime.close();

  const failedLive = await capacityHarness();
  failedLive.state.connectionError = new QtNativeTransportError("Unknown former request", "native-connection", true);
  await assert.rejects(failedLive.runtime.client({ hwnd: 500 }, 1000), error => kind("native-connection")(error) && error.outcomeUnknown);
  await assert.rejects(failedLive.runtime.client({ hwnd: 504 }, 1000), kind("native-session-limit"));
  assert.equal(failedLive.starts.length, 4, "Unknown live bindings must not reconnect or free capacity.");
  assert.equal(failedLive.state.closed, 0); await failedLive.runtime.close();

  const sameProcess = await capacityHarness(); sameProcess.state.processPresence = () => false;
  sameProcess.state.target = { pid: 400, hwnd: 505, creationTime: "1" };
  await assert.rejects(sameProcess.runtime.client({ hwnd: 505 }, 1000), kind("native-window-conflict"));
  assert.equal(sameProcess.starts.length, 4, "Even a contradictory absent probe must not evict the current discovered process.");
  assert.equal(sameProcess.state.processProbes.includes(400), false); await sameProcess.runtime.close();

  const sameWindow = await capacityHarness(); sameWindow.state.processPresence = () => false;
  sameWindow.state.connectionError = new QtNativeTransportError("Closed retained window", "native-connection", true);
  await assert.rejects(sameWindow.runtime.client({ hwnd: 500 }, 1000), kind("native-connection"));
  assert.equal(sameWindow.starts.length, 4); assert.deepEqual(sameWindow.state.processProbes, []);
  await sameWindow.runtime.close();

  const originalKill = process.kill;
  try {
    const probeCalls = [];
    process.kill = (pid, signal) => {
      probeCalls.push({ pid, signal });
      if (pid === 400) throw Object.assign(Error("Synthetic absent process"), { code: "ESRCH" });
      return true;
    };
    const absentProbe = await capacityHarness({ useDefaultProcessProbe: true });
    assert.equal((await absentProbe.runtime.client({ hwnd: 504 }, 1000)).binding.pid, 404);
    assert.deepEqual(probeCalls, [400, 401, 402, 403].map(pid => ({ pid, signal: 0 })));
    await absentProbe.runtime.close();
    process.kill = () => { throw Object.assign(Error("Synthetic inaccessible process"), { code: "EPERM" }); };
    const inaccessibleProbe = await capacityHarness({ useDefaultProcessProbe: true });
    await assert.rejects(inaccessibleProbe.runtime.client({ hwnd: 504 }, 1000), kind("native-session-limit"));
    assert.equal(inaccessibleProbe.starts.length, 4); await inaccessibleProbe.runtime.close();
  } finally { process.kill = originalKill; }

  const multiple = harness(); multiple.state.discoveryError = new QtNativeTransportError("Multiple windows", "ambiguous");
  await assert.rejects(multiple.runtime.client({}, 1000), kind("ambiguous"));
  assert.equal(multiple.starts.length, 0);
  delete multiple.state.discoveryError; multiple.state.target = { hwnd: 43, pid: 100, creationTime: "2" };
  await multiple.runtime.client({ hwnd: 43 }, 1000);
  assert.equal(multiple.starts[0].target.hwnd, 43);
  multiple.state.target = { hwnd: 44, pid: 100, creationTime: "2" };
  await assert.rejects(multiple.runtime.client({ hwnd: 44 }, 1000), kind("native-window-conflict"));
  await multiple.runtime.close();
  // A just-launched, explicitly named window may briefly miss the native main
  // window criteria; discovery settles on the same HWND instead of failing.
  const settling = harness();
  settling.state.discoveryFailures = [
    new QtNativeTransportError("No window yet", "no-window"), new QtNativeTransportError("No window yet", "no-window"),
  ];
  assert.equal((await settling.runtime.client({ hwnd: 42 }, 5000)).binding.hwnd, 42);
  assert.deepEqual(settling.calls, ["discover", "discover", "discover"], "A named window must settle within its bounded wait.");
  await settling.runtime.close();
  const implicitNoWindow = harness();
  implicitNoWindow.state.discoveryFailures = [new QtNativeTransportError("No window", "no-window")];
  await assert.rejects(implicitNoWindow.runtime.client({}, 5000), kind("no-window"));
  assert.deepEqual(implicitNoWindow.calls, ["discover"], "Without an HWND 'no-window' must stay immediate.");
  await implicitNoWindow.runtime.close();
  const shortDeadline = harness();
  shortDeadline.state.discoveryError = new QtNativeTransportError("No window", "no-window");
  await assert.rejects(shortDeadline.runtime.client({ hwnd: 42 }, 100), kind("no-window"));
  assert.deepEqual(shortDeadline.calls, ["discover"], "The settle wait must never outlive the request deadline.");
  await shortDeadline.runtime.close();
  const otherFailure = harness();
  otherFailure.state.discoveryFailures = [new QtNativeTransportError("Two windows", "ambiguous")];
  await assert.rejects(otherFailure.runtime.client({ hwnd: 42 }, 5000), kind("ambiguous"));
  assert.deepEqual(otherFailure.calls, ["discover"], "Only 'no-window' may settle; other discovery failures stay terminal.");
  await otherFailure.runtime.close();
  for (const expected of ["desktop-marker-stale", "native-binding"]) {
    const rejected = harness(); rejected.state.discoveryError = new QtNativeTransportError("Discovery rejected", expected);
    await assert.rejects(rejected.runtime.client({}, 1000), kind(expected));
    assert.equal(rejected.starts.length, 0); await rejected.runtime.close();
  }
  const malformed = harness(); malformed.state.markerError = new DesktopMarkerError("Invalid marker", "desktop-marker-invalid");
  await assert.rejects(malformed.runtime.client({}, 1000), kind("desktop-marker-invalid"));
  assert.equal(malformed.calls.length, 0); await malformed.runtime.close();
  const foreign = harness(); foreign.state.markerError = new DesktopMarkerError("Foreign marker", "desktop-marker-owner");
  await assert.rejects(foreign.runtime.client({}, 1000), kind("desktop-marker-owner"));
  assert.equal(foreign.calls.length, 0); await foreign.runtime.close();
  const owned = harness(); owned.state.marker = { schemaVersion: 1, owner: "sse", name: "Private", pid: 99 };
  await owned.runtime.client({}, 1000); assert.equal(owned.starts[0].target.desktop, "Private"); await owned.runtime.close();

  const markerGate = deferred(), markerChanged = harness({ inventoryWait: () => markerGate.promise });
  const staleMarker = assert.rejects(markerChanged.runtime.client({}, 5000), kind("native-binding"));
  await nextTurn(); markerChanged.state.marker = { schemaVersion: 1, owner: "sse", name: "Private", pid: 99 };
  markerGate.resolve(); await staleMarker; assert.equal(markerChanged.starts.length, 0); await markerChanged.runtime.close();

  const gate = deferred(), concurrent = harness({ startWait: () => gate.promise });
  const initial = concurrent.runtime.client({}, 5000); await nextTurn();
  const cancelled = new AbortController();
  const waiting = assert.rejects(concurrent.runtime.client({}, 5000, cancelled.signal), kind("aborted"));
  cancelled.abort(); await waiting;
  await assert.rejects(concurrent.runtime.client({}, 20), kind("native-timeout"));
  const second = concurrent.runtime.client({}, 5000);
  gate.resolve(); assert.equal(await second, await initial);
  assert.equal(concurrent.starts.length, 1); await concurrent.runtime.close();

  const inventoryGate = deferred(), duringInventory = harness({ inventoryWait: () => inventoryGate.promise });
  const superseded = assert.rejects(duringInventory.runtime.client({}, 5000), kind("aborted"));
  await nextTurn(); await duringInventory.runtime.afterWorker("launch", { ok: true });
  inventoryGate.resolve(); await superseded;
  assert.equal(duringInventory.starts.length, 0, "Lifecycle invalidation must not inject after a delayed inventory.");
  await duringInventory.runtime.close();

  const startGate = deferred(), duringStart = harness({ startWait: () => startGate.promise });
  const late = assert.rejects(duringStart.runtime.client({}, 5000), kind("aborted"));
  await nextTurn(); duringStart.shutdown.abort(); startGate.resolve(); await late; await duringStart.runtime.close();
  assert.equal(duringStart.state.closed, 1, "A late attachment must be closed before it can be reused.");

  let providerCalls = 0;
  const execute = createApiExecutor(config, async () => assert.fail("Unexpected worker"), {
    qtNativeClientFor: async () => { providerCalls++; throw new QtNativeTransportError("Lost attachment", "native-startup", true); },
  });
  assert.equal((await execute("get_value", { aid: "field", unexpected: true }, 1000)).ok, false);
  const unverified = createApiExecutor({ ...config, profileId: "2024" }, async () => assert.fail("Unexpected worker"), {
    qtNativeClientFor: async () => { providerCalls++; assert.fail("Unverified profile attached"); },
  });
  assert.equal((await unverified("get_value", { aid: "field" }, 1000)).kind, "profile-unverified");
  assert.equal(providerCalls, 0, "Invalid selectors must be rejected before native startup.");
  const failure = await execute("get_value", { aid: "field" }, 1000);
  assert.equal(failure.kind, "native-startup"); assert.equal(failure.outcomeUnknown, true); assert.equal(providerCalls, 1);
  const stopped = new AbortController(); stopped.abort();
  const discoveryOptions = { package: nativePackage, expectedImage: config.sseExecutable, marker: null, timeoutMs: 1000 };
  const identity = { ok: true, pid: 99, hwnd: 42, creationTime: "1", image: config.sseExecutable, sessionId: 1,
    bindingDiscovered: true, binaryIdentityVerified: true, loaderBuildIdentity: manifest.buildIdentity, profile: manifest.profile };
  assert.deepEqual(parseQtNativeDiscovery(identity, discoveryOptions), { pid: 99, hwnd: 42, creationTime: "1" });
  for (const changed of [{ pid: 0 }, { creationTime: "18446744073709551616" }, { hwnd: 0 }, { image: "C:\\different.exe" },
    { binaryIdentityVerified: false }, { loaderBuildIdentity: "other" }, { desktop: "Other" }, { profile: { ...manifest.profile, id: "2024" } }]) {
    assert.throws(() => parseQtNativeDiscovery({ ...identity, ...changed }, discoveryOptions));
  }
  assert.throws(() => parseQtNativeDiscovery(identity, { ...discoveryOptions, hwnd: 43 }));
  assert.throws(() => parseQtNativeDiscovery({ ...identity, desktop: "Private" }, {
    ...discoveryOptions, marker: { schemaVersion: 1, owner: "sse", name: "Private", pid: 98 },
  }));
  const siblingOptions = { ...discoveryOptions, hwnd: 42,
    marker: { schemaVersion: 1, owner: "sse", name: "Private", pid: 98 } };
  assert.deepEqual(parseQtNativeDiscovery({ ...identity, desktop: "Private" }, siblingOptions),
    { pid: 99, hwnd: 42, creationTime: "1", desktop: "Private" },
    "An explicit HWND may select a verified sibling process on the same marked desktop");
  for (const patch of [{ hwnd: 43 }, { desktop: "Other" }, { image: "C:\\different.exe" }, { binaryIdentityVerified: false }])
    assert.throws(() => parseQtNativeDiscovery({ ...identity, desktop: "Private", ...patch }, siblingOptions));
  await assert.rejects(discoverQtNativeTarget({ ...discoveryOptions, signal: stopped.signal }), kind("aborted"));
  await assert.rejects(discoverQtNativeTarget({ ...discoveryOptions, timeoutMs: 0 }), kind("native-deadline"));
  await assert.rejects(discoverQtNativeTarget({ ...discoveryOptions, expectedImage: "relative" }), kind("native-binding"));
  await assert.rejects(discoverQtNativeTarget({ ...discoveryOptions, marker: { name: "../Other", owner: "sse", pid: 99 } }), kind("desktop-marker-invalid"));
  await assert.rejects(startQtNativeBroker({ package: nativePackage, target: { pid: 99, hwnd: 42 },
    expectedImage: config.sseExecutable, timeoutMs: 1000, signal: stopped.signal }), kind("aborted"));
  await assert.rejects(startQtNativeBroker({ package: nativePackage, target: { pid: 0, hwnd: 42 },
    expectedImage: config.sseExecutable, timeoutMs: 1000 }), kind("native-binding"));
  console.log("OK: pinned native package, opt-in configuration, lazy session reuse, window ownership, deadlines and lifecycle invalidation.");
} finally {
  assert(temporary.startsWith(join(tmpdir(), "sse-native-runtime-")));
  rmSync(temporary, { recursive: true, force: true });
}
