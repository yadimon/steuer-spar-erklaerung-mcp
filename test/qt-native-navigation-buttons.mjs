import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiExecutor } from "../dist/api-executor.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { QtNativeAcknowledgmentError } from "../dist/qt-native-client.js";
import { parseApiOperationResult } from "../dist/result-contract.js";
import { USTVA_SECTIONS } from "../dist/ustva.js";

const root = tmpdir();
const config = { profileId: "2025", caseDir: root, workspaceDir: root, documentsDir: root, resultDir: root, backupsDir: root };
const title = "SteuerSparErklärung 2025 - " + join(root, "synthetic.GewErfass2026");
const pages = loadProductProfile("2025").pageObjectsCatalog.pages;
const master = pages["gew_erfass.allgemeine_angaben_unternehmen"];
const vat = pages["gew_erfass.themenfilter_umsatzsteuer"];
const office = pages["gew_erfass.steuernummer_finanzamt"];
const request = { hwnd: 42, aid: "AngabenUnternehmen.Steuerarten.Button", expectedPageBefore: master.heading,
  expectedPageAfter: vat.heading, waitMs: 1200 };
const officeRequest = { ...request, type: "Button", pattern: "invoke", expectedPageAfter: office.heading,
  aid: ".AngabenUnternehmen.GotosFAundMitwirk.AngabenFA.Button" };
const rect = { x: 0, y: 0, w: 1280, h: 800 };
const binding = { pid: 44, hwnd: 42 };
const hidden = { desktop: "Synthetic" };
const companyPrefix = "main.centralWidget.SearchSplitter.TopLevelHSplitter.RedThreadContent.ClientFrameSSE."
  + "DialogWidget.DialogScrollArea.qt_scrollarea_viewport.DialogUI././.AngabenUnternehmen./";
const target = { aid: companyPrefix + "." + request.aid, name: "Erfassen" };
const officeButton = { aid: companyPrefix + officeRequest.aid, name: "Bearbeiten" };

function snapshot(heading, buttons, { dirty = false, header = master.headingAutomationIdRelative } = {}) {
  const nodes = [];
  function add(type, aid, extra = {}) {
    const i = nodes.length;
    nodes.push({ i, p: -1, d: 0, rid: "42.42.4." + (i + 1), aid, name: "", type, x: 300, y: 70 + 30 * i,
      w: 180, h: 22, on: true, val: null, ro: null, selected: null, checked: null, scroll: null, ...extra });
  }
  add("Group", "main" + master.headingAutomationIdRelative.replace(/\.QLabel$/u, ""));
  add("Text", "main" + header, { p: 0, d: 1, name: heading });
  add("Button", "main.MainToolBar.tb_sichern", { name: "Speichern", on: dirty });
  for (const button of buttons) add("Button", button.aid, button);
  return { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: 42, windowRect: rect,
    windowEnabled: true, modalBlocked: false, publicFieldProtocol: 1, exactMatches: {}, nodes,
    stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
      valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
}
const before = snapshot(master.heading, [target, officeButton]);
const after = snapshot(vat.heading, [], { header: vat.headingAutomationIdRelative });
function ack({ aid, rid, expectedName }) {
  return { receiptAcknowledged: true, durationMs: 2,
    result: { ok: true, mutationAttempted: true, controllerBound: true, action: "press", aid, rid, name: expectedName } };
}

// Each read consumes independent observations. A press never fabricates the next page.
async function run(input, observations, { action = ack, windowTitle = title, desktop = hidden, ticks = [123, 123] } = {}) {
  const calls = [], writes = [], workers = [];
  const responses = {
    window_context: () => ({ ok: true, unique: true, boundMain: true, title: windowTitle, inputTick: ticks.shift(),
      windows: [binding], exactLaunchCase: false, windowCaseMatch: null }),
    window_inventory: () => ({ ok: true, windows: [{ ...binding, ...rect, title: windowTitle, class: "Qt692QWindowIcon",
      hung: false, minimized: false, order: 0 }], untitledWindows: [], visibleWindowCount: 1, productWindowCount: 1 }),
    accessibility_snapshot: () => observations.shift(),
  };
  const client = {
    binding: { ...binding, ...desktop },
    async request(op, args) {
      calls.push({ op, args });
      return { result: responses[op](), durationMs: 1 };
    },
    async requestAcknowledged(op, args) {
      calls.push({ op, args });
      writes.push(args);
      return action(args);
    },
  };
  const execute = createApiExecutor(config, async op => {
    workers.push(op);
    return { ok: false, kind: "synthetic-worker", error: "Unsupported button route." };
  }, { qtNativeClient: client });
  const result = parseApiOperationResult("click", await execute("click", input, 3000));
  return { result, calls, writes, workers };
}

const income = { hwnd: 42, aid: ".BE.Einnahmen.Button", expectedPageBefore: "Übersicht Betriebseinnahmen",
  expectedPageAfter: "Erlöse Lieferungen/Leistungen" };
const incomeButton = { aid: "main" + income.aid, name: "Erfassen" };
const incomePage = snapshot(income.expectedPageBefore, [incomeButton]);
const positions = await run(income, [incomePage, snapshot(income.expectedPageAfter, [])]);
assert.equal(positions.result.verified, true);
assert.deepEqual(positions.workers, []);
assert.equal(positions.writes[0].aid, incomeButton.aid);
assert.deepEqual((await run({ ...income, expectedPageAfter: "Andere Seite" }, [])).writes, []);
const unexpected = await run(income, [incomePage, snapshot("Andere Seite", [])]);
assert.equal(unexpected.result.outcomeUnknown, true);
assert.deepEqual(unexpected.workers, []);

const company = await run(request, [before, after]);
assert.equal(company.result.ok, true, JSON.stringify(company.result));
assert.equal(company.result.backend, "qt");
assert.equal(company.result.verified, true);
assert.equal(company.result.inputDispatched, false);
assert.equal(company.result.physicalInputUsed, false);
assert.equal(company.result.method, "qt-accessible-press");
assert.equal(company.result.pattern, "invoke");
assert.equal(company.result.kandidaten, 1);
assert.equal(company.result.navigiert, true);
assert.equal(company.result.node.aid, target.aid);
assert.equal(company.result.ueberschriftVorher, master.heading);
assert.equal(company.result.ueberschriftNachher, vat.heading);
assert.equal(company.result.ungespeichertVorher, false);
assert.equal(company.result.ungespeichertNachher, false);
assert.deepEqual(company.workers, []);
assert.deepEqual(company.calls.map(c => c.op), ["window_context", "window_inventory", "accessibility_snapshot",
  "accessibility_action", "window_inventory", "accessibility_snapshot", "window_context"]);
assert.equal(company.calls[0].args.fieldContext, true);
assert.equal(company.calls.at(-1).args.fieldContext, true);
assert.deepEqual(company.calls[2].args, { maxNodes: 5000 });
assert.deepEqual(company.calls[5].args, { maxNodes: 5000 });
assert.equal(company.writes[0].action, "press");
assert.equal(company.writes[0].aid, target.aid);
assert.equal(company.writes[0].rid, before.nodes[3].rid);
assert.equal(company.writes[0].expectedName, "Erfassen");
assert.equal(company.writes[0].expectedPage, master.heading);
assert.equal(company.writes[0].expectedWindowTitle, title);
assert.equal(company.writes[0].expectedPid, binding.pid);
assert.equal(company.writes[0].expectedRootHwnd, binding.hwnd);
assert.equal(company.writes[0].expectedInputTick, null);
const delayed = await run(request, [before, before, after]);
assert.equal(delayed.result.ok, true);
assert.equal(delayed.writes.length, 1);
assert.deepEqual(delayed.workers, []);
const taxOffice = await run(officeRequest, [snapshot(master.heading, [officeButton], { dirty: true }),
  snapshot(office.heading, [], { header: office.headingAutomationIdRelative, dirty: true })], { desktop: {} });
assert.equal(taxOffice.result.ok, true, JSON.stringify(taxOffice.result));
assert.equal(taxOffice.writes[0].expectedInputTick, 123);
assert.equal(taxOffice.result.ungespeichertNachher, true);
assert.deepEqual(taxOffice.workers, []);

for (const section of Object.values(USTVA_SECTIONS)) {
  const heading = "Umsatzsteuer-Voranmeldungen 2025";
  const button = { name: "", aid: "main" + section.aid };
  const route = await run({ ...request, aid: section.aid, expectedPageBefore: heading, expectedPageAfter: section.targetPage },
    [snapshot(heading, [button]), snapshot(section.targetPage, [])], { windowTitle: title.replace("GewErfass2026", "Gew2025") });
  assert.equal(route.result.ok, true, JSON.stringify({ section, result: route.result }));
  assert.equal(route.result.ueberschriftNachher, section.targetPage);
  assert.equal(route.writes.length, 1);
  assert.equal(route.writes[0].expectedName, "");
  assert.deepEqual(route.workers, []);
  for (const unsafe of [{ ...button, name: "Löschen" }, { ...button, aid: "main.ELSTER" + section.aid },
    { ...button, aid: "main.Datenübernahme" + section.aid }]) {
    const refused = await run({ ...request, aid: section.aid, expectedPageBefore: heading, expectedPageAfter: section.targetPage },
      [snapshot(heading, [unsafe])], { windowTitle: title.replace("GewErfass2026", "Gew2025") });
    assert.equal(refused.result.kind, "blocked");
    assert.deepEqual(refused.writes, []);
    assert.deepEqual(refused.workers, []);
  }
}

for (const tree of [
  snapshot("Andere Seite", [target]), snapshot(master.heading, [target], { header: ".Other.QLabel" }),
  snapshot(master.heading, [target, target]), snapshot(master.heading, []),
  ...[{ on: false }, { w: 0 }, { name: "ELSTER übermitteln" }, { name: "Weiter" }, { type: "MenuItem" },
    { aid: "main.OtherAngabenUnternehmen.Steuerarten.Button" }].map(change => snapshot(master.heading, [{ ...target, ...change }])),
  { ...before, modalBlocked: true }, { ...before, stats: { ...before.stats, truncated: true } },
]) {
  const blocked = await run(request, [tree]);
  assert.equal(blocked.result.ok, false);
  assert.deepEqual(blocked.writes, []);
  assert.deepEqual(blocked.workers, []);
}
const wrongProduct = await run(request, [before, after], { windowTitle: title.replace("GewErfass2026", "Gew2025") });
assert.equal(wrongProduct.result.ok, false);
assert.deepEqual(wrongProduct.writes, []);

for (const input of [
  { aid: request.aid, expectedPageBefore: master.heading }, { aid: request.aid, expectedPageAfter: vat.heading },
  { ...request, expectedPageBefore: office.heading }, { ...request, expectedPageAfter: office.heading },
  { ...request, name: "Erfassen" }, { ...request, rid: before.nodes[3].rid }, { ...request, contains: true },
  { ...request, aid: "Steuerarten.Button" }, { ...request, aid: "Unbekannt.Button" },
  { ...request, aid: "Menu.File" }, { ...request, aid: ".ELSTER.Absenden.Button" },
  { ...request, pattern: "expand" }, { ...request, type: "MenuItem" }, { name: "Erfassen" },
]) {
  const unsupported = await run(input, [before, after]);
  assert.equal(unsupported.result.ok, false);
  assert.deepEqual(unsupported.writes, []);
  assert.deepEqual(unsupported.workers, ["click"]);
}

// "Zurück" follows the session's page history. Both headings bind it; any document type may use it.
const back = { aid: "main.ClientFrameSSE.NaviButtons.btn_zurueck", name: "Zurück" };
const backRequest = { hwnd: 42, name: "Zurück", expectedPageBefore: vat.heading, expectedPageAfter: master.heading, waitMs: 1200 };
const onVat = (...buttons) => snapshot(vat.heading, buttons, { header: vat.headingAutomationIdRelative });
for (const windowTitle of [title, title.replace("synthetic.GewErfass2026", "synthetic.ESt2025")]) {
  const returned = await run(backRequest, [onVat(back), snapshot(master.heading, [])], { windowTitle });
  assert.equal(returned.result.ok, true, JSON.stringify(returned.result));
  assert.equal(returned.result.ueberschriftNachher, master.heading);
  assert.deepEqual(returned.writes.map(w => [w.action, w.aid, w.expectedName, w.expectedPage]), [["press", back.aid, "Zurück", vat.heading]]);
  assert.deepEqual(returned.workers, []);
}
for (const [input, tree] of [[backRequest, onVat(back, { ...back, aid: "main.Other.btn_zurueck" })], [backRequest, onVat()],
  [backRequest, onVat({ ...back, on: false })], [{ ...backRequest, expectedPageAfter: vat.heading }, onVat(back)],
  [{ ...backRequest, aid: back.aid }, onVat(back)], [{ ...backRequest, name: "Weiter" }, onVat(back)]]) {
  const declined = await run(input, [tree, snapshot(master.heading, [])]);
  assert.deepEqual(declined.writes, []);
  assert.deepEqual(declined.workers, ["click"]);
}
const elsewhere = await run(backRequest, [onVat(back), snapshot("Andere Zielseite", [])]);
assert.equal(elsewhere.result.kind, "postcondition-failed");
assert.equal(elsewhere.result.outcomeUnknown, true);
assert.equal(elsewhere.writes.length, 1);
assert.deepEqual(elsewhere.workers, []);

const refused = await run(request, [before], { action: () => ({ durationMs: 1, receiptAcknowledged: false,
  result: { ok: false, code: "stale", mutationAttempted: false, outcomeUnknown: false } }) });
assert.equal(refused.result.kind, "stale");
assert.equal(refused.writes.length, 1);
assert.equal(refused.result.mutationStarted, false);
assert.deepEqual(refused.workers, []);
for (const failed of [
  await run(request, [before], { action(args) { throw new QtNativeAcknowledgmentError("Lost", "native-mutation-receipt", ack(args).result); } }),
  await run(request, [before], { action: args => ack({ ...args, rid: "42.99" }) }),
  await run(request, [before, { ...after, modalBlocked: true }]),
  await run(request, [before, snapshot(vat.heading, [], { dirty: true })]),
  await run(request, [before, snapshot("Andere Zielseite", [])]),
  await run(request, [before, snapshot(vat.heading, [], { header: ".Other.QLabel" })]),
  await run(request, [before, after], { desktop: {}, ticks: [123, 124] }),
]) {
  assert.equal(failed.result.ok, false);
  assert.equal(failed.result.outcomeUnknown, true);
  assert.equal(failed.result.retryable, false);
  assert.equal(failed.result.reconciliationRequired, true);
  assert.equal(failed.writes.length, 1);
  assert.deepEqual(failed.workers, []);
}

// The case wizard has no file in its window title. Its mode choice stays on the page and is proven by "Weiter".
{
  const wizardTitle = "Gewinn-Erfassung/Umsatz-/Gewerbesteuer 2026: SteuerSparErklärung für das Steuerjahr 2025 [31.32] - Gewinn-Erfassung";
  const CHOICE = "Beginn der Datenbearbeitung";
  const footer = "main.centralWidget.ClientFrameSSE.ClientFooterSSE.HoverButton";
  const mode = { name: "Navigator-Modus", aid: "main.DialogUI./.lgRF.grpNavAuswahl.grpNavigatormodus.btnNavigatormodusEinURVor" };
  const next = { name: "Weiter", aid: footer }, back = { name: "Zurück", aid: footer };
  const choicePage = () => snapshot(CHOICE, [mode, back, next]);
  const choose = { hwnd: 42, aid: "btnNavigatormodusEinURVor", expectedPageBefore: CHOICE, waitMs: 100 };
  const advance = { hwnd: 42, name: "Weiter", expectedPageBefore: CHOICE, expectedPageAfter: master.heading, waitMs: 1200 };

  const chosen = await run(choose, [choicePage(), choicePage(), choicePage(), choicePage(), choicePage(), choicePage()],
    { windowTitle: wizardTitle });
  assert.equal(chosen.result.ok, true, JSON.stringify(chosen.result));
  assert.deepEqual([chosen.result.backend, chosen.result.method, chosen.result.verified, chosen.result.navigiert,
    chosen.result.ueberschriftNachher, chosen.result.clicked], ["qt", "qt-accessible-press", null, false, CHOICE, "Navigator-Modus"]);
  assert.deepEqual([chosen.writes.length, chosen.writes[0].aid, chosen.writes[0].expectedName, chosen.writes[0].expectedPage],
    [1, mode.aid, "Navigator-Modus", CHOICE]);
  assert.deepEqual(chosen.workers, []);

  const advanced = await run(advance, [choicePage(), snapshot(master.heading, [back, next])], { windowTitle: wizardTitle });
  assert.equal(advanced.result.ok, true, JSON.stringify(advanced.result));
  assert.deepEqual([advanced.result.verified, advanced.result.navigiert, advanced.result.ueberschriftNachher, advanced.result.clicked],
    [true, true, master.heading, "Weiter"]);
  assert.deepEqual([advanced.writes.length, advanced.writes[0].aid, advanced.writes[0].expectedName], [1, next.aid, "Weiter"]);
  assert.deepEqual(advanced.workers, []);

  // Outside the wizard's own page pair neither control has a Qt route: the worker decides before any press.
  for (const input of [
    { ...choose, expectedPageBefore: master.heading },
    { ...choose, expectedPageAfter: master.heading },
    { ...choose, aid: "btnNavigatormodusAndere" },
    { ...advance, expectedPageAfter: vat.heading },
    { ...advance, expectedPageBefore: master.heading, expectedPageAfter: vat.heading },
  ]) {
    const declined = await run(input, [choicePage(), choicePage()], { windowTitle: wizardTitle });
    assert.deepEqual([declined.writes.length, declined.workers, declined.result.kind], [0, ["click"], "synthetic-worker"], JSON.stringify(input));
  }
  // Two visible "Weiter" buttons are the worker's to resolve.
  const repeated = await run(advance, [snapshot(CHOICE, [mode, next, { ...next, aid: footer + "2" }])], { windowTitle: wizardTitle });
  assert.deepEqual([repeated.writes.length, repeated.workers], [0, ["click"]]);
  // A page that does not change after "Weiter" is a blocked navigation, never a success.
  const stuck = await run({ ...advance, waitMs: 100 }, Array.from({ length: 12 }, choicePage), { windowTitle: wizardTitle });
  assert.deepEqual([stuck.result.ok, stuck.result.kind, stuck.writes.length, stuck.workers], [false, "navigation-blocked", 1, []]);
  // A mode choice that leaves its page is not what was asked for.
  const left = await run(choose, [choicePage(), snapshot(master.heading, [back, next])], { windowTitle: wizardTitle });
  assert.deepEqual([left.result.ok, left.result.kind, left.writes.length, left.workers], [false, "postcondition-failed", 1, []]);
}

process.stdout.write("Qt navigation buttons verified with exact routes, independent readbacks and terminal dispatch failures.\n");
