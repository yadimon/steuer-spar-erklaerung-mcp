import { z } from "zod";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { PageRead } from "./qt-native-extra-common.js";
import { readFormEvidence } from "./qt-native-form-state.js";
import { localValidationState, VALIDATION_FIELDS, VALIDATION_PREVIEW_REASON } from "./result-utility-fields.js";

const noHints = "Zurzeit keine Hinweise zu diesem Dialog.";
const evidence = z.object({
  validationProtocol: z.literal(1),
  preview: z.object({
    reason: VALIDATION_PREVIEW_REASON,
    rows: z.array(z.object({ depth: z.number().int().min(0).max(8), text: z.string().min(1).max(16384) }).strict()).max(256),
  }).strict(),
  fields: VALIDATION_FIELDS,
});

function requireEvidence(value: unknown): asserts value {
  if (!value) throw new QtNativeTransportError("Die lokale Qt-Prüfung ist nicht eindeutig belegt.", "native-contract");
}

/** No captions, empty controls or checker geometry can establish a field violation.
 * The native request reads the local preview and the dialog flags together. */
export async function readQtValidation(read: PageRead, args: Readonly<Record<string, unknown>>) {
  const { result, heading } = await readFormEvidence(read, args, "validation_preview");
  const data = evidence.parse(result);
  const { preview: { rows, reason }, fields } = data;
  requireEvidence((reason === null) === (rows.length > 0) && rows.every(({ text }) => text.trim() && !text.includes("\0")
    && Buffer.from(text).toString() === text) && rows.reduce((sum, row) => sum + Buffer.byteLength(row.text), 0) <= 64 * 1024);
  requireEvidence(Buffer.byteLength(JSON.stringify(fields)) <= 128 * 1024);
  // Only a single, exact placeholder means the preview explicitly reports no
  // hints. Zero rows may also be observed while a new page is loading.
  const none = rows.length === 1 && rows[0]?.depth === 0 && rows[0].text === noHints;
  const messages: string[] = [], details: string[][] = [], ancestors: string[] = [];
  for (const { depth, text } of rows) {
    if (none) break;
    requireEvidence(text !== noHints && depth <= ancestors.length);
    if (!depth) {
      messages.push(text);
      details.push([]);
    } else if (text !== ancestors[depth - 1]) {
      // SSE may mirror a title in the first child. Keep real details and
      // identical sibling messages, never deduplicate the tree globally.
      details.at(-1)!.push(text);
    }
    ancestors.length = depth;
    ancestors.push(text);
  }
  const previewState = reason ? "unknown" : none ? "none" : "messages";
  const preview = { state: previewState, reason, messages, details };
  const state = localValidationState(fields, previewState);
  read.budget();
  return {
    ok: true, seite: heading, validation: { state, preview, fields }, prueferMeldungen: messages, leerePflichtfelder: null,
    beanstandungsfrei: state === "unknown" ? null : state === "clear",
    urteil: state === "issues" ? "Der lokale Eingabeprüfer oder das Formular meldet einen Befund."
      : state === "clear" ? "Die lokale Prüfvorschau und der Dialog melden keine Beanstandung."
      : "Für ein lokales Urteil fehlen Prüfzustände.",
  };
}
