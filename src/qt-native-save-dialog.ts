import { existsSync, statSync } from "node:fs";
import { win32 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { isProfileCaseFileName, readCaseFileInfo } from "./case-file.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { settled } from "./qt-native-csv-export.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { MenuSession, requireMenu, type MainMenu } from "./qt-native-menu-session.js";
import { observe } from "./qt-native-navigation-buttons.js";
import { readProcessWindowInventory, TIPS_TITLE, type QtProcessWindow } from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

export const SAVE_AS_LABEL = "Speichern unter... Strg+Alt+S";
// The bridge's own bound for a path it may enter: absolute, drive-rooted, without wildcards or controls.
export const ENTERABLE = /^[A-Za-z]:\\[^"*?<>|%\u0000-\u001f]{1,1020}$/u;
export const DIALOG_WAIT_MS = 5000;
/** "<kind of case> speichern": the native dialog the product opens for Save As. */
export const isSaveAsDialog = (window: QtProcessWindow) => window.class === "#32770" && /^.{1,54} speichern$/u.test(window.title);
export const isFolder = (path: string) => {
  try { return statSync(path).isDirectory(); }
  catch { return false; }
};

type Args = Readonly<Record<string, unknown>>;
type Inventory = Awaited<ReturnType<typeof readProcessWindowInventory>>;
const supported = (profile: ProductProfile) => profile.status === "supported" && profile.operationAccess === "full";

/**
 * Datei > Speichern unter through the bound menu command. `triggering` runs
 * right before the command is posted; from then on only the returned native
 * dialog is a known state. The posted command runs the dialog's own modal
 * loop, so only the window inventory can be read while it is open.
 */
export async function openSaveAsDialog(session: MenuSession, menu: MainMenu, dirty: boolean, pid: number,
  inventory: () => Promise<Inventory>, signal: AbortSignal | undefined, triggering: () => void): Promise<QtProcessWindow> {
  const { after, entries } = await session.entries(menu, false);
  session.cleanupRequired = true;
  const matches = entries.filter(entry => entry.name === SAVE_AS_LABEL);
  if (matches.length !== 1 || !matches[0]!.on || !matches[0]!.commandId) {
    const closed = await session.close(menu, after);
    session.cleanupRequired = closed.popupCount !== 0;
    requireMenu(matches.length, "not-found", `Menueeintrag '${SAVE_AS_LABEL}' nicht gefunden.`);
    requireMenu(matches.length === 1, "ambiguous", "Der Eintrag Speichern unter ist nicht eindeutig. Nichts ausgelöst.");
    requireMenu(false, "precondition-failed", "Der Eintrag Speichern unter ist nicht eindeutig identifiziert und aktiv.");
  }
  triggering();
  await session.trigger(menu, after, matches[0]!, dirty);
  const opened = performance.now() + DIALOG_WAIT_MS;
  let dialog: QtProcessWindow | undefined, popupClosed = false;
  for (;;) {
    const windows = await inventory();
    const listed = [...windows.windows, ...windows.untitledWindows];
    popupClosed = listed.length === windows.visibleWindowCount && listed.every(entry => !/Popup|Shadow/iu.test(entry.class));
    const dialogs = windows.windows.filter(isSaveAsDialog);
    requireMenu(dialogs.length <= 1, "ambiguous", "Mehrere Speichern-unter-Dialoge gefunden; nichts bedient.");
    if (popupClosed && dialogs[0]?.pid === pid && !dialogs[0].minimized) { dialog = dialogs[0]; break; }
    if (performance.now() >= opened) break;
    await delay(Math.min(40, Math.max(1, opened - performance.now())), undefined, { signal });
  }
  session.cleanupRequired = !popupClosed;
  if (!dialog) throw new QtNativeTransportError("Nach dem Menüweg wurde kein Speichern-unter-Dialog bestätigt.", "dialog-not-found", true);
  return dialog;
}

const OPENER = new Set(["name", "hwnd", "__caseCreateSaveDialog"]);

/**
 * The private step of the case wizard: opens the save dialog of a case that
 * has no file yet, without a cursor click. The wizard page, the single case
 * window and the menu are bound before the menu opens; anything else stays
 * with the worker. Once the command is posted the outcome is final.
 */
export async function tryQtNativeCaseSaveDialog(
  args: Args, dependencies: QtNativeExecutorDependencies, budget: number, signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const bound = args.__caseCreateSaveDialog as Record<string, unknown> | null | undefined;
  if (!bound || typeof bound !== "object" || bound.kind !== "case-create" || typeof bound.expectedPage !== "string"
    || typeof bound.expectedDialogTitle !== "string" || args.name !== SAVE_AS_LABEL || !Number.isSafeInteger(args.hwnd)
    || Object.keys(args).some(key => !OPENER.has(key)) || !supported(profile)) return undefined;
  const started = performance.now();
  let read: PageRead | undefined, session: MenuSession | undefined, triggered = false, nativeDurationMs = 0;
  const total = () => nativeDurationMs + (read?.nativeDurationMs ?? 0);
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!({ hwnd: args.hwnd }, budget, signal);
    if (!client.extensionsAvailable?.saveAs) return undefined;
    const page = read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const context = await verifyQtCaseBinding(client, { hwnd: args.hwnd }, page.budget(), signal, profile);
    nativeDurationMs += context.nativeDurationMs;
    const inventory = async () => {
      const windows = await readProcessWindowInventory(client, page.budget(), signal);
      nativeDurationMs += windows.durationMs;
      return windows;
    };
    const { binding } = client;
    const before = await observe(page, context.title);
    const windows = await inventory();
    if (before.heading !== bound.expectedPage || !settled(windows, binding.pid)
      || windows.windows.some(window => window.hwnd !== binding.hwnd && window.title !== TIPS_TITLE)) return undefined;
    session = new MenuSession(page, context.title, context.inputTick);
    const observed = await session.observe();
    const menus = observed.menus.filter(menu => menu.name === "Datei");
    // Decline while nothing is open: menu, command and the wait for the dialog share one budget.
    if (!observed.foregroundReady || observed.popupCount || menus.length !== 1 || !menus[0]!.on
      || page.budget() <= DIALOG_WAIT_MS + 2500) return undefined;
    const dialog = await openSaveAsDialog(session, menus[0]!, before.dirty, binding.pid, inventory, signal, () => { triggered = true; });
    if (dialog.title !== bound.expectedDialogTitle)
      throw new QtNativeTransportError("Der geöffnete Speicherdialog trägt nicht den erwarteten Titel.", "postcondition-failed", true);
    return { ok: true, backend: "qt", ausgeloest: SAVE_AS_LABEL, angefordert: SAVE_AS_LABEL, method: "qt-action-trigger",
      saveDialogOpened: true, dialogTitle: dialog.title, dialogHwnd: dialog.hwnd, cleanupRequired: false,
      physicalInputUsed: false, nativeDurationMs: total() };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    const dispatched = triggered || read?.actionStarted === true || session?.cleanupRequired === true
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    // Neither menu nor command was dispatched and the refusal is certain: the worker may still open the dialog.
    if (!dispatched && known && !error.outcomeUnknown && !signal?.aborted) return undefined;
    const unknown = triggered || session?.cleanupRequired === true || !known || error.outcomeUnknown;
    return { ok: false, backend: "qt", physicalInputUsed: false, nativeDurationMs: total(),
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Der Speicherdialog der Fallanlage konnte nativ nicht bestätigt werden.",
      outcomeUnknown: unknown, reconciliationRequired: unknown, retryable: false, mutationStarted: dispatched,
      ...(session?.cleanupRequired && { cleanupRequired: true }), resultingState: unknown ? "unknown" : "unchanged" };
  }
}

const SELECT = new Set(["expectedDialogTitle", "expectedPath", "waitMs"]);

/**
 * Saves a case that has no file yet through its open save dialog: the bridge
 * enters the exact new path into the dialog's own editor and posts its Save
 * command. As for the worker, the dialog must disappear and the new file must
 * read identically twice within `waitMs`. Only a new case file of the profile
 * in an existing folder is entered; every other dialog, path or window state
 * stays with the worker before anything is entered.
 */
export async function tryQtNativeSaveNewDialog(
  args: Args, dependencies: QtNativeExecutorDependencies, budget: number, signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const title = args.expectedDialogTitle, waitMs = args.waitMs ?? 1800;
  if (!supported(profile) || Object.keys(args).some(key => !SELECT.has(key)) || typeof title !== "string"
    || !/^.{1,54} speichern$/u.test(title) || typeof args.expectedPath !== "string"
    || !Number.isInteger(waitMs) || Number(waitMs) < 200 || Number(waitMs) > 30000) return undefined;
  const path = win32.resolve(args.expectedPath);
  if (!ENTERABLE.test(path) || !isProfileCaseFileName(path, profile, false) || existsSync(path) || !isFolder(win32.dirname(path))) return undefined;
  const started = performance.now();
  const left = () => {
    const value = Math.floor(budget - (performance.now() - started));
    if (value < 1) throw new QtNativeTransportError("Zeitbudget für den Speicherdialog abgelaufen.", "native-timeout");
    return value;
  };
  let client: QtNativeClient | undefined, nativeDurationMs = 0, entered = false, dispatched = false;
  const inventory = async () => {
    const read = await readProcessWindowInventory(client!, left(), signal);
    nativeDurationMs += read.durationMs;
    return read;
  };
  try {
    client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!({}, budget, signal);
    if (!client.extensionsAvailable?.saveAs) return undefined;
    const { binding } = client;
    const before = await inventory();
    const main = before.windows.find(window => window.hwnd === binding.hwnd);
    const dialogs = before.windows.filter(window => window.title === title);
    const dialog = dialogs[0];
    if (!main || main.minimized || !dialog || dialogs.length !== 1 || !isSaveAsDialog(dialog) || dialog.minimized
      || !settled(before, binding.pid) || before.windows.some(window => ![main, dialog].includes(window) && window.title !== TIPS_TITLE)
      || left() < Number(waitMs) + 500) return undefined;

    entered = true;
    const reply = await client.requestAcknowledged("file_dialog_open", { expectedTitle: title, expectedOwnerTitle: main.title,
      expectedOwnerHwnd: main.hwnd, saveAs: true, path }, left(), signal);
    nativeDurationMs += reply.durationMs;
    const { result } = reply;
    // A refusal before entering anything changed nothing; the worker may still save.
    if (result.ok !== true && result.mutationAttempted === false && result.outcomeUnknown === false) return undefined;
    if (result.ok !== true) throw new QtNativeTransportError(String(result.error ?? "Der Speicherdialog wurde nicht bedient."),
      String(result.code ?? "native-action"), result.mutationAttempted === true || result.outcomeUnknown === true);
    dispatched = true;
    if (result.dialogHwnd !== dialog.hwnd || result.pathShown !== true || result.openPosted !== true)
      throw new QtNativeTransportError("Die Quittung bestätigt Zielpfad und Speichern nicht.", "native-contract", true);
    const deadline = performance.now() + Number(waitMs);
    let previous: string | undefined, open = true;
    for (;;) {
      const after = await inventory();
      open = after.windows.some(window => window.hwnd === dialog.hwnd);
      // A further dialog, such as an overwrite question from a race, is never confirmed here.
      const quiet = !open && after.windows.every(window => window.hwnd === binding.hwnd || window.title === TIPS_TITLE);
      const file = quiet && existsSync(path)
        ? await readCaseFileInfo(path, profile, { ...(signal ? { signal } : {}), timeoutMs: left() }).catch(() => undefined) : undefined;
      const sample = file && file.size > 0 ? `${file.size}:${file.mtimeUtc}:${file.sha256}` : undefined;
      if (file && sample && sample === previous) {
        return { ok: true, selected: path, sha256: file.sha256, dialogTitle: title, mode: "save-new", dialogClosed: true,
          verified: true, method: "qt-file-dialog", backend: "qt", physicalInputUsed: false, nativeDurationMs };
      }
      previous = sample;
      if (performance.now() >= deadline) break;
      await delay(Math.min(100, Math.max(1, deadline - performance.now())), undefined, { signal });
    }
    return { ok: false, backend: "qt", kind: "postcondition-failed", physicalInputUsed: false, nativeDurationMs,
      error: open ? "Speicherdialog ist nach der Aktion noch vorhanden; keine Wiederholung."
        : "Speicherdialog wurde geschlossen, aber die Zieldatei ist nicht stabil lesbar.", dialogTitle: title,
      expectedPath: path, mutationAttempted: true, outcomeUnknown: true, resultingState: "unknown", retryable: false };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    const attempted = dispatched || entered && (!known || error.outcomeUnknown
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true));
    return { ok: false, backend: "qt", nativeDurationMs, kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Der Speicherdialog konnte nativ nicht bestätigt werden.",
      outcomeUnknown: attempted, reconciliationRequired: attempted, retryable: false, mutationAttempted: attempted,
      resultingState: attempted ? "unknown" : "unchanged", physicalInputUsed: false };
  }
}
