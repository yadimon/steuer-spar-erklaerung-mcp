import { setTimeout as delay } from "node:timers/promises";
import { CaseModelShapeError, isCasePagePath, projectCasePage } from "./case-model-projection.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { caseBranchLocked, readCaseModel } from "./qt-native-case-model.js";
import { pageReader, type PageRead } from "./qt-native-extra-common.js";
import { qtNativeHeading } from "./qt-native-pages.js";
import { readProcessWindowInventory } from "./qt-native-projections.js";

/** How long the program may take to show the page it was told to open. */
const SETTLE_MS = 4000;
const visible = (text: string) => text.replace(/\s+/gu, " ").trim();

async function validationWarnings(read: PageRead) {
  const inventory = await readProcessWindowInventory(read.client, read.budget(), read.signal);
  read.nativeDurationMs += inventory.durationMs;
  return inventory.windows.filter(window => window.pid === read.client.binding.pid && window.title.startsWith("Die Prüfung hat ergeben"))
    .map(({ hwnd, pid, title }) => ({ hwnd, pid, title }));
}

/**
 * Opens one page of the case by its model path. The program's own interface
 * changes pages with the same call, so lists, entries and summaries open like
 * any other page. One dispatch, never repeated; the page counts as reached
 * only when the model names it as open and the window shows its heading.
 */
export const executeQtNativeCaseGoto = pageReader(async (read, args) => {
  const { casePath, hwnd, ...other } = args;
  if (!isCasePagePath(casePath) || Object.values(other).some(value => value !== undefined)) {
    throw new QtNativeTransportError("goto mit casePath erwartet genau einen Seitenpfad des Fallmodells.", "bad-args");
  }
  if (!read.client.extensionsAvailable.caseGoto) {
    throw new QtNativeTransportError("Die geladene Qt-Brücke öffnet keine Seiten über das Fallmodell.", "native-unsupported");
  }
  const before = await readCaseModel(read, { hwnd }, []);
  const page = before.outline.pages.find(entry => entry.path === casePath);
  if (!page) throw new QtNativeTransportError("Die Seite '" + casePath + "' ist im geöffneten Fall nicht verfügbar.", "not-found");
  if (caseBranchLocked(page.navigationPath)) {
    throw new QtNativeTransportError("Die Seite '" + casePath + "' gehört zu einem Übermittlungsbereich und bleibt gesperrt.", "blocked");
  }
  if (page.content === "none") throw new QtNativeTransportError("Der Knoten '" + casePath + "' hat keine eigene Seite.", "bad-args");
  const route = "Fallmodell " + page.navigationPath.join(" / ");
  // The heading the program shows: the page's own caption, else its name in the tree.
  const shown = async () => {
    const model = await readCaseModel(read, { hwnd }, [casePath]);
    const raw = model.pages[0] as { found?: unknown; content?: unknown } | null;
    const snapshot = await read.snapshot();
    const heading = qtNativeHeading(snapshot.nodes, read.profile);
    if (model.outline.current !== casePath || raw?.found !== true || heading === null) return { heading, reached: false };
    const content = projectCasePage(raw.content);
    const caption = content.caption ?? "";
    return { heading, reached: visible(heading) === visible(caption || page.caption) };
  };
  const done = (heading: string | null, steps: number) => ({
    ok: true, erreicht: true, pageId: null, ueberschrift: heading, schritte: steps, weg: steps ? [route] : ["schon dort"],
    fokusfrei: true, physicalInputUsed: false,
  });
  try {
    if (before.outline.current === casePath) {
      const state = await shown();
      if (state.reached) return done(state.heading, 0);
      throw new QtNativeTransportError("Das Modell nennt die Seite als offen, das Fenster zeigt sie nicht.", "precondition-failed");
    }
    await read.snapshot();
    const { pid, hwnd: window } = read.client.binding;
    const receipt = await read.change("case_goto",
      { expectedRootHwnd: window, expectedPid: pid, title: before.title, path: casePath, expectedCurrent: before.outline.current });
    if (receipt.dispatch !== "case-model-goto" || receipt.physicalInputUsed !== false) {
      throw new QtNativeTransportError("Der Seitenwechsel wurde nicht eindeutig bestätigt.", "native-contract", true);
    }
    // The last look needs time of its own, so the wait ends before the caller's deadline does.
    const deadline = performance.now() + Math.max(0, Math.min(SETTLE_MS, read.budget() - 500));
    let last: string | null = null;
    for (;;) {
      const state = await shown();
      if (state.reached) return done(state.heading, 1);
      last = state.heading;
      if (performance.now() >= deadline) break;
      await delay(25, undefined, { signal: read.signal });
    }
    throw new QtNativeTransportError(receipt.accepted === true
      ? "Die Seite wurde nicht bestätigt; zuletzt sichtbar: '" + (last ?? "") + "'. Kein zweiter Versuch."
      : "Das Programm hat den Seitenwechsel abgelehnt. Kein zweiter Versuch.", "navigation-blocked", true);
  } catch (error) {
    if (error instanceof CaseModelShapeError) throw new QtNativeTransportError(error.message, "native-contract", read.actionStarted);
    if (!(error instanceof QtNativeTransportError) || error.kind !== "dialog-open") throw error;
    // The program checks a page when it is left and may answer with a notice.
    const warnings = await validationWarnings(read);
    if (!warnings.length) throw error;
    return {
      ok: false, kind: "warning-dialog", error: "Ein Prüfhinweis blockiert den Seitenwechsel; erst seinen Inhalt lesen.",
      warnfenster: warnings, naechsterSchritt: "sse_warning_popup_read mit dem gemeldeten Dialog-HWND",
      outcomeUnknown: read.actionStarted, mutationAttempted: read.actionStarted, pageId: null, weg: [route], physicalInputUsed: false,
    };
  }
});
