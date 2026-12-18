import { z } from "zod";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { transmissionName } from "./qt-native-projections.js";

export type Args = Readonly<Record<string, unknown>>;
export type FieldOperation = "toggle" | "tracked_set_value";
export type FieldSpec = {
  args: Args;
  type: "Edit" | "CheckBox";
  pageId: string;
  fieldId: string;
  relativeAid: string;
  valueKind: "text" | "boolean" | "currency";
};

export function ensure(value: unknown, kind: string, message: string): asserts value {
  if (!value) throw new QtNativeTransportError(message, kind);
}

const textFields = new Map([
  ["gew_erfass.allgemeine_angaben_unternehmen", [
    "name_unternehmer", "vorname_unternehmer", "firmenname", "art_des_unternehmens", "strasse", "adressergaenzung",
  ]],
  ["gew.anlagevermoegen_wirtschaftsgut", ["belegnummer"]],
  ["gew_erfass.anlagevermoegen_wirtschaftsgut", ["belegnummer"]],
]);
// Currency edits proven to take and keep SSE's own display form. Page totals stay with the worker.
const currencyFields = new Map([
  ["est.sonstige_werbungskosten_fahrten", ["kontofuehrungsgebuehren_pauschal"]],
]);
const currencyLiteral = /^(0|[1-9]\d{0,2}(\.\d{3})*),\d{2}$/u;
const fieldSchema = z.object({
  controlType: z.enum(["Edit", "CheckBox"]),
  valueKind: z.enum(["text", "boolean", "currency"]),
  automationIdRelative: z.string().startsWith(".").min(2),
  automationIdSuffix: z.string().startsWith(".").min(2),
  verification: z.object({ fieldReadback: z.literal(true), resultComparison: z.boolean(), pageTotals: z.array(z.never()).length(0) }),
  writeTool: z.string().optional(),
});

const empty = (value: unknown) => value === undefined || (Array.isArray(value) && value.length === 0);
const literal = (value: unknown) => typeof value === "string" && value.length <= 2048
  && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff]/u.test(value);

/** Once identified, a plain edit with unsafe text must not fall through to keyboard input. */
export function validFieldInput({ type, args }: FieldSpec) {
  return type === "CheckBox" || [args.expectedBefore, args.value, args.expectedAfter].every(literal);
}

/** SSE reformats other currency input on commit. Only its display form is written literally. */
function currencyInput(args: Args) {
  return typeof args.value === "string" && args.value === args.expectedAfter && currencyLiteral.test(args.value);
}

/** Match only exact public catalogue variants before acquiring a client. No partial plan may be submitted. */
export function publicFieldProfile(operation: FieldOperation, args: Args, profile: ProductProfile): FieldSpec | undefined {
  if (profile.id !== "2025" || args.contains) return;
  const toggle = operation === "toggle";
  const aid = typeof args.aid === "string" ? args.aid : "";
  if (!toggle && (args.trackResults === true || !empty(args.sumChecks) || !empty(args.resultLabels)
    || (args.valueKind !== undefined && args.valueKind !== "text")
    || typeof args.expectedCasePath !== "string" || typeof args.expectedCaseHash !== "string")) return;
  const candidates: FieldSpec[] = [];
  for (const [pageId, page] of Object.entries(profile.pageObjectsCatalog.pages)) {
    if (args.pageId === undefined ? page.heading !== args.expectedPage : pageId !== args.pageId) continue;
    if (typeof page.documentType !== "string" || !page.documentType
      || transmissionName(pageId) || transmissionName(page.heading)) continue;
    for (const [fieldId, raw] of Object.entries(page.fields ?? {})) {
      if (args.fieldId !== undefined && args.fieldId !== fieldId) continue;
      const parsed = fieldSchema.safeParse(raw);
      if (!parsed.success) continue;
      const { controlType: type, automationIdRelative: relativeAid, automationIdSuffix: suffix, valueKind, writeTool,
        verification } = parsed.data;
      const currency = valueKind === "currency" && currencyFields.get(pageId)?.includes(fieldId) === true;
      if (toggle ? type !== "CheckBox" || valueKind !== "boolean" || writeTool !== "sse_toggle" || verification.resultComparison
        : type !== "Edit" || writeTool
          || !(currency || (valueKind === "text" && !verification.resultComparison && textFields.get(pageId)?.includes(fieldId)))
          || (currency && !currencyInput(args))) continue;
      if (!relativeAid.endsWith(suffix) || transmissionName(relativeAid)) continue;
      if (args.pageId === undefined && aid !== suffix && !aid.endsWith(relativeAid)) continue;
      candidates.push({ args, pageId, fieldId, type, relativeAid, valueKind });
    }
  }
  if (candidates.length === 1) return candidates[0];
  const path = args.expectedCasePath;
  if (typeof path !== "string") return;
  const matching = candidates.filter(spec => path.toLowerCase().endsWith(
    "." + String(profile.pageObjectsCatalog.pages[spec.pageId]?.documentType).toLowerCase()));
  return matching.length === 1 ? matching[0] : undefined;
}
