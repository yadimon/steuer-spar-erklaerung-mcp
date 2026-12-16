import { z } from "zod";

const text = z.string().max(16384);
const quantity = z.number().int().min(0).max(100000);
const valid = z.boolean().nullable().describe("Lokaler SSE-Prüfzustand, null bei Unkenntnis.");
const structural = z.string().max(1024)
  .regex(/^[A-Za-z_][A-Za-z0-9_+-]*(?:\.(?:[A-Za-z_][A-Za-z0-9_+-]*|\([0-9]{1,6}\)))*$/u)
  .refine(name => !/\d{7}/u.test(name));
const widget = {
  objectName: z.string().min(3).max(1024).regex(/^\/\./u)
    .refine(name => structural.safeParse(name.slice(2)).success && !/kommentar|notiz|bemerkung/iu.test(name))
    .describe("Qt-Objektname im Dialog"),
  nodeName: structural.nullable().describe("Bestätigter Pfad zum SSE-Knoten"),
  enabled: z.boolean().describe("Aktiviert"),
  inViewport: z.boolean().describe("Im sichtbaren Bereich"),
  contentIsValid: valid,
};
const field = z.object({
  ...widget,
  type: z.enum(["Edit", "TextEdit", "ComboBox", "CheckBox", "RadioButton", "SpinBox"]).describe("Feldtyp"),
  label: text.nullable().describe("Feldbeschriftung"),
  group: text.nullable().describe("Gruppenbeschriftung"),
  readOnly: z.boolean().describe("Schreibgeschützt"),
  acceptableInput: z.boolean().nullable().describe("Qt-Eingabeprüfung, null falls unbekannt"),
  hasValidator: z.boolean().describe("Qt-Validator vorhanden"),
  hasInputMask: z.boolean().describe("Eingabemaske vorhanden"),
  maxLength: z.number().int().min(0).max(2147483647).nullable().describe("Textgrenze"),
  optionCount: quantity.nullable().describe("Anzahl der Auswahloptionen"),
  value: text.nullable().optional().describe("Feldinhalt"),
  empty: z.boolean().nullable().optional().describe("Text ist leer"),
  checked: z.union([z.boolean(), z.literal("mixed")]).nullable().optional().describe("Schaltzustand"),
  currentIndex: z.number().int().min(-1).max(99999).nullable().optional().describe("Auswahlindex ab 0, -1 ohne Auswahl"),
}).strict();
const table = z.object({
  ...widget,
  modelRows: quantity.describe("Zeilen im Qt-Modell"),
  modelColumns: z.number().int().min(0).max(256).describe("Spalten im Qt-Modell"),
  headers: z.array(text).max(256).describe("Spaltentitel"),
  rowsMayIncludePlaceholders: z.literal(true).describe("Die Modellgröße kann Summen- und Eingabezeilen enthalten."),
}).strict().refine(row => row.headers.length === row.modelColumns);

const data = z.object({
  dialogNodeName: structural.nullable().describe("SSE-Knoten des Dialogs"),
  dialogContentValid: valid,
  uncovered: quantity.describe("Geschützte oder nicht unterstützte Bedienelemente"),
  includeValues: z.boolean().describe("Feldinhalt, Leerzustand, Auswahl und Schaltzustand enthalten"),
  fields: z.array(field).max(512).describe("Erkannte Eingabefelder"),
  tables: z.array(table).max(64).describe("Tabellenstruktur ohne Zellwerte"),
}).strict();
const summary = z.object({
  invalidFields: quantity.describe("Ungültige Felder"),
  unassessedFields: quantity.describe("Felder ohne SSE-Prüfzustand"),
  invalidTables: quantity.describe("Ungültige Tabellen"),
  unassessedTables: quantity.describe("Tabellen ohne SSE-Prüfzustand"),
  unacceptableInputs: quantity.describe("Von Qt abgelehnte Eingaben"),
}).strict().describe("SSE- und Qt-Prüfung getrennt gezählt");

type FormData = z.infer<typeof data>;
export function formSummary(form: FormData) {
  return {
    invalidFields: form.fields.filter(f => f.contentIsValid === false).length,
    unassessedFields: form.fields.filter(f => f.contentIsValid === null).length,
    invalidTables: form.tables.filter(t => t.contentIsValid === false).length,
    unassessedTables: form.tables.filter(t => t.contentIsValid === null).length,
    unacceptableInputs: form.fields.filter(f => f.acceptableInput === false).length,
  };
}

// A null value or an empty flag is still information about the form. Require
// the entire value group when requested and reject every member otherwise.
function boundForm(form: FormData): boolean {
  const names = new Set<string>();
  for (const item of [...form.fields, ...form.tables]) {
    if (names.has(item.objectName)) return false;
    names.add(item.objectName);
    if (item.nodeName !== null && (!form.dialogNodeName || item.nodeName !== form.dialogNodeName + item.objectName.slice(1))) return false;
  }
  return form.fields.every(f => {
    if ((f.type === "ComboBox") !== (f.optionCount !== null)) return false;
    if (!form.includeValues) return !("value" in f || "checked" in f || "empty" in f || "currentIndex" in f);
    if (f.type === "CheckBox" || f.type === "RadioButton") {
      return f.value === null && f.empty === null && f.currentIndex === null
        && (typeof f.checked === "boolean" || f.type === "CheckBox" && f.checked === "mixed");
    }
    return typeof f.value === "string" && f.empty === (f.value.length === 0) && f.checked === null
      && (f.optionCount === null ? f.currentIndex === null : typeof f.currentIndex === "number" && f.currentIndex < f.optionCount);
  });
}

export const FORM_DATA = data.refine(boundForm);
export const OPTIONAL_FORM_STATE = data.extend({ summary }).refine(boundForm).refine(form => {
  const expected = formSummary(form);
  return Object.entries(expected).every(([key, count]) => form.summary[key as keyof typeof expected] === count);
}).optional().describe("Aktueller Qt-Formulardialog");
