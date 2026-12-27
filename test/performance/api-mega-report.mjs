import { isMegaDialogSkip, MEGA_MUTATION_READBACKS, MEGA_OPERATION_CATALOG } from "./api-mega-catalog.mjs";
import { megaRouteFailures } from "./api-mega-execution-traces.mjs";

export const MEGA_BENCHMARK = "canonical-live-api-mega-happy-path";
const coveredOperations = MEGA_OPERATION_CATALOG.filter(entry => entry.classification === "covered")
  .map(entry => entry.operation);

export function isSuccessfulMegaReport(report) {
  return report?.benchmark === MEGA_BENCHMARK && report.status === "passed";
}

export function matchesMegaBaseline(report, identity) {
  return isSuccessfulMegaReport(report) &&
    report.source?.head === identity.head &&
    report.runtime?.artifactFingerprint === identity.artifactFingerprint &&
    report.executionBackend === identity.executionBackend &&
    report.nativeManifestSha256 === identity.nativeManifestSha256;
}

function completeMutationCoverage(coverage) {
  if (coverage?.declared !== MEGA_MUTATION_READBACKS.length || coverage.failed !== 0 || coverage.unexecuted !== 0 ||
      !Array.isArray(coverage.records) || coverage.records.length !== coverage.declared) return false;
  const pending = new Set(MEGA_MUTATION_READBACKS.map(({ id }) => id));
  let skipped = 0;
  for (const record of coverage.records) {
    if (!pending.delete(record?.id)) return false;
    if (record.result === "passed") continue;
    if (record.result !== "skipped" || !isMegaDialogSkip(record.id, record.skipReason)) return false;
    skipped += 1;
  }
  return pending.size === 0 && coverage.skipped === skipped && coverage.passed === coverage.declared - skipped;
}

function completeTrace(call) {
  const trace = call?.executionTrace;
  return call?.ok === true && typeof call.operation === "string" && trace?.operation === call.operation &&
    trace.droppedSpanCount === 0 && Array.isArray(trace.spans) && trace.spans.length > 0 &&
    trace.spans.every(span => span?.completion === "completed" && typeof span.phase === "string" && span.phase.length > 0);
}

export function reusableMegaBaseline(report, identity) {
  if (!matchesMegaBaseline(report, identity) || report.profileId !== identity.profileId ||
      report.schemaVersion !== 1 || !Number.isFinite(report.timings?.totalWallMs) || report.timings.totalWallMs <= 0 ||
      report.source.clean !== true || report.source.stableThroughRun !== true || report.runtime.stableThroughRun !== true ||
      report.safety?.workerPrewarm?.requested !== false) return false;
  const { operations, catalogCoverage } = report;
  if (!Array.isArray(operations?.calls) || operations.count !== operations.calls.length ||
      report.executionEvidence?.count !== operations.count || catalogCoverage?.coveredDeclaredCount !== coveredOperations.length ||
      catalogCoverage.coveredExecutedCount !== coveredOperations.length || !completeMutationCoverage(report.mutationCoverage) ||
      !operations.calls.every(completeTrace) || megaRouteFailures(operations.calls).length) return false;
  // Counts alone cannot prove coverage. Polls and optional dialogs can change the number of calls.
  const executed = new Set(operations.calls.map(call => call.operation));
  return coveredOperations.every(operation => executed.has(operation));
}

// Keep file names for the report, never the entire history of per-call traces.
export function summarizeMegaHistory(reports, identity) {
  const previousSuccessfulReports = [];
  let priorSameFingerprintCount = 0;
  let priorComparableCount = 0;
  for (const { name, report } of reports) {
    if (!isSuccessfulMegaReport(report)) continue;
    previousSuccessfulReports.push(name);
    if (!matchesMegaBaseline(report, identity)) continue;
    priorSameFingerprintCount += 1;
    if (reusableMegaBaseline(report, identity)) priorComparableCount += 1;
  }
  return { previousSuccessfulReports, priorSameFingerprintCount, priorComparableCount };
}

export function megaJourneyFailureReasons(child, raw) {
  const reasons = [];
  if (!child) reasons.push("child-result-missing");
  else if (child.status !== 0) reasons.push(`child-exit-${child.status}`);
  if (child?.signal) reasons.push(`child-signal-${child.signal}`);

  if (raw === null) {
    reasons.push("journey-report-missing");
  } else if (raw.schemaVersion === 1 && raw.status === "failed") {
    reasons.push(raw.failure?.kind ?? "journey-failed");
  } else if (raw.schemaVersion !== 1 || raw.status !== "passed" ||
      !Array.isArray(raw.operations?.calls) || raw.operations.calls.length === 0 ||
      raw.operations.count !== raw.operations.calls.length || !Number.isFinite(raw.timings?.totalWallMs)) {
    reasons.push("journey-report-invalid");
  }
  return reasons;
}
