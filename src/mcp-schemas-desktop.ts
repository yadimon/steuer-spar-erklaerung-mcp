import { z } from "zod";
import {
  SSE_START_MODE,
  CASE_PAGE_PATH,
  CASE_SEARCH_TEXT,
  CASE_NOTE_TEXT,
  CASE_REF,
  BACKUP_REF,
  RESULT_REF,
  VERIFY_SOURCE_REF,
  SHA256,
  SSE_OPERATION_LIMITS,
  WINDOW_HANDLE,
  UI_OCCURRENCE,
} from "./operation-schema-primitives.js";


const CASE_PAGES = z.object({
  paths: z.array(CASE_PAGE_PATH).min(1).max(20).describe("1 bis 20 verschiedene Seitenpfade aus sse_case_outline"),
  hwnd: WINDOW_HANDLE.optional(),
}).strict();

export const SSE_MCP_DESKTOP_SCHEMAS = {
  "sse_desktop_start": z.object({
    caseRef: CASE_REF().optional().describe("Falldatei innerhalb des lokal konfigurierten Fallbereichs"),
    mode: SSE_START_MODE.optional().describe(
      "Startmodus: normal=Einkommensteuer, einur=Gewinnermittlung/EUER (Vorgabe), " +
      "einurvor=Gewinn-Erfassung des Folgejahres; bei einer .ESt-Datei immer normal explizit setzen",
    ),
    name: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional().describe("Desktopname aus ASCII-Buchstaben, Ziffern, _ oder -, Vorgabe 'SSEAuto'"),
    timeoutSec: z.number().int().min(3).max(90).optional().describe("Startwartezeit in Sekunden, Vorgabe 30"),
    exe: z.never().optional().describe("Nicht zulaessig; wird ausschliesslich in der lokalen API konfiguriert"),
  }).strict(),
  "sse_desktop_stop": z.object({
    save: z.boolean().optional().describe("Veraltet und gesperrt: stattdessen zuerst sse_save hashgebunden aufrufen"),
    discardChanges: z.boolean().optional().describe("Explizite Erlaubnis, ungespeicherte Aenderungen zu verwerfen und notfalls die eigene PID hart zu beenden"),
  }).strict(),
  "sse_desktop_status": z.object({}).strict(),
  "sse_page": z.object({ hwnd: WINDOW_HANDLE.optional() }).strict(),
  "sse_case_outline": z.object({
    under: CASE_PAGE_PATH.optional().describe("Nur diese Seite und ihre Unterseiten, als Pfad aus einer frueheren Gliederung"),
    withData: z.boolean().optional().describe("true: nur Seiten, die laut Programm Daten enthalten"),
    withNote: z.boolean().optional().describe("true: nur Seiten, die eine Notiz tragen"),
    text: CASE_SEARCH_TEXT.optional().describe(
      "Nur Seiten, auf denen dieser Text steht: in einer Beschriftung oder in einem eingetragenen Wert. Gross-/Kleinschreibung ist egal",
    ),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_case_read": CASE_PAGES,
  "sse_case_page_status": CASE_PAGES,
  "sse_case_explanations": CASE_PAGES,
  "sse_case_file_status": z.object({ hwnd: WINDOW_HANDLE.optional() }).strict(),
  "sse_case_content_versions": z.object({ hwnd: WINDOW_HANDLE.optional() }).strict(),
  "sse_case_page_topics": CASE_PAGES,
  "sse_case_page_activation": CASE_PAGES,
  "sse_case_filter_details": CASE_PAGES,
  "sse_case_file_version": z.object({ hwnd: WINDOW_HANDLE.optional() }).strict(),
  "sse_case_navigation_settings": z.object({ hwnd: WINDOW_HANDLE.optional() }).strict(),
  "sse_case_page_notes": CASE_PAGES,
  "sse_case_checker": z.object({ hwnd: WINDOW_HANDLE.optional() }).strict(),
  "sse_case_changes": z.object({ hwnd: WINDOW_HANDLE.optional() }).strict(),
  "sse_case_note_set": z.object({
    casePath: CASE_PAGE_PATH.describe("Pfad der offenen Seite aus sse_case_outline; eine andere Seite zuerst mit sse_goto und casePath oeffnen"),
    text: CASE_NOTE_TEXT.describe("Neuer Notiztext im Zeichensatz des Programms (Windows-1252), Zeilen mit Zeilenvorschub; leer entfernt die Notiz"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_positions": z.object({
    aktion: z.literal("list").optional().describe("Vorgabe und einzig zugelassene Aktion: 'list'"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_position_create": z.object({
    hwnd: WINDOW_HANDLE,
    expectedCaseRef: CASE_REF(),
    expectedCaseHash: SHA256(),
    backupRef: BACKUP_REF().describe("Bytegleiche Sicherung des aktuellen Disk-Stands"),
    name: z.string().min(1).max(80).regex(/^[^\r\n\t»«<>]+$/).refine(value => value === value.trim(), "Keine Rand-Leerzeichen")
      .describe("Eindeutige Bezeichnung der neu anzulegenden Einnahmenposition"),
    expectedPositions: z.array(z.object({
      name: z.string().min(1).max(80).describe("Exakter Name einer vorhandenen Position"),
      net: z.string().regex(/^-?(?:\d{1,3}(?:\.\d{3})*|\d+),\d{2}$/).describe("Exakt angezeigte Nettosumme, beispielsweise 100,00"),
    }).strict()).max(50).describe("Alle vorhandenen Positionen und exakten Nettosummen der sichtbaren Übersicht"),
  }).strict(),
  "sse_export_csv": z.object({
    resultRef: RESULT_REF().optional().describe("Neuer oder vorhandener leerer Ergebnisordner fuer den CSV-Export"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_collect": z.object({
    resultRef: RESULT_REF().optional().describe("Zieldatei .json; ohne Angabe kommt alles in die Antwort"),
    maxPages: z.number().int().min(1).max(5).optional().describe("Hoechstzahl des Diagnose-Segments, Vorgabe 3, Maximum 5"),
    hwnd: WINDOW_HANDLE.optional(),
  }).strict(),
  "sse_verify": z.object({
    sourceRef: VERIFY_SOURCE_REF().describe("Referenz der mit sse_collect erzeugten JSON-Datei"),
    expectedSourceHash: SHA256().describe(
      "Exakter dateiHash aus sse_collect; bindet den geprueften Inhalt gegen parallele Aenderungen",
    ),
    allowIncompleteSource: z.boolean().optional().describe(
      "Vorgabe false. True erlaubt nur einen klar gekennzeichneten Teilstandsabgleich ohne Gesamturteil.",
    ),
    erwartungen: z
      .array(z.object({
        seite: z.string().describe("Exakte Seitenueberschrift im gesammelten Teilstand"),
        label: z.string().describe("Exakte Feld- oder Zeilenbeschriftung"),
        wert: z.string().describe("Exakt erwarteter formatierter Wert"),
        seiteOccurrence: UI_OCCURRENCE.optional(),
        labelOccurrence: UI_OCCURRENCE.optional(),
      }).strict()).min(1).max(SSE_OPERATION_LIMITS.verifyExpectations)
      .describe("Sollwerte; Occurrence nur verwenden, wenn der vorige Lauf konkrete Mehrdeutigkeit meldete"),
  }).strict(),
} as const;
