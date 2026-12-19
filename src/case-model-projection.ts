/**
 * Compact views of the vendor's own case model: the navigation outline and one
 * page's inputs, tables, links and warnings. Layout, fonts and file locations
 * of the vendor model never leave this module.
 */
export class CaseModelShapeError extends Error {}

type Node = Record<string, unknown>;
const PATH = /^(?:@\([01]\))?\/\.[\x21-\x7e]{1,506}$/u;
const KINDS: Readonly<Record<string, string>> = { NODE: "page", MULTI: "list", RECORD: "entry", MULTI_OVERVIEW: "summary" };
const CONTENTS: Readonly<Record<string, string>> = { DIALOG: "dialog", GUIDE: "guide", FILTER_ITEMS: "filter", NONE: "none" };
const INPUTS: Readonly<Record<string, string>> = {
  LINEEDIT: "text", TEXTEDIT: "multiline", CURRENCY: "currency", NUMEDIT: "number", DATEEDIT: "date",
  COMBOBOX: "choice", CHECKBOX: "checkbox", RADIOGROUP: "radio",
};

function expect(valid: unknown, what: string): asserts valid {
  if (!valid) throw new CaseModelShapeError("Das Fallmodell hat eine unerwartete Form: " + what + ".");
}
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (node: Node, key: string) => {
  const value = node[key];
  expect(value === undefined || typeof value === "string", key);
  return value ?? "";
};
function children(node: Node, key = "children"): Node[] {
  const value = node[key];
  if (value === undefined) return [];
  expect(Array.isArray(value) && value.every(isNode), key);
  return value;
}
export const isCasePagePath = (value: unknown): value is string => typeof value === "string" && PATH.test(value);
// The program keeps its texts in Windows-1252; a character outside that set occurs in no case.
const SEARCHABLE = new Set(new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 256 }, (_, byte) => byte)));
/** One line of 2 to 100 characters the program's own search can find; it takes the text literally. */
export const isCaseSearchText = (value: unknown): value is string => typeof value === "string" && value.length <= 100
  && /^[^\s\p{Cc}][^\p{Cc}]*[^\s\p{Cc}]$/u.test(value) && [...value].every(character => SEARCHABLE.has(character));

/**
 * A page note as the program can keep it: its character set, lines and tabs,
 * no other control character. The program itself turns every other line end
 * into a line feed, so a carriage return is not accepted here.
 */
export const isCaseNoteText = (value: unknown): value is string => typeof value === "string" && value.length <= 4000
  && [...value].every(character => character === "\n" || character === "\t" || (SEARCHABLE.has(character) && !/\p{Cc}/u.test(character)));

/** The counters behind the program's own progress display. */
export interface CaseSummary {
  sections: number; visitedSections: number; errors: number; warnings: number; infos: number; notes: number; markedUnready: number;
  withOldData: number;
}
const COUNTERS: Readonly<Record<keyof CaseSummary, string>> = {
  sections: "NumberOfSections", visitedSections: "NumberOfVisitedSections", errors: "NumberOfErrors", warnings: "NumberOfWarnings",
  infos: "NumberOfInfos", notes: "NumberOfNotes", markedUnready: "NumberOfMarkedAsUnready", withOldData: "NumberOfNodesWithOldData",
};
export function projectCaseSummary(value: unknown): CaseSummary {
  expect(isNode(value), "Fallübersicht");
  return Object.fromEntries(Object.entries(COUNTERS).map(([name, key]) => {
    const count = value[key];
    expect(typeof count === "number" && Number.isInteger(count) && count >= 0 && count <= 65535, key);
    return [name, count];
  })) as unknown as CaseSummary;
}

export interface CaseOutlinePage {
  path: string; caption: string; navigationPath: string[]; kind: string; content: string;
  dialog?: string; hasData?: boolean; person?: string; note?: true;
}
/** Every page of the open case in the program's own order; `navigationPath` is the chain of tree captions. */
export function projectCaseOutline(outline: unknown): { modelVersion: string; current: string; pages: CaseOutlinePage[] } {
  expect(isNode(outline) && outline.node_type === "ROOT" && outline.path === "/", "Wurzel");
  const pages: CaseOutlinePage[] = [];
  const visit = (node: Node, navigation: readonly string[], depth: number) => {
    expect(depth <= 24 && pages.length <= 5000, "Tiefe oder Umfang");
    const path = node.path, type = text(node, "node_type"), info = node.content_info;
    expect(isCasePagePath(path) && isNode(info), "Seitenpfad");
    const kind = KINDS[type], content = CONTENTS[text(info, "type")];
    expect(kind && content, "Seitenart " + type);
    const chain = [...navigation, text(node, "caption")];
    const dialog = text(info, "dialog"), person = text(node, "person");
    expect(node.has_data === undefined || typeof node.has_data === "boolean", "has_data");
    pages.push({
      path, caption: text(node, "caption"), navigationPath: chain, kind, content,
      ...(dialog && { dialog }), ...(node.has_data !== undefined && { hasData: node.has_data }),
      ...(person && { person: person.replace(/^Person/u, "") }),
    });
    for (const child of children(node)) visit(child, chain, depth + 1);
  };
  for (const child of children(outline)) visit(child, [], 1);
  const current = text(outline, "selected");
  expect(current === "" || pages.some(page => page.path === current), "aktuelle Seite");
  return { modelVersion: text(outline, "version"), current, pages };
}

export interface CasePageField {
  path: string; type: string; label: string; value: string | boolean | null; writable: boolean;
  number?: number; unit?: string; options?: string[];
}
export interface CasePageTable {
  path: string; label: string; writable: boolean; columns: { name: string; caption: string }[];
  rows: { path: string; values: (string | boolean | null)[] }[];
}
export interface CasePageWarning { type: string; caption: string; message: string; path: string; target?: string }
export type CasePageContent =
  | { content: "dialog"; caption: string; dialog: string; fields: CasePageField[]; tables: CasePageTable[];
    links: { caption: string; target: string }[]; warnings: CasePageWarning[] }
  | { content: "guide"; topic: string; caption?: string }
  | { content: "filter"; caption: string; description: string;
    items: { path: string; caption: string; active: boolean; assigned: boolean; deactivatable: boolean }[] };

const writable = (node: Node) => node.is_writable === true && node.is_readonly !== true && node.is_disabled !== true;
function cellValue(node: Node): string | boolean | null {
  const type = text(node, "node_type");
  if (type === "CHECKBOX") { expect(typeof node.is_checked === "boolean", "Kontrollkästchen"); return node.is_checked; }
  if (!INPUTS[type] || type === "RADIOGROUP") return null;
  // A concealed entry is never part of a read.
  return text(node, "input_type") === "Password" ? null : text(node, "value");
}
function field(node: Node, label: string): CasePageField {
  const type = text(node, "node_type"), own = text(node, "caption"), path = text(node, "path");
  expect(path, "Feldpfad");
  const base = { path, type: INPUTS[type]!, label: own && label && own !== label ? label + ": " + own : own || label, writable: writable(node) };
  if (type === "RADIOGROUP") {
    const items = children(node).filter(item => item.node_type === "RADIOITEM");
    const checked = items.filter(item => item.is_checked === true);
    expect(items.length > 0 && checked.length <= 1, "Auswahlgruppe");
    return { ...base, value: checked.length ? text(checked[0]!, "caption") : null, options: items.map(item => text(item, "caption")) };
  }
  const unit = text(node, "units");
  const options = node.listitems;
  expect(options === undefined || (Array.isArray(options) && options.every(item => typeof item === "string")), "Auswahlliste");
  const concealed = text(node, "input_type") === "Password";
  return {
    ...base, value: cellValue(node),
    ...(!concealed && typeof node.current_value === "number" && Number.isFinite(node.current_value) && { number: node.current_value }),
    ...(unit && { unit }), ...(options && { options: options as string[] }),
  };
}
function warning(node: Node): CasePageWarning {
  const target = isNode(node.target) ? text(node.target, "content_path") : "";
  return {
    type: text(node, "validation_type"), caption: text(node, "caption"), message: text(node, "message"),
    path: text(node, "path"), ...(target && { target }),
  };
}

/** One page as the vendor model serialized it, whether it is open or not. */
export function projectCasePage(content: unknown): CasePageContent {
  expect(isNode(content), "Seiteninhalt");
  const schema = text(content, "$schema");
  if (schema === "./guide.schema.json") {
    // A list page carries the heading the program shows for it; other overview pages have none of their own.
    const first = Array.isArray(content.parameters) ? content.parameters[0] : undefined;
    const caption = isNode(first) ? text(first, "CaptionText").trim() : "";
    return { content: "guide", topic: text(content, "topic_name"), ...(caption && { caption }) };
  }
  if (schema === "./filter_items.schema.json") {
    return {
      content: "filter", caption: text(content, "caption").trim(), description: text(content, "description"),
      items: children(content, "filter_items").map(item => {
        expect(isCasePagePath(item.path), "Themenpfad");
        return {
          path: item.path, caption: text(item, "caption"), active: item.is_active === true,
          assigned: item.is_assigned === true, deactivatable: item.is_deactivatable === true,
        };
      }),
    };
  }
  expect(schema === "./dialog.schema.json" && content.node_type === "DIALOG", "Schema " + schema);
  const fields: CasePageField[] = [], tables: CasePageTable[] = [], links: { caption: string; target: string }[] = [];
  const warnings: CasePageWarning[] = [];
  let visited = 0;
  const visit = (node: Node, inherited: string, depth: number) => {
    expect(depth <= 48 && ++visited <= 20000, "Tiefe oder Umfang");
    const type = text(node, "node_type");
    const nested = children(node);
    // A group names its inputs through its own label line.
    const label = nested.find(child => child.node_type === "LABEL" && text(child, "caption"));
    const scope = type === "RADIOGROUP" || !label ? inherited : text(label, "caption");
    if (type === "VALIDATION") { warnings.push(warning(node)); return; }
    if (type === "TABLE") {
      const columns = children(node, "columns").map(column => ({ name: text(column, "name"), caption: text(column, "caption") }));
      expect(columns.length > 0 && columns.every(column => column.name), "Tabellenspalten");
      const rows: CasePageTable["rows"] = [];
      for (const row of nested) {
        expect(row.node_type === "TABLEROW", "Tabellenzeile");
        const cells = children(row);
        for (const cell of cells) if (cell.node_type === "VALIDATION") warnings.push(warning(cell));
        // The program keeps one empty row for the next entry; it holds no data.
        if (row.is_virtual === true) continue;
        rows.push({ path: text(row, "path"), values: columns.map(column => {
          const cell = cells.filter(candidate => candidate.name === column.name);
          expect(cell.length <= 1, "Tabellenzelle");
          return cell.length ? cellValue(cell[0]!) : null;
        }) });
      }
      tables.push({ path: text(node, "path"), label: inherited, writable: writable(node), columns, rows });
      return;
    }
    if (INPUTS[type]) { fields.push(field(node, inherited)); return; }
    if (type === "BUTTON" && isNode(node.target)) {
      const target = text(node.target, "navigation_path");
      const caption = text(node, "caption") || text(node, "description") || text(node, "tooltip") || inherited;
      if (isCasePagePath(target) && !links.some(link => link.target === target && link.caption === caption)) links.push({ caption, target });
    }
    for (const child of nested) visit(child, scope, depth + 1);
  };
  visit(content, "", 0);
  return { content: "dialog", caption: text(content, "caption").trim(), dialog: text(content, "name"), fields, tables, links, warnings };
}
