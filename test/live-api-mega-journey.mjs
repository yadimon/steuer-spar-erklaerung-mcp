import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { callApiOperationEnvelope, readApiHealthz } from "../dist/api-client.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { sanitizeNativePositionDiagnostic, sanitizePositionCheckpoint } from "../dist/table-cursor-position.js";
import { USTVA_PERIOD_SELECTORS } from "../dist/ustva.js";
import { formatCents, parseCents } from "./currency-cents.mjs";
import { readUstvaViewport, assertUstvaFieldVisible } from "./ustva-viewport.mjs";
import {
  classifyPassiveExportDialog,
  classifyPassiveExportSuccessDialog,
  exportDialogEvidence,
} from "./export-dialog-policy.mjs";
import { profiledTablePage } from "./profiled-table-page.mjs";
import { megaStartupButton } from "./startup-dialog-policy.mjs";
import {
  isMegaDialogSkip,
  MEGA_EXCLUDED_DOMAINS,
  MEGA_MUTATION_READBACKS,
  MEGA_OPERATION_CATALOG,
} from "./performance/api-mega-catalog.mjs";
import {
  megaRuntimeFingerprint,
  megaSourceFingerprint,
} from "./performance/api-mega-fingerprint.mjs";
import { writeDeterministicDocument } from "./performance/receipt-workload.mjs";
import { receiptPolicySchema, receiptState } from "../dist/qt-native-receipts.js";

const baseUrl = process.env.SSE_API_URL;
const rawReportPath = process.env.SSE_MEGA_RAW_REPORT;
const statusPath = process.env.SSE_MEGA_STATUS_PATH;
assert(baseUrl && /^http:\/\/(?:127\.0\.0\.1|\[::1\]):\d+$/u.test(baseUrl), "Direkte Loopback-API-URL fehlt.");
assert(rawReportPath && !existsSync(rawReportPath), "Neuer create-only Rohberichtspfad ist Pflicht.");
assert(statusPath, "MEGA_STATUS.md-Pfad fehlt.");
assert.equal(process.env.SSE_TEST_INTERACTIVE_RECEIPT_LEASE_ACTIVE, "1", "Interaktive Test-Lease ist nicht aktiv.");
assert.equal(process.env.SSE_TEST_API_PREWARM, "0", "Der native Lauf darf keine Reserve-Worker starten.");
assert.equal(process.env.SSE_MEGA_BELEGMANAGER_ISOLATED, "1",
  "Der kanonische Lauf braucht einen leeren, isolierten BelegManager-DataDir.");
assert(!process.env.SSE_TEST_INTERACTIVE_RECEIPT_TOKEN, "Der API-Client darf den internen Receipt-Lease-Nonce nicht sehen.");
assert(process.env.SSE_TEST_NATIVE_PACKAGE,
  "Der kanonische Lauf braucht die native Testlaufzeit (SSE_TEST_NATIVE_PACKAGE): das Fallmodell gibt es nur mit dem Qt-Backend.");

const fixtures = JSON.parse(process.env.SSE_MEGA_FIXTURES_JSON ?? "null");
assert(fixtures?.gew && fixtures?.est, "Sanitisierte Gew-/ESt-Fixture-Identitaeten fehlen.");
const caseDir = process.env.SSE_TEST_CASE_DIR;
const documentsDir = process.env.SSE_TEST_DOCUMENTS_DIR;
assert(caseDir && documentsDir, "Isolierte Testressourcen fehlen.");
const profileId = process.env.SSE_PROFILE_ID ?? "2025";
const profile = loadProductProfile(profileId);
const tableProfile = profiledTablePage(profileId);
const expectedSourceFingerprint = process.env.SSE_MEGA_EXPECTED_SOURCE_FINGERPRINT;
const expectedRuntimeFingerprint = process.env.SSE_MEGA_EXPECTED_RUNTIME_FINGERPRINT;
const preflightStartedAt = performance.now();
const sourceAtStart = megaSourceFingerprint();
const runtimeAtStart = megaRuntimeFingerprint();
assert.equal(sourceAtStart.fingerprint, expectedSourceFingerprint, "Quellfingerprint driftete vor dem ersten API-Aufruf.");
assert.equal(runtimeAtStart.fingerprint, expectedRuntimeFingerprint, "Runtime-/dist-Fingerprint passt nicht zum Runner.");
assert.equal(sourceAtStart.status, "", "Live-Reise startet nur aus einem sauberen Arbeitsbaum.");

const mutationDeclarations = new Map(MEGA_MUTATION_READBACKS.map((entry) => [entry.id, entry]));
assert.equal(mutationDeclarations.size, MEGA_MUTATION_READBACKS.length, "Doppelte Mutation-ID im Manifest.");

const rounded = (value) => Math.round(value * 1_000) / 1_000;
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const operationRecords = [];
const mutationRecords = [];
const phaseRecords = [];
const ownedLaunchPids = new Set();
let controlledRunStartedAt = 0;
let journeyEndedAt = 0;
let controlledRunEndedAt = 0;
let currentPhase = "setup";
let currentHwnd = 0;
let currentPid = 0;
let receiptTargetPage = null;
let sseEnvironment = null;
let failure = null;
let cleanup = { attempted: false, stateKnown: false, closed: false, zeroOwnedProcesses: false };
const leaseIssuedAt = Date.parse(process.env.SSE_TEST_INTERACTIVE_RECEIPT_LEASE_ISSUED_AT ?? "");
const leaseExpiresAt = Date.parse(process.env.SSE_TEST_INTERACTIVE_RECEIPT_LEASE_EXPIRES_AT ?? "");
const minimumReceiptLeaseMarginMs = 15 * 60_000;
assert(Number.isFinite(leaseIssuedAt) && Number.isFinite(leaseExpiresAt), "Receipt-Lease-Zeitbindung fehlt.");
assert(leaseExpiresAt > leaseIssuedAt && leaseExpiresAt - leaseIssuedAt <= 60 * 60_000,
  "Receipt-Lease ueberschreitet die maximal zulaessige Stunde.");
const leaseEvidence = {
  issuedAt: new Date(leaseIssuedAt).toISOString(),
  expiresAt: new Date(leaseExpiresAt).toISOString(),
  lifetimeMs: leaseExpiresAt - leaseIssuedAt,
  minimumReceiptPhaseMarginMs: minimumReceiptLeaseMarginMs,
  remainingBeforeReceiptMs: null,
};

const status = (detail) => writeFileSync(statusPath,
  `# API Mega Journey Status\n\n` +
  `- Status: live ${process.env.SSE_MEGA_CLASSIFICATION ?? "cold"} run in progress\n` +
  `- Current phase: ${currentPhase}\n` +
  `- Detail: ${detail}\n` +
  `- API calls completed: ${operationRecords.length}\n` +
  `- Mutation/readback assertions completed: ${mutationRecords.filter((entry) => entry.result === "passed").length}\n` +
  "- Controller: one serial direct-loopback API; no MCP and no direct worker\n",
"utf8");

function timingSubset(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    if (typeof item === "number" && Number.isFinite(item)) return [[key, rounded(item)]];
    if (typeof item === "boolean") return [[key, item]];
    if (item && typeof item === "object" && !Array.isArray(item)) {
      const nested = timingSubset(item);
      return nested && Object.keys(nested).length ? [[key, nested]] : [];
    }
    return [];
  }));
}

function megaFailureDiagnostics(value) {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value) || value.ok !== false) return null;
    // Fixed producer labels authorize report text only, never an action.
    const phases = new Set([
      "native-position-preproof", "native-position-acquire", "native-position-dispatch",
      "native-position-number-preparation", "native-position-focus-only", "native-position-checkpoint",
      "native-position-release", "native-step-release",
    ]);
    const proofs = new Set([
      "native-position-target-row", "native-position-number-model", "native-position-whole-model",
      "native-position-acknowledgment", "native-position-editor-inventory", "native-position-checkpoint-context",
      "native-position-acquire-worker-result", "native-position-acquire-context", "native-position-target-selection",
      "native-position-current-model-readback", "native-position-number-closure", "native-position-number-closure-model",
      "native-position-focus-binding", "native-position-focus-current-selection", "native-position-missing-checkpoint-authority",
      "native-position-checkpoint-worker-result", "native-position-final-epoch", "native-position-contract",
      "native-tree-complete-unblocked", "native-accessible-table-identity", "native-column-header-identity",
      "native-column-headers", "native-qobject-table-identity", "native-genuine-viewport",
      "native-viewport-dpi-geometry", "native-focus-binding-schema", "native-focus-table-cursor-identity",
      "native-focus-current-selection-alignment", "native-number-policy",
    ]);
    const object = item => item && typeof item === "object" && !Array.isArray(item) ? item : null;
    const label = (item, allowed) => typeof item === "string" ? allowed.has(item) ? item : "unrecognized" : null;
    const project = (item, append = false) => {
      const source = object(item);
      if (!source) return null;
      const activation = object(source.cursorActivation);
      const nativePosition = sanitizeNativePositionDiagnostic(append ? source.nativePosition : activation?.nativePosition) ?? null;
      const positionCheckpoint = sanitizePositionCheckpoint(append ? source.positionCheckpoint : activation?.positionCheckpoint) ?? null;
      const release = object(append ? source.nativeRelease : activation?.nativeRelease);
      const nativeRelease = release ? Object.fromEntries(
        ["attempted", "workerOk", "leaseReleased", "releasedByEmit", "threw"]
          .map(key => [key, typeof release[key] === "boolean" ? release[key] : null]),
      ) : null;
      const phase = label(source.phase, phases), proofCheck = label(source.proofCheck, proofs);
      return phase === null && proofCheck === null && nativePosition === null && positionCheckpoint === null && nativeRelease === null
        ? null : { phase, proofCheck, nativePosition, positionCheckpoint, nativeRelease };
    };
    const direct = project(value), append = project(object(value.freeRowSearch)?.cursorResult, true);
    return direct === null && append === null ? null : { direct, append };
  } catch {
    // A malformed local object must not replace the original failure/assertion.
    return null;
  }
}

function recordMutationSkip(id, skipReason) {
  const declaration = mutationDeclarations.get(id);
  assert(declaration, `Nicht deklarierte optionale Mutation '${id}'.`);
  assert(isMegaDialogSkip(id, skipReason), `Unzulässige Auslassung bei '${id}'.`);
  assert.equal(declaration.phase, currentPhase, `${id}: Manifestphase stimmt nicht.`);
  assert(!mutationRecords.some((entry) => entry.id === id), `${id}: optionale Mutation wurde doppelt verbucht.`);
  mutationRecords.push({
    ...declaration,
    execution: 0,
    result: "skipped",
    skipReason,
    mutationTiming: null,
    readbackTiming: null,
  });
}

async function call(operation, args = {}, timeoutMs = 300_000, label = operation) {
  const startedAt = performance.now();
  let envelope;
  try {
    envelope = await callApiOperationEnvelope(operation, args, timeoutMs, { baseUrl });
  } catch (error) {
    operationRecords.push({
      sequence: operationRecords.length + 1,
      phase: currentPhase,
      label,
      operation,
      ok: false,
      kind: error?.kind ?? "exception",
      wallMs: rounded(performance.now() - startedAt),
      requestId: typeof error?.requestId === "string" ? error.requestId : null,
      envelopeDurationMs: null,
      workerReportedMs: null,
      workerPerformance: null,
      failureEvidence: null,
      failureDiagnostics: null,
      resultSafety: null,
    });
    throw error;
  }
  const wallMs = rounded(performance.now() - startedAt);
  const result = envelope.result;
  operationRecords.push({
    sequence: operationRecords.length + 1,
    phase: currentPhase,
    label,
    operation,
    ok: result.ok,
    kind: result.kind ?? null,
    wallMs,
    requestId: envelope.requestId,
    envelopeDurationMs: envelope.durationMs,
    workerReportedMs: Number.isFinite(result.ms) ? rounded(result.ms) : null,
    workerPerformance: timingSubset(result.performance),
    // Nur Zahlen und Booleans: diagnostisch genug fuer Guards, ohne Falltexte,
    // Pfade, Fenstertitel oder andere private Ergebnisinhalte zu kopieren.
    failureEvidence: result.ok === false ? timingSubset(result) : null,
    failureDiagnostics: megaFailureDiagnostics(result),
    resultSafety: {
      verified: typeof result.verified === "boolean" ? result.verified : null,
      foregroundLeaseUsed: typeof result.foregroundLeaseUsed === "boolean" ? result.foregroundLeaseUsed : null,
      physicalInputUsed: typeof result.physicalInputUsed === "boolean" ? result.physicalInputUsed : null,
    },
  });
  assert.equal(result.ok, true,
    `${operation} meldete ${result.kind ?? "failure"}: ${result.error ?? "ohne Fehlertext"} (Probe: ${result.lastProbeError ?? "-"})`);
  return { result, timing: operationRecords.at(-1) };
}

async function read(operation, args, assertion, label = operation, timeoutMs = 300_000) {
  const called = await call(operation, args, timeoutMs, label);
  await assertion?.(called.result);
  return called.result;
}

async function mutateAndRead(id, mutationArgs, mutationAssertion, readbackArgs, readbackAssertion, options = {}) {
  const declaration = mutationDeclarations.get(id);
  assert(declaration, `Nicht deklarierte Mutation '${id}'.`);
  assert.equal(declaration.phase, currentPhase, `${id}: Manifestphase stimmt nicht.`);
  assert(!mutationRecords.some((entry) => entry.id === id), `${id}: Mutation darf pro Journey nur einmal laufen.`);
  const record = {
    ...declaration,
    execution: mutationRecords.filter((entry) => entry.id === id).length + 1,
    result: "running",
    mutationTiming: null,
    readbackTiming: null,
  };
  mutationRecords.push(record);
  try {
    const changed = await call(
      declaration.operation,
      typeof mutationArgs === "function" ? mutationArgs() : mutationArgs,
      options.mutationTimeoutMs ?? 300_000,
      `${id}:mutation`,
    );
    record.mutationTiming = changed.timing;
    let mutationAssertionError = null;
    try { await mutationAssertion?.(changed.result); }
    catch (error) { mutationAssertionError = error; }
    const resolvedReadArgs = typeof readbackArgs === "function" ? readbackArgs(changed.result) : readbackArgs;
    const observed = await call(
      declaration.readbackOperation,
      resolvedReadArgs,
      options.readbackTimeoutMs ?? 300_000,
      `${id}:readback`,
    );
    record.readbackTiming = observed.timing;
    let readbackAssertionError = null;
    try { await readbackAssertion(observed.result, changed.result); }
    catch (error) { readbackAssertionError = error; }
    if (mutationAssertionError) throw mutationAssertionError;
    if (readbackAssertionError) throw readbackAssertionError;
    record.result = "passed";
    return { mutation: changed.result, readback: observed.result };
  } catch (error) {
    record.result = "failed";
    record.failure = String(error?.message ?? error);
    throw error;
  }
}

async function phase(name, action) {
  currentPhase = name;
  status("phase started");
  const startedAt = performance.now();
  try {
    const value = await action();
    phaseRecords.push({ phase: name, status: "passed", wallMs: rounded(performance.now() - startedAt) });
    status("phase completed");
    return value;
  } catch (error) {
    phaseRecords.push({ phase: name, status: "failed", wallMs: rounded(performance.now() - startedAt) });
    throw error;
  }
}

const pdfName = `api-mega-synthetic-${process.pid}.pdf`;
const pdfPath = join(documentsDir, pdfName);
const pdfHash = writeDeterministicDocument(pdfPath, {
  bytes: 8 * 1_024,
  seed: "canonical-live-api-mega",
  contentKey: sourceAtStart.head,
});
const pdfRef = `documents:${pdfName}`;
const healthzStartedAt = performance.now();
const initialHealthz = await readApiHealthz({ baseUrl });
const healthzWallMs = rounded(performance.now() - healthzStartedAt);
assert.equal(initialHealthz.prewarm, null, "Der native Lauf muss ohne vorgewärmte Worker starten.");
const setupWallMs = rounded(performance.now() - preflightStartedAt);

function fieldMap(state) {
  return new Map((state.fields ?? []).map((field) => [field.fieldId ?? field.id ?? field.label, field.value ?? field.wert]));
}

function findWindow(windows, predicate, message) {
  const matches = (windows.windows ?? []).filter(predicate);
  assert.equal(matches.length, 1, `${message}: ${matches.length} Treffer.`);
  return matches[0];
}

// Two further files exist only for this run: a newly created case and a second file of the opened sample copy.
const createdName = `api-mega-created-${process.pid}.GewErfass${profile.taxYear + 1}`;
const savedAsName = `api-mega-saved-as-${process.pid}${fixtures.gew.targetRef.slice(fixtures.gew.targetRef.lastIndexOf("."))}`;
const ownedCaseNames = new Set([...Object.values(fixtures).map((fixture) => fixture.targetRef.split(":").at(-1)),
  createdName, savedAsName]);
function findOwnedInstances(instances) {
  return (instances.instances ?? []).filter((instance) =>
    ownedCaseNames.has(String(instance.caseName ?? "")) ||
    (currentPid > 0 && instance.pid === currentPid));
}

function assertMenuPopupReadback(windows, changed, expectedEntry) {
  const entry = (changed.eintraege ?? []).find((candidate) => candidate.name === expectedEntry);
  assert(entry, `Menueeintrag '${expectedEntry}' fehlt.`);
  assert((windows.windows ?? []).some((candidate) => candidate.hwnd === entry.hwnd),
    `Menue-Popup fuer '${expectedEntry}' ist beim unmittelbaren API-Readback nicht mehr vorhanden.`);
}

function assertKnownLaunchDialogs(listed) {
  const dialogs = (listed.dialogs ?? []).filter((dialog) =>
    dialog.kind === "native-dialog" || dialog.kind === "qt-dialog");
  assert(dialogs.length <= 1, `Mehrdeutige Startdialoge: ${dialogs.length}.`);
  if (dialogs.length === 1) {
    assert(dialogs[0].recoveryPrompt === true || megaStartupButton(dialogs[0], currentPid),
      `Unerwarteter Startdialog '${dialogs[0].title ?? "ohne Titel"}'; nichts beantworten.`);
  }
  return dialogs;
}

function bindLaunchProcess(result, label) {
  assert(Number.isInteger(result.pid) && result.pid > 0, `${label}: Launch lieferte keine positive PID.`);
  currentPid = result.pid;
  ownedLaunchPids.add(currentPid);
  currentHwnd = Number.isInteger(result.instance?.hwnd) ? result.instance.hwnd : 0;
}

function assertLaunchReadback(listed, launched, label) {
  const dialogs = assertKnownLaunchDialogs(listed);
  const recoveryDialogs = dialogs.filter((dialog) =>
    dialog.recoveryPrompt === true && dialog.requiresCaseBinding === true);
  if (recoveryDialogs.length === 1) {
    assert.equal(dialogs.length, 1, `${label}: Recovery-Frage ist nicht der einzige Dialog.`);
    assert.equal(launched.ready, false, `${label}: Recovery-Frage darf nicht ready=true liefern.`);
    assert.equal(launched.blockedByDialog, true, `${label}: Recovery-Frage ist nicht als Blocker markiert.`);
    assert.equal(launched.instance, null, `${label}: Recovery-Frage wurde als Hauptfenster gebunden.`);
    assert.equal(currentHwnd, 0, `${label}: Recovery-Frage lieferte ein Hauptfenster-HWND.`);
    return;
  }
  assert.equal(recoveryDialogs.length, 0, `${label}: Recovery-Frage ist mehrdeutig.`);
  if (dialogs.length === 1 && launched.blockedByDialog === true) {
    assert.equal(launched.ready, false);
    assert(megaStartupButton(dialogs[0], currentPid));
    return;
  }
  assert.equal(launched.ready, true, `${label}: Launch blieb ohne verifiziertes Produktfenster.`);
  assert(Number.isInteger(currentHwnd) && currentHwnd > 0, `${label}: Launch lieferte kein gebundenes HWND.`);
}

async function maybeDiscardRecoveryPrompt(id, launched, launchReadback, expectedCaseRef, expectedCaseHash) {
  const declaration = mutationDeclarations.get(id);
  assert(declaration, `Nicht deklarierte optionale Recovery-Mutation '${id}'.`);
  const dialogs = assertKnownLaunchDialogs(launchReadback);
  const recoveryDialogs = dialogs.filter((dialog) =>
    dialog.recoveryPrompt === true && dialog.requiresCaseBinding === true);
  if (!recoveryDialogs.length) {
    recordMutationSkip(id, "no-recovery-prompt-present");
    return launchReadback;
  }
  assert.equal(recoveryDialogs.length, 1, `${id}: Recovery-Frage ist nicht eindeutig.`);
  assert.equal(launched.ready, false, `${id}: Recovery-Frage wurde parallel als bereit gemeldet.`);
  const dialog = recoveryDialogs[0];
  await mutateAndRead(
    id,
    {
      hwnd: dialog.hwnd,
      fingerprint: dialog.fingerprint,
      button: "Nein",
      expectedCaseRef,
      expectedCaseHash,
      waitMs: 8_000,
    },
    (result) => {
      assert.equal(result.closed, true);
      assert.equal(result.recoveryDiscarded, true);
      assert.equal(result.caseHashUnchanged, true);
    },
    { includeHash: true },
    (result) => {
      const owned = (result.instances ?? []).filter((instance) => instance.pid === currentPid);
      assert.equal(owned.length, 1, `${id}: Nach Recovery-Nein fehlt die exakt gestartete PID.`);
      assert.equal(owned[0].caseName, expectedCaseRef.split("/").at(-1).split(":").at(-1));
      assert.equal(owned[0].caseSha256, expectedCaseHash);
      assert(!/\(Wiederhergestellt\)/iu.test(owned[0].title ?? ""));
      currentHwnd = owned[0].hwnd;
    },
    { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
  );
  return await read("dialog_list", { pid: currentPid }, null, `${id}:fresh-dialogs`, 120_000);
}

async function maybeDismissStartupDialog(id, launchReadback, expectedRef, expectedHash) {
  const declaration = mutationDeclarations.get(id);
  assert(declaration, `Nicht deklarierte optionale Startdialog-Mutation '${id}'.`);
  const dialogs = assertKnownLaunchDialogs(launchReadback);
  if (!dialogs.length) {
    recordMutationSkip(id, "no-passive-startup-dialog-present");
    return;
  }
  const dialog = dialogs[0];
  const button = megaStartupButton(dialog, currentPid);
  assert(button, "Unbekannter Startdialog.");
  await mutateAndRead(
    id,
    { hwnd: dialog.hwnd, fingerprint: dialog.fingerprint, button, waitMs: 2_000 },
    (result) => assert.equal(result.closed, true),
    { pid: currentPid },
    (result) => assert.deepEqual(assertKnownLaunchDialogs(result), []),
    { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
  );
  await read("instances", { includeHash: true }, (result) => {
    const owned = result.instances.filter(instance => instance.pid === currentPid);
    assert.equal(owned.length, 1);
    assert.equal(owned[0].caseName, expectedRef.split("/").at(-1).split(":").at(-1));
    assert.equal(owned[0].caseSha256, expectedHash);
    assert(!/\(Wiederhergestellt\)/iu.test(owned[0].title ?? ""));
    assert(Number.isSafeInteger(owned[0].hwnd) && owned[0].hwnd > 0);
    currentHwnd = owned[0].hwnd;
  }, `${id}:case-binding`);
}

async function assertBoundUiState(label) {
  await read("ui_state", { hwnd: currentHwnd }, (result) => {
    assert.equal(result.running, true, `${label}: SSE ist nicht lesbar.`);
    assert.equal(result.instance?.hwnd, currentHwnd, `${label}: HWND-Bindung driftete.`);
  }, `${label}:ui-state`);
}

function receiptBinding(list) {
  assert.equal(list.rowsComplete, true, "Belegliste ist nicht vollstaendig.");
  assert.equal(list.count, 1, "Synthetischer Lebenszyklus erwartet genau einen Beleg.");
  assert.equal(list.rows.length, 1, "Beleglistenprojektion ist nicht eindeutig.");
  return list.rows[0];
}

const readReceiptArgs = (row, listFingerprint, hwnd) => ({
  rowRid: row.rowRid,
  rowFingerprint: row.rowFingerprint,
  expectedListFingerprint: listFingerprint,
  hwnd,
});

async function maybeCloseExactExportDialog(pid, expectedExportDialog) {
  const before = await read("dialog_list", { pid }, null, "export-post-dialogs");
  const dialogs = before.dialogs ?? [];
  if (!dialogs.length) {
    recordMutationSkip("export-success-dialog", "no-post-export-dialog-present");
    recordMutationSkip("export-dialog-cleanup", "no-post-export-dialog-present");
    return { result: "skipped", evidence: [] };
  }
  const exportDialogs = dialogs.map((dialog) => ({
    dialog,
    button: classifyPassiveExportDialog(dialog, expectedExportDialog),
  })).filter((entry) => entry.button);
  const successDialogs = dialogs.map((dialog) => ({
    dialog,
    button: classifyPassiveExportSuccessDialog(dialog),
  })).filter((entry) => entry.button);
  assert.equal(exportDialogs.length, 1,
    `Post-Export-Dialoge sind nicht exakt klassifiziert; nichts beantwortet: ${JSON.stringify(dialogs.map(exportDialogEvidence))}`);
  assert(successDialogs.length <= 1 && dialogs.length === exportDialogs.length + successDialogs.length,
    `Neben den exakt klassifizierten Exportfenstern ist ein unbekannter Dialog offen; nichts beantwortet: ${JSON.stringify(dialogs.map(exportDialogEvidence))}`);
  let remainingDialogs = dialogs;
  if (successDialogs.length === 1) {
    const { dialog, button } = successDialogs[0];
    const closedSuccess = await mutateAndRead(
      "export-success-dialog",
      { hwnd: dialog.hwnd, fingerprint: dialog.fingerprint, button, waitMs: 2_000 },
      (result) => assert.equal(result.closed, true),
      { pid },
      (after) => {
        assert(!(after.dialogs ?? []).some((entry) => entry.hwnd === dialog.hwnd),
          "Exakt klassifizierter Export-Erfolgsdialog blieb offen.");
        const parent = (after.dialogs ?? []).find((entry) => entry.hwnd === expectedExportDialog.hwnd);
        assert(classifyPassiveExportDialog(parent, expectedExportDialog),
          "Das Export-Stammfenster driftete nach dem Schliessen des Erfolgsdialogs.");
      },
      { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
    );
    remainingDialogs = closedSuccess.readback.dialogs ?? [];
  } else {
    recordMutationSkip("export-success-dialog", "no-exact-export-success-dialog-present");
  }
  const classified = remainingDialogs.map((dialog) => ({
    dialog,
    button: classifyPassiveExportDialog(dialog, expectedExportDialog),
  })).filter((entry) => entry.button);
  assert.equal(classified.length, 1);
  assert.equal(remainingDialogs.length, 1,
    `Nach dem Erfolgsdialog blieb neben dem Exportfenster ein unbekannter Dialog offen: ${JSON.stringify(remainingDialogs.map(exportDialogEvidence))}`);
  const { dialog, button } = classified[0];
  await mutateAndRead(
    "export-dialog-cleanup",
    { hwnd: dialog.hwnd, fingerprint: dialog.fingerprint, button, waitMs: 2_000 },
    (result) => assert.equal(result.closed, true),
    { pid },
    (after) => assert(!(after.dialogs ?? []).some((entry) => entry.hwnd === dialog.hwnd),
      "Exakt klassifiziertes Exportfenster blieb offen."),
    { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
  );
  return { result: "passed", evidence: dialogs.map(exportDialogEvidence) };
}

controlledRunStartedAt = performance.now();
try {
  await phase("safety", async () => {
    await read("health", {}, (result) => assert.equal(result.running, false, "SSE lief vor dem Backup."));
    const capabilities = await read("capabilities", {}, (result) => {
      assert.equal(result.profile?.id, profileId);
      assert.equal(result.profile?.interactiveReceiptLeaseActive, true);
      for (const operation of MEGA_OPERATION_CATALOG
        .filter((entry) => entry.operation.startsWith("receipt_manager_") && entry.operation !== "receipt_manager_list")
        .map((entry) => entry.operation)) {
        assert.equal(result.operationPolicy[operation].availability, "conditional", `${operation}: Lease nicht sichtbar.`);
        assert.equal(result.operationPolicy[operation].requiresInteractiveReceiptLease, true);
      }
    });
    void capabilities;
    const productInfo = await read("product_info", {}, (result) => {
      assert.equal(result.profileId, profileId);
      assert.equal(result.defaultExecutable?.exists, true);
      assert.equal(result.defaultExecutable?.supported, true);
      assert.equal(result.buildDrift?.drifted, false, "Installierter SSE-Build driftet vom Profil.");
      sseEnvironment = {
        profileId: result.profileId,
        profileStatus: result.profileStatus,
        product: result.product,
        taxYear: result.taxYear,
        engineFileMajor: result.engineFileMajor,
        verifiedBuild: result.buildDrift?.verified,
        currentBuild: result.buildDrift?.current,
        workerInitializationMs: timingSubset(result.workerInitializationMs),
      };
    });
    await read("workspace_status", {}, (result) => {
      assert.equal(result.workspaceReady, true);
      assert.equal(result.caseDirectoryReady, true);
    });
    const cases = await read("list_cases", {}, (result) => {
      const names = new Set((result.cases ?? []).map((entry) => `cases:${entry.name}`));
      assert(names.has(fixtures.gew.sourceRef) && names.has(fixtures.est.sourceRef));
    });
    void cases;
    for (const fixture of [fixtures.gew, fixtures.est]) {
      await read("case_hash", { ref: fixture.sourceRef }, (result) => assert.equal(result.sha256, fixture.sourceHash));
    }
    await mutateAndRead(
      "backup-cases",
      { destinationRef: "backups:api-mega-initial" },
      (result) => {
        assert.equal(result.verified, true);
        assert(result.anzahl >= 2);
        assert.equal(result.files.length, result.anzahl);
      },
      { ref: "backups:api-mega-initial", includeHashes: true },
      (result) => {
        const refs = (result.files ?? []).map((entry) => entry.ref);
        assert(refs.some((ref) => ref.endsWith("pruefsummen.csv")));
        for (const fixture of [fixtures.gew, fixtures.est]) {
          const sourceName = fixture.sourceRef.split(":").at(-1);
          assert(refs.some((ref) => ref.endsWith(sourceName)),
            `Backup-Readback listet den bereitgestellten offiziellen Musterfall '${fixture.id}' nicht.`);
        }
      },
    );
    await mutateAndRead(
      "copy-gew",
      {
        sourceRef: fixtures.gew.sourceRef,
        targetRef: fixtures.gew.targetRef,
        expectedSourceHash: fixtures.gew.sourceHash,
      },
      (result) => assert.equal(result.verified, true),
      { ref: fixtures.gew.targetRef },
      (result) => assert.equal(result.sha256, fixtures.gew.sourceHash),
    );
    await mutateAndRead(
      "copy-est",
      {
        sourceRef: fixtures.est.sourceRef,
        targetRef: fixtures.est.targetRef,
        expectedSourceHash: fixtures.est.sourceHash,
      },
      (result) => assert.equal(result.verified, true),
      { ref: fixtures.est.targetRef },
      (result) => assert.equal(result.sha256, fixtures.est.sourceHash),
    );
    await mutateAndRead(
      "workspace-marker",
      { ref: "workspace:api-mega-marker.txt", text: "canonical-live-api-mega\n" },
      (result) => assert(result.bytes > 0),
      { ref: "workspace:api-mega-marker.txt" },
      (result) => assert.equal(result.text, "canonical-live-api-mega\n"),
    );
    return { productInfo };
  });

  await phase("launch-and-reads", async () => {
    const launchedGew = await mutateAndRead(
      "launch-gew",
      { caseRef: fixtures.gew.targetRef, mode: fixtures.gew.mode },
      (result) => bindLaunchProcess(result, "launch-gew"),
      (result) => ({ pid: result.pid }),
      (result, changed) => assertLaunchReadback(result, changed, "launch-gew"),
    );
    const launchGewDialogs = await maybeDiscardRecoveryPrompt(
      "launch-gew-recovery-discard",
      launchedGew.mutation,
      launchedGew.readback,
      fixtures.gew.targetRef,
      fixtures.gew.sourceHash,
    );
    await maybeDismissStartupDialog("launch-gew-startup-dialog", launchGewDialogs, fixtures.gew.targetRef, fixtures.gew.sourceHash);
    await assertBoundUiState("launch-gew");
    await read("page", { hwnd: currentHwnd }, (result) => assert(result.ueberschrift));
    await read("help", { hwnd: currentHwnd }, (result) => {
      assert.equal(typeof result.seite, "string");
      assert(result.seite.length > 0, "Gebundene Eingabehilfe nennt keine Seite.");
      assert(result.abschnitte && typeof result.abschnitte === "object",
        "Gebundene Eingabehilfe liefert keine strukturierten Abschnitte.");
    });
    await read("read_full", { hwnd: currentHwnd }, (result) => assert(Array.isArray(result.elemente ?? result.elements ?? [])));
    await read("read_page", { hwnd: currentHwnd }, (result) => assert(Array.isArray(result.felder ?? result.fields ?? [])));
    await read("page_objects", { pageId: "gew.fahrzeug" }, (result) => assert.equal(result.pageId, "gew.fahrzeug"));
    await read("instances", { includeHash: true }, (result) => {
      assert.equal(result.count, 1);
      assert.equal(result.instances[0].hwnd, currentHwnd);
    });
    await read("windows", {}, (result) => assert((result.windows ?? []).some((entry) => entry.hwnd === currentHwnd)));
    // A generic sample start page cannot establish a complete position inventory;
    // the created case below reads the positions on their own overview.
    await read("subpages", { hwnd: currentHwnd }, (result) => assert(Array.isArray(result.seiten ?? result.subpages ?? [])));
    await read("warning_popup_read", { hwnd: currentHwnd, ocr: false }, (result) => assert.equal(result.active, false));
    const snap = await read("snapshot", { hwnd: currentHwnd, namedOnly: true, maxNodes: 800 }, (result) => {
      assert(result.count > 0);
      assert.equal(result.count, result.nodes.length);
    });
    const probeNode = snap.nodes.find((node) => typeof node.rid === "string" && node.rid);
    assert(probeNode, "Snapshot lieferte keine Runtime-ID fuer den Accessibility-Probe.");
    await read("accessibility_probe", {
      rid: probeNode.rid, maxDepth: 1, maxNodes: 50, includePatterns: true, includeRaw: false, hwnd: currentHwnd,
    }, (result) => assert.equal(result.node?.rid, probeNode.rid));
  });

  // The whole case from the program's own model, without opening a page. One page is then opened by its
  // model path and given a note; the next phase saves it together with the table row.
  const caseNote = { path: "", text: `Mega-Notiz ${process.pid}\n\tBeleg nachreichen – 12,50 €` };
  let tablePath;
  await phase("case-model", async () => {
    await read("case_navigation_settings", { hwnd: currentHwnd }, result => {
      assert.equal(result.backend, "qt");
      assert([result.autoActivateOnGoto, result.filterItemActiveByDefault, result.availableFilterSet, result.storeCurrentNode]
        .every(value => typeof value === "boolean"));
      assert.equal("pages" in result || "changes" in result, false);
    });
    await read("case_file_version", { hwnd: currentHwnd }, result => {
      assert.equal(result.backend, "qt");
      assert.equal(result.majorVersion, profile.taxYear);
      assert([result.majorVersion, result.minorVersion, result.techVersion]
        .every(part => Number.isInteger(part) && part >= 0 && part <= 65535));
    });
    await read("case_content_versions", { hwnd: currentHwnd }, (result) => {
      assert.equal(result.backend, "qt");
      assert.match(result.contentVersion, /^\d+(?:\.\d+)*$/u);
      assert.match(result.ericVersion, /^\d+(?:\.\d+)+$/u);
    });
    await read("case_file_status", { hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.backend, result.newFile, result.importedFile, result.readOnly], ["qt", false, true, false]);
      assert.equal("path" in result || "fileName" in result, false);
    });
    const outline = await read("case_outline", { hwnd: currentHwnd }, (result) => {
      assert.equal(result.backend, "qt");
      assert.deepEqual([result.count, result.pages.length], [result.total, result.total]);
      assert.equal(result.pages.filter((page) => page.path === result.current).length, 1, "Die offene Seite steht in der Gliederung.");
      assert.deepEqual(result.pages.filter((page) => page.note), [], "Der Musterfall traegt keine Notizen.");
      assert.equal(result.summary.notes, 0);
      assert(result.summary.sections > 0);
      assert(result.summary.visitedSections <= result.summary.sections);
    });
    const tablePage = outline.pages.find((page) => page.caption === tableProfile.heading);
    assert(tablePage, "Die Gliederung nennt die profilierte Tabellenseite.");
    tablePath = tablePage.path;
    await read("scroll", { navigationPath: tablePage.navigationPath, hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.mode, result.scrolledTo, result.verified, result.physicalInputUsed],
        ["intoview", tablePage.caption, true, false]);
    });
    const notePage = outline.pages.find((page) => page.navigationPath.length === 1 && page.kind === "page"
      && page.content === "dialog" && !page.gesperrt && page.path !== outline.current);
    assert(notePage, "Der Musterfall bietet eine freie Formularseite auf oberster Ebene.");
    caseNote.path = notePage.path;
    await read("case_read", { paths: [tablePage.path, notePage.path], hwnd: currentHwnd }, (result) => {
      assert.deepEqual(result.pages.map((page) => page.path), [tablePage.path, notePage.path]);
      assert.equal(result.current, outline.current, "Lesen aus dem Modell oeffnet keine Seite.");
      assert(result.pages[0].tables.some((table) => table.columns.some((column) => column.caption === tableProfile.amountColumn)));
      assert.deepEqual(result.pages.map((page) => "note" in page), [false, false]);
    });
    await read("case_page_status", { paths: [notePage.path, tablePage.path], hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.current, result.count], [outline.current, 2]);
      assert.deepEqual(result.pages.map(page => page.path), [notePage.path, tablePage.path]);
      for (const page of result.pages) {
        assert.deepEqual([typeof page.visited, typeof page.markedReady, typeof page.markedUnready],
          ["boolean", "boolean", "boolean"]);
      }
      assert(result.pages.filter(page => page.markedUnready).length <= outline.summary.markedUnready);
    });
    await read("case_explanations", { paths: [tablePage.path, notePage.path], hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.current, result.count], [outline.current, 2]);
      assert.deepEqual(result.pages.map(page => page.path), [tablePage.path, notePage.path]);
      for (const page of result.pages) {
        assert.deepEqual([typeof page.explanationPossible, typeof page.hasExplanation, "explanation" in page, "note" in page],
          ["boolean", "boolean", page.hasExplanation, false]);
      }
    });
    await read("case_page_topics", { paths: [tablePage.path, notePage.path], hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.current, result.count], [outline.current, 2]);
      assert.deepEqual(result.pages.map(page => page.path), [tablePage.path, notePage.path]);
      assert(result.pages.some(page => page.helpTopic || page.guideTopic || page.sectionName));
      assert(result.pages.every(page => !("arguments" in page) && !("fields" in page)));
    });
    await read("case_page_activation", { paths: [tablePage.path, notePage.path], hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.current, result.count], [outline.current, 2]);
      assert.deepEqual(result.pages.map(page => page.path), [tablePage.path, notePage.path]);
      for (const page of result.pages) {
        assert.deepEqual([page.active, page.pathActive, page.explicitFilterItem, page.deactivatable], [true, true, false, false]);
      }
    });
    await read("case_checker", { hwnd: currentHwnd }, (result) => {
      assert.equal(result.messages.length, result.count);
      const ofType = (type) => result.messages.filter((message) => message.type === type).length;
      assert.deepEqual([ofType("error"), ofType("warning"), ofType("info")],
        [outline.summary.errors, outline.summary.warnings, outline.summary.infos]);
    });
    await read("case_changes", { hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.canUndo, result.canRedo, result.count, result.changes], [false, false, 0, []]);
    });
    // Let the launch layout settle during the model reads. The same start page is still open.
    await read("snapshot_compare", { hwnd: currentHwnd, repetitions: 2 }, (result) => {
      assert.equal(result.backend, "win32-uia");
      assert.deepEqual([result.legacy.runs.length, result.bulk.runs.length, result.bulk.stats.source], [2, 2, "cache"]);
      assert.equal(result.equivalent, true);
      assert.equal(result.canaryAfter.ok, true);
      assert.equal(result.privateValuesReturned, false);
    });
    await mutateAndRead(
      "case-goto-path",
      { casePath: notePage.path, hwnd: currentHwnd },
      (result) => assert.deepEqual([result.erreicht, result.schritte, result.physicalInputUsed], [true, 1, false]),
      { under: notePage.path, hwnd: currentHwnd },
      (result) => assert.equal(result.current, notePage.path),
    );
    await mutateAndRead(
      "case-note-set",
      { casePath: notePage.path, text: caseNote.text, hwnd: currentHwnd },
      (result) => assert.deepEqual([result.changed, result.note, result.physicalInputUsed], [true, caseNote.text, false]),
      { paths: [notePage.path], hwnd: currentHwnd },
      (result) => assert.equal(result.pages[0].note, caseNote.text),
    );
    await read("case_outline", { withNote: true, hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.pages.map((page) => page.path), result.summary.notes], [[notePage.path], 1]);
    }, "case_outline:with-note");
  });

  let gewHash;
  await phase("table-and-persistence", async () => {
    let tableStart;
    await mutateAndRead(
      "goto-table",
      { name: tableProfile.heading, maxSteps: 200, useSearch: true, hwnd: currentHwnd },
      (result) => assert.equal(result.erreicht, true),
      { sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence, noKeys: true, hwnd: currentHwnd },
      (result) => {
        tableStart = result;
        assert(result.kopf.includes(tableProfile.amountColumn));
        assert.equal(formatCents(parseCents(result.summe)), result.summe);
      },
    );
    await read("read_table", { hwnd: currentHwnd }, (result) => {
      assert(Array.isArray(result.headers) && Array.isArray(result.rows) && Array.isArray(result.rowDetails));
      assert.equal(result.rowCount, result.rows.length);
      assert.equal(result.rowDetails.length, result.rows.length);
      assert(result.headers.includes(tableProfile.amountColumn));
    });
    const startSum = tableStart.summe;
    const startCents = parseCents(startSum);
    const addedAmount = "0,17";
    const correctedAmount = "0,19";
    const existing = tableStart.zeilen.flat().map((value) => String(value ?? ""));
    assert(!existing.includes(addedAmount) && !existing.includes(correctedAmount));
    const sumAfterAdd = formatCents(startCents + parseCents(addedAmount));
    const sumAfterUpdate = formatCents(startCents + parseCents(correctedAmount));
    let addedRid;
    await mutateAndRead(
      "table-add",
      {
        expectedPage: tableProfile.heading,
        werte: tableStart.kopf.map((column) => column === tableProfile.amountColumn ? addedAmount : ""),
        sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence,
        expectedBefore: startSum, expectedAfter: sumAfterAdd, hwnd: currentHwnd,
      },
      (result) => {
        assert.equal(result.verified, true);
        const amountColumnIndex = tableStart.kopf.indexOf(tableProfile.amountColumn);
        addedRid = result.zellen?.find((cell) => cell.spalte === amountColumnIndex)?.rid;
        assert.equal(typeof addedRid, "string");
      },
      { sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence, noKeys: true, hwnd: currentHwnd },
      (result) => {
        assert.equal(result.summe, sumAfterAdd);
        assert(result.zeilen.flat().map(String).includes(addedAmount));
      },
    );
    let updatedRid;
    await mutateAndRead(
      "table-update",
      {
        expectedPage: tableProfile.heading, text: addedAmount, targetRid: addedRid,
        werte: tableStart.kopf.map((column) => column === tableProfile.amountColumn ? correctedAmount : null),
        sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence,
        expectedBefore: sumAfterAdd, expectedAfter: sumAfterUpdate, hwnd: currentHwnd,
      },
      (result) => {
        assert.equal(result.verified, true);
        updatedRid = result.tableBinding?.targetRid;
        assert.equal(typeof updatedRid, "string");
      },
      { sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence, noKeys: true, hwnd: currentHwnd },
      (result) => {
        assert.equal(result.summe, sumAfterUpdate);
        const cells = result.zeilen.flat().map(String);
        assert(cells.includes(correctedAmount) && !cells.includes(addedAmount));
      },
    );
    const hashBeforeSave = (await read("case_hash", { ref: fixtures.gew.targetRef })).sha256;
    await mutateAndRead(
      "save-table",
      { caseRef: fixtures.gew.targetRef, expectedHashBefore: hashBeforeSave, hwnd: currentHwnd },
      (result) => assert.equal(result.verified, true),
      { ref: fixtures.gew.targetRef },
      (result) => {
        gewHash = result.sha256;
        assert.notEqual(result.sha256, hashBeforeSave);
      },
    );
    await mutateAndRead(
      "close-after-save",
      { pid: currentPid, hwnd: currentHwnd, discardChanges: true },
      (result) => assert.equal(result.stillRunning, false),
      {},
      (result) => assert.equal(result.running, false),
      { mutationTimeoutMs: 180_000 },
    );
    currentHwnd = 0; currentPid = 0;
    const reopenedGew = await mutateAndRead(
      "reopen-gew",
      { caseRef: fixtures.gew.targetRef, mode: fixtures.gew.mode },
      (result) => bindLaunchProcess(result, "reopen-gew"),
      (result) => ({ pid: result.pid }),
      (result, changed) => assertLaunchReadback(result, changed, "reopen-gew"),
    );
    const reopenGewDialogs = await maybeDiscardRecoveryPrompt(
      "reopen-gew-recovery-discard",
      reopenedGew.mutation,
      reopenedGew.readback,
      fixtures.gew.targetRef,
      gewHash,
    );
    await maybeDismissStartupDialog("reopen-gew-startup-dialog", reopenGewDialogs, fixtures.gew.targetRef, gewHash);
    await assertBoundUiState("reopen-gew");
    let persistedTable;
    await mutateAndRead(
      "goto-persisted-table",
      { name: tableProfile.heading, maxSteps: 200, useSearch: true, hwnd: currentHwnd },
      (result) => assert.equal(result.erreicht, true),
      { sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence, noKeys: true, hwnd: currentHwnd },
      (result) => {
        persistedTable = result;
        assert.equal(result.summe, sumAfterUpdate);
        assert(result.zeilen.flat().map(String).includes(correctedAmount));
      },
    );
    const correctedColumns = persistedTable.zeilen.flatMap((row) => row.map((cell, index) => ({ cell: String(cell ?? ""), index })))
      .filter((entry) => entry.cell === correctedAmount).map((entry) => entry.index);
    const amountIndex = persistedTable.kopf.indexOf(tableProfile.amountColumn);
    const hits = await read("find", { name: correctedAmount, hwnd: currentHwnd }, (result) => assert((result.hits ?? []).length >= 1));
    const orderedHits = [...hits.hits].sort((left, right) => left.x - right.x);
    const deleteRid = orderedHits[[...correctedColumns].sort((a, b) => a - b).indexOf(amountIndex)]?.rid;
    assert.equal(typeof deleteRid, "string");
    await mutateAndRead(
      "table-delete",
      {
        expectedPage: tableProfile.heading, text: correctedAmount, targetRid: deleteRid,
        sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence,
        expectedBefore: sumAfterUpdate, expectedAfter: startSum, hwnd: currentHwnd,
      },
      (result) => assert.equal(result.verified, true),
      { sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence, noKeys: true, hwnd: currentHwnd },
      (result) => {
        assert.equal(result.summe, startSum);
        assert(!result.zeilen.flat().map(String).includes(correctedAmount));
      },
    );
    await mutateAndRead(
      "save-table-clean",
      { caseRef: fixtures.gew.targetRef, expectedHashBefore: gewHash, hwnd: currentHwnd },
      (result) => assert.equal(result.verified, true),
      { ref: fixtures.gew.targetRef },
      (result) => {
        assert.notEqual(result.sha256, gewHash);
        gewHash = result.sha256;
      },
    );
  });

  // The note was saved with the table row and survived the reopen; it is removed and the copy saved clean again.
  await phase("case-note-persisted", async () => {
    await read("case_outline", { withNote: true, hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.pages.map((page) => page.path), result.summary.notes], [[caseNote.path], 1]);
    }, "case_outline:persisted-note");
    await read("case_read", { paths: [caseNote.path], hwnd: currentHwnd }, (result) => {
      assert.equal(result.pages[0].note, caseNote.text);
    }, "case_read:persisted-note");
    await read("case_page_notes", { paths: [caseNote.path], hwnd: currentHwnd }, result => {
      assert.deepEqual([result.backend, result.count], ["qt", 1]);
      const page = result.pages[0];
      assert.deepEqual([page.path, page.notePossible, page.hasNote, page.note, "fields" in page],
        [caseNote.path, true, true, caseNote.text, false]);
    });
    await mutateAndRead(
      "case-note-goto",
      { casePath: caseNote.path, hwnd: currentHwnd },
      (result) => assert.deepEqual([result.erreicht, result.physicalInputUsed], [true, false]),
      { under: caseNote.path, hwnd: currentHwnd },
      (result) => assert.equal(result.current, caseNote.path),
    );
    await mutateAndRead(
      "case-note-clear",
      { casePath: caseNote.path, text: "", hwnd: currentHwnd },
      (result) => assert.deepEqual([result.changed, result.previous, "note" in result], [true, caseNote.text, false]),
      { withNote: true, hwnd: currentHwnd },
      (result) => assert.deepEqual([result.count, result.summary.notes], [0, 0]),
    );
    await mutateAndRead(
      "save-note-clean",
      { caseRef: fixtures.gew.targetRef, expectedHashBefore: gewHash, hwnd: currentHwnd },
      (result) => assert.equal(result.verified, true),
      { ref: fixtures.gew.targetRef },
      (result) => {
        assert.notEqual(result.sha256, gewHash);
        gewHash = result.sha256;
      },
    );
  });

  await phase("ustva", async () => {
    const ustvaPage = `Umsatzsteuer-Voranmeldungen ${profile.taxYear}`;
    let original;
    await mutateAndRead(
      "goto-ustva",
      { name: ustvaPage, maxSteps: 200, useSearch: true, hwnd: currentHwnd },
      (result) => assert.equal(result.erreicht, true),
      { hwnd: currentHwnd },
      (result) => {
        original = result;
        assert.equal(result.pageKind, "overview");
      },
    );
    const selector = original.period.frequency === "quarterly" ? "quarter" : "month";
    const periodSelector = USTVA_PERIOD_SELECTORS[selector];
    assert(periodSelector, `UStVA-${original.period.frequency}-Zeitraumselektor ist nicht profiliert.`);
    await read("combo_options", { aid: periodSelector.aid, hwnd: currentHwnd }, (result) => {
      assert((result.options ?? []).length > 0);
      assert.equal(typeof result.current, "string");
      assert.equal(result.current, periodSelector.values[original.period.key]);
    });
    const alternate = selector === "quarter" ? (original.period.key === "q1" ? "q2" : "q1")
      : (original.period.key === "january" ? "february" : "january");
    await mutateAndRead(
      "ustva-period-change",
      {
        selector, expectedCurrent: original.period.key, value: alternate, expectedPage: ustvaPage,
        expectedCaseRef: fixtures.gew.targetRef, expectedCaseHash: gewHash, hwnd: currentHwnd,
      },
      (result) => assert.equal(result.verified, true),
      { hwnd: currentHwnd },
      (result) => assert.equal(result.period.key, alternate),
    );
    await mutateAndRead(
      "ustva-period-restore",
      {
        selector, expectedCurrent: alternate, value: original.period.key, expectedPage: ustvaPage,
        expectedCaseRef: fixtures.gew.targetRef, expectedCaseHash: gewHash, hwnd: currentHwnd,
      },
      (result) => assert.equal(result.verified, true),
      { hwnd: currentHwnd },
      (result) => {
        assert.equal(result.period.key, original.period.key);
        assert.equal(result.amounts.settlement.cents, original.amounts.settlement.cents);
      },
    );
    const originalFlag = original.flags.documents;
    await mutateAndRead(
      "ustva-flag-change",
      {
        flag: "documents", expectedBefore: originalFlag, value: !originalFlag, expectedAfter: !originalFlag,
        expectedPage: ustvaPage,
        expectedCaseRef: fixtures.gew.targetRef, expectedCaseHash: gewHash, hwnd: currentHwnd,
      },
      (result) => assert.equal(result.verified, true),
      { hwnd: currentHwnd },
      (result) => assert.equal(result.flags.documents, !originalFlag),
    );
    await mutateAndRead(
      "ustva-flag-restore",
      {
        flag: "documents", expectedBefore: !originalFlag, value: originalFlag, expectedAfter: originalFlag,
        expectedPage: ustvaPage,
        expectedCaseRef: fixtures.gew.targetRef, expectedCaseHash: gewHash, hwnd: currentHwnd,
      },
      (result) => assert.equal(result.verified, true),
      { hwnd: currentHwnd },
      (result) => assert.equal(result.flags.documents, originalFlag),
    );
    const scrollBefore = await read("scroll_page", { mode: "info", hwnd: currentHwnd }, (result) => {
      assert.equal(typeof result.scrollbar, "boolean");
    }, "ustva-viewport-before");
    const viewportBefore = readUstvaViewport(await read("snapshot", {
      hwnd: currentHwnd, namedOnly: false, maxNodes: 5000,
    }, null, "ustva-viewport-geometry-before"));
    assert.equal(scrollBefore.scrollbar, viewportBefore.overflow,
      "Scroll support must agree with the actual body and viewport geometry.");
    const originalScrollPercent = scrollBefore.position ?? 0;
    assert(Number.isFinite(originalScrollPercent) && originalScrollPercent >= 0 && originalScrollPercent <= 100);
    await mutateAndRead(
      "ustva-viewport-prepare",
      { mode: "percent", vPercent: 100, hwnd: currentHwnd },
      (result) => {
        assert.equal(result.scrollbar, viewportBefore.overflow);
        assert.equal(result.nachher ?? 0, viewportBefore.overflow ? 100 : 0);
      },
      { hwnd: currentHwnd, namedOnly: false, maxNodes: 5000 },
      assertUstvaFieldVisible,
    );
    const special = original.amounts.specialAdvancePayment;
    const changedDisplay = special.cents === 0 ? "100,00" : "0,00";
    const changedCents = special.cents === 0 ? 10_000 : 0;
    await mutateAndRead(
      "ustva-value-change",
      {
        field: "special_advance_payment", expectedBefore: special.display,
        value: changedDisplay, expectedAfter: changedDisplay, expectedPage: ustvaPage,
        expectedCaseRef: fixtures.gew.targetRef, expectedCaseHash: gewHash, hwnd: currentHwnd,
      },
      (result) => assert.equal(result.verified, true),
      { hwnd: currentHwnd },
      (result) => {
        assert.equal(result.amounts.specialAdvancePayment.cents, changedCents);
        assert.equal(result.amounts.settlement.cents,
          original.amounts.settlement.cents + special.cents - changedCents);
      },
    );
    await read("snapshot", { hwnd: currentHwnd, namedOnly: false, maxNodes: 5000 },
      assertUstvaFieldVisible, "ustva-viewport-before-value-restore");
    await mutateAndRead(
      "ustva-value-restore",
      {
        field: "special_advance_payment", expectedBefore: changedDisplay,
        value: special.display, expectedAfter: special.display, expectedPage: ustvaPage,
        expectedCaseRef: fixtures.gew.targetRef, expectedCaseHash: gewHash, hwnd: currentHwnd,
      },
      (result) => assert.equal(result.verified, true),
      { hwnd: currentHwnd },
      (result) => {
        assert.equal(result.amounts.specialAdvancePayment.cents, special.cents);
        assert.equal(result.amounts.settlement.cents, original.amounts.settlement.cents);
      },
    );
    await mutateAndRead(
      "ustva-viewport-restore",
      { mode: "percent", vPercent: originalScrollPercent, hwnd: currentHwnd },
      (result) => {
        assert.equal(result.scrollbar, viewportBefore.overflow);
        assert.equal(result.nachher ?? 0, originalScrollPercent);
      },
      { mode: "info", hwnd: currentHwnd },
      (result) => {
        assert.equal(result.scrollbar, viewportBefore.overflow);
        assert.equal(result.position ?? 0, originalScrollPercent);
      },
    );
    await mutateAndRead(
      "ustva-section-open",
      { section: "input_tax", expectedPage: ustvaPage, hwnd: currentHwnd },
      (result) => assert.equal(result.ustva?.targetPage, "Abziehbare Vorsteuer"),
      { hwnd: currentHwnd },
      (result) => assert.equal(result.pageKind, "input_tax"),
    );
    await mutateAndRead(
      "ustva-section-restore",
      {
        name: "Zurück", expectedPageBefore: "Abziehbare Vorsteuer",
        expectedPageAfter: ustvaPage, waitMs: 3_000, hwnd: currentHwnd,
      },
      (result) => assert.equal(result.verified, true),
      { hwnd: currentHwnd },
      (result) => {
        assert.equal(result.pageKind, "overview");
        assert.equal(result.period.key, original.period.key);
        assert.equal(result.amounts.settlement.cents, original.amounts.settlement.cents);
      },
      { mutationTimeoutMs: 120_000 },
    );
  });

  await phase("artifacts", async () => {
    await mutateAndRead(
      "screenshot-result",
      { resultRef: "results:api-mega.png", includeImage: false, hwnd: currentHwnd },
      (result) => assert.equal(result.shot?.path, "results:api-mega.png"),
      { ref: "results:.", includeHashes: true },
      (result) => {
        const image = result.files.find((entry) => entry.ref === "results:api-mega.png");
        assert(image);
        assert.match(image.sha256, /^[A-F0-9]{64}$/iu);
      },
    );
    const exportButton = "Klicken Sie hier, um Ihre Daten zu exportieren";
    let exportDialog;
    await mutateAndRead(
      "export-open",
      { resultRef: "results:api-mega-csv", hwnd: currentHwnd },
      (result) => {
        assert.equal(result.offeneDialoge, 1);
        exportDialog = result.dialog;
        assert((exportDialog.buttons ?? []).some((button) => button.name === exportButton));
      },
      { pid: currentPid },
      (result) => {
        const matchingDialogs = (result.dialogs ?? []).filter((dialog) =>
          dialog.hwnd === exportDialog.hwnd && dialog.title === exportDialog.title &&
          (dialog.buttons ?? []).some((button) => button.name === exportButton && button.enabled !== false));
        assert.equal(matchingDialogs.length, 1,
          "Der Exportdialog ist beim unmittelbaren Readback nicht mehr eindeutig gebunden.");
        exportDialog = matchingDialogs[0];
      },
    );
    await mutateAndRead(
      "export-trigger",
      { hwnd: exportDialog.hwnd, fingerprint: exportDialog.fingerprint, button: exportButton, waitMs: 3_000 },
      null,
      { pid: currentPid },
      (result) => {
        assert.equal(result.backend, "qt-win32-uia");
        const folder = result.dialogs.filter(dialog => dialog.title === "Ausgabe-Verzeichnis wählen");
        assert.equal(folder.length, 1);
        assert.deepEqual([folder[0].kind, folder[0].uiaReadOk, folder[0].pid], ["native-dialog", true, currentPid]);
        assert.match(folder[0].fingerprint, /^[A-F0-9]{64}$/u);
      },
      { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
    );
    await mutateAndRead(
      "export-folder",
      { expectedDialogTitle: "Ausgabe-Verzeichnis wählen", resourceRef: "results:api-mega-csv", waitMs: 5_000 },
      (result) => assert.equal(result.dialogClosed, true),
      { pid: currentPid },
      (result) => assert(!(result.dialogs ?? []).some((dialog) => dialog.title === "Ausgabe-Verzeichnis wählen")),
      { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
    );
    let csvFiles = [];
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const listing = await read("workspace_file_list", { ref: "results:api-mega-csv", includeHashes: true });
      csvFiles = (listing.files ?? []).filter((entry) => entry.ref.toLowerCase().endsWith(".csv"));
      if (csvFiles.some((entry) => entry.bytes > 0)) break;
      await wait(500);
    }
    assert(csvFiles.length > 0 && csvFiles.some((entry) => entry.bytes > 0), "CSV-Export lieferte keine nichtleere Datei.");
    await maybeCloseExactExportDialog(currentPid, exportDialog);
    let valuesWindow;
    await mutateAndRead(
      "result-details-open",
      { openIfNeeded: true, hwnd: currentHwnd },
      (result) => assert.equal(result.vollstaendig, true),
      {},
      (result) => {
        valuesWindow = findWindow(result, (entry) => String(entry.title ?? "").startsWith("Werte-Info:"), "Werte-Info");
      },
    );
    await mutateAndRead(
      "result-details-close",
      {
        pid: valuesWindow.pid, hwnd: valuesWindow.hwnd,
        titleFingerprint: valuesWindow.titleFingerprint, waitMs: 2_000,
      },
      (result) => assert.equal(result.closed, true),
      {},
      (result) => assert(!(result.windows ?? []).some((entry) => entry.hwnd === valuesWindow.hwnd)),
      { mutationTimeoutMs: 120_000 },
    );
    const artifactMenuOpened = await mutateAndRead(
      "artifact-menu-open",
      { name: "Datei", hwnd: currentHwnd },
      (result) => assert(JSON.stringify(result).includes("Export für das Finanzamt")),
      {},
      (result, changed) => assertMenuPopupReadback(result, changed, "Export für das Finanzamt (CSV-Dateien)"),
      { mutationTimeoutMs: 120_000 },
    );
    const artifactMenuEntry = (artifactMenuOpened.mutation.eintraege ?? [])
      .find((entry) => entry.name === "Export für das Finanzamt (CSV-Dateien)");
    assert(Number.isInteger(artifactMenuEntry?.hwnd) && artifactMenuEntry.hwnd > 0,
      "Datei-Menue lieferte kein gebundenes Popup-HWND.");
    await mutateAndRead(
      "artifact-menu-close",
      { name: "Datei", hwnd: currentHwnd },
      (result) => assert.equal(result.popupCountAfter, 0),
      {},
      (result) => assert(!(result.windows ?? []).some((entry) => entry.hwnd === artifactMenuEntry.hwnd),
        "Das exakt gebundene Datei-Menue-Popup ist im unmittelbaren windows-Readback noch vorhanden."),
      { mutationTimeoutMs: 120_000 },
    );
    await read("menu", { alle: true, hwnd: currentHwnd }, (result) => {
      const menus = result.baum ?? [];
      assert.deepEqual(result.menues, menus.map((menu) => menu.name), "menu alle=true: menues und baum weichen ab.");
      assert.deepEqual(menus.filter((menu) => ["Datei", "Extras"].includes(menu.name)).map((menu) => menu.name),
        ["Datei", "Extras"], "menu alle=true liefert Datei und Extras nicht in Leisten-Reihenfolge.");
      assert(menus.every((menu) => menu.gesperrt === true || menu.anzahl > 0),
        "menu alle=true lieferte ein ungesperrtes Menue ohne Eintraege.");
      assert(menus.find((menu) => menu.name === "Datei").eintraege
        .some((entry) => entry.name === "Export für das Finanzamt (CSV-Dateien)" && entry.gesperrt === false),
      "menu alle=true: Datei-Menue ohne den profilierten CSV-Export.");
    }, "menu-all:read", 120_000);
    await read("windows", {}, (result) => assert(!(result.windows ?? []).some((entry) =>
      entry.pid === currentPid && /PopupDropShadow|SysShadow/u.test(String(entry.cls ?? ""))),
    "Nach menu alle=true ist noch ein Menue-Popup sichtbar."), "menu-all:windows");
  });

  // The checker, several table rows at once, a scenario and a second file, all from the open sample copy.
  let savedAsHash;
  await phase("checker-and-extras", async () => {
    let tableStart;
    await mutateAndRead(
      "extras-goto-table",
      { casePath: tablePath, hwnd: currentHwnd },
      (result) => assert.deepEqual([result.erreicht, result.ueberschrift, result.physicalInputUsed], [true, tableProfile.heading, false]),
      { sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence, noKeys: true, hwnd: currentHwnd },
      (result) => {
        tableStart = result;
        assert(result.kopf.includes(tableProfile.amountColumn));
      },
    );
    // With this page open the topic tree is longer than its window, so it must really move:
    // down away from its first node and back to exactly that node.
    const treeStart = await read("tree_top", { hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.gerollt, result.physicalInputUsed, result.backend], ["oben", false, "qt"]);
      assert(result.ersterKnoten, "Der Themenbaum nennt seinen ersten Knoten.");
    }, "tree_top:start");
    await read("tree_scroll", { direction: "down", steps: 3, hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.gerollt, result.bewegt, result.physicalInputUsed], ["down", true, false]);
      assert.notEqual(result.ersterKnoten, treeStart.ersterKnoten, "Der aufgeklappte Themenbaum ist laenger als sein Fenster und rollt.");
    });
    await read("tree_top", { hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.gerollt, result.bewegt, result.ersterKnoten], ["oben", true, treeStart.ersterKnoten]);
    }, "tree_top:back");
    let checkerEntry;
    await mutateAndRead(
      "checker-run",
      { hwnd: currentHwnd },
      (result) => {
        assert.deepEqual([result.gestartet, result.konsistent], [true, true]);
        const entries = [...result.fragenWarnungen, ...result.tippsZusatzinfos];
        assert.equal(entries.length + result.sonstige.length, result.gesamt);
        assert(entries.length > 0, "Der Musterfall liefert mindestens eine Pruefermeldung.");
        checkerEntry = entries[0].text;
      },
      { hwnd: currentHwnd },
      (result, changed) => assert.deepEqual([result.aktiv, result.gesamt, result.aufgeklappt], [true, changed.gesamt, []]),
    );
    await mutateAndRead(
      "checker-open",
      { name: checkerEntry, hwnd: currentHwnd },
      (result) => {
        assert.deepEqual([result.meldung, result.resultingState], [checkerEntry, "detail-verified"]);
        assert(result.text.length > 0, "Die Detailkarte nennt ihren Wortlaut.");
      },
      { hwnd: currentHwnd },
      (result) => assert.deepEqual(result.aufgeklappt, [checkerEntry]),
    );
    await read("checker_detail", { name: checkerEntry, hwnd: currentHwnd }, (result) => {
      assert.deepEqual([result.meldung, result.strukturiertOk, result.ocrVerwendet, result.physicalInputUsed],
        [checkerEntry, true, false, false]);
      assert(result.text.length > 0, "Die offene Detailkarte ist lesbar.");
    });
    await mutateAndRead(
      "checker-reset",
      { hwnd: currentHwnd },
      (result) => assert.deepEqual([result.geschlossen, result.ohneOffeneKarten], [[checkerEntry], true]),
      { hwnd: currentHwnd },
      (result) => assert.deepEqual([result.aktiv, result.aufgeklappt], [true, []]),
    );
    await mutateAndRead(
      "checker-close",
      { hwnd: currentHwnd },
      (result) => assert.deepEqual([result.closed, result.verified, result.dirtyAfter], [true, true, result.dirtyBefore]),
      { hwnd: currentHwnd },
      (result) => assert.deepEqual([result.steuerpruefer.aktiv, result.seite, result.backend], [false, tableProfile.heading, "qt"]),
    );
    const rowAmounts = ["0,21", "0,23"];
    const existing = tableStart.zeilen.flat().map((value) => String(value ?? ""));
    assert(rowAmounts.every((amount) => !existing.includes(amount)));
    const sumAfterRows = formatCents(rowAmounts.reduce((sum, amount) => sum + parseCents(amount), parseCents(tableStart.summe)));
    await mutateAndRead(
      "table-add-rows",
      {
        expectedPage: tableProfile.heading,
        zeilen: rowAmounts.map((amount) => ({
          werte: tableStart.kopf.map((column) => column === tableProfile.amountColumn ? amount : ""),
        })),
        sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence,
        expectedBefore: tableStart.summe, expectedAfter: sumAfterRows, hwnd: currentHwnd,
      },
      (result) => assert.deepEqual([result.verified, result.requestedCount, result.completedCount, result.sumAfter],
        [true, rowAmounts.length, rowAmounts.length, sumAfterRows]),
      { sumLabel: tableProfile.sumLabel, sumOccurrence: tableProfile.sumOccurrence, noKeys: true, hwnd: currentHwnd },
      (result) => {
        assert.equal(result.summe, sumAfterRows);
        const cells = result.zeilen.flat().map(String);
        assert(rowAmounts.every((amount) => cells.includes(amount)));
      },
    );
    const scenarioText = `${JSON.stringify({
      schemaVersion: 2, name: "api mega scenario", resultFile: "api-mega-scenario-result.json",
      steps: [
        { id: "seite", operation: "page", args: { hwnd: currentHwnd }, capture: ["ueberschrift"] },
        { id: "zeilen", operation: "read_page", args: { hwnd: currentHwnd }, capture: ["heading"] },
      ],
      finally: [{ id: "abschluss", operation: "page", args: { hwnd: currentHwnd }, capture: ["ok"] }],
    })}\n`;
    await mutateAndRead(
      "scenario-file",
      { ref: "workspace:api-mega-scenario.json", text: scenarioText },
      (result) => assert(result.bytes > 0),
      { ref: "workspace:api-mega-scenario.json" },
      (result) => assert.equal(result.text, scenarioText),
    );
    await mutateAndRead(
      "scenario-run",
      { scenarioRef: "workspace:api-mega-scenario.json", resultRef: "results:api-mega-scenario-result.json" },
      (result) => {
        assert.deepEqual([result.result.status, result.result.mainOk, result.result.cleanupOk], ["ok", true, true]);
        assert.deepEqual(result.result.steps.map((step) => [step.id, step.ok]), [["seite", true], ["zeilen", true]]);
        assert.deepEqual([result.result.steps[0].values.ueberschrift, result.result.steps[1].values.heading],
          [tableProfile.heading, tableProfile.heading]);
      },
      { ref: "results:api-mega-scenario-result.json" },
      (result) => assert.deepEqual([JSON.parse(result.text).status, JSON.parse(result.text).steps.length], ["ok", 2]),
    );
    await mutateAndRead(
      "result-details-reopen",
      { openIfNeeded: true, hwnd: currentHwnd },
      (result) => assert.equal(result.vollstaendig, true),
      {},
      (result) => assert(findWindow(result, (entry) => String(entry.title ?? "").startsWith("Werte-Info:"), "Werte-Info vor dismiss")),
    );
    await mutateAndRead(
      "dismiss-tool-windows",
      { hwnd: currentHwnd },
      (result) => {
        assert(result.geschlossen >= 1, "Das offene Hilfsfenster wurde geschlossen.");
        assert.deepEqual(result.stehenGelassen, []);
      },
      {},
      (result) => assert.deepEqual((result.windows ?? []).filter((entry) =>
        entry.pid === currentPid && String(entry.title ?? "").startsWith("Werte-Info:")), []),
      { mutationTimeoutMs: 120_000 },
    );
    const savedAsRef = `cases:${savedAsName}`;
    await mutateAndRead(
      "save-as-gew",
      { sourceRef: fixtures.gew.targetRef, expectedSourceHash: gewHash, targetRef: savedAsRef, hwnd: currentHwnd },
      (result) => {
        assert.deepEqual([result.savedAs, result.verified, result.attachedPath, result.transmitted], [true, true, savedAsRef, false]);
        assert.equal(result.sourceHash.toUpperCase(), gewHash.toUpperCase());
        savedAsHash = result.targetHash;
      },
      { ref: savedAsRef },
      (result) => {
        assert.equal(result.sha256.toUpperCase(), savedAsHash.toUpperCase());
        assert.notEqual(result.sha256.toUpperCase(), gewHash.toUpperCase(), "Die zweite Datei traegt die neuen Tabellenzeilen.");
      },
      { mutationTimeoutMs: 180_000 },
    );
    await read("case_hash", { ref: fixtures.gew.targetRef },
      (result) => assert.equal(result.sha256.toUpperCase(), gewHash.toUpperCase(), "Speichern unter laesst die Ausgangsdatei unveraendert."),
      "case_hash:save-as-source");
    await mutateAndRead(
      "close-gew",
      { pid: currentPid, hwnd: currentHwnd, discardChanges: true },
      (result) => assert.equal(result.stillRunning, false),
      {},
      (result) => assert.equal(result.running, false),
      { mutationTimeoutMs: 180_000 },
    );
    currentHwnd = 0; currentPid = 0;
  });

  // A newly created case: master data by typed paths, a choice that must reach the program's own model,
  // a checkbox, an income position and the program's search box.
  let createdHash;
  await phase("created-case", async () => {
    const createdRef = `cases:${createdName}`, createdBackupRef = `backups:${createdName}`;
    const masterPage = "gew_erfass.allgemeine_angaben_unternehmen", masterHeading = "Allgemeine Angaben zum Unternehmen";
    const vatPage = "gew_erfass.themenfilter_umsatzsteuer", vatHeading = "Themenfilter/Angaben zur Umsatzsteuer";
    const incomeHeading = "Übersicht Betriebseinnahmen", overviewHeading = "Erlöse Lieferungen/Leistungen";
    const incomeKind = ".AngabenUnternehmen.GruppeNichtInModusKonsUSt.Einkunftsart.Combobox", positionName = "Beratung";
    await mutateAndRead(
      "case-create",
      { targetRef: createdRef, mode: "einurvor" },
      (result) => {
        assert.deepEqual([result.created, result.caseRef, result.heading, result.effects.submissionPerformed],
          [true, createdRef, masterHeading, false]);
        assert(Number.isInteger(result.pid) && result.pid > 0 && Number.isInteger(result.hwnd) && result.hwnd > 0);
        currentPid = result.pid; currentHwnd = result.hwnd; createdHash = result.sha256;
        ownedLaunchPids.add(currentPid);
      },
      { ref: createdRef },
      (result) => assert.equal(result.sha256.toUpperCase(), createdHash.toUpperCase()),
      { mutationTimeoutMs: 300_000 },
    );
    const binding = { pid: currentPid, hwnd: currentHwnd, expectedCaseRef: createdRef, expectedCaseHash: createdHash };
    await read("case_file_status", { hwnd: currentHwnd }, (result) => {
      // The wizard has already saved the file. The model still calls it new in this session.
      assert.deepEqual([result.backend, result.newFile, result.importedFile, result.readOnly], ["qt", true, false, false]);
    }, "case_file_status:created");
    await mutateAndRead(
      "created-backup",
      { sourceRef: createdRef, targetRef: createdBackupRef, expectedSourceHash: createdHash },
      (result) => assert.equal(result.verified, true),
      { ref: "backups:.", includeHashes: true },
      (result) => assert.equal(result.files.find((entry) => entry.ref === createdBackupRef).sha256.toUpperCase(), createdHash.toUpperCase()),
    );
    const createdOutline = await read("case_outline", { hwnd: currentHwnd }, (result) => {
      assert.equal(result.pages.find((page) => page.path === result.current).caption, masterHeading);
    }, "case_outline:created");
    await mutateAndRead(
      "tracked-name",
      { ...binding, pageId: masterPage, fieldId: "name_unternehmer", expectedBefore: "", value: "Muster", expectedAfter: "Muster" },
      (result) => assert.deepEqual([result.verified, result.feld.nachher, result.ungespeichert, result.commitDetails.physicalInputUsed],
        [true, "Muster", true, false]),
      { pageId: masterPage, hwnd: currentHwnd },
      (result) => assert.equal(fieldMap(result).get("name_unternehmer"), "Muster"),
      { mutationTimeoutMs: 180_000 },
    );
    await mutateAndRead(
      "combo-income-kind",
      { ...binding, expectedPage: masterHeading, aid: incomeKind, expectedCurrent: "", value: "Gewerbebetrieb", expectedAfter: "Gewerbebetrieb" },
      (result) => assert.deepEqual([result.verified, result.after, result.method, result.physicalInputUsed],
        [true, "Gewerbebetrieb", "qt-combo-activated", false]),
      { paths: [createdOutline.current], hwnd: currentHwnd },
      // The list on the page alone proves nothing: the program's own model must hold the choice.
      (result) => assert.equal(result.pages[0].fields.find((field) => field.path === `/${incomeKind}`).value, "Gewerbebetrieb"),
    );
    let wageTax;
    await mutateAndRead(
      "created-vat-page",
      { aid: "AngabenUnternehmen.Steuerarten.Button", hwnd: currentHwnd, expectedPageBefore: masterHeading, expectedPageAfter: vatHeading, waitMs: 9_000 },
      // Leaving the master page raises a warning when the model lacks the kind of income.
      (result) => assert.deepEqual([result.verified, result.ueberschriftNachher, result.dialoge], [true, vatHeading, []]),
      { pageId: vatPage, hwnd: currentHwnd },
      (result) => {
        assert.equal(result.onExpectedPage, true);
        assert.match(String(fieldMap(result).get("lohnsteueranmeldungen")), /^(?:True|False)$/u);
        wageTax = fieldMap(result).get("lohnsteueranmeldungen") === "True";
      },
    );
    await mutateAndRead(
      "toggle-wage-tax",
      { ...binding, expectedPage: vatHeading, aid: ".WeitereAngabenUnternehmen.Lohnsteuer", expectedBefore: wageTax, value: !wageTax, expectedAfter: !wageTax },
      (result) => assert.deepEqual([result.verified, result.before, result.after, result.method], [true, wageTax, !wageTax, "qt-checkbox-click"]),
      { pageId: vatPage, hwnd: currentHwnd },
      (result) => assert.equal(String(fieldMap(result).get("lohnsteueranmeldungen")).toLowerCase(), String(!wageTax)),
    );
    const incomePage = createdOutline.pages.find((page) => page.caption === "Betriebseinnahmen" && page.content === "dialog");
    assert(incomePage, "Die Gliederung des neuen Falls nennt die Betriebseinnahmen.");
    await mutateAndRead(
      "created-goto-income",
      { casePath: incomePage.path, hwnd: currentHwnd },
      (result) => assert.deepEqual([result.erreicht, result.ueberschrift, result.physicalInputUsed], [true, incomeHeading, false]),
      { hwnd: currentHwnd },
      (result) => assert.equal(result.unterseiten.filter((entry) => entry.aid.endsWith(".BE.Einnahmen.Button")).length, 1),
    );
    await mutateAndRead(
      "created-open-positions",
      { aid: ".BE.Einnahmen.Button", hwnd: currentHwnd, expectedPageBefore: incomeHeading, expectedPageAfter: overviewHeading, waitMs: 9_000 },
      (result) => assert.deepEqual([result.verified, result.ueberschriftNachher, result.backend, result.physicalInputUsed],
        [true, overviewHeading, "qt", false]),
      { hwnd: currentHwnd },
      (result) => assert.deepEqual(result.positionen, []),
    );
    await mutateAndRead(
      "position-create",
      { hwnd: currentHwnd, expectedCaseRef: createdRef, expectedCaseHash: createdHash, backupRef: createdBackupRef, name: positionName, expectedPositions: [] },
      (result) => assert.deepEqual([result.verified, result.page, result.afterPositions, result.physicalInputUsed],
        [true, `Einnahmen: ${positionName}`, [{ name: positionName, net: "0,00" }], false]),
      { sumLabel: "Summe der Einnahmen (netto)", sumOccurrence: 1, noKeys: true, hwnd: currentHwnd },
      (result) => assert.deepEqual([result.summe, result.zeilen], ["0,00", []]),
      { mutationTimeoutMs: 180_000 },
    );
    await mutateAndRead(
      "position-back",
      { name: "Zurück", hwnd: currentHwnd, expectedPageBefore: `Einnahmen: ${positionName}`, expectedPageAfter: overviewHeading, waitMs: 3_000 },
      (result) => assert.deepEqual([result.verified, result.ueberschriftNachher], [true, overviewHeading]),
      { hwnd: currentHwnd },
      (result) => assert.deepEqual(result.positionen, [positionName]),
    );
    // A second edit must work even when the first query produced completion suggestions.
    const searchFields = (await read("find", { type: "Edit", hwnd: currentHwnd }, null, "find:search-box")).hits
      .filter((hit) => hit.aid.endsWith(".SearchSSE.QLineEdit"));
    assert.equal(searchFields.length, 1, "Das Programm zeigt genau ein Suchfeld.");
    await mutateAndRead(
      "search-box-set",
      { rid: searchFields[0].rid, expectedBefore: "", value: "Umsatz", expectedAfter: "Umsatz", hwnd: currentHwnd },
      (result) => assert.deepEqual([result.verified, result.after, result.physicalInputUsed], [true, "Umsatz", false]),
      { rid: searchFields[0].rid, hwnd: currentHwnd },
      (result) => assert.equal(result.value, "Umsatz"),
    );
    await mutateAndRead(
      "search-box-clear",
      { rid: searchFields[0].rid, expectedBefore: "Umsatz", value: "", expectedAfter: "", hwnd: currentHwnd },
      (result) => assert.deepEqual([result.backend, result.verified, result.after, result.physicalInputUsed], ["qt", true, "", false]),
      { rid: searchFields[0].rid, hwnd: currentHwnd },
      (result) => assert.equal(result.value, ""),
    );
    await mutateAndRead(
      "close-created",
      { pid: currentPid, hwnd: currentHwnd, discardChanges: true },
      (result) => assert.equal(result.stillRunning, false),
      {},
      (result) => assert.equal(result.running, false),
      { mutationTimeoutMs: 180_000 },
    );
    currentHwnd = 0; currentPid = 0;
  });

  // The sample copy once more, on the program's hidden desktop: started, read and stopped without a visible window.
  await phase("hidden-desktop", async () => {
    let hidden;
    await mutateAndRead(
      "desktop-start",
      { caseRef: fixtures.gew.targetRef, mode: fixtures.gew.mode },
      (result) => {
        assert(Number.isInteger(result.pid) && result.pid > 0, "Der versteckte Start nennt seinen Prozess.");
        assert.equal(typeof result.desktop, "string");
        hidden = result;
      },
      {},
      (result, changed) => assert.deepEqual([result.aktiv, result.sseLaeuft, result.pid, result.desktop],
        [true, true, changed.pid, changed.desktop]),
      { mutationTimeoutMs: 180_000 },
    );
    const hiddenInstances = await read("instances", {}, (result) => {
      assert.deepEqual([result.count, result.instances[0].pid, result.instances[0].foreground], [1, hidden.pid, false]);
    }, "instances:hidden-desktop");
    await read("page", { hwnd: hiddenInstances.instances[0].hwnd }, (result) => assert(result.ueberschrift), "page:hidden-desktop");
    await mutateAndRead(
      "desktop-stop",
      { discardChanges: true },
      (result) => assert.deepEqual([result.processExited, result.desktopMarkeEntfernt, result.hartBeendet], [true, true, false]),
      {},
      (result) => assert.deepEqual([result.aktiv, result.sseLaeuft], [false, false]),
      { mutationTimeoutMs: 180_000 },
    );
    await read("health", {}, (result) => assert.equal(result.running, false), "health:after-hidden-desktop");
  });

  // Both files of this run leave the case folder. The archive wants the whole folder named, including the
  // backup the program wrote beside the saved sample copy; every file that stays is named with its hash.
  await phase("archive", async () => {
    const archived = [createdName, savedAsName];
    const caseFiles = (listing) => listing.files.map((entry) => ({ name: entry.ref.slice("cases:".length), sha256: entry.sha256 }))
      .filter((entry) => !entry.name.includes("/"));
    const before = caseFiles(await read("workspace_file_list", { ref: "cases:.", includeHashes: true }, null, "workspace_file_list:before-archive"));
    assert.deepEqual(archived.map((name) => before.filter((entry) => entry.name === name).length), [1, 1]);
    const remaining = before.filter((entry) => !archived.includes(entry.name))
      .map((entry) => ({ name: entry.name, expectedSha256: entry.sha256 }));
    await mutateAndRead(
      "archive-cases",
      {
        destinationRef: "backups:api-mega-archive",
        cases: [{ name: createdName, expectedSha256: createdHash }, { name: savedAsName, expectedSha256: savedAsHash }],
        expectedRemaining: remaining,
      },
      (result) => assert.deepEqual([result.archived, result.verified, result.recoverable, result.remaining.length],
        [archived.length, true, true, remaining.length]),
      { ref: "cases:.", includeHashes: true },
      (result) => assert.deepEqual(caseFiles(result).map((entry) => entry.name).sort(), remaining.map((entry) => entry.name).sort()),
      { mutationTimeoutMs: 180_000 },
    );
    await read("list_cases", {}, (result) => {
      assert.deepEqual(archived.map((name) => result.cases.filter((entry) => entry.name === name).length), [0, 0]);
    }, "list_cases:after-archive");
  });

  await phase("est-and-collect", async () => {
    const launchedEst = await mutateAndRead(
      "launch-est",
      { caseRef: fixtures.est.targetRef, mode: fixtures.est.mode },
      (result) => bindLaunchProcess(result, "launch-est"),
      (result) => ({ pid: result.pid }),
      (result, changed) => assertLaunchReadback(result, changed, "launch-est"),
    );
    const launchEstDialogs = await maybeDiscardRecoveryPrompt(
      "launch-est-recovery-discard",
      launchedEst.mutation,
      launchedEst.readback,
      fixtures.est.targetRef,
      fixtures.est.sourceHash,
    );
    await maybeDismissStartupDialog("launch-est-startup-dialog", launchEstDialogs, fixtures.est.targetRef, fixtures.est.sourceHash);
    await assertBoundUiState("launch-est");
    const taxOutline = await read("case_outline", { hwnd: currentHwnd }, result => {
      assert.equal(result.backend, "qt");
      assert(result.pages.some(page => !page.gesperrt && page.content === "filter"));
    }, "case_outline:tax");
    const openPaths = new Set(taxOutline.pages.filter(page => !page.gesperrt).map(page => page.path));
    const filters = taxOutline.pages.filter(page => !page.gesperrt && page.content === "filter").map(page => page.path);
    const filterPages = await read("case_read", { hwnd: currentHwnd, paths: filters }, result => {
      assert.deepEqual(result.pages.map(page => page.path), filters);
    }, "case_read:tax-filters");
    const captions = new Map(filterPages.pages.flatMap(page => page.items).filter(item => openPaths.has(item.path))
      .map(item => [item.path, item.caption]));
    const filterPaths = [...captions.keys()].slice(0, 20);
    assert(filterPaths.length > 0);
    await read("case_filter_details", { hwnd: currentHwnd, paths: filterPaths }, result => {
      assert.equal(result.current, taxOutline.current);
      assert.deepEqual(result.pages.map(page => page.path), filterPaths);
      assert.deepEqual(result.pages.map(page => page.filterCaption), filterPaths.map(path => captions.get(path)));
      assert(result.pages.some(page => page.filterDescription.length > 0));
    });
    const terminalHeading = fixtures.est.terminalCollect?.headingAtLaunch;
    assert.equal(typeof terminalHeading, "string", "ESt-Fixture braucht eine profilierte Collect-Endseite.");
    await read("page", { hwnd: currentHwnd }, (result) => assert.equal(result.ueberschrift, terminalHeading));
    await read("find", { name: "Weiter", contains: true, hwnd: currentHwnd }, (result) => {
      assert.equal(result.incomplete, false, "UIA-Suche nach 'Weiter' blieb unvollstaendig.");
      const forwardControls = (result.hits ?? []).filter((hit) =>
        ["Button", "Hyperlink"].includes(hit.type) && /^Weiter\b/u.test(hit.name?.trim() ?? ""));
      assert.deepEqual(forwardControls, [], `Profilseite '${terminalHeading}' ist keine bewiesene Collect-Endseite.`);
    }, "terminal-forward-proof");
    let collected;
    let collectReportedHash;
    await mutateAndRead(
      "collect-result",
      { resultRef: "results:api-mega-collect.json", maxPages: 2, hwnd: currentHwnd },
      (result) => {
        assert.equal(result.vollstaendig, true);
        assert.equal(result.stopKind, "end-of-branch");
        assert.equal(result.anzahl, 1);
        assert.equal(result.advancedAfterLastCaptured, false);
        assert.equal(result.currentHeadingAfter, terminalHeading);
        assert.match(result.dateiHash, /^[A-F0-9]{64}$/iu);
        collectReportedHash = result.dateiHash;
      },
      { ref: "results:api-mega-collect.json" },
      (result) => {
        collected = JSON.parse(result.text);
        assert.equal(collected.vollstaendig, true);
        assert.equal(collected.stopKind, "end-of-branch");
        assert.equal(collected.anzahl, 1);
        assert.equal(collected.seiten?.length, 1);
        assert.equal(collected.seiten[0].ueberschrift, terminalHeading);
      },
    );
    const fields = collected.seiten.flatMap((page) => (page.felder ?? []).map((field) => ({ page, field })));
    const unique = fields.find(({ page, field }) =>
      field.label && typeof field.wert === "string" &&
      fields.filter((entry) => entry.page.ueberschrift === page.ueberschrift && entry.field.label === field.label).length === 1);
    assert(unique, "Collect-Bericht enthaelt kein eindeutiges Feld fuer verify.");
    const fileRead = await read("workspace_file_list", { ref: "results:.", includeHashes: true },
      (result) => assert((result.files ?? []).some((entry) => entry.ref === "results:api-mega-collect.json")));
    const listedCollectHash = fileRead.files.find((entry) => entry.ref === "results:api-mega-collect.json").sha256;
    assert.match(listedCollectHash, /^[A-F0-9]{64}$/iu);
    assert.equal(listedCollectHash.toUpperCase(), collectReportedHash.toUpperCase());
    await read("verify", {
      sourceRef: "results:api-mega-collect.json",
      expectedSourceHash: listedCollectHash,
      allowIncompleteSource: false,
      erwartungen: [{
        seite: unique.page.ueberschrift, label: unique.field.label, wert: unique.field.wert,
      }],
    }, (result) => assert.equal(result.vergleichOk, true));
    // Die separate Vorbereitungsseite besitzt keinen Formular-Blaetterpfad.
    // Vor dem Feldzyklus deshalb den profilierten Formularbereich und dessen
    // Arbeitnehmerseite oeffnen; jede Navigation hat einen eigenen Readback.
    const formHeading = fixtures.est.knownFieldNavigation?.formHeading;
    const employmentHeading = fixtures.est.knownFieldNavigation?.employmentHeading;
    assert.equal(typeof formHeading, "string");
    assert.equal(typeof employmentHeading, "string");
    await mutateAndRead("est-form-entry", { name: formHeading, hwnd: currentHwnd },
      (result) => assert.equal(result.ueberschrift, formHeading), { hwnd: currentHwnd },
      (result) => assert.equal(result.ueberschrift, formHeading));
    await mutateAndRead("est-employment-entry", { name: employmentHeading, hwnd: currentHwnd },
      (result) => assert.equal(result.ueberschrift, employmentHeading), { hwnd: currentHwnd },
      (result) => assert.equal(result.ueberschrift, employmentHeading));
    const pageId = "est.sonstige_werbungskosten_fahrten";
    const fieldId = "kontofuehrungsgebuehren_pauschal";
    const fieldLabel = "Kontoführungsgebühren (pauschal)";
    let fieldState;
    await mutateAndRead(
      "goto-known-field",
      { pageId, hwnd: currentHwnd },
      (result) => assert.equal(result.pageId, pageId),
      { pageId, hwnd: currentHwnd },
      (result) => {
        fieldState = result;
        assert.equal(result.pageId, pageId);
        assert.equal(result.onExpectedPage, true);
        assert.match(result.epoch, /^[A-F0-9]{64}$/u);
      },
    );
    const originalValue = fieldMap(fieldState).get(fieldId) ?? fieldMap(fieldState).get(fieldLabel);
    assert.equal(typeof originalValue, "string");
    await read("get_value", { name: fieldLabel, hwnd: currentHwnd },
      (result) => assert.equal(result.value, originalValue));
    await read("find", { name: fieldLabel, hwnd: currentHwnd },
      (result) => assert((result.hits ?? []).length >= 1));
    const temporaryValue = originalValue === "17,00" ? "18,00" : "17,00";
    const correctedValue = ["19,00", "20,00"].find((value) => value !== originalValue && value !== temporaryValue);
    assert(correctedValue, "Kein eindeutiger synthetischer Korrekturwert verfuegbar.");
    // The field cycle binds the exact unsaved ESt copy, as every case-changing call should.
    const estCaseBinding = {
      expectedCaseRef: fixtures.est.targetRef,
      expectedCaseHash: (await read("case_hash", { ref: fixtures.est.targetRef })).sha256,
    };
    let afterWrite;
    await mutateAndRead(
      "known-field-write",
      {
        pageId,
        fields: [{ fieldId, expectedBefore: originalValue, value: temporaryValue, expectedAfter: temporaryValue }],
        expectedEpoch: fieldState.epoch, stopOnError: true, rollback: "best-effort", finalReadback: true, hwnd: currentHwnd,
        ...estCaseBinding,
      },
      (result) => {
        assert.equal(result.resultingState, "completed-verified");
        assert.equal(result.finalReadbackVerified, true);
        // A visible write compares the Werte-Info by default and leaves no comparison window of its own open.
        const step = result.completed[0].result;
        assert.deepEqual([step.ergebnisVerfolgt, step.ergebnisVollstaendig, step.ergebnisFensterGeschlossen], [true, true, true]);
        assert(Array.isArray(step.ergebnisDiff));
      },
      { pageId, hwnd: currentHwnd },
      (result) => {
        afterWrite = result;
        assert.equal(fieldMap(result).get(fieldId) ?? fieldMap(result).get(fieldLabel), temporaryValue);
      },
    );
    let afterCorrection;
    await mutateAndRead(
      "known-field-correction",
      {
        pageId,
        fields: [{ fieldId, expectedBefore: temporaryValue, value: correctedValue, expectedAfter: correctedValue }],
        expectedEpoch: afterWrite.epoch, stopOnError: true, rollback: "best-effort", finalReadback: true, hwnd: currentHwnd,
        ...estCaseBinding,
      },
      (result) => assert.equal(result.finalReadbackVerified, true),
      { pageId, hwnd: currentHwnd },
      (result) => {
        afterCorrection = result;
        assert.equal(fieldMap(result).get(fieldId) ?? fieldMap(result).get(fieldLabel), correctedValue);
      },
    );
    await mutateAndRead(
      "known-field-restore",
      {
        pageId,
        fields: [{ fieldId, expectedBefore: correctedValue, value: originalValue, expectedAfter: originalValue }],
        expectedEpoch: afterCorrection.epoch, stopOnError: true, rollback: "best-effort", finalReadback: true, hwnd: currentHwnd,
        ...estCaseBinding,
      },
      (result) => assert.equal(result.finalReadbackVerified, true),
      { pageId, hwnd: currentHwnd },
      (result) => {
        assert.equal(fieldMap(result).get(fieldId) ?? fieldMap(result).get(fieldLabel), originalValue);
        assert.equal(result.onExpectedPage, true);
        assert.equal(typeof result.heading, "string");
        receiptTargetPage = result.heading;
      },
    );
  });

  await phase("receipts", async () => {
    leaseEvidence.remainingBeforeReceiptMs = leaseExpiresAt - Date.now();
    assert(leaseEvidence.remainingBeforeReceiptMs >= minimumReceiptLeaseMarginMs,
      `Receipt-Phase startet mit nur ${leaseEvidence.remainingBeforeReceiptMs} ms Lease-Restzeit; ` +
      `${minimumReceiptLeaseMarginMs} ms sind Pflicht. Keine Receipt-Mutation begonnen.`);
    await mutateAndRead(
      "menu-open",
      { name: "Extras", hwnd: currentHwnd },
      (result) => assert(JSON.stringify(result).includes("BelegManager")),
      {},
      (result, changed) => assertMenuPopupReadback(result, changed, "BelegManager"),
      { mutationTimeoutMs: 120_000 },
    );
    let managerWindow;
    await mutateAndRead(
      "receipt-manager-open",
      { name: "BelegManager", waitMs: 4_000, hwnd: currentHwnd },
      (result) => assert.equal(result.ausgeloest, "BelegManager"),
      {},
      (result) => {
        managerWindow = findWindow(result, (entry) => String(entry.title ?? "") === "BelegManager", "BelegManager");
      },
      { mutationTimeoutMs: 120_000 },
    );
    let baseline;
    let emptyList;
    await mutateAndRead(
      "receipt-show-list",
      { actionId: "showAllReceipts", hwnd: currentHwnd },
      (result) => assert.equal(result.stateAfter, "list"),
      { hwnd: currentHwnd },
      (result) => {
        baseline = result;
        emptyList = result;
        assert.equal(result.count, 0, "Nichtleere Belegliste: keine vorhandenen Belege ansehen oder veraendern.");
        assert.equal(result.rowsComplete, true);
        assert.equal(result.draftCount, 0);
      },
      { mutationTimeoutMs: 120_000 },
    );
    let importedList;
    await mutateAndRead(
      "receipt-import",
      {
        resourceRef: pdfRef, expectedHash: pdfHash,
        expectedListFingerprint: emptyList.listFingerprint,
        expectedCountBefore: 0, acknowledgeImport: true, hwnd: currentHwnd,
      },
      (result) => {
        assert.equal(result.verified, true);
        assert.equal(result.sourceHashStable, true);
        assert.equal(result.countAfter, 1);
      },
      { hwnd: currentHwnd },
      (result) => {
        importedList = result;
        assert.equal(result.count, 1);
        assert.equal(result.draftCount, 1);
        receiptBinding(result);
      },
      { mutationTimeoutMs: 180_000, readbackTimeoutMs: 120_000 },
    );
    // Vor dem Feldzyklus die nach dem Import offene Detailansicht verlassen
    // und einen unabhaengig rueckgelesenen Listenbestand als Basis verwenden.
    await mutateAndRead("receipt-post-import-home", { actionId: "goHome", hwnd: currentHwnd },
      (result) => assert.equal(result.stateAfter, "start"),
      { hwnd: currentHwnd, toolWindow: "receiptManager", namedOnly: false, maxNodes: 5000 },
      (result) => {
        assert.equal(result.stats.truncated, false);
        assert.equal(result.stats.depthLimited, false);
        assert.equal(result.stats.err, 0);
        assert.equal(result.stats.cyc, 0);
        const state = receiptState(result.nodes, result.hwnd,
          receiptPolicySchema.parse(profile.pageObjectsCatalog.windows.receiptManager));
        assert.equal(state.error, undefined);
        assert.equal(state.state, "start");
      });
    await mutateAndRead("receipt-post-import-list", { actionId: "showAllReceipts", hwnd: currentHwnd },
      (result) => assert.equal(result.stateAfter, "list"), { hwnd: currentHwnd },
      (result) => {
        assert.equal(result.count, 1);
        assert.equal(result.rowsComplete, true);
        assert.deepEqual(result.headers, emptyList.headers);
        // UIA includes unnamed icon/toggle cells; headers names only the
        // labelled columns. They need not have the same length.
        const cells = receiptBinding(result).cells;
        assert(cells.length >= result.headers.length,
          'Belegzeile enthaelt weniger Zellen als benannte Spalten.');
        assert(cells.every((cell) => typeof cell.rid === 'string' && cell.rid.length > 0));
        assert.equal(new Set(cells.map((cell) => cell.rid)).size, cells.length,
          'Belegzeile wiederholt eine Zellidentitaet.');
        importedList = result;
      });
    let detail = await read("receipt_manager_read",
      readReceiptArgs(receiptBinding(importedList), importedList.listFingerprint, currentHwnd),
      (result) => {
        assert.equal(result.verified, true);
        assert.equal(result.valuesComplete, true);
      }, "receipt-import-detail", 120_000);
    const serial = sourceAtStart.head.slice(0, 8).toUpperCase();
    assert.equal(typeof detail.values.net, "boolean", "Beleg muss einen lesbaren Netto-Zustand liefern.");
    const receiptValues = {
      title: `API Mega Synthetic ${serial}`,
      date: "2025-01-15",
      documentNumber: `MEGA-${serial}`,
      amount: "12,34",
      vatRate: "19",
      net: !detail.values.net,
      note: "Generated synthetic benchmark receipt",
    };
    await mutateAndRead(
      "receipt-update",
      {
        ...readReceiptArgs(detail.row, detail.listFingerprint, currentHwnd),
        expectedDetailFingerprint: detail.detailFingerprint,
        values: receiptValues, acknowledgeUpdate: true,
      },
      (result) => assert.equal(result.verified, true),
      (result) => readReceiptArgs(result.rowAfter, result.listFingerprintAfter, currentHwnd),
      (result) => {
        detail = result;
        assert.equal(result.verified, true);
        for (const [key, value] of Object.entries(receiptValues)) assert.equal(result.values[key], value, key);
      },
      { mutationTimeoutMs: 180_000, readbackTimeoutMs: 120_000 },
    );
    let category;
    const classificationOptions = await read(
      "receipt_manager_classification_options",
      {
        ...readReceiptArgs(detail.row, detail.listFingerprint, currentHwnd),
        expectedDetailFingerprint: detail.detailFingerprint, kind: "categories",
      },
      (result) => {
        assert.equal(result.verified, true);
        assert.equal(result.dirtyStateUnchanged, true);
        assert((result.options ?? []).length > 0);
        const names = result.options.map((option) => option.name);
        category = names.includes("Arbeitsmittel") ? "Arbeitsmittel" : names[0];
        assert.equal(typeof category, "string");
      },
      "receipt-options",
      180_000,
    );
    detail = await read(
      "receipt_manager_read",
      readReceiptArgs(classificationOptions.row, classificationOptions.listFingerprint, currentHwnd),
      (result) => {
        assert.equal(result.values.title, receiptValues.title);
      },
      "receipt-options-detail-readback",
      120_000,
    );
    let classifiedList;
    await mutateAndRead(
      "receipt-classify",
      {
        ...readReceiptArgs(detail.row, detail.listFingerprint, currentHwnd),
        expectedDetailFingerprint: detail.detailFingerprint,
        values: { categories: [category] }, acknowledgeClassification: true,
      },
      (result) => {
        assert.equal(result.verified, true);
        assert.deepEqual(result.valuesAfter.categories, [category]);
      },
      { hwnd: currentHwnd, filter: { exactTitle: receiptValues.title } },
      (result) => {
        classifiedList = result;
        assert.equal(result.rowsComplete, true);
        assert.equal(result.count, 1);
        assert.equal(result.matchedCount, 1);
        assert.equal(result.draftCount, 0, "Klassifizierter Beleg blieb unerwartet ein Entwurf.");
      },
      { mutationTimeoutMs: 240_000, readbackTimeoutMs: 120_000 },
    );
    detail = await read("receipt_manager_read",
      readReceiptArgs(receiptBinding(classifiedList), classifiedList.listFingerprint, currentHwnd),
      (result) => {
        assert.equal(result.values.title, receiptValues.title);
        assert.equal(result.values.documentNumber, receiptValues.documentNumber);
      }, "receipt-classified-detail", 120_000);
    let upsertList;
    await mutateAndRead(
      "receipt-upsert-idempotence",
      {
        items: [{
          resourceRef: pdfRef, expectedHash: pdfHash,
          identity: { exactTitle: receiptValues.title, documentNumber: receiptValues.documentNumber },
          onExisting: "skip", values: receiptValues,
        }],
        acknowledgeBulkUpsert: true, stopOnError: true, hwnd: currentHwnd,
      },
      (result) => {
        assert.equal(result.verified, true);
        assert.equal(result.completedCount, 1);
        assert(["skipped", "skip"].includes(result.completed[0].action));
      },
      { hwnd: currentHwnd, filter: { exactTitle: receiptValues.title } },
      (result) => {
        upsertList = result;
        assert.equal(result.count, 1);
        assert.equal(result.matchedCount, 1);
      },
      { mutationTimeoutMs: 300_000, readbackTimeoutMs: 120_000 },
    );
    const linkedRow = receiptBinding(upsertList);
    detail = await read("receipt_manager_read", readReceiptArgs(linkedRow, upsertList.listFingerprint, currentHwnd),
      (result) => assert.equal(result.values.documentNumber, receiptValues.documentNumber), "receipt-pre-link-detail", 120_000);
    const windowsBeforeLink = await read("windows", {});
    managerWindow = findWindow(windowsBeforeLink, (entry) => entry.hwnd === managerWindow.hwnd, "BelegManager vor Link");
    await mutateAndRead(
      "receipt-manager-close-before-link",
      {
        pid: managerWindow.pid, hwnd: managerWindow.hwnd,
        titleFingerprint: managerWindow.titleFingerprint, waitMs: 2_000,
      },
      (result) => assert.equal(result.closed, true),
      {},
      (result) => assert(!(result.windows ?? []).some((entry) => entry.hwnd === managerWindow.hwnd)),
      { mutationTimeoutMs: 120_000 },
    );
    assert(receiptTargetPage, "Die aktuelle profilierte ESt-Seite fuer die Belegverknuepfung fehlt.");
    const targetPage = receiptTargetPage;
    const expectedLinkTarget = targetPage;
    await mutateAndRead(
      "goto-receipt-link-target",
      { pageId: "est.sonstige_werbungskosten_fahrten", hwnd: currentHwnd },
      (result) => {
        assert.equal(result.erreicht, true);
        assert.equal(result.ueberschrift, targetPage);
      },
      { hwnd: currentHwnd },
      (result) => assert.equal(result.ueberschrift, targetPage),
    );
    const linkItems = [{
      expectedReceiptTitle: receiptValues.title,
      receiptContentFingerprint: linkedRow.contentFingerprint,
      linked: true,
    }];
    await mutateAndRead(
      "receipt-link",
      {
        items: linkItems, expectedTargetPage: targetPage, expectedLinkTarget,
        acknowledgeLinkChange: true, hwnd: currentHwnd,
      },
      (result) => {
        assert.equal(result.verified, true);
        assert.equal(result.persistenceVerified, true);
        assert.equal(result.linkedAfter, true);
      },
      {
        items: linkItems, expectedTargetPage: targetPage, expectedLinkTarget,
        acknowledgeLinkChange: true, hwnd: currentHwnd,
      },
      (result) => {
        assert.equal(result.verified, true);
        assert.equal(result.noChanges, true);
        assert.equal(result.applied, false);
        assert.equal(result.linkedBefore, true);
        assert.equal(result.linkedAfter, true);
        assert.equal(result.persistenceVerified, true);
      },
      { mutationTimeoutMs: 240_000, readbackTimeoutMs: 240_000 },
    );
    await mutateAndRead(
      "receipt-menu-open-after-link",
      { name: "Extras", hwnd: currentHwnd },
      (result) => assert(JSON.stringify(result).includes("BelegManager")),
      {},
      (result, changed) => assertMenuPopupReadback(result, changed, "BelegManager"),
      { mutationTimeoutMs: 120_000 },
    );
    let afterLinkList;
    await mutateAndRead(
      "receipt-manager-open-after-link",
      { name: "BelegManager", waitMs: 4_000, hwnd: currentHwnd },
      null,
      {},
      (result) => findWindow(result,
        (entry) => String(entry.title ?? "") === "BelegManager", "BelegManager nach Link"),
      { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
    );
    await mutateAndRead(
      "receipt-show-list-after-link",
      { actionId: "showAllReceipts", hwnd: currentHwnd },
      (result) => assert.equal(result.stateAfter, "list"),
      { hwnd: currentHwnd, filter: { exactTitle: receiptValues.title } },
      (result) => {
        afterLinkList = result;
        assert.equal(result.count, 1);
        assert.equal(result.matchedCount, 1);
      },
      { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
    );
    await read("receipt_manager_read",
      readReceiptArgs(receiptBinding(afterLinkList), afterLinkList.listFingerprint, currentHwnd),
      (result) => assert.equal(result.values.title, receiptValues.title), "receipt-after-link-detail", 120_000);
    const managerAfterLink = findWindow(await read("windows", {}),
      (entry) => String(entry.title ?? "") === "BelegManager", "BelegManager nach Link");
    await mutateAndRead(
      "receipt-manager-close-before-unlink",
      {
        pid: managerAfterLink.pid, hwnd: managerAfterLink.hwnd,
        titleFingerprint: managerAfterLink.titleFingerprint, waitMs: 2_000,
      },
      (result) => assert.equal(result.closed, true),
      {},
      (result) => assert(!(result.windows ?? []).some((entry) => entry.hwnd === managerAfterLink.hwnd)),
      { mutationTimeoutMs: 120_000 },
    );
    await mutateAndRead(
      "receipt-unlink",
      {
        items: [{ ...linkItems[0], linked: false }], expectedTargetPage: targetPage, expectedLinkTarget,
        acknowledgeLinkChange: true, hwnd: currentHwnd,
      },
      (result) => {
        assert.equal(result.verified, true);
        assert.equal(result.persistenceVerified, true);
        assert.equal(result.linkedAfter, false);
      },
      {
        items: [{ ...linkItems[0], linked: false }], expectedTargetPage: targetPage, expectedLinkTarget,
        acknowledgeLinkChange: true, hwnd: currentHwnd,
      },
      (result) => {
        assert.equal(result.verified, true);
        assert.equal(result.noChanges, true);
        assert.equal(result.applied, false);
        assert.equal(result.linkedBefore, false);
        assert.equal(result.linkedAfter, false);
        assert.equal(result.persistenceVerified, true);
      },
      { mutationTimeoutMs: 240_000, readbackTimeoutMs: 240_000 },
    );
    await mutateAndRead(
      "receipt-menu-open-after-unlink",
      { name: "Extras", hwnd: currentHwnd },
      (result) => assert(JSON.stringify(result).includes("BelegManager")),
      {},
      (result, changed) => assertMenuPopupReadback(result, changed, "BelegManager"),
      { mutationTimeoutMs: 120_000 },
    );
    let afterUnlinkList;
    await mutateAndRead(
      "receipt-manager-open-after-unlink",
      { name: "BelegManager", waitMs: 4_000, hwnd: currentHwnd },
      null,
      {},
      (result) => findWindow(result,
        (entry) => String(entry.title ?? "") === "BelegManager", "BelegManager nach Unlink"),
      { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
    );
    await mutateAndRead(
      "receipt-show-list-after-unlink",
      { actionId: "showAllReceipts", hwnd: currentHwnd },
      (result) => assert.equal(result.stateAfter, "list"),
      { hwnd: currentHwnd, filter: { exactTitle: receiptValues.title } },
      (result) => {
        afterUnlinkList = result;
        assert.equal(result.count, 1);
        assert.equal(result.matchedCount, 1);
      },
      { mutationTimeoutMs: 120_000, readbackTimeoutMs: 120_000 },
    );
    detail = await read("receipt_manager_read",
      readReceiptArgs(receiptBinding(afterUnlinkList), afterUnlinkList.listFingerprint, currentHwnd),
      (result) => assert.equal(result.values.title, receiptValues.title), "receipt-after-unlink-detail", 120_000);
    let finalList;
    await mutateAndRead(
      "receipt-delete",
      {
        ...readReceiptArgs(detail.row, detail.listFingerprint, currentHwnd),
        expectedCountBefore: 1, acknowledgeDelete: true,
      },
      (result) => {
        assert.equal(result.verified, true);
        assert.equal(result.countAfter, 0);
      },
      { hwnd: currentHwnd },
      (result) => {
        finalList = result;
        assert.equal(result.count, baseline.count);
        assert.equal(result.rowsComplete, true);
        assert.equal(result.draftCount, 0);
        assert.equal(result.listFingerprint, baseline.listFingerprint,
          "Die synthetische Belegreise muss die Ausgangsliste semantisch exakt restaurieren.");
      },
      { mutationTimeoutMs: 180_000, readbackTimeoutMs: 120_000 },
    );
    void finalList;
    const finalManager = findWindow(await read("windows", {}),
      (entry) => String(entry.title ?? "") === "BelegManager", "BelegManager vor Abschluss");
    await mutateAndRead(
      "receipt-manager-final-close",
      {
        pid: finalManager.pid, hwnd: finalManager.hwnd,
        titleFingerprint: finalManager.titleFingerprint, waitMs: 2_000,
      },
      (result) => assert.equal(result.closed, true),
      {},
      (result) => assert(!(result.windows ?? []).some((entry) => entry.hwnd === finalManager.hwnd)),
      { mutationTimeoutMs: 120_000 },
    );
  });

  journeyEndedAt = performance.now();
  await phase("cleanup", async () => {
    await mutateAndRead(
      "close-est",
      { pid: currentPid, hwnd: currentHwnd, discardChanges: true },
      (result) => {
        assert.equal(result.stillRunning, false);
        assert.equal(result.killed, false);
      },
      {},
      (result) => {
        assert.equal(result.running, false);
        assert.deepEqual(result.windows ?? [], []);
      },
      { mutationTimeoutMs: 180_000 },
    );
    currentHwnd = 0; currentPid = 0;
    const finalInstances = await read("instances", { includeHash: true }, (result) => {
      assert.equal(result.count, 0, "Nach erfolgreichem close ist noch eine SSE-Instanz registriert.");
    }, "cleanup-final-instances");
    cleanup = {
      attempted: true,
      stateKnown: true,
      closed: finalInstances.count === 0,
      zeroOwnedProcesses: findOwnedInstances(finalInstances).length === 0,
    };
  });
  controlledRunEndedAt = performance.now();
  const coveredOperations = MEGA_OPERATION_CATALOG
    .filter((entry) => entry.classification === "covered")
    .map((entry) => entry.operation);
  const successfulOperations = new Set(operationRecords.filter((entry) => entry.ok).map((entry) => entry.operation));
  assert.deepEqual(coveredOperations.filter((operation) => !successfulOperations.has(operation)), [],
    "Jede als covered klassifizierte API-Operation muss im erfolgreichen Lauf wirklich erfolgreich ausgefuehrt werden.");
  assert.deepEqual(
    [...new Set(mutationRecords.filter((entry) => ["passed", "skipped"].includes(entry.result)).map((entry) => entry.id))].sort(),
    [...mutationDeclarations.keys()].sort(),
    "Erfolgreiche Reise muss jede deklarierte Mutation bestanden oder explizit als nicht anwendbar uebersprungen haben.",
  );
} catch (error) {
  if (!journeyEndedAt) journeyEndedAt = performance.now();
  failure = {
    phase: currentPhase,
    kind: error?.kind ?? error?.code ?? "assertion",
    message: String(error?.message ?? error)
      .replaceAll(caseDir, "<case-sandbox>")
      .replaceAll(documentsDir, "<documents-sandbox>"),
  };
  const failedPhase = currentPhase;
  currentPhase = "failure-cleanup";
  status(`failure cleanup after ${failedPhase}`);
  const failureCleanupStartedAt = performance.now();
  try {
    cleanup.attempted = true;
    // A case left on the hidden desktop is stopped through its own operation before anything else is judged.
    const hiddenDesktop = await call("desktop_status", {}, 30_000, "failure-cleanup-desktop-status");
    if (hiddenDesktop.result.aktiv) {
      const stopped = await call("desktop_stop", { discardChanges: true }, 180_000, "failure-cleanup-desktop-stop");
      assert.equal(stopped.result.processExited, true, "Der versteckte Wegwerfprozess liess sich nicht beenden.");
      cleanup.hiddenDesktopStopped = true;
    }
    const health = await call("health", {}, 30_000, "failure-cleanup-health");
    if (health.result.running) {
      const discovered = await call("instances", { includeHash: true }, 120_000, "failure-cleanup-instances");
      const owned = findOwnedInstances(discovered.result);
      if (owned.length === 1) {
        currentPid = owned[0].pid;
        currentHwnd = owned[0].hwnd;
        const state = await call("ui_state", { hwnd: currentHwnd }, 60_000, "failure-cleanup-state");
        cleanup.stateKnown = state.result.running === true && state.result.instance?.hwnd === currentHwnd;
        assert.equal(cleanup.stateKnown, true, "Entdeckte Wegwerf-Instanz ist nicht zustandsgebunden lesbar.");
        const cleanupWindows = await call("windows", {}, 120_000, "failure-cleanup-windows");
        const knownOwnedTools = (cleanupWindows.result.windows ?? []).filter((entry) =>
          entry.pid === currentPid && entry.hwnd !== currentHwnd &&
          (entry.title === "BelegManager" || String(entry.title ?? "").startsWith("Werte-Info:")));
        for (const tool of knownOwnedTools) {
          const closedTool = await call("window_close", {
            pid: tool.pid, hwnd: tool.hwnd, titleFingerprint: tool.titleFingerprint, waitMs: 2_000,
          }, 120_000, "failure-cleanup-known-tool-window");
          assert.equal(closedTool.result.closed, true,
            `Bekanntes Wegwerf-Toolfenster '${tool.title}' blieb im Failure-Cleanup offen.`);
        }
        try {
          await call("close", { pid: currentPid, hwnd: currentHwnd, discardChanges: true }, 180_000,
            "failure-cleanup-close");
        } catch (closeError) {
          if (!/dialog-open/iu.test(String(closeError?.message))) throw closeError;
          const forced = await call(
            "close",
            { pid: currentPid, hwnd: currentHwnd, discardChanges: true, force: true },
            180_000,
            "failure-cleanup-force-close-unanswered-dialog",
          );
          assert.equal(forced.result.killed, true,
            "Unklassifizierter Dialog wurde nicht beantwortet; exakt gebundener Wegwerfprozess liess sich auch nicht sicher beenden.");
          cleanup.forcedTermination = true;
          cleanup.forceReason = "unclassified-dialog-was-not-answered";
        }
      } else if (owned.length === 0 && Number.isInteger(currentPid) && ownedLaunchPids.has(currentPid)) {
        const forced = await call(
          "close",
          { pid: currentPid, discardChanges: true, force: true },
          180_000,
          "failure-cleanup-force-close-owned-launch-pid",
        );
        assert.equal(forced.result.killed, true,
          "Exakt aus dem Launch gebundene Wegwerf-PID ohne Hauptfenster liess sich nicht sicher beenden.");
        cleanup.stateKnown = false;
        cleanup.processStateVerifiedOnly = true;
        cleanup.forcedTermination = true;
        cleanup.forceReason = "owned-launch-pid-without-main-instance";
      } else {
        assert.fail(
          `Laufende SSE-Instanz ist nicht eindeutig einer Wegwerfkopie zuordenbar; nichts blind geschlossen: ` +
          `${JSON.stringify((discovered.result.instances ?? []).map((instance) => ({
            pid: instance.pid, hwnd: instance.hwnd, caseName: instance.caseName,
          })))}`,
        );
      }
    }
    const finalInstances = await call("instances", { includeHash: true }, 120_000, "failure-cleanup-final-instances");
    const finalHealth = await call("health", {}, 30_000, "failure-cleanup-final-health");
    cleanup.processStateKnown = true;
    cleanup.zeroOwnedProcesses = findOwnedInstances(finalInstances.result).length === 0;
    cleanup.closed = finalHealth.result.running === false && finalInstances.result.count === 0;
    assert.equal(cleanup.closed, true, "Failure-Cleanup endete mit einer weiterhin laufenden SSE-Instanz.");
    phaseRecords.push({
      phase: "failure-cleanup", status: "passed",
      wallMs: rounded(performance.now() - failureCleanupStartedAt), afterPhase: failedPhase,
    });
  } catch (cleanupError) {
    cleanup.closed = false;
    cleanup.zeroOwnedProcesses = false;
    cleanup.error = String(cleanupError?.message ?? cleanupError)
      .replaceAll(caseDir, "<case-sandbox>")
      .replaceAll(documentsDir, "<documents-sandbox>");
    phaseRecords.push({
      phase: "failure-cleanup", status: "failed",
      wallMs: rounded(performance.now() - failureCleanupStartedAt), afterPhase: failedPhase,
    });
  }
  controlledRunEndedAt = performance.now();
} finally {
  if (!journeyEndedAt) journeyEndedAt = performance.now();
  if (!controlledRunEndedAt) controlledRunEndedAt = performance.now();
  const totalWallMs = rounded(controlledRunEndedAt - controlledRunStartedAt);
  const journeyWallMsExcludingCleanup = rounded(journeyEndedAt - controlledRunStartedAt);
  const cleanupWallMs = rounded(phaseRecords.filter((entry) => entry.phase.includes("cleanup"))
    .reduce((total, entry) => total + entry.wallMs, 0));
  const completedDeclarations = new Set(mutationRecords.filter((entry) => entry.result === "passed").map((entry) => entry.id));
  const skippedDeclarations = new Set(mutationRecords.filter((entry) => entry.result === "skipped").map((entry) => entry.id));
  const failedDeclarations = new Set(mutationRecords.filter((entry) => entry.result === "failed").map((entry) => entry.id));
  const recordedDeclarations = new Set(mutationRecords.map((entry) => entry.id));
  const unexecutedDeclarations = MEGA_MUTATION_READBACKS.filter((entry) => !recordedDeclarations.has(entry.id));
  const operationCounts = Object.fromEntries([...new Set(operationRecords.map((entry) => entry.operation))]
    .sort().map((operation) => [operation, operationRecords.filter((entry) => entry.operation === operation).length]));
  const sumTiming = (field) => rounded(operationRecords.reduce(
    (total, entry) => total + (Number.isFinite(entry[field]) ? entry[field] : 0), 0,
  ));
  const coveredOperations = MEGA_OPERATION_CATALOG
    .filter((entry) => entry.classification === "covered")
    .map((entry) => entry.operation);
  const successfulOperations = new Set(operationRecords.filter((entry) => entry.ok).map((entry) => entry.operation));
  const coveredMissing = coveredOperations.filter((operation) => !successfulOperations.has(operation));
  const catalogClassificationCounts = Object.fromEntries([...new Set(MEGA_OPERATION_CATALOG.map((entry) => entry.classification))]
    .sort().map((classification) => [classification,
      MEGA_OPERATION_CATALOG.filter((entry) => entry.classification === classification).length]));
  const foregroundLeaseCalls = operationRecords.filter((entry) => entry.resultSafety?.foregroundLeaseUsed === true);
  const report = {
    schemaVersion: 1,
    status: failure ? "failed" : "passed",
    classification: process.env.SSE_MEGA_CLASSIFICATION ?? "cold",
    safety: {
      staticEnforcement: {
        directLoopbackApiOnly: true,
        mcpImportsForbiddenByContract: true,
        directWorkerImportsForbiddenByContract: true,
      },
      runtimeEvidence: {
        loopbackBaseUrlValidated: true,
        foregroundLeaseVerifiedCallCount: foregroundLeaseCalls.length,
      },
      receiptLease: {
        ...leaseEvidence,
        scope: "ephemeral loopback API server mode shared by clients that can reach its random port; every worker call revalidates nonce, owner PID, expiry, visible same-session foreground window, and absence of the hidden-desktop marker",
        transportEvidence: {
          childClientReceivesNonce: false,
          apiServerModeSharedAcrossLocalClients: true,
          prewarmWorkersInheritServerEnvironment: false,
          nonceRemovedFromWorkerArgumentsBeforeDispatch: true,
        },
      },
      workerPrewarm: {
        requested: false,
        readyBeforeFirstCatalogOperation: initialHealthz.prewarm?.ready === true,
        status: initialHealthz.prewarm,
        configuredPoolSize: initialHealthz.prewarm?.poolTarget ?? null,
      },
      cleanup,
    },
    environment: {
      sourceFingerprint: sourceAtStart.fingerprint,
      runtimeFingerprint: runtimeAtStart.fingerprint,
      sse: sseEnvironment,
    },
    timings: {
      setupWallMs,
      initialHealthzWallMs: healthzWallMs,
      journeyWallMsExcludingCleanup,
      cleanupWallMs,
      totalWallMs,
      apiCallWallTotalMs: sumTiming("wallMs"),
      apiEnvelopeTotalMs: sumTiming("envelopeDurationMs"),
      workerReportedTotalMs: sumTiming("workerReportedMs"),
      phases: phaseRecords,
    },
    operations: {
      count: operationRecords.length,
      distinctCount: Object.keys(operationCounts).length,
      successCount: operationRecords.filter((entry) => entry.ok).length,
      failureCount: operationRecords.filter((entry) => !entry.ok).length,
      counts: operationCounts,
      calls: operationRecords,
    },
    catalogCoverage: {
      operationCount: MEGA_OPERATION_CATALOG.length,
      classificationCounts: catalogClassificationCounts,
      coveredDeclaredCount: coveredOperations.length,
      coveredExecutedCount: coveredOperations.length - coveredMissing.length,
      coveredMissing,
    },
    mutationCoverage: {
      declared: MEGA_MUTATION_READBACKS.length,
      passed: completedDeclarations.size,
      skipped: skippedDeclarations.size,
      failed: failedDeclarations.size,
      unexecuted: unexecutedDeclarations.length,
      executions: mutationRecords.length,
      unexecutedIds: unexecutedDeclarations.map((entry) => entry.id),
      records: mutationRecords,
    },
    operationCatalog: MEGA_OPERATION_CATALOG,
    excludedDomains: MEGA_EXCLUDED_DOMAINS,
    failure,
    ...(failure ? {
      diagnosticSandboxPaths: {
        apiHarness: process.env.SSE_TEST_SANDBOX_ROOT ?? null,
        cases: caseDir,
        documents: documentsDir,
      },
    } : {}),
  };
  writeFileSync(rawReportPath, `${JSON.stringify(report, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
  process.stdout.write(`API-Mega Rohbericht: status=${report.status}, wall=${totalWallMs} ms, calls=${operationRecords.length}\n`);
}

if (failure) process.exitCode = 1;
