import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { QtNativeTransportError } from "./qt-native-client.js";
import { pageReader, type PageRead, type PageSnapshot } from "./qt-native-extra-common.js";
import {
  containerDescendants, dirtyState, findContainerNode, psEquals, resultDetailsFromNodes, transmissionName, WERTE_INFO_TITLE,
} from "./qt-native-projections.js";

export const VALUE_TABLE_SUFFIX = "obj_Wertetabelle";
const TABLE = VALUE_TABLE_SUFFIX;
const catalogEntry = z.object({ title: z.literal(WERTE_INFO_TITLE), role: z.literal("nonmodal-result-window") });

/** Identify the displayed columns by their exact visible cell IDs. Model columns may be hidden or reordered. */
function modelRows(snapshot: PageSnapshot) {
  const table = findContainerNode(snapshot.nodes, TABLE, "Table");
  const proof = snapshot.tableProof;
  if (!table || !proof?.complete || !proof.rowCount) return undefined;
  if (proof.tableRid !== table.rid || proof.tableAid !== table.aid || proof.hiddenRows.length
    || proof.columnCount - proof.hiddenColumns.length !== 4) {
    throw new QtNativeTransportError("Die Werte-Info entspricht nicht dem gebundenen Tabellenmodell.", "native-incomplete");
  }
  const positions = new Map<string, { row: number; column: number }>();
  for (const row of proof.rows) {
    row.rids.forEach((rid, column) => positions.set(rid, { row: row.row, column }));
  }
  const visible = new Map<number, number[]>();
  const cells = containerDescendants(snapshot.nodes, TABLE, "DataItem", "Table");
  for (const cell of cells) {
    if (cell.w <= 0 || cell.h <= 0) continue;
    const pos = positions.get(cell.rid);
    if (!pos || proof.hiddenColumns.includes(pos.column) || proof.rows[pos.row]!.names[pos.column] !== cell.name) {
      throw new QtNativeTransportError("Eine sichtbare Zelle widerspricht dem Werte-Info-Modell.", "native-incomplete");
    }
    const columns = visible.get(pos.row) ?? [];
    columns.push(pos.column);
    visible.set(pos.row, columns);
  }
  const order = [...visible.values()].find(columns => columns.length === 4);
  if (!order) return undefined;
  for (const columns of visible.values()) {
    if (columns.some((column, i) => i > 0 && order.indexOf(column) <= order.indexOf(columns[i - 1]!))) {
      throw new QtNativeTransportError("Die Spaltenfolge der Werte-Info ist nicht eindeutig.", "native-incomplete");
    }
  }
  return proof.rows.map(row => order.map(column => row.names[column]!));
}

/** A complete-looking viewport may only show a fraction of the comparison grid. */
export function resultDetailsFromGrid(snapshot: PageSnapshot) {
  const rows = modelRows(snapshot);
  const result = resultDetailsFromNodes(snapshot.nodes, snapshot.stats, true, rows);
  if (!rows) {
    result.vollstaendig = false;
    result.vertikalUnvollstaendig = (snapshot.tableProof?.rowCount ?? 0) > result.anzahl;
  }
  return result;
}

export async function currentWindow(read: PageRead) {
  const { owned } = await read.windows();
  const windows = owned.filter(window => psEquals(window.title, WERTE_INFO_TITLE));
  if (windows.length > 1) throw new QtNativeTransportError("Die Werte-Info ist nicht eindeutig.", "ambiguous");
  const window = windows[0];
  if (window && (window.minimized || window.hung || window.title !== WERTE_INFO_TITLE)) {
    throw new QtNativeTransportError("Die Werte-Info ist nicht erreichbar.", "window-obstructed");
  }
  return window;
}

export async function openResultWindow(read: PageRead, snapshot: PageSnapshot) {
  const targets = snapshot.nodes.filter(node => node.type === "Button" && node.aid.endsWith(".hoverBtnMehrDetails"));
  const button = targets[0];
  if (targets.length !== 1 || !button?.on || !button.w || !button.h || transmissionName(button.name)) {
    throw new QtNativeTransportError("Der Mehr-Details-Schalter der Ergebnisanzeige ist nicht eindeutig erreichbar.", "precondition-failed");
  }
  const result = await read.change("accessibility_action", {
    expectedRootHwnd: snapshot.hwnd, action: "press", rid: button.rid, aid: button.aid, expectedName: button.name,
  });
  if (result.rid !== button.rid || result.aid !== button.aid || result.action !== "press" || result.name !== button.name) {
    throw new QtNativeTransportError("Die Quittung bezeichnet einen anderen Mehr-Details-Schalter.", "native-contract");
  }
}

/** Observe the nonmodal tool's appearance and table population. The button is dispatched at most once. */
export const executeQtNativeResultDetails = pageReader(async (read, args) => {
  if (!catalogEntry.safeParse(read.profile.pageObjectsCatalog.windows.resultComparison).success) {
    throw new QtNativeTransportError("Das Fenster der Werte-Info fehlt im Produktprofil.", "invalid-catalog");
  }
  let window = await currentWindow(read);
  const geoeffnet = !window;
  if (!window && args.openIfNeeded === false) {
    throw new QtNativeTransportError("Werte-Info ist nicht offen. openIfNeeded=true verwenden oder rechts unten Mehr Details aufklappen.",
      "precondition-failed");
  }
  const before = await read.snapshot();
  const dirty = dirtyState(before.nodes);
  if (!window) {
    if (dirty === null) throw new QtNativeTransportError("Speicherstatus ist vor dem Öffnen nicht nachgewiesen.", "precondition-failed");
    await openResultWindow(read, before);
  }
  const deadline = performance.now() + Math.min(read.budget(), 8000);
  let snapshot: PageSnapshot | undefined;
  let details: ReturnType<typeof resultDetailsFromGrid> | undefined;
  do {
    if (!window) window = await currentWindow(read);
    if (window) {
      snapshot = await read.snapshot(window.title, TABLE);
      if (snapshot.hwnd !== window.hwnd) throw new QtNativeTransportError("Die Werte-Info hat das Fenster gewechselt.", "stale-window");
      details = resultDetailsFromGrid(snapshot);
      if (!geoeffnet || details.vollstaendig || details.vergleichsInvariantFehler.length) break;
    }
    await delay(Math.min(50, read.budget()), undefined, { signal: read.signal });
  } while (performance.now() < deadline);
  if (!window || !snapshot || !details || (geoeffnet && !details.verfuegbar)) {
    throw new QtNativeTransportError("Die Werte-Info wurde nicht mit einer gebundenen Vergleichstabelle geöffnet.", "postcondition-failed");
  }
  if (geoeffnet && dirtyState((await read.snapshot()).nodes) !== dirty) {
    throw new QtNativeTransportError("Der Speicherstatus hat sich beim Öffnen verändert.", "postcondition-failed");
  }
  const { uiaKopfzeilen, zeilen, anzahl, vollstaendig, fingerprint, unvollstaendigeZeilen,
    nichtPositionierteZellenAnzahl, kopfVollstaendig, vergleichsInvariantGeprueft, vergleichsInvariantFehler,
    vertikalUnvollstaendig } = details;
  return {
    ok: true, geoeffnet, fenster: { hwnd: window.hwnd, title: window.title, w: snapshot.windowRect.w, h: snapshot.windowRect.h },
    spalten: { beobachteterWert: "Beobachteter Wert", aktuell: "Aktuell",
      festgehalten: "Festgehaltener Vergleichswert", differenz: "Differenz", uiaKopfzeilen },
    zeilen, anzahl, vollstaendig, fingerprint,
    unvollstaendigeZeilen, nichtPositionierteZellenAnzahl, kopfVollstaendig, vergleichsInvariantGeprueft, vergleichsInvariantFehler,
    vertikalUnvollstaendig,
    hinweis: "Festgehalten ist der Vergleichsstand der Was-waere-wenn-Ansicht; Differenz zeigt Aktuell minus Vergleichsstand.",
  };
});
