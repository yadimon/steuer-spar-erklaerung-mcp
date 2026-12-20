import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { isSystemOverlay, readProcessWindowInventory, textSha256, TIPS_TITLE, WERTE_INFO_TITLE, type QtProcessWindow } from "./qt-native-projections.js";

type Inventory = Awaited<ReturnType<typeof readProcessWindowInventory>>;

function inspect(inventory: Inventory, client: QtNativeClient) {
  const { windows, untitledWindows, visibleWindowCount } = inventory;
  const all = [...windows, ...untitledWindows];
  if (visibleWindowCount !== all.length || new Set(all.map(w => w.hwnd)).size !== all.length
    || all.some(w => w.pid !== client.binding.pid || w.minimized || w.hung)
    || untitledWindows.some(w => !isSystemOverlay(w)) || windows.some(w => w.title.length >= 4095)) return;
  const main = windows.find(w => w.hwnd === client.binding.hwnd);
  if (!main || isSystemOverlay(main)) return;
  return { main, others: windows.filter(w => w !== main && !isSystemOverlay(w)), overlays: all.filter(isSystemOverlay).length };
}

const RECEIPT_MANAGER_TITLE = "BelegManager";

function policy(target: QtProcessWindow, profile: ProductProfile) {
  if (target.title === RECEIPT_MANAGER_TITLE) {
    // Like the worker's WM_CLOSE: the manager owns no unsaved editor state
    // that a close event could discard without its own confirmation dialog.
    const rule = profile.pageObjectsCatalog.windows.receiptManager as Record<string, unknown> | undefined;
    if (rule?.title !== target.title || rule.role !== "nonmodal-tool-window" || rule.closePolicy !== "allow-exact-nonmodal-close"
      || typeof rule.classPattern !== "string" || !new RegExp(rule.classPattern, "u").test(target.class)
      || target.w <= 0 || target.h <= 0) return;
    return { windowId: "receiptManager", windowRole: "nonmodal-tool-window" };
  }
  const tips = target.title === TIPS_TITLE;
  if (!tips && target.title !== WERTE_INFO_TITLE) return;
  if (!/^Qt\d+QWindow(?:Icon|ToolSaveBits)?$/u.test(target.class) || target.w <= 0 || target.h <= 0
    || target.w > (tips ? 850 : 900) || target.h > (tips ? 650 : 700)) return;
  const windowId = tips ? "taxTips" : "resultComparison";
  const windowRole = tips ? "nonmodal-help-window" : "nonmodal-result-window";
  const rule = profile.pageObjectsCatalog.windows[windowId] as Record<string, unknown> | undefined;
  if (rule?.title === target.title && rule.role === windowRole && rule.closePolicy === "allow-exact-nonmodal-close")
    return { windowId, windowRole };
  return undefined;
}

async function inventory(read: PageRead) {
  const result = await readProcessWindowInventory(read.client, read.budget(), read.signal);
  read.nativeDurationMs += result.durationMs;
  return result;
}

async function probe(read: PageRead, targetHwnd: number, args: Record<string, unknown>) {
  const { result, durationMs } = await read.client.request("auxiliary_state", { ...args, targetHwnd }, read.budget(), read.signal);
  read.nativeDurationMs += durationMs;
  if (!result.ok || result.controllerBound !== true || result.auxiliaryProtocol !== 1 || result.targetHwnd !== targetHwnd
    || typeof result.eligible !== "boolean" || typeof result.exists !== "boolean")
    throw new QtNativeTransportError("Die native Fensterprüfung ist unvollständig.", String(result.code ?? "native-contract"));
  return { exists: result.exists, eligible: result.eligible };
}

function dismissed(geschlossen: number, systemOverlaysIgnoriert: number, verbleibend: number): WorkerResult {
  return { ok: true, geschlossen, systemOverlaysIgnoriert, verbleibend, stehenGelassen: [], note: null };
}

/** Beside an exactly addressed other tool, only SSE's unchanged passive tips window may stay open. */
function passiveTips(window: QtProcessWindow, profile: ProductProfile) {
  return policy(window, profile)?.windowId === "taxTips";
}

async function run(read: PageRead, exact: boolean, args: Readonly<Record<string, unknown>>,
  previous?: Inventory): Promise<WorkerResult | undefined> {
  const before = previous ?? await inventory(read);
  const scope = inspect(before, read.client);
  if (!scope || (!exact && args.hwnd === undefined && before.productWindowCount !== before.visibleWindowCount)) return;
  const pair = !exact && scope.others.length === 2 && scope.others.some(w => passiveTips(w, read.profile))
    && scope.others.some(w => policy(w, read.profile)?.windowId === "resultComparison");
  const addressed = exact ? scope.others.filter(w => w.hwnd === args.hwnd)
    : pair ? scope.others.filter(w => !passiveTips(w, read.profile)) : scope.others;
  const passive = scope.others.filter(w => !addressed.includes(w));
  if (addressed.length > 1 || passive.length > 1 || passive.some(w => !passiveTips(w, read.profile))
    || (passive.length && (!addressed.length || passiveTips(addressed[0]!, read.profile)))) return;
  const target = addressed[0];
  if (!target) return exact ? undefined : dismissed(0, scope.overlays, before.visibleWindowCount);
  const rule = policy(target, read.profile);
  if (!rule || (!exact && rule.windowId === "receiptManager")
    || (exact && (args.pid !== target.pid || args.hwnd !== target.hwnd))) return;
  const { pid, hwnd, title } = target;
  const titleFingerprint = textSha256(title);
  if (exact && (typeof args.titleFingerprint === "string" ? titleFingerprint !== args.titleFingerprint.toUpperCase() : title !== args.expectedTitle))
    throw new QtNativeTransportError("Der Titel des Nebenfensters hat sich geändert.", "precondition-failed");
  const binding = { pid, title, mainHwnd: scope.main.hwnd, windows: before.windows, untitledWindows: before.untitledWindows };
  const state = await probe(read, hwnd, binding);
  if (!state.exists) throw new QtNativeTransportError("Das Nebenfenster wurde bereits geschlossen.", "stale");
  if (!state.eligible) throw new QtNativeTransportError("Besitz, Modalität oder Fensterbestand ist nicht mehr bestätigt.", "precondition-failed");
  const waitMs = exact ? Number(args.waitMs ?? 800) : 750;
  if (read.budget() <= (pair ? 1700 : 400)) throw new QtNativeTransportError("Zu wenig Zeit für die Schließprüfung.", "timeout");
  const receipt = await read.change("auxiliary_close", { ...binding, targetHwnd: hwnd });
  if (receipt.targetHwnd !== hwnd || receipt.accepted !== true || receipt.auxiliaryProtocol !== 1 || receipt.eligible !== true)
    throw new QtNativeTransportError("Das Schließen wurde nicht eindeutig quittiert.", "native-contract", true);
  // QWidget::close may merely hide a window. Only destruction of the original
  // handle and a complete, unchanged peer inventory satisfy window_close.
  const deadline = performance.now() + waitMs;
  while ((await probe(read, hwnd, { probeOnly: true })).exists) {
    if (performance.now() >= deadline) throw new QtNativeTransportError("Das Nebenfenster besteht noch.", "postcondition-failed", true);
    await delay(Math.min(25, read.budget()), undefined, { signal: read.signal });
  }
  const after = await inventory(read);
  const end = inspect(after, read.client);
  const peers = (value: Inventory) => [...value.windows.map(w => [w.hwnd, w.class, w.title] as const),
    ...value.untitledWindows.map(w => [w.hwnd, w.class, ""] as const)].filter(([id]) => id !== hwnd);
  if (!end || end.others.length !== passive.length || after.visibleWindowCount !== before.visibleWindowCount - 1
    || JSON.stringify(peers(before)) !== JSON.stringify(peers(after)))
    throw new QtNativeTransportError("Weitere Fenster haben sich beim Schließen geändert.", "postcondition-failed", true);
  if (pair) {
    // Rebind the remaining tips against the verified peer set. Never hand a partially executed dismiss to the worker.
    const second = await run(read, false, args, after);
    if (second?.geschlossen !== 1)
      throw new QtNativeTransportError("Zweites Nebenfenster nicht bestätigt.", "postcondition-failed", true);
    return { ...second, geschlossen: 2 };
  }
  return exact ? { ok: true, pid, hwnd, titleFingerprint, ...rule, closed: true, onlyTargetRemoved: true, verified: true }
    : dismissed(1, scope.overlays, after.visibleWindowCount);
}

/** Only the comparison and tips can be dismissed together. */
export async function tryQtNativeAuxiliary(
  operation: "window_close" | "dismiss", args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies,
  timeoutMs: number, signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const start = performance.now(), exact = operation === "window_close";
  if (exact && ![TIPS_TITLE, WERTE_INFO_TITLE, RECEIPT_MANAGER_TITLE].some(title => typeof args.titleFingerprint === "string"
    ? textSha256(title) === args.titleFingerprint.toUpperCase() : args.expectedTitle === title)) return;
  let read: PageRead | undefined;
  try {
    // window_close addresses the auxiliary, never use its HWND to bind a main window.
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(exact ? {} : args, timeoutMs, signal);
    if (exact ? args.pid !== client.binding.pid : args.hwnd !== undefined && args.hwnd !== client.binding.hwnd) return;
    read = new PageRead(client, profile, timeoutMs - (performance.now() - start), signal);
    const result = await run(read, exact, args);
    if (result) return { ...result, backend: "qt", nativeDurationMs: read.nativeDurationMs, physicalInputUsed: false };
    return undefined;
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    if (!read && known && !signal?.aborted && !error.outcomeUnknown && ["ambiguous", "no-window"].includes(error.kind)) return;
    const attempted = read?.actionStarted || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    const unknown = attempted || (known && error.outcomeUnknown);
    return { ok: false, backend: "qt", nativeDurationMs: read?.nativeDurationMs ?? 0, retryable: false,
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Schließen des Nebenfensters nicht bestätigt.",
      outcomeUnknown: unknown, resultingState: unknown ? "unknown" : "unchanged", reconciliationRequired: unknown,
      ...(attempted || !unknown ? { mutationStarted: attempted, mutationAttempted: attempted } : {}) };
  }
}
