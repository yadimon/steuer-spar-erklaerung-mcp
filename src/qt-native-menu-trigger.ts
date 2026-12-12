import { setTimeout as delay } from "node:timers/promises";
import { MenuSession, requireMenu, type MenuState } from "./qt-native-menu-session.js";
import {
  CHECKER_TREE_SUFFIX, findContainerNode, isSystemOverlay, readProcessWindowInventory,
  splitWindowScope, TIPS_TITLE, WERTE_INFO_TITLE,
} from "./qt-native-projections.js";

const checker = "Steuerprüfer";
const values = "Werte-Info Strg+F8";
export const supportedExtra = (name: string) => name === checker || name === values;

async function observe(session: MenuSession, { popupHwnd, popupCount }: MenuState) {
  const { read } = session;
  const { binding } = read.client;
  const inventory = await readProcessWindowInventory(read.client, read.budget(), read.signal);
  read.nativeDurationMs += inventory.durationMs;
  const known = [...inventory.windows, ...inventory.untitledWindows];
  // DropShadow popups and SysShadow are counted but omitted from the lists.
  // A plain private-desktop QMenu is already present in one of the lists.
  const popup = known.find(w => w.hwnd === popupHwnd);
  requireMenu((!popup || (binding.desktop && popupCount === 1 && popupHwnd !== binding.hwnd
    && popup.class === "Qt692QWindowPopupSaveBits")) && new Set(known.map(w => w.hwnd)).size === known.length
    && known.length + popupCount - Number(!!popup) === inventory.visibleWindowCount
    && known.every(w => !w.hung && !w.minimized && w.pid === binding.pid && (w === popup || !/Popup|Shadow/iu.test(w.class)))
    && inventory.untitledWindows.every(w => w === popup || isSystemOverlay(w)),
  "precondition-failed", "Das Fensterinventar passt nicht zum Menü.");
  const others = inventory.windows.filter(w => w !== popup && w.hwnd !== binding.hwnd && !isSystemOverlay(w));
  const tools = others.filter(w => w.title === WERTE_INFO_TITLE && w.w <= 900 && w.h <= 700);
  const tips = others.filter(w => w.title === TIPS_TITLE && w.w <= 850 && w.h <= 650);
  requireMenu(inventory.windows.some(w => w.hwnd === binding.hwnd) && tools.length <= 1 && tips.length <= 1
    && tools.length + tips.length === others.length, "dialog-open", "Unerwartetes Fenster beim Menüaufruf.");
  const { own } = splitWindowScope((await read.snapshot()).nodes);
  const dirty = findContainerNode(own, ".MainToolBar.tb_sichern", "Button")?.on;
  const trees = own.filter(n => n.type === "Tree" && n.aid.endsWith(CHECKER_TREE_SUFFIX));
  requireMenu(typeof dirty === "boolean" && trees.length <= 1, "stale", "Speicherzustand oder Prüferbaum ist nicht eindeutig.");
  return { dirty, checker: trees.length === 1, tool: tools[0]?.hwnd, tip: tips[0]?.hwnd, count: inventory.productWindowCount };
}

/** Only nonmodal Extras with a concrete and independently observable outcome.
 * Refuse other commands before any popup or command change. */
export async function activateExtra(session: MenuSession, before: MenuState, name: string, waitMs: number) {
  const menu = before.menus.find(item => item.rid === before.activeRid);
  requireMenu(menu?.name === "Extras" && before.foregroundReady && supportedExtra(name),
    "precondition-failed", "Das passende Extras-Menü muss geöffnet sein.");
  const { entries, after } = await session.entries(menu, false, before);
  const matches = entries.filter(item => item.name === name);
  const entry = matches[0];
  requireMenu(matches.length === 1 && entry?.on && entry.commandId, "precondition-failed",
    "Der aktive Eintrag ist nicht eindeutig an eine unterstützte Qt-Aktion gebunden.");
  const start = await observe(session, after);
  requireMenu(name === checker ? !start.checker : !start.tool, "precondition-failed", "Das Werkzeug ist bereits geöffnet.");
  requireMenu(session.read.budget() > waitMs + 100, "timeout", "Zeitbudget für Menüaktion und Rücklesung zu klein.");
  await session.trigger(menu, after, entry, start.dirty);
  const until = performance.now() + waitMs;
  const settleBy = Math.min(until, performance.now() + 500);
  for (;;) {
    const state = await session.observeClosure(settleBy);
    requireMenu(!state.popupCount, "postcondition-failed", "Menü blieb nach der Aktion offen.");
    const end = await observe(session, state);
    requireMenu(end.dirty === start.dirty && end.tip === start.tip
      && (name === checker ? end.tool === start.tool : end.checker === start.checker),
    "postcondition-failed", "Unerwartete Änderung nach der Menüaktion.");
    if (name === checker ? end.checker : !!end.tool)
      return { ok: true, ausgeloest: name, angefordert: name, method: "qt-action-trigger", fenster: end.count,
        ungespeichertVorher: start.dirty, ungespeichertNachher: end.dirty, physicalInputUsed: false,
        verified: true, mutationAttempted: true, outcomeUnknown: false };
    requireMenu(performance.now() < until, "postcondition-failed", "Das Menüwerkzeug wurde nicht bestätigt.");
    await delay(Math.min(40, session.read.budget()), undefined, { signal: session.read.signal });
  }
}
