import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiExecutor } from "../dist/api-executor.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "../dist/qt-native-client.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

// The actual API, case parser, on-disk hashes and window projections run here.
// Only the Qt transport and the legacy Worker boundary are synthetic.
const sha = data => createHash("sha256").update(data).digest("hex").toUpperCase();
const length = buffer => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(buffer.length);
  return Buffer.concat([size, buffer]);
};
const text = value => length(Buffer.from(value + "\0", "utf8"));
const record = (key, value) => Buffer.concat([text(key), Buffer.from([4]), text(value)]);
function akad({ type = "Gew", year = "2025", transfer = "-", marker = 0, build = "31.0.1", number = "Initial" } = {}) {
  return Buffer.concat([
    Buffer.from("AKAD"), Buffer.alloc(8), text("12345678-1234-1234-1234-123456789abc"), Buffer.from("FIIF"),
    record("FileType", type), record("VJahr", year), record("Steuernummer", number), record("FileSavedBy", build),
    text("MitElsterVersendetText"), Buffer.from([6, marker]), record("ElsterTransferTime", transfer),
    text("svCrypted"), Buffer.from([12]), length(Buffer.alloc(16, 1)),
  ]);
}
const original = akad(), saved = akad({ transfer: "", build: "31.0.2", number: "Revised" });
const sent = akad({ transfer: "02.08.2026 11:22:33" }), unknown = akad({ transfer: "unreadable" });
const stamp = new Date("2025-01-02T03:04:05.000Z");
const root = realpathSync(mkdtempSync(join(tmpdir(), "qt-save-")));
const fileName = "synthetic.Gew2025", file = join(root, fileName), caseRef = "cases:" + fileName;
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const title = "SteuerSparErklärung 2025 - " + file;
const shortened = title.slice(0, title.indexOf(":\\") + 2) + "...\\" + fileName;
const heading = "Beiträge, Gebühren und Abgaben";
const rect = { x: 0, y: 0, w: 1050, h: 700 };
const context = { ok: true, boundMain: true, unique: true, windows: [{ pid: 99, hwnd: 42 }],
  title, inputTick: 21, exactLaunchCase: false, windowCaseMatch: null };
const main = { ...rect, hwnd: 42, pid: 99, order: 0, title, class: "Qt692QWindowIcon", hung: false, minimized: false };
function inventory(observedTitle, other = []) {
  return { ok: true, windows: [{ ...main, title: observedTitle }, ...other], untitledWindows: [],
    visibleWindowCount: 1 + other.length, productWindowCount: 1 + other.length };
}
const toolbar = "Synthetic.MainToolBar", aid = toolbar + ".tb_sichern", rid = "42.42.4.2";
const node = (i, p, type, aid, name, on = true) => ({
  i, p, d: p < 0 ? 0 : 1, type, name, aid, rid: "42.42.4." + (i + 1), x: 320, y: 30 + 30 * i,
  w: 200, h: 25, on, val: null, ro: null, checked: null, selected: null, scroll: null,
});
function snapshot(dirty, observedTitle = title, extras = []) {
  const nodes = [node(0, -1, "ToolBar", toolbar, ""), node(1, 0, "Button", aid, "Sichern", dirty),
    node(2, -1, "Group", "Synthetic.ClientFrameSSE.ClientHeader", ""),
    node(3, 2, "Text", "Synthetic.ClientFrameSSE.ClientHeader.QLabel", heading), ...extras];
  return { ok: true, controllerBound: true, saveProtocol: 1, scope: "qt-accessibility-content", hwnd: 42, windowRect: rect,
    root: { aid: "Synthetic", name: observedTitle }, windowEnabled: true, modalBlocked: false, foreground: false,
    exactMatches: {}, nodes, stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false,
      depthLimited: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
const receipt = { ok: true, controllerBound: true, mutationAttempted: true, saveInvoked: true,
  action: "press", rid, aid, name: "Sichern" };
const acknowledge = (overrides = {}) => ({ result: { ...receipt, ...overrides }, receiptAcknowledged: true, durationMs: 1 });
function replaceFile(content, mtime = stamp) {
  writeFileSync(file, content);
  utimesSync(file, mtime, mtime);
}
async function run({ content = original, args = {}, initialContext = context, finalContext = initialContext,
  initial = snapshot(true, initialContext.title), intermediate = [], settled = snapshot(false, finalContext.title),
  finalInventory = inventory(finalContext.title), beforeDispatch = () => {}, onSave = () => replaceFile(saved),
  reply = acknowledge, expectedWorkers = [] } = {}) {
  replaceFile(content);
  const requests = [], writes = [], workers = [];
  const contexts = [initialContext, finalContext], inventories = [inventory(initialContext.title), finalInventory];
  const pages = [() => { beforeDispatch(); return initial; }, ...intermediate.map(page => () => page)];
  const reads = {
    window_context: () => contexts.shift() ?? finalContext,
    window_inventory: () => inventories.shift() ?? finalInventory,
    accessibility_snapshot: () => (pages.shift() ?? (() => settled))(),
  };
  const qtNativeClient = {
    binding: { hwnd: 42, pid: 99 },
    async request(op, input) {
      requests.push({ op, input });
      return { result: reads[op](), durationMs: 1 };
    },
    async requestAcknowledged(op, input) {
      writes.push({ op, input });
      onSave();
      return reply();
    },
  };
  const execute = createApiExecutor(config, async (op, input) => {
    workers.push({ op, input });
    return { ok: false, kind: "synthetic-worker", error: "Legacy operation reached" };
  }, { qtNativeClient });
  const request = { caseRef, hwnd: 42, waitMs: 800, expectedHashBefore: sha(content), ...args };
  const result = parseApiOperationResult("save", await execute("save", request, 4000));
  assert.deepEqual(workers.map(call => call.op), expectedWorkers, JSON.stringify(result));
  assert.equal(JSON.stringify(result).includes(JSON.stringify(root).slice(1, -1)), false, "Absolute paths must stay private");
  return { result, requests, writes, workers };
}

writeFileSync(file, original, { flag: "wx" });
try {
  const success = await run();
  assert.equal(success.result.ok, true, JSON.stringify(success.result));
  assert.equal(success.result.backend, "qt");
  assert.equal(success.result.saved, true);
  assert.equal(success.result.verified, true);
  assert.equal(success.result.noChanges, false);
  assert.equal(success.result.hashBefore, sha(original));
  assert.equal(success.result.hashAfter, sha(saved));
  assert.equal(success.result.mtimeBeforeUtc, success.result.mtimeAfterUtc);
  assert.equal(success.result.path, caseRef);
  assert.equal(success.result.binding.expectedPath, caseRef);
  assert.equal(success.result.transmitted, false);
  assert.equal(success.result.fileSavedByChanged, true);
  assert.equal(success.result.saveEnabledAfter, false);
  assert.equal(success.result.resourceRefs.caseRef, caseRef);
  assert.deepEqual(success.writes, [{ op: "accessibility_action", input: {
    action: "press", rid, aid, expectedName: "Sichern", expectedCasePath: file, expectedHashBefore: sha(original), expectedWindowTitle: title,
    expectedRootHwnd: 42, expectedPage: heading, expectedInputTick: 21, expectedPid: 99, save: true,
  } }]);
  assert.equal(success.requests.filter(({ op }) => op === "window_context").length, 2);
  assert.deepEqual(success.requests.filter(({ op }) => op === "window_context").map(({ input }) => input.expectedCasePath),
    [file, file]);
  assert.equal(success.requests.filter(({ op }) => op === "window_inventory").length, 2);
  assert.ok(success.requests.filter(({ op }) => op === "accessibility_snapshot").length >= 3);

  const clean = await run({ initial: snapshot(false) });
  assert.equal(clean.result.ok, true);
  assert.equal(clean.result.noChanges, true);
  assert.equal(clean.result.saved, false);
  assert.equal(clean.result.verified, true);
  assert.equal(clean.result.hashBefore, sha(original));
  assert.equal(clean.result.hashAfter, sha(original));
  assert.deepEqual(clean.writes, []);
  const shortContext = { ...context, title: shortened, windowCaseMatch: true };
  const confirmedShort = await run({ initialContext: shortContext });
  assert.equal(confirmedShort.result.saved, true, JSON.stringify(confirmedShort.result));
  assert.equal(confirmedShort.writes.length, 1);
  assert.equal(confirmedShort.writes[0].input.expectedWindowTitle, shortened);

  const { saveProtocol, ...legacySnapshot } = snapshot(true);
  const search = snapshot(true, title, [node(4, -1, "Button", "Synthetic.Search.Close", "Suche schließen")]);
  const correction = { acknowledged: true, period: "2025-Q2", reason: "Synthetic correction", sourceRef: "cases:source.Gew2025",
    expectedSourceHash: sha(sent), backupRef: "backups:copy.Gew2025", expectedBackupHash: sha(original) };
  for (const options of [{ args: { correction } }, { content: sent }, { content: unknown },
    { initial: legacySnapshot }, { initial: search },
    { initialContext: { ...context, title: shortened, exactLaunchCase: true } }]) {
    const legacy = await run({ ...options, expectedWorkers: ["save"] });
    assert.equal(legacy.result.kind, "synthetic-worker");
    assert.equal(legacy.workers[0].input.expectedPath, file);
    assert.equal(legacy.workers[0].input.expectedHashBefore, sha(options.content ?? original));
    assert.deepEqual(legacy.writes, []);
  }
  const stale = await run({ args: { expectedHashBefore: "0".repeat(64) } });
  assert.equal(stale.result.kind, "precondition-failed");
  assert.deepEqual(stale.requests, []);
  assert.deepEqual(stale.writes, []);
  const raced = await run({ beforeDispatch: () => replaceFile(saved) });
  assert.equal(raced.result.ok, false);
  assert.deepEqual(raced.writes, []);
  assert.equal(sha(readFileSync(file)), sha(saved));
  const refused = await run({ onSave: () => {}, reply: () => ({ durationMs: 1, receiptAcknowledged: false,
    result: { ok: false, code: "interference", mutationAttempted: false, outcomeUnknown: false } }) });
  assert.equal(refused.result.kind, "interference");
  assert.equal(refused.result.mutationStarted, false);
  assert.equal(refused.result.outcomeUnknown, false);
  assert.deepEqual(refused.writes, success.writes, "A rejected press must not enter the Worker");
  const detached = snapshot(true);
  detached.nodes[1].p = -1;
  detached.nodes[1].d = 0;
  const wrongButton = snapshot(true);
  wrongButton.nodes[1].name = "Übermitteln";
  const duplicate = snapshot(true, title, [node(4, 0, "Button", aid, "Sichern")]);
  for (const options of [
    { initialContext: { ...context, windowCaseMatch: false } },
    { initialContext: { ...context, title: title.replace(fileName, "other\\" + fileName), exactLaunchCase: true } },
    { initial: detached }, { initial: duplicate }, { initial: wrongButton },
    { initial: { ...snapshot(true), modalBlocked: true } },
    { beforeDispatch: () => replaceFile(original, new Date("2025-01-03T00:00:00Z")) },
    { initial: snapshot(false), beforeDispatch: () => replaceFile(saved) },
    { initial: snapshot(false), settled: snapshot(true) },
    { initial: snapshot(false), finalContext: { ...context, inputTick: 22 } },
  ]) {
    const conflicting = await run(options);
    assert.equal(conflicting.result.ok, false);
    assert.equal(conflicting.result.outcomeUnknown, false);
    assert.deepEqual(conflicting.writes, []);
  }

  const dialog = { ...main, hwnd: 43, order: 1, title: "Synthetic dialog", class: "#32770", w: 300, h: 240 };
  const rebound = snapshot(false);
  rebound.nodes[1].rid = "42.42.4.88";
  const shortLost = await run({ initialContext: shortContext,
    finalContext: { ...shortContext, exactLaunchCase: true, windowCaseMatch: null } });
  assert.equal(shortLost.result.ok, false);
  assert.equal(shortLost.result.outcomeUnknown, true);
  assert.deepEqual(shortLost.writes, confirmedShort.writes);
  for (const options of [
    { reply: () => ({ ...acknowledge(), receiptAcknowledged: false }) },
    { reply: () => acknowledge({ saveInvoked: false }) },
    { reply: () => acknowledge({ rid: "42.42.4.55" }) },
    { reply: () => acknowledge({ name: "Other" }) },
    { reply: () => acknowledge({ aid: "Synthetic.Other.tb_sichern" }) },
    { reply: () => acknowledge({ action: "toggle-check-box" }) },
    { reply: () => { throw new QtNativeAcknowledgmentError("Lost acknowledgment", "native-ack", receipt); } },
    { reply: () => { throw new QtNativeTransportError("Lost reply", "native-connection", true); } },
    { onSave: () => {} },
    { onSave: () => replaceFile(saved, new Date("2024-01-01T00:00:00Z")) },
    { onSave: () => replaceFile(akad({ year: "2026" })) },
    { onSave: () => replaceFile(akad({ type: "ESt" })) },
    { onSave: () => replaceFile(akad({ marker: 1 })) },
    { onSave: () => replaceFile(sent) },
    { onSave: () => replaceFile(unknown) },
    { finalContext: { ...context, windowCaseMatch: false } },
    { finalContext: { ...context, inputTick: 22 } },
    { intermediate: [snapshot(false), snapshot(false)], settled: snapshot(true) },
    { finalInventory: inventory(title, [dialog]) },
    { settled: rebound },
    { intermediate: [snapshot(false)], settled: snapshot(true) },
  ]) {
    const failed = await run(options);
    assert.equal(failed.result.ok, false, JSON.stringify(failed.result));
    assert.equal(failed.result.outcomeUnknown, true);
    assert.equal(failed.result.reconciliationRequired, true);
    assert.equal(failed.result.resultingState, "unknown");
    assert.equal(failed.result.retryable, false);
    assert.deepEqual(failed.writes, success.writes, "Never repeat or reverse a submitted save");
  }
} finally {
  unlinkSync(file);
  rmdirSync(root);
}
console.log("qt-native-save: verified case ownership, disk readback, legacy routing and single-dispatch failure handling");
