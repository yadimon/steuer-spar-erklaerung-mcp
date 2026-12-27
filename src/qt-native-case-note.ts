import { setTimeout as delay } from "node:timers/promises";
import { isCaseNoteText, isCasePagePath } from "./case-model-projection.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { caseBranchLocked, readCaseModel } from "./qt-native-case-model.js";
import { pageReader, type PageRead } from "./qt-native-extra-common.js";

/** How long the program may take to show its note window after its own command. */
const WINDOW_MS = 3000;

interface NoteState { current: string; possible: boolean; present: boolean; text: string; window: boolean; shown?: string }

async function noteState(read: PageRead, target: Readonly<Record<string, unknown>>): Promise<NoteState> {
  const { result, durationMs } = await read.client.request("case_note_state", target, read.budget(), read.signal);
  read.nativeDurationMs += durationMs;
  if (result.ok !== true) {
    throw new QtNativeTransportError(typeof result.error === "string" ? result.error : "Die Notiz konnte nicht gelesen werden.",
      typeof result.code === "string" && /^[a-z-]{1,40}$/u.test(result.code) ? result.code : "native-incomplete", read.actionStarted);
  }
  const { current, possible, present, text, window, shown } = result;
  if (result.caseNoteProtocol !== 1 || result.mutationAttempted !== false || result.found !== true || typeof current !== "string"
    || typeof possible !== "boolean" || typeof present !== "boolean" || typeof text !== "string" || present !== (text !== "")
    || typeof window !== "boolean" || window !== (typeof shown === "string")) {
    throw new QtNativeTransportError("Die Antwort zur Notiz ist unvollständig.", "native-contract", read.actionStarted);
  }
  return { current, possible, present, text, window, ...(typeof shown === "string" && { shown }) };
}

/**
 * Writes or removes the note of the open page the way the user does it: the
 * program's own command opens its note window, the window takes the text and
 * hands it to the case, and the window is closed again. The window sends only
 * what differs from the note it was opened with, so it is always opened anew
 * here and an already open one is left to the user. Each step is dispatched
 * once; the note counts as written only when the case model returns it.
 */
export const executeQtNativeCaseNoteSet = pageReader(async (read, args) => {
  const { casePath, text, hwnd, ...other } = args;
  if (!isCasePagePath(casePath) || !isCaseNoteText(text) || Object.values(other).some(value => value !== undefined)) {
    throw new QtNativeTransportError("case_note_set erwartet den Seitenpfad der offenen Seite und einen Notiztext von höchstens 4000 Zeichen " +
      "aus dem Zeichensatz des Programms (Windows-1252); Zeilen trennt ein Zeilenvorschub, ein leerer Text entfernt die Notiz.", "bad-args");
  }
  if (!read.client.extensionsAvailable.caseNote) {
    throw new QtNativeTransportError("Die geladene Qt-Brücke schreibt keine Seitennotizen.", "native-unsupported");
  }
  const model = await readCaseModel(read, { hwnd }, []);
  const page = model.outline.pages.find(entry => entry.path === casePath);
  if (!page) throw new QtNativeTransportError("Die Seite '" + casePath + "' ist im geöffneten Fall nicht verfügbar.", "not-found");
  if (caseBranchLocked(page.navigationPath)) {
    throw new QtNativeTransportError("Die Seite '" + casePath + "' gehört zu einem Übermittlungsbereich und bleibt gesperrt.", "blocked");
  }
  if (model.outline.current !== casePath) {
    throw new QtNativeTransportError("Eine Notiz gehört zur offenen Seite; zuerst goto mit casePath '" + casePath + "' aufrufen.",
      "precondition-failed");
  }
  const { pid, hwnd: window } = read.client.binding;
  const target = { expectedRootHwnd: window, expectedPid: pid, title: model.title, path: casePath };
  const before = await noteState(read, target);
  if (!before.possible) throw new QtNativeTransportError("Diese Seite kann keine Notiz tragen.", "blocked");
  const previous = before.present ? { previous: before.text } : {};
  const done = (changed: boolean) => ({
    ok: true, path: casePath, changed, ...(text !== "" && { note: text }), ...(changed && previous), physicalInputUsed: false,
  });
  if (before.text === text) return done(false);
  if (before.window) {
    throw new QtNativeTransportError("Das Notizfenster des Programms ist offen; es kann ungesendeten Text des Menschen enthalten. " +
      "Erst das Fenster schließen, dann erneut aufrufen.", "dialog-open");
  }
  await read.change("case_note", { ...target, action: "show" });
  try {
    const deadline = performance.now() + Math.max(0, Math.min(WINDOW_MS, read.budget() - 1000));
    let state = await noteState(read, target);
    while (!state.window || state.shown !== before.text || state.text !== before.text || state.current !== casePath) {
      const remaining = deadline - performance.now();
      if (remaining > 0) {
        await delay(Math.min(25, remaining), undefined, { signal: read.signal }).catch(() => {
          throw new QtNativeTransportError("Der Auftrag wurde abgebrochen, während das Notizfenster geöffnet wurde.", "aborted", true);
        });
      }
      // The event loop may resume after both deadlines. Do not start another
      // read or accept a late window once the confirmation period has ended.
      if (performance.now() >= deadline) {
        throw new QtNativeTransportError("Das Notizfenster zeigt die Notiz dieser Seite nicht. Kein zweiter Versuch.", "native-incomplete", true);
      }
      state = await noteState(read, target);
    }
    const written = await read.change("case_note", { ...target, action: "write", text });
    const closed = await read.change("case_note", { ...target, action: "hide" });
    if (written.dispatch !== "case-note-write" || written.text !== text || written.present !== (text !== "")
      || written.physicalInputUsed !== false) {
      throw new QtNativeTransportError("Die Notiz wurde nicht bestätigt; das Fallmodell nennt einen anderen Stand. Kein zweiter Versuch.",
        "native-contract", true);
    }
    if (closed.closed !== true) {
      throw new QtNativeTransportError("Die Notiz steht im Fallmodell, aber das Notizfenster ließ sich nicht schließen.", "dialog-open", true);
    }
  } catch (error) {
    // Whatever went wrong after the window was asked for: the caller must know that it may still be open.
    if (!(error instanceof QtNativeTransportError)) throw error;
    throw new QtNativeTransportError(error.message + " Das Notizfenster des Programms kann noch offen sein; vor einem weiteren Aufruf " +
      "mit case_read die Notiz der Seite prüfen und das Fenster schließen.", error.kind, true);
  }
  return done(true);
});
