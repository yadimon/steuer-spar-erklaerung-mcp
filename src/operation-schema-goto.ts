import { z } from "zod";
import { CASE_PAGE_PATH, GOTO_MAX_STEPS, WINDOW_HANDLE } from "./operation-schema-primitives.js";

export const GOTO_CASE_PATH = CASE_PAGE_PATH.describe(
  "Seitenpfad aus sse_case_outline. Nur mit Qt: öffnet genau diese Seite, auch Listen, Einträge und Zusammenfassungen.",
);

export const NAVIGATION_PATH = z.array(z.string().min(1).max(1024)).min(1).max(24).describe(
  "Exakte Folge der Knotennamen aus sse_find mit scope=navigation. Nur mit Qt, ohne Such- oder Blätterweg.",
);

export const SSE_API_GOTO_SCHEMA = z.object({
  name: z.string().optional().describe("Moderner Alias fuer die exakte Zielseitenueberschrift"),
  ziel: z.string().optional().describe("Exakte Zielseitenueberschrift; historischer API-Name"),
  pageId: z.string().min(1).max(200).optional().describe(
    "Stabile Page-Object-ID; bindet dynamische Ueberschriften und Pflichtfelder semantisch",
  ),
  navigationPath: NAVIGATION_PATH.optional(),
  casePath: GOTO_CASE_PATH.optional(),
  maxSteps: GOTO_MAX_STEPS.optional(),
  direction: z.enum(["Weiter", "Zurück"]).optional().describe(
    "Feste Richtung: 'Weiter' folgt dem Blaetterpfad, 'Zurück' dem Seitenverlauf",
  ),
  useSearch: z.boolean().optional().describe("Moderne Option fuer die globale Qt-Suche; Vorgabe true"),
  viaSuche: z.boolean().optional().describe("Historischer Alias fuer useSearch"),
  hwnd: WINDOW_HANDLE.optional(),
}).strict().superRefine((value, context) => {
  if (value.navigationPath && (value.direction || value.maxSteps !== undefined || value.viaSuche === false || value.useSearch === false)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "navigationPath ist nicht mit Blätteroptionen kombinierbar." });
  }
  const hasHeading = value.name !== undefined || value.ziel !== undefined;
  if (value.casePath !== undefined) {
    // The model path names the page completely; every other way of finding it would only contradict it.
    if (hasHeading || Object.entries(value).some(([key, given]) => given !== undefined && key !== "casePath" && key !== "hwnd")) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "casePath ist nur mit hwnd kombinierbar." });
    }
    return;
  }
  if (hasHeading === (value.pageId !== undefined)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Genau pageId, name/ziel oder casePath ist erforderlich." });
  }
  if (value.name !== undefined && value.ziel !== undefined && value.name !== value.ziel) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "'name' und 'ziel' widersprechen sich." });
  }
  if (value.useSearch !== undefined && value.viaSuche !== undefined && value.useSearch !== value.viaSuche) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "'useSearch' und 'viaSuche' widersprechen sich." });
  }
}).transform(({ name, ziel, useSearch, ...value }) => ({
  ...value,
  ...(ziel !== undefined || name !== undefined ? { ziel: ziel ?? name } : {}),
  ...(value.viaSuche === undefined && useSearch !== undefined ? { viaSuche: useSearch } : {}),
}));
