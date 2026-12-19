import {
  CaseModelShapeError, isCasePagePath, isCaseSearchText, projectCaseOutline, projectCasePage, projectCaseSummary,
} from "./case-model-projection.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { pageReader, type PageRead } from "./qt-native-extra-common.js";
import { transmissionName } from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

/** A reply above this size would not help a caller; fewer pages per call do. */
const MAX_PAGES_BYTES = 512 * 1024;

function check(valid: unknown): asserts valid {
  if (!valid) throw new QtNativeTransportError("Die Antwort des Fallmodells ist unvollständig.", "native-contract");
}
/** The same rule that keeps the navigation tree from entering a transmission branch. */
export const caseBranchLocked = (navigationPath: readonly string[]) => navigationPath.some(transmissionName);
const locked = caseBranchLocked;

/**
 * The program's own data model is read inside its process; nothing is opened,
 * selected or scrolled, so the visible page stays where the person left it.
 */
export async function readCaseModel(read: PageRead, args: Readonly<Record<string, unknown>>, paths: readonly string[],
  { text, summary = false }: { text?: string | undefined; summary?: boolean } = {}) {
  const { client, signal } = read;
  const offered = client.extensionsAvailable;
  if (!offered.caseModel || (text !== undefined && !offered.caseText) || (summary && !offered.caseSummary)) {
    throw new QtNativeTransportError("Die geladene Qt-Brücke liest das Fallmodell nicht.", "native-unsupported");
  }
  const context = await verifyQtCaseBinding(client, args, read.budget(), signal, read.profile);
  const { pid, hwnd } = client.binding;
  const { result, durationMs } = await client.request("case_model",
    { expectedRootHwnd: hwnd, expectedPid: pid, title: context.title, outline: true, paths, ...(text !== undefined && { text }),
      ...(summary && { summary }) },
    read.budget(), signal);
  read.nativeDurationMs += context.nativeDurationMs + durationMs;
  if (result.ok !== true) {
    throw new QtNativeTransportError(typeof result.error === "string" ? result.error : "Das Fallmodell konnte nicht gelesen werden.",
      typeof result.code === "string" && /^[a-z-]{1,40}$/u.test(result.code) ? result.code : "native-incomplete");
  }
  check(result.controllerBound === true && result.mutationAttempted === false && result.caseModelProtocol === 1
    && result.pid === pid && result.hwnd === hwnd && Array.isArray(result.pages) && result.pages.length === paths.length);
  try {
    const outline = projectCaseOutline(result.outline);
    const matches = text === undefined ? undefined : result.matches;
    // The program's search names pages of the same outline, each once.
    check(text === undefined || (Array.isArray(matches) && new Set(matches).size === matches.length
      && matches.every(path => outline.pages.some(page => page.path === path))));
    return { outline, pages: result.pages as unknown[], title: context.title, matches: matches as string[] | undefined,
      summary: summary ? projectCaseSummary(result.summary) : undefined };
  } catch (error) {
    if (error instanceof CaseModelShapeError) throw new QtNativeTransportError(error.message, "native-contract");
    throw error;
  }
}

export const executeQtNativeCaseOutline = pageReader(async (read, args) => {
  const { under, withData, text } = args;
  if ((under !== undefined && !isCasePagePath(under)) || (withData !== undefined && typeof withData !== "boolean")
    || (text !== undefined && !isCaseSearchText(text))) {
    throw new QtNativeTransportError("case_outline erwartet einen Seitenpfad des Fallmodells, einen Wahrheitswert und als Suchtext " +
      "eine Zeile von 2 bis 100 Zeichen aus dem Zeichensatz des Programms (Windows-1252).", "bad-args");
  }
  const { outline, matches, summary } = await readCaseModel(read, args, [], { text, summary: true });
  if (under !== undefined && !outline.pages.some(page => page.path === under)) {
    throw new QtNativeTransportError("Der Teilbaum '" + under + "' ist im geöffneten Fall nicht verfügbar.", "not-found");
  }
  // The outline is in program order: a page's subtree is the run of deeper entries right after it.
  const first = under === undefined ? 0 : outline.pages.findIndex(page => page.path === under);
  const depth = under === undefined ? 0 : outline.pages[first]!.navigationPath.length;
  const after = outline.pages.findIndex((page, index) => index > first && page.navigationPath.length <= depth);
  const pages = outline.pages.slice(first, under === undefined || after < 0 ? undefined : after)
    .filter(page => withData !== true || page.hasData === true)
    .map(page => ({ ...page, gesperrt: locked(page.navigationPath) }))
    // What a transmission area contains stays closed, to the search as to case_read.
    .filter(page => matches === undefined || (matches.includes(page.path) && !page.gesperrt));
  return { ok: true, modelVersion: outline.modelVersion, current: outline.current, summary, total: outline.pages.length, count: pages.length,
    pages };
});

export const executeQtNativeCaseRead = pageReader(async (read, args) => {
  const paths = args.paths;
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > 20 || !paths.every(isCasePagePath)
    || new Set(paths).size !== paths.length) {
    throw new QtNativeTransportError("case_read erwartet 1 bis 20 verschiedene Seitenpfade des Fallmodells.", "bad-args");
  }
  const model = await readCaseModel(read, args, paths);
  const pages = paths.map((path, index) => {
    const known = model.outline.pages.find(page => page.path === path);
    const raw = model.pages[index] as { path?: unknown; found?: unknown; content?: unknown } | null;
    check(raw && raw.path === path && typeof raw.found === "boolean" && raw.found === (raw.content !== undefined));
    const place = known && { path, navigationPath: known.navigationPath, kind: known.kind, ...(known.person && { person: known.person }) };
    if (!known || !raw.found) {
      throw new QtNativeTransportError("Die Seite '" + path + "' ist im geöffneten Fall nicht verfügbar.", "not-found");
    }
    if (locked(known.navigationPath)) {
      throw new QtNativeTransportError("Die Seite '" + path + "' gehört zu einem Übermittlungsbereich und bleibt gesperrt.", "blocked");
    }
    // A node that only groups other pages has a place in the case and nothing to show.
    if (known.content === "none") return { ...place!, content: "none" as const };
    try {
      const content = projectCasePage(raw.content);
      check(content.content === known.content);
      return { ...place!, ...content };
    } catch (error) {
      if (error instanceof CaseModelShapeError) throw new QtNativeTransportError(error.message, "native-contract");
      throw error;
    }
  });
  if (Buffer.byteLength(JSON.stringify(pages)) > MAX_PAGES_BYTES) {
    throw new QtNativeTransportError("Die angeforderten Seiten sind zusammen zu groß; weniger Seiten je Aufruf anfordern.", "too-large");
  }
  return { ok: true, current: model.outline.current, count: pages.length, pages };
});
