import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { executeLaunchOperation } from "../dist/launch-executor.js";
import { executeNativeLaunch, projectNativeLaunch, runVisibleLauncher } from "../dist/native-launch.js";
import { executeNativeLaunchProbe, projectNativeLaunchProbe } from "../dist/native-launch-probe.js";
import { loadProductProfile } from "../dist/product-profiles.js";

const profile = loadProductProfile("2025");
const executable = "C:\\Applications\\Steuerjahr 2025\\SSE.exe";
const product = { path: executable, exists: true, supported: true, fileMajor: profile.engineFileMajor, taxYear: profile.taxYear, fileVersion: profile.verifiedBuild };
const pid = 3140;
const plan = { schemaVersion: 1, planKind: "launch-readiness", pid, hasCase: true, budgetMs: 20000, startedAfterMs: 101, startedBeforeMs: 123 };
const probePlan = { ...plan, product };
const main = { pid, hwnd: 911, cls: "Qt692QWindowIcon", title: "Test SteuerSparErklärung 2025", x: 8, y: 1, w: 1240, h: 720, hung: false, minimiert: false };
const overlay = { ...main, hwnd: 912, cls: "UAC_InputIndicator", w: 16, h: 16, title: "" };
const marker = { schemaVersion: 1, owner: "sse", name: "SyntheticDesktop", pid };
const state = { ok: true, launchProbeProtocol: 1, loaderBuildIdentity: "build", loaderMs: 502, plan, createdMs: 109,
  marker: null, outcome: "observed", mainWindowUnstable: true, consecutive: 3, windows: [main, overlay] };
const options = { plan: probePlan, package: { manifest: { buildIdentity: "build" } }, profile, executable, timeoutMs: 21000 };
assert.equal(await executeNativeLaunch({ ...options, args: { file: "\\\\server\\cases\\Sample.Gew2025" } }), undefined);
const project = updates => projectNativeLaunchProbe({ ...state, ...updates }, null, options);
const plainTips = { ...main, hwnd: 913, cls: "Qt692QWindow", title: "Steuer-Spar-Tipps", w: 420, h: 320 };
assert.equal(project({ windows: [main, plainTips] }).outcome, "observed");
for (const changes of [{ title: "Dialog" }, { hung: true }, { w: 1200 }, { h: 0 }, { minimiert: true }, { cls: "Qt692QWindowPopupSaveBits" }]) {
  assert.throws(() => project({ windows: [main, { ...plainTips, ...changes }] }), { kind: "native-contract" });
}
const ready = project({});
assert.equal(ready.outcome, "observed");
assert.deepEqual(ready.windows, [main, overlay].map(window => ({
  ...window, titleFingerprint: createHash("sha256").update(window.title).digest("hex").toUpperCase(),
})));
assert.equal(projectNativeLaunchProbe({ ...state, marker }, marker, options).ok, true);
assert.equal(project({ windows: [{ ...main, minimiert: true, w: 160, x: -32000 }] }).outcome, "observed");
assert.equal(project({ outcome: "inspect", consecutive: 0, windows: [] }).outcome, "inspect");
assert.equal(project({ outcome: "inspect", consecutive: 0, windows: [], inspectReason: "disabled-or-owned" }).inspectReason, "disabled-or-owned");
assert.equal(project({ outcome: "deadline", consecutive: 1, windows: [] }).outcome, "deadline");
for (const invalid of [
  { inspectReason: "dialog" }, { plan: { ...plan, expectedCreationTime: "116444736001090000" } },
  { loaderBuildIdentity: "other" }, { launchProbeProtocol: 2 }, { plan: { ...plan, pid: pid + 1 } }, { plan: { ...plan, hasCase: false } },
  { marker }, { createdMs: 100 }, { createdMs: 124 }, { consecutive: 2 }, { outcome: "inspect" }, { outcome: "deadline" },
  { windows: [] }, { windows: [overlay] }, { windows: [main, main] }, { windows: [main, { ...main, hwnd: 921 }] },
  { windows: [{ ...main, pid: pid + 1 }] }, { windows: [{ ...main, hung: true }] }, { windows: [{ ...main, cls: "#32770" }] },
  { windows: [{ ...main, w: 518 }] }, { windows: [{ ...main, title: "Steuerprogramm" }] }, { windows: [main, { ...overlay, w: 81 }] },
  { windows: [main, { ...overlay, title: "Frage" }] }, { windows: [main, { ...overlay, cls: "#32770" }] },
]) assert.throws(() => project(invalid), undefined, JSON.stringify(invalid));

assert.equal((await executeNativeLaunchProbe({ ...options, signal: AbortSignal.abort() })).kind, "aborted");
assert.equal((await executeNativeLaunchProbe({ ...options, timeoutMs: 20999 })).kind, "native-deadline");
assert.equal(await executeNativeLaunchProbe({ ...options, plan: { ...probePlan, product: { ...product, fileVersion: "0.0.0.1" } } }), undefined);
assert.equal(await executeNativeLaunchProbe({ ...options, profile: { ...profile, operationAccess: "verification-only" } }), undefined);
assert.equal(await executeNativeLaunchProbe({ ...options, profile: loadProductProfile("2024") }), undefined);

const expectedCreationTime = "116444736001090000";
const timed = (expected, observed, createdMs = 109) => projectNativeLaunchProbe({
  ...state, createdMs, plan: { ...plan, expectedCreationTime: observed },
}, null, { ...options, plan: { ...probePlan, expectedCreationTime: expected } });
assert.equal(timed(expectedCreationTime, expectedCreationTime).outcome, "observed");
assert.throws(() => timed(expectedCreationTime, "116444736001090001"));
assert.throws(() => timed(expectedCreationTime, expectedCreationTime, 110));

const file = "C:\\Cases\\Synthetic [1] copy.Gew2025";
const prepared = { executable, mode: "einur", caseIdentity: { path: file, mode: "einur", taxYear: 2025, documentType: "Gew", supported: true } };
const nativeProduct = { image: executable, fileMajor: profile.engineFileMajor, fileVersion: profile.verifiedBuild.replaceAll(".", ", "),
  productName: "Synthetic", companyName: "Sample" };
const ack = { ok: true, nativeLaunchProtocol: 1, loaderBuildIdentity: "build", pid, creationTime: expectedCreationTime,
  product: nativeProduct, args: ["-meinur", '"' + file + '"'], loaderMs: 43.1 };
const projected = projectNativeLaunch(ack, prepared, options);
assert.equal(projected.backend, "win32");
assert.equal(projected.pid, pid);
assert.equal(projected.launched, true);
assert.equal(projected.ready, false);
assert.equal(projected.launchCreationTime, expectedCreationTime);
assert.deepEqual(projected.args, ack.args);
assert.deepEqual(projected.case, prepared.caseIdentity);
assert.deepEqual(projected.product, { ...product, fileVersion: nativeProduct.fileVersion, productName: "Synthetic", companyName: "Sample",
  fileMajorSource: "FileMajorPart", expectedFileMajor: profile.engineFileMajor, reason: profile.product + " verifiziert.", folder: "Steuerjahr 2025" });
assert.equal(projectNativeLaunch({ ...ack, args: ["-meinur"] }, { ...prepared, caseIdentity: null }, options).case, null);
for (const mutation of [
  { args: ["-meinur", file] }, { args: ["-meinur"] }, { args: ["-mnormal", ack.args[1]] }, { creationTime: "0" },
  { pid: 0 }, { nativeLaunchProtocol: 2 }, { loaderBuildIdentity: "other" }, { ready: true },
  { product: { ...nativeProduct, image: executable + ".other" } }, { product: { ...nativeProduct, fileMajor: 1 } },
  { product: { ...nativeProduct, fileVersion: profile.verifiedBuild + ".1" } },
]) {
  const rejected = projectNativeLaunch({ ...ack, ...mutation }, prepared, options);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.outcomeUnknown, true);
  assert.equal(rejected.retryable, false);
}
const refusal = { ok: false, nativeLaunchProtocol: 1, loaderBuildIdentity: "build", loaderMs: 11,
  pid: 0, mutationStarted: false, kind: "worker-busy" };
const busy = projectNativeLaunch(refusal, prepared, options);
assert.equal(busy.kind, "busy");
assert.equal(busy.resultingState, "unchanged");
assert.equal(busy.waited, false);
assert.equal(busy.mutationStarted, false);
assert.equal(busy.retryable, true);
const failure = projectNativeLaunch({ ...refusal, kind: "native-binding", pid, mutationStarted: true }, prepared, options);
assert.equal(failure.outcomeUnknown, true);
assert.equal(failure.pid, pid);
assert.equal(failure.retryable, false);
assert.equal(projectNativeLaunch({ ...refusal, pid }, prepared, options).outcomeUnknown, true);
assert.equal((await executeNativeLaunch({ ...options, args: {}, signal: AbortSignal.abort() })).kind, "aborted");
assert.equal((await executeNativeLaunch({ ...options, args: {}, timeoutMs: 0 })).kind, "native-deadline");
assert.equal((await executeNativeLaunch({ ...options, args: { exe: "other" } })).kind, "native-binding");
assert.equal(await executeNativeLaunch({ ...options, args: {}, profile: loadProductProfile("2024") }), undefined);

function fakeLauncher() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    kill: () => { child.kills++; return false; }, unref: () => {}, kills: 0 });
  const launch = (signal) => runVisibleLauncher("verified-loader", Buffer.from("body"), 1000, signal, (exe, args, settings) => {
    assert.equal(exe, "verified-loader");
    assert.deepEqual(args, ["--stdin"]);
    assert.equal(settings.detached, true);
    assert.equal(settings.windowsHide, true);
    return child;
  });
  return { child, launch };
}
{
  const { child, launch } = fakeLauncher();
  const pending = launch();
  assert.equal(child.stdin.read().toString(), "body");
  child.stdout.write(Buffer.from(JSON.stringify(ack)));
  child.emit("close", 0);
  assert.deepEqual(await pending, ack);
  assert.equal(child.kills, 0);
}
{
  const { child, launch } = fakeLauncher();
  const controller = new AbortController();
  const pending = launch(controller.signal);
  controller.abort();
  child.emit("error", new Error("late error"));
  child.emit("close", null);
  await assert.rejects(pending);
  assert.equal(child.kills, 1);
}
{
  const { child, launch } = fakeLauncher();
  const pending = launch();
  child.stdout.write(Buffer.from("{"));
  child.emit("close", 0);
  await assert.rejects(pending);
}
const legacyModeError = { ok: false, error: "Unsupported loader mode" };
{
  const { child, launch } = fakeLauncher();
  const pending = launch();
  child.stderr.write(Buffer.from(JSON.stringify(legacyModeError) + "\r\n"));
  child.emit("close", 1, null);
  assert.equal(await pending, undefined, "Only the legacy loader mode parser declined before dispatch.");
  assert.equal(child.kills, 0);
}
for (const [error, code, exitSignal] of [
  [{ ...legacyModeError, pid }, 1, null],
  [{ ...legacyModeError, error: "Unsupported launch mode" }, 1, null],
  [{ ...legacyModeError, ok: true }, 1, null],
  [legacyModeError, 0, null], [legacyModeError, 2, null], [legacyModeError, 1, "SIGTERM"],
]) {
  const { child, launch } = fakeLauncher();
  const pending = launch();
  child.stderr.write(Buffer.from(JSON.stringify(error)));
  child.emit("close", code, exitSignal);
  await assert.rejects(pending);
}
{
  const { child, launch } = fakeLauncher();
  const pending = launch();
  child.stdout.write(Buffer.from(JSON.stringify(ack)));
  child.stderr.write(Buffer.from(JSON.stringify(legacyModeError)));
  child.emit("close", 1, null);
  await assert.rejects(pending, "Conflicting output cannot permit another launch.");
}

const start = { ok: true, launched: true, pid, product };
{
  const calls = [];
  const controller = new AbortController();
  const clock = {};
  const result = await executeLaunchOperation({ file: "synthetic" }, 30000, controller.signal,
    async operation => { calls.push(operation); clock.beforeStart = Date.now(); return start; },
    async (input, budget, signal) => {
      calls.push("native");
      assert.equal(input.pid, pid);
      assert.equal(input.product, product);
      assert.equal(input.hasCase, true);
      assert(input.startedAfterMs <= clock.beforeStart);
      // The process creation time comes from the kernel clock, which can be one timer tick
      // ahead of Date.now(): the window must still contain a process created at the very end.
      assert(input.startedBeforeMs >= clock.beforeStart + 16);
      assert(input.startedBeforeMs <= Date.now() + 16);
      assert.equal(input.budgetMs + 1000, budget);
      assert.equal(signal, controller.signal);
      return ready;
    });
  assert.deepEqual(calls, ["launch", "native"]);
  assert.equal(result.ready, true);
  assert.deepEqual(result.windows, ready.windows);
  assert.deepEqual(result.instance, { pid, hwnd: main.hwnd, title: main.title, bindingMode: "launch-window" });
}
{
  const calls = [];
  const dialog = { pid, hwnd: 852, kind: "qt-dialog", fingerprint: "synthetic", recoveryPrompt: true };
  const responses = [start, { ok: true, outcome: "retry-fresh", probeFailures: 1 },
    { ok: true, outcome: "observed", windows: [main], dialogs: [dialog] }];
  const result = await executeLaunchOperation({}, 30000, undefined, async (op, input) => {
    calls.push({ op, input });
    return responses.shift();
  }, async input => {
    calls.push({ op: "native", input });
    await new Promise(resolve => setTimeout(resolve, 12));
    return project({ outcome: "inspect", windows: [], consecutive: 0 });
  });
  assert.deepEqual(calls.map(c => c.op), ["launch", "native", "launch_probe", "launch_probe"]);
  assert.deepEqual(Object.keys(calls[2].input).sort(), ["budgetMs", "hasCase", "pid", "planKind", "schemaVersion"]);
  assert(calls[2].input.budgetMs < calls[1].input.budgetMs);
  assert.equal(result.blockedByDialog, true);
  assert.equal(result.ready, false);
  assert.deepEqual(result.dialogs, [dialog]);
  assert.equal(result.probeFailures, 1);
}
for (const [probe, kind] of [
  [{ ok: false, kind: "native-binding" }, "startup-probe"],
  [{ ok: false, kind: "startup-exited" }, "startup-exited"],
  [{ ok: false, kind: "native-binding", outcome: "inspect" }, "startup-probe"],
  [{ ok: false, kind: "aborted" }, "aborted"],
  [project({ outcome: "deadline", consecutive: 0, windows: [] }), "startup-timeout"],
  [project({ windows: [{ ...main, title: main.title + " (Wiederhergestellt)" }] }), "recovered-state"],
]) {
  const calls = [];
  const result = await executeLaunchOperation({}, 30000, undefined,
    async operation => { calls.push(operation); return start; }, async () => { calls.push("native"); return probe; });
  assert.deepEqual(calls, ["launch", "native"]);
  assert.equal(result.kind, kind);
  assert.equal(result.ready, false);
  assert.equal(result.processPreserved, true);
  assert.equal(result.retryable, false);
}
{
  const calls = [];
  const responses = [start, ready];
  const result = await executeLaunchOperation({}, 30000, undefined,
    async operation => { calls.push(operation); return responses.shift(); }, async () => { calls.push("unsupported"); return undefined; });
  assert.deepEqual(calls, ["launch", "unsupported", "launch_probe"]);
  assert.equal(result.ready, true);
}
{
  const calls = [];
  const controller = new AbortController();
  const result = await executeLaunchOperation({}, 30000, controller.signal,
    async operation => { calls.push(operation); return start; },
    async () => { controller.abort(); return undefined; });
  assert.deepEqual(calls, ["launch"]);
  assert.equal(result.kind, "aborted");
  assert.equal(result.processPreserved, true);
}
