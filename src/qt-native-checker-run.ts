import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { isProfileCaseFileName } from "./case-file.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { qtNativeHeading } from "./qt-native-pages.js";
import {
  CHECKER_TREE_SUFFIX, checkerResultComplete, checkerResults, findContainerNode, splitWindowScope, transmissionName,
} from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

const COMMAND = ".MainToolBar.tb_pruefer";
const LABEL = "Prüfer";
function requireProof(condition: unknown, kind: string, message: string): asserts condition {
  if (!condition) throw new QtNativeTransportError(message, kind);
}

/** A different document type or an absent title path belongs to the existing worker before any UI action. */
function businessCase(title: string, profile: ProductProfile): boolean {
  const path = /[A-Za-z]:\\.*$/u.exec(title)?.[0];
  const type = path && /\.(Gew|GewErfass)\d{4}$/u.exec(path)?.[1];
  if (!type) return false;
  requireProof(!/Wiederhergestellt|recovered/iu.test(title), "recovered-case", "Kein Prüferstart in einem wiederhergestellten Fall.");
  requireProof(isProfileCaseFileName(path, profile, false), "case-unbound", "Das Falljahr gehört nicht zum Produktprofil.");
  const policies = profile.pageObjectsCatalog.checkerStartBindings?.filter(entry => entry.documentTypes.some(item => item === type));
  const policy = policies?.[0];
  requireProof(policies?.length === 1 && policy?.id === "business_checker_toolbar" && policy.automationIdSuffix === COMMAND
    && policy.name === LABEL && policy.controlType === "CheckBox" && policy.pattern === "Invoke"
    && policy.expectedToggleState === "Off" && policy.heading === undefined,
  "invalid-catalog", "Die Fallart hat keinen eindeutigen profilierten Prüferbefehl.");
  return true;
}

async function observe(read: PageRead) {
  const snapshot = await read.snapshot();
  const { own } = splitWindowScope(snapshot.nodes);
  const dirty = findContainerNode(own, ".MainToolBar.tb_sichern", "Button")?.on;
  requireProof(dirty !== undefined && own.filter(node => node.type === "Tree" && node.aid.endsWith(CHECKER_TREE_SUFFIX)).length <= 1,
    "checker-incomplete", "Speicherzustand oder Prüferbaum ist nicht eindeutig.");
  const result = checkerResults(own);
  const complete = checkerResultComplete(result, { nodes: own, stats: snapshot.stats });
  return { snapshot, own, result, complete, dirty };
}
type Observation = Awaited<ReturnType<typeof observe>>;

function toolbarCommand(state: Observation) {
  const root = state.snapshot.root?.aid;
  const bars = state.own.filter(node => node.aid === root + ".MainToolBar");
  const bar = bars[0];
  const commands = state.own.filter(node => node.aid.endsWith(COMMAND));
  const button = commands[0];
  requireProof(root && bars.length === 1 && bar?.type === "ToolBar" && bar.p === -1 && bar.on && bar.w && bar.h
    && commands.length === 1 && button?.aid === root + COMMAND && button.p === bar.i && button.type === "CheckBox"
    && (button.name === LABEL || button.name === "") && !transmissionName(button.name) && button.on && button.w && button.h,
  "precondition-failed", "Der profilierte Prüferbefehl ist nicht eindeutig an die Hauptsymbolleiste gebunden.");
  return button;
}

function report(after: Observation, before: boolean, started: boolean): WorkerResult {
  const { fragenWarnungenAngekuendigt, tippsAngekuendigt, fragenWarnungen, tippsZusatzinfos, sonstige, gesamt } = after.result;
  return {
    ok: true, gestartet: started, ...(!started ? { bereitsAktiv: true } : {}),
    fragenWarnungenAngekuendigt, tippsAngekuendigt, fragenWarnungen, tippsZusatzinfos, sonstige, gesamt,
    konsistent: after.complete, navigationSchritte: 0, fokusVerwendet: false, technischeFokusKarten: [],
    ungespeichertVorher: before, ungespeichertNachher: after.dirty, ungespeichertEingefuehrt: !before && after.dirty,
    hinweis: started ? "Dies ist nur die Softwarepruefung. Kein Abschluss und keine Uebermittlung wurden ausgeloest."
      : "Der globale Steuerpruefer war bereits aktiv und wurde nicht erneut umgeschaltet.",
  };
}

/** Only two matching, populated trees can establish readiness before the normal observation interval. */
async function observeStart(read: PageRead) {
  const readyAt = performance.now() + 700;
  const pause = (ms: number) => delay(Math.min(ms, read.budget()), undefined, { signal: read.signal });
  await pause(100);
  const first = await observe(read);
  if (first.complete && first.result.gesamt > 0) {
    await pause(100);
    const second = await observe(read);
    if (second.complete && first.dirty === second.dirty && JSON.stringify(first.result) === JSON.stringify(second.result)) {
      return second;
    }
  }
  // Empty, incomplete or changing trees need the full population interval and a fresh observation.
  while (performance.now() < readyAt) await pause(Math.ceil(readyAt - performance.now()));
  return observe(read);
}

async function run(read: PageRead, title: string, inputTick: number) {
  const { main } = await read.windows();
  requireProof(main.title === title && !main.hung, "stale-window", "Das Fallfenster hat sich vor dem Prüferstart geändert.");
  const before = await observe(read);
  if (before.result.aktiv) return report(before, before.dirty, false);
  requireProof(before.snapshot.checkerStartProtocol === 1, "unsupported", "Die Qt-Brücke unterstützt keinen gesicherten Prüferstart.");
  const button = toolbarCommand(before);
  const heading = qtNativeHeading(before.own, read.profile, true);
  requireProof(heading && button.checked === false && !before.own.some(node => node.aid.endsWith(".PrueferWidgetSSE.FrameTitle")),
    "precondition-failed", "Seite oder ausgeschalteter Prüfer ist nicht eindeutig belegt.");
  requireProof(read.budget() > 900, "timeout", "Das Zeitbudget reicht für den Prüferstart mit Rücklesung nicht aus.");

  // A checkbox toggle only switches the preview. Invoke the command once, with a second Off proof on the GUI thread.
  const receipt = await read.change("accessibility_action", {
    action: "press", rid: button.rid, aid: button.aid, expectedName: button.name, expectedChecked: false,
    expectedRootHwnd: main.hwnd, expectedPid: main.pid, expectedWindowTitle: title, expectedPage: heading,
    expectedInputTick: read.client.binding.desktop ? null : inputTick,
  });
  requireProof(receipt.action === "press" && receipt.rid === button.rid && receipt.aid === button.aid
    && receipt.name === button.name && receipt.checkerWasOff === true,
  "native-contract", "Die Quittung belegt den ausgeschalteten Prüferbefehl nicht.");

  // Only passive reads may repeat. Never reissue the toolbar command.
  const deadline = performance.now() + Math.min(read.budget(), 25_000);
  let after = await observeStart(read);
  while (!after.result.aktiv) {
    if (performance.now() >= deadline) {
      throw new QtNativeTransportError("Prüferstart ohne Ergebnisbaum innerhalb des Zeitbudgets. Nicht wiederholen.", "timeout", true);
    }
    await delay(Math.min(700, read.budget()), undefined, { signal: read.signal });
    after = await observe(read);
  }
  const end = await read.windows();
  requireProof(end.main.title === title && !end.main.hung && toolbarCommand(after).checked === true,
    "postcondition-failed", "Die aktive Prüferleiste gehört nicht eindeutig zum gebundenen Fall.");
  return report(after, before.dirty, true);
}

/** Keep the open plan on its original session, budget and initial input epoch. */
export async function startCheckerForOpen(read: PageRead, title: string, inputTick: number) {
  if (!businessCase(title, read.profile)) return undefined;
  return run(read, title, inputTick);
}

/** Only an unsupported document route returns undefined. No failed Qt dispatch can re-enter the worker. */
export async function tryQtNativeCheckerRun(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, timeoutMs: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const started = performance.now();
  let read: PageRead | undefined;
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, timeoutMs, signal);
    read = new PageRead(client, profile, timeoutMs - (performance.now() - started), signal);
    const context = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
    read.nativeDurationMs += context.nativeDurationMs;
    if (!businessCase(context.title, profile)) return;
    return { ...await run(read, context.title, context.inputTick), backend: "qt", nativeDurationMs: read.nativeDurationMs };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    const attempted = read?.actionStarted === true
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    const unknown = attempted || (known && error.outcomeUnknown);
    return {
      ok: false, backend: "qt", nativeDurationMs: read?.nativeDurationMs ?? 0,
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Der native Prüferstart konnte nicht bestätigt werden.",
      outcomeUnknown: unknown, reconciliationRequired: unknown, retryable: false,
      ...(attempted || !unknown ? { mutationStarted: attempted, mutationAttempted: attempted } : {}),
      resultingState: unknown ? "unknown" : "unchanged",
    };
  }
}
