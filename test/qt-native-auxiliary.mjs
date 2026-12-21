import assert from "node:assert/strict";
import { loadProductProfile } from "../dist/product-profiles.js";
import { tryQtNativeAuxiliary } from "../dist/qt-native-auxiliary.js";
import { textSha256, TIPS_TITLE, WERTE_INFO_TITLE } from "../dist/qt-native-projections.js";
import { QtNativeTransportError } from "../dist/qt-native-client.js";

const profile = loadProductProfile("2025");
const main = { hwnd: 42, pid: 99, title: "SteuerSparErklärung 2025", class: "Qt692QWindowIcon",
  order: 0, x: 0, y: 0, w: 1000, h: 700, minimized: false, hung: false };
const tool = { ...main, hwnd: 84, order: 1, title: WERTE_INFO_TITLE, w: 600, h: 400 };
const target = { hwnd: 84, pid: 99, titleFingerprint: textSha256(tool.title) };
const idle = { hwnd: 42 };
const inventory = (...windows) => ["window_inventory", { windows, visibleWindowCount: windows.length, productWindowCount: windows.length, untitledWindows: [] }];
const before = inventory(main, tool);
const ready = { auxiliaryProtocol: 1, targetHwnd: 84, eligible: true, exists: true };
const state = ["auxiliary_state", ready];
const gone = ["auxiliary_state", { ...ready, exists: false, eligible: false }];
const accepted = ["auxiliary_close", { ...ready, accepted: true, mutationAttempted: true }];

async function trial(op, args, ...script) {
  const take = (command, input) => {
    const [expected, result] = script.shift();
    assert.equal(command, expected);
    return { result: { ok: true, controllerBound: true, ...result }, durationMs: 1, receiptAcknowledged: true };
  };
  const qtNativeClientFor = async input => {
    assert.deepEqual(input, op === "window_close" ? {} : idle);
    return { binding: main, request: take, requestAcknowledged(command, input) {
      assert.equal(command, "auxiliary_close");
      assert.equal(input.targetHwnd, tool.hwnd);
      assert.deepEqual(input.windows, [main, tool]);
      return take(command, input);
    } };
  };
  const result = await tryQtNativeAuxiliary(op, args, { qtNativeClientFor }, 3000, undefined, profile);
  assert.deepEqual(script, []);
  return result;
}
assert.equal((await trial("dismiss", idle, inventory(main))).geschlossen, 0);
assert.equal(await trial("dismiss", idle, inventory(main, { ...tool, title: "ELSTER" })), undefined);
assert.equal(await trial("dismiss", idle, inventory(main, { ...tool, w: 1000 })), undefined);
assert.equal(await trial("window_close", { ...target, titleFingerprint: textSha256("ELSTER") }), undefined);
assert.equal(await trial("window_close", { ...target, pid: 123 }), undefined);
assert.equal(await trial("window_close", { ...target, hwnd: 42 }, before), undefined);
assert.equal(await trial("window_close", target, inventory(main, { ...tool, class: "#32770" })), undefined);
assert.equal((await trial("window_close", { ...target, titleFingerprint: textSha256(TIPS_TITLE) }, before)).kind, "precondition-failed");
const denied = await trial("window_close", target, before, ["auxiliary_state", { ...ready, eligible: false }]);
assert.equal(denied.kind, "precondition-failed");
assert.equal(denied.mutationStarted, false);
assert.equal(denied.outcomeUnknown, false);
assert.equal((await trial("window_close", target, before, gone)).kind, "stale");
const refused = await trial("window_close", target, before, state,
  ["auxiliary_close", { ok: false, code: "stale", mutationAttempted: false }]);
assert.equal(refused.kind, "stale");
assert.equal(refused.mutationAttempted, false);
const verified = await trial("window_close", target, before, state, accepted, gone, inventory(main));
assert.equal(verified.windowId, "resultComparison");
assert.equal(verified.backend, "qt");
assert.equal(verified.onlyTargetRemoved, true);
const changed = await trial("window_close", target, before, state, accepted, gone, inventory({ ...main, title: "Anderer Fall" }));
assert.equal(changed.kind, "postcondition-failed");
assert.equal(changed.outcomeUnknown, true);
assert.equal(changed.retryable, false);
const lost = await tryQtNativeAuxiliary("window_close", target, { qtNativeClient: {
  binding: main, request(name) { return { result: { ok: true, controllerBound: true, ...new Map([before, state]).get(name) }, durationMs: 1 }; },
  requestAcknowledged() { throw new QtNativeTransportError("receipt", "native-timeout", true); },
} }, 3000, undefined, profile);
assert.equal(lost.retryable, false);
assert.equal(lost.outcomeUnknown, true);

// The receipt manager is the one tool window SSE runs application-modal and
// full-size. Only the exact window_close may close it; dismiss never does.
const manager = { ...main, hwnd: 84, order: 1, title: "BelegManager", class: "Qt692QWindow", w: 3400, h: 1800 };
const managerTarget = { ...target, titleFingerprint: textSha256(manager.title) };
const managerClient = (...script) => async () => ({ binding: main,
  request(command) { const [expected, result] = script.shift(); assert.equal(command, expected);
    return { result: { ok: true, controllerBound: true, ...result }, durationMs: 1 }; },
  requestAcknowledged(command, input) { assert.equal(command, "auxiliary_close"); assert.deepEqual(input.windows, [main, manager]);
    const [expected, result] = script.shift(); assert.equal(command, expected);
    return { result: { ok: true, controllerBound: true, ...result }, durationMs: 1, receiptAcknowledged: true }; } });
const managerBefore = inventory(main, manager);
const closedManager = await tryQtNativeAuxiliary("window_close", managerTarget,
  { qtNativeClientFor: managerClient(managerBefore, state, accepted, gone, inventory(main)) }, 3000, undefined, profile);
assert.equal(closedManager.windowId, "receiptManager");
assert.equal(closedManager.windowRole, "nonmodal-tool-window");
assert.equal(closedManager.closed, true);
assert.equal(closedManager.backend, "qt");
assert.equal(await tryQtNativeAuxiliary("dismiss", idle, { qtNativeClientFor: managerClient(managerBefore) },
  3000, undefined, profile), undefined);
assert.equal(await tryQtNativeAuxiliary("window_close", managerTarget,
  { qtNativeClientFor: managerClient(inventory(main, { ...manager, class: "Qt692QWindowToolSaveBits" })) }, 3000, undefined, profile), undefined);

// A visible case keeps SSE's passive tips window open. Closing the exact
// manager leaves it in place; any other peer, or a changed tips window, does not qualify.
const tips = { ...main, hwnd: 126, order: 2, title: TIPS_TITLE, class: "Qt692QWindow", w: 479, h: 333 };
const pair = [main, tips, tool];
const pairTest = async (afterFirst, ...rest) => {
  const replies = [inventory(...pair), state, accepted, state, gone, afterFirst, ...rest];
  const pressed = [];
  const take = command => {
    const [expected, result] = replies.shift();
    assert.equal(command, expected);
    return { result: { ok: true, controllerBound: true, ...result }, receiptAcknowledged: true, durationMs: 1 };
  };
  const result = await tryQtNativeAuxiliary("dismiss", idle, { qtNativeClient: {
    binding: main, request: take, requestAcknowledged(command, input) {
      pressed.push(input.targetHwnd);
      assert.deepEqual(input.windows, [pair, [main, tips]][pressed.length - 1]);
      return take(command);
    },
  } }, 4000, undefined, profile);
  assert.deepEqual(replies, []);
  return { result, pressed };
};
const pairClosed = await pairTest(inventory(main, tips),
  ...[state, accepted, gone].map(([name, reply]) => [name, { ...reply, targetHwnd: tips.hwnd }]), inventory(main));
assert.deepEqual(pairClosed.pressed, [tool.hwnd, tips.hwnd]);
assert.equal(pairClosed.result.geschlossen, 2);
const pairChanged = await pairTest(inventory(main, { ...tips, hwnd: 101 }));
assert.deepEqual(pairChanged.pressed, [tool.hwnd]);
assert.equal(pairChanged.result.outcomeUnknown, true);
const pairRefused = await pairTest(inventory(main, tips),
  ["auxiliary_state", { ...ready, targetHwnd: tips.hwnd, eligible: false }]);
assert.deepEqual(pairRefused.pressed, [tool.hwnd]);
assert.equal(pairRefused.result.reconciliationRequired, true);
const peerClient = (windows, ...script) => async () => ({ binding: main,
  request(command) { const [expected, result] = script.shift(); assert.equal(command, expected);
    return { result: { ok: true, controllerBound: true, ...result }, durationMs: 1 }; },
  requestAcknowledged(command, input) { assert.equal(command, "auxiliary_close"); assert.deepEqual(input.windows, windows);
    const [expected, result] = script.shift(); assert.equal(command, expected);
    return { result: { ok: true, controllerBound: true, ...result }, durationMs: 1, receiptAcknowledged: true }; } });
const beside = [main, manager, tips];
const besideTips = await tryQtNativeAuxiliary("window_close", managerTarget,
  { qtNativeClientFor: peerClient(beside, inventory(...beside), state, accepted, gone, inventory(main, tips)) }, 3000, undefined, profile);
assert.equal(besideTips.closed, true);
assert.equal(besideTips.onlyTargetRemoved, true);
const movedTips = await tryQtNativeAuxiliary("window_close", managerTarget,
  { qtNativeClientFor: peerClient(beside, inventory(...beside), state, accepted, gone, inventory(main, { ...tips, title: "Andere Tipps" })) },
  3000, undefined, profile);
assert.equal(movedTips.kind, "postcondition-failed");
assert.equal(movedTips.outcomeUnknown, true);
for (const windows of [[main, manager, tips, { ...tips, hwnd: 168 }], [main, manager, { ...tips, title: "ELSTER" }]]) {
  assert.equal(await tryQtNativeAuxiliary("window_close", managerTarget, { qtNativeClientFor: peerClient(windows, inventory(...windows)) },
    3000, undefined, profile), undefined);
}
assert.equal(await tryQtNativeAuxiliary("window_close", { pid: 99, hwnd: tips.hwnd, titleFingerprint: textSha256(TIPS_TITLE) },
  { qtNativeClientFor: peerClient(beside, inventory(...beside)) }, 3000, undefined, profile), undefined);
assert.equal(await tryQtNativeAuxiliary("dismiss", idle, { qtNativeClientFor: peerClient(beside, inventory(...beside)) },
  3000, undefined, profile), undefined);
