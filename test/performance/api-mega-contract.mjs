import assert from "node:assert/strict";
import { readUstvaViewport, assertUstvaFieldVisible } from "../ustva-viewport.mjs";
import { runInNewContext } from "node:vm";
import { megaRouteFailures } from "./api-mega-execution-traces.mjs";
import { sanitizeNativePositionDiagnostic, sanitizePositionCheckpoint } from "../../dist/table-cursor-position.js";
import { readFileSync } from "node:fs";
import { SSE_API_OPERATIONS } from "../../dist/api-contract.js";
import {
  classifyPassiveExportDialog,
  classifyPassiveExportSuccessDialog,
  EXPORT_COMPLETED_TEXTS,
} from "../export-dialog-policy.mjs";
import {
  SSE_FOREGROUND_REQUIRED_RECEIPT_OPERATIONS,
} from "../../dist/receipt-interaction-policy.js";
import {
  MEGA_EXCLUDED_DOMAINS,
  MEGA_MUTATION_READBACKS,
  MEGA_OPERATION_CATALOG,
} from "./api-mega-catalog.mjs";
import {
  matchesMegaBaseline, MEGA_BENCHMARK, megaJourneyFailureReasons, reusableMegaBaseline, summarizeMegaHistory,
} from "./api-mega-report.mjs";

const workerIdentity = {
  head: "a".repeat(40),
  artifactFingerprint: "b".repeat(64),
  executionBackend: "worker",
  nativeManifestSha256: null,
};
const nativeIdentity = {
  ...workerIdentity,
  executionBackend: "qt-win32-native",
  nativeManifestSha256: "c".repeat(64),
};
const workerReport = {
  benchmark: MEGA_BENCHMARK,
  status: "passed",
  source: { head: workerIdentity.head },
  runtime: { artifactFingerprint: workerIdentity.artifactFingerprint },
  executionBackend: workerIdentity.executionBackend,
  nativeManifestSha256: workerIdentity.nativeManifestSha256,
};
const nativeReport = {
  ...workerReport,
  executionBackend: nativeIdentity.executionBackend,
  nativeManifestSha256: nativeIdentity.nativeManifestSha256,
};
assert.equal(matchesMegaBaseline(workerReport, workerIdentity), true);
assert.equal(matchesMegaBaseline(nativeReport, nativeIdentity), true);
assert.equal(matchesMegaBaseline(workerReport, nativeIdentity), false);
assert.equal(matchesMegaBaseline(nativeReport, { ...nativeIdentity, nativeManifestSha256: "d".repeat(64) }), false);
assert.equal(matchesMegaBaseline(workerReport, { ...workerIdentity, head: "e".repeat(40) }), false);
assert.equal(matchesMegaBaseline(workerReport, { ...workerIdentity, artifactFingerprint: "f".repeat(64) }), false);
assert.equal(matchesMegaBaseline({ ...workerReport, status: "failed" }, workerIdentity), false);

const repeatIdentity = { ...nativeIdentity, profileId: "2025" };
const priorCalls = MEGA_OPERATION_CATALOG.filter(entry => entry.classification === "covered").map(({ operation }) => ({
  operation, ok: true, executionTrace: { operation, droppedSpanCount: 0,
    spans: ["win32", "qt-native"].map(phase => ({ phase, completion: "completed" })) },
}));
const prior = {
  ...nativeReport, schemaVersion: 1, profileId: "2025", timings: { totalWallMs: 100 },
  source: { ...nativeReport.source, clean: true, stableThroughRun: true },
  runtime: { ...nativeReport.runtime, stableThroughRun: true },
  safety: { workerPrewarm: { requested: false } },
  catalogCoverage: { coveredDeclaredCount: priorCalls.length, coveredExecutedCount: priorCalls.length },
  mutationCoverage: { declared: MEGA_MUTATION_READBACKS.length, failed: 0, unexecuted: 0,
    passed: MEGA_MUTATION_READBACKS.length, skipped: 0,
    records: MEGA_MUTATION_READBACKS.map(({ id }) => ({ id, result: "passed" })) },
  executionEvidence: { count: priorCalls.length },
  operations: { count: priorCalls.length, calls: priorCalls },
};
assert.equal(reusableMegaBaseline(prior, repeatIdentity), true);
function withSkip(id, skipReason) {
  const coverage = prior.mutationCoverage;
  const records = coverage.records.map(record => record.id === id ? { id, result: "skipped", skipReason } : record);
  return { ...prior, mutationCoverage: { ...coverage, records, passed: coverage.passed - 1, skipped: 1 } };
}
assert.equal(reusableMegaBaseline(withSkip("launch-gew-startup-dialog", "no-passive-startup-dialog-present"), repeatIdentity), true);
assert.equal(reusableMegaBaseline(withSkip("launch-gew-startup-dialog", "no-recovery-prompt-present"), repeatIdentity), false);
assert.equal(reusableMegaBaseline(withSkip("backup-cases", "no-passive-startup-dialog-present"), repeatIdentity), false);
for (const change of [{ profileId: "other" }, { status: "failed" }, { nativeManifestSha256: null }, { safety: {} },
  { runtime: { ...prior.runtime, stableThroughRun: false } }, { source: { ...prior.source, clean: false } },
  { operations: { count: 0, calls: [] } }, { executionEvidence: { count: 1 } }, { timings: {} },
  { catalogCoverage: {} }, { mutationCoverage: { ...prior.mutationCoverage, unexecuted: 1 } },
  { mutationCoverage: { ...prior.mutationCoverage, records: prior.mutationCoverage.records.slice(1) } },
  { operations: { ...prior.operations, calls: priorCalls.with(0, priorCalls[1]) } }])
  assert.equal(reusableMegaBaseline({ ...prior, ...change }, repeatIdentity), false);
const snapshotIndex = priorCalls.findIndex(call => call.operation === "snapshot_compare");
const snapshotCall = priorCalls[snapshotIndex];
for (const traceChange of [{ operation: "other" }, { droppedSpanCount: 1 }, { spans: [] },
  { spans: [{ phase: "win32", completion: "pending" }] }, { spans: [{ phase: "qt-native", completion: "completed" }] },
  { spans: [...snapshotCall.executionTrace.spans, { phase: "worker", completion: "completed" }] }]) {
  const call = { ...snapshotCall, executionTrace: { ...snapshotCall.executionTrace, ...traceChange } };
  const operations = { ...prior.operations, calls: priorCalls.with(snapshotIndex, call) };
  assert.equal(reusableMegaBaseline({ ...prior, operations }, repeatIdentity), false);
}
const history = [
  { name: "failed", report: { ...prior, status: "failed" } },
  { name: "old", report: workerReport },
  { name: "other-profile", report: { ...prior, profileId: "other" } },
  { name: "incomplete", report: { ...prior, operations: { count: 1, calls: [snapshotCall] }, executionEvidence: { count: 1 } } },
];
assert.equal(summarizeMegaHistory(history.values(), repeatIdentity).priorComparableCount, 0);
assert.deepEqual(summarizeMegaHistory([...history, { name: "complete", report: prior }].values(), repeatIdentity), {
  previousSuccessfulReports: ["old", "other-profile", "incomplete", "complete"],
  priorSameFingerprintCount: 3, priorComparableCount: 1,
});

const successfulChild = { status: 0, signal: null };
const successfulRawReport = {
  schemaVersion: 1,
  status: "passed",
  operations: { count: 1, calls: [{ operation: "product_info" }] },
  timings: { totalWallMs: 5 },
};
assert.deepEqual(megaJourneyFailureReasons(successfulChild, successfulRawReport), []);
assert.deepEqual(megaJourneyFailureReasons(successfulChild, { schemaVersion: 1, status: "incomplete" }),
  ["journey-report-invalid"]);
assert.deepEqual(megaJourneyFailureReasons(successfulChild, { schemaVersion: 1, status: "passed" }),
  ["journey-report-invalid"]);
assert.deepEqual(megaJourneyFailureReasons(successfulChild,
  { ...successfulRawReport, operations: { ...successfulRawReport.operations, count: 2 } }),
  ["journey-report-invalid"]);
assert.deepEqual(megaJourneyFailureReasons(successfulChild, null), ["journey-report-missing"]);
assert.deepEqual(megaJourneyFailureReasons(null, successfulRawReport), ["child-result-missing"]);
assert.deepEqual(megaJourneyFailureReasons({ status: null, signal: "SIGTERM" }, successfulRawReport),
  ["child-exit-null", "child-signal-SIGTERM"]);
assert.deepEqual(megaJourneyFailureReasons({ status: 1, signal: null },
  { schemaVersion: 1, status: "failed", failure: { kind: "readback-mismatch" } }),
  ["child-exit-1", "readback-mismatch"]);

const allowedClasses = new Set([
  "covered",
  "safely-skipped-read-only",
  "requires-external-state",
  "destructive-non-happy-path",
  "unavailable",
]);
const byOperation = new Map();
for (const entry of MEGA_OPERATION_CATALOG) {
  assert(SSE_API_OPERATIONS.includes(entry.operation), `Unbekannte Katalogoperation: ${entry.operation}`);
  assert(allowedClasses.has(entry.classification), `${entry.operation}: unbekannte Klassifikation.`);
  assert.equal(typeof entry.subclassification, "string");
  assert(entry.subclassification.length >= 8, `${entry.operation}: Unterklassifikation fehlt.`);
  assert.equal(typeof entry.reason, "string");
  assert(entry.reason.length >= 20, `${entry.operation}: Ausschluss-/Abdeckungsgrund ist nicht aussagekraeftig.`);
  assert(!byOperation.has(entry.operation), `${entry.operation}: doppelte Katalogzeile.`);
  byOperation.set(entry.operation, entry);
}
assert.equal(MEGA_OPERATION_CATALOG.length, 118, "Der aktuelle API-Katalog umfasst 118 Operationen.");
assert.deepEqual([...byOperation.keys()].sort(), [...SSE_API_OPERATIONS].sort(),
  "Jede aktuelle API-Operation braucht genau eine Mega-Klassifikation.");
assert(MEGA_OPERATION_CATALOG.some((entry) => entry.classification !== "covered"),
  "Der Benchmark darf nicht behaupten, alle Operationen seien happy-path-faehig.");
// An operation stays out of the journey only where the journey cannot bring about its precondition itself.
assert.deepEqual(MEGA_OPERATION_CATALOG.filter((entry) => entry.classification !== "covered").map((entry) => entry.operation).sort(), [
  "center_cases", "center_refresh", "click_point", "tax_knowledge_search", "vast_apply", "vast_dialog_read",
  "vast_mapping_options", "vast_mapping_select", "vast_row_details", "vast_row_set_expanded", "window_restore",
]);
const incomePositionSource = readFileSync("test/live-income-positions.mjs", "utf8");
assert.match(incomePositionSource, /call\("positions"/u);
assert.match(incomePositionSource, /call\("position_create"/u);
// The case model exists only with the Qt backend; the journey covers it and therefore demands the native runtime.
for (const operation of ["case_outline", "case_read", "case_page_notes", "case_navigation_settings", "case_file_version", "case_filter_details", "case_page_activation", "case_page_topics", "case_content_versions", "case_file_status", "case_explanations", "case_page_status", "case_checker", "case_changes", "case_note_set"]) {
  assert.equal(byOperation.get(operation).classification, "covered");
}
const megaJourneySource = readFileSync("test/live-api-mega-journey.mjs", "utf8");
// A choice must be read back from the program's own model: the list on the page once showed a value the case did not hold.
assert.equal(MEGA_MUTATION_READBACKS.find((entry) => entry.id === "combo-income-kind").readbackOperation, "case_read");
assert.match(megaJourneySource, /"combo-income-kind"[\s\S]+?result\.pages\[0\]\.fields\.find\(\(field\) => field\.path === `\/\$\{incomeKind\}`\)\.value, "Gewerbebetrieb"/u,
  "The journey must prove the choice in the case model.");
// Phases that need the program closed, or a second instance of it, run between the sample copy and the tax return.
const phaseOrder = ["artifacts", "checker-and-extras", "created-case", "hidden-desktop", "archive", "est-and-collect", "receipts", "cleanup"]
  .map((name) => megaJourneySource.indexOf(`await phase("${name}"`));
assert(phaseOrder.every((at, index) => at >= 0 && (index === 0 || at > phaseOrder[index - 1])),
  "The created case, the hidden desktop and the archive run after the sample copy is closed and before the visible receipt lease is used.");
assert.match(megaJourneySource, /failure-cleanup-desktop-status[\s\S]+?failure-cleanup-desktop-stop[\s\S]+?failure-cleanup-health/u,
  "A failed run must stop a case left on the hidden desktop before it judges visible instances.");
assert.match(megaJourneySource, /assert\(process\.env\.SSE_TEST_NATIVE_PACKAGE,/u, "The mega journey must demand the native runtime it proves.");
assert.match(readFileSync("test/run-live-api-mega.mjs", "utf8"), /assert\(process\.env\.SSE_TEST_NATIVE_PACKAGE,/u,
  "The mega runner must refuse to start without the native runtime.");
const caseModelPhase = megaJourneySource.indexOf('await phase("case-model"');
const persistedNotePhase = megaJourneySource.indexOf('await phase("case-note-persisted"');
assert(megaJourneySource.indexOf('await phase("launch-and-reads"') < caseModelPhase
  && caseModelPhase < megaJourneySource.indexOf('await phase("table-and-persistence"')
  && megaJourneySource.indexOf('await phase("table-and-persistence"') < persistedNotePhase
  && persistedNotePhase < megaJourneySource.indexOf('await phase("ustva"'),
"The note is written before the saving phase and read back after the reopen.");
const caseModelSource = readFileSync("test/live-case-model.mjs", "utf8");
assert.match(caseModelSource, /call\("case_outline"/u);
assert.match(caseModelSource, /call\("case_read"/u);
assert.match(caseModelSource, /call\("case_checker"/u);
assert.match(caseModelSource, /call\("case_changes"/u);
assert.match(caseModelSource, /call\("case_note_set"/u);
assert.match(caseModelSource, /call\("goto", \{ hwnd, casePath: page\.path \}\)/u, "The journey must open every offered page by its model path.");
assert.match(caseModelSource, /SSE_TEST_NATIVE_PACKAGE/u, "The case-model journey must demand the native runtime it proves.");
const liveSuiteSource = readFileSync("test/run-live-suite.mjs", "utf8");
assert.match(liveSuiteSource, /runIsolated2025Fixture\([^\n]+, "test\/live-income-positions\.mjs"\);/u,
  "Die getrennte positive Positionsreise muss im vollstaendigen Live-Gate registriert bleiben.");
assert.match(liveSuiteSource, /runIsolated2025Fixture\([^\n]+, "test\/live-tax-knowledge\.mjs",/u,
  "Die positive Steuerwissen-Reise muss im vollstaendigen Live-Gate registriert bleiben.");
assert.equal(JSON.parse(readFileSync("package.json", "utf8")).scripts["test:live-case-model"],
  "npm run build && node test/with-api.mjs node test/live-case-model.mjs");
assert.equal(JSON.parse(readFileSync("package.json", "utf8")).scripts["test:live-income-positions"],
  "npm run build && node test/with-api.mjs node test/live-income-positions.mjs");

const declaredIds = new Set();
for (const declaration of MEGA_MUTATION_READBACKS) {
  assert(!declaredIds.has(declaration.id), `${declaration.id}: doppelte Mutation-ID.`);
  declaredIds.add(declaration.id);
  assert.equal(byOperation.get(declaration.operation)?.classification, "covered",
    `${declaration.id}: Mutation ist nicht als abgedeckt klassifiziert.`);
  assert.equal(byOperation.get(declaration.readbackOperation)?.classification, "covered",
    `${declaration.id}: unmittelbarer Readback ist nicht als abgedeckt klassifiziert.`);
  assert.notEqual(declaration.operation, "", `${declaration.id}: Mutation fehlt.`);
  assert.notEqual(declaration.readbackOperation, "", `${declaration.id}: Readback fehlt.`);
  assert.equal(typeof declaration.assertion, "string");
  assert(declaration.assertion.length >= 12, `${declaration.id}: Assertion fehlt.`);
}

const journey = readFileSync("test/live-api-mega-journey.mjs", "utf8");
const viewportFixture = () => {
  const viewportAid = "Synthetic.DialogWidget.DialogScrollArea.qt_scrollarea_viewport";
  return {
    stats: { truncated: false, depthLimited: false, err: 0, cyc: 0 },
    nodes: [
      { type: "Group", aid: viewportAid, x: 100, y: 100, w: 500, h: 400 },
      { type: "Group", aid: viewportAid + ".DialogUI", x: 100, y: 100, w: 500, h: 900 },
      { type: "Edit", aid: viewportAid + ".DialogUI.RahmenWerteUebersicht.SonderVZ.Wert", x: 200, y: 200, w: 100, h: 25, on: true },
    ],
  };
};
assert.equal(assertUstvaFieldVisible(viewportFixture()).overflow, true);
const fittingViewport = viewportFixture();
fittingViewport.nodes[1].h = 300;
assert.equal(assertUstvaFieldVisible(fittingViewport).overflow, false);
const offscreenViewport = viewportFixture();
offscreenViewport.nodes[2].y = 700;
assert.equal(readUstvaViewport(offscreenViewport).overflow, true);
assert.throws(() => assertUstvaFieldVisible(offscreenViewport));
for (const alter of [
  snapshot => { snapshot.stats.truncated = true; },
  snapshot => { snapshot.stats.depthLimited = true; },
  snapshot => { snapshot.stats.err = 1; },
  snapshot => { snapshot.stats.cyc = 1; },
  snapshot => { snapshot.nodes.push({ ...snapshot.nodes[0], type: "Text" }); },
  snapshot => { snapshot.nodes.pop(); },
  snapshot => { snapshot.nodes[2].on = false; },
  snapshot => { snapshot.nodes[2].w = 0; },
  snapshot => { snapshot.nodes[2].x = Number.NaN; },
  snapshot => { snapshot.nodes[2].aid = "Other.RahmenWerteUebersicht.SonderVZ.Wert"; },
]) {
  const snapshot = viewportFixture();
  alter(snapshot);
  assert.throws(() => assertUstvaFieldVisible(snapshot));
}
assert.equal(byOperation.get("scroll_page").classification, "covered");
const viewportOrder = ["ustva-viewport-prepare", "ustva-value-change", "ustva-value-restore", "ustva-viewport-restore", "ustva-section-open"]
  .map(id => journey.indexOf('"' + id + '"'));
assert(viewportOrder.every((at, index) => at >= 0 && (index === 0 || at > viewportOrder[index - 1])),
  "Viewport preparation and restoration must enclose the value mutations.");
assert.match(journey, /read\("scroll_page", \{ mode: "info"/u);
const runner = readFileSync("test/run-live-api-mega.mjs", "utf8");
const harness = readFileSync("test/with-api.mjs", "utf8");
const fingerprint = readFileSync("test/performance/api-mega-fingerprint.mjs", "utf8");
const worker = readFileSync("powershell/sse-worker.ps1", "utf8");
const apiConfig = readFileSync("src/api-config.ts", "utf8");
const safetyPhaseStart = journey.indexOf('await phase("safety"');
const launchPhaseStart = journey.indexOf('await phase("launch-and-reads"');
assert(safetyPhaseStart >= 0 && launchPhaseStart > safetyPhaseStart,
  "Safety- und Launchphase muessen eindeutig geordnet sein.");
assert.doesNotMatch(journey.slice(safetyPhaseStart, launchPhaseStart), /read\(\s*["']help["']/u,
  "Fensterabhaengige Eingabehilfe darf nicht vor dem ersten verifizierten SSE-Start gelesen werden.");
const firstLaunch = journey.indexOf('"launch-gew"', launchPhaseStart);
const firstBoundUiState = journey.indexOf('await assertBoundUiState("launch-gew")', firstLaunch);
const firstBoundHelp = journey.indexOf('await read("help", { hwnd: currentHwnd }', firstBoundUiState);
assert(firstLaunch >= launchPhaseStart && firstBoundUiState > firstLaunch && firstBoundHelp > firstBoundUiState,
  "Eingabehilfe muss nach Launch und gebundenem UI-State mit dem verifizierten HWND gelesen werden.");
const invokedMutationIds = [...journey.matchAll(/(?:mutateAndRead|maybeDiscardRecoveryPrompt|maybeDismissStartupDialog)\(\s*["']([^"']+)["']/gu)]
  .map((match) => match[1]);
for (const match of journey.matchAll(/maxSteps:\s*(\d+)/gu)) {
  assert(Number(match[1]) <= 200,
    `Mega-Journey ueberschreitet das oeffentliche goto-Limit: maxSteps=${match[1]}`);
}
assert.deepEqual([...new Set(invokedMutationIds)].sort(), [...declaredIds].sort(),
  "Implementierung und maschinenlesbares Mutations-/Readback-Manifest muessen deckungsgleich sein.");
assert.equal(new Set(invokedMutationIds).size, invokedMutationIds.length,
  "Jede deklarierte Mutationsstelle soll genau einmal im Quellfluss stehen; Laufzeitwiederholungen werden separat gezaehlt.");
assert.match(journey,
  /const changed = await call\([\s\S]+?await mutationAssertion\?\.\(changed\.result\);[\s\S]+?const observed = await call\([\s\S]+?await readbackAssertion\(observed\.result, changed\.result\);/u,
  "Der zentrale Mutationshelfer muss Mutation, unmittelbaren API-Readback und Assertion serialisieren.");
assert.match(journey, /coveredMissing[\s\S]+?coveredExecutedCount/u,
  "Laufzeitbericht muss wirklich ausgefuehrte covered-Operationen gegen den Katalog bilanzieren.");
assert.match(journey, /assert\.deepEqual\(coveredOperations\.filter/u,
  "Ein erfolgreicher Lauf muss bei jeder fehlenden covered-Operation scheitern.");
assert.doesNotMatch(journey, /MEGA_MUTATION_READBACKS\.length\s*-\s*completedDeclarations/u,
  "Mutationsbilanz darf nicht durch ueberlappende Mengen negativ werden.");
assert.doesNotMatch(journey, /skipCount:/u,
  "API-Aufrufzaehler und ausgeschlossene Katalogoperationen muessen getrennte Einheiten bleiben.");
assert.match(journey, /journeyWallMsExcludingCleanup/u);
assert.match(journey, /cleanupWallMs/u);
assert.match(runner, /summarizeMegaHistory\(previousReports\(\), baselineIdentity\)/u);
assert.match(runner, /assert\(priorComparableCount > 0,/u);
assert.match(runner, /comparableWholeJourneyBaselineExists: priorComparableCount > 0/u);
assert.doesNotMatch(runner, /comparableWholeJourneyBaselineExists:\s*false/u,
  "Erste-/Folgebaseline darf nicht dauerhaft hart codiert sein.");
assert.match(runner, /note:\s*!passed[\s\S]+?failed run is not a canonical whole-journey baseline/u,
  "Ein fehlgeschlagener Lauf darf sich im maschinenlesbaren Bericht nicht als Baseline bezeichnen.");
assert.match(runner, /desktopMarkerState[\s\S]+?markerBeforeState[\s\S]+?markerAfterState/u,
  "Der Runner muss den Hidden-Desktop-Marker vor und nach dem Live-Lauf lesen.");
assert.match(runner, /const markerSafe = !markerBefore\.present && !markerAfter\.present && markerUnchanged/u);
assert.match(runner, /const cleanupSafe = [^;]+markerSafe/u,
  "Ein erfolgreicher Cleanup darf einen verbliebenen oder veraenderten Hidden-Desktop-Marker nicht akzeptieren.");
assert.match(runner, /hiddenDesktopMarker:\s*\{[\s\S]+?before: markerBefore,[\s\S]+?after: markerAfter,[\s\S]+?unchanged: markerUnchanged,[\s\S]+?safe: markerSafe/u,
  "Der kanonische Bericht muss die Marker-Vorher-/Nachher-Evidenz enthalten.");
assert.match(fingerprint, /ComSpec[\s\S]+?npm\.cmd --version/u,
  "npm-Version muss unter Windows ueber einen aufloesbaren cmd-Host gelesen werden.");
assert.match(runner, /Per-call direct API timings/u);
assert.match(runner, /API envelope ms/u);
assert.match(runner, /Mutation → immediate API readback/u);
assert.match(runner, /Safely excluded catalog operations/u);

const staticallyObserved = new Set(MEGA_MUTATION_READBACKS.flatMap((entry) => [
  entry.operation,
  entry.readbackOperation,
]));
for (const match of journey.matchAll(/(?:read|call)\(\s*["']([^"']+)["']/gu)) {
  staticallyObserved.add(match[1]);
}
const covered = MEGA_OPERATION_CATALOG
  .filter((entry) => entry.classification === "covered")
  .map((entry) => entry.operation);
assert.deepEqual([...staticallyObserved].sort(), [...covered].sort(),
  "Als covered deklarierte Operationen muessen im direkten Journey-Quellfluss vorkommen, und umgekehrt.");

assert.match(journey, /callApiOperationEnvelope/u);
assert.doesNotMatch(journey, /@modelcontextprotocol|StdioClientTransport|callWorker|sse-worker\.ps1|powershell(?:\.exe)?/iu,
  "Die Reise darf weder MCP noch den PowerShell-Worker direkt steuern.");
assert.match(runner, /test\/with-api\.mjs/u);
assert.match(runner, /SSE_TEST_API_PREWARM: "0"/u);
assert.match(runner, /beginBelegManagerConfigIsolation/u);
assert.match(runner, /SSE_MEGA_BELEGMANAGER_ISOLATED: "1"/u);
assert.match(runner, /receiptConfigIsolationEvidence\.ownChangeRestored/u);
assert.match(runner, /fullConfigRestored: false/u);
assert.match(runner, /if \(receiptConfigIsolation && pidsAfter === ""\)/u,
  "Config rollback must wait until every SSE process is closed.");
assert.match(runner, /const cleanupSafe = [^;]+receiptConfigIsolationEvidence\.ownChangeRestored[^;]+receiptConfigIsolationEvidence\.cleanupComplete/u);
// Exercise the actual postflight before allowing a failed Git probe to abort a run.
const restoreBlock = runner.slice(runner.indexOf("const postflightVerificationStartedAt"), runner.indexOf("const markerAfterState"));
const restored = [];
for (const pids of ["23", ""]) {
  assert.throws(() => runInNewContext(restoreBlock, {
    performance, ssePids: () => pids,
    receiptConfigIsolation: { restore() { restored.push(pids); return {}; } },
    receiptConfigIsolationEvidence: {}, setupFailure: null,
    megaSourceFingerprint() { throw new Error("failed Git probe"); },
  }), /failed Git probe/u);
}
assert.deepEqual(restored, [""], "Restore before Git inspection only after proving that SSE has exited.");

const cleanupBlock = runner.slice(runner.indexOf("const journeyFailureReasons ="), runner.indexOf("let disposableCleanup ="));
const mayRemoveCases = (phase) => runInNewContext(`${cleanupBlock}\ncleanupSafe`, {
  megaJourneyFailureReasons, megaRouteFailures, child: successfulChild, executionEvidence: { count: 1 },
  raw: { ...successfulRawReport, operations: { count: 1, calls: [
    { operation: "snapshot_compare", ok: true, label: "step", executionTrace: { spans: [{ phase }] } },
  ] } },
  receiptConfigIsolationEvidence: { ownChangeRestored: true, cleanupComplete: true },
  setupFailure: null, pidsAfter: "", markerSafe: true, officialUnchanged: true, fingerprintStable: true,
});
assert.equal(mayRemoveCases("win32"), true);
assert.equal(mayRemoveCases("worker"), false, "Retain the diagnostic copies after an unexpected worker dispatch.");
assert.match(runner, /Object\.assign\(receiptConfigIsolationEvidence, \{ ownChangeRestored, fullConfigRestored,[\s\S]+?cleanupComplete, cleanupErrors \}\)/u);
assert.doesNotMatch(runner, /Object\.assign\(receiptConfigIsolationEvidence, receiptConfigIsolation\.restore\(\)\)/u,
  "Reports must select safe cleanup metadata instead of copying private configuration fingerprints.");
assert.match(runner, /foreign drift preserved=\$\{receiptConfigIsolationEvidence\.driftPreserved\}/u);
assert.match(runner, /safety:\s*\{[\s\S]+?belegManagerConfigIsolation: receiptConfigIsolationEvidence/u);
assert.match(journey, /SSE_MEGA_BELEGMANAGER_ISOLATED/u);
assert.match(journey, /result\.listFingerprint, baseline\.listFingerprint/u);
assert.match(harness, /enableWorkerPrewarm\(\)/u);
assert.match(harness, /shutdownWarmSpare\(\)/u);
assert.doesNotMatch(runner, /run-live-(?:journey|state-journey|suite)\.mjs/u);
assert.match(journey, /writeDeterministicDocument/u,
  "Der Mega-Lauf muss den vertragserprobten deterministischen synthetischen PDF-Generator wiederverwenden.");
assert.match(journey, /sourceHashStable/u);
assert.match(journey, /expectedListFingerprint/u);
assert.match(journey, /expectedDetailFingerprint/u);
assert.match(journey, /receiptContentFingerprint/u);

const receiptOperations = SSE_API_OPERATIONS.filter((operation) => operation.startsWith("receipt_manager_"));
assert.deepEqual(receiptOperations.sort(), MEGA_OPERATION_CATALOG
  .filter((entry) => entry.operation.startsWith("receipt_manager_") && entry.classification === "covered")
  .map((entry) => entry.operation).sort(), "Alle zehn getypten BelegManager-Operationen gehoeren in den Lauf.");
assert.equal(SSE_FOREGROUND_REQUIRED_RECEIPT_OPERATIONS.length, 9);
assert.match(harness, /SSE_TEST_INTERACTIVE_RECEIPTS[^\n]+!== "1"/u);
assert.match(harness, /randomBytes\(32\)/u);
assert.match(harness, /GetForegroundWindow/u);
assert.match(harness, /foregroundSessionId[^\n]+sessionId/u);
assert.match(harness, /resolveWindowsPowerShell\(\)/u);
assert.match(harness, /issuedAtMs \+ 60 \* 60_000/u);
assert.match(harness, /delete childEnv\.SSE_TEST_INTERACTIVE_RECEIPT_TOKEN/u);
assert.match(journey, /minimumReceiptLeaseMarginMs = 15 \* 60_000/u);
assert.match(journey, /remainingBeforeReceiptMs >= minimumReceiptLeaseMarginMs/u);
assert.match(journey, /readApiHealthz/u);
assert.match(journey, /readyBeforeFirstCatalogOperation/u);
assert.match(worker, /__interactiveReceiptLease/u);
assert.match(worker, /SSE_TEST_INTERACTIVE_RECEIPT_OWNER_PID/u);
assert.match(worker, /\$expiresAt -gt \$now -and \$expiresAt -le \$now\.AddHours\(1\)/u);
assert.match(worker, /\$foregroundOwner[\s\S]+SessionId -eq \[int\]\$currentSession/u);
assert.match(worker, /-not \(Test-Path -LiteralPath \$script:DESKTOP_MARKE\)/u);
const configFileBody = /interface ConfigFile \{([\s\S]+?)\n\}/u.exec(apiConfig)?.[1] ?? "";
assert.doesNotMatch(configFileBody, /interactiveReceiptLease/u,
  "Die Test-Lease darf nicht aus der installierten API-Konfigurationsdatei ladbar sein.");

for (const operation of [
  "vast_apply", "vast_dialog_read", "vast_mapping_options", "vast_mapping_select",
  "vast_row_details", "vast_row_set_expanded",
]) {
  assert.equal(byOperation.get(operation).classification, "requires-external-state", operation);
}
for (const operation of ["center_cases", "center_refresh"]) {
  assert.equal(byOperation.get(operation).classification, "requires-external-state", operation);
}
assert.equal(byOperation.get("click_point").classification, "destructive-non-happy-path");
assert.equal(byOperation.get("click_point").subclassification, "generic-physical-input");
assert.equal(byOperation.get("window_restore").subclassification, "needs-minimized-window");

const exactExport = {
  hwnd: 701,
  title: "Export für das Finanzamt (*.csv)",
  texts: ["Exportieren Sie die Daten als CSV-Dateien."],
  buttons: [
    { name: "Klicken Sie hier, um Ihre Daten zu exportieren", enabled: true },
    { name: "Schließen", enabled: true },
  ],
};
assert.equal(classifyPassiveExportDialog(structuredClone(exactExport), exactExport), "Schließen");
const exportWithMedium = { ...exactExport, texts: ["Bitte auf einem externen Speichermedium sichern."] };
assert.equal(classifyPassiveExportDialog(structuredClone(exportWithMedium), exportWithMedium), "Schließen");
const completedExport = { ...exactExport, texts: [...EXPORT_COMPLETED_TEXTS] };
assert.equal(classifyPassiveExportDialog(completedExport, { ...exactExport, texts: [] }), "Schließen");
assert.equal(classifyPassiveExportDialog(
  { ...completedExport, texts: [...EXPORT_COMPLETED_TEXTS.slice(0, -1), "Unbekannter Zusatz"] },
  { ...exactExport, texts: [] },
), null);
assert.equal(classifyPassiveExportDialog({ ...exactExport, title: "Steuerfall speichern?" }, exactExport), null);
assert.equal(classifyPassiveExportDialog({ ...exactExport, texts: ["Export abgeschlossen."] }, exactExport), null);
assert.equal(classifyPassiveExportDialog({ ...exactExport, buttons: [{ name: "OK", enabled: true }] }, exactExport), null);
const exactExportSuccess = {
  hwnd: 702,
  title: "Export erfolgreich durchgeführt!",
  texts: ["Die Dateien finden Sie im Verzeichnis: C:/safe/disposable/result"],
  buttons: [{ name: "OK", enabled: true }],
};
assert.equal(classifyPassiveExportSuccessDialog(exactExportSuccess), "OK");
assert.equal(classifyPassiveExportSuccessDialog({ ...exactExportSuccess, title: "Export fehlgeschlagen!" }), null);
assert.equal(classifyPassiveExportSuccessDialog({ ...exactExportSuccess, texts: ["Export abgeschlossen."] }), null);
assert.equal(classifyPassiveExportSuccessDialog({
  ...exactExportSuccess, buttons: [...exactExportSuccess.buttons, { name: "Abbrechen", enabled: true }],
}), null);
assert.match(journey, /no-post-export-dialog-present/u,
  "Ein fehlender optionaler Post-Export-Dialog muss als Skip protokolliert werden.");
assert.match(runner, /terminalCollect: entry\.definition\.terminalCollect \?\? null/u,
  "Der Runner muss die profilierte ESt-Collect-Endseite an die Live-Reise binden.");
assert.match(journey, /terminal-forward-proof[\s\S]+?"collect-result"[\s\S]+?maxPages: 2[\s\S]+?result\.vollstaendig, true/u,
  "Der kanonische Collect-Schritt muss nach explizitem Weiter-Proof die profilierte Endseite sammeln.");
assert.match(journey, /allowIncompleteSource: false/u,
  "Verify darf den kanonischen Collect-Bericht nicht als unvollstaendigen Teilstand akzeptieren.");
assert.doesNotMatch(journey, /\["OK", "Schließen", "Schliessen", "Abbrechen"\]/u,
  "Die Mega-Reise darf keinen beliebigen SSE-Dialog anhand eines generischen Schliessbuttons beantworten.");
assert.match(journey,
  /matchingDialogs[\s\S]+?dialog\.hwnd === exportDialog\.hwnd[\s\S]+?dialog\.title === exportDialog\.title[\s\S]+?exportDialog = matchingDialogs\[0\][\s\S]+?fingerprint: exportDialog\.fingerprint/u,
  "Der Export-Trigger muss den unmittelbar vor dialog_answer gelesenen Dialog-Fingerprint verwenden.");
assert.match(journey,
  /maybeDiscardRecoveryPrompt[\s\S]+?recoveryPrompt === true[\s\S]+?button: "Nein"[\s\S]+?expectedCaseRef[\s\S]+?expectedCaseHash/u,
  "Die Mega-Reise muss eine Recovery-Frage ausschliesslich mit exakter Klassifikation und Fall-/Hash-Bindung verwerfen.");
for (const recoveryId of [
  "launch-gew-recovery-discard",
  "reopen-gew-recovery-discard",
  "launch-est-recovery-discard",
]) {
  assert(declaredIds.has(recoveryId), `${recoveryId}: Recovery-Mutation fehlt im maschinenlesbaren Manifest.`);
}
assert.match(journey, /failure-cleanup-instances/u);
assert.match(journey, /findOwnedInstances/u);
assert.match(journey, /const ownedLaunchPids = new Set/u);
assert.equal((journey.match(/\(result\) => \(\{ pid: result\.pid \}\)/gu) ?? []).length, 3,
  "Alle drei Launch-Readbacks muessen ihre PID direkt aus dem Mutationsergebnis binden.");
assert.doesNotMatch(journey, /\(\) => \(\{ pid: currentPid \}\)/u,
  "Launch-Readback darf nicht von einer erst nachgelagert gesetzten Umgebungs-PID abhaengen.");
assert.match(journey, /currentPhase = "failure-cleanup"/u);
assert.match(journey, /failure-cleanup-windows[\s\S]+?failure-cleanup-known-tool-window[\s\S]+?failure-cleanup-close/u,
  "Failure-Cleanup muss bekannte gebundene Toolfenster vor dem Hauptfenster schliessen.");
assert.match(journey, /ownedLaunchPids\.has\(currentPid\)[\s\S]+failure-cleanup-force-close-owned-launch-pid/u,
  "Failure-Cleanup muss auch eine exakt aus dem Launch belegte PID ohne Hauptinstanz schliessen.");
const processOnlyCleanupStart = journey.indexOf("} else if (owned.length === 0 && Number.isInteger(currentPid)");
const processOnlyCleanupEnd = journey.indexOf("} else {", processOnlyCleanupStart + 1);
assert(processOnlyCleanupStart >= 0 && processOnlyCleanupEnd > processOnlyCleanupStart,
  "Der prozessgebundene Cleanup-Zweig muss eindeutig auffindbar sein.");
const processOnlyCleanup = journey.slice(processOnlyCleanupStart, processOnlyCleanupEnd);
assert.match(processOnlyCleanup, /cleanup\.stateKnown = false/u,
  "Prozessgebundener Cleanup ohne Hauptfenster darf keinen gelesenen UI-State behaupten.");
assert.match(processOnlyCleanup, /cleanup\.processStateVerifiedOnly = true/u,
  "Prozessgebundener Cleanup muss seine eingeschraenkte Evidenz explizit ausweisen.");
assert.doesNotMatch(processOnlyCleanup, /cleanup\.stateKnown = true/u);
assert.match(journey, /cleanup\.processStateKnown = true/u,
  "Finale instances-/health-Readbacks muessen den Prozesszustand separat ausweisen.");
assert.match(worker, /Exakt gebundene SSE-Start-PID ohne verifiziertes Hauptfenster wurde ohne Speichern beendet/u,
  "Der API-Close-Pfad muss eine unbekannte Startdialog-PID ohne Dialogantwort hart und exakt beenden koennen.");
const closeOperationStart = worker.indexOf("  'close' {");
const closeOperationEnd = worker.indexOf("\n  '", closeOperationStart + 10);
assert(closeOperationStart >= 0 && closeOperationEnd > closeOperationStart,
  "Der Worker-Close-Zweig muss eindeutig auffindbar sein.");
const closeOperation = worker.slice(closeOperationStart, closeOperationEnd);
assert.match(closeOperation,
  /\$mainWindow = @\(Get-SSEMainWindowCandidates \$wins\)/u,
  "PID-only Force-Close muss dieselbe Hauptfensterklassifikation wie die kanonischen Resolver verwenden.");
assert.match(worker, /function Get-SSEMainWindowCandidates[\s\S]+?\$_.title -eq 'Steuerprogramm' -and \(\$_.w -ge 900 -or \$_.minimiert\)/u,
  "Die kanonische Hauptfensterklassifikation muss minimierte Start-Hauptfenster akzeptieren.");
assert.match(journey, /cleanup\.closed = finalHealth\.result\.running === false && finalInstances\.result\.count === 0/u);
for (const id of ["launch-gew", "reopen-gew", "launch-est"]) {
  assert.match(MEGA_MUTATION_READBACKS.find((entry) => entry.id === id)?.assertion ?? "",
    /ready with a bound main HWND and has no unknown startup dialog/u,
    `${id}: Manifest muss Readiness, HWND-Bindung und Dialogfreiheit benennen.`);
}
assert.match(journey, /"receipt-link"[\s\S]+?noChanges, true[\s\S]+?linkedAfter, true/u);
assert.match(journey, /"receipt-unlink"[\s\S]+?noChanges, true[\s\S]+?linkedAfter, false/u);
assert.match(journey, /receiptTargetPage = result\.heading/u,
  "Das Beleg-Linkziel muss an die im selben ESt-Lauf gelesene profilierte Seite gebunden sein.");
assert.match(journey, /pageId: "est\.sonstige_werbungskosten_fahrten"/u,
  "Die Belegverknuepfung muss per stabilem ESt-pageId auf ihre Zielseite gebunden bleiben.");
assert.doesNotMatch(journey, /Einnahmen: Lotterie/u,
  "Ein Linkziel aus einem anderen Musterfall darf nicht in den ESt-Belegablauf gelangen.");
const linkItemsStart = journey.indexOf("const linkItems = [{");
const linkItemsEnd = journey.indexOf("}];", linkItemsStart);
assert(linkItemsStart >= 0 && linkItemsEnd > linkItemsStart,
  "Der gebundene Link-Selektor muss eindeutig auffindbar sein.");
const linkItemsBlock = journey.slice(linkItemsStart, linkItemsEnd);
assert.match(linkItemsBlock, /expectedReceiptTitle[\s\S]+?receiptContentFingerprint/u);
assert.doesNotMatch(linkItemsBlock, /expectedDocumentNumber/u,
  "Die live nicht exponierte Belegnummer darf den bereits eindeutig titel- und fingerprintgebundenen Link-Selektor nicht unauffindbar machen.");
assert(!MEGA_MUTATION_READBACKS.some((entry) => entry.id === "receipt-options"),
  "Klassifikationsoptionen sind eine Lease-gebundene Lesung, keine Mutation.");
assert.equal(MEGA_MUTATION_READBACKS.find((entry) => entry.id === "receipt-classify")?.readbackOperation,
  "receipt_manager_list");
assert.match(journey, /draftCount, 0, "Klassifizierter Beleg blieb unerwartet ein Entwurf/u);
assert.deepEqual(MEGA_EXCLUDED_DOMAINS.map((entry) => entry.domain), [
  "VaSt/ELSTER account and certificate",
  "Steuertipps Center and external services",
  "Transmission and submission",
  "Activation and licensing",
  "Arbitrary physical input",
]);

process.stdout.write(
  `API-Mega-Vertrag: ${MEGA_OPERATION_CATALOG.length} Operationen, ` +
  `${MEGA_MUTATION_READBACKS.length} Mutations-/Readback-Schritte, direkte API und fail-closed Lease bestanden\n`,
);


// Append after the existing journey/runner source reads in the same contract.
assert.match(journey, /failureDiagnostics:\s*megaFailureDiagnostics\(result\)/u,
  "Mega must retain bounded cursor reasons from the actual failed result.");
const diagnosticStart = journey.indexOf("function megaFailureDiagnostics(value) {");
const diagnosticEnd = journey.indexOf("\nfunction recordMutationSkip", diagnosticStart);
assert(diagnosticStart >= 0 && diagnosticEnd > diagnosticStart, "Actual journey diagnostic boundary is missing.");
const actualDiagnosticBoundary = runInNewContext(
  `${journey.slice(diagnosticStart, diagnosticEnd)}\n({ megaFailureDiagnostics })`,
  { sanitizeNativePositionDiagnostic, sanitizePositionCheckpoint },
);
// Normalize only VM-realm prototypes in assertions; the actual function and
// production sanitizers execute unchanged, without starting the journey.
const megaFailureDiagnostics = value => structuredClone(actualDiagnosticBoundary.megaFailureDiagnostics(value));
const positionProducer = readFileSync("src/table-cursor-position.ts", "utf8");
const proofProducer = readFileSync("src/table-cursor-proofs.ts", "utf8");
const observedPhases = [...positionProducer.matchAll(/stage = "([a-z-]+)"/gu)].map(match => match[1]);
for (const phase of new Set(observedPhases)) assert.equal(megaFailureDiagnostics({ ok: false, phase }).direct.phase, phase);
const observedProofs = [...(positionProducer + proofProducer).matchAll(
  /(?:rejectProof\(|CursorProofFailure\(|proofCheck:\s*)"([a-z-]+)"/gu,
)].map(match => match[1]);
observedProofs.push("native-position-contract"); // Catch-all literal in the actual conditional producer.
for (const proofCheck of new Set(observedProofs)) assert.equal(megaFailureDiagnostics({ ok: false, proofCheck }).direct.proofCheck, proofCheck);
for (const prefix of ["native-position", "native-step"]) {
  const phase = `${prefix}-release`;
  const result = megaFailureDiagnostics({ ok: false, phase,
    freeRowSearch: { cursorResult: { ok: false, phase } } });
  for (const projection of [result.direct, result.append]) {
    assert.equal(projection.phase, phase);
  }
}

const nativePosition = { operation: "table_position_number", code: "precondition-failed", reason: "focused-source-not-passive",
  transportKind: null, replyReceived: true, ok: false, completed: false, physicalInputUsed: false,
  inputEpochMatches: null, mutationAttempted: false, outcomeUnknown: false, receiptPresent: false,
  receiptFormatValid: false, receiptAcknowledged: false, numberEditorPending: null };
const checkpoint = { reason: "target-proof", proofReason: "current-number-cell-not-selected", targetProven: false };
const release = { attempted: true, workerOk: false, leaseReleased: null, releasedByEmit: null, threw: false };
const nativeFailure = { ok: false, phase: "native-position-dispatch", proofCheck: "native-position-acknowledgment",
  error: "PRIVATE ERROR C:\\private\\case", cursorActivation: { source: "qt-native", nativePosition, positionCheckpoint: checkpoint, nativeRelease: release } };
nativeFailure.mutationState = { editorMismatch: { rawEditorCount: 1, descendantCount: 0,
  focusAdded: true, focusDepth: 2, firstEditor: { offscreen: false, hasKeyboardFocus: true, positiveBounds: true } } };
const failureBefore = structuredClone(nativeFailure);
const projected = megaFailureDiagnostics(nativeFailure);
assert.deepEqual(projected, { direct: {
  phase: nativeFailure.phase, proofCheck: nativeFailure.proofCheck,
  nativePosition: sanitizeNativePositionDiagnostic(nativePosition), positionCheckpoint: sanitizePositionCheckpoint(checkpoint), nativeRelease: release,
}, append: null });
assert.deepEqual(nativeFailure, failureBefore, "Report projection must never mutate the failed response.");
assert(!JSON.stringify(projected).includes("PRIVATE"));

// The genuine producer rejects an unknown source before attempting an input;
// preserve its booleans/nulls without implying completed/zero measurements.
assert.equal(projected.direct.nativePosition.mutationAttempted, false);
assert.equal(projected.direct.nativePosition.inputEpochMatches, null);
assert.equal(projected.direct.nativePosition.operation, "table_position_number");
assert.equal(projected.direct.nativePosition.reason, "focused-source-not-passive");
assert.equal(megaFailureDiagnostics({ ...nativeFailure, ok: true }), null);
assert.equal(megaFailureDiagnostics({ ok: false, error: "PRIVATE", text: "PRIVATE" }), null);
for (const invalid of [undefined, null, [], "PRIVATE", 17, false]) assert.equal(megaFailureDiagnostics(invalid), null);

const secret = "PRIVATE \\server\\case C:\\private\\case taxpayer";
const poisoned = { ok: false, phase: secret, proofCheck: secret, error: secret, path: secret,
  cursorActivation: { nativePosition: { operation: "table_focus_only", code: secret, reason: secret, transportKind: secret,
    replyReceived: secret, inputEpochMatches: secret, privateObject: { text: secret }, rawReply: [secret] },
  positionCheckpoint: { reason: secret, proofReason: secret, targetProven: secret, rawText: secret },
  nativeRelease: { attempted: secret, workerOk: secret, leaseReleased: 1, releasedByEmit: secret, threw: secret, rawError: secret } },
  arbitrary: { nativePosition, phase: "native-position-dispatch", text: secret } };
const safePoison = megaFailureDiagnostics(poisoned);
assert.equal(safePoison.direct.phase, "unrecognized");
assert.equal(safePoison.direct.proofCheck, "unrecognized");
assert.equal(safePoison.direct.nativePosition.code, null);
assert.equal(safePoison.direct.nativePosition.reason, null);
assert.equal(safePoison.direct.positionCheckpoint.reason, "unrecognized");
assert.deepEqual(safePoison.direct.nativeRelease, { attempted: null, workerOk: null, leaseReleased: null, releasedByEmit: null, threw: null });
assert(!JSON.stringify(safePoison).includes(secret));
assert(!JSON.stringify(safePoison).includes("rawReply"));
assert(!JSON.stringify(safePoison).includes("arbitrary"));
const unknownOperation = structuredClone(nativeFailure);
unknownOperation.cursorActivation.nativePosition.operation = secret;
assert.equal(megaFailureDiagnostics(unknownOperation).direct.nativePosition, null);

const append = { ok: false, freeRowSearch: { cursorResult: {
  phase: nativeFailure.phase, proofCheck: nativeFailure.proofCheck, nativePosition, positionCheckpoint: checkpoint, nativeRelease: release,
} } };
assert.deepEqual(megaFailureDiagnostics(append), { direct: null, append: projected.direct });
const throwing = { ok: false, get cursorActivation() { throw new Error(secret); } };
assert.equal(megaFailureDiagnostics(throwing), null);

// Same actual journey record then assertion order: observability is additive.
assert.match(journey, /operationRecords\.push\(\{[\s\S]*?failureDiagnostics:\s*megaFailureDiagnostics\(result\)[\s\S]*?\}\);\s*assert\.equal\(result\.ok, true,/u);

// Execute the real call/diagnostic boundary with one synthetic HTTP envelope;
// never start the journey, API, product, worker or a replacement controller.
const callStart = journey.indexOf("async function call(operation,");
const callEnd = journey.indexOf("\nasync function read(", callStart);
const timingStart = journey.indexOf("function timingSubset(value) {");
assert(callStart > diagnosticEnd && callEnd > callStart && timingStart < diagnosticStart);
const callRecords = [];
let apiCalls = 0, transportFailure = null;
const actualCallBoundary = runInNewContext(
  `${journey.slice(timingStart, diagnosticEnd)}\n${journey.slice(callStart, callEnd)}\n({ call })`,
  { assert, sanitizeNativePositionDiagnostic, sanitizePositionCheckpoint,
    performance: { now: () => 1 }, rounded: value => value, currentPhase: "contract", operationRecords: callRecords, baseUrl: "http://127.0.0.1:1",
    callApiOperationEnvelope: async () => {
      apiCalls++;
      if (transportFailure) throw transportFailure;
      return { result: nativeFailure, requestId: "synthetic-request", durationMs: 1 };
    } },
);
let expectedPrimaryError;
try { assert.equal(false, true, `table_update meldete failure: ${nativeFailure.error} (Probe: -)`); }
catch (error) { expectedPrimaryError = error; }
await assert.rejects(actualCallBoundary.call("table_update"), error =>
  error.message === expectedPrimaryError.message && error.code === expectedPrimaryError.code);
assert.equal(apiCalls, 1);
assert.equal(callRecords.length, 1);
assert.deepEqual(structuredClone(callRecords[0].failureDiagnostics), projected);
assert.deepEqual(structuredClone(callRecords[0].failureEvidence.mutationState), nativeFailure.mutationState,
  "The real Mega failure boundary must preserve value-free editor mismatch evidence.");
transportFailure = new Error("Synthetic transport failure");
await assert.rejects(actualCallBoundary.call("table_update"), error => error === transportFailure);
assert.equal(apiCalls, 2);
assert.equal(callRecords.length, 2);
assert.equal(callRecords[1].failureDiagnostics, null);
