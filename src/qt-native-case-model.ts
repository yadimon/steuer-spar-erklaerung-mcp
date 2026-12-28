import {
  CaseModelShapeError, isCasePagePath, isCaseSearchText, projectCaseOutline, projectCasePage, projectCaseSummary,
} from "./case-model-projection.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { pageReader, type PageRead } from "./qt-native-extra-common.js";
import { transmissionName } from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

/** A reply above this size would not help a caller; fewer pages per call do. */
const MAX_PAGES_BYTES = 512 * 1024;
const PAGE_EXTENSIONS = {
  status: "casePageStatus", explanations: "caseExplanations", topics: "casePageTopics", activation: "casePageActivation",
  filterDetails: "caseFilterDetails", pageNotes: "casePageNotes",
} as const;
type PageInfo = keyof typeof PAGE_EXTENSIONS;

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
  { text, summary = false, notes = false, pageInfo }:
  { text?: string | undefined; summary?: boolean; notes?: boolean; pageInfo?: PageInfo } = {}) {
  const { client, signal } = read;
  const offered = client.extensionsAvailable;
  if (!offered.caseModel || (text !== undefined && !offered.caseText) || (summary && !offered.caseSummary) || (notes && !offered.caseNote)
    || (pageInfo && !offered[PAGE_EXTENSIONS[pageInfo]])) {
    throw new QtNativeTransportError("Die geladene Qt-Brücke liest das Fallmodell nicht.", "native-unsupported");
  }
  const context = await verifyQtCaseBinding(client, args, read.budget(), signal, read.profile);
  const { pid, hwnd } = client.binding;
  read.nativeDurationMs += context.nativeDurationMs;
  const ask = async (wanted: readonly string[], extra: Readonly<Record<string, unknown>>) => {
    const { result, durationMs } = await client.request("case_model",
      { expectedRootHwnd: hwnd, expectedPid: pid, title: context.title, outline: true, paths: wanted, ...extra }, read.budget(), signal);
    read.nativeDurationMs += durationMs;
    if (result.ok !== true) {
      throw new QtNativeTransportError(typeof result.error === "string" ? result.error : "Das Fallmodell konnte nicht gelesen werden.",
        typeof result.code === "string" && /^[a-z-]{1,40}$/u.test(result.code) ? result.code : "native-incomplete");
    }
    check(result.controllerBound === true && result.mutationAttempted === false && result.caseModelProtocol === 1
      && result.pid === pid && result.hwnd === hwnd && Array.isArray(result.pages) && result.pages.length === wanted.length);
    return result;
  };
  const result = await ask(paths, { ...(text !== undefined && { text }), ...(summary && { summary }), ...(notes && { notes }),
    ...(pageInfo && { pageInfo }) });
  check(!pageInfo || result[PAGE_EXTENSIONS[pageInfo] + "Protocol"] === 1);
  try {
    const outline = projectCaseOutline(result.outline);
    // The program's search and its notes name pages of the same outline, each once.
    const named = (wanted: boolean, list: unknown) => {
      check(!wanted || (Array.isArray(list) && new Set(list).size === list.length
        && list.every(path => outline.pages.some(page => page.path === path))));
      return wanted ? list as string[] : undefined;
    };
    // The program searches a whole case in several calls, so that none holds its interface for long.
    // Each further call continues where the last one stopped, on the same outline.
    check(text === undefined || Array.isArray(result.matches));
    const found: unknown[] = text === undefined ? [] : [...result.matches as unknown[]];
    for (let next = result.searchNext, from = 0; text !== undefined && next !== undefined;) {
      check(Number.isSafeInteger(next) && (next as number) > from);
      from = next as number;
      const more = await ask([], { text, searchFrom: from });
      const again = projectCaseOutline(more.outline);
      check(Array.isArray(more.matches) && again.current === outline.current && again.pages.length === outline.pages.length
        && again.pages.every((page, index) => page.path === outline.pages[index]!.path));
      found.push(...more.matches as unknown[]);
      next = more.searchNext;
    }
    return { outline, pages: result.pages as unknown[], title: context.title, matches: named(text !== undefined, found),
      noted: named(notes, result.notes), summary: summary ? projectCaseSummary(result.summary) : undefined };
  } catch (error) {
    if (error instanceof CaseModelShapeError) throw new QtNativeTransportError(error.message, "native-contract");
    throw error;
  }
}

export const executeQtNativeCaseOutline = pageReader(async (read, args) => {
  const { under, withData, withNote, text } = args;
  if ((under !== undefined && !isCasePagePath(under)) || (withData !== undefined && typeof withData !== "boolean")
    || (withNote !== undefined && typeof withNote !== "boolean") || (text !== undefined && !isCaseSearchText(text))) {
    throw new QtNativeTransportError("case_outline erwartet einen Seitenpfad des Fallmodells, Wahrheitswerte und als Suchtext " +
      "eine Zeile von 2 bis 100 Zeichen aus dem Zeichensatz des Programms (Windows-1252).", "bad-args");
  }
  const { outline, matches, summary, noted } = await readCaseModel(read, args, [], { text, summary: true, notes: true });
  if (under !== undefined && !outline.pages.some(page => page.path === under)) {
    throw new QtNativeTransportError("Der Teilbaum '" + under + "' ist im geöffneten Fall nicht verfügbar.", "not-found");
  }
  // The outline is in program order: a page's subtree is the run of deeper entries right after it.
  const first = under === undefined ? 0 : outline.pages.findIndex(page => page.path === under);
  const depth = under === undefined ? 0 : outline.pages[first]!.navigationPath.length;
  const after = outline.pages.findIndex((page, index) => index > first && page.navigationPath.length <= depth);
  const pages = outline.pages.slice(first, under === undefined || after < 0 ? undefined : after)
    .filter(page => withData !== true || page.hasData === true)
    .map(page => ({ ...page, ...(noted!.includes(page.path) && { note: true as const }), gesperrt: locked(page.navigationPath) }))
    .filter(page => withNote !== true || page.note === true)
    // What a transmission area contains stays closed, to the search as to case_read.
    .filter(page => matches === undefined || (matches.includes(page.path) && !page.gesperrt));
  return { ok: true, modelVersion: outline.modelVersion, current: outline.current, summary, total: outline.pages.length, count: pages.length,
    pages };
});

async function selectedPages(read: PageRead, args: Readonly<Record<string, unknown>>, operation: string,
  options: { notes: true } | { pageInfo: PageInfo },
  project: (page: Record<string, unknown>, content: string, noted: boolean) => object) {
  const paths = args.paths;
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > 20 || !paths.every(isCasePagePath)
    || new Set(paths).size !== paths.length) {
    throw new QtNativeTransportError(operation + " erwartet 1 bis 20 verschiedene Seitenpfade des Fallmodells.", "bad-args");
  }
  const model = await readCaseModel(read, args, paths, options);
  const pages = paths.map((path, index) => {
    const known = model.outline.pages.find(page => page.path === path);
    const raw = model.pages[index] as Record<string, unknown> | null;
    check(raw && raw.path === path && typeof raw.found === "boolean");
    if ("notes" in options) check(raw.found === (raw.content !== undefined));
    if (!known || !raw.found) {
      throw new QtNativeTransportError("Die Seite '" + path + "' ist im geöffneten Fall nicht verfügbar.", "not-found");
    }
    if (locked(known.navigationPath)) {
      throw new QtNativeTransportError("Die Seite '" + path + "' gehört zu einem Übermittlungsbereich und bleibt gesperrt.", "blocked");
    }
    const place = { path, navigationPath: known.navigationPath, kind: known.kind, ...(known.person && { person: known.person }) };
    try {
      return { ...place, ...project(raw, known.content, model.noted?.includes(path) === true) };
    } catch (error) {
      if (error instanceof CaseModelShapeError) throw new QtNativeTransportError(error.message, "native-contract");
      throw error;
    }
  });
  if (Buffer.byteLength(JSON.stringify(pages)) > MAX_PAGES_BYTES) {
    throw new QtNativeTransportError("Die angeforderten Seiten sind zusammen zu groß; weniger Seiten je Aufruf anfordern.", "too-large");
  }
  return { ok: true, current: model.outline.current, count: pages.length, pages };
}

export const executeQtNativeCaseRead = pageReader((read, args) =>
  selectedPages(read, args, "case_read", { notes: true }, (raw, expected, noted) => {
    check(raw.note === undefined || (typeof raw.note === "string" && noted));
    const note = typeof raw.note === "string" ? { note: raw.note } : {};
    // A grouping node has a place in the case and nothing to show.
    if (expected === "none") return { content: "none", ...note };
    const content = projectCasePage(raw.content);
    check(content.content === expected);
    return { ...content, ...note };
  }));

export const executeQtNativeCasePageStatus = pageReader((read, args) =>
  selectedPages(read, args, "case_page_status", { pageInfo: "status" }, ({ visited, markedReady, markedUnready }) => {
    check(typeof visited === "boolean" && typeof markedReady === "boolean" && typeof markedUnready === "boolean");
    return { visited, markedReady, markedUnready };
  }));

export const executeQtNativeCaseExplanations = pageReader((read, args) =>
  selectedPages(read, args, "case_explanations", { pageInfo: "explanations" }, ({ explanationPossible, hasExplanation, explanation }) => {
    check(typeof explanationPossible === "boolean" && typeof hasExplanation === "boolean");
    check(hasExplanation ? typeof explanation === "string" : explanation === undefined);
    return { explanationPossible, hasExplanation, ...(hasExplanation && { explanation }) };
  }));

const isTopic = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 512 && !/[\p{Cc}\\/]/u.test(value);

export const executeQtNativeCasePageTopics = pageReader((read, args) =>
  selectedPages(read, args, "case_page_topics", { pageInfo: "topics" }, ({ helpTopic, guideTopic, sectionName }) => {
    check(isTopic(helpTopic) && isTopic(guideTopic) && isTopic(sectionName));
    return { helpTopic, guideTopic, sectionName };
  }));

export const executeQtNativeCasePageActivation = pageReader((read, args) =>
  selectedPages(read, args, "case_page_activation", { pageInfo: "activation" }, (page) => {
    const { active, pathActive, explicitFilterItem, deactivatable } = page;
    const flags = { active, pathActive, explicitFilterItem, deactivatable };
    check(Object.values(flags).every(value => typeof value === "boolean"));
    return flags;
  }));

export const executeQtNativeCaseFilterDetails = pageReader((read, args) =>
  selectedPages(read, args, "case_filter_details", { pageInfo: "filterDetails" }, (page) => {
    const { filterCaption, filterDescription, interviewQuestion } = page;
    check(typeof filterCaption === "string" && typeof filterDescription === "string" && typeof interviewQuestion === "string");
    return { filterCaption, filterDescription, interviewQuestion };
  }));

export const executeQtNativeCasePageNotes = pageReader((read, args) =>
  selectedPages(read, args, "case_page_notes", { pageInfo: "pageNotes" }, ({ notePossible, hasNote, note }) => {
    check(typeof notePossible === "boolean" && typeof hasNote === "boolean");
    check(hasNote ? typeof note === "string" : note === undefined);
    return { notePossible, hasNote, ...(hasNote && { note }) };
  }));
