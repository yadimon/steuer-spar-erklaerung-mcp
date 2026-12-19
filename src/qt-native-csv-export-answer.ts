import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { SSE_DIALOG_BUTTONS } from "./operation-schema-primitives.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { CSV_EXPORT_BUTTON, csvExportProbe, isCsvExportTitle, listed, settled, type Inventory } from "./qt-native-csv-export.js";
import { CSV_EXPORT_SUCCESS_TITLE } from "./qt-native-csv-export-list.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { EXPORT_FOLDER_TITLE } from "./qt-native-export-folder.js";
import { PageRead } from "./qt-native-extra-common.js";
import { activateGuideLink } from "./qt-native-guide-link.js";
import {
  isSystemOverlay, readProcessWindowInventory, TIPS_TITLE, transmissionName, WERTE_INFO_TITLE, type QtProcessWindow,
} from "./qt-native-projections.js";
import { receiptLinkDialogFingerprint } from "./qt-native-receipt-link-dialog.js";
import { receiptDirtyState } from "./qt-native-receipts.js";
import { readQtNativeSnapshot, type QtSnapshotNode } from "./qt-native-snapshot.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

const CLOSE = "Schließen";
const ARGUMENTS = new Set(["hwnd", "fingerprint", "button", "waitMs"]);
const canonical = (name: string) => SSE_DIALOG_BUTTONS.find(button => button.toLowerCase() === name.toLowerCase());


/** The single enabled Qt button the worker would choose for this answer. */
function pressTarget(dialog: QtProcessWindow, nodes: readonly QtSnapshotNode[], button: string, fingerprint: string) {
  const probe = csvExportProbe(dialog, nodes);
  if (probe?.dialog.fingerprint === fingerprint) {
    const index = probe.dialog.buttons.findIndex(entry => entry.name === button && entry.enabled);
    return index < 0 ? undefined : probe.nodes[index];
  }
  if (receiptLinkDialogFingerprint(dialog.title, [...nodes]) !== fingerprint) return undefined;
  const named = nodes.filter(node => ["Button", "Pane"].includes(node.type) && canonical(node.name) === button && node.on);
  return named.length === 1 && named[0]!.type === "Button" && named[0]!.w > 0 && named[0]!.h > 0 ? named[0] : undefined;
}

/**
 * Closes the CSV export dialog and confirms its success notice in-process
 * instead of with a cursor click. The caller's fingerprint must equal one the
 * worker forms for the live Qt tree: its two-point export descriptor or its
 * four-part dialog descriptor. The export link offers no accessible press
 * action: the dialog's own page clicks it, and the one native folder dialog
 * that must follow is the proof. That dialog is reported as seen, not as read;
 * its fingerprint comes from sse_dialog_list. Every other dialog, answer or
 * state stays with the worker; all of them decline before the press.
 */
export async function tryQtNativeCsvExportAnswer(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const { hwnd, button } = args, waitMs = args.waitMs ?? 900;
  if (profile.status !== "supported" || profile.operationAccess !== "full" || Object.keys(args).some(key => !ARGUMENTS.has(key))
    || typeof button !== "string" || ![CLOSE, "OK", CSV_EXPORT_BUTTON].includes(button) || !Number.isSafeInteger(hwnd)
    || typeof args.fingerprint !== "string" || !/^[a-f0-9]{64}$/iu.test(args.fingerprint)
    || !Number.isInteger(waitMs) || Number(waitMs) < 200 || Number(waitMs) > 10000) return undefined;
  const fingerprint = args.fingerprint.toUpperCase();
  const started = performance.now();
  const left = () => {
    const value = Math.floor(budget - (performance.now() - started));
    if (value < 1) throw new QtNativeTransportError("Zeitbudget für die Dialogantwort abgelaufen.", "native-timeout");
    return value;
  };
  let client: QtNativeClient | undefined, nativeDurationMs = 0, pressed = false, dispatched = false;
  const inventory = async () => {
    const read = await readProcessWindowInventory(client!, left(), signal);
    nativeDurationMs += read.durationMs;
    return read;
  };
  const dirty = async (modalTitle: string) => {
    const read = await receiptDirtyState(client!, client!.binding.hwnd, modalTitle, left(), signal).catch(() => undefined);
    if (read?.durationMs) nativeDurationMs += read.durationMs;
    return typeof read?.dirty === "boolean" ? read.dirty : null;
  };
  try {
    client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!({}, budget, signal);
    const { binding } = client;
    const before = await inventory();
    const dialog = before.windows.find(window => window.hwnd === hwnd);
    const exportDialog = before.windows.filter(window => isCsvExportTitle(window.title));
    if (!dialog || !settled(before, binding.pid) || !before.windows.some(window => window.hwnd === binding.hwnd)
      || dialog.hwnd === binding.hwnd || dialog.minimized || !/^Qt\d+QWindow(?:Icon)?$/u.test(dialog.class)
      || before.windows.filter(window => window.title === dialog.title).length !== 1 || exportDialog.length !== 1
      || (dialog.title === CSV_EXPORT_SUCCESS_TITLE ? button !== "OK" : dialog !== exportDialog[0] || button === "OK")
      || before.windows.some(window => window.hwnd !== binding.hwnd && window !== dialog && window !== exportDialog[0]
        && window.title !== TIPS_TITLE && window.title !== WERTE_INFO_TITLE)) return undefined;
    const snapshot = await readQtNativeSnapshot(client, { toolTitle: dialog.title, maxNodes: 1200 }, left(), signal);
    nativeDurationMs += snapshot.nativeDurationMs;
    if (snapshot.hwnd !== dialog.hwnd || !snapshot.windowEnabled || snapshot.modalBlocked || snapshot.stats.truncated
      || snapshot.activeModalHwnd !== dialog.hwnd) return undefined;
    const target = pressTarget(dialog, snapshot.nodes, button, fingerprint);
    if (!target || [dialog.title, ...snapshot.nodes.map(node => node.name)].some(transmissionName)) return undefined;
    const dirtyBefore = await dirty(dialog.title);
    if (dirtyBefore === null || left() < Number(waitMs) + 500) return undefined;
    const known = new Set(listed(before).map(window => window.hwnd));
    const windowsOf = (seen: Inventory) => seen.windows.map(window => ({ hwnd: window.hwnd, pid: window.pid, cls: window.class,
      title: window.title, x: window.x, y: window.y, w: window.w, h: window.h, minimiert: window.minimized, haengt: window.hung }));

    if (button === CSV_EXPORT_BUTTON) {
      if (!client.extensionsAvailable?.exportLink || left() < Number(waitMs) + 2500) return undefined;
      const context = await verifyQtCaseBinding(client, { hwnd: binding.hwnd }, left(), signal, profile);
      nativeDurationMs += context.nativeDurationMs;
      const page = new PageRead(client, profile, left(), signal);
      pressed = true;
      let outcome: Awaited<ReturnType<typeof activateGuideLink>>;
      try {
        outcome = await activateGuideLink(page, button, context.title, context.inputTick,
          { dialogTitle: dialog.title, expectedDialogHwnd: dialog.hwnd });
      } catch (error) {
        // A refusal before the script was handed over changed nothing; the worker may still answer.
        if (error instanceof QtNativeTransportError && !error.outcomeUnknown && !page.actionStarted) return undefined;
        // Once the page has the script, a missing or unreadable answer leaves the click unknown.
        dispatched = page.actionStarted;
        throw error;
      } finally { nativeDurationMs += page.nativeDurationMs; }
      const link = { answered: button, requestedAnswer: button, method: "qt-web-link-click", hwnd: dialog.hwnd, backend: "qt",
        physicalInputUsed: false };
      // The page proved that it clicked nothing: the dialog is unchanged.
      if (outcome.clicked !== true) {
        return { ok: false, ...link, kind: outcome.matches === 0 ? "not-found" : "precondition-failed", mutationAttempted: false,
          error: "Der Exportdialog enthält den Link nicht genau einmal sichtbar; nichts ausgelöst.", newDialogs: [],
          outcomeUnknown: false, resultingState: "unchanged", retryable: false, nativeDurationMs };
      }
      dispatched = true;
      // Same bound as the worker: the folder dialog appears within waitMs while the export dialog stays open.
      const folderBy = performance.now() + Number(waitMs);
      let seen: Inventory, fresh: QtProcessWindow[], untitled: number;
      for (;;) {
        seen = await inventory();
        fresh = seen.windows.filter(window => !known.has(window.hwnd) && !isSystemOverlay(window));
        untitled = seen.untitledWindows.filter(window => !known.has(window.hwnd) && !isSystemOverlay(window)).length;
        if (fresh.length || untitled || !seen.windows.some(window => window.hwnd === dialog.hwnd) || performance.now() >= folderBy) break;
        await delay(Math.min(50, Math.max(1, folderBy - performance.now())), undefined, { signal });
      }
      const folder = fresh[0];
      if (fresh.length !== 1 || untitled || !folder || folder.title !== EXPORT_FOLDER_TITLE || folder.class !== "#32770" || folder.pid !== binding.pid
        || folder.hung || !seen.windows.some(window => window.hwnd === dialog.hwnd)) {
        return { ok: false, ...link, kind: "postcondition-failed", mutationAttempted: true, button, newDialogs: [],
          error: "Der erwartete einzelne Ordnerdialog über dem Exportdialog ist nicht eindeutig; keine Wiederholung.",
          windows: windowsOf(seen), outcomeUnknown: true, resultingState: "unknown", retryable: false, nativeDurationMs };
      }
      const dirtyNow = await dirty(dialog.title);
      return { ok: true, ...link, mutationAttempted: true, closed: false, advancedToChildDialog: true, verified: true,
        recoveryDiscarded: false, caseHashUnchanged: null, caseBindingModeAfter: null, startedWithoutCaseFile: null,
        ungespeichertVorher: dirtyBefore, ungespeichertNachher: dirtyNow, ungespeichertEingefuehrt: dirtyNow === null ? null : !dirtyBefore && dirtyNow,
        newDialogs: [{ hwnd: folder.hwnd, pid: folder.pid, cls: folder.class, title: folder.title, kind: "native-dialog", x: folder.x, y: folder.y,
          w: folder.w, h: folder.h, minimiert: folder.minimized, buttons: [], texts: [], fingerprint: null, recoveryPrompt: false,
          requiresCaseBinding: false, updatePrompt: false, qtReadOk: false, uiaReadOk: false, uiaError: null, msaaReadOk: false,
          msaaError: null }],
        windows: windowsOf(seen), outcomeUnknown: false, resultingState: "child-dialog-open", nativeDurationMs };
    }

    pressed = true;
    const reply = await client.requestAcknowledged("accessibility_action", { toolTitle: dialog.title, expectedRootHwnd: dialog.hwnd,
      action: "press", rid: target.rid, aid: target.aid, expectedName: target.name }, left(), signal);
    nativeDurationMs += reply.durationMs;
    // A refusal before dispatch changed nothing; the worker may still answer.
    if (reply.result.ok !== true && reply.result.mutationAttempted === false && reply.result.outcomeUnknown === false) return undefined;
    if (reply.result.ok !== true) throw new QtNativeTransportError(String(reply.result.error ?? "Die Dialogantwort wurde abgelehnt."),
      String(reply.result.code ?? "native-action"), reply.result.mutationAttempted === true || reply.result.outcomeUnknown === true);
    dispatched = true;
    // Same bound as the worker: the answered window closes within waitMs.
    const deadline = performance.now() + Number(waitMs);
    let after: Inventory, closed: boolean;
    for (;;) {
      after = await inventory();
      closed = settled(after, binding.pid) && !after.windows.some(window => window.hwnd === dialog.hwnd);
      if (closed) {
        // Qt may publish a follow-up dialog only after the answered window closed.
        await delay(200, undefined, { signal });
        after = await inventory();
        break;
      }
      if (performance.now() >= deadline) break;
      await delay(Math.min(50, Math.max(1, deadline - performance.now())), undefined, { signal });
    }
    const fresh = listed(after).filter(window => !known.has(window.hwnd) && !isSystemOverlay(window));
    const remaining = after.windows.find(window => isCsvExportTitle(window.title));
    const dirtyAfter = await dirty(remaining?.title ?? "");
    const windows = windowsOf(after);
    const base = { answered: button, requestedAnswer: button, method: "qt-accessibility-press", hwnd: dialog.hwnd,
      backend: "qt", physicalInputUsed: false, mutationAttempted: true };
    if (closed && (!settled(after, binding.pid) || fresh.length)) {
      return { ok: false, ...base, kind: "dialog-unreadable", closed: true, newDialogs: [], newDialogsComplete: false,
        error: "Antwort ausgefuehrt, aber eigene Folgefenster sind nicht vollstaendig lesbar; keine Wiederholung. Zustand frisch pruefen.",
        outcomeUnknown: false, resultingState: "unknown", cleanupRequired: true, retryable: false, nativeDurationMs };
    }
    if (!closed) {
      return { ok: false, ...base, kind: "postcondition-failed", error: "Dialog blieb nach der Antwort offen; keine Wiederholung.",
        button, newDialogs: [], outcomeUnknown: true, resultingState: "unknown", retryable: false, nativeDurationMs };
    }
    return { ok: true, ...base, closed: true, advancedToChildDialog: false, verified: true, recoveryDiscarded: false,
      caseHashUnchanged: null, caseBindingModeAfter: null, startedWithoutCaseFile: null,
      ungespeichertVorher: dirtyBefore, ungespeichertNachher: dirtyAfter,
      ungespeichertEingefuehrt: dirtyAfter === null ? null : !dirtyBefore && dirtyAfter,
      newDialogs: [], windows, outcomeUnknown: false, resultingState: "dialog-closed", nativeDurationMs };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    // After an acknowledged press every failure leaves the outcome unknown.
    const attempted = dispatched || pressed && (!known || error.outcomeUnknown
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true));
    return { ok: false, backend: "qt", nativeDurationMs, kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Die native Dialogantwort konnte nicht bestätigt werden.",
      outcomeUnknown: attempted, reconciliationRequired: attempted, retryable: false, mutationAttempted: attempted,
      resultingState: attempted ? "unknown" : "unchanged", physicalInputUsed: false };
  }
}
