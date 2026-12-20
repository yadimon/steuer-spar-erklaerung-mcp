import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { CASE_CREATE_WIZARDS } from "./case-create-state.js";
import type { ProductProfile } from "./product-profiles.js";
import { destructiveAction } from "./qt-native-action-policy.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { qtNativeHeading, qtNativeKnownHeading } from "./qt-native-pages.js";
import { dirtyState, isSystemOverlay, TIPS_TITLE, transmissionName } from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";
import { classifyUstvaPageHeading, USTVA_SECTIONS } from "./ustva.js";

type Args = Readonly<Record<string, unknown>>;
const company = "gew_erfass.allgemeine_angaben_unternehmen";
const links = [
  { aid: ".AngabenUnternehmen.Steuerarten.Button", page: "gew_erfass.themenfilter_umsatzsteuer" },
  { aid: ".AngabenUnternehmen.GotosFAundMitwirk.AngabenFA.Button", page: "gew_erfass.steuernummer_finanzamt" },
];

/** SSE's "Zurück" returns to the previously shown page of the session, so only both bound headings authorize it. */
const BACK = "Zurück";

/**
 * Navigation only. A free button, a text selector or a partial route cannot authorize a press.
 * The case wizard adds its two own controls: the mode choice, which stays on its page and is
 * proven by the following step, and "Weiter" from that page to the master data.
 */
function route(args: Args, profile: ProductProfile) {
  const { expectedPageBefore: from, expectedPageAfter: to } = args;
  if (profile.id !== "2025" || typeof from !== "string" || !from || args.rid || args.contains || args.acknowledgeDestructive
    || (args.pattern && args.pattern !== "invoke") || (args.type && args.type !== "Button") || transmissionName(from)) return;
  const wizard = Object.values(CASE_CREATE_WIZARDS).find(item => item.modeChoiceHeading === from);
  if (wizard && to === undefined && args.name === undefined && args.aid === wizard.modeChoiceAid)
    return { aid: "." + wizard.modeChoiceAid, name: null, from, to: from, destination: null, wizard: true };
  if (typeof to !== "string" || !to || from === to || transmissionName(to)) return;
  if (args.aid === undefined && args.name === BACK) return { aid: null, name: BACK, from, to, destination: null, wizard: false };
  if (args.aid === undefined && wizard && args.name === wizard.nextButton && to === wizard.masterDataHeading)
    return { aid: null, name: wizard.nextButton, from, to, destination: null, wizard: true };
  if (typeof args.aid !== "string" || args.name) return;
  const aid = args.aid.startsWith(".") ? args.aid : "." + args.aid;
  if (aid === ".BE.Einnahmen.Button" && from === "Übersicht Betriebseinnahmen" && to === "Erlöse Lieferungen/Leistungen")
    return { aid, name: null, from, to, destination: null, wizard: false };
  const pages = profile.pageObjectsCatalog.pages;
  const link = links.find(item => item.aid === aid);
  if (link && pages[company]?.heading === from && pages[link.page]?.heading === to)
    return { aid, name: null, from, to, destination: link.page, wizard: false };
  if (classifyUstvaPageHeading(from) === "overview" && Object.values(USTVA_SECTIONS).some(s => s.aid === aid && s.targetPage === to))
    return { aid, name: null, from, to, destination: null, wizard: false };
  return undefined;
}

export function requireProof(condition: unknown, kind: string, message: string): asserts condition {
  if (!condition) throw new QtNativeTransportError(message, kind);
}

/** Heading, save state and peer windows of the bound case window, read together. */
export async function observe(read: PageRead, title: string) {
  const { main, inventory } = await read.windows();
  requireProof(main.title === title && !main.hung, "interference", "Das Fallfenster hat sich geändert.");
  const snapshot = await read.snapshot();
  const heading = qtNativeHeading(snapshot.nodes, read.profile, true);
  const dirty = dirtyState(snapshot.nodes);
  requireProof(heading && typeof dirty === "boolean" && snapshot.nodes.filter(n => n.aid.endsWith(".MainToolBar.tb_sichern")).length === 1,
    "native-incomplete", "Seite und Speicherzustand müssen eindeutig lesbar sein.");
  return { heading, dirty, peers: peerWindows(inventory.windows, read.client.binding.pid), nodes: snapshot.nodes, stats: snapshot.stats };
}

type Peer = { hwnd: number; pid: number; title: string; class: string; x: number; y: number; w: number; h: number; minimized: boolean };

/**
 * The other top-level windows as one comparable value. The product opens and
 * closes its own small tips window when a page changes; that is no interference.
 */
export function peerWindows(windows: readonly Peer[], pid: number) {
  const tips = (w: Peer) => w.pid === pid && w.title === TIPS_TITLE && /^Qt\d+QWindow(Icon)?$/u.test(w.class) && w.w <= 850 && w.h <= 650;
  return JSON.stringify(windows.filter(w => !isSystemOverlay(w) && !tips(w)).map(
    w => [w.hwnd, w.pid, w.title, w.class, w.x, w.y, w.w, w.h, w.minimized]));
}

export async function tryQtNativePageButton(
  args: Args, dependencies: QtNativeExecutorDependencies, budget: number, signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const link = route(args, profile);
  if (!link) return;
  const started = performance.now();
  let read: PageRead | undefined;
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const identity = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
    read.nativeDurationMs += identity.nativeDurationMs;
    const { title } = identity;
    // A case that is still in its wizard has no file in the title.
    if (link.aid && !link.wizard && (link.destination ? !/\.GewErfass2026$/iu.test(title) : !/\.(?:Gew2025|GewErfass2026)$/iu.test(title))) return;
    const before = await observe(read, title);
    const pages = profile.pageObjectsCatalog.pages;
    requireProof(before.heading === link.from && (!link.destination || qtNativeKnownHeading(before.nodes, profile, pages[company]!) === link.from),
      "precondition-failed", "Die erwartete Ausgangsseite ist nicht aktiv.");
    const { aid } = link;
    const matches = before.nodes.filter(n => aid ? n.aid.endsWith(aid) : n.type === "Button" && n.name === link.name && n.on && n.w > 0 && n.h > 0);
    // The worker may still resolve a hidden or repeated footer button. Nothing has been dispatched here.
    if (!aid && matches.length !== 1) return;
    const button = matches[0];
    requireProof(button && matches.length === 1, matches.length ? "ambiguous" : "not-found", "Navigationsziel nicht eindeutig.");
    requireProof(button.type === "Button" && button.on && button.w > 0 && button.h > 0
      && ![button.name, button.aid].some(value => transmissionName(value) || destructiveAction(value))
      && (!link.destination || ["Bearbeiten", "Erfassen"].includes(button.name)), "blocked", "Schaltfläche ist nicht freigegeben.");
    requireProof(read.budget() >= 150, "timeout", "Zeitbudget für Navigation und Rücklesung fehlt.");
    const receipt = await read.change("accessibility_action", {
      action: "press", aid: button.aid, rid: button.rid, expectedName: button.name, expectedPage: link.from,
      expectedRootHwnd: client.binding.hwnd, expectedPid: client.binding.pid, expectedWindowTitle: title,
      expectedInputTick: client.binding.desktop ? null : identity.inputTick,
    });
    requireProof(receipt.action === "press" && receipt.aid === button.aid && receipt.rid === button.rid && receipt.name === button.name,
      "native-contract", "Quittung gehört nicht zur gebundenen Schaltfläche.");
    const deadline = performance.now() + Math.min(read.budget(), Number(args.waitMs ?? 1200));
    let after = await observe(read, title);
    while (after.heading === link.from && after.peers === before.peers && after.dirty === before.dirty && performance.now() + 25 < deadline) {
      await delay(25, undefined, { signal });
      after = await observe(read, title);
    }
    const end = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
    read.nativeDurationMs += end.nativeDurationMs;
    requireProof(end.title === title && (client.binding.desktop || end.inputTick === identity.inputTick)
      && before.peers === after.peers && before.dirty === after.dirty,
    "interference", "Eingabe, Fenster oder Speicherzustand hat sich bei der Navigation geändert.");
    requireProof(after.heading === link.to && (!link.destination || qtNativeKnownHeading(after.nodes, profile, pages[link.destination]!) === link.to),
      after.heading === link.from ? "navigation-blocked" : "postcondition-failed", "Zielseite nicht bestätigt. Zustand vor weiterer Navigation lesen.");
    // A press that stays on its page has no state of its own to read back.
    const moved = link.to !== link.from;
    return { ok: true, backend: "qt", verified: moved ? true : null, clicked: button.name, node: button, pattern: "invoke", kandidaten: 1,
      ueberschriftVorher: before.heading, ueberschriftNachher: after.heading, navigiert: moved, method: "qt-accessible-press", dialoge: [],
      ungespeichertVorher: before.dirty, ungespeichertNachher: after.dirty, nativeDurationMs: read.nativeDurationMs,
      inputDispatched: false, physicalInputUsed: false, mutationStarted: true, outcomeUnknown: false };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    const attempted = read?.actionStarted === true || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    const unknown = attempted || (known && error.outcomeUnknown);
    return { ok: false, backend: "qt", verified: false, kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Navigation konnte nicht bestätigt werden.", nativeDurationMs: read?.nativeDurationMs ?? 0,
      outcomeUnknown: unknown, retryable: false, reconciliationRequired: unknown, physicalInputUsed: false,
      ...(attempted || !unknown ? { mutationStarted: attempted } : {}), resultingState: unknown ? "unknown" : "unchanged" };
  }
}
