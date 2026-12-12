import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { QtNativeTransportError } from "../dist/qt-native-client.js";
import { parseApiOperationResult } from "../dist/result-contract.js";
import "./qt-native-warning-dialog.mjs";

const root = tmpdir();
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const main = { hwnd: 42, pid: 7, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025",
  order: 0, x: 0, y: 0, w: 1200, h: 800, minimized: false, hung: false };
const warning = { ...main, hwnd: 84, order: 1, class: "Qt692QWindow", title: "Die Prüfung hat ergeben ...", w: 550, h: 320 };
const other = { ...warning, hwnd: 85, order: 2, title: "Die Prüfung hat ergeben (zweites Fenster)" };
const { title: _title, ...untitled } = other;
const indicators = [
  { ...untitled, hwnd: 91, class: "UAC Input Indicator", w: 70, h: 70 },
  { ...untitled, hwnd: 92, order: 3, class: "UAC_InputIndicatorOverlayWnd", w: 70, h: 70 },
];
const inventory = (windows, overrides = {}) => ({ ok: true, windows, untitledWindows: [],
  visibleWindowCount: windows.length, productWindowCount: windows.length, ...overrides });
const node = (i, type, name, on = true) => ({ i, type, name, on, p: -1, d: 0, aid: "window.control." + i,
  rid: "42.84.4." + i, x: 15, y: 30 + 18 * i, w: 300, h: 18, val: null, ro: null, checked: null, selected: null, scroll: null });
const nodes = [
  node(0, "Text", "Prüfung"), node(1, "TreeItem", "  Auswahl\n   prüfen  "), node(2, "TreeItem", "Auswahl prüfen"),
  node(3, "Button", "Als gelesen markieren", false), node(4, "Pane", "jetzt ignorieren"),
  node(5, "Button", "Weitere Hilfe"), node(6, "Button", "OK"),
];
const snapshot = (target, items, changes = {}) => ({
  ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: target.hwnd, activeModalHwnd: 84,
  windowEnabled: true, modalBlocked: false, windowRect: { x: 0, y: 0, w: target.w, h: target.h },
  root: { aid: "window", name: target.title }, nodes: items, exactMatches: {},
  stats: { n: items.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 },
  ...changes,
});
const active = snapshot(warning, nodes);
const passive = snapshot(main, [], { activeModalHwnd: 0 });
const args = { hwnd: 42, ocr: false };
const activeInventory = inventory([main, warning]);
const reads = ["window_inventory", "accessibility_snapshot"];

async function run(input, windows, tree, options = {}) {
  const calls = [], writes = [], workers = [], acquisitions = [];
  const replies = { window_inventory: windows, accessibility_snapshot: tree };
  const client = {
    binding: { hwnd: 42, pid: 7 },
    request: async (operation, payload) => {
      calls.push({ operation, payload });
      return { result: replies[operation], durationMs: 3 };
    },
    requestAcknowledged: async operation => { writes.push(operation); assert.fail("A warning read cannot mutate the UI."); },
  };
  const execute = createApiExecutor(config, async (operation, request, timeoutMs) => {
    workers.push({ operation, request, timeoutMs });
    return { ok: false, kind: "synthetic-worker", error: "Worker route selected." };
  }, { qtNativeClientFor: async request => { acquisitions.push(request); return client; }, ...options });
  const result = parseApiOperationResult("warning_popup_read", await execute("warning_popup_read", input, 4000));
  assert.deepEqual(writes, []);
  return { result, calls, workers, acquisitions, operations: calls.map(call => call.operation) };
}

for (const input of [{}, args, { hwnd: 42, ocr: true, includeImage: true }]) {
  const read = await run(input, inventory([main]), passive);
  assert.deepEqual(read.workers, []);
  assert.deepEqual(read.operations, reads);
  assert.deepEqual(read.acquisitions, [{}]);
  assert.equal(read.calls[1].payload.withValues, false);
  assert.deepEqual(read.result, { ok: true, active: false, warnings: [], actions: [], text: "", bildBase64: null,
    hinweis: 'Kein offenes Fenster "Die Pruefung hat ergeben ..." gefunden.',
    backend: "qt", nativeDurationMs: 6, physicalInputUsed: false });
}
const overlays = await run({}, inventory([main], { visibleWindowCount: 3, productWindowCount: 3, untitledWindows: indicators }), passive);
assert.deepEqual(overlays.workers, []);
assert.deepEqual(overlays.operations, reads);
assert.equal(overlays.result.active, false);
// Worker fingerprint includes disabled and unsupported controls, while the
// public action list contains only canonical, enabled actions.
const fingerprint = createHash("sha256").update([warning.title, "Als gelesen markieren=0|Jetzt ignorieren=1|OK=1",
  "Weitere Hilfe", "Auswahl prüfen|Prüfung"].join("\0")).digest("hex").toUpperCase();
for (const [input, windows] of [[args, activeInventory], [{ ocr: false }, activeInventory],
  [args, inventory([main, warning], { visibleWindowCount: 4, productWindowCount: 4, untitledWindows: indicators })],
  [args, inventory([main, { ...warning, class: "Qt692QWindowIcon" }])],
  [{ hwnd: 84, ocr: false, includeImage: true }, inventory([main, warning, other])],
  [args, inventory([main, warning], { productWindowCount: 3 })]]) {
  const read = await run(input, windows, active);
  assert.deepEqual(read.workers, []);
  assert.deepEqual(read.operations, reads);
  assert.deepEqual(read.acquisitions, [{}], "A warning HWND cannot be used to bind a main session.");
  assert.deepEqual(read.calls[1].payload, { toolTitle: warning.title, maxNodes: 1200, withValues: false });
  assert.deepEqual(read.result, {
    ok: true, active: true, hwnd: 84, pid: 7, title: warning.title, fingerprint,
    warnings: ["Auswahl prüfen"], actions: ["Jetzt ignorieren", "OK"], leseweg: "qt-title-actions",
    ocrVerwendet: false, ocrOk: null, sprache: null, zeilen: 0, text: "", bodyFingerprint: null, ocrFehler: null,
    bildBase64: null, qtReadOk: true, uiaReadOk: false, uiaError: null, msaaReadOk: false, msaaError: null,
    hinweis: "Nur strukturierte Warnungstitel und Aktionen gelesen; OCR wurde auf Wunsch uebersprungen.",
    backend: "qt", nativeDurationMs: 6, physicalInputUsed: false,
  });
}

for (const [input, windows] of [
  [{ hwnd: 42 }, activeInventory], [{ hwnd: 84, ocr: true }, activeInventory],
  [{ hwnd: 123, ocr: false }, activeInventory], [{ ocr: false }, inventory([main], { productWindowCount: 2 })],
  [args, inventory([main], { visibleWindowCount: 2, productWindowCount: 2 })],
  [args, inventory([main], { visibleWindowCount: 2, productWindowCount: 2, untitledWindows: [untitled] })],
  [args, inventory([main], { visibleWindowCount: 2, productWindowCount: 2, untitledWindows: [{ ...indicators[0], w: 81 }] })],
  [args, inventory([main], { visibleWindowCount: 4, productWindowCount: 4, untitledWindows: indicators })],
  [args, inventory([main, { ...warning, title: "Unbekannt" }])],
  [args, inventory([main, { ...warning, class: "#32770" }])],
  [{ hwnd: 84, ocr: false }, inventory([main, warning, { ...other, title: warning.title }])],
]) {
  const read = await run(input, windows, active);
  assert.equal(read.result.kind, "synthetic-worker");
  assert.deepEqual(read.operations, ["window_inventory"]);
  assert.deepEqual(read.workers.map(({ operation, request }) => [operation, request]), [["warning_popup_read", input]]);
  assert(read.workers[0].timeoutMs > 0 && read.workers[0].timeoutMs <= 4000);
}
for (const kind of ["no-window", "ambiguous"]) {
  const read = await run(args, activeInventory, active, { qtNativeClientFor: async () => { throw new QtNativeTransportError("Discovery", kind); } });
  assert.equal(read.result.kind, "synthetic-worker");
  assert.deepEqual(read.operations, []);
  assert.equal(read.workers.length, 1);
}
for (const [windows, kind] of [
  [inventory([main, warning, other]), "ambiguous"], [inventory([main, { ...warning, pid: 8 }]), "native-contract"],
  [inventory([main, main]), "native-contract"], [inventory([main], { productWindowCount: 0 }), "native-contract"],
  [inventory([warning]), "stale-window"],
]) {
  const read = await run(args, windows, active);
  assert.equal(read.result.kind, kind);
  assert.deepEqual(read.operations, ["window_inventory"]);
  assert.deepEqual(read.workers, []);
}
for (const [windows, tree, kind] of [
  [activeInventory, { ...active, hwnd: 85 }, "stale-window"],
  [activeInventory, { ...active, root: passive.root }, "stale-window"],
  [activeInventory, { ...active, stats: { ...active.stats, truncated: true } }, "dialog-unreadable"],
  [activeInventory, { ...active, modalBlocked: true }, "dialog-unreadable"],
  [activeInventory, { ...active, activeModalHwnd: 85 }, "dialog-unreadable"],
  [activeInventory, snapshot(warning, nodes.slice(0, 4)), "dialog-unreadable"],
  [activeInventory, snapshot(warning, [node(0, "Button", "OK")]), "dialog-unreadable"],
  [activeInventory, snapshot(warning, [...nodes, node(7, "Window", "Foreign")]), "dialog-unreadable"],
  [inventory([main]), { ...passive, activeModalHwnd: 84 }, "dialog-unreadable"],
  [activeInventory, { ok: false, code: "busy", error: "Busy" }, "busy"],
]) {
  const read = await run(args, windows, tree);
  assert.equal(read.result.kind, kind);
  assert.equal(read.result.ok, false);
  assert.equal(read.result.fingerprint, undefined);
  assert.deepEqual(read.operations, reads);
  assert.deepEqual(read.workers, []);
}
