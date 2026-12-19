import { z } from "zod";
import { GOTO_CASE_PATH, NAVIGATION_PATH } from "./operation-schema-goto.js";
import {
  RESULT_REF,
  SSE_OPERATION_LIMITS,
  WINDOW_HANDLE,
  UI_WAIT_MS,
  UI_OCCURRENCE,
  UI_COORDINATE,
  GOTO_MAX_STEPS,
  TABLE_MAX_ROWS,
  SNAPSHOT_MAX_NODES,
} from "./operation-schema-primitives.js";

/** Explicit getter namespaces never reinterpret a reference from another backend. */
function refineGetValueNamespace(value: Record<string, unknown>, context: z.RefinementCtx): void {
  if (![value.name, value.aid, value.rid].some(selector => typeof selector === "string" && selector !== "")) context.addIssue({
    code: z.ZodIssueCode.custom, message: "sse_get_value braucht einen Bezeichner: name, aid, rid.",
  });
  if (value.contains === true && !value.name) context.addIssue({
    code: z.ZodIssueCode.custom, path: ["contains"], message: "contains=true ist nur zusammen mit 'name' erlaubt.",
  });
  if (value.selectorNamespace === "qt-object" && !value.aid && !value.rid) context.addIssue({
    code: z.ZodIssueCode.custom, message: "selectorNamespace:qt-object erfordert einen vollstaendigen objectName als aid oder eine qt:-RID.",
  });
  if (typeof value.rid !== "string" || !value.rid || value.selectorNamespace === undefined) return;
  const prefix = value.selectorNamespace === "uia" ? "42." : "qt:";
  if (!value.rid.startsWith(prefix)) context.addIssue({
    code: z.ZodIssueCode.custom, path: ["rid"],
    message: `selectorNamespace:${value.selectorNamespace} erfordert eine ${prefix}-Referenz.`,
  });
}

const FOCUSLESS_ROW_ONLY = z.boolean().optional().describe(
  "Nur Qt ohne Vordergrundwechsel und physische Eingabe. Kein Worker-Aufruf.",
);

const TABLE_COMBO_EXPECTED_BEFORE = z.record(
  z.string().regex(/^(?:0|[1-9][0-9]{0,2})$/u),
  z.string(),
).refine(
  (value) => Object.keys(value).length <= SSE_OPERATION_LIMITS.tableValues,
  `Hoechstens ${SSE_OPERATION_LIMITS.tableValues} ComboBox-Vorwerte`,
).describe(
  "Erwarteter semantischer Vorwert je 0-basierter ComboBox-Spalte, z. B. {'3':'Noch nicht zugeordnet'}; fuer jede im Produktprofil typisierte und geaenderte ComboBox Pflicht",
);

export const SSE_MCP_UI_SCHEMAS = {
  "sse_tree_top": z.object({
    steps: z.number().int().min(1).max(80).optional().describe("Mausradschritte des UIA-Workers, Vorgabe 40. Das Qt-Backend springt direkt an den Anfang"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_tree_scroll": z.object({
    direction: z.enum(["up", "down"]).optional().describe("Vorgabe 'down'"),
    steps: z.number().int().min(1).max(80).optional().describe("Rollschritte, Vorgabe 8. Das Qt-Backend nutzt die eingestellte Zeilenzahl pro Mausradschritt"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_goto": z.object({
    navigationPath: NAVIGATION_PATH.optional(),
    casePath: GOTO_CASE_PATH.optional(),
    name: z.string().optional().describe("Ueberschrift der Zielseite, z. B. 'Einnahmen: Freiberufler'"),
    pageId: z.string().min(1).max(200).optional().describe(
      "Bevorzugte stabile pageId aus sse_page_objects; erkennt auch dynamische nummerierte Ueberschriften",
    ),
    maxSteps: GOTO_MAX_STEPS.optional().describe(
      "Obergrenze der Blaetterschritte; das automatische Budget (Abstand plus Reserve) wird nie ueberschritten, maximal 200",
    ),
    direction: z.enum(["Weiter", "Zurück"]).optional().describe(
      "Richtung fest vorgeben. 'Weiter' folgt dem Blaetterpfad, 'Zurück' dem Seitenverlauf der Sitzung und " +
      "wird dann nicht gegen den Pfad geprueft",
    ),
    useSearch: z.boolean().optional().describe(
      "Globale Qt-Suche zuerst versuchen; Vorgabe true. Auf verstecktem Desktop fuer einen rein linearen Lauf false setzen.",
    ),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_table_read": z.object({
    readMode: z.literal("grid").optional().describe(
      "Expliziter reiner UIA-Grid-Leser: alle bereitgestellten Modellkoordinaten ohne Fokuswechsel oder Eingabe. "
      + "Zwei gleiche Beobachtungen, kein atomarer Snapshot. Einschliesslich Leer-/Eingabezeilen; "
      + "maxRows begrenzt rohe Modellzeilen. Nicht mit noKeys:false kombinieren.",
    ),
    maxRows: TABLE_MAX_ROWS.optional().describe("Leselimit, Vorgabe 200, maximal 1000: UIA-Cursorschritte, rohe Grid-Modellzeilen oder Ausgabezeilen beim nativen Qt-Zugriff"),
    noKeys: z.boolean().optional().describe(
      "Ohne Angabe oder mit true liest der native Qt-Zugriff das Modell ohne Eingabe und Fokuswechsel; "
      + "ein UIA-Zugriff mit true liefert nur sichtbare Zeilen. Explizites false fordert den gebundenen "
      + "UIA-Cursorlauf mit Vordergrund-, Eingabe- und Tabellenpruefungen an und macht die letzte Zeile sichtbar.",
    ),
    sumLabel: z.string().optional().describe("Bei mehreren Tabellen: Beschriftung der zugehoerigen Kontrollsumme"),
    sumOccurrence: UI_OCCURRENCE.optional().describe("1-basierte Position der Kontrollsumme; Vorgabe 1"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_table_add": z.object({
    focuslessOnly: FOCUSLESS_ROW_ONLY,
    expectedPage: z.string().describe("Exakte aktuelle Seitenueberschrift"),
    werte: z.array(z.string()).min(1).max(SSE_OPERATION_LIMITS.tableValues).describe(
      "Werte in Spaltenreihenfolge ab der ERSTEN Spalte, maximal 100 Spalten. Die Reihenfolge steht in " +
      "'kopf' von sse_table_read; fuehrende Spalten wie eine automatische 'Nr.' bleiben leer ('') und " +
      "duerfen nicht weggelassen werden - sonst rutscht jeder Wert eine Spalte nach links. Eine im " +
      "Produktprofil typisierte ComboBox wird auch als UIA-DataItem nur ueber eine exakt popupgebundene " +
      "SelectionItem-Option gesetzt, niemals per ValuePattern-Text",
    ),
    comboExpectedBefore: TABLE_COMBO_EXPECTED_BEFORE.optional(),
    sumLabel: z.string().describe("Beschriftung der eindeutigen Kontrollsumme"),
    sumOccurrence: UI_OCCURRENCE.optional().describe("1-basierte Position bei mehrfacher Summenbeschriftung; Vorgabe 1"),
    expectedBefore: z.string().describe("Exakter Summenwert vor dem Anlegen"),
    expectedAfter: z.string().optional().describe(
      "Optional: exakter Summenwert nach dem Anlegen. Ohne diese Angabe genuegt, dass die Kontrollsumme " +
      "sich bewegt hat - sie bindet die Zeile an die richtige Tabelle, und jede Zelle wird ohnehin einzeln " +
      "zurueckgelesen. Die Vorhersage verlangt, SSEs Rechnung nachzubilden: Die Seitensumme addiert netto, " +
      "nicht brutto. Wer sie liefert, wird strenger geprueft",
    ),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_table_add_rows": z.object({
    focuslessOnly: FOCUSLESS_ROW_ONLY,
    expectedPage: z.string().describe("Exakte aktuelle Seitenueberschrift"),
    zeilen: z.array(z.object({
      werte: z.array(z.string()).min(1).max(SSE_OPERATION_LIMITS.tableValues).refine(
        (werte) => werte.some((wert) => wert !== ""),
        "Jede Zeile braucht mindestens einen zu schreibenden Wert.",
      ).describe(
        "Werte dieser Zeile in Spaltenreihenfolge ab der ERSTEN Spalte ('kopf' aus sse_table_read); " +
        "fuehrende Spalten wie eine automatische 'Nr.' bleiben leer ('') und duerfen nicht weggelassen werden",
      ),
    }).strict()).min(1).max(SSE_OPERATION_LIMITS.tableAppendRows).describe(
      `Eine bis ${SSE_OPERATION_LIMITS.tableAppendRows} neue Zeilen in der gewuenschten Reihenfolge`,
    ),
    sumLabel: z.string().describe("Beschriftung der eindeutigen Kontrollsumme"),
    sumOccurrence: UI_OCCURRENCE.optional().describe("1-basierte Position bei mehrfacher Summenbeschriftung; Vorgabe 1"),
    expectedBefore: z.string().describe("Exakter Summenwert vor dem Anlegen"),
    expectedAfter: z.string().optional().describe(
      "Optional: exakter Summenwert nach ALLEN Zeilen. Die Seitensumme addiert netto, nicht brutto. " +
      "Qt prueft die Vorgabe vor der ersten Aenderung. Bei Abbruch Tabelle neu lesen, Teilstand moeglich.",
    ),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_table_update": z.object({
    focuslessOnly: FOCUSLESS_ROW_ONLY,
    expectedPage: z.string().describe("Exakte aktuelle Seitenueberschrift"),
    text: z.string().describe("Eindeutiger vorhandener Zelltext der Zielzeile"),
    targetRid: z.string().optional().describe(
      "Frische Runtime-ID der Zielzelle aus sse_table_add oder sse_table_update; bindet bei gleichem Text exakt",
    ),
    werte: z.array(z.string().nullable()).min(1).max(SSE_OPERATION_LIMITS.tableValues).describe(
      "Neue Werte in sichtbarer Spaltenreihenfolge; null ueberspringt, true/false setzt Toggle-Zellen; " +
      "profilierte Tabellen-ComboBoxen werden auch als UIA-DataItem nur ueber eine exakt popupgebundene " +
      "SelectionItem-Option gesetzt",
    ),
    comboExpectedBefore: TABLE_COMBO_EXPECTED_BEFORE.optional(),
    sumLabel: z.string().describe("Beschriftung der Kontrollsumme, z. B. 'Summe'"),
    sumOccurrence: UI_OCCURRENCE.optional().describe(
      "1-basierte Position von oben, falls das Summenlabel mehrfach vorkommt; Vorgabe 1",
    ),
    expectedBefore: z.string().describe("Exakter Summenwert vor der Aktualisierung"),
    expectedAfter: z.string().describe("Exakter Summenwert nach der Aktualisierung"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_table_delete": z.object({
    focuslessOnly: FOCUSLESS_ROW_ONLY,
    expectedPage: z.string().describe("Exakte aktuelle Seitenueberschrift"),
    text: z.string().describe("Eindeutiger Text einer Zelle der zu loeschenden Zeile"),
    targetRid: z.string().optional().describe(
      "Frische Runtime-ID der Zielzelle aus sse_table_update; bindet bei gleichem Text exakt",
    ),
    sumLabel: z.string().describe("Beschriftung der Kontrollsumme, z. B. 'Summe der Einnahmen'"),
    sumOccurrence: UI_OCCURRENCE.optional().describe(
      "1-basierte Position von oben, falls dasselbe Summenlabel mehrfach vorkommt",
    ),
    expectedBefore: z.string().describe("Exakter Wert der Kontrollsumme vor dem Loeschen, z. B. '89.340,00'"),
    expectedAfter: z.string().describe("Exakter Wert der Kontrollsumme nach dem Loeschen, z. B. '83.940,00'"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_menu": z.object({
    name: z.string().optional().describe("z. B. 'Extras'"),
    alle: z.boolean().optional().describe("true liest alle Hauptmenues samt Eintraegen in einem Aufruf; nicht zusammen mit name"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_menu_click": z.object({
    name: z.string().describe("Exakter sichtbarer Menueeintrag aus sse_menu"),
    waitMs: UI_WAIT_MS.optional(),
    acknowledgeDestructive: z.boolean().optional().describe("Fuer einen lokal destruktiv benannten Menueeintrag bewusst einmalig true"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_menu_close": z.object({
    name: z.string().optional().describe("Optional das geoeffnete Hauptmenue, z. B. 'Datei'"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_ui_state": z.object({
    hwnd: WINDOW_HANDLE.optional(),
    previousFingerprint: z.string().regex(/^[A-Fa-f0-9]{64}$/).optional().describe(
      "stateFingerprint des vorherigen sse_ui_state; liefert changedSince ohne den alten Zustand erneut zu uebertragen",
    ),
  }).strict(),
  "sse_dismiss": z.object({ hwnd: WINDOW_HANDLE.optional() }).strict(),
  "sse_screenshot": z.object({
    hwnd: WINDOW_HANDLE.optional().describe("Fensterhandle; ohne Angabe wird automatisch gewaehlt (Dialog vor Hauptfenster)"),
    resultRef: RESULT_REF().describe("Zieldatei .png im konfigurierten Ergebnisbereich"),
    includeImage: z.boolean().optional().describe("Bild zusaetzlich als Base64 mitliefern (Vorgabe: nein)"),
  }).strict(),
  "sse_read_page": z.object({
    hwnd: WINDOW_HANDLE.optional(),
    expectedPage: z.string().min(1).max(16384).optional().describe("Nur mit form=true. Exakte Seitenüberschrift prüfen."),
    form: z.boolean().optional().describe("Qt-Formularstruktur und Prüfzustände der aktuellen Seite anstelle von Bildschirmzeilen lesen. Ohne minX und maxX."),
    includeValues: z.boolean().optional().describe("Nur mit form=true. Feldwerte, Leerzustand, Auswahl und Häkchen einbeziehen. Vorgabe ist false."),
    minX: UI_COORDINATE.optional().describe("Linke Grenze ueberschreiben (sonst automatisch: rechts vom Navigationsbaum)"),
    maxX: UI_COORDINATE.optional().describe("Rechte Grenze ueberschreiben (sonst automatisch: links von der Hilfespalte)"),
  }).strict(),
  "sse_read_table": z.object({ hwnd: WINDOW_HANDLE.optional() }).strict(),
  "sse_snapshot": z.object({
    hwnd: WINDOW_HANDLE.optional(),
    toolWindow: z.string().min(1).max(64).optional().describe(
      "Nichtmodales Katalogfenster statt Hauptfenster lesen: receiptManager (BelegManager), "
      + "taxTips (Steuer-Spar-Tipps), resultComparison (Werte-Info). Nur lesen. Ohne Auswahl koennen "
      + "Geometrie und Knotenbudget den Teilbaum begrenzen.",
    ),
    types: z.array(z.string()).max(SSE_OPERATION_LIMITS.snapshotTypes).optional().describe("Nur diese Steuerelementtypen, z. B. ['Button','Edit']; maximal 50"),
    namedOnly: z.boolean().optional().describe("Nur Elemente mit Beschriftung"),
    maxNodes: SNAPSHOT_MAX_NODES.optional().describe("Maximale Knotenzahl; Vorgabe 4000, Maximum 5000"),
  }).strict(),
  "sse_snapshot_compare": z.object({
    hwnd: WINDOW_HANDLE.optional(),
    repetitions: z.number().int().min(1).max(10).optional().describe(
      "Unmittelbare Legacy/Bulk-Vergleichspaare im selben Worker; Vorgabe 3, mindestens ein exaktes Paar ist fuer Paritaet erforderlich",
    ),
  }).strict(),
  "sse_accessibility_probe": z.object({
    hwnd: WINDOW_HANDLE.optional(),
    rid: z.string().optional().describe("RuntimeId aus einem unmittelbar vorherigen Snapshot"),
    aid: z.string().optional().describe("AutomationId oder eindeutiges Endstueck"),
    name: z.string().optional().describe("Exakte sichtbare Beschriftung"),
    contains: z.boolean().optional().describe("Teilstringsuche fuer name statt exakter Uebereinstimmung"),
    type: z.string().optional().describe("Optionaler UIA-Steuerelementtyp"),
    maxDepth: z.number().int().min(1).max(10).optional().describe("Maximale RawView-Tiefe; hoechstens 10"),
    maxNodes: z.number().int().min(1).max(500).optional().describe("Maximale Zahl untersuchter RawView-Knoten"),
    includePatterns: z.boolean().optional().describe("Unterstuetzte UIA-Muster mitliefern"),
    includeRaw: z.boolean().optional().describe("Begrenzten UIA-RawView-Unterbaum mitliefern"),
    includeMsaa: z.boolean().optional().describe("Begrenzte MSAA-Punktprobe mitliefern"),
  }).strict(),
  "sse_find": z.object({
    scope: z.enum(["navigation", "current", "commands"]).optional().describe(
      "Nur Qt. navigation liest alle geladenen Zweige, current nur den aktuellen Pfad mit Sichtbarkeit, commands bekannte Werkzeuge und Kontextaktionen.",
    ),
    includeStatus: z.boolean().optional().describe("Nur navigation und current. Liest Datenstand, Markierung, Besuch und Notiz- und Erläuterungskennzeichen je Abschnitt."),
    offset: z.number().int().min(0).max(4096).optional().describe("Nur für Qt-Kataloge. Mit nextOffset dieselbe Suche fortsetzen."),
    name: z.string().optional().describe("Beschriftung des Elements"),
    aid: z
      .string()
      .optional()
      .describe(
        "AutomationId, z. B. '.MainToolBar.QWidget.SearchSSE.QLineEdit'. Stabiler als der Name; " +
        "Endstueck genuegt. Unbeschriftete Felder sind nur so adressierbar.",
      ),
    contains: z.boolean().optional().describe("Teilstringsuche statt exakt"),
    type: z.string().optional().describe("Auf Steuerelementtyp einschraenken, z. B. 'Button'"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_get_value": z.object({
    selectorNamespace: z.enum(["uia", "qt-object"]).optional().describe(
      "uia: Windows-Accessibility-Selektor; qt-object: exakter QObject-objectName oder frische qt:-RID, braucht Qt-Backend; ohne Feld gilt das bisherige Routing",
    ),
    name: z.string().optional().describe("Exakte sichtbare Beschriftung des Zielfelds"),
    aid: z.string().optional().describe("UIA: AutomationId oder eindeutiges Endstueck; qt-object: vollstaendiger beobachteter objectName"),
    rid: z.string().optional().describe("Frische UIA-RuntimeId (42.) oder QObject-Referenz (qt:), passend zum gewaehlten Namensraum"),
    type: z.string().optional().describe("Optionaler UIA-Steuerelementtyp, z. B. 'Edit'"),
    contains: z.boolean().optional().describe("Teilstringsuche fuer name statt exakter Uebereinstimmung"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
} as const;

export const SSE_API_GET_VALUE_SCHEMA = SSE_MCP_UI_SCHEMAS.sse_get_value.superRefine(refineGetValueNamespace);
