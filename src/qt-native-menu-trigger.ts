import { setTimeout as delay } from "node:timers/promises";
import { QtNativeTransportError } from "./qt-native-client.js";
import { MenuSession, requireMenu, type MenuState } from "./qt-native-menu-session.js";
import { receiptDirtyState } from "./qt-native-receipts.js";
import {
  CHECKER_TREE_SUFFIX, findContainerNode, isSystemOverlay, readProcessWindowInventory,
  splitWindowScope, TIPS_TITLE, WERTE_INFO_TITLE,
} from "./qt-native-projections.js";

const checker = "Steuerprüfer";
const values = "Werte-Info Strg+F8";
const receipts = "BelegManager";
const retryKinds = new Set(["GUI_QUEUE_TIMEOUT", "GUI_PREPARATION_CANCELLED", "precondition-failed", "dialog-open"]);
export const supportedExtra = (name: string) => name === checker || name === values || name === receipts;

async function observe(session: MenuSession, { popupHwnd, popupCount }: Pick<MenuState, "popupHwnd" | "popupCount">) {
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
  const managers = others.filter(w => w.title === receipts && /^Qt\d+QWindow$/u.test(w.class) && w.w > 0 && w.h > 0);
  requireMenu(inventory.windows.some(w => w.hwnd === binding.hwnd) && tools.length <= 1 && tips.length <= 1
    && managers.length <= 1 && tools.length + tips.length + managers.length === others.length,
  "dialog-open", "Unerwartetes Fenster beim Menüaufruf.");
  const counts = { tool: tools[0]?.hwnd, tip: tips[0]?.hwnd, manager: managers[0]?.hwnd, count: inventory.productWindowCount };
  if (managers.length) {
    // SSE runs the receipt manager as the application-modal window. Only the
    // dirty button stays readable on the main window; nothing else can change
    // there while the manager holds the modal loop.
    const state = await receiptDirtyState(read.client, binding.hwnd, receipts, read.budget(), read.signal);
    if (state.error) throw new QtNativeTransportError(String(state.error.error), String(state.error.kind));
    read.nativeDurationMs += state.durationMs;
    return { dirty: state.dirty, checker: undefined, ...counts };
  }
  const { own } = splitWindowScope((await read.snapshot()).nodes);
  const dirty = findContainerNode(own, ".MainToolBar.tb_sichern", "Button")?.on;
  const trees = own.filter(n => n.type === "Tree" && n.aid.endsWith(CHECKER_TREE_SUFFIX));
  requireMenu(typeof dirty === "boolean" && trees.length <= 1, "stale", "Speicherzustand oder Prüferbaum ist nicht eindeutig.");
  return { dirty, checker: trees.length === 1, ...counts };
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
  const opened = (state: Awaited<ReturnType<typeof observe>>) =>
    name === checker ? state.checker : name === receipts ? !!state.manager : !!state.tool;
  requireMenu(!opened(start), "precondition-failed", "Das Werkzeug ist bereits geöffnet.");
  requireMenu(session.read.budget() > waitMs + 100, "timeout", "Zeitbudget für Menüaktion und Rücklesung zu klein.");
  await session.trigger(menu, after, entry, start.dirty);
  const until = performance.now() + waitMs;
  const settleBy = Math.min(until, performance.now() + 500);
  for (;;) {
    let end: Awaited<ReturnType<typeof observe>>;
    try {
      if (name === receipts) {
        // The manager takes activation from the main window, so the menu
        // context no longer binds. A closed popup leaves no popup or shadow
        // window in the complete inventory that observe() requires.
        end = await observe(session, { popupHwnd: 0, popupCount: 0 });
      } else {
        const state = await session.observeClosure(settleBy);
        requireMenu(!state.popupCount, "postcondition-failed", "Menü blieb nach der Aktion offen.");
        end = await observe(session, state);
      }
    } catch (error) {
      // The posted receipt-manager command can occupy the GUI thread while it
      // builds the window, and the closing popup can leave a transient shadow.
      // Both reads were refused before any change.
      if (name !== receipts || !(error instanceof QtNativeTransportError) || error.outcomeUnknown
        || !retryKinds.has(error.kind) || performance.now() >= until) throw error;
      await delay(Math.min(40, session.read.budget()), undefined, { signal: session.read.signal });
      continue;
    }
    requireMenu(end.dirty === start.dirty && end.tip === start.tip
      && (name === checker || name === receipts || end.checker === start.checker)
      && (name === values || end.tool === start.tool)
      && (name === receipts || end.manager === start.manager),
    "postcondition-failed", "Unerwartete Änderung nach der Menüaktion.");
    if (opened(end))
      return { ok: true, ausgeloest: name, angefordert: name, method: "qt-action-trigger", fenster: end.count,
        ungespeichertVorher: start.dirty, ungespeichertNachher: end.dirty, physicalInputUsed: false,
        verified: true, mutationAttempted: true, outcomeUnknown: false };
    requireMenu(performance.now() < until, "postcondition-failed", "Das Menüwerkzeug wurde nicht bestätigt.");
    await delay(Math.min(40, session.read.budget()), undefined, { signal: session.read.signal });
  }
}
