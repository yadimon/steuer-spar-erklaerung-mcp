/**
 * Compact views of what the program's own session holds besides the pages:
 * the messages of its checker and the steps on its undo stack. Targets are
 * tied to the pages of the outline, so a caller can open or read them.
 */
import { CaseModelShapeError, isCasePagePath, type CaseOutlinePage } from "./case-model-projection.js";

type Node = Record<string, unknown>;
type Place = Pick<CaseOutlinePage, "path" | "navigationPath">;

function expect(valid: unknown, what: string): asserts valid {
  if (!valid) throw new CaseModelShapeError("Das Fallmodell hat eine unerwartete Form: " + what + ".");
}
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (node: Node, key: string) => {
  const value = node[key];
  expect(value === undefined || value === null || typeof value === "string", key);
  return value ?? "";
};
function nodes(node: Node, key: string): Node[] {
  const value = node[key];
  if (value === undefined) return [];
  expect(Array.isArray(value) && value.every(isNode), key);
  return value;
}
function flag(node: Node, key: string): boolean {
  expect(typeof node[key] === "boolean", key);
  return node[key];
}
const word = (node: Node, key: string) => {
  const value = text(node, key);
  expect(/^[A-Za-z]{1,40}$/u.test(value), key);
  return value.toLowerCase();
};
/** The program writes paragraphs as markup; a caller reads plain lines. */
const plain = (value: string) => value.replace(/\r\n?/gu, "\n").replace(/<\s*p\s*\/?>/giu, "\n\n").replace(/<\s*br\s*\/?>/giu, "\n")
  .replace(/<\/?[a-z][a-z0-9]*>/giu, "").replace(/[ \t]+\n/gu, "\n").replace(/\n{3,}/gu, "\n\n").trim();

export interface CaseCheckerTarget {
  caption: string; path?: string; navigationPath?: string[]; field?: string; command?: string;
}
export interface CaseCheckerMessage {
  id: string; type: string; caption: string; message: string; elster: boolean; noticed: boolean; source: string;
  targets: CaseCheckerTarget[];
}

/** A page of the open case is named by its path; a page the case does not offer right now only by its captions. */
function place(path: string, pages: ReadonlyMap<string, Place>): Pick<CaseCheckerTarget, "path" | "navigationPath"> {
  const known = isCasePagePath(path) ? pages.get(path) : undefined;
  return known ? { path: known.path, navigationPath: [...known.navigationPath] } : {};
}

function target(node: Node, pages: ReadonlyMap<string, Place>): CaseCheckerTarget {
  const captions = node.navigation_captions;
  expect(captions === undefined || (Array.isArray(captions) && captions.every(entry => typeof entry === "string")), "navigation_captions");
  const page = place(text(node, "navigation_path"), pages);
  const field = text(node, "content_path"), command = text(node, "command");
  expect(command === "" || /^[A-Za-z][A-Za-z0-9_]{0,79}$/u.test(command), "command");
  return {
    caption: text(node, "caption"), ...page,
    // The program lists the captions from the page upwards.
    ...(!page.path && captions?.length && { navigationPath: [...captions as string[]].reverse() }),
    ...(page.path && field && { field }), ...(command && { command }),
  };
}

export function projectCaseChecker(value: unknown, outline: readonly Place[]):
  { modelVersion: string; state: string; stateMessage?: string; messages: CaseCheckerMessage[] } {
  expect(isNode(value), "Prüfermodell");
  const pages = new Map(outline.map(page => [page.path, page]));
  const stateMessage = plain(text(value, "state_message"));
  const state = text(value, "state");
  expect(/^[A-Za-z]{1,60}$/u.test(state) && /^[0-9]{1,4}(?:\.[0-9]{1,4}){0,3}$/u.test(text(value, "version")), "Prüferstand");
  return {
    modelVersion: text(value, "version"), state, ...(stateMessage && { stateMessage }),
    messages: nodes(value, "messages").map(entry => {
      const id = text(entry, "id");
      expect(id.length > 0 && id.length <= 512, "id");
      return {
        id, type: word(entry, "type"), caption: text(entry, "caption"), message: plain(text(entry, "message")),
        elster: flag(entry, "is_elster_message"), noticed: flag(entry, "noticed"), source: word(entry, "source_type"),
        targets: nodes(entry, "targets").map(node => target(node, pages)),
      };
    }),
  };
}

export interface CaseChange { description: string; path?: string; navigationPath?: string[]; field?: string }

/** The program names where a step happened as `{page}` or `{page->field}`. */
function change(node: Node, pages: ReadonlyMap<string, Place>): CaseChange {
  const command = node.AppCmd;
  expect(command === undefined || isNode(command), "AppCmd");
  const rep = command ? text(command, "GotoRep") : "";
  const where = /^\{([^{}]*?)(?:->([^{}]*))?\}$/u.exec(rep);
  expect(where || rep === "", "GotoRep");
  const page = place(where?.[1] ?? "", pages);
  return { description: text(node, "Description").trim(), ...page, ...(page.path && where?.[2] && { field: where[2] }) };
}

export function projectCaseChanges(value: unknown, outline: readonly Place[]): { changes: CaseChange[]; redo: CaseChange[] } {
  expect(isNode(value), "Rückgängig-Liste");
  const pages = new Map(outline.map(page => [page.path, page]));
  return { changes: nodes(value, "Undo").map(node => change(node, pages)), redo: nodes(value, "Redo").map(node => change(node, pages)) };
}
