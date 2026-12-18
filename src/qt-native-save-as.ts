import { existsSync, statSync } from "node:fs";
import { win32 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { isProfileCaseFileName, readCaseFileInfo, type CaseFileInfo } from "./case-file.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { MenuSession, requireMenu } from "./qt-native-menu-session.js";
import {
  findContainerNode, isSystemOverlay, readProcessWindowInventory, splitWindowScope, TIPS_TITLE, type QtProcessWindow,
} from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

export const SAVE_AS_LABEL = "Speichern unter... Strg+Alt+S";
const ARGUMENTS = new Set(["expectedSourcePath", "expectedSourceHash", "targetPath", "hwnd", "waitMs"]);
// The bridge's own bound for a path it may enter: absolute, drive-rooted, without wildcards or controls.
const ENTERABLE = /^[A-Za-z]:\\[^"*?<>|%\u0000-\u001f]{1,1020}$/u;
const DIALOG_WAIT_MS = 5000;
/** "<kind of case> speichern": the native dialog the product opens for Save As. */
export const isSaveAsDialog = (window: QtProcessWindow) => window.class === "#32770" && /^.{1,54} speichern$/u.test(window.title);

const folder = (path: string) => {
  try { return statSync(path).isDirectory(); }
  catch { return false; }
};
const missingTransfer = (file: CaseFileInfo) => ["", "-", "0"].includes(String(file.header.ElsterTransferTime ?? "\0").trim());

// The worker's proof that the saved copy is the same case: the writer version may differ, the identity may not.
function sameCase(before: CaseFileInfo, after: CaseFileInfo) {
  const header = (file: CaseFileInfo, key: string) => (file.header as Record<string, unknown>)[key];
  return before.transmitted === after.transmitted && !!String(header(before, "FileType") ?? "").trim()
    && !!String(header(before, "VJahr") ?? "").trim()
    && ["FileType", "VJahr", "Steuernummer", "MitElsterVersendetText"].every(key => key in before.header && key in after.header
      && typeof header(before, key) === typeof header(after, key) && header(before, key) === header(after, key))
    && (before.transmitted ? !missingTransfer(before) && before.header.ElsterTransferTime === after.header.ElsterTransferTime
      : missingTransfer(before) && missingTransfer(after));
}

/**
 * Datei > Speichern unter without physical input: the bridge posts the bound
 * menu command, enters the exact target path into the native dialog and posts
 * its Save command. Arguments or states the worker would refuse, and anything
 * this path does not profile, are left to the worker before the menu opens.
 * After that every outcome is final; a save is never repeated.
 */
export async function tryQtNativeSaveAs(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const { expectedSourcePath: source, expectedSourceHash: hash, targetPath: target } = args;
  const waitMs = args.waitMs ?? 2500;
  if (profile.status !== "supported" || profile.operationAccess !== "full" || Object.keys(args).some(key => !ARGUMENTS.has(key))
    || typeof source !== "string" || typeof hash !== "string" || typeof target !== "string"
    || !Number.isInteger(waitMs) || Number(waitMs) < 800 || Number(waitMs) > 30000) return undefined;
  const sourcePath = win32.resolve(source), targetPath = win32.resolve(target);
  if (!ENTERABLE.test(targetPath) || !isProfileCaseFileName(sourcePath, profile, false) || !isProfileCaseFileName(targetPath, profile, false)
    || win32.extname(sourcePath).toLowerCase() !== win32.extname(targetPath).toLowerCase()
    || existsSync(targetPath) || !folder(win32.dirname(targetPath))) return undefined;
  const started = performance.now();
  let read: PageRead | undefined, session: MenuSession | undefined;
  // What the program shows after each step; "cancelled" means its dialog was provably dismissed again.
  let stage: "idle" | "triggered" | "dialog" | "saved" | "cancelled" = "idle";
  let nativeDurationMs = 0;
  const total = () => nativeDurationMs + (read?.nativeDurationMs ?? 0);
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    if (!client.extensionsAvailable?.saveAs) return undefined;
    const page = read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const disk = (path: string) => readCaseFileInfo(path, profile, { ...(signal ? { signal } : {}), timeoutMs: page.budget() });
    const before = await disk(sourcePath).catch(() => undefined);
    if (!before || before.sha256 !== hash.toUpperCase()) return undefined;
    const bound = async (file: CaseFileInfo) => {
      const context = await verifyQtCaseBinding(client, { ...(args.hwnd !== undefined && { hwnd: args.hwnd }),
        expectedCasePath: file.path, expectedCaseHash: file.sha256 }, page.budget(), signal, profile);
      nativeDurationMs += context.nativeDurationMs;
      return context;
    };
    const inventory = async () => {
      const windows = await readProcessWindowInventory(client, page.budget(), signal);
      nativeDurationMs += windows.durationMs;
      return windows;
    };
    const context = await bound(before);
    if (!context.currentCase) return undefined;
    const { binding } = client;
    const windowsBefore = await inventory();
    const main = windowsBefore.windows.find(window => window.hwnd === binding.hwnd);
    if (!main || main.minimized || main.title !== context.title
      || windowsBefore.windows.some(window => window.pid !== binding.pid || window.hung
        || (window !== main && window.title !== TIPS_TITLE))
      || windowsBefore.untitledWindows.some(window => !isSystemOverlay(window))) return undefined;
    session = new MenuSession(page, context.title, context.inputTick);
    let observed;
    try { observed = await session.observe(); }
    catch (error) {
      if (error instanceof QtNativeTransportError && !error.outcomeUnknown
        && (error.kind === "menu-unsupported" || error.kind === "UNSUPPORTED_OPERATION")) return undefined;
      throw error;
    }
    const menus = observed.menus.filter(menu => menu.name === "Datei");
    if (!observed.foregroundReady || observed.popupCount || menus.length !== 1 || !menus[0]!.on) return undefined;
    const dirty = findContainerNode(splitWindowScope((await page.snapshot()).nodes).own, ".MainToolBar.tb_sichern", "Button")?.on;
    // Decline while nothing is open: menu, dialog, save and the read-back share one budget.
    if (typeof dirty !== "boolean" || page.budget() <= DIALOG_WAIT_MS + Number(waitMs) + 2500) return undefined;
    const menu = menus[0]!;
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
    stage = "triggered";
    await session.trigger(menu, after, matches[0]!, dirty);
    // The posted command runs the native dialog's own modal loop; only the window inventory can be read meanwhile.
    const opened = performance.now() + DIALOG_WAIT_MS;
    let dialog: QtProcessWindow | undefined, popupClosed = false;
    for (;;) {
      const windows = await inventory();
      const listed = [...windows.windows, ...windows.untitledWindows];
      popupClosed = listed.length === windows.visibleWindowCount && listed.every(entry => !/Popup|Shadow/iu.test(entry.class));
      const dialogs = windows.windows.filter(isSaveAsDialog);
      requireMenu(dialogs.length <= 1, "ambiguous", "Mehrere Speichern-unter-Dialoge gefunden; nichts bedient.");
      if (popupClosed && dialogs[0]?.pid === binding.pid && !dialogs[0].minimized) { dialog = dialogs[0]; break; }
      if (performance.now() >= opened) break;
      await delay(Math.min(40, Math.max(1, opened - performance.now())), undefined, { signal });
    }
    session.cleanupRequired = !popupClosed;
    if (!dialog) throw new QtNativeTransportError("Nach dem Menüweg wurde kein Speichern-unter-Dialog bestätigt.", "dialog-not-found", true);
    stage = "dialog";
    const address = { expectedTitle: dialog.title, expectedOwnerTitle: main.title, expectedOwnerHwnd: main.hwnd, saveAs: true };
    const reply = await client.requestAcknowledged("file_dialog_open", { ...address, path: targetPath }, page.budget(), signal);
    nativeDurationMs += reply.durationMs;
    const { result } = reply;
    if (result.ok !== true) {
      const entered = result.mutationAttempted === true || result.outcomeUnknown === true;
      // Nothing was entered: dismiss the dialog this call opened, so the refusal leaves the program as it was.
      if (!entered) {
        const cancel = await client.requestAcknowledged("file_dialog_open", { ...address, cancel: true }, page.budget(), signal);
        nativeDurationMs += cancel.durationMs;
        const closing = performance.now() + 1500;
        while (cancel.result.cancelPosted === true && stage === "dialog") {
          const windows = await inventory();
          if (!windows.windows.some(window => window.hwnd === dialog.hwnd)) stage = "cancelled";
          else if (performance.now() >= closing) break;
          else await delay(40, undefined, { signal });
        }
      }
      throw new QtNativeTransportError(String(result.error ?? "Der Speichern-unter-Dialog wurde nicht bedient."),
        String(result.code ?? "native-action"), entered);
    }
    stage = "saved";
    if (result.dialogHwnd !== dialog.hwnd || result.pathShown !== true || result.openPosted !== true)
      throw new QtNativeTransportError("Die Quittung bestätigt Zielpfad und Speichern nicht.", "native-contract", true);
    // As the worker: the dialog is gone, the target reads identically twice, and the window names the target.
    const deadline = performance.now() + Number(waitMs);
    let previous: string | undefined, written: CaseFileInfo | undefined, remaining: QtProcessWindow[] = [];
    for (;;) {
      const windows = await inventory();
      remaining = windows.windows.filter(window => window.hwnd !== binding.hwnd && window.title !== TIPS_TITLE);
      let sample: string | undefined, file: CaseFileInfo | undefined;
      if (!remaining.length && existsSync(targetPath)) {
        file = await disk(targetPath).catch(() => undefined);
        sample = file && file.size > 0 ? `${file.size}:${file.mtimeUtc}:${file.sha256}` : undefined;
      }
      if (file && sample && sample === previous && windows.windows.some(window => window.hwnd === binding.hwnd)) {
        const attached = await bound(file).catch(error => {
          if (error instanceof QtNativeTransportError && error.kind === "case-mismatch") return undefined;
          throw error;
        });
        if (attached?.currentCase) { written = file; break; }
      }
      previous = sample;
      if (performance.now() >= deadline) break;
      await delay(Math.min(100, Math.max(1, deadline - performance.now())), undefined, { signal });
    }
    const facts = { backend: "qt", physicalInputUsed: false, sourcePath, targetPath, mutationAttempted: true, mutationStarted: true };
    // A dialog that is still open, including an overwrite question from a race, is never confirmed automatically.
    if (remaining.length) return { ...facts, ok: false, kind: "confirmation-required", nativeDurationMs: total(),
      error: "Nach Speichern unter ist noch ein Dialog offen; keine automatische Bestätigung.",
      dialogs: remaining.map(window => ({ hwnd: window.hwnd, pid: window.pid, cls: window.class, title: window.title })),
      outcomeUnknown: true, reconciliationRequired: true, retryable: false, cleanupRequired: true, resultingState: "dialog-open" };
    const sourceAfter = await disk(sourcePath).catch(() => undefined);
    const headerMatches = !!written && sameCase(before, written);
    if (!written || sourceAfter?.sha256 !== before.sha256 || !headerMatches) return { ...facts, ok: false, kind: "postcondition-failed",
      error: "Zieldatei oder neuer Fensterpfad konnte nicht verifiziert werden.", sourceHashBefore: before.sha256,
      ...(sourceAfter && { sourceHashAfter: sourceAfter.sha256 }), ...(written && { targetHash: written.sha256 }), headerMatches,
      nativeDurationMs: total(), outcomeUnknown: true, reconciliationRequired: true, retryable: false, resultingState: "unknown" };
    return { ...facts, ok: true, savedAs: true, verified: true, sourceHash: before.sha256, targetHash: written.sha256,
      attachedPath: targetPath, sourceBinding: { ok: true, mode: "qt-current-path", expectedPath: sourcePath },
      targetBinding: { ok: true, mode: "qt-current-path", expectedPath: targetPath }, header: written.header,
      transmitted: written.transmitted, method: "qt-action-trigger", nativeDurationMs: total() };
  } catch (error) {
    // The open popup is already a dispatched change; after the trigger only a proven state is known.
    const known = error instanceof QtNativeTransportError;
    const attempted = stage !== "idle" || read?.actionStarted === true
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    const dialogOpen = stage === "dialog";
    const unknown = stage === "triggered" || stage === "saved" || session?.cleanupRequired === true
      || (stage !== "cancelled" && ((known && error.outcomeUnknown) || (!known && attempted)));
    return { ok: false, backend: "qt", physicalInputUsed: false, nativeDurationMs: total(),
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Speichern unter konnte nativ nicht bestätigt werden.",
      outcomeUnknown: unknown, reconciliationRequired: unknown || dialogOpen, retryable: false,
      ...((unknown || dialogOpen) && { cleanupRequired: true }),
      ...(attempted || !unknown ? { mutationStarted: attempted, mutationAttempted: attempted } : {}),
      resultingState: unknown ? "unknown" : dialogOpen ? "dialog-open" : "unchanged" };
  }
}
