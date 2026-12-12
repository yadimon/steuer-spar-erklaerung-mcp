import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { isProfileCaseFileName, readCaseFileInfo, type CaseFileInfo } from "./case-file.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead, type PageSnapshot } from "./qt-native-extra-common.js";
import { qtNativeHeading } from "./qt-native-pages.js";
import { splitWindowScope } from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

function ensure(condition: unknown, message: string, kind = "precondition-failed"): asserts condition {
  if (!condition) throw new QtNativeTransportError(message, kind);
}

function saveCommand(snapshot: PageSnapshot, profile: ProductProfile) {
  const { own } = splitWindowScope(snapshot.nodes);
  const bars = own.filter(n => n.type === "ToolBar" && n.aid === snapshot.root?.aid + ".MainToolBar");
  const targets = own.filter(n => n.type === "Button" && n.aid.endsWith(".MainToolBar.tb_sichern"));
  const button = targets[0], bar = bars[0];
  const heading = qtNativeHeading(own, profile, true);
  ensure(snapshot.root?.aid && bars.length === 1 && bar && bar.p === -1 && bar.on && targets.length === 1 && button
    && button.p === bar.i && button.aid === bar.aid + ".tb_sichern" && button.w && button.h && heading
    && (!button.name || button.name === "Sichern"), "Die Schaltfläche Sichern ist nicht eindeutig gebunden.");
  return { button, heading };
}

// A saved file may have a new writer version and tax number. Normalize only
// the two spellings of a missing transfer time accepted by the worker.
function sameIdentity(before: CaseFileInfo, after: CaseFileInfo) {
  const transfer = (file: CaseFileInfo) => {
    const value = String(file.header.ElsterTransferTime ?? "");
    return ["", "-"].includes(value.trim()) ? "" : value;
  };
  return before.transmitted === false && after.transmitted === false && transfer(before) === transfer(after)
    && ["FileType", "VJahr", "MitElsterVersendetText"].every(key => {
      const field = key as keyof CaseFileInfo["header"];
      return String(before.header[field] ?? "") === String(after.header[field] ?? "");
    });
}

/** Only an existing, untransmitted case with a current path proof can use this route.
 * All routing decisions precede the only dispatch. Never replay a save. */
export async function tryQtNativeSave(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, timeoutMs: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const path = args.expectedPath, hash = args.expectedHashBefore;
  if (args.correction !== undefined || typeof path !== "string" || typeof hash !== "string"
    || !/^[a-z]:\\/iu.test(path) || !isProfileCaseFileName(path, profile, false)) return;
  const started = performance.now();
  let read: PageRead | undefined;
  try {
    const budget = () => {
      const left = Math.floor(timeoutMs - (performance.now() - started));
      ensure(!signal?.aborted && left > 0, "Speicherauftrag abgebrochen oder abgelaufen.", signal?.aborted ? "aborted" : "timeout");
      return left;
    };
    const disk = () => readCaseFileInfo(path, profile, { ...(signal ? { signal } : {}), timeoutMs: budget() });
    const before = await disk();
    ensure(before.sha256 === hash.toUpperCase(), "Der Hash der Falldatei hat sich vor dem Speichern geändert.");
    if (before.transmitted !== false || !before.header.FileType || !before.header.VJahr || before.size > 64 * 1024 * 1024) return;
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget(), signal);
    read = new PageRead(client, profile, budget(), signal);
    const context = (file: CaseFileInfo) => verifyQtCaseBinding(client,
      { ...args, expectedCasePath: path, expectedCaseHash: file.sha256 }, budget(), signal, profile);
    const initial = await context(before);
    if (!initial.currentCase) return;
    const { main } = await read.windows();
    ensure(!main.hung && main.title === initial.title, "Das aktuelle Fallfenster ist nicht stabil.");
    const snapshot = await read.snapshot();
    if (snapshot.saveProtocol !== 1 || snapshot.nodes.some(n => n.type === "Button" && n.on && /^Suche schlie(ß|ss)en$/iu.test(n.name))) return;
    const { button, heading } = saveCommand(snapshot, profile);
    const verifyClean = async (page: PageRead, file: CaseFileInfo) => {
      const end = await page.windows();
      ensure(end.main.title === initial.title && !end.main.hung, "Das Fallfenster hat gewechselt.", "stale-window");
      const final = await context(file);
      ensure(final.currentCase && final.title === initial.title, "Aktueller Pfad ist nicht bestätigt.", "case-mismatch");
      ensure(client.binding.desktop || final.inputTick === initial.inputTick,
        "Fremde Eingabe während der Speicherprüfung.", "interference");
      const last = saveCommand(await page.snapshot(), profile);
      ensure(!last.button.on && last.button.rid === button.rid && last.button.aid === button.aid && last.heading === heading,
        "Der endgültige Speicherzustand ist nicht bestätigt.", "postcondition-failed");
      return final;
    };
    const binding = { ok: true, mode: "qt-current-path", expectedPath: path };
    const common = { backend: "qt", path, binding, hashBefore: before.sha256, correction: null, searchClosedBeforeSave: false };
    const checked = await disk();
    ensure(checked.sha256 === before.sha256 && checked.mtimeUtc === before.mtimeUtc, "Die Datei wurde während der Prüfung geändert.");
    if (!button.on) {
      await verifyClean(read, checked);
      return { ...common, ok: true, saved: false, noChanges: true, verified: true, hashAfter: checked.sha256,
        note: "Sichern ist deaktiviert. Es gibt keine ungespeicherten Änderungen." };
    }
    const wait = typeof args.waitMs === "number" ? Math.min(30000, Math.max(800, args.waitMs)) : 2200;
    ensure(budget() > wait + 500, "Zu wenig Zeit für Speichern und Rücklesung.", "timeout");
    const receipt = await read.change("accessibility_action", {
      action: "press", rid: button.rid, aid: button.aid, expectedName: button.name, save: true,
      expectedRootHwnd: main.hwnd, expectedPid: main.pid, expectedWindowTitle: initial.title,
      expectedPage: heading, expectedCasePath: path, expectedHashBefore: checked.sha256,
      expectedInputTick: client.binding.desktop ? null : initial.inputTick,
    });
    ensure(receipt.saveInvoked === true && receipt.action === "press" && receipt.rid === button.rid && receipt.aid === button.aid
      && receipt.name === button.name, "Die Speicherquittung gehört nicht zum gebundenen Befehl.", "native-contract");
    // Never open the file during SSE's temporary-file replacement. Wait for
    // two disabled observations at least 150 ms apart before examining disk.
    let disabledAt: number | undefined;
    const deadline = performance.now() + wait;
    for (;;) {
      const observed = saveCommand(await read.snapshot(), profile);
      ensure(observed.button.rid === button.rid && observed.button.aid === button.aid && observed.heading === heading,
        "Der Seiten- oder Speicherbefehl hat sich geändert.", "stale-window");
      const now = performance.now();
      ensure(now <= deadline, "Deaktivierung von Sichern nicht bestätigt.", "timeout");
      if (observed.button.on) disabledAt = undefined;
      else if (disabledAt === undefined) disabledAt = now;
      else if (now - disabledAt >= 150) break;
      await delay(Math.min(disabledAt === undefined ? 50 : 150, deadline - now, budget()), undefined, { signal });
    }
    const after = await disk();
    ensure(after.sha256 !== before.sha256 && after.mtimeUtc >= before.mtimeUtc && sameIdentity(before, after),
      "Dateiänderung, Schreibzeit oder Fallidentität nach dem Speichern nicht bestätigt.", "postcondition-failed");
    const final = await verifyClean(read, after);
    return { ...common, ok: true, verified: true, saved: true, noChanges: false, saveEnabledAfter: false,
      hashAfter: after.sha256, header: after.header, transmitted: after.transmitted,
      mtimeBeforeUtc: before.mtimeUtc, mtimeAfterUtc: after.mtimeUtc,
      fileSavedByChanged: before.header.FileSavedBy !== after.header.FileSavedBy,
      nativeDurationMs: read.nativeDurationMs + initial.nativeDurationMs + final.nativeDurationMs };
  } catch (error) {
    const attempted = read?.actionStarted === true
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
    const transport = error instanceof QtNativeTransportError ? error : undefined;
    const unknown = attempted || transport?.outcomeUnknown === true;
    return { ok: false, backend: "qt", verified: false, kind: transport?.kind ?? "native-contract",
      error: transport?.message ?? "Die Falldatei oder der Speicherzustand ist nicht sicher lesbar.",
      ...(unknown ? { warning: "Fall geöffnet lassen. Datei und Fenster prüfen, nicht erneut blind speichern." } : {}),
      outcomeUnknown: unknown, reconciliationRequired: unknown, retryable: false, resultingState: unknown ? "unknown" : "unchanged",
      ...(attempted || !unknown ? { mutationStarted: attempted } : {}) };
  }
}
