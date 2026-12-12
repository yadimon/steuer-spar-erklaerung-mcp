import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { comparableForm, destructiveAction } from "./qt-native-action-policy.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { activateExtra, supportedExtra } from "./qt-native-menu-trigger.js";
import { MenuSession, requireMenu, type MenuEntry, type MenuState } from "./qt-native-menu-session.js";
import { psEquals, transmissionName } from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

const menuLabel = (text: string) =>
  comparableForm(text.replace(/\s+(?:(?:Strg|Ctrl|Alt|Umschalt|Shift)\+)+(?:F?\d+|[A-Z])$/iu, ""));

function entry({ name, on }: MenuEntry) {
  return { name, aktiv: on, gesperrt: transmissionName(name), destruktiv: destructiveAction(name) };
}

async function close(session: MenuSession, before: MenuState, name: string) {
  const menu = before.menus.find(item => item.rid === before.activeRid && (!name || menuLabel(item.name) === menuLabel(name)));
  const after = menu ? await session.close(menu, before) : await session.observe();
  const verified = after.popupCount === 0;
  return { ok: verified, verified, collapsed: menu ? [menu.name] : [],
    popupCountBefore: before.popupCount, popupCountAfter: after.popupCount,
    warning: verified ? null : "Menue-Popup ist noch sichtbar; keine Tasten gesendet.",
    ...(!verified && { kind: "postcondition-failed",
      error: "Menue-Popup ist nach dem Collapse noch sichtbar; keine Tasten gesendet." }) };
}

async function open(session: MenuSession, before: MenuState, name: string) {
  const matches = before.menus.filter(menu => psEquals(menu.name, name));
  requireMenu(matches.length === 1, matches.length ? "ambiguous" : "not-found", "Hauptmenü nicht eindeutig gefunden.");
  const menu = matches[0]!;
  requireMenu(!before.activeRid || before.activeRid === menu.rid, "precondition-failed", "Zuerst das andere Menü schließen.");
  const { after, entries } = await session.entries(menu, false, before.activeRid ? before : undefined);
  const eintraege = entries.map(item => ({ ...entry(item), hwnd: after.popupHwnd, rid: item.rid }));
  return { ok: true, menue: name, anzahl: eintraege.length, eintraege,
    hinweis: session.read.client.binding.desktop ? "Menü auf dem privaten Desktop gelesen. Mit sse_menu_close schließen."
      : "Mit sse_menu_click name=\"<Eintrag>\" ausloesen. Zum sicheren Schliessen sse_menu_close verwenden." };
}

async function tree(session: MenuSession, before: MenuState) {
  requireMenu(!before.popupCount, "precondition-failed", "Ein Menü ist bereits offen. Zuerst sse_menu_close aufrufen.");
  const menus = [...before.menus].sort((a, b) => a.x - b.x);
  requireMenu(menus.every(menu => menu.on || transmissionName(menu.name)),
    "pattern-failed", "Die Menüleiste enthält ein nicht aufklappbares Hauptmenü.");
  const baum = [];
  for (const menu of menus) {
    const gesperrt = transmissionName(menu.name);
    const eintraege = gesperrt ? [] : (await session.entries(menu, true)).entries.map(entry);
    baum.push({ name: menu.name, gesperrt, anzahl: eintraege.length, eintraege });
  }
  return { ok: true, anzahl: baum.length, menues: menus.map(menu => menu.name), baum,
    hinweis: session.read.client.binding.desktop ? "Menüs gelesen und geschlossen. Gesperrte und destruktive Einträge sind markiert."
      : "Eintraege mit sse_menu name=\"<Menue>\" oeffnen und mit sse_menu_click ausloesen; gesperrte und destruktive sind markiert." };
}

/** The passive menu bar uses executeQtNativeMenu. No Qt popup action takes
 * foreground, sends input, or permits a worker replay after dispatch. */
export async function tryQtNativeMenu(
  operation: "menu" | "menu_close" | "menu_click", args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies,
  budget: number, signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const name = typeof args.name === "string" ? args.name : "";
  const started = performance.now();
  let read: PageRead | undefined, session: MenuSession | undefined;
  try {
    if (operation === "menu_click" && !supportedExtra(name)) return;
    if (operation === "menu") {
      if (!name && args.alle !== true) return;
      requireMenu(!name || !args.alle, "bad-args", "alle=true und name sind nicht kombinierbar.");
      requireMenu(!transmissionName(name), "blocked", "Menüs zur Übermittlung bleiben gesperrt.");
    }
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    if (operation === "menu_click" && !client.extensionsAvailable?.menuTrigger) return;
    read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const context = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
    read.nativeDurationMs += context.nativeDurationMs;
    session = new MenuSession(read, context.title, context.inputTick);
    let before: MenuState;
    try { before = await session.observe(); }
    catch (error) {
      if (error instanceof QtNativeTransportError && !error.outcomeUnknown
        && (error.kind === "menu-unsupported" || error.kind === "UNSUPPORTED_OPERATION")) return;
      throw error;
    }
    // The existing worker owns the foreground lease for interactive
    // background windows. The native path never activates a window.
    if (!before.foregroundReady && (operation === "menu" || before.popupCount > 0)) return;
    const result = operation === "menu_click" ? await activateExtra(session, before, name, Number(args.waitMs ?? 1500))
      : operation === "menu_close" ? await close(session, before, name)
      : args.alle === true ? await tree(session, before) : await open(session, before, name);
    return { ...result, backend: "qt", nativeDurationMs: read.nativeDurationMs };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    const attempted = read?.actionStarted === true
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    const unknown = attempted || (known && error.outcomeUnknown);
    return { ok: false, backend: "qt", nativeDurationMs: read?.nativeDurationMs ?? 0,
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Die native Menüaktion konnte nicht bestätigt werden.",
      outcomeUnknown: unknown, reconciliationRequired: unknown, retryable: false,
      ...((session?.cleanupRequired || (operation === "menu_click" && unknown)) && { cleanupRequired: true }),
      ...(attempted || !unknown ? { mutationStarted: attempted, mutationAttempted: attempted } : {}),
      resultingState: unknown ? "unknown" : "unchanged" };
  }
}
