import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadProductProfile } from "../dist/product-profiles.js";
import { tryQtNativeCollect } from "../dist/qt-native-collect.js";
import { executeLocalVerify } from "../dist/verify-executor.js";

const profile = loadProductProfile("2025");
const main = { hwnd: 42, pid: 99, title: "SteuerSparErklärung 2025", class: "Qt692QWindowIcon",
  order: 0, x: 0, y: 0, w: 1000, h: 700, minimized: false, hung: false };
const bound = { expectedRootHwnd: 42, expectedPid: 99 };
const mib = 1024 * 1024;
const sample = (probe, extra = {}) => ["collect_guard", { ...bound, probe }, { hwnd: 42, pid: 99, collectProtocol: 1, probe,
  privateBytes: 300 * mib, inputTick: 21, ...extra }];
const memory = sample(false), healthy = sample(true, { canaryOk: true, canaryMs: 1500 });
const context = ["window_context", { fieldContext: true, expectedCasePath: undefined },
  { boundMain: true, unique: true, windows: [{ hwnd: 42, pid: 99 }], title: main.title, inputTick: 21,
    exactLaunchCase: false, windowCaseMatch: null }];
const inventory = (...windows) => ["window_inventory", {}, {
  windows, visibleWindowCount: windows.length, productWindowCount: windows.length, untitledWindows: [],
}];
const before = [memory, healthy, context, inventory(main)];
const node = (i, type, name, extra = {}) => ({ i, type, name, aid: "window.item", rid: "42.42.4." + (100 + i), p: -1, d: 0,
  x: 300, y: 40, w: 100, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
const footer = "window.centralWidget.SearchSplitter.TopLevelHSplitter.RedThreadContent.ClientFrameSSE.ClientFooterSSE";
const forward = node(3, "Button", "Weiter", { p: 2, d: 1, aid: footer + ".HoverButton" });
const page = (heading, nodes = [], stats = {}) => {
  const tree = [node(0, "Group", "", { aid: "window.ClientFrameSSE.ClientHeader" }),
    node(1, "Text", heading, { x: 110, p: 0, d: 1 }), node(2, "Group", "", { aid: footer }), ...nodes];
  return ["accessibility_snapshot", { maxNodes: 4000 }, { hwnd: 42, windowEnabled: true, modalBlocked: false,
    scope: "qt-accessibility-content", root: { aid: "window", name: "" }, nodes: tree,
    windowRect: { x: 0, y: 0, w: 1000, h: 700 }, exactMatches: {},
    stats: { n: tree.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
      valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1, ...stats } }];
};
const press = (heading, input = 21, extra = {}, ack = true) => ["accessibility_action",
  { action: "press", rid: forward.rid, aid: forward.aid, expectedName: "Weiter", expectedPage: heading,
    expectedInputTick: input, expectedWindowTitle: main.title, ...bound },
  { action: "press", rid: forward.rid, aid: forward.aid, name: "Weiter", ...extra }, true, ack];
const visit = heading => [...before, page(heading, [forward]), press(heading)];
const observed = heading => [...before, page(heading)];

// An unexpected callback cannot be hidden behind a handler's structured error.
async function run(args, script, desk = {}, hook = async () => {}) {
  const calls = [];
  const send = acknowledged => async (operation, params, timeout) => {
    const index = calls.length;
    calls.push([operation, params, acknowledged]);
    const [, , result, , receiptAcknowledged = false] = script[index];
    assert.ok(timeout > 0 && timeout <= 12_000);
    return { result: { ok: true, controllerBound: true, mutationAttempted: acknowledged, ...result }, durationMs: 1, receiptAcknowledged };
  };
  const client = { binding: { hwnd: 42, pid: 99, ...desk }, request: send(false), requestAcknowledged: send(true) };
  const result = await tryQtNativeCollect(args, { qtNativeClientFor: async () => { await hook(); return client; } },
    12_000, undefined, profile);
  assert.deepEqual(calls, script.map(([op, params, , acknowledged = false]) => [op, params, acknowledged]));
  return result;
}

const final = page("Ende", [
  { ...forward, on: false },
  node(4, "Text", "Firma", { aid: "window.Company.Caption" }),
  node(5, "Edit", "", { aid: "window.Company.Text", val: "Muster", ro: false, x: 390 }),
  node(6, "Text", "Summe", { y: 90 }), node(7, "Text", "1.000,00", { y: 92, x: 500 }),
  node(8, "Text", "Nicht im Inhalt", { x: 120, y: 105 }),
  node(9, "Header", "Konto"), node(10, "Header", "Duplikat", { x: 308 }), node(11, "Header", "Wert", { x: 500 }),
  node(12, "DataItem", "K1", { y: 170 }), node(13, "DataItem", "20,00", { x: 497, y: 180 }),
  node(14, "DataItem", "0,00", { x: 500, y: 200 }), node(15, "DataItem", "K2", { y: 212 }),
  node(16, "Window", "Hilfe"), node(17, "Button", "Weiter", { p: 16, d: 1 }),
]);
const result = await run({}, [memory, ...before, final]);
assert.equal(result.ok, true, JSON.stringify(result));
assert.equal(result.stopKind, "end-of-branch");
assert.deepEqual(result.dialoge, []);
assert.equal(result.dateiHash, null);
assert.deepEqual(result.seiten[0].felder, [{ label: "Firma", wert: "Muster", ro: false }, { label: "Summe", wert: "1.000,00", ro: true }]);
assert.deepEqual(result.seiten[0].tabelle, { kopf: ["Konto", "Wert"], zeilen: [["K1", "20,00"], ["K2", ""]] });
assert.equal(result.seiten[0].ausgeschlosseneFenster[0].nodeCount, 2);
assert.deepEqual(result.ueberschriften, ["Ende"]);
assert.equal(result.currentHeadingAfter, "Ende");
assert.equal(result.advancedAfterLastCaptured, false);
assert.equal(result.resourceGuard.privateStartBytes, 300 * mib);
assert.equal(result.resourceGuard.privateAbsoluteLimitBytes, 1536 * mib);
assert.equal(result.resourceGuard.privateDeltaLimitBytes, 512 * mib);
assert.equal((await run({ maxPages: 6 }, [])).kind, "bad-args");
assert.equal((await run({ hwnd: 43 }, [])).kind, "stale-window");
assert.equal((await run({ path: "wrong.txt" }, [])).kind, "bad-args");
assert.equal((await run({ expectedOutputHashBefore: "0".repeat(64) }, [])).kind, "blocked");
assert.equal(await run({}, [sample(false, { ok: false, code: "UNSUPPORTED_OPERATION" })]), undefined);
assert.equal((await run({}, [sample(false, { privateBytes: 0 })])).kind, "native-contract");
assert.equal((await run({}, [sample(false, { hwnd: 43 })])).kind, "native-contract");
assert.equal((await run({}, [sample(false, { probe: true })])).kind, "native-contract");
for (const [kind, steps] of [
  ["degraded-memory", [sample(false, { privateBytes: 813 * mib })]],
  ["degraded", [memory, sample(true, { canaryMs: 1501, canaryOk: true })]],
  ["degraded", [memory, sample(true, { canaryMs: 5, canaryOk: false })]],
  ["interference", [sample(false, { inputTick: 123 })]],
  ["snapshot-truncated", [...before, page("Start", [], { truncated: true })]],
  ["stale-navigation", [...before, page("Start", [{ ...forward, aid: "bad.HoverButton" }])]],
  ["stale-navigation", [...before, page("Start", [forward, { ...forward, i: 4, rid: "42.42.4.234" }])]],
  ["stale-navigation", [...before, page("ELSTER", [forward])]],
  ["stale-navigation", [...before, page("Start", [forward]), press("Start", 21, { ok: false, mutationAttempted: false, code: "stale" }, false)]],
]) {
  const partial = await run({}, [memory, ...steps]);
  assert.equal(partial.kind, "collection-incomplete");
  assert.equal(partial.stopKind, kind);
  assert.equal(partial.mutationStarted, false);
}
const blocker = [memory, healthy, context, inventory(main, { ...main, hwnd: 43, title: "Unbekannt", class: "#32770" })];
const blocked = await run({}, [memory, ...blocker]);
assert.equal(blocked.kind, "collection-incomplete");
assert.equal(blocked.stopKind, "dialog-open");
assert.equal(blocked.dialoge, null);
assert.equal(blocked.dialogsComplete, false);
assert.equal(blocked.mutationStarted, false);
assert.equal(blocked.anzahl, 0);
assert.match(blocked.hinweis, /sse_dialog_list/u);
const high = sample(false, { privateBytes: 1537 * mib });
assert.equal((await run({}, [high, high])).stopKind, "degraded-memory");
const lost = await run({}, [memory, ...before, page("A", [forward]), press("A", 21, {}, false)]);
assert.equal(lost.outcomeUnknown, true);
assert.equal(lost.currentHeadingAfter, null);
assert.equal(lost.retryable, false);

const root = await mkdtemp(join(tmpdir(), "qt-collect-"));
const path = join(root, "segment.json"), rival = join(root, "rival.json"), terminal = join(root, "complete.json");
try {
  const saved = await run({ path: terminal, maxPages: 2 }, [memory, ...before, final]);
  assert.equal(saved.ok, true, JSON.stringify(saved));
  assert.equal(saved.anzahl, 1);
  const verified = await executeLocalVerify({ args: { from: terminal, expectedSourceHash: saved.dateiHash,
    erwartungen: [{ seite: "Ende", label: "Firma", wert: "Muster" }] }, resourceRefs: {}, timeoutMs: 2000, redactPaths: value => value });
  assert.equal(verified.kind, "result");
  assert.equal(verified.result.vergleichOk, true);
  const [limited, cycle, same, delayed, stopped, interrupted, twoPages] = await Promise.all([
    run({ path, maxPages: 1 }, [memory, ...before, page("A", [forward]), press("A", null), ...observed("B")], { desktop: "isolated" }),
    run({}, [memory, ...visit("A"), ...visit("B"), ...visit("A"), ...observed("B")]),
    run({}, [memory, ...visit("A"), ...observed("A")]),
    run({}, [memory, ...visit("A"), memory, sample(true, { canaryMs: 1750, canaryOk: false })]),
    run({}, [memory, ...visit("A"), high]),
    run({}, [memory, ...visit("A"), ...blocker]),
    // Exact trace: the second snapshot confirms navigation and supplies the
    // last page, including its values. There is no third tree read or press.
    run({ maxPages: 2 }, [memory, ...visit("Start"), ...before, final]),
  ]);
  assert.equal(twoPages.stopKind, "end-of-branch");
  assert.deepEqual(twoPages.ueberschriften, ["Start", "Ende"]);
  assert.deepEqual(twoPages.seiten[1], { ...result.seiten[0], nr: 2 });
  assert.equal(twoPages.advancedAfterLastCaptured, false);
  assert.equal(interrupted.stopKind, "dialog-open");
  assert.equal(interrupted.dialoge, null);
  assert.equal(interrupted.dialogsComplete, false);
  assert.equal(interrupted.outcomeUnknown, true);
  assert.equal(interrupted.currentHeadingAfter, null);
  assert.deepEqual(interrupted.ueberschriften, ["A"]);
  assert.equal(limited.stopKind, "limit-reached");
  assert.equal(limited.currentHeadingAfter, "B");
  assert.equal(limited.advancedAfterLastCaptured, true);
  assert.equal(limited.fortsetzenAb, "A");
  assert.equal(limited.seiten, null);
  const bytes = await readFile(path);
  assert.equal(createHash("sha256").update(bytes).digest("hex").toUpperCase(), limited.dateiHash);
  assert.deepEqual(JSON.parse(bytes).seiten.map(p => p.ueberschrift), ["A"]);
  assert.equal((await run({ path }, [])).kind, "exists");
  assert.deepEqual(await readFile(path), bytes);
  const race = await run({ path: rival }, [memory, ...before, final], {}, () => writeFile(rival, "rival", { flag: "wx" }));
  assert.equal(race.kind, "exists");
  assert.equal(await readFile(rival, "utf8"), "rival");
  assert.deepEqual((await readdir(root)).sort(), ["complete.json", "rival.json", "segment.json"]);
  assert.equal(cycle.stopKind, "cycle");
  assert.deepEqual(cycle.ueberschriften, ["A", "B", "A"]);
  assert.equal(cycle.currentHeadingAfter, "B");
  assert.equal(same.stopKind, "no-progress");
  assert.equal(same.advancedAfterLastCaptured, false);
  assert.equal(delayed.stopKind, "degraded");
  assert.equal(stopped.stopKind, "degraded-memory");
  assert.equal(stopped.currentHeadingAfter, null);
  assert.equal(stopped.outcomeUnknown, true);
} finally {
  await Promise.allSettled([unlink(path), unlink(rival), unlink(terminal)]);
  await rmdir(root);
}
