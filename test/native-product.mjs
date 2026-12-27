import assert from "node:assert/strict";
import "./native-product-restore.mjs";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiExecutor } from "../dist/api-executor.js";
import { evaluateMcpPreflight } from "../dist/mcp-preflight.js";
import { executeNativeProduct, projectNativeProduct } from "../dist/native-product.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const profile = loadProductProfile("2025");
const executable = "C:\\Test\\" + profile.executable.installationFolderName + "\\SSE.exe";
const image = { path: executable, exists: true, fileMajor: profile.engineFileMajor, fileVersion: profile.verifiedBuild,
  productName: "Synthetic", companyName: "Test" };
const loaderBuildIdentity = "SSE_NATIVE_BRIDGE_V2:" + "a".repeat(64);
const options = { package: { manifest: { buildIdentity: loaderBuildIdentity } }, args: {}, profile, executable, timeoutMs: 12000 };
const idle = { ok: true, loaderBuildIdentity, loaderMs: 1, productProtocol: 1, marker: null, executable: image,
  lastInputInfoAvailable: true, foregroundHwnd: 0, processes: [], windows: [], title: "", canary: null };
const active = { pid: 7, name: "SSE", image, eligible: true, commandRead: false, commandCase: null, cpuTicks: "23500000" };
const ignored = { ...active, pid: 8, eligible: false, image: { ...image, path: "C:\\Test\\Unrelated\\SSE.exe" } };
const window = { pid: 7, hwnd: 42, title: "SteuerSparErklärung 2025", x: 1, y: 1, w: 1200, h: 800, hung: false,
  minimiert: false, cls: "Qt692QWindowIcon" };
const indicator = { ...window, hwnd: 44, title: "", cls: "UAC_InputIndicatorOverlayWnd", w: 70, h: 70 };
const canary = { hwnd: 42, ok: true, ms: 1 };
const running = { processes: [active, ignored], windows: [window, indicator], title: window.title, canary };
const read = (operation, state = {}, args = {}, marker = null) =>
  projectNativeProduct({ ...idle, operation, ...state }, marker, { ...options, operation, args });
const digest = value => createHash("sha256").update(value).digest("hex").toUpperCase();
const keys = value => Object.keys(value).sort().join(" ");

for (const operation of ["product_info", "instances", "health"]) {
  const result = await read(operation);
  assert.equal(result.backend, "win32");
  assert.equal(result.ok, true);
  assert.deepEqual(result.ignoredRunning, []);
  parseApiOperationResult(operation, result);
  await assert.rejects(read(operation, { loaderBuildIdentity: "wrong" }), { kind: "native-binding" });
  await assert.rejects(read(operation, { marker: { schemaVersion: 1, name: "synthetic", owner: "sse", pid: 7 } }), { kind: "native-binding" });
  await assert.rejects(read(operation, { processes: [active, active] }), { kind: "native-contract" });
  await assert.rejects(read(operation, { processes: [{ ...active, commandLine: "unrelated" }] }));
  assert.equal((await executeNativeProduct({ ...options, operation, signal: AbortSignal.abort() })).kind, "aborted");
}

const product = await read("product_info", { processes: [ignored, active] });
assert.deepEqual(product.buildDrift, { verified: profile.verifiedBuild, current: profile.verifiedBuild, drifted: false });
assert.deepEqual(product.supportedCaseYears, { einurvor: [2025, 2026] });
assert.equal(product.catalogCompatibility.compatible, true);
assert.equal(product.defaultExecutable.companyName, image.companyName);
assert.equal(product.supportedRunning[0].pid, active.pid);
assert.equal(keys(product.supportedRunning[0]), "fileMajor fileMajorSource fileVersion folder path pid processName productName reason supported taxYear");
assert.equal(keys(product.defaultExecutable), "companyName exists expectedFileMajor fileMajor fileMajorSource fileVersion folder path productName reason supported taxYear");
assert.equal(product.ignoredRunning[0].taxYear, null);
assert.equal(product.ignoredRunning[0].supported, false);
assert.deepEqual(product.workerInitializationMs, {});
const missing = await read("product_info", { executable: { path: executable, exists: false } });
assert.equal(missing.defaultExecutable.exists, false);
assert.equal(missing.buildDrift.current, "");
const changed = await read("product_info", { executable: { ...image, fileMajor: 0, fileVersion: "31, 0, 77, 0" } });
assert.equal(changed.defaultExecutable.fileMajorSource, "FileVersion-fallback");
assert.equal(changed.defaultExecutable.supported, true);
assert.equal(changed.buildDrift.drifted, true);
assert.equal(changed.buildDrift.current, "31.0.77.0");
assert.equal((await read("product_info", { executable: { ...image, fileMajor: 30 } })).defaultExecutable.supported, false);

const stopped = await read("health", { processes: [ignored] });
assert.equal(stopped.running, false);
assert.equal(stopped.buildDrift.current, "");
assert.equal(stopped.buildDrift.drifted, true);
assert.equal(stopped.canaryOk, undefined);
const healthy = await read("health", running);
assert.equal(healthy.backend, "win32-uia");
assert.equal(healthy.running, true);
assert.equal(healthy.canaryOk, true);
assert.equal(healthy.cpuSec, 2.4);
assert.equal(healthy.windows[0].titleFingerprint, digest(window.title));
assert.equal(keys(healthy.windows[0]), "cls h hung hwnd minimiert pid title titleFingerprint w x y");
assert.deepEqual(healthy.dialogs, []);
parseApiOperationResult("health", healthy);
const degraded = await read("health", { ...running, canary: { ...canary, ok: false, ms: 1600 } });
assert.equal(degraded.canaryOk, false);
assert.match(degraded.advice, /UIA/u);
for (const bad of [null, { ...canary, hwnd: 43 }, { ...canary, ms: 1501 }])
  await assert.rejects(read("health", { ...running, canary: bad }), { kind: "native-contract" });
for (const other of [{ ...indicator, w: 81 }, { ...indicator, cls: "#32770" }, { ...indicator, title: "Dialog" }])
  assert.equal(await read("health", { ...running, windows: [window, other] }), undefined);
await assert.rejects(read("health", { ...running, windows: [window, { ...indicator, pid: 8 }] }), { kind: "native-binding" });
assert.equal(await read("health", { ...running, processes: [{ ...active, image: { ...image, path: "D:" + executable.slice(2) },
  eligible: false }] }), undefined);
for (const inconsistent of [
  { ...image, fileMajor: 30 }, { ...image, fileVersion: "31.1.0.0" }, { path: executable, exists: false },
  { ...image, productName: "Other" }, { ...image, companyName: "Other" },
]) await assert.rejects(read("health", { ...running, executable: inconsistent }), { kind: "native-binding" });
await assert.rejects(read("health", { ...running, title: "Not part of inventory" }), { kind: "native-contract" });
assert.equal((await read("health", { ...running, title: "" })).running, true);
await assert.rejects(read("health", { ...running, windows: [indicator, window] }), { kind: "native-contract" });

const workspace = { profileId: "2025", workspaceReady: true, resultAreaReady: true, documentAreaReady: true, backupAreaReady: true };
const preflight = (health, installed = product) => evaluateMcpPreflight(workspace, installed, health);
assert.equal(preflight(healthy).ready, true);
assert.equal(preflight({ ...healthy, recoveryRequired: false, mutationAcknowledgmentRequired: false }).ready, true);
for (const unsafe of [
  { ...healthy, ok: false }, { ...healthy, recoveryRequired: true }, { ...healthy, mutationAcknowledgmentRequired: true },
  { ...healthy, recoveryRequired: "false" }, { ...healthy, mutationAcknowledgmentRequired: null },
  await read("health", { ...running, windows: [{ ...window, hung: true }] }), degraded,
]) {
  const status = preflight(unsafe);
  assert.equal(status.ready, false);
  assert.equal(status.application.healthy, false);
  assert(status.blockers.some(blocker => blocker.code === "SSE_UNHEALTHY"));
}
const updated = { ...image, fileVersion: "31.1.0.0" };
const activeDrift = await read("health", { ...running, executable: updated, processes: [{ ...active, image: updated }] });
assert.equal(activeDrift.buildDrift.drifted, true);
assert.equal(preflight(activeDrift).ready, false);
assert(preflight(activeDrift).blockers.some(blocker => blocker.code === "SSE_BUILD_DRIFT"));
assert.equal(preflight(healthy, changed).ready, false);
assert(preflight(healthy, changed).blockers.some(blocker => blocker.code === "PRODUCT_BUILD_DRIFT"));

const inventory = { processes: [active, ignored], windows: [window, indicator], windowCoordinates: "system-aware" };
const ownedMarker = { schemaVersion: 1, name: "SyntheticInventory", owner: "sse", pid: active.pid };
for (const operation of ["windows", "dialog_list"]) {
  const result = await read(operation);
  assert.deepEqual(result.windows, []);
  assert.equal(result.ignoredRunning, undefined);
  assert.equal(result.profileId, undefined);
  parseApiOperationResult(operation, result);
  await assert.rejects(read(operation, { ...inventory, windowCoordinates: undefined }), { kind: "native-binding" });
  await assert.rejects(read(operation, { ...inventory, windows: [{ ...window, pid: ignored.pid }] }), { kind: "native-binding" });
  assert.equal(await read(operation, { ...inventory, marker: ownedMarker }, {}, ownedMarker), undefined);
}
const listed = await read("windows", inventory, { process: "SSE" });
assert.deepEqual(listed.windows, healthy.windows);
assert.equal(await read("windows", inventory, { process: "SteuertippsCenter" }), undefined);
const plainTips = { ...window, hwnd: 49, cls: "Qt692QWindow", title: "Steuer-Spar-Tipps", w: 420, h: 320 };
assert.equal((await read("health", { ...running, windows: [window, plainTips] })).canaryOk, true);
const companion = await read("dialog_list", { ...inventory, windows: [window, plainTips] });
assert.equal(companion.windows[1].kind, "tips");
assert.deepEqual(companion.dialogs, []);
for (const changes of [{ title: "Dialog" }, { w: 851 }, { hung: true }]) {
  const windows = [window, { ...plainTips, ...changes }];
  assert.equal(await read("dialog_list", { ...inventory, windows }), undefined);
  assert.equal(await read("health", { ...running, windows }), undefined);
}
const simple = await read("dialog_list", inventory);
const wizardFrame = { ...window, title: "Steuerprogramm", hwnd: 47 };
const wizard = await read("dialog_list", { ...inventory, windows: [wizardFrame, plainTips] });
assert.deepEqual(wizard.windows.map(w => w.kind), ["main", "tips"]);
assert.deepEqual(wizard.dialogs, []);
for (const windows of [[{ ...wizardFrame, w: 518 }], [wizardFrame, window], [{ ...wizardFrame, hung: true }],
  [{ ...wizardFrame, cls: "#32770" }], [wizardFrame, { ...wizardFrame, hwnd: 48, w: 518 }]]) {
  assert.equal(await read("dialog_list", { ...inventory, windows }), undefined);
}
assert.equal(simple.count, 2);
assert.deepEqual(simple.dialogs, []);
assert.deepEqual(simple.windows.map(w => w.kind), ["main", "shadow"]);
assert.equal(simple.windows[1].uiaReadOk, false);
assert.equal(simple.windows[1].msaaReadOk, false);
const extra = { ...window, hwnd: 60, title: "Unknown", cls: "#32770" };
const complex = { ...inventory, windows: [window, extra, indicator] };
assert.equal(await read("dialog_list", complex), undefined);
assert.equal((await read("dialog_list", complex, { pid: 123 })).count, 0);
assert.equal((await read("windows", complex)).windows.length, 3);
const two = { ...inventory, processes: [active, { ...active, pid: 9 }],
  windows: [window, { ...window, pid: 9, hwnd: 60 }, indicator] };
assert.equal(await read("dialog_list", two), undefined);
assert.equal((await read("dialog_list", two, { pid: 9 })).count, 1);
assert.equal((await read("windows", two)).windows.length, 3);

const directory = mkdtempSync(join(tmpdir(), "sse-instances-"));
try {
  const name = "Synthetic.GewErfass2026", path = join(directory, name);
  const file = Buffer.from("synthetic case bytes");
  writeFileSync(path, file);
  const title = window.title + " - ";
  const shortened = title + path.slice(0, 3) + "...\\";
  const state = { windows: [{ ...window, title: title + path }], foregroundHwnd: 42,
    processes: [{ ...active, commandRead: true, commandCase: path }] };
  const result = await read("instances", state, { includeHash: true });
  parseApiOperationResult("instances", result);
  assert.equal(result.count, 1);
  assert.equal(result.ambiguous, false);
  const [one] = result.instances;
  assert.equal(keys(one), "caseFileMissing caseName casePath casePathFromCommandLine casePathFromTitle casePathSource caseSha256 caseType "
    + "caseYear foreground h hung hwnd minimized pid recoveredState startMode title titleFingerprint titleTruncated w x y");
  assert.equal(one.casePath, path);
  assert.equal(one.casePathFromCommandLine, path);
  assert.equal(one.casePathSource, "title");
  assert.equal(one.caseType, "GewErfass");
  assert.equal(one.caseYear, 2026);
  assert.equal(one.startMode, "einurvor");
  assert.equal(one.caseSha256, digest(file));
  assert.equal(one.foreground, true);
  assert.equal(one.caseFileMissing, false);
  const variant = async text => (await read("instances", { ...state, windows: [{ ...window, title: text }] })).instances[0];
  const cut = await variant(shortened + name);
  assert.equal(cut.titleTruncated, true);
  assert.equal(cut.casePathSource, "command-line");
  assert.equal(cut.casePathFromTitle, null);
  assert.equal(cut.caseSha256, null);
  const moved = await variant(shortened + "New.ESt2025");
  assert.equal(moved.casePathSource, "title-leaf");
  assert.equal(moved.casePath, null);
  assert.equal(moved.caseFileMissing, null);
  assert.equal(moved.caseName, "New.ESt2025");
  assert.equal(moved.startMode, "normal");
  const next = join(directory, "New.ESt2025_Backup");
  const saved = await variant(title + "(Wiederhergestellt) " + next);
  assert.equal(saved.casePath, next);
  assert.equal(saved.recoveredState, true);
  assert.equal(saved.caseFileMissing, true);
  const multi = await read("instances", { ...state, windows: [
    ...state.windows, { ...window, title: "Steuerprogramm", hwnd: 45 },
    { ...window, title: title + next, w: 150, minimiert: true, hwnd: 46 },
  ] });
  assert.deepEqual(multi.instances.map(item => item.hwnd), [42, 46]);
  assert.equal(multi.ambiguous, true);
  await assert.rejects(read("instances", { ...state, processes: [active] }), { kind: "native-binding" });
  await assert.rejects(read("instances", { ...state, windows: [window, window] }), { kind: "native-contract" });
  await assert.rejects(read("instances", { ...state, processes: [{ ...active, commandRead: true, commandCase: path + ".txt" }] }),
    { kind: "native-binding" });

  const workers = [], calls = [];
  const config = { profileId: "2025", caseDir: directory, workspaceDir: directory, resultDir: directory, documentsDir: directory, backupsDir: directory };
  // The generic frame and the main window can overlap briefly. A second
  // Win32 projection after Qt discovery still has to prove the whole set.
  for (const [windows, expected] of [
    [[window], "win32"], [[], "worker"], [[wizardFrame, window], "worker"],
    [[window, { ...wizardFrame, w: 518 }], "worker"], [[{ ...window, pid: 8 }], "worker"],
  ]) {
    const inventories = [[window, wizardFrame], windows];
    const budgets = [];
    const duringBind = createApiExecutor(config, async () => ({ ok: true, backend: "worker" }), {
      qtNativeClient: { binding: { pid: 7, hwnd: 42, desktop: "" }, request: async () => ({
        result: { ok: true, controllerBound: true, mutationAttempted: false, windows: [
          { pid: 7, hwnd: 42, title: window.title, x: 1, y: 1, w: 1200, h: 800, hung: false, order: 0, class: window.cls, minimized: false },
        ], untitledWindows: [], visibleWindowCount: 1, productWindowCount: 1 }, durationMs: 1,
      }) },
      nativeProduct: async (operation, args, budget) => {
        budgets.push(budget);
        const selected = inventories.shift().filter(w => w.pid === args.pid);
        return read(operation, { ...inventory, windows: selected }, args);
      },
    });
    const actual = await duringBind("dialog_list", { pid: 7 }, 12000);
    assert.equal(actual.backend, expected, JSON.stringify(actual));
    assert.equal(inventories.length, 0);
    assert(budgets[1] > 0 && budgets[1] < budgets[0]);
  }
  let answer;
  const execute = createApiExecutor(config, async (operation, args, timeoutMs) => {
    workers.push({ operation, args, timeoutMs });
    return { ok: true, worker: true };
  }, { nativeProduct: async (operation, args, timeoutMs) => { calls.push({ operation, args, timeoutMs }); return answer; } });
  for (const [operation, status] of [["health", healthy], ["instances", result], ["product_info", product]]) {
    answer = status;
    assert.equal((await execute(operation, {}, 12000)).backend, status.backend);
    answer = { ok: false, backend: "win32", kind: "native-contract", error: "Synthetic" };
    assert.equal((await execute(operation, {}, 12000)).kind, "native-contract");
  }
  assert.equal(calls.length, 6);
  assert.deepEqual(workers, []);
  answer = undefined;
  assert.equal((await execute("instances", { includeHash: true }, 12000)).worker, true);
  assert.equal(workers.length, 1);
  assert.deepEqual(workers[0].args, { includeHash: true });
  assert(workers[0].timeoutMs > 0 && workers[0].timeoutMs <= 12000);

  const cancellation = new AbortController();
  const stopped = createApiExecutor(config, async () => assert.fail("Cancelled inspection cannot reach the worker."), {
    nativeProduct: async () => { cancellation.abort(); return undefined; },
  });
  assert.equal((await stopped("health", {}, 12000, cancellation.signal)).kind, "aborted");

  const checks = [];
  let owned = { ok: true, aktiv: true, markeVeraltet: false, desktopErreichbar: true, sseLaeuft: true, windowCoordinates: "system-aware",
    pid: 7, fenster: listed.windows, weitereInstanzen: [], nativeMs: 1 };
  const both = createApiExecutor(config, async operation => {
    checks.push("worker-" + operation);
    return { ok: true, worker: true };
  }, {
    nativeDesktopStatus: async () => { checks.push("desktop"); return owned; },
    nativeProduct: async (operation, input, timeoutMs) => {
      checks.push("visible-" + operation);
      assert(timeoutMs > 0 && timeoutMs <= 12000);
      return read(operation, inventory, input);
    },
  });
  assert.deepEqual((await both("windows", {}, 12000)).windows, listed.windows);
  assert.deepEqual((await both("dialog_list", { pid: 7 }, 12000)).windows, simple.windows);
  assert.deepEqual(checks.splice(0), ["desktop", "desktop"]);
  owned = { ok: true, aktiv: false, desktop: null };
  assert.deepEqual((await both("windows", {}, 12000)).windows, listed.windows);
  assert.deepEqual((await both("dialog_list", { pid: 7 }, 12000)).windows, simple.windows);
  assert.deepEqual(checks.splice(0), ["desktop", "visible-windows", "desktop", "visible-dialog_list"]);
  assert.equal((await both("windows", { process: "SteuertippsCenter" }, 12000)).worker, true);
  assert.deepEqual(checks.splice(0), ["worker-windows"]);
  owned = { ok: false, kind: "desktop-marker-owner", error: "Synthetic" };
  assert.equal((await both("windows", {}, 12000)).kind, "desktop-marker-owner");
  assert.deepEqual(checks, ["desktop"]);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
