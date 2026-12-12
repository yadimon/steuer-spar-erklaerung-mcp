import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { PageRead } from "./qt-native-extra-common.js";
import { qtNativeHeading } from "./qt-native-pages.js";
import {
  CHECKER_TREE_SUFFIX, checkerResultComplete, checkerResults, containerDescendants, findContainerNode, splitWindowScope,
} from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

type Args = Readonly<Record<string, unknown>>;
const id = z.number().int().positive().safe();
const identity = z.object({ treeId: id, modelId: id, labelId: id, rows: id.max(1500), row: z.number().int().nonnegative() });

export function requireChecker(ok: unknown, kind: string, message: string): asserts ok {
  if (!ok) throw new QtNativeTransportError(message, kind);
}

export async function checkerPage(read: PageRead) {
  const { main, inventory } = await read.windows();
  requireChecker(!main.hung, "hung", "Das Hauptfenster antwortet nicht.");
  const snapshot = await read.snapshot();
  read.budget();
  requireChecker(snapshot.root?.name === main.title, "stale-window", "Das Fallfenster hat sich während der Prüfung geändert.");
  requireChecker(!snapshot.activeModalHwnd, "dialog-open", "Ein Dialog blockiert den Prüfer.");
  const { own } = splitWindowScope(snapshot.nodes);
  const trees = own.filter(node => node.type === "Tree" && node.aid.endsWith(CHECKER_TREE_SUFFIX));
  requireChecker(trees.length <= 1, "ambiguous", "Der Prüferbaum ist nicht eindeutig.");
  const result = checkerResults(own);
  const items = containerDescendants(own, CHECKER_TREE_SUFFIX, "TreeItem", "Tree");
  const left = Math.min(...items.map(item => item.x));
  const details = items.filter(item => item.x > left + 6);
  const messages = [...result.fragenWarnungen, ...result.tippsZusatzinfos, ...result.sonstige];
  const complete = checkerResultComplete(result, { nodes: own, stats: snapshot.stats })
    && items.every(item => item.name.trim() && item.w && item.h)
    && details.every(item => item.h >= 70 && messages.some(m => m.text === item.name))
    && details.length === result.aufgeklappt.length;
  const dirty = findContainerNode(own, ".MainToolBar.tb_sichern", "Button")?.on;
  const heading = qtNativeHeading(own, read.profile, true);
  const peers = JSON.stringify([inventory.windows, inventory.untitledWindows, inventory.visibleWindowCount]);
  const list = JSON.stringify(items.filter(n => n.x <= left + 6).map(n => [n.name, n.on]));
  return { title: main.title, tree: trees[0], messages, items, details, result, complete, dirty, heading, peers, list };
}
export type CheckerPage = Awaited<ReturnType<typeof checkerPage>>;

export async function checkerContext(read: PageRead, args: Args) {
  const identity = await verifyQtCaseBinding(read.client, args, read.budget(), read.signal, read.profile);
  read.nativeDurationMs += identity.nativeDurationMs;
  return { expectedWindowTitle: identity.title, expectedInputTick: read.client.binding.desktop ? null : identity.inputTick,
    expectedRootHwnd: read.client.binding.hwnd, expectedPid: read.client.binding.pid };
}
type Context = Awaited<ReturnType<typeof checkerContext>>;

export async function inspectCard(read: PageRead, page: CheckerPage, name: string, context: Context, readText: boolean) {
  const { tree, dirty, heading, messages, details } = page;
  requireChecker(page.title === context.expectedWindowTitle, "stale-window", "Das Fallfenster wurde gewechselt.");
  requireChecker(tree?.on && tree.w && tree.h && tree.aid.endsWith("." + CHECKER_TREE_SUFFIX)
    && heading && dirty !== undefined && page.complete, "checker-incomplete", "Der Prüferbaum ist nicht vollständig gebunden.");
  const matches = messages.filter(message => message.text === name);
  const message = matches[0];
  requireChecker(message && matches.length === 1, matches.length ? "ambiguous" : "checker-message", "Meldung nicht eindeutig im Prüfer gefunden.");
  const detail = details.find(item => item.name === name);
  const row = page.items.find(item => item.rid === message.rid);
  requireChecker(message.aktiviert && row && message.aufgeklappt === !!detail && (!detail || detail.y > row.y),
    "checker-incomplete", "Die Meldung oder ihre Detailzeile ist nicht eindeutig gebunden.");
  const params = { ...context, expectedPage: heading, expectedDirty: dirty, expectedName: name, expectedExpanded: !!detail,
    treeAid: tree.aid, treeRid: tree.rid, rid: row.rid, detailRid: detail?.rid ?? null };
  const { result, durationMs } = await read.client.request("checker_card", { ...params, readText }, read.budget(), read.signal);
  read.nativeDurationMs += durationMs;
  if (!result.ok) throw new QtNativeTransportError(String(result.error ?? "Prüferkarte nicht lesbar."),
    String(result.code ?? "native-contract"), result.outcomeUnknown === true);
  const card = identity.safeParse(result.card);
  requireChecker(result.controllerBound === true && result.mutationAttempted === false && result.checkerProtocol === 1
    && result.action === "checker_card" && result.name === name && result.rid === row.rid && result.expanded === !!detail
    && card.success && card.data.rows === page.items.length - details.length && card.data.row < card.data.rows,
  "native-contract", "Der Modellnachweis gehört nicht zur gebundenen Prüferkarte.");
  const text = readText && typeof result.text === "string" ? result.text.trim() : "";
  if (readText) requireChecker(text && text !== name && text.length <= 16384, "checker-unsupported", "Kein eindeutiger Kartentext.");
  return { params, card: card.data, text };
}

export async function changeCard(read: PageRead, page: CheckerPage, proof: Awaited<ReturnType<typeof inspectCard>>) {
  const { params, card } = proof;
  const opening = !params.expectedExpanded;
  const operation = opening ? "checker_expand" : "checker_collapse";
  requireChecker(read.budget() > 500, "timeout", "Zu wenig Zeit für Änderung und Rücklesung der Karte.");
  const reply = await read.client.requestAcknowledged(operation, { ...params, card }, read.budget(), read.signal);
  read.nativeDurationMs += reply.durationMs;
  const result = reply.result;
  read.actionStarted ||= result.mutationAttempted === true;
  if (!result.ok) throw new QtNativeTransportError(String(result.error ?? "Prüferkarte nicht geändert."),
    String(result.code ?? "native-contract"), result.outcomeUnknown === true);
  const bound = identity.safeParse(result.card);
  if (!reply.receiptAcknowledged || result.controllerBound !== true || result.mutationAttempted !== true
    || result.checkerProtocol !== 1 || result.action !== operation || result.name !== params.expectedName
    || result.rid !== params.rid || result.expanded !== opening || !bound.success || JSON.stringify(bound.data) !== JSON.stringify(card))
    throw new QtNativeTransportError("Die einmalige Kartenänderung ist nicht bestätigt.", "native-contract", true);
  const deadline = performance.now() + Math.min(read.budget(), 1200);
  const changed = opening ? [...page.result.aufgeklappt, params.expectedName] : page.result.aufgeklappt.filter(n => n !== params.expectedName);
  do {
    await delay(45, undefined, { signal: read.signal });
    const after = await checkerPage(read);
    requireChecker(after.peers === page.peers && after.heading === page.heading && after.dirty === page.dirty
      && after.tree?.rid === page.tree?.rid && after.tree?.aid === page.tree?.aid,
    "interference", "Fenster, Seite oder Speicherzustand hat sich geändert.");
    if (after.complete && after.list === page.list && JSON.stringify([...after.result.aufgeklappt].sort()) === JSON.stringify(changed.sort())) return after;
  } while (performance.now() < deadline);
  throw new QtNativeTransportError("Änderung der Prüferkarte nicht bestätigt. Keine Wiederholung.", "postcondition-failed", true);
}

export function checkerFailure(error: unknown, read?: PageRead, signal?: AbortSignal) {
  const known = error instanceof QtNativeTransportError;
  const attempted = read?.actionStarted === true || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
  const unknown = attempted || (known && error.outcomeUnknown);
  return {
    ok: false, backend: "qt", nativeDurationMs: read?.nativeDurationMs ?? 0,
    kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
    error: known ? error.message : "Die Prüferkarte konnte nicht sicher gelesen werden.",
    outcomeUnknown: unknown, reconciliationRequired: unknown, retryable: false, cleanupRequired: unknown,
    ...(attempted || !unknown ? { mutationStarted: attempted, mutationAttempted: attempted } : {}),
    resultingState: unknown ? "unknown" : "unchanged",
  };
}
