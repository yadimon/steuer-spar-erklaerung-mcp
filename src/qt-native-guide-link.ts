import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { destructiveAction } from "./qt-native-action-policy.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { observe, requireProof } from "./qt-native-navigation-buttons.js";
import { transmissionName } from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

type Args = Readonly<Record<string, unknown>>;
const GUIDE = ".GuideViewer.";
const RESULT_WAIT_MS = 1500;

/** Only a named link between two bound pages; every other click keeps its own route. */
function route(args: Args, profile: ProductProfile) {
  const { name, expectedPageBefore: from, expectedPageAfter: to } = args;
  if (profile.id !== "2025" || typeof name !== "string" || !name.trim() || name.length > 400
    || typeof from !== "string" || typeof to !== "string" || !from || !to || from === to
    || args.aid || args.rid || args.contains || args.acknowledgeDestructive || (args.pattern && args.pattern !== "invoke")
    || (args.type && args.type !== "Hyperlink") || ["Weiter", "Zurück"].includes(name)
    || [name, from, to].some(transmissionName) || destructiveAction(name)) return undefined;
  return { name, from, to };
}

/**
 * Lets the guide click the single link with this exact text and returns the
 * page's own answer. `clicked: false` proves that nothing was activated.
 * With `dialog` the page of that exact modal export dialog is addressed instead.
 */
export async function activateGuideLink(page: PageRead, text: string, title: string, inputTick: number,
  dialog?: { dialogTitle: string; expectedDialogHwnd: number }) {
  const { binding } = page.client;
  const receipt = await page.change("web_link_activate", { text, expectedRootHwnd: binding.hwnd, expectedPid: binding.pid,
    expectedWindowTitle: title, expectedInputTick: binding.desktop ? null : inputTick, ...dialog });
  requireProof(receipt.webLinkProtocol === 1 && receipt.text === text && Number.isSafeInteger(receipt.ticket), "native-contract",
    "Quittung gehört nicht zum gebundenen Link.");
  // The page answers after the script ran; until then nothing is known about the click.
  const answerBy = performance.now() + RESULT_WAIT_MS;
  for (;;) {
    const reply = await page.client.request("web_link_result", { ticket: receipt.ticket }, page.budget(), page.signal);
    page.nativeDurationMs += reply.durationMs;
    requireProof(reply.result.ok === true && typeof reply.result.done === "boolean", "native-contract", "Linkergebnis ist unlesbar.");
    if (reply.result.done) return reply.result.outcome as { clicked?: unknown; matches?: unknown };
    requireProof(performance.now() < answerBy, "postcondition-failed", "Die Seite hat den Linkklick nicht bestätigt.");
    await delay(10, undefined, { signal: page.signal });
  }
}

/**
 * Follows one link of the guide beside a page without a mouse click. The guide
 * is web content whose links have no accessible press action, so the bridge
 * lets the page click the single link with the exact text. As for the page
 * buttons, both headings must be bound. A link that is not unique in the
 * accessible tree stays with the worker before anything is dispatched.
 */
export async function tryQtNativeGuideLink(
  args: Args, dependencies: QtNativeExecutorDependencies, budget: number, signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const link = route(args, profile);
  if (!link) return undefined;
  const started = performance.now();
  let read: PageRead | undefined, refused = false;
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    if (!client.extensionsAvailable?.webLink) return undefined;
    const page = read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const identity = await verifyQtCaseBinding(client, args, page.budget(), signal, profile);
    page.nativeDurationMs += identity.nativeDurationMs;
    const { title } = identity;
    const before = await observe(page, title);
    requireProof(before.heading === link.from, "precondition-failed", "Die erwartete Ausgangsseite ist nicht aktiv.");
    const named = before.nodes.filter(node => node.name === link.name && node.type !== "Text");
    const links = named.filter(node => node.type === "Hyperlink" && node.aid.includes(GUIDE) && node.on && node.w > 0 && node.h > 0);
    // Another control of the same name, or none in the guide, is the worker's to resolve.
    if (links.length !== 1 || named.some(node => !node.aid.includes(GUIDE))) return undefined;
    const waitMs = Number(args.waitMs ?? 1200);
    requireProof(page.budget() >= RESULT_WAIT_MS + waitMs + 300, "timeout", "Zeitbudget für Link und Rücklesung fehlt.");
    const outcome = await activateGuideLink(page, link.name, title, identity.inputTick);
    // The page proved that it clicked nothing: the state is unchanged.
    refused = outcome.clicked !== true;
    requireProof(!refused, outcome.matches === 0 ? "not-found" : "precondition-failed",
      "Die Seite enthält den Link nicht genau einmal sichtbar; nichts ausgelöst.");
    const deadline = performance.now() + Math.min(page.budget(), waitMs);
    let after = await observe(page, title);
    while (after.heading === link.from && after.peers === before.peers && performance.now() + 25 < deadline) {
      await delay(25, undefined, { signal });
      after = await observe(page, title);
    }
    const end = await verifyQtCaseBinding(client, args, page.budget(), signal, profile);
    page.nativeDurationMs += end.nativeDurationMs;
    requireProof(end.title === title && (client.binding.desktop || end.inputTick === identity.inputTick) && before.peers === after.peers,
      "interference", "Eingabe oder Fenster haben sich bei der Navigation geändert.");
    requireProof(after.heading === link.to, after.heading === link.from ? "navigation-blocked" : "postcondition-failed",
      "Zielseite nicht bestätigt. Zustand vor weiterer Navigation lesen.");
    return { ok: true, backend: "qt", verified: true, clicked: link.name, node: links[0], pattern: "invoke", kandidaten: 1,
      ueberschriftVorher: before.heading, ueberschriftNachher: after.heading, navigiert: true, method: "qt-web-link-click", dialoge: [],
      ungespeichertVorher: before.dirty, ungespeichertNachher: after.dirty, nativeDurationMs: page.nativeDurationMs,
      inputDispatched: false, physicalInputUsed: false, mutationStarted: true, outcomeUnknown: false, reconciliationRequired: false };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    const attempted = !refused && (read?.actionStarted === true
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true));
    const unknown = attempted || (!refused && known && error.outcomeUnknown);
    return { ok: false, backend: "qt", verified: false, kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Der Link konnte nicht bestätigt werden.", nativeDurationMs: read?.nativeDurationMs ?? 0,
      outcomeUnknown: unknown, retryable: false, reconciliationRequired: unknown, physicalInputUsed: false,
      ...(attempted || !unknown ? { mutationStarted: attempted } : {}), resultingState: unknown ? "unknown" : "unchanged" };
  }
}
