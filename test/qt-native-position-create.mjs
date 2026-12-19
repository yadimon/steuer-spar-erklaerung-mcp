import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiExecutor } from "../dist/api-executor.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { tryQtNativePositionCreate } from "../dist/qt-native-position-create.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

// The public operation, its resource bindings, the real case parser and the position inventory run here.
// Only the Qt transport and the worker boundary are synthetic.
const length = buffer => {
  const size = Buffer.alloc(4);
  size.writeUInt32LE(buffer.length);
  return Buffer.concat([size, buffer]);
};
const text = value => length(Buffer.from(value + "\0", "utf8"));
const record = (key, value) => Buffer.concat([text(key), Buffer.from([4]), text(value)]);
const akad = number => Buffer.concat([
  Buffer.from("AKAD"), Buffer.alloc(8), text("12345678-1234-1234-1234-123456789abc"), Buffer.from("FIIF"),
  record("FileType", "Gew"), record("VJahr", "2025"), record("Steuernummer", number), record("FileSavedBy", "31.0.1"),
  text("MitElsterVersendetText"), Buffer.from([6, 0]), record("ElsterTransferTime", "-"),
  text("svCrypted"), Buffer.from([12]), length(Buffer.alloc(16, 1)),
]);
const root = realpathSync(mkdtempSync(join(tmpdir(), "qt-position-")));
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const bytes = akad("Initial");
const caseHash = createHash("sha256").update(bytes).digest("hex");
writeFileSync(join(root, "synthetic.Gew2025"), bytes);
writeFileSync(join(root, "backup.Gew2025"), bytes);
writeFileSync(join(root, "older.Gew2025"), akad("Older"));
const title = "SteuerSparErklärung 2025 - " + join(root, "synthetic.Gew2025");
const header = loadProductProfile("2025").pageObjectsCatalog.pages["gew_erfass.allgemeine_angaben_unternehmen"].headingAutomationIdRelative;
const OVERVIEW = "Erlöse Lieferungen/Leistungen", NAME = "Synthetic income", CREATE = "Weitere Position erfassen";
const existing = [{ name: "Einnahmen", net: "1.200,00" }];
const request = { hwnd: 42, expectedCaseRef: "cases:synthetic.Gew2025", expectedCaseHash: caseHash, backupRef: "backups:backup.Gew2025",
  name: NAME, expectedPositions: existing };
const rect = { x: 0, y: 0, w: 1280, h: 800 };
const binding = { pid: 44, hwnd: 42 };
const main = { ...binding, ...rect, title, class: "Qt692QWindowIcon", hung: false, minimized: false, order: 0 };
// The product shows its own tips beside a position page; that window is no interference.
const tips = { ...main, hwnd: 51, x: 900, y: 500, w: 479, h: 333, title: "Steuer-Spar-Tipps", class: "Qt692QWindow", order: 1 };
const question = { ...tips, hwnd: 52, title: "Hinweis", class: "#32770" };

function snapshot(heading, content) {
  const nodes = [];
  function add(type, aid, more = {}) {
    const i = nodes.length;
    nodes.push({ i, p: -1, d: 0, rid: "42.42.4." + (i + 1), aid, name: "", type, x: 300, y: 70 + 30 * i,
      w: 180, h: 22, on: true, val: null, ro: null, selected: null, checked: null, scroll: null, ...more });
    return i;
  }
  add("Group", "main" + header.replace(/\.QLabel$/u, ""));
  add("Text", "main" + header, { p: 0, d: 1, name: heading });
  add("Button", "main.MainToolBar.tb_sichern", { name: "Speichern", on: false });
  content(add);
  return { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: 42, windowRect: rect,
    windowEnabled: true, modalBlocked: false, publicFieldProtocol: 1, exactMatches: {}, nodes,
    stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
      valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
const overview = rows => snapshot(OVERVIEW, add => {
  const guide = add("Group", "main.ClientFrameSSE.GuideViewer");
  rows.forEach((row, index) => {
    const line = { p: guide, d: 1, y: 200 + 40 * index };
    add("Hyperlink", `main.ClientFrameSSE.GuideViewer.edit${index}`, { ...line, name: `»${row.name}« bearbeiten` });
    add("Text", `main.ClientFrameSSE.GuideViewer.net${index}`, { ...line, name: row.net });
    add("Hyperlink", `main.ClientFrameSSE.GuideViewer.delete${index}`, { ...line, name: `»${row.name}« löschen` });
  });
  add("Hyperlink", "main.ClientFrameSSE.GuideViewer.create", { p: guide, d: 1, y: 600, name: CREATE });
});
const FIELD = "main.ClientFrameSSE.DialogUI.AngabenZumUmsatz.Bezeichnung.Text";
const position = (heading, value, { rate = "19", sum = "0,00" } = {}) => snapshot(heading, add => {
  add("Edit", FIELD, { val: value, ro: false });
  add("ComboBox", "main.ClientFrameSSE.DialogUI.UStSatz.AuswahlUStSatz", { val: rate, ro: false });
  add("Edit", "main.ClientFrameSSE.DialogUI.Tabelle.SummeErl.Wert", { val: sum, ro: true });
  add("Edit", "main.ClientFrameSSE.DialogUI.Tabelle.SummeUSt.Wert", { val: "0,00", ro: true });
  add("Button", "main.ClientFrameSSE.Navigation.Back", { name: "Zurück" });
});
const fresh = position("Einnahmen: Eigene Positionen", ""), named = position("Einnahmen: " + NAME, NAME);
const before = overview(existing), after = overview([...existing, { name: NAME, net: "0,00" }]);
const journey = [before, before, fresh, named, after, named];
const clicked = { done: true, outcome: { clicked: true, ready: true, matches: 1, shown: true } };
const absent = { done: true, outcome: { clicked: false, ready: true, matches: 0 } };
const editLink = `»${NAME}« bearbeiten`;

// Each read consumes its own observation, each link ticket its own answer from the page.
async function run(input, observations, { answers = [clicked, clicked], extensions = { webLink: true }, windows = () => [main],
  timeoutMs = 16000, link = { ok: true, mutationAttempted: true } } = {}) {
  const calls = [], writes = [], workers = [];
  const responses = {
    window_context: () => ({ ok: true, unique: true, boundMain: true, title, inputTick: 5, windows: [binding],
      exactLaunchCase: false, windowCaseMatch: true }),
    window_inventory: () => {
      const shown = windows(writes.length);
      return { ok: true, windows: shown, untitledWindows: [], visibleWindowCount: shown.length, productWindowCount: shown.length };
    },
    accessibility_snapshot: () => observations.shift(),
    web_link_result: () => ({ ok: true, webLinkProtocol: 1, ...answers.shift() }),
  };
  const receipts = {
    web_link_activate: args => ({ webLinkProtocol: 1, ticket: 7, text: args.text, ...link }),
    accessibility_action: args => ({ rid: args.rid, aid: args.aid, action: args.action, value: args.value }),
  };
  const client = {
    binding: { ...binding, desktop: "Synthetic" }, extensionsAvailable: extensions,
    async request(op) {
      calls.push(op);
      return { result: responses[op](), durationMs: 1 };
    },
    async requestAcknowledged(op, args) {
      writes.push({ op, text: args.text, action: args.action, value: args.value, aid: args.aid, page: args.expectedPage });
      return { receiptAcknowledged: true, durationMs: 2,
        result: { ok: true, mutationAttempted: true, controllerBound: true, outcomeUnknown: false, ...receipts[op](args) } };
    },
  };
  const execute = createApiExecutor(config, async op => {
    workers.push(op);
    return { ok: false, kind: "synthetic-worker", error: "Left to the worker." };
  }, { qtNativeClient: client });
  const result = parseApiOperationResult("position_create", await execute("position_create", input, timeoutMs));
  return { result, calls, writes, workers };
}

// Create link, name, back, and the new row opened once more as the proof; the tips window comes and goes.
{
  const { result, writes, workers } = await run(request, [...journey], { windows: count => [[main], [main, tips]][count % 2] });
  assert.deepEqual(writes, [
    { op: "web_link_activate", text: CREATE, action: undefined, value: undefined, aid: undefined, page: undefined },
    { op: "accessibility_action", text: undefined, action: "replace-edit-text", value: NAME, aid: FIELD, page: "Einnahmen: Eigene Positionen" },
    { op: "accessibility_action", text: undefined, action: "press", value: undefined, aid: "main.ClientFrameSSE.Navigation.Back",
      page: "Einnahmen: " + NAME },
    { op: "web_link_activate", text: editLink, action: undefined, value: undefined, aid: undefined, page: undefined },
  ]);
  assert.deepEqual(workers, []);
  assert.deepEqual([result.ok, result.backend, result.verified, result.mutationStarted, result.cleanupRequired, result.name, result.page,
    result.physicalInputUsed], [true, "qt", true, true, false, NAME, "Einnahmen: " + NAME, false]);
  assert.deepEqual([result.beforePositions, result.afterPositions], [existing, [...existing, { name: NAME, net: "0,00" }]]);
}

// The first position of an empty overview uses the other caption.
{
  const empty = snapshot(OVERVIEW, add => {
    const guide = add("Group", "main.ClientFrameSSE.GuideViewer");
    add("Text", "main.ClientFrameSSE.GuideViewer.none", { p: guide, d: 1, name: "Sie haben noch keine Angaben erfasst" });
    add("Hyperlink", "main.ClientFrameSSE.GuideViewer.create", { p: guide, d: 1, name: "Position erfassen" });
  });
  const { result, writes } = await run({ ...request, expectedPositions: [] }, [empty, empty, fresh, named, overview([{ name: NAME, net: "0,00" }]),
    named]);
  assert.deepEqual([result.ok, writes[0].text, result.beforePositions], [true, "Position erfassen", []]);
}

// What the worker would refuse or must judge itself is left to it before anything is dispatched.
for (const [input, observations, options] of [
  [{ ...request, expectedPositions: [{ name: "Einnahmen", net: "0,00" }] }, [before, before], {}],
  [{ ...request, expectedPositions: [] }, [before, before], {}],
  [{ ...request, name: "Einnahmen" }, [before, before], {}],
  [{ ...request, name: "Synthetic  income" }, [before, before], {}],
  [{ ...request, name: "Synthetic\u00a0income" }, [before, before], {}],
  [{ ...request, backupRef: "backups:older.Gew2025" }, [before, before], {}],
  [{ ...request, backupRef: "backups:synthetic.Gew2025" }, [before, before], {}],
  [{ ...request, expectedCaseHash: "0".repeat(64) }, [before, before], {}],
  [request, [fresh], {}],
  [request, [before, before], { extensions: { webLink: false } }],
  [request, [before, before], { windows: () => [main, question] }],
  [request, [before, before], { timeoutMs: 1500 }],
]) {
  const { result, writes, workers } = await run(input, observations, options);
  assert.deepEqual([writes, workers, result.kind], [[], ["position_create"], "synthetic-worker"]);
}

// The bridge refused the create link before handing it to the page: nothing was started, the worker decides.
{
  const { writes, workers, result } = await run(request, [before, before],
    { link: { ok: false, code: "interference", mutationAttempted: false } });
  assert.deepEqual([writes.length, workers, result.kind], [1, ["position_create"], "synthetic-worker"]);
}

// A refusal that cannot rule out the click is final and names the possible partial state.
{
  const { workers, result } = await run(request, [before, before],
    { link: { ok: false, code: "RECOVERY_REQUIRED", mutationAttempted: false, outcomeUnknown: true } });
  assert.deepEqual([workers, result.kind, result.mutationStarted, result.cleanupRequired], [[], "position-create-incomplete", true, true]);
}

// A caller that gave up before anything was dispatched gets a final answer without a started mutation.
{
  const result = await tryQtNativePositionCreate({ hwnd: 42, expectedCasePath: join(root, "synthetic.Gew2025"), expectedCaseHash: caseHash,
    backupPath: join(root, "backup.Gew2025"), name: NAME, expectedPositions: existing }, {}, 16000, AbortSignal.abort(),
  loadProductProfile("2025"));
  assert.deepEqual([result.ok, result.kind, result.mutationStarted, result.cleanupRequired], [false, "aborted", false, false]);
}

// The page clicked no create link: nothing was started, and the worker is not asked again.
{
  const { result, writes, workers } = await run(request, [before, before], { answers: [absent] });
  assert.deepEqual([writes.length, workers, result.ok, result.kind, result.mutationStarted, result.cleanupRequired],
    [1, [], false, "position-create-incomplete", false, false]);
}

// After the create link every doubt ends the operation with the partial state named; nothing is repeated.
// Each case waits its bounded time for a page that never comes, so they run side by side.
await Promise.all([
  [[before, before, position("Einnahmen: Eigene Positionen", "", { rate: "7" })], {}, 1, []],
  [[before, before, position("Einnahmen: Eigene Positionen", "", { sum: "5,00" })], {}, 1, []],
  [[before, before, position("Einnahmen: Eigene Positionen", "Einnahmen")], {}, 1, []],
  [[before, before, fresh, fresh], {}, 2, []],
  [[before, before, fresh, named, overview([...existing, { name: NAME, net: "3,00" }])], {}, 3, []],
  [[before, before, fresh, named, after], { answers: [clicked, absent] }, 4, [...existing, { name: NAME, net: "0,00" }]],
  [[before, before, fresh, named, after, position("Einnahmen: Other", "Other")], {}, 4, [...existing, { name: NAME, net: "0,00" }]],
  [[before, before, fresh], { windows: count => [[main], [main, question]][count] }, 1, []],
].map(async ([observations, options, dispatched, afterPositions]) => {
  const transcript = [...observations, ...Array(400).fill(observations.at(-1))];
  const { result, writes, workers } = await run(request, transcript, options);
  assert.deepEqual([writes.length, workers, result.ok, result.kind, result.backend], [dispatched, [], false, "position-create-incomplete", "qt"]);
  assert.deepEqual([result.verified, result.mutationStarted, result.cleanupRequired, result.rollback.attempted, result.afterPositions],
    [false, true, true, false, afterPositions]);
}));

console.log("qt-native-position-create: ok");
