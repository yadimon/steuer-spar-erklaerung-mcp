import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { QtNativeTransportError } from "./qt-native-client.js";
import { PageRead } from "./qt-native-extra-common.js";
import { transmissionName } from "./qt-native-projections.js";

const id = z.number().int().positive().safe();
const rid = z.string().regex(/^42\.-?\d+\.4\.-?\d+$/u);
const name = z.string().min(1).max(16_384);
const item = z.object({ name, rid, on: z.boolean(), commandId: id.optional() });
const menu = item.extend({ barId: id, actionId: id, menuId: id, x: z.number().int() });
const snapshot = z.object({
  ok: z.literal(true), controllerBound: z.literal(true), mutationAttempted: z.literal(false), menuProtocol: z.literal(1),
  foregroundReady: z.boolean(), menus: z.array(menu).min(1).max(64), activeRid: z.string(),
  popupHwnd: z.number().int().nonnegative().safe(), popupCount: z.number().int().min(0).max(32),
  entries: z.array(item).max(599).optional(),
});
export type MenuState = z.infer<typeof snapshot>;
export type MainMenu = z.infer<typeof menu>;
export type MenuEntry = z.infer<typeof item>;

export function requireMenu(value: unknown, kind: string, message: string): asserts value {
  if (!value) throw new QtNativeTransportError(message, kind);
}

/** Repeated requests are exclusively observations. Each action needs its own
 * controller receipt and a fresh observation of the same bar and popup. */
export class MenuSession {
  private menus: MainMenu[] | undefined;
  private readonly context: Record<string, unknown>;
  cleanupRequired = false;
  constructor(readonly read: PageRead, title: string, inputTick: number) {
    const binding = read.client.binding;
    this.context = { expectedRootHwnd: binding.hwnd, expectedPid: binding.pid, expectedWindowTitle: title,
      expectedInputTick: binding.desktop ? null : inputTick };
  }

  async observe(target?: MainMenu, all = false): Promise<MenuState> {
    const { client, budget, signal } = this.read;
    const reply = await client.request("menu_state", { ...this.context, ...(this.menus && { expectedMenus: this.menus }),
      ...(target && { rid: target.rid, all }) }, budget(), signal);
    this.read.nativeDurationMs += reply.durationMs;
    const result = reply.result;
    if (!result.ok || result.outcomeUnknown === true) throw new QtNativeTransportError(String(result.error ?? "Menüzustand unbestätigt."),
      String(result.code ?? "native-contract"), result.outcomeUnknown === true);
    const parsed = snapshot.safeParse(result);
    requireMenu(parsed.success, "native-contract", "Unvollständiger nativer Menüzustand.");
    const state = parsed.data;
    const { menus, activeRid, popupCount, popupHwnd, entries } = state;
    requireMenu(new Set(menus.map(m => m.barId)).size === 1 && new Set(menus.map(m => m.rid)).size === menus.length
      && new Set(menus.map(m => m.menuId)).size === menus.length && new Set(menus.map(m => m.actionId)).size === menus.length
      && (activeRid ? popupCount > 0 && popupCount <= 2 && popupHwnd > 0
        && popupHwnd !== this.read.client.binding.hwnd && menus.some(m => m.rid === activeRid)
        : popupCount === 0 && popupHwnd === 0), "native-contract", "Menüleiste oder Popup ist nicht eindeutig gebunden.");
    requireMenu(!this.menus || JSON.stringify(menus) === JSON.stringify(this.menus), "stale", "Menüleiste wurde ersetzt.");
    if (entries) requireMenu(target?.rid === activeRid && entries.length < (all ? 400 : 600)
      && entries.every(entry => entry.rid.startsWith(`42.${popupHwnd | 0}.4.`))
      && new Set(entries.map(entry => entry.rid)).size === entries.length,
    "native-contract", "Einträge gehören nicht eindeutig zum offenen Popup.");
    this.menus ??= menus;
    return state;
  }

  async trigger(target: MainMenu, state: MenuState, entry: MenuEntry, expectedDirty: boolean) {
    await this.change("menu_trigger", target, state.popupHwnd, { entry, expectedDirty });
  }

  private async change(operation: "menu_open" | "menu_close" | "menu_trigger", target: MainMenu, hwnd: number,
    command?: { entry: MenuEntry; expectedDirty: boolean }) {
    const { client, budget, signal } = this.read;
    const reply = await client.requestAcknowledged(operation, { ...this.context, expectedMenus: this.menus,
      rid: target.rid, expectedPopupHwnd: hwnd, ...command }, budget(), signal);
    this.read.nativeDurationMs += reply.durationMs;
    const result = reply.result;
    this.read.actionStarted ||= result.mutationAttempted === true;
    if (!result.ok) throw new QtNativeTransportError(String(result.error), String(result.code), result.outcomeUnknown === true);
    const confirmed = command && item.safeParse(result.entry);
    if (confirmed && (!confirmed.success || JSON.stringify(confirmed.data) !== JSON.stringify(command!.entry)))
      throw new QtNativeTransportError("Die Aktion ist nicht an den Menüeintrag gebunden.", "native-contract", true);
    if (!reply.receiptAcknowledged || result.mutationAttempted !== true || result.controllerBound !== true
      || result.menuProtocol !== 1 || result.action !== operation || result.rid !== target.rid || result.menuId !== target.menuId)
      throw new QtNativeTransportError("Die einmalige Menüaktion ist nicht bestätigt.", "native-contract", true);
  }

  async close(target: MainMenu, before: MenuState) {
    requireMenu(before.activeRid === target.rid && before.popupHwnd > 0,
      "stale", "Kein eindeutig gebundenes Popup zum Schließen.");
    await this.change("menu_close", target, before.popupHwnd);
    return this.observeClosure(performance.now() + 500, before);
  }

  /** After trigger only a transient native shadow may delay observation.
   * An explicit close can also wait for the same popup to disappear. */
  async observeClosure(end: number, before?: MenuState) {
    do {
      try {
        const after = await this.observe();
        if (!before || !after.popupCount || performance.now() >= end || after.popupHwnd !== before.popupHwnd
          || after.activeRid !== before.activeRid) return after;
      } catch (error) {
        if (!(error instanceof QtNativeTransportError && error.kind === "menu-transition" && !error.outcomeUnknown)
          || performance.now() >= end) throw error;
      }
      await delay(Math.min(25, this.read.budget()), undefined, { signal: this.read.signal });
    } while (true);
  }

  private async opened(target: MainMenu, all: boolean) {
    const end = performance.now() + 700;
    do {
      try {
        const after = await this.observe(target, all);
        if (after.popupCount) {
          requireMenu(after.foregroundReady && after.activeRid === target.rid && after.entries?.length,
            "postcondition-failed", "Das geöffnete Menü ist nicht vollständig lesbar.");
          return { after, entries: after.entries };
        }
      } catch (error) {
        if (!(error instanceof QtNativeTransportError && error.kind === "menu-transition")) throw error;
      }
      await delay(Math.min(25, this.read.budget()), undefined, { signal: this.read.signal });
    } while (performance.now() < end);
    throw new QtNativeTransportError("Das Menü wurde nicht als geöffnet bestätigt.", "postcondition-failed");
  }

  async entries(target: MainMenu, all: boolean, existing?: MenuState) {
    requireMenu(target.on && !transmissionName(target.name), "blocked", "Dieses Hauptmenü darf nicht geöffnet werden.");
    if (existing) {
      const current = await this.opened(target, all);
      requireMenu(current.after.popupHwnd === existing.popupHwnd, "stale", "Das offene Menü wurde ersetzt.");
      return current;
    }
    requireMenu(this.read.budget() > 1250, "timeout", "Zu wenig Zeit für Öffnung, Prüfung und sicheres Schließen.");
    try { await this.change("menu_open", target, 0); }
    catch (error) {
      this.cleanupRequired = error instanceof QtNativeTransportError && error.outcomeUnknown;
      throw error;
    }
    this.cleanupRequired = true;
    let current;
    try {
      current = await this.opened(target, all);
    } catch (error) {
      // Only a positively identified popup opened by this request may be
      // closed after a failed read. Never retry a failed close or dispatch.
      const live = await this.observe();
      if (live.activeRid === target.rid) this.cleanupRequired = (await this.close(target, live)).popupCount !== 0;
      throw error;
    }
    if (all) {
      const after = await this.close(target, current.after);
      requireMenu(!after.popupCount, "postcondition-failed", "Das Menü-Popup ist nach dem Schließen noch sichtbar.");
    }
    this.cleanupRequired = false;
    return current;
  }
}
