import { z } from "zod";
import { QtNativeTransportError } from "./qt-native-client.js";
import { pageReader, type PageRead } from "./qt-native-extra-common.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";
import { FORM_DATA, formSummary } from "./result-form.js";

function check(valid: unknown): asserts valid {
  if (!valid) throw new QtNativeTransportError("Die gebundene Qt-Formularantwort ist unvollständig.", "native-contract");
}

/** Bind the main window, then observe the current dialog on its GUI thread.
 * Neither query needs the accessibility snapshot of the entire application. */
export async function readFormEvidence(read: PageRead, args: Readonly<Record<string, unknown>>, op: "form_state" | "validation_preview") {
  const { client, signal, profile } = read;
  const { hwnd, pid, desktop } = client.binding;
  const context = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
  read.nativeDurationMs += context.nativeDurationMs;
  const { result, durationMs } = await client.request(op, {
    expectedRootHwnd: hwnd, expectedPid: pid, expectedWindowTitle: context.title,
    expectedInputTick: desktop ? null : context.inputTick,
    ...(args.expectedPage !== undefined && { expectedPage: args.expectedPage }),
    ...(op === "form_state" && { includeValues: args.includeValues === true }),
  }, read.budget(), signal);
  read.nativeDurationMs += durationMs;
  read.budget();
  if (result.ok === false) {
    const code = typeof result.code === "string" && /^[A-Za-z0-9_-]{1,80}$/u.test(result.code) ? result.code : "native-incomplete";
    throw new QtNativeTransportError("Die gebundene Qt-Formularabfrage ist fehlgeschlagen.", code, result.outcomeUnknown === true);
  }
  if (result.outcomeUnknown === true) throw new QtNativeTransportError("Die Qt-Formularantwort ist widersprüchlich.", "native-contract", true);
  check(result.ok === true && result.controllerBound === true && result.mutationAttempted === false
    && (result.outcomeUnknown === undefined || result.outcomeUnknown === false)
    && result.complete === true && result.pid === pid && result.hwnd === hwnd);
  const heading = z.string().min(1).max(16384).parse(result.heading);
  check(heading.trim() && (args.expectedPage === undefined || args.expectedPage === heading));
  return { result, heading };
}

/** One synchronous form observation. Keep the local SSE state separate from
 * the widget's input constraints and never infer mandatory fields from blanks. */
export const executeQtNativeFormState = pageReader(async (read, args) => {
  if (args.form !== true || args.minX !== undefined || args.maxX !== undefined
    || args.includeValues !== undefined && typeof args.includeValues !== "boolean") {
    throw new QtNativeTransportError("Die Qt-Formularabfrage erwartet form=true ohne Bildschirmgrenzen.", "bad-args");
  }
  const includeValues = args.includeValues === true;
  const { result, heading } = await readFormEvidence(read, args, "form_state");
  check(result.formProtocol === 1 && result.includeValues === includeValues);
  const form = FORM_DATA.parse({
    includeValues, fields: result.fields, tables: result.tables, uncovered: result.uncovered,
    dialogNodeName: result.dialogNodeName, dialogContentValid: result.dialogContentValid,
  });
  check(Buffer.byteLength(JSON.stringify(form)) <= 2 * 1024 * 1024);
  const summary = formSummary(form);
  read.budget();
  return { ok: true, heading, form: { ...form, summary } };
});
