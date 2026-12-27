import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { ensure, type FieldSpec } from "./qt-native-public-profile.js";
import type { TrackedStep } from "./qt-native-public-results.js";
import type { FieldSession, Observation } from "./qt-native-public-session.js";

type Value = string | boolean;

function otherFields(observation: Observation, spec: FieldSpec) {
  const fields = observation.state?.fields;
  ensure(Array.isArray(fields), "native-incomplete", "Der Katalogzustand ist unvollständig.");
  return JSON.stringify(fields.filter(field => field.fieldId !== spec.fieldId)
    .map(field => [field.fieldId, field.present, field.value, field.enabled, field.readOnly]));
}

function evidence(spec: FieldSpec, before: Observation, after: Observation, wanted: Value, expected: Value, pid: number,
  tracked?: TrackedStep) {
  const changed = before.value !== wanted;
  const inputGuard = { aktiv: before.guard.tick !== null, baseline: before.guard.tick, beobachtet: after.guard.tick,
    vorher: before.guard.tick, nachher: after.guard.tick, eingriffErkannt: false };
  const windowGuard = { vorher: before.guard.fingerprint, nachher: after.guard.fingerprint, geaendert: false };
  const common = { backend: "qt", physicalInputUsed: false, foregroundLeaseUsed: false,
    mutationStarted: changed, outcomeUnknown: false, inputGuard };
  if (spec.type === "CheckBox") return {
    ...common, windowGuard, before: before.value, wanted, after: after.value, expectedAfter: expected, page: after.heading,
    checkbox: { rid: after.node.rid, aid: after.node.aid, name: after.node.name },
    method: changed ? "qt-checkbox-click" : "noop-already-target",
    ungespeichertVorher: before.dirty, ungespeichertNachher: after.dirty,
  };
  return {
    ...common, fensterGuard: windowGuard, seite: after.heading, pageId: spec.pageId, fieldId: spec.fieldId,
    valueKind: spec.valueKind, bindung: "qt-case-hash", pid, epochVorher: before.state?.epoch, epochNachher: after.state?.epoch,
    feld: { vorher: before.value, vorherRaw: before.value, vorherAnzeige: before.value, angefordert: wanted,
      nachher: after.value, nachherRaw: after.value, nachherAnzeige: after.value, erwartet: expected,
      ok: after.value === expected, formatAware: false },
    summen: [], ergebnisDiff: tracked?.diff ?? [], ergebnisVerfolgt: !!tracked, ergebnisVollstaendig: tracked?.complete ?? true,
    ergebnisZeilenVorher: tracked?.rowsBefore ?? 0, ergebnisZeilenNachher: tracked?.rowsAfter ?? 0, ungespeichert: after.dirty,
    commit: changed ? "qt-editing-finished" : "noop-already-target",
    commitDetails: { aid: after.node.aid, rid: after.node.rid, physicalInputUsed: false, foregroundLeaseUsed: false },
  };
}

/** Repeated observations never reissue a click or an edit. */
async function apply(read: FieldSession, spec: FieldSpec, before: Observation, wanted: Value, restoring: boolean) {
  const change = before.value !== wanted;
  if (change) await read.dispatch(spec, before, wanted);
  const started = performance.now();
  const deadline = started + Math.min(read.budget(), 500);
  let after = await read.observe(spec, change);
  read.immediateReadbacks++;
  while (change && !restoring && after.value === wanted && !after.dirty
    && performance.now() < deadline && read.budget() > 50) {
    await delay(25, undefined, { signal: read.signal });
    after = await read.observe(spec, true);
  }
  ensure(after.value === wanted, "interference", "Der bestätigte Feldwert ist nicht mehr aktuell.");
  if (spec.type === "Edit") {
    ensure(otherFields(before, spec) === otherFields(after, spec), "interference", "Weitere Katalogfelder haben sich geändert.");
  }
  ensure(change || before.dirty === after.dirty, "interference", "Unerwartete Änderung des Speicherzustands.");
  return { after, committedAt: change ? started : null };
}

/** A normal postcondition failure may undo only a value still proven to be our own. */
export async function executeFieldStep(read: FieldSession, spec: FieldSpec, reverse = false): Promise<WorkerResult> {
  const { args } = spec;
  const before = await read.observe(spec);
  const expectedBefore = reverse ? args.expectedAfter : args.expectedBefore;
  const wanted = reverse ? args.expectedBefore : args.value;
  const expected = reverse ? args.expectedBefore : args.expectedAfter;
  ensure((typeof wanted === "string" || typeof wanted === "boolean") && (typeof expected === "string" || typeof expected === "boolean")
    && typeof wanted === typeof before.value && typeof expected === typeof before.value,
  "bad-args", "Falscher Typ für den angeforderten Feldwert.");
  if (before.value !== expectedBefore || (!reverse && args.expectedEpoch !== undefined && before.state?.epoch !== args.expectedEpoch)) {
    return { ok: false, verified: false, kind: "precondition-failed", error: "Vorwert oder Seitenepoche stimmt nicht überein.",
      backend: "qt", mutationStarted: false, physicalInputUsed: false, outcomeUnknown: false, resultingState: "unchanged" };
  }
  const { after, committedAt } = await apply(read, spec, before, wanted, reverse);
  const change = committedAt !== null;
  // Reverse steps restore a proven value; like the worker's rollback they are not result-tracked.
  const tracked = read.tracking && !reverse ? await read.tracking.after(committedAt) : undefined;
  const proof = evidence(spec, before, after, wanted, expected, read.client.binding.pid, tracked);
  if (after.value === wanted && after.value === expected && (reverse || !change || after.dirty) && (tracked?.complete ?? true)) {
    return { ...proof, ok: true, verified: true };
  }
  let restored = after;
  const attempt = change && after.value === wanted && !reverse;
  if (attempt) {
    const current = await read.observe(spec);
    ensure(current.value === wanted, "interference", "Eigener Wert vor der Rücknahme nicht mehr bestätigt.");
    restored = (await apply(read, spec, current, before.value, true)).after;
  }
  const ok = restored.value === before.value;
  const rollback = spec.type === "CheckBox"
    ? { versucht: attempt, erfolgreich: ok, ist: restored.value, erwartet: before.value }
    : { versucht: attempt, ok, wert: restored.value, rawWert: restored.value, erwartet: before.value, erwartetRaw: before.value,
      methode: attempt ? "qt-editing-finished" : "not-attempted" };
  return { ...proof, ok: false, verified: false, kind: "postcondition-failed", rollback,
    error: "Nachbedingung nicht bestätigt. Feldzustand vor weiteren Änderungen prüfen.",
    resultingState: ok ? attempt ? "rolled-back-verified" : "unchanged" : "unknown",
    outcomeUnknown: !ok, retryable: false, cleanupRequired: !ok };
}
