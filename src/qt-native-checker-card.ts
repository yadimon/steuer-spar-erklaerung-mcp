import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { startCheckerForOpen } from "./qt-native-checker-run.js";
import { changeCard, checkerContext, checkerFailure, checkerPage, inspectCard, requireChecker } from "./qt-native-checker-session.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";

type Args = Readonly<Record<string, unknown>>;
type Operation = "checker_open" | "checker_detail";

// Keep the worker's destructive-action guard even for titles. A passive ELSTER
// notice, however, may be expanded in this tree only. No link is ever followed.
function destructive(name: string) {
  const form = name.toLowerCase().replaceAll("ä", "a").replaceAll("ö", "o").replaceAll("ü", "u")
    .replaceAll("ß", "ss").replace(/[^\p{L}\p{N}]/gu, "");
  return /losch|entfernen|zurucksetz|verwerf|datenubernahm|datenubernehm|datenimport|importier|uberschreib|ersetzen/u.test(form);
}

async function detail(read: PageRead, operation: Operation, args: Args, steps: string[]): Promise<WorkerResult | undefined> {
  const name = args.name;
  requireChecker(typeof name === "string" && name.trim(), "bad-args", "Der exakte Meldungstext ist erforderlich.");
  const context = await checkerContext(read, args);
  let page = await checkerPage(read);
  steps.push("checker_results");
  requireChecker(page.title === context.expectedWindowTitle, "stale-window", "Das Fallfenster wurde gewechselt.");
  if (!page.tree) {
    requireChecker(operation === "checker_open", "precondition-failed", "Der globale Steuerprüfer ist nicht offen.");
    if (!page.heading || page.dirty === undefined) return;
    const start = await startCheckerForOpen(read, page.title, context.expectedInputTick ?? 0);
    if (!start) return;
    steps.push("checker_run");
    const active = await checkerPage(read);
    requireChecker(start.gestartet && start.konsistent && active.complete && active.tree && active.peers === page.peers
      && active.dirty === page.dirty && active.heading === page.heading, "checker-incomplete", "Der Prüferstart ist nicht eindeutig bestätigt.");
    page = active;
  }
  if (!page.complete && !read.actionStarted) return;
  requireChecker(page.complete, "checker-incomplete", "Die Meldungsliste ist unvollständig.");
  const rows = page.messages.filter(m => m.text === name);
  if (!rows.length && operation === "checker_open") {
    const end = await checkerContext(read, args);
    requireChecker(JSON.stringify(context) === JSON.stringify(end), "interference", "Die Fensterbindung hat sich geändert.");
    return { ok: false, kind: "checker-message", error: "Meldung nicht exakt im aktuellen Steuerprüfer gefunden.",
      cleanupRequired: false, retryable: false, outcomeUnknown: false, resultingState: "checker-active" };
  }
  requireChecker(rows.length === 1, rows.length ? "ambiguous" : "precondition-failed", "Keine eindeutige Meldung im Prüfer.");
  const expanded = rows[0]!.aufgeklappt;
  requireChecker(expanded || operation === "checker_open", "precondition-failed", "Die Detailkarte ist nicht aufgeklappt.");
  requireChecker(expanded || !destructive(name), "blocked", "Diese Meldung ist für den Prüferaufruf gesperrt.");
  const before = await inspectCard(read, page, name, context, true);
  if (!expanded) {
    steps.push("checker_expand");
    page = await changeCard(read, page, before);
    const after = await inspectCard(read, page, name, context, true);
    requireChecker(after.params.expectedExpanded && JSON.stringify(after.card) === JSON.stringify(before.card) && after.text === before.text,
      "postcondition-failed", "Der aufgeklappte Text stimmt nicht mit der gebundenen Prüferkarte überein.");
  }
  steps.push("checker_detail");
  const end = await checkerContext(read, args);
  requireChecker(JSON.stringify(context) === JSON.stringify(end), "interference", "Eingabe oder Fallfenster hat sich geändert.");
  return { ok: true, meldung: name, bildBase64: null, leseweg: "accessibility", strukturiertOk: true, ocrVerwendet: false,
    ocrOk: null, strukturQuellen: ["Qt.SteuerPrueferDetailItemTextBrowser"], zeilen: before.text.split(/\r?\n/u).length,
    text: before.text, inAnsichtGerollt: false, ungespeichert: page.dirty };
}

export async function tryQtNativeCheckerCard(
  operation: Operation, args: Args, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const started = performance.now(), steps: string[] = [];
  let read: PageRead | undefined;
  const finish = (result: WorkerResult) => ({
    backend: "qt", physicalInputUsed: false, nativeDurationMs: read?.nativeDurationMs ?? 0,
    ...(result.ok && { mutationStarted: !!read?.actionStarted, outcomeUnknown: false }),
    ...(operation === "checker_open" && {
      schemaVersion: 1, planKind: "checker-open",
      ...(result.ok && { resultingState: "detail-verified", cleanupRequired: false, kontrollbildEnthalten: false }),
      performance: { workerProcessCount: 0, internalOperationCount: steps.length, internalTimings: [],
        reusedReadbackCount: 0, foregroundRaiseCount: 0, planMs: Math.round(performance.now() - started) },
    }),
    ...result,
  });
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    if (!client.extensionsAvailable?.checkerCard) return;
    read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const result = await detail(read, operation, args, steps);
    return result && finish(result);
  } catch (error) {
    const failure = checkerFailure(error, read, signal);
    if (!failure.outcomeUnknown && failure.kind === "checker-unsupported") return;
    return finish(failure);
  }
}
