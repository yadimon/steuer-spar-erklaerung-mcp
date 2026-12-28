import assert from "node:assert/strict";
import "./qt-native-auxiliary.mjs";
import "./qt-native-checker-reset.mjs";
import "./qt-native-warning.mjs";
import "./qt-native-menus.mjs";
import "./qt-native-diagnostics.mjs";
import "./qt-native-collect.mjs";
import "./native-product.mjs";
import "./native-close.mjs";
import "./qt-native-scroll.mjs";
import "./qt-native-navigation-catalog.mjs";
import "./qt-native-validation.mjs";
import "./qt-native-form-state.mjs";
import "./qt-native-accessibility-probe.mjs";
import "./qt-native-public-fields.mjs";
import "./qt-native-navigation-buttons.mjs";
import "./qt-native-guide-link.mjs";
import "./qt-native-position-create.mjs";
import "./qt-native-case-model.mjs";
import "./qt-native-case-goto.mjs";
import "./qt-native-case-insight.mjs";
import { createHash } from "node:crypto";
import { loadProductProfile } from "../dist/product-profiles.js";
import { executeQtNativeUiState } from "../dist/qt-native-ui-state.js";
import { tryQtNativeCheckerRun } from "../dist/qt-native-checker-run.js";
import {
  executeQtNativeCheck, executeQtNativeCheckerClose, executeQtNativeMenu, executeQtNativeReadFull, executeQtNativeResultDetails,
  executeQtNativeScrollPage,
} from "../dist/qt-native-extra.js";

// Other modules run synchronous fixtures between top-level awaits. Finish
// them before measuring the note window's real polling deadlines.
await import("./qt-native-case-note.mjs");

const profile = loadProductProfile("2025");
const main = { hwnd: 42, pid: 99, title: "SteuerSparErklärung 2025", class: "Qt692QWindowIcon",
  order: 0, x: 0, y: 0, w: 1000, h: 700, minimized: false, hung: false };
const tool = { ...main, hwnd: 84, order: 1, title: profile.pageObjectsCatalog.windows.resultComparison.title, w: 600, h: 400 };
const inventory = (...windows) => ["window_inventory", {}, {
  windows, visibleWindowCount: windows.length, productWindowCount: windows.length, untitledWindows: [],
}];
const bound = { expectedRootHwnd: 42, expectedPid: 99 };

// Every request and every mutation acknowledgment has exactly one expected place in the transcript.
async function execute(handler, args, transcript, extensionsAvailable = {}) {
  const calls = [];
  const send = acknowledged => async (operation, params, timeout) => {
    const [, , result] = transcript[calls.length];
    calls.push([operation, params, acknowledged]);
    assert.ok(timeout > 0 && timeout <= 5000);
    return { result: { ok: true, controllerBound: true, mutationAttempted: acknowledged, ...result },
      durationMs: 1, receiptAcknowledged: acknowledged };
  };
  const client = { binding: { hwnd: 42, pid: 99 }, extensionsAvailable, request: send(false), requestAcknowledged: send(true) };
  const result = await handler(client, args, 5000, undefined, profile);
  assert.deepEqual(calls, transcript.map(([operation, params, , acknowledged = false]) => [operation, params, acknowledged]));
  assert.equal(result.backend, "qt");
  return result;
}

const node = (i, type, name, extra = {}) => ({ i, type, name, aid: "window.item", rid: "42." + (100 + i), p: -1, d: 0,
  x: 300, y: 40, w: 100, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
const snapshot = (nodes, extra = {}, params = {}) => ["accessibility_snapshot", { maxNodes: 5000, ...params }, {
  hwnd: 42, windowEnabled: true, modalBlocked: false, scope: "qt-accessibility-content", root: { aid: "window", name: "" },
  nodes, windowRect: { x: 0, y: 0, w: 1000, h: 700 }, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
    valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 }, ...extra,
}];

const page = [
  node(0, "Group", "", { aid: "window.ClientFrameSSE.ClientHeader" }), node(1, "Text", "Seite", { p: 0, d: 1 }),
  node(2, "TreeItem", "Angabe fehlt", { x: 850 }), node(3, "TreeItem", "Angabe fehlt", { x: 850 }),
  node(4, "TreeItem", "Kinder !", { x: 100 }), node(5, "TreeItem", "Prüfer", { x: 850 }),
  node(6, "ComboBox", "", { val: " ", aid: "window.Anrede" }), node(7, "Text", "15,00 €", { y: 560, x: 850 }),
  node(8, "Text", "10,00 €", { y: 560, x: 760 }), node(9, "TreeItem", "x".repeat(120), { x: 850 }),
];
const checked = await execute(executeQtNativeCheck, { hwnd: 42 }, [inventory(main), snapshot(page)]);
assert.equal(checked.ok, true);
assert.equal(checked.seite, "Seite");
assert.deepEqual(checked.leerePflichtfelder, ["Anrede"]);
assert.deepEqual(checked.prueferMeldungen, ["Angabe fehlt"]);
assert.deepEqual(checked.baumFehler, ["Kinder !"]);
assert.equal(checked.ergebnisAnzeige, "15,00 €");
assert.equal(checked.beanstandungsfrei, false);
assert.equal(checked.steuerpruefer.aktiv, false);
assert.equal((await execute(executeQtNativeCheck, {}, [inventory(main), snapshot(page.slice(0, 2))])).beanstandungsfrei, true);
assert.equal((await execute(executeQtNativeCheck, {}, [inventory(main), snapshot(page, { modalBlocked: true })])).kind, "dialog-open");
assert.equal((await execute(executeQtNativeCheck, { hwnd: 84 }, [])).kind, "stale-window");

const menuBar = snapshot([
  node(0, "MenuBar", ""), node(1, "MenuItem", "Bearbeiten", { p: 0, d: 1, x: 150 }),
  node(2, "MenuItem", "Kopieren", { p: 1, d: 2 }), node(3, "MenuItem", "Datei", { p: 0, d: 1, x: 10 }),
  node(4, "MenuItem", "", { p: 0, d: 1 }), node(5, "MenuItem", "Frei"),
  node(6, "Window", "Nebenfenster"), node(7, "MenuBar", "", { p: 6, d: 1 }), node(8, "MenuItem", "Fremd", { p: 7, d: 2 }),
]);
const menu = await execute(executeQtNativeMenu, { alle: false }, [inventory(main), menuBar]);
assert.equal(menu.ok, true);
assert.deepEqual(menu.menues, ["Datei", "Bearbeiten"]);
assert.equal(menu.hinweis, "Mit name='Datei' oeffnen und die Eintraege lesen.");
const barContext = ["window_context", { fieldContext: true, expectedCasePath: undefined },
  { boundMain: true, unique: true, windows: [main], title: main.title, inputTick: 21, exactLaunchCase: false, windowCaseMatch: null }];
const barState = patch => ["menu_state", { ...bound, expectedWindowTitle: main.title, expectedInputTick: 21 },
  { menuProtocol: 1, foregroundReady: false, popupHwnd: 0, popupCount: 0, activeRid: "",
    menus: ["Bearbeiten", "Datei"].map((name, i) => ({ name, on: true, rid: "42.42.4." + (i + 1),
      x: 150 - i * 120, barId: 1, actionId: i + 2, menuId: i + 4 })), ...patch }];
const directBar = patch => execute(executeQtNativeMenu, {}, [inventory(main), barContext, barState(patch)], { menuTrigger: true });
assert.deepEqual((await directBar({})).menues, menu.menues);
assert.equal((await directBar({ menuProtocol: 0 })).kind, "native-contract");
assert.equal((await directBar({ outcomeUnknown: true })).outcomeUnknown, true);
assert.equal((await execute(executeQtNativeMenu, { name: "Datei" }, [])).kind, "bad-args");
assert.equal((await execute(executeQtNativeMenu, { alle: true }, [])).kind, "bad-args");

const save = node(0, "Button", "Speichern", { aid: "window.MainToolBar.tb_sichern", on: false });
const toolbarSave = node(2, save.type, save.name, { aid: save.aid, on: false });
const closedPage = [...page.slice(0, 2), toolbarSave];
const noOp = await execute(executeQtNativeCheckerClose, {}, [inventory(main), snapshot(closedPage)]);
assert.equal(noOp.alreadyClosed, true);
assert.equal(noOp.closed, false);
assert.equal(noOp.heading, "Seite");
assert.equal(noOp.ungespeichert, false);
const bar = "window.PrueferWidgetSSE";
const title = node(6, "Group", "", { aid: bar + ".FrameTitle", p: 3, d: 1 });
const close = node(7, "Button", "", { aid: title.aid + ".QToolButton", p: 6, d: 2 });
const openPage = [...closedPage, node(3, "Group", "", { aid: bar }),
  node(4, "Tree", "", { aid: bar + ".SteuerPruefer", p: 3, d: 1 }),
  node(5, "Button", "Steuererklärung abschließen", { aid: bar + ".Finish", p: 3, d: 1 }), title, close];
const readBar = nodes => [inventory(main), snapshot(nodes)];
const tryClose = nodes => execute(executeQtNativeCheckerClose, {}, readBar(nodes));
assert.equal((await tryClose(openPage.slice(0, -1))).kind, "ambiguous");
assert.equal((await tryClose([...openPage, node(8, "Button", "", { p: 6, d: 2 })])).kind, "ambiguous");
assert.equal((await tryClose([...openPage, node(8, "Tree", "", { aid: bar + ".SteuerPruefer" })])).kind, "ambiguous");
assert.equal((await tryClose([...openPage, node(8, "Group", "", { aid: title.aid })])).kind, "ambiguous");
assert.equal((await tryClose(openPage.with(7, { ...close, aid: bar + ".Finish" }))).kind, "ambiguous");
assert.equal((await tryClose(openPage.with(7, { ...close, aid: "" }))).kind, "ambiguous");
assert.equal((await tryClose(openPage.with(7, { ...close, on: false }))).kind, "ambiguous");
assert.equal((await tryClose(openPage.with(7, { ...close, name: "Steuererklärung abschließen" }))).kind, "ambiguous");
assert.equal((await tryClose(openPage.with(2, { ...toolbarSave, aid: "" }))).kind, "precondition-failed");
const context = ["window_context", { fieldContext: true, expectedCasePath: undefined }, {
  boundMain: true, unique: true, windows: [main], title: main.title, inputTick: 23, exactLaunchCase: false, windowCaseMatch: null,
}];
const closeRequest = ["accessibility_action", { ...bound, expectedWindowTitle: main.title, expectedPage: "Seite", expectedInputTick: 23,
  action: "press", rid: close.rid, aid: close.aid, expectedName: "" }, { action: "press", rid: close.rid, aid: close.aid, name: "" }, true];
const dispatch = [...readBar(openPage), context, closeRequest];
const closed = await execute(executeQtNativeCheckerClose, {}, [...dispatch, snapshot(openPage), snapshot(closedPage), inventory(main)]);
assert.equal(closed.closed, true);
assert.equal(closed.verified, true);
assert.equal(closed.alreadyClosed, false);
assert.equal(closed.dirtyAfter, false);
assert.equal(closed.headingAfter, "Seite");
const dirty = await execute(executeQtNativeCheckerClose, {}, [...dispatch,
  snapshot(closedPage.with(2, { ...toolbarSave, on: true })), inventory(main)]);
assert.equal(dirty.kind, "postcondition-failed");
assert.equal(dirty.dirtyBefore, false);
assert.equal(dirty.dirtyAfter, true);
assert.equal(dirty.retryable, false);
const wrongPage = await execute(executeQtNativeCheckerClose, {}, [...dispatch,
  snapshot(closedPage.with(1, { ...closedPage[1], name: "Andere Seite" })), inventory(main)]);
assert.equal(wrongPage.kind, "postcondition-failed");
assert.equal(wrongPage.headingBefore, "Seite");
assert.equal(wrongPage.headingAfter, "Andere Seite");
assert.equal(wrongPage.retryable, false);
const wrongPress = await execute(executeQtNativeCheckerClose, {}, [...readBar(openPage), context,
  [closeRequest[0], closeRequest[1], { ...closeRequest[2], rid: "42.111" }, true]]);
assert.equal(wrongPress.kind, "native-contract");
assert.equal(wrongPress.outcomeUnknown, true);
assert.equal(wrongPress.mutationStarted, true);

// Only the documented business toolbar is eligible. A different case is routed before any attempted action.
const runChecker = (client, args, timeout, signal, product) =>
  tryQtNativeCheckerRun(args, { qtNativeClient: client }, timeout, signal, product);
const business = { ...main, title: "Test - C:\\synthetic\\sample.Gew2025" };
const caseContext = entry => [context[0], context[1], { ...context[2], windows: [entry], title: entry.title }];
const routed = [];
const otherClient = { binding: { hwnd: 42, pid: 99 }, request: async operation => {
  routed.push(operation);
  return { result: { ok: true, ...context[2], title: "Test - C:\\synthetic\\sample.ESt2025" }, durationMs: 1 };
} };
assert.equal(await runChecker(otherClient, {}, 5000, undefined, profile), undefined);
assert.deepEqual(routed, ["window_context"]);
const runPage = [...closedPage, node(3, "ToolBar", "", { aid: "window.MainToolBar" }),
  node(4, "CheckBox", "Prüfer", { aid: "window.MainToolBar.tb_pruefer", p: 3, d: 1, checked: false })];
const protocol = { checkerStartProtocol: 1 };
const businessRead = [caseContext(business), inventory(business)];
const tryStart = nodes => execute(runChecker, {}, [...businessRead, snapshot(nodes, protocol)]);
const wrongYear = { ...business, title: "Test - C:\\synthetic\\sample.Gew2026" };
assert.equal((await execute(runChecker, {}, [caseContext(wrongYear)])).kind, "case-unbound");
const recovered = { ...business, title: "(Wiederhergestellt) " + business.title };
assert.equal((await execute(runChecker, {}, [caseContext(recovered)])).kind, "recovered-case");
assert.equal((await execute(runChecker, {}, [caseContext(business), inventory(main)])).kind, "stale-window");
assert.equal((await execute(runChecker, {}, [...businessRead, snapshot(runPage)])).kind, "unsupported");
const command = runPage[4];
assert.equal((await tryStart(runPage.with(4, { ...command, checked: true }))).kind, "precondition-failed");
assert.equal((await tryStart(runPage.with(4, { ...command, checked: null }))).kind, "precondition-failed");
assert.equal((await tryStart(runPage.with(4, { ...command, name: "Daten übermitteln" }))).kind, "precondition-failed");
assert.equal((await tryStart(runPage.with(4, { ...command, aid: "other.MainToolBar.tb_pruefer" }))).kind, "precondition-failed");
assert.equal((await tryStart(runPage.with(4, { ...command, p: 0 }))).kind, "precondition-failed");
assert.equal((await tryStart([...runPage, { ...command, i: 5, rid: "42.105" }])).kind, "precondition-failed");
const commandRequest = { ...bound, expectedWindowTitle: business.title, expectedPage: "Seite", expectedInputTick: 23,
  action: "press", rid: command.rid, aid: command.aid, expectedName: command.name, expectedChecked: false };
const commandReceipt = { action: "press", rid: command.rid, aid: command.aid, name: command.name, checkerWasOff: true };
const activated = [...runPage.with(4, { ...command, checked: true }), node(5, "Tree", "", { aid: bar + ".SteuerPruefer" }),
  node(6, "TreeItem", "1 Tipp oder Zusatzinformation", { p: 5, d: 1 }),
  node(7, "TreeItem", "Beispiel", { p: 5, d: 1, y: 80 })];
const commandStart = [...businessRead, snapshot(runPage, protocol)];
const startWith = (...trees) => execute(runChecker, { hwnd: 42 }, [...commandStart,
  ["accessibility_action", commandRequest, commandReceipt, true], ...trees.map(tree => snapshot(tree, protocol)), inventory(business)]);
const activatedResult = await startWith(activated, activated);
assert.equal(activatedResult.gestartet, true);
assert.equal(activatedResult.konsistent, true);
assert.equal(activatedResult.gesamt, 1);
assert.equal(activatedResult.tippsZusatzinfos[0].text, "Beispiel");
assert.equal(activatedResult.ungespeichertEingefuehrt, false);
const transitional = activated.with(7, { ...activated[7], name: "Vorläufig" });
assert.equal((await startWith(activated, transitional, activated)).tippsZusatzinfos[0].text, "Beispiel");
assert.equal((await startWith(activated.slice(0, 7), activated)).gesamt, 1);
const emptyTree = activated.slice(0, 6);
const startedAt = performance.now();
assert.equal((await startWith(emptyTree, emptyTree)).gesamt, 0);
assert.ok(performance.now() - startedAt >= 700);
const switched = activated.with(4, command);
assert.equal((await startWith(activated, switched)).outcomeUnknown, true);
const nextYear = { ...business, title: "Test - C:\\synthetic\\sample.GewErfass2026" };
const activeResult = await execute(runChecker, {}, [caseContext(nextYear), inventory(nextYear), snapshot(activated, protocol)]);
assert.equal(activeResult.gestartet, false);
assert.equal(activeResult.bereitsAktiv, true);
assert.equal(activeResult.gesamt, 1);
const emptyResult = await tryStart(activated.slice(0, 6));
assert.equal(emptyResult.bereitsAktiv, true);
assert.equal(emptyResult.gesamt, 0);
assert.equal(emptyResult.konsistent, true);
const noOffProof = await execute(runChecker, {}, [...businessRead, snapshot(runPage.with(4, { ...command, name: "" }), protocol),
  ["accessibility_action", { ...commandRequest, expectedName: "" }, { ...commandReceipt, name: "", checkerWasOff: false }, true]]);
assert.equal(noOffProof.kind, "native-contract");
assert.equal(noOffProof.outcomeUnknown, true);
assert.equal(noOffProof.reconciliationRequired, true);
assert.equal(noOffProof.retryable, false);

const button = node(1, "Button", "Mehr Details", { aid: "window.TaxResultsWidgetSSE.hoverBtnMehrDetails" });
const ready = snapshot([save, button]);
const press = ["accessibility_action", { expectedRootHwnd: 42, action: "press", rid: button.rid, aid: button.aid, expectedName: button.name },
  { action: "press", rid: button.rid, aid: button.aid, name: button.name }, true];
const headers = ["Beobachteter Wert", "Aktuell", "Festgehalten", "Differenz"];
const displayed = ["Abgabe", "12,00", "10,00", "2,00"];
const gridNodes = [
  node(0, "Table", "", { aid: "werte.obj_Wertetabelle" }),
  ...headers.map((name, i) => node(i + 1, "Header", name, { p: 0, d: 1, x: 100 + i * 120 })),
  ...displayed.map((name, i) => node(i + 5, "DataItem", name, { p: 0, d: 1, x: 100 + i * 120, y: 70 })),
];
const grid = { tableAid: gridNodes[0].aid, tableRid: gridNodes[0].rid, rowCount: 2, columnCount: 5, complete: true, canFetchMore: false,
  incompleteReason: null, headers: ["Intern", ...headers], hiddenColumns: [0], hiddenRows: [],
  rows: [
    { row: 0, rids: ["42.501", ...gridNodes.slice(5).map(cell => cell.rid)], names: ["Intern", ...displayed] },
    { row: 1, rids: ["42.502", "42.503", "42.504", "42.505", "42.506"], names: ["Intern", "Betrag", "4", "3", "1"] },
  ] };
const values = (proof = grid) => snapshot(gridNodes, { hwnd: tool.hwnd, tableProof: proof },
  { toolTitle: tool.title, tableProof: { aidSuffix: "obj_Wertetabelle" } });
const open = [inventory(main), ready, press, inventory(main, tool), values()];
const details = await execute(executeQtNativeResultDetails, {}, [...open, ready]);
assert.equal(details.ok, true);
assert.equal(details.vollstaendig, true);
assert.equal(details.geoeffnet, true);
assert.equal(details.anzahl, 2);
assert.equal(details.vergleichsInvariantGeprueft, 2);
assert.deepEqual(details.zeilen[1], { beobachteterWert: "Betrag", aktuell: "4", festgehalten: "3", differenz: "1" });
assert.equal(details.fingerprint, createHash("sha256").update(JSON.stringify(details.zeilen)).digest("hex").toUpperCase());
const passive = { openIfNeeded: false };
assert.equal((await execute(executeQtNativeResultDetails, passive, [inventory(main)])).kind, "precondition-failed");
const readOnly = await execute(executeQtNativeResultDetails, passive, [inventory(main, tool), ready, values()]);
assert.equal(readOnly.geoeffnet, false);
assert.equal(readOnly.fingerprint, details.fingerprint);
const fullState = await execute(executeQtNativeUiState, {}, [inventory(main, tool), ready, values()]);
assert.equal(fullState.ergebnis.fingerprint, details.fingerprint);
assert.deepEqual(fullState.ergebnis.zeilen, details.zeilen);
assert.equal((await execute(executeQtNativeResultDetails, passive, [inventory(main, tool), ready, values(null)])).vollstaendig, false);
const mismatch = { ...grid, rows: [{ ...grid.rows[0], names: ["Intern", "Abgabe", "13,00", "10,00", "2,00"] }, grid.rows[1]] };
assert.equal((await execute(executeQtNativeResultDetails, passive, [inventory(main, tool), ready, values(mismatch)])).kind, "native-incomplete");
const changed = await execute(executeQtNativeResultDetails, {}, [...open, snapshot([{ ...save, on: true }, button])]);
assert.equal(changed.kind, "postcondition-failed");
assert.equal(changed.outcomeUnknown, true);
assert.equal(changed.retryable, false);

const contentAid = "window" + profile.pageObjectsCatalog.windows.main.contentAutomationId;
const areaAid = contentAid + ".DialogWidget.DialogScrollArea";
const form = (value, title = "Seite") => snapshot([
  node(0, "Group", "", { aid: contentAid, w: 480 }), node(1, "Group", "", { aid: areaAid, p: 0, d: 1 }),
  node(2, "Group", "", { aid: areaAid + ".qt_scrollarea_viewport", p: 1, d: 2, y: 80 }),
  node(3, "Group", "", { aid: areaAid + ".qt_scrollarea_viewport.DialogUI", p: 2, d: 3, y: 80 - value }),
  node(4, "Group", "", { aid: contentAid + ".ClientHeader", p: 0, d: 1 }),
  node(5, "Text", title, { p: 4, d: 2 }), node(6, "Text", "Wert", { p: 3, d: 4, y: 140 - value }),
  node(7, "Edit", "", { p: 3, d: 4, x: 440, y: 140 - value, val: String(value) }),
  node(8, "Text", "Fremder Text", { y: 250 }),
]);
const state = (value, maximum = 500) => ({ rootAid: "window", contentRid: "42.100", areaRid: "42.101", viewRid: "42.102",
  bodyRid: "42.103", barRid: "42.104", content: [0, 0, 500, 300], area: [0, 60, 500, 200], view: [0, 60, 480, 200],
  bar: [480, 60, 20, 200], bodyX: 0, bodyWidth: 480, bodyHeight: 200 + maximum, maximum, value, bodyY: 0 - value });
const range = (value, maximum) => ["page_scroll_state", bound, { state: state(value, maximum) }];
const move = (from, target) => ["page_scroll", { ...bound, before: state(from), target }, { state: state(target) }, true];
const guide = snapshot([
  node(0, "Group", "", { aid: contentAid, w: 480 }), node(1, "Group", "", { aid: contentAid + ".ClientHeader", p: 0, d: 1 }),
  node(2, "Text", "Einführung", { p: 1, d: 2 }), node(3, "Group", "", { aid: contentAid + ".GuideViewer", p: 0, d: 1 }),
  node(4, "Document", "", { p: 3, d: 2, w: 0, h: 0 }),
]);
const intro = await execute(executeQtNativeReadFull, {}, [inventory(main), guide]);
assert.deepEqual(intro.zeilen, ["Einführung"]);
assert.match(intro.hinweis, /nicht vollständig/u);
assert.equal((await execute(executeQtNativeScrollPage, {}, [inventory(main), guide])).scrollbar, false);
assert.equal((await execute(executeQtNativeScrollPage, { mode: "amount" }, [inventory(main), guide])).kind, "no-scroll-pattern");
const start = [inventory(main), form(0), range(0)];
const wrongHost = { ...state(0), areaRid: "42.42.4.-101" };
assert.equal((await execute(executeQtNativeScrollPage, { mode: "amount" },
  [inventory(main), form(0), ["page_scroll_state", bound, { state: wrongHost }]])).kind, "incomplete");
const readPage = await execute(executeQtNativeReadFull, {}, [
  ...start, form(0), range(0),
  ...[100, 200, 300, 400, 500].flatMap(target => [move(target - 100, target), form(target), range(target)]),
  move(500, 0), range(0),
]);
assert.equal(readPage.ok, true);
assert.equal(readPage.stufen, 5);
assert.deepEqual(readPage.zeilen, ["Seite", ...[0, 100, 200, 300, 400, 500].map(value => "Wert  ::  " + value)]);
const short = await execute(executeQtNativeReadFull, {}, [inventory(main), form(0), range(0, 0), form(0), range(0, 0)]);
assert.equal(short.gerollt, false);
assert.equal(short.stufen, 0);
assert.deepEqual(short.zeilen, ["Seite", "Wert  ::  0"]);
assert.equal((await execute(executeQtNativeReadFull, {}, [inventory(main), form(0), range(0, 1100)])).kind, "incomplete");
const drift = await execute(executeQtNativeReadFull, {}, [...start, form(0), range(0), move(0, 100), form(100, "Andere Seite")]);
assert.equal(drift.kind, "incomplete");
assert.equal(drift.outcomeUnknown, true);
assert.equal(drift.zeilen, undefined);
const info = await execute(executeQtNativeScrollPage, {}, start);
assert.equal(info.position, 0);
assert.equal(info.sichtbarerAnteil, 20000 / 700);
const percent = await execute(executeQtNativeScrollPage, { mode: "percent", vPercent: 51.1 }, [...start, move(0, 256), range(256)]);
assert.equal(percent.nachher, 51.2);
assert.equal(percent.bewegt, true);
const up = await execute(executeQtNativeScrollPage, { mode: "amount", direction: "up" },
  [inventory(main), form(300), range(300), move(300, 100), range(100)]);
assert.equal(up.vorher, 60);
assert.equal(up.nachher, 20);
assert.equal((await execute(executeQtNativeScrollPage, { mode: "amount", direction: "up" }, [...start, range(0)])).bewegt, false);
const moved = await execute(executeQtNativeScrollPage, { mode: "percent" }, [...start, move(0, 500), range(400)]);
assert.equal(moved.ok, false);
assert.equal(moved.retryable, false);
assert.equal(moved.mutationStarted, true);
assert.equal(moved.outcomeUnknown, true);
console.log("Direct Qt menu, checker, results, verified scrolling and full reads passed.");
