import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { exerciseQtWarning } from "./qt-native-warning-live.mjs";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { loadQtNativePackage } from "../dist/qt-native-package.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { startQtNativeBroker } from "../dist/qt-native-broker.js";
import { runApiRuntime } from "../dist/api-runtime.js";
import { callApiOperationEnvelope } from "../dist/api-client.js";
import { requestApiShutdown } from "../dist/api-control-client.js";
import { discoverQtNativeTarget } from "../dist/qt-native-discovery.js";
import { desktopMarkerPath } from "../dist/desktop-marker.js";
import { executeNativeDesktopStatus } from "../dist/native-desktop-status.js";
import { pageProjectionOracle } from "./qt-native-page-projections.mjs";
import { readQtNativeSnapshot } from "../dist/qt-native-snapshot.js";
import { executeQtNativeGetValue } from "../dist/qt-native-values.js";
import { testPassiveModelWorkload, testPassiveGuiTimeouts } from "./qt-native-passive-workload.mjs";
import { firstEditTraceCoverage } from "./qt-native-edit-trace-coverage.mjs";
import { inspectNativeEditPhases } from "./qt-native-edit-phases.mjs";
import { readNativeFixtureReady } from "./native-fixture-ready.mjs";
import { exerciseQtMenus } from "./qt-native-menus.mjs";
import { exerciseQtAuxiliary } from "./qt-native-auxiliary-live.mjs";
import { exerciseCompletion } from "./qt-native-completion-live.mjs";

assert.equal(process.argv.length, 7, "Run this test through qt-native-desktop.ps1 or CTest.");
const [packageConfig, executable, qtBin] = process.argv.slice(2, 5).map(path => resolve(path));
const [desktop, reportPath] = process.argv.slice(5);
assert.match(desktop, /^SSEQtNativeTest_[0-9]+$/u);
const temporary = mkdtempSync(join(tmpdir(), "sse-native-integration-"));
const config = JSON.parse(readFileSync(packageConfig, "utf8"));
const report = { scope: "Built native package, public API runtime, native discovery and owned Qt fixture; synthetic profile seam", checks: [], http: [], fixtureTraces: [] };
const sessions = [], fixtures = [], workerCalls = [];
let ready, shutdown = false, firstEditContext;

const editDiagnosticFields = ["syntheticField", "syntheticCommittedModel", "syntheticEditedCount"];
function editDiagnosticSnapshot(snapshot) {
  return { hwnd: snapshot.hwnd, scope: snapshot.scope, stats: snapshot.stats,
    nativeDurationMs: snapshot.nativeDurationMs,
    fields: Object.fromEntries(editDiagnosticFields.map(aid => [aid,
      snapshot.nodes.filter(node => node.aid === aid || node.aid.endsWith("." + aid))])) };
}
function editDiagnosticError(error) {
  return { name: error.name, message: error.message, kind: error.kind,
    outcomeUnknown: error.outcomeUnknown, mutationResult: error.mutationResult };
}
function fixtureDiagnostic(item) {
  const maxCharacters = 65_536;
  return { text: item.diagnostic.slice(-maxCharacters), characters: item.diagnostic.length,
    truncated: item.diagnostic.length > maxCharacters, capturedAt: new Date().toISOString(),
    exitCode: item.child.exitCode, signalCode: item.child.signalCode, stderrDrained: item.stderrDrained === true };
}
async function reconcileUnknownFirstEdit(error) {
  const context = firstEditContext;
  if (!context || !(context.response?.result.outcomeUnknown === true
    || (!context.response && error.outcomeUnknown === true))) return;
  const { item, session } = context;
  const diagnostic = report.editFailureReconciliation = {
    fixture: { pid: item.info.pid, hwnd: item.info.hwnd, creationTime: item.info.creationTime, desktop: item.info.desktop },
    request: { ...context.request, id: context.response?.result.id ?? error.mutationResult?.id ?? null },
    before: context.before, response: context.response,
    caught: editDiagnosticError(error), startedAt: new Date().toISOString(), reads: [],
    fixtureDiagnosticAtCatch: fixtureDiagnostic(item),
    testOutcomeRemainsFailed: true,
  };
  const bound = () => item.child.exitCode === null && item.child.pid === item.info.pid
    && session.client.binding.pid === item.info.pid && session.client.binding.hwnd === item.info.hwnd
    && session.client.binding.creationTime === item.info.creationTime;
  const observe = async (operation, action) => {
    const observation = { operation, startedAt: new Date().toISOString() };
    diagnostic.reads.push(observation);
    const started = performance.now();
    try {
      if (!bound()) { observation.skipped = "Original owned fixture/session is no longer live and exactly bound."; return; }
      observation.response = await action();
      return observation.response;
    } catch (readError) { observation.error = editDiagnosticError(readError); }
    finally { observation.completedAt = new Date().toISOString(); observation.ms = performance.now() - started; }
  };
  // These observations use the existing verified session only. They never
  // acknowledge, replay, reconnect or change the original mutation deadline.
  const ping = await observe("ping", () => session.client.request("ping", {}, 5000));
  if (ping?.result.ok === true && (ping.result.pid !== item.info.pid || ping.result.hwnd !== item.info.hwnd
    || ping.result.creationTime !== item.info.creationTime)) {
    diagnostic.stopped = "Passive ping no longer matches the original fixture identity.";
  } else {
    await observe("snapshot", async () => editDiagnosticSnapshot(
      await readQtNativeSnapshot(session.client, { maxNodes: 5000 }, 5000)));
    for (const aid of editDiagnosticFields) {
      await observe("get_value:" + aid, () => executeQtNativeGetValue(session.client, { aid, hwnd: item.info.hwnd }, 5000));
    }
  }
  diagnostic.fixtureDiagnosticBeforeCleanup = fixtureDiagnostic(item);
  diagnostic.completedAt = new Date().toISOString();
}

async function fixture() {
  const infoPath = join(temporary, `fixture-${fixtures.length}.json`);
  const child = spawn(executable, [infoPath, desktop], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, PATH: `${qtBin};${process.env.PATH}`, QT_QPA_PLATFORM_PLUGIN_PATH: join(dirname(qtBin), "plugins/platforms") } });
  const item = { child, exited: once(child, "exit"), diagnostic: "", output: "", pending: [],
    passiveEvents: [], passiveWaiters: [] };
  item.closed = new Promise(resolveClosed => child.once("close", () => { item.stderrDrained = true; resolveClosed(); }));
  fixtures.push(item);
  child.stderr.on("data", chunk => { item.diagnostic += chunk; });
  child.stdout.on("data", chunk => {
    item.output += chunk;
    while (item.output.includes("\n")) {
      const end = item.output.indexOf("\n"), line = item.output.slice(0, end).trim(); item.output = item.output.slice(end + 1);
      const event = line.startsWith("{") ? JSON.parse(line) : null;
      if (event?.event) {
        assert(["passive-gui-stall-enter", "passive-gui-stall-leave",
          "passive-model-read-enter", "passive-model-read-leave"].includes(event.event));
        assert(item.passiveEvents.length < 16, "Passive fixture event export must remain bounded.");
        item.passiveEvents.push(event);
        for (const waiting of [...item.passiveWaiters]) if (waiting.event === event.event
          && item.passiveEvents.length > waiting.after) {
          clearTimeout(waiting.timer); item.passiveWaiters.splice(item.passiveWaiters.indexOf(waiting), 1);
          waiting.resolve(event);
        }
        continue;
      }
      const waiting = item.pending.shift(); if (waiting) { clearTimeout(waiting.timer); waiting.resolve(line); }
    }
  });
  item.info = await readNativeFixtureReady(infoPath, {
    isRunning: () => child.exitCode === null, diagnostic: () => item.diagnostic,
  });
  assert.equal(item.info.pid, child.pid); assert.equal(item.info.desktop, desktop);
  assert.notEqual(item.info.inputDesktop, desktop); assert.equal(item.info.visible, true);
  item.command = command => new Promise((resolveLine, reject) => {
    const waiting = { resolve: resolveLine, timer: setTimeout(() => {
      item.pending.splice(item.pending.indexOf(waiting), 1);
      reject(Error("Fixture command timed out"));
    }, 5000) };
    item.pending.push(waiting); child.stdin.write(command + "\n");
  });
  item.waitForPassiveEvent = (event, after = item.passiveEvents.length) => {
    const found = item.passiveEvents.slice(after).find(value => value.event === event);
    if (found) return Promise.resolve(found);
    return new Promise((resolveEvent, reject) => {
      const waiting = { event, after, resolve: resolveEvent, timer: setTimeout(() => {
        item.passiveWaiters.splice(item.passiveWaiters.indexOf(waiting), 1);
        reject(Error("Owned passive fixture event timed out: " + event));
      }, 5000) };
      item.passiveWaiters.push(waiting);
    });
  };
  return item;
}
async function read(op, args = {}) {
  const start = performance.now();
  const { result } = await callApiOperationEnvelope(op, args, 10_000, { baseUrl: ready.baseUrl });
  report.http.push({ op, ms: performance.now() - start, ok: result.ok, kind: result.kind }); return result;
}
async function stopRuntime() {
  if (!ready || shutdown) return;
  const health = await (await fetch(ready.baseUrl + "/healthz")).json();
  await requestApiShutdown({ confirm: true, instanceId: health.instanceId }, { baseUrl: ready.baseUrl, expectedInstanceId: health.instanceId });
  shutdown = true;
  await Promise.all(sessions.map(session => session.exited));
}
async function uiaSnapshot(hwnd, withCellStates = false) {
  const output = join(temporary, "uia-snapshot.json");
  const script = fileURLToPath(new URL("./qt-native-snapshot-uia.ps1", import.meta.url));
  const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
    "-File", script, "-Hwnd", String(hwnd), "-OutputPath", output, "-Desktop", desktop, ...(withCellStates ? ["-WithCellStates"] : [])],
  { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let errors = ""; child.stderr.on("data", chunk => { errors += chunk; });
  const timer = setTimeout(() => child.kill(), 30_000);
  const [code] = await once(child, "exit"); clearTimeout(timer);
  assert.equal(code, 0, errors);
  return { nodes: JSON.parse(readFileSync(output, "utf8")), rect: JSON.parse(readFileSync(output + ".window.json", "utf8")),
    cells: JSON.parse(readFileSync(output + ".cells.json", "utf8")) };
}

try {
  // Real production manifest/hash/profile verification comes before the fixture-only profile substitution.
  const validated = loadQtNativePackage(config.qtNativeRuntime, loadProductProfile("2025"));
  report.nativePackage = { buildIdentity: validated.manifest.buildIdentity,
    bridgeSha256: validated.manifest.bridge.sha256, loaderSha256: validated.manifest.loader.sha256 };
  const nativePackage = { ...validated, manifest: { ...validated.manifest, profile: { id: "synthetic", qtVersion: "6.9.2" } } };
  const first = await fixture();
  process.env.TEMP = temporary; process.env.TMP = temporary;
  const marker = { schemaVersion: 1, owner: "sse", name: desktop, pid: first.info.pid };
  const markerPath = desktopMarkerPath();
  writeFileSync(markerPath, JSON.stringify(marker));
  const discoveryOptions = { package: nativePackage, expectedImage: executable, marker, timeoutMs: 5000 };
  const discoveryStarted = performance.now();
  assert.deepEqual(await discoverQtNativeTarget(discoveryOptions), {
    pid: first.info.pid, hwnd: first.info.hwnd, creationTime: first.info.creationTime, desktop,
  });
  report.discoveryMs = performance.now() - discoveryStarted;
  await assert.rejects(discoverQtNativeTarget({ ...discoveryOptions, hwnd: 1 }), error => error.kind === "no-window");
  await assert.rejects(discoverQtNativeTarget({ ...discoveryOptions, marker: { ...marker, pid: process.pid } }), error => error.kind === "native-binding");
  await assert.rejects(startQtNativeBroker({ package: nativePackage, expectedImage: executable, timeoutMs: 5000,
    target: { ...first.info, creationTime: "1" } }));
  const listener = createServer(); listener.listen(0, "127.0.0.1"); await once(listener, "listening");
  const port = listener.address().port; await new Promise(resolveClose => listener.close(resolveClose));
  const configPath = join(temporary, "api.json");
  const resultDir = join(temporary, "results");
  mkdirSync(resultDir);
  writeFileSync(configPath, JSON.stringify({ resultDir, host: "127.0.0.1", port, profileId: "2025", sseExecutable: executable,
    workspaceDir: join(temporary, "workspace"), ...config }));
  ready = await runApiRuntime(configPath, { worker: async operation => {
    workerCalls.push(operation);
    assert.fail("Native reads unexpectedly invoked PowerShell: " + operation);
  }, qtNativeDependencies: { loadPackage: () => nativePackage, startSession: async options => {
    const session = await startQtNativeBroker(options); sessions.push(session); return session;
  } } });
  assert.equal(sessions.length, 0);
  assert.equal((await (await fetch(ready.baseUrl + "/healthz")).json()).prewarm, null,
    "The complete native runtime must not prewarm PowerShell workers.");
  // Real Win32 diagnostics do not attach a DLL, even for unsupported/stale processes.
  await first.command("lock-controller");
  assert.equal((await read("desktop_status")).kind, "worker-busy");
  await first.command("unlock-controller");
  await first.command("abandon-controller");
  assert.equal((await read("desktop_status")).kind, "worker-isolation-lost");
  await first.command("close-controller");
  await first.command("untitled-window");
  const status = await read("desktop_status");
  assert.equal(status.ok, true, JSON.stringify(status)); assert.equal(status.backend, "win32");
  assert.equal(status.desktopErreichbar, true); assert.equal(status.processIdentity.pid, first.info.pid);
  assert.equal(status.processIdentity.supported, false, "Fixture must not be classified as the installed tax product");
  assert.equal(status.aktiv, false); assert.equal(status.markeVeraltet, true); assert.deepEqual(status.fenster, []);
  await first.command("close-untitled");
  assert.equal(sessions.length, 0);
  const rawOptions = { package: nativePackage, profile: loadProductProfile("2025"), timeoutMs: 5000 };
  const changed = await executeNativeDesktopStatus({ ...rawOptions, readMarker: (() => {
    let count = 0; return () => ++count === 1 ? marker : { ...marker, pid: process.pid };
  })() });
  assert.equal(changed.kind, "native-binding");
  writeFileSync(markerPath, JSON.stringify({ ...marker, owner: "center-test" }));
  assert.match((await read("desktop_status")).note, /Center-Testmarker/);
  rmSync(markerPath);
  const noMarker = await read("desktop_status");
  assert.equal(noMarker.ok, true); assert.equal(noMarker.markeVeraltet, false); assert.equal(noMarker.aktiv, false);
  writeFileSync(markerPath, "invalid/desktop");
  assert.equal((await read("desktop_status")).kind, "desktop-marker-invalid");
  assert.equal((await read("get_value", { aid: "syntheticField" })).kind, "desktop-marker-invalid");
  assert.equal(sessions.length, 0);
  writeFileSync(markerPath, JSON.stringify({ ...marker, owner: "center-test" }));
  assert.equal((await read("get_value", { aid: "syntheticField" })).kind, "desktop-marker-owner");
  assert.equal(sessions.length, 0);
  writeFileSync(markerPath, JSON.stringify(marker));
  // Native model pressure must run while Qt accessibility is still inactive.
  // Start the broker through one passive public read; every fixture transition
  // afterward is acknowledged by the fixture GUI thread, without UIA or keys.
  assert.equal((await read("table_read", { maxRows: 600 })).ok, true);
  assert.equal(sessions.length, 1);
  report.passiveModelPressure = await testPassiveModelWorkload({ fixture: first,
    client: sessions[0].client, read, sessionCount: () => sessions.length });
  report.passiveGuiTimeouts = await testPassiveGuiTimeouts({ fixture: first,
    client: sessions[0].client, sessionCount: () => sessions.length });
  assert.deepEqual(workerCalls, []);
  report.checks.push("Passive model pressure preserves complete generation evidence through model/page replacement without accessibility activation or a new broker");
  await first.command("accessibility-status");
  const preActivation = await read("get_value", { aid: "syntheticRateModel" });
  assert.equal(preActivation.ok, true, JSON.stringify(preActivation));
  assert.equal(preActivation.value, "inactive", "Fresh fixture must start without an external accessibility client");
  assert.equal((await read("snapshot", { maxNodes: 5000 })).ok, true);
  await first.command("accessibility-status");
  assert.equal((await read("get_value", { aid: "syntheticRateModel" })).value, "active");
  // Cache a nested cell, replace its model row, and read it again before any
  // Windows UIA client can activate accessibility on our behalf.
  await first.command("open-navigation-tool");
  const beforeReset = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic navigation" }, 5000);
  assert(beforeReset.nodes.some(node => node.name === "Nested target"));
  await first.command("replace-navigation-row");
  const afterReset = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic navigation" }, 5000);
  assert(afterReset.nodes.some(node => node.name === "Replacement target"));
  assert(!afterReset.nodes.some(node => node.name === "Nested target"));
  await first.command("close-navigation-tool");
  await first.command("reset-accessibility-status");
  report.checks.push("The direct client activates platform accessibility before caching; replaced nested model rows remain complete before any UIA client attaches");
  {
    const guard = { expectedRootHwnd: first.info.hwnd, expectedPid: first.info.pid, probe: true };
    const sample = (await sessions[0].client.request("collect_guard", guard, 5000)).result;
    assert.equal(sample.ok, true);
    assert.equal(sample.controllerBound, true);
    assert.equal(sample.canaryOk, true);
    assert(sample.privateBytes > 0);
    assert.equal((await sessions[0].client.request("collect_guard", { ...guard, expectedRootHwnd: 1 }, 5000)).result.ok, false);
    const options = { hwnd: first.info.hwnd, resultRef: "results:bound.png", includeImage: true };
    const shot = await read("screenshot", options);
    assert.equal(shot.backend, "qt");
    assert.equal(shot.ok, true);
    const png = readFileSync(join(resultDir, "bound.png"));
    assert.equal(shot.shot.w, png.readUInt32BE(16));
    assert.equal(shot.shot.h, png.readUInt32BE(20));
    assert.equal(shot.imageBase64, png.toString("base64"));
    const duplicate = await read("screenshot", options);
    assert.equal(duplicate.kind, "bad-args");
    assert.match(duplicate.error, /existiert bereits/);
    assert.deepEqual(readFileSync(join(resultDir, "bound.png")), png);
    report.checks.push("Bound capture, no replacement and collection memory guard verified");
  }
  for (let count = 0; count < 12; ++count) {
    const result = await read("get_value", { aid: "syntheticField" });
    assert.equal(result.ok, true, JSON.stringify(result)); assert.equal(result.backend, "qt"); assert.equal(result.value, "Native field – пример");
  }
  assert.equal(sessions.length, 1); assert.deepEqual(workerCalls, []);
  const snapshot = await read("snapshot", { maxNodes: 5000 });
  assert.equal(snapshot.ok, true, JSON.stringify(snapshot)); assert.equal(snapshot.backend, "qt");
  assert.equal(snapshot.stats.truncated, false); assert.equal(snapshot.stats.n, snapshot.count);
  const rowGuard = await readQtNativeSnapshot(sessions[0].client, { withValues: false }, 5000, undefined, { rowGuard: true });
  assert.equal(rowGuard.rowGuard, true);
  assert.equal(rowGuard.checkerStartProtocol, 1);
  assert.equal(rowGuard.stats.truncated, false);
  const guardHeading = rowGuard.nodes.find(node => node.name === "Synthetic heading");
  assert(rowGuard.nodes[guardHeading.p].aid.endsWith(".ClientFrameSSE.ClientHeader"));
  assert(!rowGuard.nodes.some(node => node.aid.endsWith("syntheticField")));
  const sparseRead = await sessions[0].client.request("accessibility_snapshot",
    { maxNodes: 16, aidSuffixes: ["syntheticField"] }, 5000);
  assert.equal(sparseRead.result.ok, true, JSON.stringify(sparseRead.result));
  assert.equal(sparseRead.result.stats.truncated, false);
  assert.equal(sparseRead.result.stats.n, 1);
  assert.equal(sparseRead.result.nodes[0].aid.endsWith("syntheticField"), true);
  assert.equal(sparseRead.result.nodes[0].p, -1);
  assert.equal(sparseRead.result.nodes[0].d, 0);
  const containsRead = await sessions[0].client.request("accessibility_snapshot",
    { maxNodes: 5000, aidContains: ["synthetic"] }, 5000);
  assert.equal(containsRead.result.ok, true, JSON.stringify(containsRead.result));
  assert.equal(containsRead.result.stats.truncated, false);
  assert(containsRead.result.nodes.length >= 4);
  assert(containsRead.result.nodes.every(node => node.aid.includes("synthetic")));
  assert(containsRead.result.nodes.every(node => node.p === -1 && node.d === 0));
  assert.equal(typeof containsRead.result.root?.aid, "string"); assert.equal(typeof containsRead.result.root?.name, "string");
  const inventory = await sessions[0].client.request("window_inventory", {}, 5000);
  assert.equal(inventory.result.ok, true, JSON.stringify(inventory.result));
  assert(inventory.result.windows.some(window => window.hwnd === first.info.hwnd));
  assert(inventory.result.windows.every(window => window.pid === first.info.pid));
  assert(inventory.result.windows.every(window => typeof window.class === "string" && window.class.length > 0));
  assert(inventory.result.windows.every(window => typeof window.title === "string" && window.title.length > 0));
  assert(inventory.result.windows.every(window => typeof window.minimized === "boolean" && typeof window.hung === "boolean"));
  assert(inventory.result.windows.every(window => [window.x, window.y, window.w, window.h].every(Number.isSafeInteger)));
  assert(inventory.result.windows.every(window => window.w > 0 && window.h > 0));
  const orders = [...inventory.result.windows, ...inventory.result.untitledWindows].map(window => window.order);
  assert(orders.every(order => Number.isSafeInteger(order) && order >= 0) && new Set(orders).size === orders.length);
  assert(Array.isArray(inventory.result.untitledWindows) && Number.isSafeInteger(inventory.result.visibleWindowCount));
  assert(inventory.result.visibleWindowCount >= inventory.result.windows.length + inventory.result.untitledWindows.length);
  assert(Number.isSafeInteger(inventory.result.productWindowCount) && inventory.result.productWindowCount >= inventory.result.visibleWindowCount);
  assert.equal(snapshot.canaryMs, null); assert.equal(snapshot.responsivenessCheck, "bounded-gui-thread");
  const independent = await uiaSnapshot(first.info.hwnd, true);
  const cellSnapshot = await sessions[0].client.request("accessibility_snapshot", { withValues: true, withCellStates: true, maxNodes: 5000 }, 5000);
  assert.equal(cellSnapshot.result.ok, true, JSON.stringify(cellSnapshot.result));
  for (const cell of independent.cells) {
    const nativeCell = cellSnapshot.result.nodes.find(node => node.rid === cell.rid);
    assert(nativeCell, `Missing native cell ${cell.name}`);
    assert.equal(nativeCell.checked, cell.checked, `Native cell ${cell.name} must match independent UIA TogglePattern`);
  }
  assert(snapshot.nodes.filter(node => node.type === "DataItem").every(node => node.checked === null));
  const checkableRids = new Set(independent.cells.filter(cell => cell.toggleState !== null).map(cell => cell.rid));
  assert(cellSnapshot.result.nodes.filter(node => node.type === "DataItem" && !checkableRids.has(node.rid))
    .every(node => node.checked === null));
  // The inventory's geometry is the same GetWindowRect the independent read reports, and its counters move
  // with a real untitled Win32 window of the fixture process: one visible window more, no title, the Static class.
  const mainInventory = inventory.result.windows.find(window => window.hwnd === first.info.hwnd);
  assert.deepEqual({ x: mainInventory.x, y: mainInventory.y, w: mainInventory.w, h: mainInventory.h }, independent.rect);
  assert.equal(inventory.result.productWindowCount, inventory.result.visibleWindowCount, "One fixture process: the product count is its own count");
  await first.command("untitled-window");
  const withUntitled = await sessions[0].client.request("window_inventory", {}, 5000);
  assert.equal(withUntitled.result.ok, true, JSON.stringify(withUntitled.result));
  const existingUntitled = new Set(inventory.result.untitledWindows.map(window => window.hwnd));
  const addedUntitled = withUntitled.result.untitledWindows.filter(window => !existingUntitled.has(window.hwnd));
  assert.equal(addedUntitled.length, 1);
  assert.equal(withUntitled.result.untitledWindows.length, inventory.result.untitledWindows.length + 1);
  const [untitledEntry] = addedUntitled;
  assert(!("title" in untitledEntry));
  assert.equal(untitledEntry.class, "Static"); assert.equal(untitledEntry.pid, first.info.pid);
  assert.equal(untitledEntry.w, 100); assert.equal(untitledEntry.h, 80);
  assert.equal(withUntitled.result.windows.length, inventory.result.windows.length);
  assert.equal(withUntitled.result.visibleWindowCount, inventory.result.visibleWindowCount + 1);
  assert.equal(withUntitled.result.productWindowCount, withUntitled.result.visibleWindowCount);
  await first.command("close-untitled");
  const afterUntitled = await sessions[0].client.request("window_inventory", {}, 5000);
  assert.equal(afterUntitled.result.ok, true, JSON.stringify(afterUntitled.result));
  assert.deepEqual(afterUntitled.result.untitledWindows.map(window => window.hwnd), [...existingUntitled]);
  report.checks.push("Process window inventory reports Win32 geometry, an untitled window and counters that move with it");
  // Real Windows input indicators can be untitled; every new projection must still read this fixture through Qt.
  const projectedPage = await read("page", { hwnd: first.info.hwnd });
  assert.equal(projectedPage.ok, true, JSON.stringify(projectedPage)); assert.equal(projectedPage.backend, "qt");
  assert.equal(projectedPage.ueberschrift, "Synthetic heading");
  const projectedState = await read("ui_state", { hwnd: first.info.hwnd });
  assert.equal(projectedState.ok, true, JSON.stringify(projectedState)); assert.equal(projectedState.backend, "qt");
  assert.equal(projectedState.blockiert, false); assert.deepEqual(projectedState.unsichereFenster, []);
  const projectedHelp = await read("help", { hwnd: first.info.hwnd });
  assert.equal(projectedHelp.ok, true, JSON.stringify(projectedHelp)); assert.equal(projectedHelp.backend, "qt");
  const projectedTable = await read("read_table", { hwnd: first.info.hwnd });
  assert.equal(projectedTable.ok, true, JSON.stringify(projectedTable)); assert.equal(projectedTable.backend, "qt");
  assert(projectedTable.rowCount > 0);
  const checkedColumn = projectedTable.headers.indexOf("Column 0"), uncheckedColumn = projectedTable.headers.indexOf("Column 1");
  const mixedColumn = projectedTable.headers.indexOf("Column 3");
  assert(checkedColumn >= 0 && uncheckedColumn >= 0 && mixedColumn >= 0);
  const firstRow = projectedTable.rowDetails[0];
  assert.equal(firstRow.cellTypes[checkedColumn], "boolean"); assert.equal(firstRow.typedValues[checkedColumn], true);
  assert.equal(firstRow.checkboxStates[checkedColumn], "On");
  assert.equal(firstRow.cellTypes[uncheckedColumn], "boolean"); assert.equal(firstRow.typedValues[uncheckedColumn], false);
  assert.equal(firstRow.checkboxStates[uncheckedColumn], "Off");
  // Qt 6.9.2's table-cell accessibility reports a partially checked model item as Off; preserve UIA parity.
  assert.equal(firstRow.cellTypes[mixedColumn], "boolean"); assert.equal(firstRow.typedValues[mixedColumn], false);
  assert.equal(firstRow.checkboxStates[mixedColumn], independent.cells.find(cell => cell.name === "row-0-cell-3").toggleState);
  const projectedChecker = await read("checker_results", { hwnd: first.info.hwnd });
  assert.equal(projectedChecker.ok, true, JSON.stringify(projectedChecker)); assert.equal(projectedChecker.backend, "qt");
  assert.equal(projectedChecker.aktiv, false);
  const pageCheck = await read("check", { hwnd: first.info.hwnd });
  assert.equal(pageCheck.ok, true, JSON.stringify(pageCheck));
  assert.equal(pageCheck.backend, "qt");
  assert.equal(pageCheck.seite, projectedPage.ueberschrift);
  assert.equal(pageCheck.steuerpruefer.aktiv, projectedChecker.aktiv);
  const closedValues = await read("result_details", { hwnd: first.info.hwnd, openIfNeeded: false });
  assert.equal(closedValues.kind, "precondition-failed");
  assert.equal(closedValues.backend, "qt");
  // The fixture has a scrollable table, but no SSE form scroll area. Its table must not be moved.
  const noForm = await sessions[0].client.request("page_scroll_state",
    { expectedRootHwnd: first.info.hwnd, expectedPid: first.info.pid }, 5000);
  assert.equal(noForm.result.code, "scroll-state-unknown");
  assert.equal(noForm.result.mutationAttempted, false);
  assert.equal((await read("scroll_page", { hwnd: first.info.hwnd, mode: "amount" })).kind, "scroll-state-unknown");
  assert.equal((await read("read_full", { hwnd: first.info.hwnd })).kind, "scroll-state-unknown");
  assert.deepEqual(workerCalls, []);
  report.checks.push("Qt page and checker projections agree, distinguish absent tools and never scroll a table as a form");
  const redactPassword = nodes => nodes.map(node => node.aid.endsWith("syntheticSecret") ? { ...node, val: null, ro: null } : node);
  assert.deepEqual(redactPassword(snapshot.nodes), redactPassword(independent.nodes), "Public native tree must match independent Windows UIA");
  const geometryModel = async () => {
    const reply = await sessions[0].client.request("table_snapshot", { maxRows: 1000 }, 5000);
    assert.equal(reply.result.ok, true, JSON.stringify(reply.result)); assert.equal(reply.result.complete, true);
    return reply.result;
  };
  const geometryBefore = await geometryModel();
  const identityModel = (await sessions[0].client.request("table_snapshot", { maxRows: 1000, withCursorFocusBinding: true }, 5000)).result;
  const binding = identityModel.cursorFocusBinding, wantedCell = independent.cells.find(cell => cell.name === "row-0-cell-4");
  assert(wantedCell, "Independent UIA did not resolve the ordinary fixture cell");
  assert(binding, "The complete fixture model did not expose a cursor binding");
  const identityArgs = { expectedRootHwnd: first.info.hwnd, expectedPid: sessions[0].client.binding.pid,
    objectId: binding.tableId, modelId: binding.modelId, tableAid: binding.tableAid, modelFingerprint: binding.modelFingerprint,
    text: wantedCell.name, targetRid: wantedCell.rid };
  const identity = (await sessions[0].client.request("table_target_identity", identityArgs, 5000)).result;
  assert.equal(identity.ok, true, JSON.stringify(identity));
  assert.deepEqual([identity.row, identity.column, identity.targetRid, identity.mutationAttempted], [0, 4, wantedCell.rid, false]);
  const staleIdentity = (await sessions[0].client.request("table_target_identity", { ...identityArgs, targetRid: "42.111.4.-99" }, 5000)).result;
  assert.equal(staleIdentity.ok, false); assert.equal(staleIdentity.mutationAttempted, false);
  const objectReply = await sessions[0].client.request("objects", { projection: "full", visibleOnly: true, maxObjects: 20_000 }, 5000);
  assert.equal(objectReply.result.ok, true, JSON.stringify(objectReply.result)); assert.equal(objectReply.result.complete, true);
  assert.equal(objectReply.result.windowEnabled, true); assert.equal(objectReply.result.modalBlocked, false);
  const geometryObjects = objectReply.result.objects;
  assert.equal(new Set(geometryObjects.map(object => object.id)).size, geometryObjects.length);
  const geometryTables = geometryObjects.filter(object => object.class === "DialogUITable" && object.name === "syntheticTable");
  assert.equal(geometryTables.length, 1); const geometryTable = geometryTables[0];
  assert.equal(geometryTable.id, geometryBefore.table.id); assert.equal(geometryTable.name, geometryBefore.table.name);
  const geometryViewports = geometryObjects.filter(object => object.parentId === geometryTable.id
    && object.class === "QWidget" && object.name === "qt_scrollarea_viewport");
  assert.equal(geometryViewports.length, 1); const geometryViewport = geometryViewports[0];
  for (const object of [geometryTable, geometryViewport]) {
    assert.equal(object.visible, true); assert.equal(object.enabled, true);
    assert(Array.isArray(object.nativeScreenRect) && object.nativeScreenRect.length === 4
      && object.nativeScreenRect.every(Number.isFinite) && object.nativeScreenRect[2] > 0 && object.nativeScreenRect[3] > 0);
    assert(Array.isArray(object.rootRect) && object.rootRect.length === 4
      && object.rootRect.every(Number.isSafeInteger) && object.rootRect[2] > 0 && object.rootRect[3] > 0);
  }
  const containsRect = (outer, inner) => inner[0] >= outer[0] && inner[1] >= outer[1]
    && inner[0] + inner[2] <= outer[0] + outer[2] && inner[1] + inner[3] <= outer[1] + outer[3];
  assert(containsRect(geometryTable.nativeScreenRect, geometryViewport.nativeScreenRect), "Native viewport must belong to the native table bounds");
  assert(containsRect(geometryTable.rootRect, geometryViewport.rootRect), "Qt-root geometry remains a separate contained coordinate space");
  const geometrySnapshot = await read("snapshot", { types: ["Table"], maxNodes: 5000 });
  assert.equal(geometrySnapshot.ok, true); assert.equal(geometrySnapshot.hwnd, first.info.hwnd); assert.equal(geometrySnapshot.stats.truncated, false);
  const accessibleTables = geometrySnapshot.nodes.filter(node => node.type === "Table" && node.aid.endsWith(".syntheticTable"));
  assert.equal(accessibleTables.length, 1); const accessibleTable = accessibleTables[0];
  const accessibleRect = [accessibleTable.x, accessibleTable.y, accessibleTable.w, accessibleTable.h];
  const nativePixels = geometryTable.nativeScreenRect.map(Math.trunc);
  assert(nativePixels.every(Number.isSafeInteger) && nativePixels[2] > 0 && nativePixels[3] > 0);
  assert(accessibleRect.every((value, index) => Math.abs(value - nativePixels[index]) <= 1), "Producer and fresh Qt accessibility must agree in native pixels");
  const independentTable = independent.nodes.filter(node => node.type === "Table" && node.rid === accessibleTable.rid && node.aid === accessibleTable.aid);
  assert.equal(independentTable.length, 1);
  assert([independentTable[0].x, independentTable[0].y, independentTable[0].w, independentTable[0].h]
    .every((value, index) => Math.abs(value - nativePixels[index]) <= 1), "Native pixels must also match the independently observed UIA table");
  const geometryAfter = await geometryModel();
  for (const key of ["rows", "columns", "headers", "hiddenColumns", "hiddenRows", "values", "rowFingerprints", "readRows",
    "canFetchMore", "complete", "cursorFocusBinding", "table", "tableCount", "summary", "binding", "summaries"])
    assert.deepEqual(geometryAfter[key], geometryBefore[key], "Read-only geometry must preserve model and identity: " + key);
  report.nativeViewportGeometry = { coordinateSpace: "qt-native-screen", tableId: geometryTable.id, viewportId: geometryViewport.id,
    tableNativeScreenRect: geometryTable.nativeScreenRect, viewportNativeScreenRect: geometryViewport.nativeScreenRect,
    tableRootRect: geometryTable.rootRect, viewportRootRect: geometryViewport.rootRect, accessibleRect, modelUnchanged: true };
  report.checks.push("Exact table and genuine viewport producer geometry matches fresh native accessibility and independent UIA without DPI inference; model and identity remain unchanged");
  assert(!JSON.stringify(snapshot).includes("must-not-be-exposed"));
  assert(snapshot.nodes.some(node => /^42\.-?\d+$/u.test(node.rid)), "Fixture must cover a native child-window fragment root");
  const fields = snapshot.nodes.filter(node => node.aid.endsWith("syntheticField"));
  assert.equal(fields.length, 1);
  const fieldRid = fields[0].rid;
  assert.equal((await read("get_value", { rid: fieldRid })).value, "Native field – пример");
  const qtField = await read("get_value", { selectorNamespace: "qt-object", aid: "syntheticField", hwnd: first.info.hwnd });
  assert.equal(qtField.ok, true, JSON.stringify(qtField)); assert.equal(qtField.value, "Native field – пример");
  assert.equal(qtField.node.aid, "syntheticField"); assert.match(qtField.node.rid, /^qt:/u);
  const qtFieldByObservedRid = await read("get_value", { selectorNamespace: "qt-object", aid: "syntheticField",
    rid: qtField.node.rid, hwnd: first.info.hwnd });
  assert.equal(qtFieldByObservedRid.ok, true, JSON.stringify(qtFieldByObservedRid));
  assert.equal(qtFieldByObservedRid.value, "Native field – пример");
  assert.equal(qtFieldByObservedRid.node.rid, qtField.node.rid);
  const limited = await read("snapshot", { maxNodes: 2 });
  assert.equal(limited.count, 2); assert.equal(limited.stats.truncated, true);
  assert.deepEqual(limited.nodes, snapshot.nodes.slice(0, 2));
  const filtered = await read("snapshot", { types: ["eDiT"], namedOnly: true, maxNodes: 5000 });
  assert.deepEqual(filtered.nodes, snapshot.nodes.filter(node => node.type === "Edit" && node.name));
  assert.equal(filtered.stats.n, snapshot.stats.n);
  const projectionCases = [
    { operation: "read_page", args: {} }, { operation: "read_page", args: { minX: -1000000, maxX: 1000000 } },
    { operation: "subpages", args: {} }, { operation: "find", args: { type: "CheckBox" } },
    { operation: "find", args: { aid: "syntheticFi?ld" } }, { operation: "find", args: { name: "Synthetic*", contains: true } },
    { operation: "find", args: { name: "Synthetic STRASSE" } },
  ].map(test => ({ ...test, nodes: redactPassword(independent.nodes).map(node => test.operation === "find"
    ? { ...node, val: null, ro: null, checked: null, selected: null } : node), rect: independent.rect, stats: snapshot.stats }));
  const oracle = await pageProjectionOracle(projectionCases);
  for (const [index, test] of projectionCases.entries()) {
    const result = await read(test.operation, test.args);
    assert.equal(result.ok, true, JSON.stringify(result)); assert.equal(result.backend, "qt");
    const { backend, nativeDurationMs, stats, ...projection } = result;
    const { stats: oracleStats, ...expected } = oracle.results[index];
    assert.deepEqual(projection, expected, test.operation + JSON.stringify(test.args));
  }
  assert.equal(oracle.results[0].heading, "Synthetic heading");
  assert(oracle.results[2].anzahl > 0, "Native fixture must expose a subpage action within the content bounds");
  report.checks.push("Native find/read_page/subpages match the actual Worker projection bodies over independently observed UIA nodes and Win32 bounds");
  await first.command("install-menus");
  await exerciseQtMenus(sessions[0].client, rawOptions.profile, uiaSnapshot);
  await first.command("remove-menus");
  await exerciseQtWarning(sessions[0].client, rawOptions.profile, first, uiaSnapshot);
  report.checks.push("Modal warning pixels, UIA identity and receipt verified");
  await exerciseQtAuxiliary(sessions[0].client, rawOptions.profile, first);
  assert.equal((await read("snapshot", { toolWindow: "unknown" })).kind, "bad-args");
  assert.equal((await read("snapshot", { toolWindow: "receiptManager" })).kind, "not-found");
  await first.command("open-tool");
  const tool = await read("snapshot", { toolWindow: "receiptManager" });
  assert.equal(tool.ok, true, JSON.stringify(tool)); assert.notEqual(tool.hwnd, first.info.hwnd);
  assert.equal(tool.toolWindow, "receiptManager");
  assert(tool.nodes.some(node => node.val === "Synthetic tool value"));
  assert.deepEqual(tool.nodes, (await uiaSnapshot(tool.hwnd)).nodes);
  await first.command("duplicate-tool");
  assert.equal((await read("snapshot", { toolWindow: "receiptManager" })).kind, "ambiguous");
  await first.command("close-tools");
  report.checks.push("Catalogue-bound nonmodal tool snapshots match independent UIA and reject duplicate window titles");
  await first.command("open-modal-tool");
  const modalTool = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "BelegManager" }, 5000);
  const blockedMain = await readQtNativeSnapshot(sessions[0].client, {}, 5000);
  assert.equal(blockedMain.modalBlocked, true); assert.equal(blockedMain.activeModalHwnd, modalTool.hwnd);
  const allowedMain = await readQtNativeSnapshot(sessions[0].client,
    { allowedModalTitle: "BelegManager", allowedModalHwnd: modalTool.hwnd }, 5000);
  assert.equal(allowedMain.modalBlocked, false); assert.equal(allowedMain.windowEnabled, true);
  assert.equal(allowedMain.activeModalHwnd, modalTool.hwnd);
  const wrongModal = await readQtNativeSnapshot(sessions[0].client,
    { allowedModalTitle: "BelegManager", allowedModalHwnd: first.info.hwnd }, 5000);
  assert.equal(wrongModal.modalBlocked, true, "A matching title cannot authorize another modal HWND");
  await first.command("close-tools");
  report.checks.push("Main reads behind an owned modal tool require its exact native HWND as well as its title");
  await first.command("open-option-tool");
  const optionWindow = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic options", withCellStates: true }, 5000);
  const optionTables = optionWindow.nodes.filter(node => node.type === "Table"); assert.equal(optionTables.length, 1);
  assert.equal(Object.hasOwn(optionWindow, "tableProof"), false, "Generic snapshots must not read the full receipt model");
  const proofArgs = { tableProofAidSuffix: ".syntheticOptions" };
  // Bind the exact independently discovered fixture table, without assuming
  // its QObject path. Hidden and offscreen cells must keep their logical index.
  proofArgs.tableProofAidSuffix = optionTables[0].aid;
  const proofWindow = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic options", withCellStates: true }, 5000, undefined, proofArgs);
  const proof = proofWindow.tableProof;
  assert(proof); assert.equal(proof.complete, true); assert.equal(proof.canFetchMore, false);
  assert.equal(proof.tableAid, optionTables[0].aid); assert.equal(proof.tableRid, optionTables[0].rid);
  assert.equal(proof.rowCount, 40); assert.equal(proof.columnCount, 3);
  assert.deepEqual(proof.hiddenColumns, [1]); assert.deepEqual(proof.hiddenRows, []);
  assert.equal(proof.rows[39].names[2], "option-39");
  const proofCells = new Map(proof.rows.flatMap(row => row.rids.map((rid, column) => [rid, row.names[column]])));
  for (const node of optionWindow.nodes.filter(node => node.type === "DataItem" && node.aid === proof.tableAid))
    assert.equal(proofCells.get(node.rid), node.name, "Full-model and viewport runtime IDs must identify the same cell");
  const again = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic options", withCellStates: true }, 5000, undefined, proofArgs);
  assert.deepEqual(again.tableProof, proof, "A passive complete read must keep all logical identities");
  assert.deepEqual(again.nodes, optionWindow.nodes, "Complete reads must not scroll, select or focus cells");
  assert.equal((await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic options" }, 5000, undefined,
    { tableProofAidSuffix: ".absentReceiptTable" })).tableProof, null);
  const fullProof = async () => (await readQtNativeSnapshot(sessions[0].client,
    { toolTitle: "Synthetic options" }, 5000, undefined, proofArgs)).tableProof;
  await first.command("hide-option-proof-row");
  const hiddenProof = await fullProof(); assert.equal(hiddenProof.complete, true);
  assert.deepEqual(hiddenProof.hiddenRows, [39]); assert.equal(hiddenProof.rows[39].names[2], "option-39");
  await first.command("show-option-proof-row");
  await first.command("fetchable-option-proof");
  const fetchProof = await fullProof(); assert.equal(fetchProof.complete, false); assert.equal(fetchProof.canFetchMore, true);
  assert.equal(fetchProof.incompleteReason, "model-can-fetch-more"); assert.deepEqual(fetchProof.rows, []);
  await first.command("complete-option-proof");
  await first.command("oversized-option-proof");
  const oversizedProof = await fullProof(); assert.equal(oversizedProof.complete, false);
  assert.equal(oversizedProof.incompleteReason, "model-dimensions-exceed-bound"); assert.deepEqual(oversizedProof.rows, []);
  await first.command("restore-option-proof");
  await first.command("duplicate-option-proof");
  await assert.rejects(fullProof(), /Receipt table is not unique/u);
  await first.command("remove-duplicate-option-proof");
  await first.command("slow-option-proof");
  const slowProof = await fullProof(); assert.equal(slowProof.complete, false);
  assert.equal(slowProof.incompleteReason, "read-time-bound"); assert.deepEqual(slowProof.rows, []);
  await first.command("invalidate-option-proof");
  await assert.rejects(fullProof(), /model changed during its read/u);
  await first.command("restore-option-proof");
  report.checks.push("Complete receipt proofs preserve hidden/offscreen cells and reject fetch-more, size, ambiguity, time and model invalidation without UI actions");
  const optionArgs = { toolTitle: "Synthetic options", expectedRootHwnd: optionWindow.hwnd,
    tableAid: optionTables[0].aid, toggleColumn: 0, labelColumn: 2 };
  const optionsRead = async extra => (await sessions[0].client.request("accessibility_table_options", { ...optionArgs, ...extra }, 5000)).result;
  assert.equal((await optionsRead({ expectedRootHwnd: optionWindow.hwnd + 1 })).code, "stale-window");
  assert.equal((await optionsRead({ tableAid: optionTables[0].aid + ".stale" })).code, "stale");
  assert.equal((await optionsRead({ labelColumn: 0 })).code, "INVALID_OPTION_TABLE");
  const allOptions = await optionsRead({}); assert.equal(allOptions.ok, true, JSON.stringify(allOptions));
  assert.equal(allOptions.complete, true); assert.equal(allOptions.canFetchMore, false);
  assert.equal(allOptions.rowCount, 40); assert.equal(allOptions.columnCount, 3); assert.equal(allOptions.options.length, 40);
  assert.equal(allOptions.options[39].name, "option-39"); assert.equal(allOptions.options[39].selected, true);
  assert.equal(allOptions.options[39].visible, false, "The complete read must include the offscreen last row.");
    const optionSaves = optionWindow.nodes.filter(node => node.type === "Button" && node.aid.endsWith(".optionSave"));
    const optionCounters = optionWindow.nodes.filter(node => node.type === "Text" && node.aid.endsWith(".optionClickCount"));
    assert.equal(optionSaves.length, 1); assert.equal(optionCounters.length, 1); assert.equal(optionSaves[0].on, false);
    const optionOracleRead = async label => {
    const optionOraclePath = join(temporary, `uia-options-${label}.json`);
  const optionOracle = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
    "-File", fileURLToPath(new URL("./qt-native-snapshot-uia.ps1", import.meta.url)),
    "-Hwnd", String(optionWindow.hwnd), "-OptionTableAid", optionTables[0].aid, "-OutputPath", optionOraclePath,
      "-OptionSaveAid", optionSaves[0].aid, "-OptionCounterAid", optionCounters[0].aid,
    "-Desktop", desktop], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let optionOracleErrors = ""; optionOracle.stderr.on("data", chunk => { optionOracleErrors += chunk; });
  const optionOracleTimer = setTimeout(() => optionOracle.kill(), 30_000);
  const [optionOracleCode] = await once(optionOracle, "exit"); clearTimeout(optionOracleTimer);
  assert.equal(optionOracleCode, 0, "Independent UIA option-grid read failed: " + optionOracleErrors);
    return JSON.parse(readFileSync(optionOraclePath, "utf8"));
    };
    const oracleOptions = await optionOracleRead("initial");
  assert.deepEqual(allOptions.options.map(({ index, name, selected }) => ({ index, name, selected })), oracleOptions.options);
  assert.equal(allOptions.rowCount, oracleOptions.rowCount); assert.equal(allOptions.columnCount, oracleOptions.columnCount);
    assert.equal(oracleOptions.saveEnabled, false); assert.equal(oracleOptions.clickCount, 0);
    const optionCheck = async (expectedChecked, checked, notifyClicked, extra = {}) => {
      const fresh = await optionsRead({}); assert.equal(fresh.ok, true);
      const target = fresh.options[0];
      return sessions[0].client.requestAcknowledged("accessibility_action", { toolTitle: "Synthetic options", expectedRootHwnd: optionWindow.hwnd,
        action: "set-table-check-state", rid: target.toggleRid, aid: target.toggleAid, expectedName: target.toggleName,
        expectedChecked, checked, expectedRowTitle: target.name, titleColumn: 2,
        ...(notifyClicked ? { notifyClicked: true, expectedRootAid: optionWindow.root.aid, expectedTableAid: optionTables[0].aid } : {}), ...extra }, 5000);
    };
    const rawOption = await optionCheck(false, true, false); assert.equal(rawOption.result.ok, true); assert.equal(rawOption.result.notificationDispatched, false);
    const rawSnapshot = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic options" }, 5000);
    assert.equal(rawSnapshot.nodes.find(node => node.aid === optionSaves[0].aid).on, false, "A model-role commit alone does not notify application dirty tracking");
    const staleNotification = await optionCheck(true, false, true, { expectedRootAid: optionWindow.root.aid + ".stale" });
    assert.equal(staleNotification.result.ok, false); assert.equal(staleNotification.result.mutationAttempted, false);
    assert.equal((await optionsRead({})).options[0].selected, true);
    const notifiedOption = await optionCheck(true, false, true); assert.equal(notifiedOption.result.ok, true);
    assert.equal(notifiedOption.result.notificationDispatched, true); assert.equal(notifiedOption.receiptAcknowledged, true);
    const notifiedOracle = await optionOracleRead("notified");
    assert.equal(notifiedOracle.options[0].selected, false); assert.equal(notifiedOracle.options[39].selected, true);
    assert.equal(notifiedOracle.saveEnabled, true); assert.equal(notifiedOracle.clickCount, 1, "One typed business notification must enable completion exactly once");
    const noopOption = await optionCheck(false, false, true); assert.equal(noopOption.result.ok, true); assert.equal(noopOption.result.notificationDispatched, false);
    const noopSnapshot = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic options" }, 5000);
    assert.equal(noopSnapshot.nodes.find(node => node.aid === optionCounters[0].aid).name, "1");
  await first.command("mixed-option-tool"); assert.equal((await optionsRead({})).code, "INVALID_OPTION_TABLE");
  await first.command("empty-option-tool");
  const emptyOptions = await optionsRead({}); assert.equal(emptyOptions.ok, true); assert.equal(emptyOptions.rowCount, 0);
  assert.deepEqual(emptyOptions.options, []); await first.command("close-option-tool");
  assert.equal((await optionsRead({})).code, "not-found");
  report.checks.push("Complete Qt option-grid reads match independent UIA across offscreen rows and hidden columns; empty grids are explicit and stale/partial bindings are refused");
    report.checks.push("Exact checkbox model commits optionally notify the typed clicked signal once; independent UIA proves application save readiness, stale roots/no-ops do not notify, and callback-invalidated bindings report unknown outcomes");
  report.checks.push("Public native snapshot matches independent UIA nodes, IDs, parents, geometry, types and values; limits and filters preserve original indices");
  report.checks.push("Actual Win32 discovery reads the owned marker and binds process/window birth without any PowerShell inventory or discovery seam");
  const actionTarget = snapshot.nodes.filter(node => node.aid.endsWith("syntheticAction"));
  assert.equal(actionTarget.length, 1);
  const actionResult = await sessions[0].client.requestAcknowledged("accessibility_action", {
    rid: actionTarget[0].rid, aid: actionTarget[0].aid, expectedName: "Synthetic action", action: "press",
  }, 5000);
  assert.equal(actionResult.result.ok, true, JSON.stringify(actionResult.result));
  assert.equal(actionResult.result.mutationAttempted, true);
  assert.equal(actionResult.receiptAcknowledged, true);
  await delay(200);
  assert.equal((await read("get_value", { aid: "syntheticField" })).value, "Changed by native action");
  report.checks.push("An exact runtime-ID, automation-ID and name-bound Qt action executes once and is receipt-acknowledged without physical input");
  const tableActionTarget = snapshot.nodes.filter(node => node.type === "DataItem" && node.name === "row-0-cell-0");
  assert.equal(tableActionTarget.length, 1);
  const tableAction = await sessions[0].client.requestAcknowledged("accessibility_action", {
    rid: tableActionTarget[0].rid, aid: tableActionTarget[0].aid,
    expectedName: tableActionTarget[0].name, action: "activate-table-cell",
  }, 5000);
  assert.equal(tableAction.result.ok, true, JSON.stringify(tableAction.result));
  assert.equal(tableAction.result.mutationAttempted, true);
  assert.equal(tableAction.receiptAcknowledged, true);
  await delay(200);
  assert.equal((await read("get_value", { aid: "syntheticField" })).value, "Changed by table action");
  report.checks.push("An exact Qt table-cell activation emits the table click without physical input");
  await first.command("open-navigation-tool");
  const navigationTree = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic navigation" }, 5000);
  const nestedTargets = navigationTree.nodes.filter(node => node.type === "TreeItem" && node.name === "Nested target");
  assert.equal(nestedTargets.length, 1);
  const nestedTarget = nestedTargets[0];
  const navigationAction = async extra => sessions[0].client.requestAcknowledged("accessibility_action", {
    toolTitle: "Synthetic navigation", expectedRootHwnd: navigationTree.hwnd,
    rid: nestedTarget.rid, aid: nestedTarget.aid, expectedName: nestedTarget.name, action: "activate-navigation-item", ...extra,
  }, 5000);
  const wrongNavigationRoot = await navigationAction({ expectedRootHwnd: first.info.hwnd });
  assert.equal(wrongNavigationRoot.result.ok, false); assert.equal(wrongNavigationRoot.result.mutationAttempted, false);
  assert.equal(wrongNavigationRoot.result.code, "stale-window");
  const wrongNavigationName = await navigationAction({ expectedName: "Foreign heading" });
  assert.equal(wrongNavigationName.result.ok, false); assert.equal(wrongNavigationName.result.mutationAttempted, false);
  const nestedAction = await navigationAction({});
  assert.equal(nestedAction.result.ok, true, JSON.stringify(nestedAction)); assert.equal(nestedAction.receiptAcknowledged, true);
  assert.equal(nestedAction.result.modelIndexBinding, "viewport-hierarchical");
  assert.equal(nestedAction.result.dispatch, "qt-navigation-signal");
  const navigationAfter = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic navigation" }, 5000);
  assert.equal(navigationAfter.nodes.find(node => node.aid.endsWith("navigationBusinessModel")).val, "Parent heading/Nested target");
  assert.equal(navigationAfter.nodes.find(node => node.aid.endsWith("navigationClickCount")).val, "1");
  const independentNavigation = await uiaSnapshot(navigationTree.hwnd);
  assert.equal(independentNavigation.nodes.find(node => node.aid.endsWith("navigationBusinessModel")).val, "Parent heading/Nested target");
  assert.equal(independentNavigation.nodes.find(node => node.aid.endsWith("navigationClickCount")).val, "1");
  const flatNavigation = await sessions[0].client.requestAcknowledged("accessibility_action", {
    expectedRootHwnd: first.info.hwnd, rid: tableActionTarget[0].rid, aid: tableActionTarget[0].aid,
    expectedName: tableActionTarget[0].name, action: "activate-navigation-item",
  }, 5000);
  assert.equal(flatNavigation.result.ok, false); assert.equal(flatNavigation.result.mutationAttempted, false);
  assert.equal(flatNavigation.result.code, "ACTION_UNSUPPORTED");
  await first.command("close-navigation-tool");
  report.checks.push("An exact hierarchical navigation label activates its nested model index once; independent UIA confirms the business model, while stale bindings and flat tables are refused");
  const editTarget = async (suffix, capture) => {
    const current = await read("snapshot");
    assert.equal(current.ok, true, JSON.stringify(current));
    const candidates = current.nodes.filter(node => node.aid.endsWith(suffix));
    assert.equal(candidates.length, 1, suffix);
    if (capture) capture(editDiagnosticSnapshot(current));
    return candidates[0];
  };
  const editAction = async (target, action, args = {}) => {
    const result = await sessions[0].client.requestAcknowledged("accessibility_action", {
      rid: target.rid, aid: target.aid, expectedName: target.name, expectedRootHwnd: first.info.hwnd, action, ...args,
    }, 5000);
    return result;
  };
  const literal = "Native +^%~(){}[] äÖß € Україна 🚀 middle";
  const armStarted = performance.now();
  report.firstEditWindow = { command: "trace-first-edit-arm", startedAt: new Date().toISOString(),
    schedulingIntrusion: "Diagnostic-only queued GUI arm and two passive clock probes; no native mutation deadline is changed." };
  report.firstEditWindow.acknowledgment = await first.command(report.firstEditWindow.command);
  report.firstEditWindow.completedAt = new Date().toISOString();
  report.firstEditWindow.ms = performance.now() - armStarted;
  assert.equal(report.firstEditWindow.acknowledgment, "trace-first-edit-arm");
  let firstEditBefore;
  const lineTarget = await editTarget(".syntheticField", snapshot => { firstEditBefore = snapshot; });
  report.firstEditWindow.nativeClockBefore = JSON.parse(await first.command("trace-clock-probe"));
  firstEditContext = { item: first, session: sessions[0], before: firstEditBefore,
    request: { operation: "accessibility_action", action: "replace-edit-text", startedAt: new Date().toISOString(),
      target: { rid: lineTarget.rid, aid: lineTarget.aid, expectedName: lineTarget.name, expectedRootHwnd: first.info.hwnd },
      expectedValue: "Changed by table action", value: literal } };
  const firstEditStarted = performance.now();
  firstEditContext.startedPerformanceMs = firstEditStarted;
  report.firstEditMeasurement = { request: firstEditContext.request, before: firstEditBefore };
  const replaced = await editAction(lineTarget, "replace-edit-text", { expectedValue: "Changed by table action", value: literal });
  firstEditContext.response = { ...replaced, completedAt: new Date().toISOString(), ms: performance.now() - firstEditStarted };
  report.firstEditMeasurement.request = { ...firstEditContext.request, id: replaced.result.id };
  report.firstEditMeasurement.response = firstEditContext.response;
  report.firstEditNativePhases = inspectNativeEditPhases(replaced.result, { complete: true, successfulLineEdit: true });
  report.firstEditWindow.nativeClockAfter = JSON.parse(await first.command("trace-clock-probe"));
  assert.equal(replaced.result.ok, true, JSON.stringify(replaced.result)); assert.equal(replaced.receiptAcknowledged, true);
  assert.equal(report.firstEditNativePhases.valid, true, JSON.stringify(report.firstEditNativePhases));
  assert.equal((await read("get_value", { aid: "syntheticField" })).value, literal);
  assert.equal((await read("get_value", { aid: "syntheticCommittedModel" })).value, literal);
  assert.equal((await read("get_value", { aid: "syntheticEditedCount" })).value, "1");
  const wrongRoot = await editAction(await editTarget(".syntheticField"), "replace-edit-text", {
    expectedValue: literal, value: "Must not commit", expectedRootHwnd: first.info.hwnd + 1,
  });
  assert.equal(wrongRoot.result.ok, false); assert.equal(wrongRoot.result.code, "stale-window");
  assert.equal(wrongRoot.result.mutationAttempted, false); assert.equal(wrongRoot.receiptAcknowledged, false);
  assert.equal(wrongRoot.result.outcomeUnknown, false, "The actual no-mutation producer must explicitly acknowledge its known outcome.");
  assert.equal((await read("get_value", { aid: "syntheticCommittedModel" })).value, literal);
  assert.equal((await read("get_value", { aid: "syntheticEditedCount" })).value, "1");
  const staleEdit = await editAction(lineTarget, "replace-edit-text", { expectedValue: "Changed by table action", value: "Do not write" });
  assert.equal(staleEdit.result.ok, false); assert.equal(staleEdit.result.mutationAttempted, false);
  assert.equal((await read("get_value", { aid: "syntheticCommittedModel" })).value, literal);
  for (const suffix of [".syntheticSecret", ".syntheticCommittedModel"]) {
    const target = await editTarget(suffix);
    const rejected = await editAction(target, "replace-edit-text", { expectedValue: "", value: "Do not write" });
    assert.equal(rejected.result.ok, false); assert.equal(rejected.result.mutationAttempted, false);
    assert.equal(rejected.receiptAcknowledged, false);
  }
  const cleared = await editAction(await editTarget(".syntheticField"), "replace-edit-text", { expectedValue: literal, value: "" });
  assert.equal(cleared.result.ok, true); assert.equal(cleared.receiptAcknowledged, true);
  assert.equal((await read("get_value", { aid: "syntheticCommittedModel" })).value, "");
  assert.equal((await read("get_value", { aid: "syntheticEditedCount" })).value, "2");
  const dateTarget = await editTarget(".syntheticDateEdit");
  const dateEdit = await editAction(dateTarget, "replace-edit-text", { expectedValue: "01.01.2025", value: "15.01.2025" });
  assert.equal(dateEdit.result.ok, true, JSON.stringify(dateEdit.result)); assert.equal(dateEdit.receiptAcknowledged, true);
  assert.equal((await read("get_value", { aid: "syntheticDateModel" })).value, "2025-01-15");
  assert.equal(await first.command("date-commit-count"), "1", "The spin-box commit signal must reach its model exactly once");
  const dropdown = await read("combo_options", { aid: ".syntheticTaxCombo", hwnd: first.info.hwnd });
  assert.equal(dropdown.ok, true, JSON.stringify(dropdown));
  assert.equal(dropdown.backend, "qt");
  assert.equal(dropdown.collapsedAfterRead, true);
  assert.equal(dropdown.current, "");
  assert.deepEqual(dropdown.options.map(option => [option.index, option.name, option.enabled]),
    [[0, "", true], [1, "7 %", true], [2, "19 %", true]]);
  const choose = { expectedPage: "Synthetic heading", hwnd: first.info.hwnd, ...dropdown.combo,
    expectedCurrent: "", value: "7 %", expectedAfter: "7 %" };
  assert.equal((await read("combo_select", { ...choose, expectedCurrent: "19 %" })).kind, "precondition-failed");
  assert.equal((await read("combo_options", { ...dropdown.combo, rid: "42.111.4.-99" })).kind, "not-found");
  const chosenOption = await read("combo_select", choose);
  assert.equal(chosenOption.ok, true, JSON.stringify(chosenOption));
  assert.equal(chosenOption.verified, true);
  assert.equal(chosenOption.physicalInputUsed, false);
  assert.equal((await read("get_value", { aid: "syntheticRateModel" })).value, "7 %");
  assert.equal(await first.command("rate-text-activated"), "7 %", "A form that listens to the chosen text must receive it");
  assert.equal((await read("combo_options", { rid: dropdown.combo.rid })).current, "7 %");
  assert.equal((await read("combo_select", { ...choose, expectedCurrent: "7 %" })).method, "qt-combo-unchanged");
  assert.deepEqual(workerCalls, []);
  report.checks.push("Public Qt dropdown options and exact selection agree with the independent activation model, including a no-op and stale selectors");
  for (const rate of ["19", "7", "0"]) {
    const rateTarget = await editTarget(".syntheticRateEdit");
    const chosen = await editAction(rateTarget, "select-combo-value", { expectedValue: rateTarget.val, value: rate });
    assert.equal(chosen.result.ok, true, JSON.stringify(chosen.result)); assert.equal(chosen.receiptAcknowledged, true);
    assert.equal((await read("get_value", { aid: "syntheticRateModel" })).value.replace(/[^0-9]/gu, "") || "0", rate);
  }
  const toggle = await editAction(await editTarget(".syntheticCheck"), "toggle-check-box", { expectedChecked: true, checked: false });
  assert.equal(toggle.result.ok, true); assert.equal(toggle.receiptAcknowledged, true);
  assert.equal((await read("get_value", { aid: "syntheticCheckModel" })).value, "false");
  const wrongToggle = await editAction(await editTarget(".syntheticCheck"), "toggle-check-box", { expectedChecked: true, checked: true });
  assert.equal(wrongToggle.result.ok, false); assert.equal(wrongToggle.result.mutationAttempted, false);
  for (const value of ["Literal Ελληνικά 🚀 middle +^%~(){}[]", ""]) {
    const noteTarget = await editTarget(".syntheticNote");
    const changed = await editAction(noteTarget, "replace-edit-text", { expectedValue: noteTarget.val, value });
    assert.equal(changed.result.ok, true, JSON.stringify(changed.result)); assert.equal(changed.receiptAcknowledged, true);
    assert.equal((await read("get_value", { aid: "syntheticNoteModel" })).value, value);
    const independentlyObserved = await uiaSnapshot(first.info.hwnd);
    assert.equal(independentlyObserved.nodes.filter(node => node.aid.endsWith(".syntheticNote"))[0].val, value);
  }
  report.checks.push("Exact Qt edit/date/combo/checkbox commits update independent business-signal models and UIA; literals, Unicode, empty values, stale/readonly/password guards and receipt acknowledgments pass");
  const tableCheckTarget = async name => {
    const current = await read("snapshot");
    const candidates = current.nodes.filter(node => node.type === "DataItem" && node.name === name);
    assert.equal(candidates.length, 1); return candidates[0];
  };
  const tableCheckArgs = { expectedChecked: false, checked: true, titleColumn: 2, expectedRowTitle: "row-0-cell-2" };
  const wrongTableRow = await editAction(await tableCheckTarget("row-0-cell-1"), "set-table-check-state", {
    ...tableCheckArgs, expectedRowTitle: "row-1-cell-2",
  });
  assert.equal(wrongTableRow.result.ok, false); assert.equal(wrongTableRow.result.mutationAttempted, false);
  assert.equal((await read("get_value", { aid: "syntheticTableCheckCommits" })).value, "0");
  const wrongTableRoot = await editAction(await tableCheckTarget("row-0-cell-1"), "set-table-check-state", {
    ...tableCheckArgs, expectedRootHwnd: first.info.hwnd + 1,
  });
  assert.equal(wrongTableRoot.result.ok, false); assert.equal(wrongTableRoot.result.code, "stale-window");
  assert.equal(wrongTableRoot.result.mutationAttempted, false);
  for (const name of ["row-0-cell-3", "row-0-cell-4"]) {
    const rejected = await editAction(await tableCheckTarget(name), "set-table-check-state", tableCheckArgs);
    assert.equal(rejected.result.ok, false); assert.equal(rejected.result.mutationAttempted, false);
  }
  const checkedTable = await editAction(await tableCheckTarget("row-0-cell-1"), "set-table-check-state", tableCheckArgs);
  assert.equal(checkedTable.result.ok, true, JSON.stringify(checkedTable.result)); assert.equal(checkedTable.receiptAcknowledged, true);
  assert.equal((await read("get_value", { aid: "syntheticTableCheckModel" })).value, "true");
  assert.equal((await read("get_value", { aid: "syntheticTableCheckCommits" })).value, "1");
  assert.equal((await uiaSnapshot(first.info.hwnd, true)).cells.find(cell => cell.name === "row-0-cell-1").toggleState, "On");
  const staleTableCheck = await editAction(await tableCheckTarget("row-0-cell-1"), "set-table-check-state", tableCheckArgs);
  assert.equal(staleTableCheck.result.ok, false); assert.equal(staleTableCheck.result.mutationAttempted, false);
  assert.equal((await read("get_value", { aid: "syntheticTableCheckCommits" })).value, "1");
  const uncheckedTable = await editAction(await tableCheckTarget("row-0-cell-1"), "set-table-check-state", {
    ...tableCheckArgs, expectedChecked: true, checked: false,
  });
  assert.equal(uncheckedTable.result.ok, true); assert.equal(uncheckedTable.receiptAcknowledged, true);
  assert.equal((await read("get_value", { aid: "syntheticTableCheckModel" })).value, "false");
  assert.equal((await read("get_value", { aid: "syntheticTableCheckCommits" })).value, "2");
  assert.equal((await uiaSnapshot(first.info.hwnd, true)).cells.find(cell => cell.name === "row-0-cell-1").toggleState, "Off");
  const sameTableCheck = await editAction(await tableCheckTarget("row-0-cell-1"), "set-table-check-state", {
    ...tableCheckArgs, expectedChecked: false, checked: false,
  });
  assert.equal(sameTableCheck.result.ok, true); assert.equal(sameTableCheck.result.mutationAttempted, false);
  assert.equal((await read("get_value", { aid: "syntheticTableCheckCommits" })).value, "2");
  report.checks.push("Exact table CheckStateRole commits reach the independent dataChanged business model and UIA; stale row/window/state, partial and noncheckable cells are rejected without a commit");
  await first.command("change-field");
  assert.equal((await read("get_value", { aid: "syntheticField" })).value, "Changed by fixture");
  assert.equal((await read("get_value", { rid: fieldRid })).value, "Changed by fixture");
  const password = await read("get_value", { aid: "syntheticSecret" }); assert.equal(password.ok, false);
  const table = await read("table_read", { maxRows: 600 });
  assert.equal(table.ok, true, JSON.stringify(table)); assert.equal(table.nativeTable.modelRows, 500);
  assert.equal(table.vollstaendig, true); assert.equal(table.anzahl, 499); assert.equal(table.kopf.length, 6);
  await first.command("change-cell");
  assert.equal((await read("table_read", { maxRows: 1 })).zeilen[0][4], "Changed cell");
  report.checks.push("Fresh public HTTP field/table reads use one lazy OS-verified native broker; hidden rows/columns and password controls are handled");
  for (const op of ["field_set_value", "table_set_cell", "select_navigation", "save_disposable"]) {
    const rejected = await sessions[0].client.requestAcknowledged(op);
    assert.equal(rejected.result.code, "UNSUPPORTED_OPERATION"); assert.equal(rejected.result.mutationAttempted, false);
    assert.equal(rejected.receiptAcknowledged, false);
  }
  assert.equal((await read("get_value", { aid: "syntheticField" })).value, "Changed by fixture");
  report.checks.push("Generic field, table, navigation and save mutations remain unavailable through the distributed bridge");
  await exerciseCompletion(sessions[0].client, first);
  const second = await fixture();
  await assert.rejects(discoverQtNativeTarget(discoveryOptions), error => error.kind === "ambiguous");
  assert.equal((await discoverQtNativeTarget({ ...discoveryOptions, hwnd: first.info.hwnd })).pid, first.info.pid);
  const sibling = await discoverQtNativeTarget({ ...discoveryOptions, hwnd: second.info.hwnd });
  assert.equal(sibling.pid, second.info.pid); assert.equal(sibling.hwnd, second.info.hwnd);
  assert.equal(sibling.creationTime, second.info.creationTime); assert.equal(sibling.desktop, desktop);
  assert.equal((await read("get_value", { aid: "syntheticField", hwnd: second.info.hwnd })).value, "Native field – пример");
  assert.equal((await read("get_value", { aid: "syntheticField" })).kind, "ambiguous");
  assert.equal((await read("get_value", { aid: "syntheticField", hwnd: first.info.hwnd })).value, "Changed by fixture");
  assert.equal((await read("get_value", { aid: "syntheticField", hwnd: first.info.hwnd })).ok, true);
  second.child.stdin.write("quit\n"); await second.exited; assert.equal(second.child.exitCode, 0);
  const retainedSessionCount = sessions.length;
  assert.equal((await read("get_value", { aid: "syntheticField" })).value, "Changed by fixture",
    "Implicit selection must rediscover only the surviving marker owner.");
  assert.equal((await read("get_value", { aid: "syntheticField", hwnd: second.info.hwnd })).ok, false,
    "An explicitly closed target must not silently reconnect to its surviving sibling.");
  assert.equal(sessions.length, retainedSessionCount, "Closed explicit bindings must not create replacement brokers.");
  writeFileSync(markerPath, JSON.stringify({ ...marker, pid: second.info.pid }));
  const deadStatus = await read("desktop_status");
  assert.equal(deadStatus.ok, true); assert.equal(deadStatus.processIdentity, null); assert.equal(deadStatus.markeVeraltet, true);
  writeFileSync(markerPath, JSON.stringify({ ...marker, name: desktop + "_Absent" }));
  const missingDesktop = await read("desktop_status");
  assert.equal(missingDesktop.ok, true, JSON.stringify(missingDesktop)); assert.equal(missingDesktop.desktopErreichbar, false);
  writeFileSync(markerPath, JSON.stringify(marker));
  report.checks.push("Public desktop_status uses fresh Win32 diagnostics without injection/PowerShell; absent, malformed, foreign, stale and changed markers are checked");
  await assert.rejects(discoverQtNativeTarget({ ...discoveryOptions, marker: { ...marker, pid: second.info.pid } }), error => error.kind === "desktop-marker-stale");
  await first.command("disable"); assert.equal((await read("get_value", { aid: "syntheticField", hwnd: first.info.hwnd })).ok, false);
  await first.command("enable"); assert.equal((await read("get_value", { aid: "syntheticField", hwnd: first.info.hwnd })).ok, true);
  await first.command("delete-field"); assert.equal((await read("get_value", { aid: "syntheticField", hwnd: first.info.hwnd })).kind, "not-found");
  assert.equal((await read("get_value", { rid: fieldRid, hwnd: first.info.hwnd })).kind, "not-found");
  report.checks.push("New window ambiguity, disabled windows and destroyed QObjects are observed on the retained connection");
  // Unknown mutation outcomes deliberately make this application refuse later
  // writes. Exercise that permanent barrier after the other mutation oracles.
  await first.command("open-option-tool");
  const invalidatingWindow = await readQtNativeSnapshot(sessions[0].client, { toolTitle: "Synthetic options" }, 5000);
  const invalidatingTables = invalidatingWindow.nodes.filter(node => node.type === "Table"); assert.equal(invalidatingTables.length, 1);
  const invalidatingGrid = (await sessions[0].client.request("accessibility_table_options", { toolTitle: "Synthetic options",
    expectedRootHwnd: invalidatingWindow.hwnd, tableAid: invalidatingTables[0].aid, toggleColumn: 0, labelColumn: 2 }, 5000)).result;
  assert.equal(invalidatingGrid.ok, true); const invalidatingTarget = invalidatingGrid.options[0];
  await first.command("remove-option-on-click");
  const disappearingOption = await sessions[0].client.requestAcknowledged("accessibility_action", { action: "set-table-check-state",
    toolTitle: "Synthetic options", expectedRootHwnd: invalidatingWindow.hwnd, rid: invalidatingTarget.toggleRid,
    aid: invalidatingTarget.toggleAid, expectedName: invalidatingTarget.toggleName, expectedChecked: false, checked: true,
    expectedRowTitle: invalidatingTarget.name, titleColumn: 2, notifyClicked: true,
    expectedRootAid: invalidatingWindow.root.aid, expectedTableAid: invalidatingTables[0].aid }, 5000);
  assert.equal(disappearingOption.result.ok, false); assert.equal(disappearingOption.result.mutationAttempted, true);
  assert.equal(disappearingOption.result.outcomeUnknown, true, "A notification that invalidates its persistent index must never report success");
  const blockedReplay = await sessions[0].client.requestAcknowledged("accessibility_action", {
    rid: actionTarget[0].rid, aid: actionTarget[0].aid, expectedName: "Synthetic action", action: "press" }, 5000);
  assert.equal(blockedReplay.result.code, "RECOVERY_REQUIRED"); assert.equal(blockedReplay.result.mutationAttempted, false);
  await first.command("close-option-tool");
  for (const command of ["validate-field", "mask-field"]) {
    const validatedFixture = await fixture();
    await validatedFixture.command(command);
    const validationSession = await startQtNativeBroker({ package: nativePackage, expectedImage: executable,
      timeoutMs: 5000, target: validatedFixture.info });
    try {
      const before = await readQtNativeSnapshot(validationSession.client, { maxNodes: 5000 }, 5000);
      const target = before.nodes.find(node => node.aid.endsWith(".syntheticField"));
      assert(target); assert.equal(target.val, "10");
      const overlong = await validationSession.client.requestAcknowledged("accessibility_action", {
        expectedRootHwnd: validatedFixture.info.hwnd, rid: target.rid, aid: target.aid, expectedName: target.name,
        action: "replace-edit-text", expectedValue: "10", value: "123",
      }, 5000);
      assert.equal(overlong.result.ok, false, command);
      assert.equal(overlong.result.code, "EDIT_VALIDATION_FAILED");
      assert.equal(overlong.result.mutationAttempted, false);
      assert.equal(overlong.result.outcomeUnknown, false);
      assert.equal(overlong.receiptAcknowledged, false);
      assert.equal(overlong.result.mutationReceipt, undefined);
      assert.equal(overlong.result.nativeEditTrace.captureComplete, true);
      assert.equal(overlong.result.nativeEditTrace.records.some(record => record.phase === "prepare.before"), false);
      const unchanged = await readQtNativeSnapshot(validationSession.client, { maxNodes: 5000 }, 5000);
      for (const suffix of editDiagnosticFields) {
        assert.equal(unchanged.nodes.find(node => node.aid.endsWith("." + suffix)).val,
          before.nodes.find(node => node.aid.endsWith("." + suffix)).val,
          "Overlong input must preserve text, textEdited count and committed model");
      }
      const refusal = await validationSession.client.requestAcknowledged("accessibility_action", {
        expectedRootHwnd: validatedFixture.info.hwnd, rid: target.rid, aid: target.aid, expectedName: target.name,
        action: "replace-edit-text", expectedValue: "10", value: "1",
      }, 5000);
      assert.equal(refusal.result.ok, false, command);
      assert.equal(refusal.result.code, "EDIT_VALIDATION_FAILED");
      assert.equal(refusal.result.mutationAttempted, true);
      assert.equal(refusal.receiptAcknowledged, true, "The rejected attempted edit must retain its exact acknowledgment");
      const after = await readQtNativeSnapshot(validationSession.client, { maxNodes: 5000 }, 5000);
      assert.equal(after.nodes.find(node => node.aid.endsWith(".syntheticCommittedModel")).val, "Uncommitted model",
        "Intermediate or incomplete input must never emit the model commit signal");
    } finally { await validationSession.close(); }
  }
  report.checks.push("Overlong input is refused before mutation; intermediate validators and incomplete masks refuse model commits; spin-box editingFinished reaches the model once");
  // Only this fresh fixture creates the probe. Its one-shot accessible Name
  // delay happens after exact lookup and before any edit mutation permit.
  const preparationFixture = await fixture();
  assert.equal(await preparationFixture.command("preparation-probe-setup"), "preparation-probe-setup");
  const preparationSession = await startQtNativeBroker({ package: nativePackage, expectedImage: executable,
    timeoutMs: 5000, target: preparationFixture.info });
  try {
    const before = await readQtNativeSnapshot(preparationSession.client, { maxNodes: 5000 }, 5000);
    const targets = before.nodes.filter(node => node.aid.endsWith(".syntheticPreparationField"));
    assert.equal(targets.length, 1); const target = targets[0];
    const baseline = JSON.parse(await preparationFixture.command("preparation-probe-state"));
    assert.equal(baseline.text, "Preparation ASCII sentinel"); assert.equal(target.val, baseline.text);
    assert.equal(baseline.selectionStart, 3); assert.equal(baseline.selectionLength, 5);
    assert.equal(baseline.selectedText, baseline.text.slice(3, 8));
    assert.equal(baseline.nameReadsStarted, 0); assert.equal(baseline.nameReadsCompleted, 0);
    assert.equal(await preparationFixture.command("preparation-probe-arm"), "preparation-probe-arm");
    const cancelled = await preparationSession.client.requestAcknowledged("accessibility_action", {
      expectedRootHwnd: preparationFixture.info.hwnd, rid: target.rid, aid: target.aid, expectedName: target.name,
      action: "replace-edit-text", expectedValue: baseline.text, value: literal,
    }, 5000);
    const phases = inspectNativeEditPhases(cancelled.result, { complete: false, activePhase: "lookup.after" });
    report.preMutationCancellation = { response: cancelled, phases, baseline };
    assert.equal(cancelled.result.ok, false); assert.equal(cancelled.result.code, "GUI_PREPARATION_CANCELLED");
    assert.equal(cancelled.result.preMutationCancellationProtocol, 1);
    assert.equal(cancelled.result.dispatchCancellation, "preparing");
    assert.equal(cancelled.result.mutationAttempted, false); assert.equal(cancelled.result.outcomeUnknown, false);
    assert.equal(Object.hasOwn(cancelled.result, "mutationReceipt"), false);
    assert.equal(cancelled.receiptAcknowledged, false); assert.equal(cancelled.mutationAckMs, 0);
    assert.equal(phases.valid, true, JSON.stringify(phases));
    // This queued receiver drains the original callback; it neither replays nor
    // acknowledges an edit. The returned timeout trace remains an immutable prefix.
    report.preMutationCancellation.drained = JSON.parse(await preparationFixture.command("trace-clock-probe"));
    const drained = JSON.parse(await preparationFixture.command("preparation-probe-state"));
    report.preMutationCancellation.afterDrain = drained;
    assert.deepEqual(drained, { ...baseline, nameReadsStarted: 1, nameReadsCompleted: 1 },
      "Cancelled read-only preparation must leave text, model, cursor, selection, focus and all five signal counts unchanged.");
    const afterDrain = await readQtNativeSnapshot(preparationSession.client, { maxNodes: 5000 }, 5000);
    assert.deepEqual(afterDrain.nodes, before.nodes, "Cancellation must leave the complete fixture snapshot unchanged.");
    const cancelledPing = (await preparationSession.client.request("ping", {}, 5000)).result;
    assert.equal(cancelledPing.ok, true); assert.equal(cancelledPing.recoveryRequired, false);
    assert.equal(cancelledPing.mutationAcknowledgmentRequired, false);
    report.preMutationCancellation.pingAfterDrain = cancelledPing;
    // A distinct fresh request is submitted once after proven cancellation.
    const completed = await preparationSession.client.requestAcknowledged("accessibility_action", {
      expectedRootHwnd: preparationFixture.info.hwnd, rid: target.rid, aid: target.aid, expectedName: target.name,
      action: "replace-edit-text", expectedValue: baseline.text, value: literal,
    }, 5000);
    report.preMutationCancellation.freshEdit = completed;
    assert.equal(completed.result.ok, true, JSON.stringify(completed.result));
    assert.equal(completed.receiptAcknowledged, true);
    assert.equal(inspectNativeEditPhases(completed.result, { complete: true, successfulLineEdit: true }).valid, true);
    const committed = JSON.parse(await preparationFixture.command("preparation-probe-state"));
    report.preMutationCancellation.afterFreshEdit = committed;
    assert.equal(committed.text, literal); assert.equal(committed.pending, literal); assert.equal(committed.model, literal);
    assert.equal(committed.nameReadsStarted, 1); assert.equal(committed.nameReadsCompleted, 1);
    for (const signal of ["textEdited", "textChanged", "editingFinished"])
      assert.equal(committed.signals[signal] - baseline.signals[signal], 1, signal + " must occur exactly once.");
    const final = await readQtNativeSnapshot(preparationSession.client, { maxNodes: 5000 }, 5000);
    assert.equal(final.nodes.find(node => node.aid === target.aid).val, literal);
    const finalPing = (await preparationSession.client.request("ping", {}, 5000)).result;
    assert.equal(finalPing.ok, true); assert.equal(finalPing.recoveryRequired, false);
    assert.equal(finalPing.mutationAcknowledgmentRequired, false);
  } finally { await preparationSession.close(); }
  report.checks.push("A dedicated post-lookup Name delay is cancelled before mutation; draining preserves the complete field, selection, focus, model and five signal counters, then one fresh Unicode edit commits without recovery");
  const slowFixture = await fixture();
  await slowFixture.command("slow-field-commit");
  const slowSession = await startQtNativeBroker({ package: nativePackage, expectedImage: executable,
    timeoutMs: 5000, target: slowFixture.info });
  try {
    const before = await readQtNativeSnapshot(slowSession.client, { maxNodes: 5000 }, 5000);
    const target = before.nodes.find(node => node.aid.endsWith(".syntheticField")); assert(target);
    const committed = await slowSession.client.requestAcknowledged("accessibility_action", {
      expectedRootHwnd: slowFixture.info.hwnd, rid: target.rid, aid: target.aid, expectedName: target.name,
      action: "replace-edit-text", expectedValue: target.val, value: "Slow verified commit",
    }, 5000);
    assert.equal(committed.result.ok, true, JSON.stringify(committed.result));
    assert.equal(committed.receiptAcknowledged, true);
    const after = await readQtNativeSnapshot(slowSession.client, { maxNodes: 5000 }, 5000);
    assert.equal(after.nodes.find(node => node.aid.endsWith(".syntheticCommittedModel")).val, "Slow verified commit");
  } finally { await slowSession.close(); }
  report.checks.push("A bounded slow application commit completes inside the GUI/pipe budget with exact acknowledgment and model readback");
  // A distinct owned fixture proves timeout-prefix visibility. This deliberate
  // unknown result remains an unknown mutation; never acknowledge or resend it.
  const timeoutFixture = await fixture();
  await timeoutFixture.command("timeout-field-commit");
  const timeoutSession = await startQtNativeBroker({ package: nativePackage, expectedImage: executable,
    timeoutMs: 5000, target: timeoutFixture.info });
  try {
    const before = await readQtNativeSnapshot(timeoutSession.client, { maxNodes: 5000 }, 5000);
    const target = before.nodes.find(node => node.aid.endsWith(".syntheticField")); assert(target);
    const unknown = await timeoutSession.client.requestAcknowledged("accessibility_action", {
      expectedRootHwnd: timeoutFixture.info.hwnd, rid: target.rid, aid: target.aid, expectedName: target.name,
      action: "replace-edit-text", expectedValue: target.val, value: "Unknown timed commit",
    }, 5000);
    const phases = inspectNativeEditPhases(unknown.result, { complete: false, activePhase: "commit.before" });
    report.nativeEditTimeout = { response: unknown, phases };
    assert.equal(unknown.result.ok, false); assert.equal(unknown.result.code, "GUI_OPERATION_TIMEOUT");
    assert.equal(unknown.result.outcomeUnknown, true); assert.equal(unknown.result.mutationAttempted, true);
    assert.equal(unknown.receiptAcknowledged, false); assert.equal(unknown.mutationAckMs, 0);
    assert.equal(phases.valid, true, JSON.stringify(phases));
    // The separate receiver confirms that the original GUI call has drained;
    // this is not a mutation acknowledgment. One passive snapshot reconciles it.
    report.nativeEditTimeout.drained = JSON.parse(await timeoutFixture.command("trace-clock-probe"));
    const after = await readQtNativeSnapshot(timeoutSession.client, { maxNodes: 5000 }, 5000);
    assert.equal(after.nodes.find(node => node.aid.endsWith(".syntheticField")).val, "Unknown timed commit");
    assert.equal(after.nodes.find(node => node.aid.endsWith(".syntheticCommittedModel")).val, "Unknown timed commit");
    assert.equal(after.nodes.find(node => node.aid.endsWith(".syntheticEditedCount")).val, "1",
      "The original unknown edit must be submitted once; passive reconciliation must never replay it.");
    const blocked = await timeoutSession.client.requestAcknowledged("accessibility_action", {
      expectedRootHwnd: timeoutFixture.info.hwnd, rid: target.rid, aid: target.aid, expectedName: target.name,
      action: "replace-edit-text", expectedValue: "Unknown timed commit", value: "Blocked after unknown commit",
    }, 5000);
    report.nativeEditTimeout.blockedFreshEdit = blocked;
    assert.equal(blocked.result.ok, false); assert.equal(blocked.result.code, "RECOVERY_REQUIRED");
    assert.equal(blocked.result.mutationAttempted, false); assert.equal(blocked.receiptAcknowledged, false);
    assert.equal(Object.hasOwn(blocked.result, "mutationReceipt"), false);
    const blockedPing = (await timeoutSession.client.request("ping", {}, 5000)).result;
    assert.equal(blockedPing.ok, true); assert.equal(blockedPing.recoveryRequired, true);
    const afterBlocked = await readQtNativeSnapshot(timeoutSession.client, { maxNodes: 5000 }, 5000);
    assert.deepEqual(afterBlocked.nodes, after.nodes, "The recovery gate must not replay or change the original unknown edit.");
    report.nativeEditTimeout.reconciledOnceWithoutReplay = true;
  } finally { await timeoutSession.close(); }
  report.checks.push("A separate unknown edit timeout preserves a bounded immutable native phase prefix; one passive read reconciles its eventual model effect without replay");
  assert.equal(fixtures.length, 7, "The preparation probe must use its own seventh fixture.");
  await stopRuntime(); assert.equal(first.child.exitCode, null);
  report.checks.push("API shutdown ends every native helper while the target application remains alive");
  report.ok = true;
} catch (error) {
  report.error = error.stack; process.exitCode = 1;
  if (firstEditContext && !firstEditContext.response) {
    report.firstEditMeasurement.error = editDiagnosticError(error);
    report.firstEditMeasurement.completedAt = new Date().toISOString();
    report.firstEditMeasurement.ms = performance.now() - firstEditContext.startedPerformanceMs;
  }
  try { await reconcileUnknownFirstEdit(error); }
  catch (diagnosticError) { report.editReconciliationError = editDiagnosticError(diagnosticError); }
} finally {
  try { await stopRuntime(); } catch (error) { report.shutdownError = error.message; process.exitCode = 1; }
  for (const session of sessions) await session.close();
  for (const item of fixtures) {
    if (item.child.exitCode === null) { item.child.stdin.write("quit\n"); await Promise.race([item.exited, delay(3000)]); }
    if (item.child.exitCode === null) { item.child.kill(); process.exitCode = 1; }
    await item.exited;
    await item.closed;
    report.fixtureTraces.push({ fixture: { pid: item.info?.pid, hwnd: item.info?.hwnd, creationTime: item.info?.creationTime },
      diagnostic: fixtureDiagnostic(item) });
    if (report.editFailureReconciliation && item === firstEditContext.item)
      report.editFailureReconciliation.fixtureDiagnosticAtExit = fixtureDiagnostic(item);
    assert.equal(item.child.exitCode, 0, item.diagnostic);
  }
  if (firstEditContext) {
    const diagnostic = report.fixtureTraces.find(trace => trace.fixture.pid === firstEditContext.item.info.pid).diagnostic;
    report.firstEditTraceCoverage = firstEditTraceCoverage(diagnostic, report.firstEditMeasurement, report.firstEditWindow);
    // This is an additional diagnostic assertion after stderr drains. It never
    // replaces the mutation/model assertions or turns an unknown edit into PASS.
    if (report.ok && !process.exitCode) {
      try { assert.equal(report.firstEditTraceCoverage.complete, true, JSON.stringify(report.firstEditTraceCoverage)); }
      catch (error) { report.diagnosticCoverageError = error.stack; process.exitCode = 1; }
    }
  }
  report.ok = Boolean(report.ok && !process.exitCode); report.fixtureCount = fixtures.length;
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  rmSync(resolve(temporary), { recursive: true, force: true });
}
