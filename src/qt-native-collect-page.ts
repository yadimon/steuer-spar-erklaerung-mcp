import type { ProductProfile } from "./product-profiles.js";
import { destructiveAction } from "./qt-native-action-policy.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { qtNativeContentBounds, qtNativeHeading } from "./qt-native-pages.js";
import { byPosition, psEquals, qtNativeFieldCaption, transmissionName, type ForeignWindowScope } from "./qt-native-projections.js";
import type { QtSnapshotNode } from "./qt-native-snapshot.js";

type Field = { label: string; wert: string | null; ro: boolean | null };
export interface CollectPage {
  nr: number;
  ueberschrift: string;
  ueberschriftQuelle: string;
  ausgeschlosseneFenster: ForeignWindowScope[];
  felder: Field[];
  tabelle: { kopf: string[]; zeilen: string[][] } | null;
}

// Collect uses column-aligned string arrays, while page returns a flat list of
// visible cells. Preserve the first header of a near-duplicate pair, the first
// cell's Y as the row anchor, and the leftmost column in a distance tie.
function table(nodes: readonly QtSnapshotNode[]) {
  const headers: QtSnapshotNode[] = [];
  for (const node of nodes.filter(n => n.type === "Header" && n.name && n.w > 0).sort((a, b) => a.x - b.x)) {
    if (!headers.length || node.x - headers.at(-1)!.x > 8) headers.push(node);
  }
  const rows: string[][] = [];
  let y = 0, row: string[] | undefined;
  const flush = () => {
    if (row?.some(value => value.trim() && value !== "0,00")) rows.push(row);
  };
  for (const cell of nodes.filter(n => n.type === "DataItem" && n.w > 0).sort(byPosition)) {
    if (!row || Math.abs(cell.y - y) > 10) {
      flush();
      y = cell.y;
      row = Array<string>(Math.max(1, headers.length)).fill("");
    }
    let best = 0, distance = Infinity;
    for (const [index, header] of headers.entries()) {
      const current = Math.abs(cell.x - header.x);
      if (current < distance) { best = index; distance = current; }
    }
    row[best] = cell.name;
  }
  flush();
  return rows.length ? { kopf: headers.map(n => n.name), zeilen: rows } : null;
}

/** Project only the bound window. Its excluded tool windows are metadata. */
export function collectPage(
  nr: number, nodes: QtSnapshotNode[], excluded: ForeignWindowScope[], rect: { x: number; w: number }, profile: ProductProfile,
): CollectPage {
  const { minX, maxX } = qtNativeContentBounds(nodes, rect);
  const within = (node: QtSnapshotNode) => node.x >= minX && node.x <= maxX;
  const texts = nodes.filter(n => n.type === "Text" && n.name && within(n));
  const felder: Field[] = [];
  for (const field of nodes.filter(n => (n.type === "Edit" || n.type === "ComboBox") && within(n)).sort(byPosition)) {
    const label = qtNativeFieldCaption(field, texts);
    if (label) felder.push({ label, wert: field.val, ro: field.ro });
  }
  // A computed sum is meaningful only if it is the sole text to the right.
  for (const label of texts.sort(byPosition)) {
    const right = texts.filter(n => Math.abs(n.y - label.y) <= 12 && n.x > label.x);
    if (right.length === 1 && /^-?[\p{Nd}.]+,\p{Nd}{2}$/u.test(right[0]!.name)) {
      felder.push({ label: label.name, wert: right[0]!.name, ro: true });
    }
  }
  const heading = qtNativeHeading(nodes, profile);
  return { nr, ueberschrift: heading || `(ohne Ueberschrift ${nr})`,
    ueberschriftQuelle: heading === null ? "nicht-gefunden" : "clientHeader",
    ausgeschlosseneFenster: excluded, felder, tabelle: table(nodes) };
}

const footerPath = ".centralWidget.SearchSplitter.TopLevelHSplitter.RedThreadContent.ClientFrameSSE.ClientFooterSSE";

/** Only the unique, visible footer button may advance a collection. Other
 * controls with a similar label must never become evidence of a branch end. */
export function collectForward(nodes: QtSnapshotNode[], rootAid: string | undefined, heading: string | null) {
  const buttons = nodes.filter(n => n.type === "Button" && psEquals(n.name, "Weiter"));
  const next = buttons[0];
  if (!buttons.some(n => n.on)) return undefined;
  const footers = nodes.filter(n => n.aid === rootAid + footerPath);
  const footer = footers[0];
  if (!rootAid || !heading || !next || !next.on || buttons.length !== 1 || next.name !== "Weiter"
    || !next.w || !next.h || footers.length !== 1 || !footer?.on || footer.type !== "Group"
    || next.p !== footer.i || next.aid !== footer.aid + ".HoverButton"
    || [next.aid, next.name, heading].some(text => transmissionName(text) || destructiveAction(text))) {
    throw new QtNativeTransportError("Weiter ist nicht eindeutig an die freigegebene Fußleiste gebunden.", "stale-navigation");
  }
  return next;
}
