import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const root = tmpdir();
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const sha = text => createHash("sha256").update(text, "utf8").digest("hex").toUpperCase();
const pid = 73;
const main = { hwnd: 91, pid, class: "Qt692QWindowIcon", title: "Test SteuerSparErklärung 2025",
  order: 0, x: 0, y: 0, w: 1200, h: 800, minimized: false, hung: false };
const dialog = { ...main, hwnd: 92, order: 1, title: "Die Prüfung hat ergeben ...", w: 612, h: 480, class: "Qt692QWindow" };
const windows = [main, dialog];
const inventory = { ok: true, warningProtocol: 1, windows, untitledWindows: [], visibleWindowCount: 2, productWindowCount: 2 };
const providerWindows = windows.map(({ class: cls, minimized: minimiert, order: _order, ...w }) => ({ ...w, cls, minimiert }));
const provider = [["TreeItem", "Angaben prüfen"], ["Button", "Jetzt ignorieren"], ["Text", "Prüfung"]].map(([type, name], i) =>
  ({ type, name, on: true, rid: "42.92.4." + i, aid: "window.warning." + i }));
const nodes = provider.map((p, i) => ({ ...p, i, p: -1, d: 0, x: 10, y: i * 36 + 2, w: 360, h: 35, val: null, ro: null, selected: null, checked: null, scroll: null }));
const snapshot = {
  ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: dialog.hwnd,
  activeModalHwnd: dialog.hwnd, modalBlocked: false, windowEnabled: true, root: { name: dialog.title, aid: "warning" },
  windowRect: { x: 0, y: 0, w: dialog.w, h: dialog.h }, nodes, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false, truncated: false,
    valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 },
};
const text = "Bitte die Angaben prüfen. Jetzt ignorieren";
const recognition = { text, language: "de-DE", lineCount: 2 };
const fingerprint = sha([dialog.title, "Jetzt ignorieren=1", "", "Angaben prüfen|Prüfung"].join("\0"));
const treeDigest = sha(JSON.stringify(nodes.map(n => [n.i, n.p, n.d, n.type, n.name, n.on, n.aid, n.rid, n.x, n.y, n.w, n.h])));
const bodyFingerprint = sha(text);
const answer = { hwnd: dialog.hwnd, button: "Jetzt ignorieren", fingerprint, bodyFingerprint };
const common = { ok: true, pid, title: dialog.title, hwnd: dialog.hwnd, mainHwnd: main.hwnd, mutationAttempted: false, controllerBound: true };
const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const live = { ...common, treeDigest, closed: false, inputTick: 21, imageDigest: sha(image) };
const capture = { ...live, warningCaptureProtocol: 1, readDirty: false, includeImage: false, ocr: true, w: 1, h: 1, providerComplete: true, provider,
  windows: providerWindows, recognition };
const compare = { ...live, warningCheckProtocol: 1 };
const proof = { ...capture, readDirty: true, dirty: false };
const dismiss = { ...live, mutationAttempted: true, warningDismissProtocol: 1, rid: provider[1].rid, aid: provider[1].aid, button: "Jetzt ignorieren" };
const closed = { ...common, closed: true, warningCheckProtocol: 1 };
const readback = { ...closed, warningCaptureProtocol: 1, windows: [providerWindows[0]], readDirty: true, providerComplete: true, dirty: false };

async function run(operation, args, sequence, receiptAcknowledged = true) {
  const calls = [], writes = [], workers = [];
  const client = {
    binding: { pid, hwnd: main.hwnd },
    request: async (name, payload) => {
      calls.push({ name, payload });
      return { result: sequence.shift(), durationMs: 3 };
    },
    requestAcknowledged: async (name, payload) => {
      writes.push({ name, payload });
      return { result: sequence.shift(), durationMs: 5, receiptAcknowledged };
    },
  };
  const execute = createApiExecutor(config, async op => {
    workers.push(op);
    return { ok: false, kind: "synthetic-worker", error: "Worker route selected." };
  }, { qtNativeClient: client });
  const result = parseApiOperationResult(operation, await execute(operation, args, 6000));
  assert.equal(sequence.length, 0, JSON.stringify({ result, calls }));
  return { result, calls, writes, workers };
}
{
  const { result, writes, workers, calls } = await run("warning_popup_read", { hwnd: dialog.hwnd, includeImage: true },
    [inventory, snapshot, { ...capture, includeImage: true, image }, compare]);
  assert.deepEqual(writes, []);
  assert.deepEqual(workers, []);
  assert.deepEqual(calls.map(c => c.name), ["window_inventory", "accessibility_snapshot", "warning_capture", "warning_check"]);
  assert.equal(calls[2].payload.treeDigest, treeDigest);
  assert.equal(result.ocrOk, true);
  assert.equal(result.text, text);
  assert.equal(result.sprache, "de-DE");
  assert.equal(result.zeilen, 2);
  assert.equal(result.bildBase64, image);
  assert.equal(result.fingerprint, fingerprint);
  assert.equal(result.bodyFingerprint, bodyFingerprint);
  assert.equal(result.uiaReadOk, true);
}
{
  const { result, writes, workers } = await run("dialog_list", { pid }, [inventory, snapshot,
    { ...capture, recognition: undefined, ocr: false, imageDigest: "" }, { ...compare, imageDigest: "" }]);
  assert.deepEqual(writes, []);
  assert.deepEqual(workers, []);
  assert.equal(result.count, 2);
  assert.equal(result.dialogs.length, 1);
  assert.equal(result.windows[0].kind, "main");
  assert.equal(result.dialogs[0].kind, "qt-dialog");
  assert.equal(result.dialogs[0].fingerprint, fingerprint);
  assert.deepEqual(result.dialogs[0].buttons, [{ name: answer.button, enabled: true, rid: provider[1].rid, type: "Button", source: "uia", path: null }]);
}
{
  const { result, writes, workers, calls } = await run("dialog_answer", answer, [inventory, snapshot, proof, dismiss, closed, readback]);
  assert.deepEqual(workers, []);
  assert.deepEqual(writes, [{ name: "warning_dismiss", payload: { expectedPid: pid, expectedRootHwnd: main.hwnd, hwnd: dialog.hwnd, title: dialog.title,
    treeDigest, imageDigest: sha(image), ocr: true, button: answer.button, aid: provider[1].aid, rid: provider[1].rid, expectedInputTick: live.inputTick } }]);
  assert.deepEqual(calls.slice(-2).map(c => [c.name, c.payload.readAfter]), [["warning_check", false], ["warning_check", true]]);
  assert.equal(result.closed, true);
  assert.equal(result.verified, true);
  assert.equal(result.ungespeichertVorher, false);
  assert.equal(result.ungespeichertNachher, false);
  assert.deepEqual(result.newDialogs, []);
}
const restricted = "Übermittlung über ELSTER";
for (const [args, data, kind] of [
  [{ ...answer, fingerprint: sha("other") }, proof, "fingerprint-mismatch"],
  [{ ...answer, bodyFingerprint: sha("stale") }, proof, "body-fingerprint-mismatch"],
  [{ ...answer, bodyFingerprint: sha(restricted) }, { ...proof, recognition: { ...recognition, text: restricted } }, "blocked"],
  [answer, { ...proof, provider: [provider[0], { ...provider[1], on: false }, provider[2]] }, "dialog-unreadable"],
  [answer, { ...proof, provider: [provider[0], { ...provider[1], rid: "42.92.4.71" }, provider[2]] }, "dialog-unreadable"],
  [answer, { ...proof, treeDigest: sha("foreign") }, "native-contract"],
  [answer, { ...proof, windows: [providerWindows[0]] }, "stale-window"],
  [answer, { ...proof, recognition: { ...recognition, text: " " } }, "dialog-unreadable"],
  [answer, { ...proof, providerComplete: false }, "stale-window"],
]) {
  const { result, writes, workers } = await run("dialog_answer", args, [inventory, snapshot, data]);
  assert.equal(result.kind, kind);
  assert.deepEqual(writes, []);
  assert.deepEqual(workers, []);
}
for (const [data, ack] of [
  [[dismiss], false],
  [[{ ...dismiss, inputTick: 20 }], true],
  [[dismiss, closed, { ...readback, windows: providerWindows }], true],
]) {
  const { result, writes, workers } = await run("dialog_answer", answer, [inventory, snapshot, proof, ...data], ack);
  assert.equal(result.ok, false);
  assert.equal(result.outcomeUnknown, true);
  assert.equal(result.retryable, false);
  assert.equal(writes.length, 1);
  assert.deepEqual(workers, []);
}
for (const args of [{ ...answer, button: "OK" }, { ...answer, button: "Abbrechen" }, { ...answer, bodyFingerprint: undefined }]) {
  const { result, workers, writes } = await run("dialog_answer", args, []);
  assert.equal(result.kind, "synthetic-worker");
  assert.deepEqual(workers, ["dialog_answer"]);
  assert.deepEqual(writes, []);
}
