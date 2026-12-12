import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import type { BoundWindows } from "./qt-native-owned-windows.js";
import { dirtyState, isSystemOverlay, textSha256, transmissionName } from "./qt-native-projections.js";
import { amountCents } from "./qt-native-receipt-update-values.js";
import type { QtSnapshotNode } from "./qt-native-snapshot.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";
import { executeQtNativeUstvaPage } from "./qt-native-ustva.js";
import { classifyUstvaPageHeading, normalizeUstvaCurrentPage, USTVA_FLAGS, USTVA_SECTIONS, USTVA_VALUE_FIELDS } from "./ustva.js";

type Step = "toggle" | "tracked_set_value" | "click";
type Args = Readonly<Record<string, unknown>>;
type Observation = { nodes: readonly QtSnapshotNode[]; windows: BoundWindows };
const settlement = z.object({ amounts: z.object({ settlement: z.object({
  cents: z.number().int().safe(), kind: z.enum(["payment", "refund"]),
}) }) });
const period = z.object({ frequency: z.enum(["monthly", "quarterly"]), key: z.string().min(1) });

function requireProof(value: unknown, message: string, kind = "precondition-failed"): asserts value {
  if (!value) throw new QtNativeTransportError(message, kind);
}

function bindRequest(step: Step, args: Args) {
  const aid = args.aid, page = step === "click" ? args.expectedPageBefore : args.expectedPage;
  requireProof(typeof aid === "string" && typeof page === "string", "Die UStVA-Zielbindung fehlt.", "bad-args");
  const kind = classifyUstvaPageHeading(page);
  if (step === "click") {
    const section = Object.values(USTVA_SECTIONS).find(entry => entry.aid === aid);
    requireProof(kind === "overview" && section && section.targetPage === args.expectedPageAfter,
      "Der angeforderte UStVA-Abschnitt ist nicht katalogisiert.", "blocked");
    return { type: "Button", action: "press", aid, page, destination: section.targetPage } as const;
  }
  requireProof(typeof args.expectedCasePath === "string" && typeof args.expectedCaseHash === "string",
    "Die UStVA-Änderung braucht Fall und Disk-Hash.", "bad-args");
  if (step === "toggle") {
    requireProof(kind === "overview" && Object.values(USTVA_FLAGS).some(value => value === aid),
      "Das UStVA-Kennzeichen ist nicht katalogisiert.", "blocked");
    requireProof(typeof args.expectedBefore === "boolean" && typeof args.value === "boolean" && args.value === args.expectedAfter,
      "Kennzeichen und erwarteter Zielwert müssen übereinstimmen.", "bad-args");
    return { type: "CheckBox", action: "toggle-check-box", aid, page, destination: page,
      change: { expectedChecked: args.expectedBefore, checked: args.value } } as const;
  }
  const field = Object.values(USTVA_VALUE_FIELDS).find(entry => entry.aid === aid);
  requireProof(field && kind === field.page && args.trackResults === false,
    "Das Betragsfeld gehört nicht zur gebundenen UStVA-Seite.", "blocked");
  const number = (value: unknown) => typeof value === "string" && value.length <= 18
    && /^-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/u.test(value);
  requireProof(number(args.value) && number(args.expectedBefore) && number(args.expectedAfter)
    && amountCents(args.value) === amountCents(args.expectedAfter),
  "Betrag und erwarteter Anzeigewert müssen denselben deutschen Dezimalbetrag bezeichnen.", "bad-args");
  return { type: "Edit", action: "replace-edit-text", aid, page, destination: page,
    manual: field.manualOnly && kind === "overview", change: { expectedValue: args.expectedBefore, value: args.value } } as const;
}

function targetOf(nodes: readonly QtSnapshotNode[], request: ReturnType<typeof bindRequest>) {
  const matches = nodes.filter(node => node.aid.endsWith(request.aid) && node.type === request.type);
  const field = matches[0];
  requireProof(field && matches.length === 1, "Das UStVA-Ziel ist nicht eindeutig gebunden.", matches.length ? "ambiguous" : "not-found");
  requireProof(field.on && field.w > 0 && field.h > 0 && !transmissionName(field.name)
    && (request.type !== "Edit" || field.ro === false), "Das UStVA-Ziel ist inaktiv oder gesperrt.", "blocked");
  if (request.type === "Edit" && request.manual) {
    const flags = nodes.filter(node => node.type === "CheckBox" && node.aid.endsWith(USTVA_FLAGS.manual_input));
    requireProof(flags.length === 1 && flags[0]?.checked === true, "Das Kennzeichen für manuelle Eingabe fehlt.", "manual-input-disabled");
  }
  return field;
}

async function observe(read: PageRead, expectedTitle: string) {
  let observed: Observation | undefined;
  const page = await executeQtNativeUstvaPage(read.client, { hwnd: read.client.binding.hwnd }, read.budget(),
    read.signal, read.profile, (nodes, windows) => { observed = { nodes, windows }; });
  requireProof(page.ok && observed, page.error ?? "Die UStVA-Seite ist unvollständig.", page.kind ?? "ustva-incomplete");
  read.nativeDurationMs += Number(page.nativeDurationMs);
  const { nodes, windows } = observed;
  requireProof(windows.main.title === expectedTitle && !windows.main.hung, "Das gebundene Fallfenster hat sich geändert.", "interference");
  const fingerprint = textSha256(JSON.stringify(windows.inventory.windows.filter(window => !isSystemOverlay(window))
    .map(w => [w.hwnd, w.pid, w.class, w.title, w.x, w.y, w.w, w.h, w.minimized])));
  const dirty = dirtyState(nodes);
  requireProof(dirty !== null, "Der Speicherzustand ist nicht lesbar.", "ustva-incomplete");
  return { nodes, dirty, fingerprint, heading: page.ueberschrift, overview: normalizeUstvaCurrentPage(page) };
}

function settlementCents(page: WorkerResult) {
  const evidence = settlement.safeParse(page);
  requireProof(evidence.success, "Die UStVA-Zahllast ist nicht eindeutig lesbar.", "ustva-incomplete");
  const { cents, kind } = evidence.data.amounts.settlement;
  return BigInt(kind === "refund" ? -Math.abs(cents) : cents);
}

/** Private follow-up of executeUstvaOperation, after catalogue and manual-scope checks. */
export async function executeQtNativeUstvaStep(
  step: Step, args: Args, dependencies: QtNativeExecutorDependencies, timeoutMs: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult> {
  let read: PageRead | undefined;
  try {
    const request = bindRequest(step, args);
    const started = performance.now();
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, timeoutMs, signal);
    read = new PageRead(client, profile, timeoutMs - (performance.now() - started), signal);
    const identity = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
    read.nativeDurationMs += identity.nativeDurationMs;
    const before = await observe(read, identity.title);
    requireProof(before.heading === request.page, "Die geöffnete UStVA-Seite weicht von der Anforderung ab.", "ustva-page");
    const field = targetOf(before.nodes, request);
    const old = request.type === "CheckBox" ? field.checked : field.val;
    const navigation = request.type === "Button";
    requireProof(navigation || old === args.expectedBefore, "Der UStVA-Vorwert hat sich geändert.");
    requireProof(navigation || before.overview.pageKind !== "overview" || period.safeParse(before.overview.period).success,
      "Der aktuelle Voranmeldezeitraum ist nicht eindeutig lesbar.", "ustva-incomplete");
    const change = navigation || old !== args.expectedAfter;
    const expectedSettlement = request.aid === USTVA_VALUE_FIELDS.special_advance_payment.aid
      ? settlementCents(before.overview) + amountCents(old)! - amountCents(args.expectedAfter)! : null;
    const guardInput = !client.binding.desktop;
    if (change) {
      requireProof(read.budget() >= 150, "Kein Zeitbudget für Änderung und Rücklesung.", "timeout");
      const proof = await read.change("accessibility_action", {
        action: request.action, aid: field.aid, rid: field.rid, expectedName: field.name,
        expectedRootHwnd: client.binding.hwnd, expectedPid: client.binding.pid, expectedWindowTitle: identity.title,
        expectedInputTick: guardInput ? identity.inputTick : null, expectedPage: request.page,
        ...(navigation ? {} : { ...request.change, expectedCasePath: args.expectedCasePath }),
      });
      requireProof(proof.action === request.action && proof.aid === field.aid && proof.rid === field.rid && proof.name === field.name,
        "Die Bestätigung gehört nicht zur gebundenen UStVA-Aktion.", "native-contract");
      requireProof(navigation || (request.type === "CheckBox" ? proof.checked === args.expectedAfter
        : amountCents(proof.value) === amountCents(args.expectedAfter)),
      "Das gebundene Qt-Element bestätigte den Zielwert nicht.", "postcondition-failed");
    }

    // Only observe the already submitted action. Navigation can be queued;
    // a third heading, another window or a different case stops the transaction.
    const deadline = performance.now() + Math.min(navigation ? 3000 : 500, read.budget());
    let after = await observe(read, identity.title);
    while (change && after.fingerprint === before.fingerprint && after.heading === request.page
      && (navigation || !after.dirty) && performance.now() < deadline && read.budget() > 50) {
      await delay(20, undefined, { signal });
      after = await observe(read, identity.title);
    }
    const current = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
    read.nativeDurationMs += current.nativeDurationMs;
    requireProof(current.title === identity.title && before.fingerprint === after.fingerprint
      && (!guardInput || current.inputTick === identity.inputTick),
    "Eingabe oder Fensterbindung änderte sich während der UStVA-Aktion.", "interference");
    requireProof(after.heading === request.destination, "Die erwartete UStVA-Zielseite ist nicht bestätigt.", "postcondition-failed");
    const common = { ok: true, backend: "qt", verified: true, physicalInputUsed: false,
      nativeDurationMs: read.nativeDurationMs, mutationStarted: read.actionStarted, outcomeUnknown: false,
      ungespeichertVorher: before.dirty, ungespeichertNachher: after.dirty };
    if (navigation) return { ...common, clicked: field.name, method: "qt-accessible-press", navigiert: true,
      ueberschriftVorher: before.heading, ueberschriftNachher: after.heading, inputDispatched: false, dialoge: [] };
    const fresh = targetOf(after.nodes, request);
    const actual = request.type === "CheckBox" ? fresh.checked : fresh.val;
    requireProof(fresh.aid === field.aid && fresh.rid === field.rid && fresh.name === field.name
      && JSON.stringify(before.overview.period) === JSON.stringify(after.overview.period),
    "Das Feld oder der Voranmeldezeitraum änderte sich während der Aktion.", "interference");
    requireProof(actual === args.expectedAfter && after.dirty === (change || before.dirty)
      && (expectedSettlement === null || expectedSettlement === settlementCents(after.overview)),
    "Die UStVA-Änderung ist fachlich nicht bestätigt. Zustand vor weiteren Änderungen prüfen.", "postcondition-failed");
    const confirmed = { ...common, page: request.page, before: old, after: actual, expectedAfter: args.expectedAfter,
      inputGuard: { aktiv: guardInput, baseline: guardInput ? identity.inputTick : null, beobachtet: current.inputTick, eingriffErkannt: false },
      windowGuard: { vorher: before.fingerprint, nachher: after.fingerprint, geaendert: false } };
    if (request.type === "CheckBox") return { ...confirmed, method: change ? "qt-checkbox" : "noop-already-target",
      wanted: args.value, checkbox: { rid: fresh.rid, aid: fresh.aid, name: fresh.name } };
    return { ...confirmed, seite: request.page, pid: client.binding.pid, bindung: "qt-case",
      feld: { vorher: old, vorherRaw: old, vorherAnzeige: old, angefordert: args.value, nachher: actual,
        nachherRaw: actual, nachherAnzeige: actual, erwartet: args.expectedAfter, ok: true, formatAware: false },
      summen: [], ergebnisDiff: [], ergebnisVerfolgt: false, commit: change ? "qt-editing-finished" : "noop-already-target" };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    const attempted = read?.actionStarted === true
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    const unknown = attempted || (known && error.outcomeUnknown);
    return { ok: false, backend: "qt", verified: false, kind: known ? error.kind : "native-contract",
      error: known ? error.message : "Der native UStVA-Nachweis ist fehlgeschlagen.",
      outcomeUnknown: unknown, reconciliationRequired: unknown, retryable: false, physicalInputUsed: false,
      ...(attempted || !unknown ? { mutationStarted: attempted } : {}), resultingState: unknown ? "unknown" : "unchanged" };
  }
}
