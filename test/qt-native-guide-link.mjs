import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiExecutor } from "../dist/api-executor.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

// The public click operation, its argument and result contracts and the page projections run here.
// Only the Qt transport and the worker boundary are synthetic.
const root = tmpdir();
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const title = "SteuerSparErklärung 2025 - " + join(root, "synthetic.Gew2025");
const header = loadProductProfile("2025").pageObjectsCatalog.pages["gew_erfass.allgemeine_angaben_unternehmen"].headingAutomationIdRelative;
const FROM = "Gewinnermittlung für das Jahr 2025", TO = "Beginn der Datenbearbeitung", LINK = "Jetzt beginnen";
const request = { hwnd: 42, name: LINK, expectedPageBefore: FROM, expectedPageAfter: TO, waitMs: 300 };
const rect = { x: 0, y: 0, w: 1280, h: 800 };
const binding = { pid: 44, hwnd: 42 };
const guide = "main.centralWidget.ClientFrameSSE.GuideViewer.QObject.QObject";
const link = { type: "Hyperlink", aid: guide + ".QObject", name: LINK };
// Chromium publishes the link's text and the button drawn around it under the same name.
const label = { type: "Text", aid: guide + ".QObject.QObject", name: LINK };
const frame = { type: "Button", aid: guide, name: LINK };

function snapshot(heading, extra = []) {
  const nodes = [];
  function add(type, aid, more = {}) {
    const i = nodes.length;
    nodes.push({ i, p: -1, d: 0, rid: "42.42.4." + (i + 1), aid, name: "", type, x: 300, y: 70 + 30 * i,
      w: 180, h: 22, on: true, val: null, ro: null, selected: null, checked: null, scroll: null, ...more });
  }
  add("Group", "main" + header.replace(/\.QLabel$/u, ""));
  add("Text", "main" + header, { p: 0, d: 1, name: heading });
  add("Button", "main.MainToolBar.tb_sichern", { name: "Speichern", on: false });
  for (const node of extra) add(node.type, node.aid, node);
  return { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: 42, windowRect: rect,
    windowEnabled: true, modalBlocked: false, publicFieldProtocol: 1, exactMatches: {}, nodes,
    stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
      valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
const start = snapshot(FROM, [frame, link, label]), arrived = snapshot(TO);
const clicked = { done: true, outcome: { clicked: true, ready: true, matches: 1, shown: true } };

// Each read consumes its own observation; the page answers the ticket only when the transcript says so.
async function run(input, observations, { answers = [{ done: false }, clicked], extensions = { webLink: true }, desktop = { desktop: "Synthetic" },
  ticks = [123, 123] } = {}) {
  const calls = [], writes = [], workers = [], tickets = [];
  const responses = {
    window_context: () => ({ ok: true, unique: true, boundMain: true, title, inputTick: ticks.shift(), windows: [binding],
      exactLaunchCase: false, windowCaseMatch: null }),
    window_inventory: () => ({ ok: true, windows: [{ ...binding, ...rect, title, class: "Qt692QWindowIcon", hung: false, minimized: false,
      order: 0 }], untitledWindows: [], visibleWindowCount: 1, productWindowCount: 1 }),
    accessibility_snapshot: () => observations.shift(),
    web_link_result: () => ({ ok: true, webLinkProtocol: 1, ...answers.shift() }),
  };
  const client = {
    binding: { ...binding, ...desktop }, extensionsAvailable: extensions,
    async request(op, args) {
      calls.push(op);
      tickets.push(...[args.ticket].filter(ticket => ticket !== undefined));
      return { result: responses[op](), durationMs: 1 };
    },
    async requestAcknowledged(op, args) {
      calls.push(op); writes.push({ op, args });
      return { receiptAcknowledged: true, durationMs: 2,
        result: { ok: true, mutationAttempted: true, controllerBound: true, webLinkProtocol: 1, ticket: 7, text: args.text } };
    },
  };
  const execute = createApiExecutor(config, async op => {
    workers.push(op);
    return { ok: false, kind: "synthetic-worker", error: "Left to the worker." };
  }, { qtNativeClient: client });
  const result = parseApiOperationResult("click", await execute("click", input, 5000));
  return { result, calls, writes, workers, tickets };
}

// One link, one script click, and the destination heading is the proof.
{
  const { result, calls, writes, workers, tickets } = await run(request, [start, arrived]);
  assert.deepEqual(tickets, [7, 7]);
  assert.deepEqual(calls, ["window_context", "window_inventory", "accessibility_snapshot", "web_link_activate", "web_link_result",
    "web_link_result", "window_inventory", "accessibility_snapshot", "window_context"]);
  assert.deepEqual(writes, [{ op: "web_link_activate", args: { text: LINK, expectedRootHwnd: 42, expectedPid: 44,
    expectedWindowTitle: title, expectedInputTick: null } }]);
  assert.deepEqual(workers, []);
  assert.deepEqual([result.ok, result.backend, result.verified, result.clicked, result.method, result.navigiert, result.kandidaten],
    [true, "qt", true, LINK, "qt-web-link-click", true, 1]);
  assert.deepEqual([result.ueberschriftVorher, result.ueberschriftNachher, result.physicalInputUsed, result.inputDispatched,
    result.outcomeUnknown, result.node.type], [FROM, TO, false, false, false, "Hyperlink"]);
}

// On the interactive desktop the click is bound to the input epoch read with the case.
{
  const { result, writes } = await run(request, [start, arrived], { desktop: {} });
  assert.equal(writes[0].args.expectedInputTick, 123);
  assert.equal(result.ok, true);
}
{
  const { result } = await run(request, [start, arrived], { desktop: {}, ticks: [123, 124] });
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown], [false, "interference", true]);
}

// What is not exactly one guide link between two bound pages stays with the worker; nothing is dispatched.
for (const [input, observations, options] of [
  [request, [snapshot(FROM, [frame, label])], {}],
  [request, [snapshot(FROM, [link, { ...link, aid: guide + ".Other" }])], {}],
  [request, [snapshot(FROM, [link, { ...frame, aid: "main.centralWidget.DialogUI.Button" }])], {}],
  [request, [snapshot(FROM, [{ ...link, on: false }])], {}],
  [request, [start], { extensions: { webLink: false } }],
  [{ ...request, type: "Button" }, [start], {}],
  [{ ...request, contains: true }, [start], {}],
  [{ ...request, aid: "GuideViewer" }, [start], {}],
  [{ ...request, name: "Daten übermitteln" }, [start], {}],
  [{ ...request, name: "Weiter" }, [start], {}],
  [{ hwnd: 42, name: LINK }, [start], {}],
]) {
  const { result, writes, workers } = await run(input, observations, options);
  assert.deepEqual([writes, workers, result.kind], [[], ["click"], "synthetic-worker"]);
}

// Another page than the bound one refuses without a click and without the worker.
{
  const { result, writes, workers } = await run(request, [snapshot("Andere Seite", [link])]);
  assert.deepEqual([writes, workers], [[], []]);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState, result.mutationStarted],
    [false, "precondition-failed", false, "unchanged", false]);
}

// The page itself proved that it clicked nothing: the state is unchanged, not unknown.
for (const [outcome, kind] of [
  [{ clicked: false, ready: true, matches: 0 }, "not-found"],
  [{ clicked: false, ready: true, matches: 2 }, "precondition-failed"],
  [{ clicked: false, ready: false }, "precondition-failed"],
]) {
  const { result, writes, workers } = await run(request, [start], { answers: [{ done: true, outcome }] });
  assert.deepEqual([writes.length, workers], [1, []]);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState, result.mutationStarted],
    [false, kind, false, "unchanged", false]);
}

// A click whose destination is not confirmed is unknown and never repeated.
{
  const { result, writes, workers } = await run({ ...request, waitMs: 100 }, [start, ...Array(40).fill(start)]);
  assert.deepEqual([writes.length, workers], [1, []]);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown, result.resultingState], [false, "navigation-blocked", true, "unknown"]);
}
{
  const { result } = await run(request, [start, snapshot("Dritte Seite")]);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown], [false, "postcondition-failed", true]);
}
console.log("qt-native-guide-link: ok");
