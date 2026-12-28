import { receiptGridFixture } from "./qt-native-receipt-grid-fixture.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { executeQtNativeOperation } from "../dist/qt-native-executor.js";
import { createApiExecutor } from "../dist/api-executor.js";
import { executeQtNativeKnownPageState, executeQtNativePositions } from "../dist/qt-native-pages.js";
import { canonicalReceiptJson, receiptFingerprint } from "../dist/qt-native-receipts.js";
import { QtNativeTransportError } from "../dist/qt-native-client.js";
import { nativeWildcard } from "../dist/qt-native-find.js";
import { checkerResults, qtNativeFieldCaption, resultDetailsFromNodes, splitWindowScope } from "../dist/qt-native-projections.js";
import { normalizeUstvaCurrentPage } from "../dist/ustva.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { readPositionInventory } from "../dist/position-inventory.js";
import { gotoTargetState } from "../dist/qt-native-goto-projection.js";

export async function pageProjectionOracle(cases, wildcards = [], receiptFingerprintValue = {}, helpers = []) {
  const temporary = mkdtempSync(join(tmpdir(), "sse-page-oracle-"));
  try {
    const input = join(temporary, "input.json"), output = join(temporary, "output.json");
    writeFileSync(input, JSON.stringify({ cases, wildcards, receiptFingerprintValue, helpers }));
    const run = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
      fileURLToPath(new URL("./qt-native-page-oracle.ps1", import.meta.url)), "-InputPath", input, "-OutputPath", output],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let diagnostic = ""; run.stderr.on("data", chunk => { diagnostic += chunk; });
    const oracleTimeoutMs = Number(process.env.SSE_PAGE_ORACLE_TIMEOUT_MS ?? 90_000);
    assert(Number.isSafeInteger(oracleTimeoutMs) && oracleTimeoutMs >= 30_000 && oracleTimeoutMs <= 180_000,
      "SSE_PAGE_ORACLE_TIMEOUT_MS must be an integer from 30000 through 180000");
    const timer = setTimeout(() => run.kill(), oracleTimeoutMs);
    let code;
    try { [code] = await once(run, "exit"); } finally { clearTimeout(timer); }
    assert.equal(code, 0, diagnostic);
    return JSON.parse(readFileSync(output, "utf8"));
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}

export async function testNativePageProjections() {
  const nodes = [];
  const node = (type, name, x, y, extra = {}) => {
    const i = nodes.length;
    nodes.push({ i, p: -1, d: 0, type, name, aid: "fixture.RedThreadContent.", rid: `42.42.4.${i + 1}`,
      x, y, w: 80, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
    return i;
  };
  node("Tree", "Navigation", 0, 0, { w: 200 });
  node("Button", "Eingabehilfe", 800, 0);
  const header = node("Group", "", 220, 0, { aid: "fixture.ClientFrameSSE.ClientHeader" });
  node("Text", "Synthetic heading", 220, 20, { p: header, d: 1 });
  node("Text", "Anchor", 220, 100);
  node("Edit", "", 320, 111, { val: "11", ro: false });
  node("Text", "New line", 420, 122, { h: 2 });
  node("Text", "Overlapping", 220, 150, { h: 60 });
  node("Text", "Same row", 320, 175, { h: 20 });
  const group = node("Group", "", 220, 240);
  node("Text", "Sibling caption", 220, 240, { p: group, d: 1 });
  node("Edit", "", 420, 240, { p: group, d: 1, val: "42,00", ro: true });
  node("Button", "", 620, 240, { p: group, d: 1, aid: "fixture.RedThreadContent.Row.Button" });
  const linkGroup = node("Group", "", 220, 270);
  node("Text", "Link caption", 220, 270, { p: linkGroup, d: 1 });
  node("Hyperlink", "Erfassen", 620, 270, { p: linkGroup, d: 1 });
  node("Button", "Erfassen", 620, 270, { p: linkGroup, d: 1 });
  node("Button", "Weiter", 620, 300);
  node("Button", "Übermitteln…", 620, 330);
  node("Button", "Jahreserklärungen abschließen", 620, 360);
  node("Text", "A[B] Äpfel", 240, 390);
  const rect = { x: 0, y: 0, w: 1000, h: 500 };
  const stats = { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
    valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 };
  const cases = [
    { operation: "read_page", args: {} }, { operation: "read_page", args: { minX: 300, maxX: 700 } },
    { operation: "subpages", args: {} }, { operation: "find", args: { name: "A`[B`]", contains: true } },
    { operation: "find", args: { aid: "Row.Butt?n", type: "bUtToN" } },
  ].map(test => ({ ...test, nodes: test.operation === "find"
    ? nodes.map(n => ({ ...n, val: null, ro: null, checked: null, selected: null })) : nodes, rect, stats }));
  // Odd/negative midpoint rounding, missing/ambiguous headings and a collapsed navigation tree.
  cases.push({ operation: "read_page", args: {}, nodes: nodes.map(n => n.type === "Tree" ? { ...n, w: 0 } : n),
    rect: { x: -40, y: 0, w: 50, h: 500 }, stats });
  cases.push({ operation: "read_page", args: {}, nodes: nodes.map(n => n.i === 4 ? { ...n, aid: nodes[header].aid } : n), rect, stats });
  // One richer synthetic main window for the page, help, table and checker branches: navigation
  // tree, catalogue heading, toolbar, labelled fields, a table with a checkable cell, subpage
  // actions, help column with sections, the global checker and one foreign owned window.
  const pageNodes = [];
  const pageNode = (type, name, x, y, extra = {}) => {
    const i = pageNodes.length;
    const p = extra.p ?? -1;
    pageNodes.push({ i, p, d: p < 0 ? 0 : pageNodes[p].d + 1, type, name, aid: `window.RedThreadContent.Node${i}`,
      rid: `42.42.4.${i + 1}`, x, y, w: 80, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null,
      ...extra, ...(extra.p === undefined ? {} : { p }) });
    return i;
  };
  const nav = pageNode("Tree", "Navigation", 0, 100, { w: 300, h: 700, aid: "window.Navigation" });
  pageNode("TreeItem", "Startseite", 10, 120, { p: nav, selected: false, aid: "window.Navigation.Item" });
  pageNode("TreeItem", "Betriebsausgaben", 10, 140, { p: nav, selected: true, aid: "window.Navigation.Item" });
  pageNode("TreeItem", "Fehlende Angabe !", 10, 160, { p: nav, selected: false, aid: "window.Navigation.Item" });
  pageNode("Button", "Speichern", 10, 10, { aid: "window.MainToolBar.tb_sichern" });
  pageNode("Button", "ELSTER versenden", 400, 30, { aid: "window.MainToolBar.tb_elster" });
  const pageHeader = pageNode("Group", "", 320, 20, { w: 800, aid: "window.ClientFrameSSE.ClientHeader" });
  pageNode("Text", "Betriebsausgaben Übersicht", 330, 24, { p: pageHeader, w: 300, aid: "window.ClientFrameSSE.ClientHeader.QLabel" });
  pageNode("Button", "Eingabehilfe", 1200, 100, { aid: "window.HelpColumn.Eingabehilfe" });
  pageNode("Text", "Kontoführungsgebühren", 320, 200, { w: 200 });
  pageNode("Edit", "", 600, 202, { val: "12,00", ro: false, aid: "window.RedThreadContent.Konto.Text" });
  pageNode("Text", "Umsatzsteuersatz", 320, 240, { w: 200 });
  pageNode("ComboBox", "", 600, 240, { val: "", ro: false, aid: "window.RedThreadContent.Ust.Combobox" });
  pageNode("Text", "Privatanteil", 320, 280, { w: 200 });
  pageNode("CheckBox", "", 600, 280, { checked: true, aid: "window.RedThreadContent.Privat.CheckBox" });
  pageNode("RadioButton", "Monatlich", 600, 320, { selected: true, aid: "window.RedThreadContent.Monatlich.Radio" });
  pageNode("Header", "Bezeichnung", 320, 400, { w: 200, aid: "window.RedThreadContent.Tabelle" });
  pageNode("Header", "Betrag", 700, 400, { w: 100, aid: "window.RedThreadContent.Tabelle" });
  pageNode("Header", "Betrag", 704, 400, { w: 100, aid: "window.RedThreadContent.Tabelle" });
  pageNode("Header", "Privat", 900, 400, { w: 60, aid: "window.RedThreadContent.Tabelle" });
  pageNode("DataItem", "Miete", 320, 430, { w: 200, aid: "window.RedThreadContent.Tabelle" });
  pageNode("DataItem", "500,00", 700, 430, { w: 100, aid: "window.RedThreadContent.Tabelle" });
  pageNode("DataItem", "", 900, 430, { w: 60, checked: true, aid: "window.RedThreadContent.Tabelle" });
  pageNode("DataItem", "", 320, 470, { w: 200, aid: "window.RedThreadContent.Tabelle" });
  pageNode("DataItem", "0,00", 700, 470, { w: 100, aid: "window.RedThreadContent.Tabelle" });
  pageNode("DataItem", "", 900, 470, { w: 60, checked: "unbestimmt", aid: "window.RedThreadContent.Tabelle" });
  pageNode("Hyperlink", "Erfassen", 1000, 200, { aid: "window.RedThreadContent.Erfassen.Link" });
  pageNode("Button", "Erfassen", 1000, 200, { aid: "window.RedThreadContent.Erfassen.Button" });
  pageNode("Button", "Weiter", 1100, 800, { aid: "window.RedThreadContent.Weiter" });
  pageNode("Text", "Hier tragen Sie die Gebühren ein.", 1210, 140, { w: 300, aid: "window.HelpColumn.Text" });
  pageNode("Hyperlink", "Mehr dazu", 1210, 160, { aid: "window.HelpColumn.Link" });
  pageNode("Text", "Mehr dazu", 1210, 160, { aid: "window.HelpColumn.Text" });
  pageNode("TreeItem", "Steuertipps", 1210, 300, { aid: "window.HelpColumn.Tips" });
  pageNode("TreeItem", "Tipp: Fahrtenbuch führen", 1210, 320, { aid: "window.HelpColumn.Tips" });
  pageNode("Text", "Mehr Details", 1210, 340, { aid: "window.HelpColumn.Text" });
  pageNode("Text", "Prüfer", 1210, 500, { aid: "window.HelpColumn.Text" });
  pageNode("TreeItem", "Angabe fehlt: Betrag", 1210, 520, { aid: "window.HelpColumn.PrueferItem" });
  const checker = pageNode("Tree", "", 320, 600, { w: 800, h: 250, aid: "window.PrueferWidgetSSE.SteuerPruefer" });
  pageNode("TreeItem", "2 Fragen oder Warnungen", 330, 610, { p: checker, aid: "window.PrueferWidgetSSE.SteuerPruefer" });
  pageNode("TreeItem", "Warnung A", 330, 630, { p: checker, aid: "window.PrueferWidgetSSE.SteuerPruefer" });
  pageNode("TreeItem", "Warnung A", 360, 650, { p: checker, h: 80, aid: "window.PrueferWidgetSSE.SteuerPruefer" });
  pageNode("TreeItem", "Warnung B", 330, 730, { p: checker, on: false, aid: "window.PrueferWidgetSSE.SteuerPruefer" });
  pageNode("TreeItem", "1 Tipps oder Zusatzinformationen", 330, 750, { p: checker, aid: "window.PrueferWidgetSSE.SteuerPruefer" });
  pageNode("TreeItem", "Tipp C", 330, 770, { p: checker, aid: "window.PrueferWidgetSSE.SteuerPruefer" });
  const foreign = pageNode("Window", "Werte-Info: Werte vergleichen - Was wäre wenn", 800, 300,
    { w: 400, h: 300, aid: "window.WerteInfo" });
  pageNode("DataItem", "999,99", 810, 320, { p: foreign, aid: "window.WerteInfo.obj_Wertetabelle" });
  // A pre-order subset stays a valid tree once indices, parents and depths are renumbered; a node whose parent
  // was cut becomes a root of its own.
  const reindex = nodes => {
    const position = new Map(nodes.map((node, index) => [node.i, index]));
    const renumbered = [];
    for (const [index, node] of nodes.entries()) {
      const p = position.get(node.p) ?? -1;
      renumbered.push({ ...node, i: index, p, d: p < 0 ? 0 : renumbered[p].d + 1 });
    }
    return renumbered;
  };
  const pageRect = { x: 0, y: 0, w: 1600, h: 900 };
  const pageStats = { ...stats, n: pageNodes.length };
  const checkerless = reindex(pageNodes.filter(node => node.p !== checker));
  // page and read_table: the worker only counts the process windows here, while the Qt path reads every owned
  // catalogued window through a tool snapshot the oracle cannot mirror. The counted windows are therefore ones
  // neither side reads: a system overlay and a second case window.
  const pageWindows = [
    { hwnd: 42, order: 42, pid: 99, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025", x: 0, y: 0, w: 1600, h: 900,
      minimized: false, hung: false },
    { hwnd: 86, order: 86, pid: 99, class: "UAC_Overlay", title: "UAC", x: 0, y: 0, w: 40, h: 40, minimized: false, hung: false },
    { hwnd: 91, order: 91, pid: 99, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025 - zweiter Fall", x: 0, y: 0, w: 950, h: 600,
      minimized: false, hung: false },
    // Get-Windows 'SSE' counts a second product process as well; the bridge only counts it, never lists it.
    { hwnd: 93, order: 93, pid: 100, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025", x: 0, y: 0, w: 1000, h: 700,
      minimized: false, hung: false },
  ];
  // page: without a checker message right of the content the blocked flag follows the window count alone.
  const quietNodes = reindex(pageNodes.filter(node => !(node.type === "TreeItem" && node.x > 1190)));
  // ui_state: the worker sees the Werte-Info table inside its UIA walk of the main window; the Qt path reads the
  // same table through the tool snapshot. The descriptor kinds of the tips and BelegManager windows are fixture facts.
  const stateNodes = pageNodes.map(node => ({ ...node }));
  const stateWindow = stateNodes.length;
  const stateNode = (type, name, x, y, extra = {}) => {
    const i = stateNodes.length;
    const p = extra.p ?? -1;
    stateNodes.push({ i, p, d: p < 0 ? 0 : stateNodes[p].d + 1, type, name, aid: "window.WerteInfoFenster.obj_Wertetabelle",
      rid: `42.84.4.${i - stateWindow + 1}`, x, y, w: 100, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null,
      ...extra, ...(extra.p === undefined ? {} : { p }) });
    return i;
  };
  const stateOwned = stateNode("Window", "Werte-Info: Werte vergleichen - Was wäre wenn", 800, 300, { w: 400, h: 300, aid: "window.WerteInfoFenster", rid: "42.84" });
  const stateTable = stateNode("Table", "", 810, 340, { p: stateOwned, w: 380, h: 200 });
  for (const [column, name] of ["Beobachteter Wert", "Aktuell", "Festgehaltener Vergleichswert", "Differenz"].entries()) {
    stateNode("Header", name, 810 + column * 90, 350, { p: stateTable });
  }
  for (const [rowIndex, cells] of [["Einkommensteuer", "1.000,00", "800,00", "200,00"], ["Soli & Kirche", "55,00", "44,00", "11,00"]].entries()) {
    for (const [column, text] of cells.entries()) stateNode("DataItem", text, 810 + column * 90, 380 + rowIndex * 30, { p: stateTable });
  }
  const toolNodes = reindex(stateNodes.filter(node => node.i >= stateTable));
  const stateWindows = [
    { hwnd: 42, order: 42, pid: 99, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025", x: 0, y: 0, w: 1600, h: 900,
      minimized: false, hung: false },
    { hwnd: 87, order: 87, pid: 99, class: "Qt692QWindow", title: "BelegManager", x: 100, y: 100, w: 1200, h: 700, minimized: false, hung: false },
    { hwnd: 85, order: 85, pid: 99, class: "Qt692QWindow", title: "Steuer-Spar-Tipps", x: 200, y: 200, w: 900, h: 700, minimized: false, hung: false },
    { hwnd: 84, order: 84, pid: 99, class: "Qt692QWindow", title: "Werte-Info: Werte vergleichen - Was wäre wenn", x: 800, y: 300, w: 400, h: 300,
      minimized: false, hung: false },
    { hwnd: 86, order: 86, pid: 99, class: "UAC_Overlay", title: "UAC", x: 0, y: 0, w: 40, h: 40, minimized: false, hung: false },
    // A second wide case window is the descriptor's 'main' kind, decided without UIA, and the worker's 'unbekannt' entry.
    { hwnd: 91, order: 91, pid: 99, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025 - zweiter Fall", x: 0, y: 0, w: 950, h: 600,
      minimized: false, hung: false },
    { hwnd: 93, order: 93, pid: 100, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025", x: 0, y: 0, w: 1000, h: 700,
      minimized: false, hung: false },
  ];
  // The same state with the windows listed out of area order and two equal-area 'unbekannt' windows whose
  // enumeration order is the reverse of their handles: both sides must order by area, then by enumeration,
  // and the pair lands in unsichereFenster and the fingerprint where the order is observable.
  const shuffledWindows = [stateWindows[6], { ...stateWindows[5], w: 900, h: 700, order: 3 }, stateWindows[4], stateWindows[3],
    stateWindows[2], stateWindows[0], { ...stateWindows[1], w: 900, h: 700, order: 4 }];
  const werteInfoTool = { title: "Werte-Info: Werte vergleichen - Was wäre wenn", hwnd: 84, nodes: toolNodes,
    extra: { tableProof: receiptGridFixture(toolNodes, "obj_Wertetabelle") },
    rect: { x: 800, y: 300, w: 400, h: 300 }, stats: { ...pageStats, n: toolNodes.length } };
  cases.push(
    { operation: "ui_state", args: { hwnd: 42 }, nodes: stateNodes, rect: pageRect, stats: { ...pageStats, n: stateNodes.length },
      windows: stateWindows, kinds: { 87: "known-nonmodal", 85: "tips", 91: "main" }, tool: werteInfoTool },
    { operation: "ui_state", args: { hwnd: 42 }, nodes: stateNodes, rect: pageRect, stats: { ...pageStats, n: stateNodes.length },
      windows: shuffledWindows, kinds: { 87: "known-nonmodal", 85: "tips", 91: "main" }, tool: werteInfoTool },
    { operation: "page", args: {}, nodes: pageNodes, rect: pageRect, stats: pageStats, windows: pageWindows },
    { operation: "page", args: {}, nodes: pageNodes, rect: pageRect, stats: pageStats, windows: pageWindows.slice(0, 1) },
    { operation: "page", args: {}, nodes: quietNodes, rect: pageRect, stats: { ...pageStats, n: quietNodes.length }, windows: pageWindows.slice(0, 3) },
    { operation: "page", args: {}, nodes: quietNodes, rect: pageRect, stats: { ...pageStats, n: quietNodes.length }, windows: pageWindows.slice(0, 2) },
    { operation: "help", args: {}, nodes: pageNodes, rect: pageRect, stats: pageStats, windows: pageWindows.slice(0, 1) },
    { operation: "read_table", args: {}, nodes: pageNodes, rect: pageRect, stats: pageStats, windows: pageWindows },
    { operation: "read_table", args: {}, nodes: pageNodes, rect: pageRect, stats: { ...pageStats, truncated: true }, windows: pageWindows },
    { operation: "checker_results", args: {}, nodes: pageNodes, rect: pageRect, stats: pageStats, windows: pageWindows },
    { operation: "checker_results", args: {}, nodes: checkerless, rect: pageRect, stats: { ...pageStats, n: checkerless.length },
      windows: pageWindows },
  );
  // Independent synthetic regression: a nearby caption overlaps a field in a
  // different group. Both backends must keep the exact sibling label instead.
  const captionRegressionIndexes = [];
  for (const offset of [0, -2000]) {
    const overlap = pageNodes.map(node => ({ ...node, x: node.x + offset }));
    const add = (type, name, x, y, extra = {}) => {
      const i = overlap.length;
      overlap.push({ i, p: -1, d: 0, type, name, aid: `window.Overlap.Node${i}`, rid: `42.42.4.${i+1}`,
        x: x + offset, y, w: 100, h: 30, on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
      return i;
    };
    const settlement = add("Group", "", 320, 840, { aid: "window.Overlap.Settlement" });
    add("Text", "Umsatzsteuerzahllast", 320, 840, { p: settlement, d: 1, w: 681, aid: "window.Overlap.Settlement.Caption" });
    add("Edit", "", 1000, 840, { p: settlement, d: 1, val: "231,45", ro: true, aid: "window.Overlap.Settlement.Wert" });
    const reduction = add("Group", "", 600, 830, { aid: "window.Overlap.Reduction" });
    add("Text", "Minderung der Bemessungsgrundlage", 600, 830, { p: reduction, d: 1, w: 500, aid: "window.Overlap.Reduction.Caption" });
    add("Edit", "", 1120, 830, { p: reduction, d: 1, val: "0,00", ro: false, aid: "window.Overlap.Reduction.Wert" });
    captionRegressionIndexes.push(cases.length);
    cases.push({ operation: "page", args: {}, nodes: overlap, rect: { ...pageRect, x: offset },
      stats: { ...pageStats, n: overlap.length }, windows: pageWindows.slice(0,1).map(window => ({ ...window, x: offset })) });
  }
  // Pure helper oracles: the Werte-Info projection (fingerprint bytes included) and the checker grouping.
  const resultNodes = [];
  const resultNode = (type, name, x, y, extra = {}) => {
    const i = resultNodes.length;
    const p = extra.p ?? -1;
    resultNodes.push({ i, p, d: p < 0 ? 0 : resultNodes[p].d + 1, type, name, aid: "tool.WerteInfo.obj_Wertetabelle",
      rid: `42.84.4.${i + 1}`, x, y, w: 100, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null,
      ...extra, ...(extra.p === undefined ? {} : { p }) });
    return i;
  };
  const resultTable = resultNode("Table", "", 10, 10, { w: 500, h: 300 });
  for (const [column, name] of ["Beobachteter Wert", "Aktuell", "Festgehaltener Vergleichswert", "Differenz"].entries()) {
    resultNode("Header", name, 10 + column * 120, 40, { p: resultTable });
  }
  const resultRows = [["Einkommensteuer", "1.234,56", "1.000,00", "234,56"], ["Solidaritätszuschlag", "12,30", "10,00", "5,00"],
    ["Kirchensteuer & Co", "abc", "10,00", "1,00"], ["Grenzfall", "0,100", "0,089", "0,000"]];
  for (const [rowIndex, cells] of resultRows.entries()) {
    for (const [column, text] of cells.entries()) resultNode("DataItem", text, 10 + column * 120, 70 + rowIndex * 30, { p: resultTable });
  }
  resultNode("DataItem", "Zeile ohne Differenz", 10, 200, { p: resultTable });
  resultNode("DataItem", "1,00", 130, 200, { p: resultTable });
  resultNode("DataItem", "1,00", 250, 200, { p: resultTable });
  resultNode("DataItem", "virtualisiert", -1, -1, { p: resultTable, w: 0, h: 0 });
  const singleRowNodes = resultNodes.filter(node => node.i <= resultTable + 8);
  const helpers = [
    { helper: "resultDetails", nodes: resultNodes, stats: { ...stats, n: resultNodes.length } },
    { helper: "resultDetails", nodes: singleRowNodes, stats: { ...stats, n: singleRowNodes.length } },
    { helper: "resultDetails", nodes: singleRowNodes, stats: { ...stats, n: singleRowNodes.length, err: 1 } },
    { helper: "resultDetails", nodes: resultNodes.filter(node => node.type !== "DataItem"), stats: { ...stats, n: 5 } },
    { helper: "resultDetails", nodes: pageNodes, stats: pageStats },
    { helper: "checkerResults", nodes: pageNodes, stats: pageStats },
    { helper: "checkerResults", nodes: pageNodes.filter(node => node.p !== checker), stats: pageStats },
    { helper: "windowScope", nodes: pageNodes, stats: pageStats },
  ];
  const patterns = ["*", "?", "a*", "*ä*", "[a-c]", "[-a]", "[a-]", "[]]", "[[]", "[!a]", "[^a]", "[z-a]",
    "[", "[]", "`", "a`", "`*", "a`?", "[a`-z]", "[a`]]", "*A`[B`]*", "*?*?*", "[A-Z]", "[ä-ü]"];
  const texts = ["", "a", "A", "b", "z", "!", "^", "-", "[", "]", "*", "a?", "a`", "Ä", "ä", "ö", "ü", "A[B]", "\n", "😀"];
  const wildcards = patterns.flatMap(pattern => texts.map(text => ({ pattern, text })));
  const receiptFingerprintValue = {
    title: "Müller & <Sohn>'s",
    date: "2026-09-11",
    documentNumber: "A&B",
    amount: "12,34",
    vatRate: "19",
    net: true,
    note: "Zeile\u2028zwei\u2029<&>'\u0085",
  };
  const oracle = await pageProjectionOracle(cases, wildcards, receiptFingerprintValue, helpers);
  for (const [index, test] of helpers.entries()) {
    const projected = test.helper === "resultDetails" ? resultDetailsFromNodes(test.nodes, test.stats)
      : test.helper === "checkerResults" ? checkerResults(test.nodes) : splitWindowScope(test.nodes);
    assert.deepEqual(projected, oracle.helpers[index], `${test.helper} #${index}`);
  }
  assert.equal(canonicalReceiptJson(receiptFingerprintValue), oracle.receiptFingerprintJson,
    "Qt/Node und Windows PowerShell 5.1 muessen dieselben kanonischen JSON-Bytes verwenden");
  assert.equal(receiptFingerprint(receiptFingerprintValue), oracle.receiptFingerprint,
    "Qt/Node und Worker muessen identische Belegfingerprints bilden");
  for (const [index, test] of wildcards.entries()) {
    let actual;
    try { actual = { match: nativeWildcard(test.pattern)(test.text) }; } catch { actual = { invalid: true }; }
    assert.deepEqual(actual, oracle.wildcards[index], JSON.stringify(test));
  }
  const projections = [];
  for (const [index, test] of cases.entries()) {
    const client = { binding: { hwnd: 42, pid: 99, creationTime: "1" }, request: async (operation, args) => {
      if (operation === "window_inventory") {
        // The bridge lists and counts the bound process's windows and counts every product process's windows.
        const own = test.windows.filter(window => window.pid === 99);
        return { durationMs: 1, result: { ok: true, windows: own, visibleWindowCount: own.length, productWindowCount: test.windows.length, untitledWindows: [] } };
      }
      assert.equal(operation, "accessibility_snapshot");
      assert.equal(args.withValues, test.operation === "find" ? false : undefined);
      assert.equal(args.withCellStates, test.operation === "read_table" ? true : undefined);
      const view = args.toolTitle === undefined ? { hwnd: 42, rect: test.rect, nodes: test.nodes, stats: test.stats } : test.tool;
      assert.equal(args.toolTitle, args.toolTitle === undefined ? undefined : test.tool.title);
      return { durationMs: 1, result: { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: view.hwnd,
        windowEnabled: true, modalBlocked: false, windowRect: view.rect, nodes: view.nodes, stats: view.stats,
        ...view.extra,
        exactMatches: Object.fromEntries(Object.entries(args.equalitySelectors ?? {}).map(([key, value]) =>
          [key, view.nodes.filter(n => n[key].toLowerCase() === value.toLowerCase()).map(n => n.i)])) } };
    } };
    const result = await executeQtNativeOperation(test.operation, test.args, { qtNativeClient: client }, 5000, undefined, loadProductProfile("2025"));
    const { backend, nativeDurationMs, ...projection } = result;
    assert.equal(backend, "qt"); assert(Number.isInteger(nativeDurationMs) && nativeDurationMs >= 1, test.operation);
    assert.deepEqual(projection, oracle.results[index], `${test.operation} ${JSON.stringify(test.args)}`);
    projections.push(projection);
  }
  for (const index of captionRegressionIndexes) {
    assert.equal(projections[index].felder.find(field => field.label === "Umsatzsteuerzahllast")?.wert, "231,45");
    assert.equal(projections[index].felder.find(field => field.label === "Minderung der Bemessungsgrundlage")?.wert, "0,00");
  }
  const captionField = { aid: "fixture.Field.Wert", p: 0, x: 500, y: 100 };
  const ownCaption = { aid: "fixture.Field.Caption", p: 0, x: 100, y: 100, w: 401, h: 30, name: "Own" };
  const captionCases = [
    { nodes: [ownCaption], expected: "Own" },
    { nodes: [ownCaption, ownCaption], expected: "" },
    { nodes: [{ ...ownCaption, p: 1 }], expected: "" },
    { nodes: [{ ...ownCaption, y: 130 }], expected: "" },
    { nodes: [{ ...ownCaption, x: 500 }], expected: "" },
    { nodes: [{ ...ownCaption, aid: "fixture.TextA", w: 200 },
      { ...ownCaption, aid: "fixture.TextB", x: 150, w: 150 }], expected: "" },
    { nodes: [{ ...ownCaption, aid: "fixture.TextA", w: 200 }], expected: "Own" },
  ].map(test => ({ ...test, helper: "fieldCaption", field: captionField }));
  const captionOracle = await pageProjectionOracle([], [], {}, captionCases);
  for (const [index, test] of captionCases.entries()) {
    assert.equal(qtNativeFieldCaption(test.field, test.nodes), test.expected);
    assert.deepEqual(captionOracle.helpers[index], { label: test.expected });
  }
  // The counters and the tie-break are observable: page counts every product process, ui_state only its own, and the
  // shuffled state lists the equal-area pair by enumeration order where the plain state lists it by area.
  const projectionOf = predicate => projections[cases.findIndex(predicate)];
  assert.deepEqual(projectionOf(test => test.operation === "page" && test.windows === pageWindows).offeneFenster, 4);
  assert.deepEqual(projectionOf(test => test.operation === "page" && test.nodes === quietNodes && test.windows.length === 3).blockiert, true);
  assert.deepEqual(projectionOf(test => test.operation === "page" && test.nodes === quietNodes && test.windows.length === 2).blockiert, false);
  assert.equal(projectionOf(test => test.operation === "ui_state" && test.windows === stateWindows).fensterAnzahl, 6);
  assert.deepEqual(projectionOf(test => test.windows === stateWindows).unsichereFenster.map(window => window.hwnd), [87, 91]);
  assert.deepEqual(projectionOf(test => test.windows === shuffledWindows).unsichereFenster.map(window => window.hwnd), [91, 87]);
  const knownProfile = {
    pageObjectsCatalog: {
      windows: { main: { headingContainerAutomationIdSuffix: ".ClientFrameSSE.ClientHeader" } },
      pages: { "synthetic.page": {
        heading: "Synthetic heading", headingPrefix: "Synthetic heading",
        fields: { amount: {
          label: "Amount", controlType: "Edit", valueKind: "currency",
          automationIdRelative: "window.RedThreadContent.Amount.Text", automationIdSuffix: ".Amount.Text",
        } },
      } },
    },
  };
  const knownNodes = [
    { i: 0, p: -1, d: 0, type: "Group", name: "", aid: "window", rid: "42.42", x: 0, y: 0, w: 1000, h: 500, on: true, val: null, ro: null, checked: null, selected: null, scroll: null },
    { i: 1, p: 0, d: 1, type: "Group", name: "", aid: "window.ClientFrameSSE.ClientHeader", rid: "42.42.4.1", x: 200, y: 0, w: 700, h: 40, on: true, val: null, ro: null, checked: null, selected: null, scroll: null },
    { i: 2, p: 1, d: 2, type: "Text", name: "Synthetic heading", aid: "window.ClientFrameSSE.ClientHeader.QLabel", rid: "42.42.4.2", x: 220, y: 10, w: 300, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null },
    { i: 3, p: 0, d: 1, type: "Edit", name: "", aid: "window.RedThreadContent.Amount.Text", rid: "42.42.4.3", x: 300, y: 100, w: 120, h: 25, on: true, val: "Before", ro: false, checked: null, selected: null, scroll: null },
    { i: 4, p: 0, d: 1, type: "Button", name: "Speichern", aid: "window.MainToolBar.tb_sichern", rid: "42.42.4.4", x: 10, y: 10, w: 40, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null },
  ];
  const knownClient = { binding: { hwnd: 42, pid: 99 }, request: async operation => {
    assert.equal(operation, "accessibility_snapshot");
    return { durationMs: 2, result: { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: 42,
      windowRect: { x: 0, y: 0, w: 1000, h: 500 }, windowEnabled: true, modalBlocked: false, foreground: true,
      exactMatches: {}, nodes: knownNodes, stats: { ...stats, n: knownNodes.length } } };
  } };
  const known = await executeQtNativeKnownPageState(knownClient, { pageId: "synthetic.page", hwnd: 42 }, 5000, undefined, knownProfile);
  assert.equal(known.ok, true, JSON.stringify(known));
  assert.equal(known.backend, "qt"); assert.equal(known.onExpectedPage, true); assert.equal(known.foreground, true);
  assert.equal(known.dirty, true); assert.equal(known.fields.length, 1);
  assert.deepEqual(known.fields[0], {
    fieldId: "amount", label: "Amount", controlType: "Edit", valueKind: "currency", writeTool: null,
    automationIdSuffix: ".Amount.Text", present: true, value: "Before", enabled: true, readOnly: false,
    x: 300, y: 100, w: 120, h: 25,
  });
  assert.match(known.epoch, /^[A-F0-9]{64}$/u);
  const cataloguedProfile = { ...knownProfile, pageObjectsCatalog: { ...knownProfile.pageObjectsCatalog,
    pages: { "synthetic.page": { ...knownProfile.pageObjectsCatalog.pages["synthetic.page"],
      headingAutomationIdRelative: ".ClientFrameSSE.ClientHeader.QLabel" } } } };
  const knownSnapshotClient = nodes => ({ ...knownClient, request: async operation => {
    const response = await knownClient.request(operation);
    return { ...response, result: { ...response.result, nodes, stats: { ...stats, n: nodes.length } } };
  } });
  const unrelatedHeaderText = { ...knownNodes[2], i: 5, p: 1, rid: "42.42.4.5", y: -10,
    aid: "window.ClientFrameSSE.ClientHeader.RetiredLabel", name: "Old page label", on: false, w: 0, h: 0 };
  const boundHeading = await executeQtNativeKnownPageState(knownSnapshotClient([...knownNodes, unrelatedHeaderText]),
    { pageId: "synthetic.page", hwnd: 42 }, 5000, undefined, cataloguedProfile);
  assert.equal(boundHeading.onExpectedPage, true);
  assert.equal(boundHeading.heading, "Synthetic heading");
  assert.equal(boundHeading.epoch, known.epoch, "Unrelated hidden labels cannot change the bound page epoch");
  const unboundHeaderText = { ...unrelatedHeaderText, on: true, y: 0, w: 200, h: 20 };
  const visibleUnrelated = await executeQtNativeKnownPageState(knownSnapshotClient([...knownNodes, unboundHeaderText]),
    { pageId: "synthetic.page", hwnd: 42 }, 5000, undefined, cataloguedProfile);
  assert.equal(visibleUnrelated.heading, "Synthetic heading", "Another header caption cannot replace the exact catalogue label");
  for (const changes of [{ aid: "window.UnrelatedHeading" }, { on: false }, { w: 0 }, { h: 0 }]) {
    const result = await executeQtNativeKnownPageState(knownSnapshotClient(knownNodes.map(node => node.i === 2 ? { ...node, ...changes } : node)),
      { pageId: "synthetic.page", hwnd: 42 }, 5000, undefined, cataloguedProfile);
    assert.equal(result.heading, null); assert.equal(result.onExpectedPage, false, "No generic fallback when a supplied heading binding fails");
  }
  const ambiguousHeading = await executeQtNativeKnownPageState(knownSnapshotClient([...knownNodes,
    { ...knownNodes[2], i: 5, rid: "42.42.4.5" }]), { pageId: "synthetic.page", hwnd: 42 }, 5000, undefined, cataloguedProfile);
  assert.equal(ambiguousHeading.heading, null); assert.equal(ambiguousHeading.onExpectedPage, false);
  const wrongBoundHeading = await executeQtNativeKnownPageState(knownSnapshotClient(knownNodes.map(node => node.i === 2
    ? { ...node, name: "Foreign page" } : node)), { pageId: "synthetic.page", hwnd: 42 }, 5000, undefined, cataloguedProfile);
  assert.equal(wrongBoundHeading.heading, "Foreign page"); assert.equal(wrongBoundHeading.onExpectedPage, false);
  const absentField = await executeQtNativeKnownPageState(knownSnapshotClient(knownNodes.map(node => node.i === 3
    ? { ...node, aid: "window.ForeignField" } : node)), { pageId: "synthetic.page", hwnd: 42 }, 5000, undefined, cataloguedProfile);
  assert.equal(absentField.heading, "Synthetic heading"); assert.equal(absentField.onExpectedPage, false);
  // An older asset has no current purchase-price controls. Keep every field in
  // the readback, while proving identity with the actual catalog's four anchors.
  const assetProfile = loadProductProfile('2025');
  const assetPage = assetProfile.pageObjectsCatalog.pages['gew.anlagevermoegen_wirtschaftsgut'];
  const bindingIds = ['bezeichnung', 'belegnummer', 'kaufdatum', 'abschreibung_aktuelles_jahr'];
  assert.deepEqual(assetPage.bindingFieldIds, bindingIds);
  const assetNodes = [knownNodes[0], knownNodes[1], {
    ...knownNodes[2], name: '1. Synthetic asset',
    aid: `window${assetPage.headingAutomationIdRelative}`,
  }, ...bindingIds.map((id, index) => ({
    ...knownNodes[3], i: index + 3, rid: `42.42.4.${index + 10}`, y: 100 + index * 30,
    aid: `window${assetPage.fields[id].automationIdRelative}`, val: 'Synthetic',
  }))];
  async function assetState(nodes, page = assetPage) {
    nodes = nodes.map((node, index) => ({ ...node, i: index }));
    const selectedProfile = { ...assetProfile, pageObjectsCatalog: { ...assetProfile.pageObjectsCatalog,
      pages: { ...assetProfile.pageObjectsCatalog.pages, 'gew.anlagevermoegen_wirtschaftsgut': page } } };
    const state = await executeQtNativeKnownPageState(knownSnapshotClient(nodes),
      { pageId: 'gew.anlagevermoegen_wirtschaftsgut', hwnd: 42 }, 5000, undefined, selectedProfile);
    const snapshot = { nodes, windowRect: { x: 0, y: 0, w: 1000, h: 500 } };
    return { state, ready: gotoTargetState(snapshot, selectedProfile, page.heading, page).ready };
  }
  const variant = await assetState(assetNodes);
  assert.equal(variant.state.onExpectedPage, true); assert.equal(variant.ready, true);
  assert.equal(variant.state.fields.length, 8);
  assert.deepEqual(variant.state.fields.filter(f => !f.present).map(f => f.fieldId),
    ['kaufpreis', 'preisart', 'umsatzsteuersatz', 'vorsteuer']);
  const suffixOnly = await assetState(assetNodes.map(n => n.i < 3 ? n : {
    ...n, aid: `window.Unrelated${assetPage.fields[bindingIds[n.i - 3]].automationIdSuffix}`,
  }));
  assert.equal(suffixOnly.state.fields.filter(f => f.present).length, 4, 'Suffix readback remains informational');
  assert.equal(suffixOnly.state.onExpectedPage, false); assert.equal(suffixOnly.ready, false);
  const duplicatePath = await assetState([...assetNodes, {
    ...assetNodes[3], i: 7, rid: '42.42.4.30', type: 'Text',
  }]);
  assert.equal(duplicatePath.state.onExpectedPage, false); assert.equal(duplicatePath.ready, false);
  for (const id of bindingIds) {
    const missingAnchor = await assetState(assetNodes.filter(n => n.aid !== `window${assetPage.fields[id].automationIdRelative}`));
    assert.equal(missingAnchor.state.onExpectedPage, false); assert.equal(missingAnchor.ready, false);
  }
  for (const ids of [[], ['unknown'], ['bezeichnung', 'bezeichnung']]) {
    const invalid = await assetState(assetNodes, { ...assetPage, bindingFieldIds: ids });
    assert.equal(invalid.state.onExpectedPage, false); assert.equal(invalid.ready, false);
  }
  const allFieldsPage = { ...assetPage }; delete allFieldsPage.bindingFieldIds;
  const withoutPolicy = await assetState(assetNodes, allFieldsPage);
  assert.equal(withoutPolicy.state.onExpectedPage, false); assert.equal(withoutPolicy.ready, false);
  const foreignAssetPage = await assetState([knownNodes[0], knownNodes[1], { ...assetNodes[2], name: '1. Fahrzeug' }, knownNodes[3]]);
  assert.equal(foreignAssetPage.state.onExpectedPage, false); assert.equal(foreignAssetPage.ready, false);
  const entryAssetPage = assetProfile.pageObjectsCatalog.pages['gew_erfass.anlagevermoegen_wirtschaftsgut'];
  for (const title of ['1. Wirtschaftsgut', '2. Synthetic chair', '12. Synthetic desk']) {
    const renamedEntry = await assetState(assetNodes.map(n => n.i === 2 ? { ...n, name: title } : n), entryAssetPage);
    assert.equal(renamedEntry.state.onExpectedPage, true); assert.equal(renamedEntry.ready, true);
  }
  for (const title of ['0. Synthetic', '01. Synthetic', '2. ', '2.Synthetic', 'Synthetic']) {
    const invalidEntry = await assetState(assetNodes.map(n => n.i === 2 ? { ...n, name: title } : n), entryAssetPage);
    assert.equal(invalidEntry.state.onExpectedPage, false); assert.equal(invalidEntry.ready, false);
  }
  const foreignEntryFields = await assetState([knownNodes[0], knownNodes[1], { ...assetNodes[2], name: '2. Fahrzeug' }, knownNodes[3]], entryAssetPage);
  assert.equal(foreignEntryFields.state.onExpectedPage, false); assert.equal(foreignEntryFields.ready, false);
  const missing = await executeQtNativeKnownPageState(knownClient, { pageId: "missing" }, 5000, undefined, knownProfile);
  assert.equal(missing.kind, "not-found");

  const exhausted = nativeWildcard("?".repeat(1000));
  assert.throws(() => exhausted("x".repeat(20_000)), error => error.kind === "native-selector-limit");

  const positionHeadingNodes = knownNodes.slice(0, 3).map(node => node.i === 2
    ? { ...node, name: "Erlöse Lieferungen/Leistungen" } : { ...node });
  const guide = { ...knownNodes[3], type: "Group", aid: "window.ClientFrameSSE.GuideViewer", val: null, ro: null };
  const firstPositionChild = guide.i + 1;
  const positionNodes = rows => [...positionHeadingNodes, guide, ...rows.map(([type, name, y], index) => {
    const i = firstPositionChild + index;
    return { ...guide, i, p: guide.i, d: 2, rid: `42.42.4.${i}`, type, name, aid: `${guide.aid}.Synthetic${i}`, y };
  })];
  const draftPositionNodes = positionNodes([["Hyperlink", "»Synthetic draft« erfassen", 100], ["Text", "0,00", 100],
    ["Hyperlink", "»Synthetic draft« löschen", 100], ["Hyperlink", "Weitere Position erfassen", 180]]);
  const incompletePositions = await executeQtNativePositions(knownSnapshotClient(draftPositionNodes),
    { hwnd: 42, aktion: "list" }, 5000, undefined, knownProfile);
  const headerOnlyPositions = await executeQtNativePositions(knownSnapshotClient(positionHeadingNodes),
    { hwnd: 42, aktion: "list" }, 5000, undefined, knownProfile);
  assert.deepEqual([incompletePositions.ok, headerOnlyPositions.ok], [false, false],
    "A generic draft or header-only page was falsely reported as an empty inventory.");

  const completePositionNodes = positionNodes([["Hyperlink", "»Fahrzeugkosten« bearbeiten", 100],
    ["Custom", "»Fahrzeugkosten« bearbeiten", 100], ["Text", "100,00", 100],
    ["Hyperlink", "»Fahrzeugkosten« löschen", 100], ["Hyperlink", "»Arbeitszimmer« bearbeiten", 140],
    ["Text", "200,00", 140], ["Hyperlink", "Weitere Position erfassen", 200]]);
  const firstEdit = completePositionNodes[firstPositionChild];
  const firstAmount = completePositionNodes[firstPositionChild + 2];
  const firstDelete = completePositionNodes[firstPositionChild + 3];
  const firstDraft = draftPositionNodes[firstPositionChild];
  const positionsClient = knownSnapshotClient(completePositionNodes);
  const positions = await executeQtNativePositions(positionsClient, { hwnd: 42, aktion: "list" }, 5000, undefined, knownProfile);
  assert.deepEqual(positions, { ok: true, backend: "qt", positionen: ["Fahrzeugkosten", "Arbeitszimmer"], anzahl: 2,
    hinweis: null, nativeDurationMs: 2 });
  assert.equal((await executeQtNativePositions(positionsClient, { aktion: "add" }, 5000)).kind, "blocked");

  const emptyPositionNodes = positionNodes([["Text", "Sie haben noch keine Angaben erfasst", 100],
    ["Hyperlink", "Position erfassen", 120]]);
  const delayedPositionClient = snapshots => {
    const calls = [];
    return { calls, binding: knownClient.binding, request: async (operation, args, timeout, signal) => {
      assert.equal(operation, "accessibility_snapshot");
      assert.deepEqual(args, { maxNodes: 4000 });
      assert(timeout > 0 && timeout <= 5000);
      calls.push({ operation, timeout });
      const nodes = snapshots[Math.min(calls.length - 1, snapshots.length - 1)];
      return knownSnapshotClient(nodes).request(operation, args, timeout, signal);
    } };
  };
  const delayedEmpty = delayedPositionClient([positionHeadingNodes, emptyPositionNodes]);
  const readyEmpty = await executeQtNativePositions(delayedEmpty, { hwnd: 42 }, 5000, undefined, knownProfile);
  assert.equal(readyEmpty.ok, true); assert.deepEqual(readyEmpty.positionen, []);
  assert.equal(readyEmpty.nativeDurationMs, 4); assert.equal(delayedEmpty.calls.length, 2);
  assert(delayedEmpty.calls[1].timeout < delayedEmpty.calls[0].timeout, "A reread reset the request deadline.");
  const delayedRows = delayedPositionClient([positionHeadingNodes, draftPositionNodes, completePositionNodes]);
  assert.deepEqual((await executeQtNativePositions(delayedRows, { hwnd: 42 }, 5000, undefined, knownProfile)).positionen,
    positions.positionen);
  assert.equal(delayedRows.calls.length, 3);
  const neverReady = delayedPositionClient([draftPositionNodes]);
  assert.equal((await executeQtNativePositions(neverReady, { hwnd: 42 }, 5000, undefined, knownProfile)).kind,
    "position-inventory-incomplete");
  assert.equal(neverReady.calls.length, 20, "An incomplete inventory must stop after its bounded rereads.");
  const lowBudget = delayedPositionClient([positionHeadingNodes, emptyPositionNodes]);
  assert.equal((await executeQtNativePositions(lowBudget, { hwnd: 42 }, 2000, undefined, knownProfile)).kind,
    "position-inventory-incomplete");
  assert.equal(lowBudget.calls.length, 1, "A short remaining budget must not submit a doomed reread.");
  const truncatedInventory = delayedPositionClient([positionHeadingNodes, emptyPositionNodes]);
  const truncatedRead = truncatedInventory.request;
  truncatedInventory.request = async (...args) => {
    const response = await truncatedRead(...args);
    return { ...response, result: { ...response.result, stats: { ...response.result.stats, truncated: true } } };
  };
  assert.equal((await executeQtNativePositions(truncatedInventory, { hwnd: 42 }, 5000, undefined, knownProfile)).ok, false);
  assert.equal(truncatedInventory.calls.length, 1, "A truncated tree must not be polled.");
  for (const obstruction of [{ windowEnabled: false }, { modalBlocked: true }]) {
    const obstructed = delayedPositionClient([positionHeadingNodes, emptyPositionNodes]);
    const read = obstructed.request;
    obstructed.request = async (...args) => {
      const response = await read(...args);
      return { ...response, result: { ...response.result, ...(obstructed.calls.length === 2 ? obstruction : {}) } };
    };
    assert.equal((await executeQtNativePositions(obstructed, { hwnd: 42 }, 5000, undefined, knownProfile)).kind,
      "window-obstructed");
    assert.equal(obstructed.calls.length, 2, "An obstructed reread must prevent another request.");
  }
  const foreignPage = delayedPositionClient([knownNodes]);
  assert.equal((await executeQtNativePositions(foreignPage, { hwnd: 42 }, 5000, undefined, knownProfile)).ok, false);
  assert.equal(foreignPage.calls.length, 1, "A foreign page must not be polled.");
  const changedOverview = delayedPositionClient([positionHeadingNodes, emptyPositionNodes.map(node => node.i === 2
    ? { ...node, name: "Betriebsausgaben: Eigene Positionen" } : node)]);
  assert.equal((await executeQtNativePositions(changedOverview, { hwnd: 42 }, 5000, undefined, knownProfile)).ok, false);
  assert.equal(changedOverview.calls.length, 2, "Another valid overview must not replace the initial page binding.");
  const abortedInventory = new AbortController(), abortingClient = delayedPositionClient([draftPositionNodes]);
  const abortRead = abortingClient.request;
  abortingClient.request = async (...args) => { const result = await abortRead(...args); abortedInventory.abort(); return result; };
  await assert.rejects(executeQtNativePositions(abortingClient, { hwnd: 42 }, 5000, abortedInventory.signal, knownProfile),
    error => error.kind === "aborted" && error.outcomeUnknown === false);
  assert.equal(abortingClient.calls.length, 1, "Cancellation must prevent another snapshot.");
  const publicAbort = new AbortController(), publicAbortClient = delayedPositionClient([draftPositionNodes]);
  const publicAbortRead = publicAbortClient.request;
  publicAbortClient.request = async (...args) => {
    const response = await publicAbortRead(...args);
    setTimeout(() => publicAbort.abort(), 1);
    return response;
  };
  const publicAbortResult = await executeQtNativeOperation("positions", { hwnd: 42 },
    { qtNativeClient: publicAbortClient }, 5000, publicAbort.signal, knownProfile);
  assert.equal(publicAbortResult.kind, "aborted"); assert.equal(publicAbortResult.outcomeUnknown, false);
  assert.equal(publicAbortClient.calls.length, 1, "The executor must preserve cancellation during the delay.");
  const failedReread = delayedPositionClient([positionHeadingNodes, emptyPositionNodes]);
  const failedRead = failedReread.request;
  failedReread.request = async (...args) => {
    const response = await failedRead(...args);
    if (failedReread.calls.length === 2) throw new QtNativeTransportError("Synthetic read failure.", "native-incomplete");
    return response;
  };
  const failedRereadResult = await executeQtNativeOperation("positions", { hwnd: 42 },
    { qtNativeClient: failedReread }, 5000, undefined, knownProfile);
  assert.equal(failedRereadResult.kind, "native-incomplete"); assert.equal(failedReread.calls.length, 2);
  const positionCases = [
    { label: "complete", nodes: completePositionNodes, ok: true },
    { label: "blank leaf IDs", nodes: completePositionNodes.map(node => node.p === guide.i ? { ...node, aid: "" } : node), ok: true },
    { label: "foreign position with a similar ID", nodes: [...completePositionNodes,
      { ...firstDraft, i: completePositionNodes.length, rid: "42.42.4.999", p: 0, d: 1 }], ok: true },
    { label: "ambiguous guide", nodes: [...completePositionNodes, { ...guide, i: completePositionNodes.length }], ok: false },
    { label: "empty", nodes: emptyPositionNodes, ok: true },
    { label: "draft", nodes: draftPositionNodes, ok: false },
    { label: "named-plus-draft", nodes: [...completePositionNodes, ...draftPositionNodes.slice(firstPositionChild, firstPositionChild + 3)], ok: false },
    { label: "erfassen-only-draft", nodes: [...completePositionNodes, { ...firstDraft, y: 250 }], ok: false },
    ...["\n", "\r", "\u2028", "\u2029"].map(lineBreak => ({ label: `draft-line-break-${lineBreak.codePointAt(0)}`,
      nodes: [...completePositionNodes, { ...firstDraft, name: `»Synthetic${lineBreak}draft« erfassen`, y: 250 }], ok: false })),
    { label: "edit-final-line-break", nodes: completePositionNodes.map(node => node === firstEdit
      ? { ...node, name: node.name + "\n" } : node), ok: false },
    { label: "amount-final-line-break", nodes: completePositionNodes.map(node => node === firstAmount
      ? { ...node, name: node.name + "\n" } : node), ok: false },
    { label: "non-ascii-digits", nodes: completePositionNodes.map(node => node === firstAmount
      ? { ...node, name: "١٠٠,٠٠" } : node), ok: false },
    { label: "header-only", nodes: positionHeadingNodes, ok: false },
    { label: "unmatched-delete", nodes: [...completePositionNodes,
      { ...firstEdit, name: "»Unlisted« löschen" }], ok: false },
    { label: "blank-edit-label", nodes: completePositionNodes.map(node => node === firstEdit
      ? { ...node, name: "»« bearbeiten" } : node), ok: false },
    { label: "duplicate-edit", nodes: [...completePositionNodes, firstEdit], ok: false },
    { label: "duplicate-delete", nodes: [...completePositionNodes, firstDelete], ok: false },
    { label: "disabled-edit", nodes: completePositionNodes.map(node => node === firstEdit
      ? { ...node, on: false } : node), ok: false },
    { label: "missing-amount", nodes: completePositionNodes.filter(node => node !== firstAmount), ok: false },
    { label: "ambiguous-amount", nodes: [...completePositionNodes, firstAmount], ok: false },
    { label: "foreign-body", nodes: emptyPositionNodes.map(node => ({ ...node,
      aid: node.aid.replace(".GuideViewer", ".HelpViewer") })), ok: false },
    { label: "wrong-case-guide", nodes: emptyPositionNodes.map(node => ({ ...node,
      aid: node.aid.replace(".GuideViewer", ".guideviewer") })), ok: false },
    { label: "empty-create-not-ready", nodes: emptyPositionNodes.filter(node => node.name !== "Position erfassen"), ok: false },
    { label: "extra-empty-message", nodes: [...completePositionNodes, emptyPositionNodes[firstPositionChild]], ok: false },
    { label: "wrong-heading", nodes: completePositionNodes, heading: "Foreign page", ok: false },
    { label: "expense", nodes: completePositionNodes, heading: "Betriebsausgaben: Eigene Positionen", ok: true },
    ...["truncated", "err", "cyc", "valErr", "depthLimited"].map(flag => ({ label: flag,
      nodes: completePositionNodes, stats: { ...stats, [flag]: 1 }, ok: false })),
    { label: "missing-stats", nodes: completePositionNodes, stats: null, ok: false },
  ];
  const positionInputs = positionCases.map(test => ({ helper: "positionInventory", nodes: test.nodes,
    stats: "stats" in test ? test.stats : stats, heading: test.heading ?? "Erlöse Lieferungen/Leistungen" }));
  const positionProjections = positionInputs.map(test => readPositionInventory(test.nodes, test.stats ?? undefined,
    test.heading, test.allowedHeadings));
  for (const [index, test] of positionCases.entries()) assert.equal(positionProjections[index].ok, test.ok, test.label);
  assert.equal(positionProjections[positionCases.findIndex(test => test.label === "erfassen-only-draft")].error,
    "Die Uebersicht enthaelt eine unvollstaendige oder nicht lesbare Position; kein vollstaendiges Inventar.");
  const positionOracle = await pageProjectionOracle([], [], {}, positionInputs);
  assert.deepEqual(positionProjections, positionOracle.helpers,
    "Native and actual worker inventory parsers disagree on complete, partial or rejected business states.");
  const emptyPositions = await executeQtNativePositions(knownSnapshotClient(emptyPositionNodes),
    { hwnd: 42 }, 5000, undefined, knownProfile);
  assert.equal(emptyPositions.ok, true); assert.deepEqual(emptyPositions.positionen, []); assert.equal(emptyPositions.anzahl, 0);
  assert.equal(emptyPositions.hinweis, "Die vollstaendig gelesene Uebersicht enthaelt keine Positionen.");
  const positionHeaderRetired = { ...completePositionNodes[2], i: completePositionNodes.length, p: 1,
    rid: `42.42.4.${completePositionNodes.length}`, name: "Retired label", on: false, w: 0, h: 0, y: -10 };
  const positionsWithRetiredHeader = await executeQtNativePositions(knownSnapshotClient([...completePositionNodes, positionHeaderRetired]),
    { hwnd: 42 }, 5000, undefined, knownProfile);
  assert.deepEqual(positionsWithRetiredHeader.positionen, positions.positionen);
  const positionsWithExtraHeader = [...completePositionNodes,
    { ...positionHeaderRetired, on: true, w: 200, h: 20, y: 30 }];
  const expensePositionNodes = completePositionNodes.map(node => node.i === 2
    ? { ...node, name: "Betriebsausgaben: Eigene Positionen" } : node);
  const expensePositions = await executeQtNativePositions(knownSnapshotClient(expensePositionNodes),
    { hwnd: 42 }, 5000, undefined, knownProfile);
  assert.deepEqual(expensePositions.positionen, ["Fahrzeugkosten", "Arbeitszimmer"]);
  const positionOperations = [completePositionNodes, emptyPositionNodes, expensePositionNodes, positionsWithExtraHeader,
    [...completePositionNodes, positionHeaderRetired],
    completePositionNodes.map(node => node.i === 2 ? { ...node, on: false } : node),
    [...completePositionNodes, { ...positionHeaderRetired, on: true, w: 0, h: 0, y: -10 }],
    [...completePositionNodes, { ...positionHeaderRetired, on: false, w: 200, h: 20, y: -10 }],
    [...completePositionNodes, { ...positionHeaderRetired, on: true, w: 200, h: 20, y: 10, x: -10 }],
  ].map(nodes => ({ operation: "positions", args: { hwnd: 42 },
      nodes, rect, stats: { ...stats, n: nodes.length }, windows: pageWindows.slice(0, 1) }));
  const operationsOracle = await pageProjectionOracle(positionOperations);
  for (const [index, test] of positionOperations.entries()) {
    const result = await executeQtNativeOperation("positions", test.args,
      { qtNativeClient: knownSnapshotClient(test.nodes) }, 5000, undefined, knownProfile);
    const { backend, nativeDurationMs, ...projection } = result;
    assert.equal(backend, "qt"); assert.equal(nativeDurationMs, result.ok ? 2 : undefined);
    assert.deepEqual(projection, operationsOracle.results[index], `positions operation ${index}`);
  }
  const truncatedPositionClient = { ...positionsClient, request: async (...args) => {
    const reply = await positionsClient.request(...args); reply.result.stats.truncated = true; return reply;
  } };
  assert.equal((await executeQtNativePositions(truncatedPositionClient, { hwnd: 42 }, 5000, undefined, knownProfile)).kind,
    "position-inventory-incomplete");
  assert.equal(incompletePositions.kind, "position-inventory-incomplete");
  assert.equal(headerOnlyPositions.kind, "position-inventory-incomplete");

  const ustvaNodes = [];
  const ustvaNode = (type, name, x, y, extra = {}) => {
    const i = ustvaNodes.length;
    const p = extra.p ?? 0;
    ustvaNodes.push({ i, p: i === 0 ? -1 : p, d: i === 0 ? 0 : p === 0 ? 1 : 2, type, name,
      aid: `window.RedThreadContent.Node${i}`, rid: i === 0 ? "42.42" : `42.42.4.${i}`,
      x, y, w: 180, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
    return i;
  };
  ustvaNode("Group", "", 0, 0, { w: 1000, h: 600, aid: "window.centralWidget" });
  ustvaNode("Tree", "Navigation", 0, 0, { w: 200 });
  const ustvaLibrary = ustvaNode("Group", "", 800, 0, { w: 200, h: 600,
    aid: "window.centralWidget.SearchSplitter.TopLevelHSplitter.LibraryFrameSSE" });
  const ustvaHeader = ustvaNode("Group", "", 220, 0, { aid: "window.ClientFrameSSE.ClientHeader" });
  ustvaNode("Text", "Umsatzsteuer-Voranmeldungen 2025", 220, 20, { p: ustvaHeader });
  ustvaNode("Text", "Voranmeldezeitraum", 220, 100);
  ustvaNode("ComboBox", "", 500, 100, { val: "monatlich", ro: false,
    aid: "window.AuswahlAnmeldezeitraum.Zeitraum.Combobox" });
  ustvaNode("Text", "Auswahl Monat", 220, 130);
  ustvaNode("ComboBox", "", 500, 130, { val: "Juni", ro: false,
    aid: "window.AuswahlAnmeldezeitraum.AuswahlMonat.Combobox" });
  ustvaNode("Text", "Beträge für die Umsatzsteuer-Voranmeldung manuell erfassen", 220, 160);
  ustvaNode("CheckBox", "", 700, 160, { checked: true, ro: false,
    aid: "window.RahmenWerteUebersicht.ManuelleEingabe" });
  ustvaNode("Button", "ELSTER versenden", 600, 300);
  const settlementGroup = ustvaNode("Group", "", 220, 220, { aid: "window.Settlement" });
  ustvaNode("Text", "Umsatzsteuerzahllast", 220, 220,
    { p: settlementGroup, w: 481, aid: "window.Settlement.Caption" });
  ustvaNode("Edit", "", 700, 220,
    { p: settlementGroup, val: "231,45", ro: true, aid: "window.Settlement.Wert" });
  const reductionGroup = ustvaNode("Group", "", 400, 210, { aid: "window.Reduction" });
  ustvaNode("Text", "Minderung der Bemessungsgrundlage", 400, 210,
    { p: reductionGroup, w: 350, aid: "window.Reduction.Caption" });
  ustvaNode("Edit", "", 760, 210,
    { p: reductionGroup, val: "0,00", ro: false, aid: "window.Reduction.Wert" });
  const ustvaStats = { ...stats, n: ustvaNodes.length };
  const ustvaClientFor = (nodes = ustvaNodes, windows = pageWindows.slice(0, 1), selectedStats = { ...ustvaStats, n: nodes.length }) => {
    // The native walker numbers its emitted nodes consecutively. Removing a
    // column from a fixture must also update node and parent indexes.
    const indexes = new Map(nodes.map((node, index) => [node.i, index]));
    assert.equal(indexes.size, nodes.length);
    const snapshotNodes = nodes.map((node, i) => {
      assert(node.p < 0 || indexes.has(node.p), "Synthetic native parent must still exist.");
      return { ...node, i, p: node.p < 0 ? -1 : indexes.get(node.p) };
    });
    return {
    binding: { hwnd: 42, pid: 99 }, request: async operation => {
    if (operation === "window_inventory") {
      return { durationMs: 1, result: { ok: true, windows, visibleWindowCount: windows.length,
        productWindowCount: windows.length, untitledWindows: [] } };
    }
    assert.equal(operation, "accessibility_snapshot");
    return { durationMs: 4, result: { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: 42,
      windowRect: { x: 0, y: 0, w: 1000, h: 600 }, windowEnabled: true, modalBlocked: false,
      exactMatches: {}, nodes: snapshotNodes, stats: selectedStats } };
    } };
  };
  const ustvaClient = ustvaClientFor();
  const ustva = await executeQtNativeOperation("ustva_read", { hwnd: 42 }, { qtNativeClient: ustvaClient },
    5000, undefined, loadProductProfile("2025"));
  assert.equal(ustva.ok, true, JSON.stringify(ustva));
  assert.equal(ustva.backend, "qt");
  assert.equal(ustva.nativeDurationMs, 5);
  assert.equal(ustva.pageKind, "overview");
  assert.equal(ustva.taxYear, 2025);
  assert.deepEqual(ustva.period, { frequency: "monthly", frequencyDisplay: "monatlich", selector: "month", key: "june", display: "Juni" });
  assert.equal(ustva.flags.manual_input, true);
  assert.equal(ustva.transmission.blockedByApi, true);
  assert.equal(ustva.transmission.uiGuardObserved, true);
  assert.equal(ustva.amounts.settlement.cents, 23145);
  assert.equal(ustva.amounts.reductionTaxableBase.cents, 0);
  const ustvaOracle = await pageProjectionOracle([{ operation: "page", args: {}, nodes: ustvaNodes,
    rect: { x: 0, y: 0, w: 1000, h: 600 }, stats: ustvaStats, windows: pageWindows.slice(0,1) }]);
  const { backend: ustvaBackend, nativeDurationMs: ustvaDuration, ...ustvaProjection } = ustva;
  assert.deepEqual(ustvaProjection, normalizeUstvaCurrentPage(ustvaOracle.results[0]));

  const warning = { ...ustvaNodes[0], i: ustvaNodes.length, p: ustvaLibrary, d: 2, type: "TreeItem",
    name: "Synthetic UStVA warning " + "x".repeat(100), x: 790, y: 100, aid: "window.ValidationPreview", rid: "42.42.4.900" };
  const warnedUstva = await executeQtNativeOperation("ustva_read", { hwnd: 42 },
    { qtNativeClient: ustvaClientFor([...ustvaNodes, warning]) }, 5000, undefined, loadProductProfile("2025"));
  assert.equal(warnedUstva.ok, true);
  assert.equal(warnedUstva.blocked, true, "Native UStVA silently cleared an observed checker warning.");
  assert.deepEqual(warnedUstva.messages, [warning.name]);
  const unknownUstvaWindow = { ...pageWindows[0], hwnd: 84, order: 84, title: "Synthetic unknown dialog", w: 300, h: 200 };
  const obstructedUstva = await executeQtNativeOperation("ustva_read", { hwnd: 42 },
    { qtNativeClient: ustvaClientFor(ustvaNodes, [pageWindows[0], unknownUstvaWindow]) },
    5000, undefined, loadProductProfile("2025"));
  assert.equal(obstructedUstva.ok, false);
  assert.equal(obstructedUstva.kind, "dialog-open");
  assert.equal(Object.hasOwn(obstructedUstva, "amounts"), false);
  const cutUstva = await executeQtNativeOperation("ustva_read", { hwnd: 42 },
    { qtNativeClient: ustvaClientFor(ustvaNodes, undefined, { ...ustvaStats, truncated: true }) },
    5000, undefined, loadProductProfile("2025"));
  assert.equal(cutUstva.ok, false);
  assert.equal(cutUstva.kind, "native-incomplete");
  assert.equal(Object.hasOwn(cutUstva, "amounts"), false);
  for (const columnNodes of [ustvaNodes.filter(node => node.i !== ustvaLibrary),
    ustvaNodes.map(node => node.i === ustvaLibrary ? { ...node, w: 0, h: 0 } : node),
  ]) {
    const missingStatus = await executeQtNativeOperation("ustva_read", { hwnd: 42 },
      { qtNativeClient: ustvaClientFor(columnNodes) }, 5000, undefined, loadProductProfile("2025"));
    assert.equal(missingStatus.ok, false);
    assert.equal(missingStatus.kind, "ustva-incomplete", JSON.stringify(missingStatus));
    assert.equal(Object.hasOwn(missingStatus, "amounts"), false);
  }
  const dispatchRoot = mkdtempSync(join(tmpdir(), "sse-ustva-native-dispatch-"));
  try {
    const nativeExecute = createApiExecutor({ host: "127.0.0.1", port: 1, profileId: "2025",
      configPath: join(dispatchRoot, "config.json"), caseDir: dispatchRoot,
      workspaceDir: dispatchRoot, resultDir: dispatchRoot,
    }, async () => { throw new Error("Native UStVA must not dispatch a private UIA worker."); }, { qtNativeClient: ustvaClientFor() });
    assert.equal((await nativeExecute("ustva_read", { hwnd: 42 }, 5000)).ok, true);

    writeFileSync(join(dispatchRoot, "synthetic.Gew2025"), "synthetic native preparation fixture");
    const caseBinding = { hwnd: 42, expectedCaseRef: "cases:synthetic.Gew2025", expectedCaseHash: "a".repeat(64) };
    const preparations = [
      ["ustva_select_period", { ...caseBinding, selector: "month", value: "july", expectedCurrent: "april" }, "precondition-failed"],
      ["ustva_set_flag", { ...caseBinding, flag: "corrected", value: true, expectedBefore: false, expectedAfter: true }, "case-mismatch"],
      ["ustva_change_value", { ...caseBinding, field: "input_tax_adjustment", value: "1,00", expectedBefore: "0,00", expectedAfter: "1,00" }, "case-mismatch"],
      ["ustva_open_section", { section: "input_tax", hwnd: 42 }, "stale-window"],
      ["ustva_change_value", { field: "taxable_19_base", value: "1,00", expectedBefore: "0,00", expectedAfter: "1,00",
        ...caseBinding, manualInputConfirmed: true, acknowledgeSharedManualAmounts: true,
        expectedPage: "Umsatzsteuer-Voranmeldungen 2025" }, "case-mismatch"],
    ];
    for (const provider of ["qtNativeClient", "qtNativeClientFor"]) {
      const createPreparation = selectedNodes => {
        const workerCalls = [];
        const client = ustvaClientFor(selectedNodes);
        const request = client.request;
        client.request = (operation, ...args) => ({
          window_context: async () => ({ durationMs: 1, result: { ok: true, boundMain: false, windows: [] } }),
        }[operation] ?? request)(operation, ...args);
        const execute = createApiExecutor({ host: "127.0.0.1", port: 1, profileId: "2025",
          configPath: join(dispatchRoot, "config.json"), caseDir: dispatchRoot,
          workspaceDir: dispatchRoot, resultDir: dispatchRoot,
        }, async operation => { workerCalls.push(operation); return { ok: true, verified: true }; },
        { [provider]: provider === "qtNativeClient" ? client : async () => client });
        return { execute, workerCalls };
      };
      // Complete reads reach the native follow-up guards. Neither a stale
      // binding nor an incomplete read may be handed to the Worker.
      for (const [operation, args, expectedGuard] of preparations) {
        const complete = createPreparation(ustvaNodes);
        const guarded = await complete.execute(operation, args, 5000);
        assert.equal(guarded.ok, false, JSON.stringify(guarded));
        assert.equal(guarded.kind, expectedGuard, JSON.stringify(guarded));
        assert.deepEqual(complete.workerCalls, []);
      }
      for (const columnNodes of [ustvaNodes.filter(node => node.i !== ustvaLibrary),
        ustvaNodes.map(node => node.i === ustvaLibrary ? { ...node, w: 0, h: 0 } : node),
      ]) {
        const publicPage = createPreparation(columnNodes);
        assert.equal((await publicPage.execute("page", { hwnd: 42 }, 5000)).ok, true,
          "The private UStVA requirement must not change a public page read.");
        assert.deepEqual(publicPage.workerCalls, []);
        for (const [operation, args] of preparations) {
          const incomplete = createPreparation(columnNodes);
          const refused = await incomplete.execute(operation, args, 5000);
          assert.equal(refused.ok, false, `${provider}: ${operation} ignored incomplete status`);
          assert.equal(refused.kind, "ustva-incomplete");
          assert.equal(Object.hasOwn(refused, "amounts"), false);
          assert.deepEqual(incomplete.workerCalls, [], `${provider}: ${operation} dispatched a mutation after incomplete status`);
        }
      }
    }
  } finally { rmSync(dispatchRoot, { recursive: true, force: true }); }

  const receiptNodes = [];
  const receiptNode = (type, name, aid, x, y, extra = {}) => {
    const i = receiptNodes.length;
    receiptNodes.push({ i, p: i === 0 ? -1 : 0, d: i === 0 ? 0 : 1,
      type, name, aid, rid: i === 0 ? "42.84" : `42.84.4.${i + 1}`,
      x, y, w: 80, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
  };
  receiptNode("Group", "", "receipt", 0, 0, { w: 1000, h: 600 });
  receiptNode("Button", "Neuer Beleg", "receipt.btn_new", 0, 0);
  receiptNode("Button", "Mehrere Belege", "receipt.btn_newPopup", 90, 0);
  receiptNode("Button", "Home", "receipt.pushButton_home", 180, 0);
  receiptNode("Table", "", "receipt.tableWidget_mainTabel", 0, 100, { w: 900, h: 300 });
  receiptNode("Text", "MEINE BELEGE (1)", "receipt.label_infoText1", 0, 70);
  receiptNode("Edit", "", "receipt.widget_mainWindowInfoBar.frame_container.lineEdit_suche", 500, 70, { val: "" });
  ["", "", "Bezeichnung", "Typ", "Datum", "Erstellt", "Geändert", "Ungelesen", "Nummer"].forEach((name, column) =>
    receiptNode("Header", name, "receipt.tableWidget_mainTabel", column * 80, 100));
  for (let column = 0; column < 9; column += 1) {
    receiptNode("DataItem", column === 2 ? "Synthetic receipt*" : column === 8 ? "DOC-1" : "",
      "receipt.tableWidget_mainTabel", column * 80, 140, { selected: column === 2 });
  }
  const mainNodes = [{ ...knownNodes[0] }, { ...knownNodes[4], i: 1, on: false }];
  const receiptStats = { ...stats, n: receiptNodes.length };
  const processWindows = [
    { hwnd: 42, order: 42, pid: 99, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025", x: 0, y: 0, w: 1000, h: 600,
      minimized: false, hung: false },
    { hwnd: 84, order: 84, pid: 99, class: "Qt692QWindowIcon", title: "BelegManager", x: 100, y: 100, w: 800, h: 500,
      minimized: false, hung: false },
  ];
  const receiptClient = { binding: { hwnd: 42, pid: 99 }, request: async (operation, args) => {
    assert.equal(operation, "accessibility_snapshot");
    const tool = args.toolTitle === "BelegManager";
    if (tool) {
      assert(args.aidSuffixes.includes(".tableWidget_mainTabel"));
      assert(args.aidSuffixes.includes(".label_infoText1"));
    } else {
      assert.deepEqual(args.aidSuffixes, [".MainToolBar.tb_sichern"]);
    }
    const selectedNodes = tool ? receiptNodes : mainNodes;
    return { durationMs: tool ? 5 : 2, result: { ok: true, controllerBound: true, scope: "qt-accessibility-content",
      hwnd: tool ? 84 : 42, windowRect: { x: 0, y: 0, w: 1000, h: 600 }, windowEnabled: true,
      ...(args.tableProof ? { tableProof: receiptGridFixture(selectedNodes) } : {}), modalBlocked: false, exactMatches: {}, nodes: selectedNodes,
      stats: { ...(tool ? receiptStats : stats), n: selectedNodes.length } } };
  } };
  const startNodes = [
    { ...receiptNodes[0] },
    { ...receiptNodes[1], i: 1, aid: "receipt.btn_neuenBelegAnlegen", name: "Neuen Beleg anlegen", rid: "42.84.4.50" },
    { ...receiptNodes[2], i: 2, aid: "receipt.btn_mehrereBelegeAnlegen", name: "Mehrere Belege anlegen", rid: "42.84.4.51" },
    { ...receiptNodes[3], i: 3, aid: "receipt.btn_alleBelegeAnzeigen", name: "Alle Belege anzeigen", rid: "42.84.4.52" },
  ];
  const actionPages = [startNodes, startNodes, startNodes, receiptNodes];
  let actionPresses = 0;
  const actionClient = { binding: { hwnd: 42, pid: 99 },
    request: async (operation, args) => {
      if (operation === "window_inventory") {
        assert.deepEqual(args, {});
        return { durationMs: 1, result: { ok: true, windows: processWindows, visibleWindowCount: processWindows.length, productWindowCount: processWindows.length,
          untitledWindows: [] } };
      }
      assert.equal(operation, "accessibility_snapshot");
      const tool = args.toolTitle === "BelegManager";
      const selectedNodes = tool ? actionPages.shift() : mainNodes;
      assert.equal(args.tableProof, undefined, "Receipt control actions must not read the full model");
      return { durationMs: 2, result: { ok: true, controllerBound: true, scope: "qt-accessibility-content",
        hwnd: tool ? 84 : 42, windowRect: { x: 0, y: 0, w: 1000, h: 600 }, windowEnabled: true,
        ...(args.tableProof ? { tableProof: receiptGridFixture(selectedNodes) } : {}), modalBlocked: false, exactMatches: {}, nodes: selectedNodes,
        stats: { ...stats, n: selectedNodes.length } } };
    },
    requestAcknowledged: async (operation, args) => {
      assert.equal(operation, "accessibility_action");
      assert.equal(args.toolTitle, "BelegManager");
      assert.equal(args.aid, "receipt.btn_alleBelegeAnzeigen");
      assert.equal(args.expectedName, "Alle Belege anzeigen");
      actionPresses++;
      return { durationMs: 3, mutationAckMs: 1, receiptAcknowledged: true,
        result: { ok: true, mutationAttempted: true } };
    },
  };
  const action = await executeQtNativeOperation("receipt_manager_action", { actionId: "showAllReceipts" },
    { qtNativeClient: actionClient }, 5000, undefined, loadProductProfile("2025"));
  assert.equal(action.ok, true, JSON.stringify(action));
  assert.equal(actionPresses, 1);
  assert.equal(actionPages.length, 0);
  assert.equal(action.nativeDurationMs, 17);
  assert.equal(action.backend, "qt");
  assert.equal(action.stateBefore, "start");
  assert.equal(action.stateAfter, "list");
  assert.equal(action.physicalInputUsed, false);
  assert.equal(action.foregroundLeaseUsed, false);
  assert.equal(action.verified, true);
  assert.equal(action.windowSetUnchanged, true);
  assert.match(action.windowSetFingerprintBefore, /^[A-F0-9]{64}$/u);
  assert.equal(action.windowSetFingerprintAfter, action.windowSetFingerprintBefore);
  assert.equal(action.clickBinding.method, "qt-accessibility-press");
  let timeoutMutationDispatched = false;
  const timeoutActionClient = {
    binding: { hwnd: 42, pid: 99 },
    request: async (operation, args) => {
      if (operation === "window_inventory") {
        return { durationMs: 1, result: { ok: true, windows: processWindows, visibleWindowCount: processWindows.length, productWindowCount: processWindows.length,
          untitledWindows: [] } };
      }
      assert.equal(operation, "accessibility_snapshot");
      const tool = args.toolTitle === "BelegManager";
      if (tool && timeoutMutationDispatched) {
        throw new QtNativeTransportError("Synthetic postcondition timeout.", "native-timeout", true);
      }
      const selectedNodes = tool ? startNodes : mainNodes;
      return { durationMs: 2, result: { ok: true, controllerBound: true, scope: "qt-accessibility-content",
        hwnd: tool ? 84 : 42, windowRect: { x: 0, y: 0, w: 1000, h: 600 }, windowEnabled: true,
        ...(args.tableProof ? { tableProof: receiptGridFixture(selectedNodes) } : {}), modalBlocked: false, exactMatches: {}, nodes: selectedNodes,
        stats: { ...stats, n: selectedNodes.length } } };
    },
    requestAcknowledged: async () => {
      timeoutMutationDispatched = true;
      return { durationMs: 3, mutationAckMs: 1, receiptAcknowledged: true,
        result: { ok: true, mutationAttempted: true } };
    },
  };
  const timedOutAction = await executeQtNativeOperation("receipt_manager_action", { actionId: "showAllReceipts" },
    { qtNativeClient: timeoutActionClient }, 5000, undefined, loadProductProfile("2025"));
  assert.equal(timedOutAction.ok, false, JSON.stringify(timedOutAction));
  assert.equal(timedOutAction.kind, "native-timeout");
  assert.equal(timedOutAction.outcomeUnknown, true);
  assert.equal(timedOutAction.mutationStarted, true);
  assert.equal(timedOutAction.cleanupRequired, true);
  assert.equal(timedOutAction.resultingState, "unknown");
  assert.equal(timedOutAction.verified, false);
  assert.match(timedOutAction.error, /Do not replay/u);
  assert.equal(timedOutAction.clickBinding.method, "qt-accessibility-press");
  const receipts = await executeQtNativeOperation("receipt_manager_list", { filter: { draft: true }, limit: 1 },
    { qtNativeClient: receiptClient }, 5000, undefined, loadProductProfile("2025"));
  assert.equal(receipts.ok, true, JSON.stringify(receipts));
  assert.equal(receipts.backend, "qt");
  assert.equal(receipts.pid, 99);
  assert.equal(receipts.mainHwnd, 42);
  assert.equal(receipts.managerHwnd, 84);
  assert.equal(receipts.state, "list");
  assert.equal(receipts.count, 1);
  assert.equal(receipts.rowsComplete, true);
  assert.equal(receipts.draftCount, 1);
  assert.equal(receipts.matchedCount, 1);
  assert.equal(receipts.matchesComplete, true);
  assert.equal(receipts.matches[0].title, "Synthetic receipt*");
  assert.equal(receipts.matches[0].documentNumber, "DOC-1");
  assert.equal(receipts.rows[0].selected, true);
  assert.equal(receipts.ungespeichert, false);
  assert.equal(receipts.physicalInputUsed, false);
  assert.equal(receipts.nativeDurationMs, 7);
  assert.match(receipts.stateFingerprint, /^[A-F0-9]{64}$/u);
  assert.match(receipts.listFingerprint, /^[A-F0-9]{64}$/u);
  assert.match(receipts.rows[0].rowFingerprint, /^[A-F0-9]{64}$/u);
  assert.match(receipts.rows[0].contentFingerprint, /^[A-F0-9]{64}$/u);
  const detailNodes = receiptNodes.map(node => ({ ...node }));
  const detailNode = (type, name, aid, extra = {}) => {
    const i = detailNodes.length;
    detailNodes.push({ i, p: 0, d: 1, type, name, aid, rid: `42.84.4.${i + 100}`,
      x: 100, y: 200 + i, w: 200, h: 20, on: true, val: null, ro: null,
      checked: null, selected: null, scroll: null, ...extra });
  };
  detailNode("Edit", "", "receipt.widget_detailPanel.lineEdit_detailsTitle", { val: "Synthetic receipt", ro: false });
  detailNode("Edit", "", "receipt.widget_detailPanel.dateEdit_datum.AAVDateLineEdit", { val: "01.02.2026", ro: false });
  detailNode("Edit", "", "receipt.widget_detailPanel.lineEdit_belegNummer", { val: "DOC-1", ro: false });
  detailNode("Edit", "", "receipt.widget_detailPanel.lineEdit_betrag", { val: "12,34", ro: false });
  detailNode("Edit", "", "receipt.widget_detailPanel.comboBox_umsatzsteuer.QLineEdit", { val: "19 %", ro: false });
  detailNode("CheckBox", "Netto", "receipt.widget_detailPanel.checkBox_netto", { checked: true });
  detailNode("Edit", "", "receipt.widget_detailPanel.textEdit_notiz", { val: "Synthetic note", ro: false });
  detailNode("Button", "Detailansicht  schließen", "receipt.widget_detailPanel.pushButton_detailsClose");
  let detailState = "list";
  const detailActions = [];
  const detailClient = { binding: { hwnd: 42, pid: 99 },
    request: async (operation, args) => {
      if (operation === "window_inventory") {
        assert.deepEqual(args, {});
        return { durationMs: 1, result: { ok: true, windows: processWindows, visibleWindowCount: processWindows.length, productWindowCount: processWindows.length,
          untitledWindows: [] } };
      }
      assert.equal(operation, "accessibility_snapshot");
      const tool = args.toolTitle === "BelegManager";
      if (tool && args.aidContains) assert.deepEqual(args.aidContains, [".widget_detailPanel."]);
      const selectedNodes = tool ? (detailState === "detail" ? detailNodes : receiptNodes) : mainNodes;
      return { durationMs: 2, result: { ok: true, controllerBound: true, scope: "qt-accessibility-content",
        hwnd: tool ? 84 : 42, windowRect: { x: 0, y: 0, w: 1000, h: 600 }, windowEnabled: true,
        ...(args.tableProof ? { tableProof: receiptGridFixture(selectedNodes) } : {}), modalBlocked: false, exactMatches: {}, nodes: selectedNodes,
        stats: { ...stats, n: selectedNodes.length } } };
    },
    requestAcknowledged: async (operation, args) => {
      assert.equal(operation, "accessibility_action");
      detailActions.push(args.action);
      if (args.action === "activate-table-cell") {
        assert.equal(args.rid, receipts.rows[0].rowRid);
        assert.equal(args.expectedName, "Synthetic receipt*");
        detailState = "detail";
      } else {
        assert.equal(args.action, "press");
        assert(args.aid.endsWith(".pushButton_detailsClose"));
        detailState = "list";
      }
      return { durationMs: 3, mutationAckMs: 1, receiptAcknowledged: true,
        result: { ok: true, mutationAttempted: true } };
    },
  };
  const detailRead = await executeQtNativeOperation("receipt_manager_read", {
    rowRid: receipts.rows[0].rowRid,
    rowFingerprint: receipts.rows[0].rowFingerprint,
    expectedListFingerprint: receipts.listFingerprint,
  }, { qtNativeClient: detailClient }, 5000, undefined, loadProductProfile("2025"));
  assert.equal(detailRead.ok, true, JSON.stringify(detailRead));
  assert.equal(detailRead.backend, "qt");
  assert.equal(detailRead.valuesComplete, true);
  assert.deepEqual(detailRead.values, { title: "Synthetic receipt", date: "2026-02-01", documentNumber: "DOC-1",
    amount: "12,34", vatRate: "19", net: true, note: "Synthetic note" });
  assert.match(detailRead.detailFingerprint, /^[A-F0-9]{64}$/u);
  assert.equal(detailRead.semanticListUnchanged, true);
  assert.equal(detailRead.detailIdentityMatchesTarget, true);
  assert.equal(detailRead.physicalInputUsed, false);
  assert.equal(detailRead.foregroundLeaseUsed, false);
  assert.equal(detailRead.verified, true);
  assert.equal(detailRead.clickBinding.method, "qt-table-cell-activate");
  assert.equal(detailRead.closeBinding.method, "qt-accessibility-press");
  assert.deepEqual(detailActions, ["activate-table-cell", "press"]);

  async function readTransition({ openingPolls = 0, narrowPolls = 0, neverRestored = false, panelStaysOpen = false,
    foreignCell = false, truncated = false } = {}) {
    detailState = "list"; detailActions.length = 0;
    let remaining = narrowPolls;
    const client = { ...detailClient,
      request: async (operation, args) => {
        const measurement = await detailClient.request(operation, args);
        if (operation !== "accessibility_snapshot" || args.toolTitle !== "BelegManager") return measurement;
        if (detailActions.length === 1 && openingPolls > 0) {
          openingPolls--;
          return { ...measurement, result: { ...measurement.result, nodes: receiptNodes,
            tableProof: receiptGridFixture(receiptNodes), stats: { ...stats, n: receiptNodes.length } } };
        }
        if (!detailActions.includes("press")) return measurement;
        const narrow = neverRestored || remaining-- > 0;
        const selectedNodes = measurement.result.nodes.map(node => {
          if (!node.aid.endsWith(".tableWidget_mainTabel")) return node;
          if (narrow && ["Header", "DataItem"].includes(node.type) && node.x >= 240) return { ...node, w: 0, h: 0 };
          if (foreignCell && node.type === "DataItem" && node.x === 320) return { ...node, name: "Foreign value" };
          return node;
        });
        return { ...measurement, result: { ...measurement.result, nodes: selectedNodes,
          stats: { ...measurement.result.stats, truncated } } };
      },
      requestAcknowledged: async (operation, args) => {
        const reply = await detailClient.requestAcknowledged(operation, args);
        if (panelStaysOpen && args.action === "press") detailState = "detail";
        return reply;
      },
    };
    const result = await executeQtNativeOperation("receipt_manager_read", {
      rowRid: receipts.rows[0].rowRid, rowFingerprint: receipts.rows[0].rowFingerprint,
      expectedListFingerprint: receipts.listFingerprint, waitMs: neverRestored || panelStaysOpen || foreignCell || truncated ? 100 : 1000,
    }, { qtNativeClient: client }, 5000, undefined, loadProductProfile("2025"));
    assert.deepEqual(detailActions, ["activate-table-cell", "press"], "A restore read cannot repeat the close or selection");
    return result;
  }
  const delayedReceiptRead = await readTransition({ openingPolls: 2, narrowPolls: 2 });
  assert.equal(delayedReceiptRead.ok, true);
  assert.equal(delayedReceiptRead.listFingerprint, receipts.listFingerprint);
  assert.equal(delayedReceiptRead.row.cells.length, 9);
  const incompleteReceiptRead = await readTransition({ neverRestored: true });
  assert.equal(incompleteReceiptRead.ok, false);
  assert.equal(incompleteReceiptRead.semanticListUnchanged, false);
  const unclosedReceiptRead = await readTransition({ panelStaysOpen: true });
  assert.equal(unclosedReceiptRead.ok, false);
  assert.equal(unclosedReceiptRead.dialogFreeAfter, false);
  assert.equal((await readTransition({ foreignCell: true })).ok, false);
  assert.equal((await readTransition({ truncated: true })).ok, false);
}
