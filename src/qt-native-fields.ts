import { z } from "zod";
import { QtNativeTransportError } from "./qt-native-client.js";
import { pageReader, type PageRead, type PageSnapshot } from "./qt-native-extra-common.js";
import { qtNativeHeading } from "./qt-native-pages.js";
import { containerDescendants, psEquals, textSha256, transmissionName } from "./qt-native-projections.js";
import type { QtSnapshotNode } from "./qt-native-snapshot.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

type Args = Readonly<Record<string, unknown>>;
const modelSchema = z.object({
  ok: z.literal(true), controllerBound: z.literal(true), mutationAttempted: z.literal(false),
  hwnd: z.number().int().positive(), rid: z.string().min(1), aid: z.string().min(1),
  current: z.string(), currentIndex: z.number().int().min(-1), rowCount: z.number().int().min(1).max(5000),
  modelId: z.number().int().positive().safe(), modelFingerprint: z.string().regex(/^[0-9a-f]{64}$/u),
  complete: z.literal(true), collapsedAfterRead: z.literal(true),
  options: z.array(z.object({ index: z.number().int().nonnegative(), name: z.string().max(16384), enabled: z.boolean() }).strict()).max(5000),
});

function reject(kind: string, message: string): never { throw new QtNativeTransportError(message, kind); }

/** Match Resolve-Nodes in order. A conflicting RID never weakens into a suffix search. */
function resolveCombo(snapshot: PageSnapshot, args: Args): QtSnapshotNode {
  const { name, rid, aid } = args;
  if ((!name && !rid && !aid) || (args.contains && !name)) reject("bad-args", "A dropdown selector is required.");
  let candidates = snapshot.nodes.filter(node => !rid || rid === node.rid);
  if (typeof aid === "string" && aid) {
    const exact = candidates.filter(node => psEquals(node.aid, aid));
    candidates = exact.length ? exact : candidates.filter(node => node.aid.toLowerCase().endsWith(aid.toLowerCase()));
  }
  const hits = candidates.filter(node => node.type === "ComboBox" && (!name || (typeof name === "string"
    && (args.contains ? node.name.toLowerCase().includes(name.toLowerCase()) : psEquals(node.name, name)))));
  if (!hits.length) reject("not-found", "No current dropdown matches the selector.");
  if (hits.length !== 1) reject("ambiguous", "The dropdown selector is not unique.");
  const combo = hits[0]!;
  if (!combo.aid || combo.val === null) reject("unmapped", "The dropdown has no exact identity or current value.");
  return combo;
}

function target(read: PageRead, combo: QtSnapshotNode) {
  return { expectedRootHwnd: read.client.binding.hwnd, expectedPid: read.client.binding.pid,
    aid: combo.aid, rid: combo.rid, expectedName: combo.name, expectedCurrent: combo.val };
}

async function readModel(read: PageRead, combo: QtSnapshotNode) {
  const { result, durationMs } = await read.client.request("combo_options", target(read, combo), read.budget(), read.signal);
  read.nativeDurationMs += durationMs;
  if (!result.ok) throw new QtNativeTransportError(String(result.error ?? "The dropdown could not be read."),
    String(result.code ?? "native-read"), result.outcomeUnknown === true);
  const model = modelSchema.parse(result);
  if (model.hwnd !== read.client.binding.hwnd || model.aid !== combo.aid || model.rid !== combo.rid
    || model.current !== combo.val || model.rowCount !== model.options.length || model.currentIndex >= model.rowCount
    || model.options.some((option, index) => option.index !== index)) {
    reject("native-contract", "The native dropdown reply has an inconsistent binding or model.");
  }
  return model;
}

/** A closed popup has no usable UIA item identities. Report actual model positions instead. */
export const executeQtNativeComboOptions = pageReader(async (read, args) => {
  const combo = resolveCombo(await read.snapshot(), args);
  const { current, options, collapsedAfterRead } = await readModel(read, combo);
  return { ok: true, current, options, combo: { rid: combo.rid, aid: combo.aid }, collapsedAfterRead };
});

async function fieldContext(read: PageRead, args: Args) {
  const { main, owned } = await read.windows();
  const { title, inputTick, nativeDurationMs } = await verifyQtCaseBinding(read.client, args, read.budget(), read.signal, read.profile);
  read.nativeDurationMs += nativeDurationMs;
  if (main.title !== title || main.hung) reject("stale-window", "The selected case window changed.");
  const fingerprint = textSha256(JSON.stringify([main, ...owned].map(({ hwnd, pid, title, x, y, w, h }) =>
    ({ hwnd, pid, title, x, y, w, h })).sort((a, b) => a.hwnd - b.hwnd)));
  return { title, inputTick: read.client.binding.desktop ? null : inputTick, fingerprint };
}

type FieldContext = Awaited<ReturnType<typeof fieldContext>>;
function fieldGuards(context: FieldContext, end: FieldContext) {
  if (context.inputTick !== end.inputTick || context.fingerprint !== end.fingerprint)
    reject("interference", "User input or the bound case window changed during the operation.");
  return {
    inputGuard: { aktiv: context.inputTick !== null, baseline: context.inputTick, beobachtet: end.inputTick, eingriffErkannt: false },
    windowGuard: { vorher: context.fingerprint, nachher: end.fingerprint, geaendert: false },
  };
}

/** Read both the displayed value and the selected row. An editable text echo alone never verifies a selection. */
export const executeQtNativeComboSelect = pageReader(async (read, args) => {
  const { expectedPage, expectedCurrent, expectedAfter, value } = args;
  if (typeof expectedPage !== "string" || !expectedPage || typeof expectedCurrent !== "string"
    || typeof value !== "string" || !value || value !== expectedAfter) {
    reject("bad-args", "The exact dropdown value and expected result must agree before selecting an option.");
  }
  const before = await read.snapshot();
  if (qtNativeHeading(before.nodes, read.profile, true) !== expectedPage)
    reject("precondition-failed", "The current page does not match the requested dropdown page.");
  const combo = resolveCombo(before, args);
  if ([expectedPage, combo.name, combo.aid, value].some(transmissionName))
    reject("blocked", "Transmission controls cannot be changed through dropdown selection.");
  if (!combo.on || combo.w <= 0 || combo.h <= 0 || combo.val !== expectedCurrent)
    reject("precondition-failed", "The dropdown or its expected current value changed.");
  const model = await readModel(read, combo);
  if ((model.currentIndex === -1 ? "" : model.options[model.currentIndex]!.name) !== expectedCurrent)
    reject("precondition-failed", "The displayed text does not represent the current dropdown option.");
  const matches = model.options.filter(option => option.name === value);
  if (matches.length !== 1) reject(matches.length ? "ambiguous" : "not-found", "The exact dropdown option is not unique.");
  const option = matches[0]!;
  if (!option.enabled) reject("blocked", "The exact dropdown option is disabled.");
  const context = await fieldContext(read, args);
  const change = option.index !== model.currentIndex;
  if (change) {
    const result = await read.change("combo_select", {
      ...target(read, combo), expectedWindowTitle: context.title, expectedPage, expectedInputTick: context.inputTick,
      ...(args.expectedCasePath === undefined ? {} : { expectedCasePath: args.expectedCasePath }),
      index: option.index, value, modelId: model.modelId, modelFingerprint: model.modelFingerprint, currentIndex: model.currentIndex,
    });
    if (result.rid !== combo.rid || result.aid !== combo.aid || result.index !== option.index
      || result.value !== value || result.physicalInputUsed !== false)
      reject("native-contract", "The acknowledged selection does not match the requested model position.");
  }
  const after = await read.snapshot();
  const selected = resolveCombo(after, { aid: combo.aid, rid: combo.rid });
  if (!selected.on || selected.aid !== combo.aid || qtNativeHeading(after.nodes, read.profile, true) !== expectedPage)
    reject("interference", "The page or exact dropdown changed during selection.");
  const current = await readModel(read, selected);
  const guards = fieldGuards(context, await fieldContext(read, args));
  if (current.current !== expectedAfter || current.currentIndex !== option.index
    || current.options[option.index]?.name !== value || current.modelFingerprint !== model.modelFingerprint)
    reject("postcondition-failed", "The selected model option or its displayed value could not be verified.");
  return {
    ok: true, before: expectedCurrent, selected: value, after: current.current, expectedAfter, page: expectedPage,
    method: change ? "qt-combo-activated" : "qt-combo-unchanged", verified: true, physicalInputUsed: false,
    combo: { rid: selected.rid, aid: selected.aid }, ...guards,
  };
});

/** The compatibility setter must never bind a tax, table, or arbitrary text field. */
export const executeQtNativeSetValue = pageReader(async (read, args) => {
  const { rid, value, expectedAfter, expectedBefore } = args;
  if (typeof rid !== "string" || !rid || typeof expectedBefore !== "string" || typeof value !== "string"
    || expectedAfter !== value || value.length > 16384 || /[\u0000-\u001f\u007f]/u.test(value))
    reject("bad-args", "A fresh global search ID and exact single-line search value are required.");
  const { searchContainerAutomationIdSuffix } = z.object({ searchContainerAutomationIdSuffix: z.string().min(1) })
    .parse(read.profile.pageObjectsCatalog.windows.main);
  const locate = async () => {
    const snapshot = await read.snapshot();
    const fields = containerDescendants(snapshot.nodes, searchContainerAutomationIdSuffix, "Edit", "Group");
    const field = fields[0], page = qtNativeHeading(snapshot.nodes, read.profile, true);
    if (fields.length !== 1 || !field || !field.aid || field.rid !== rid || field.ro !== false || !field.on
      || field.w <= 0 || field.h <= 0 || field.val === null || !page)
      reject("blocked", "set_value requires the fresh runtime ID of the unique writable global search field.");
    return { field, page };
  };
  const { field, page } = await locate();
  if (field.val !== expectedBefore) reject("precondition-failed", "The current search value differs from the expected value.");
  const context = await fieldContext(read, args);
  if (value !== expectedBefore) {
    const result = await read.change("accessibility_action", {
      expectedRootHwnd: read.client.binding.hwnd, expectedPid: read.client.binding.pid,
      expectedWindowTitle: context.title, expectedPage: page, expectedInputTick: context.inputTick,
      rid, aid: field.aid, expectedName: field.name, action: "replace-edit-text", expectedValue: expectedBefore, value,
      requireSearchEdit: true,
    });
    if (result.rid !== rid || result.aid !== field.aid || result.action !== "replace-edit-text" || result.value !== value)
      reject("native-contract", "The search edit did not return the exact acknowledged target and value.");
  }
  const after = await locate();
  const guards = fieldGuards(context, await fieldContext(read, args));
  if (after.page !== page || after.field.aid !== field.aid)
    reject("interference", "The page or the global search field changed during the operation.");
  if (after.field.val !== expectedAfter) reject("postcondition-failed", "The global search value did not persist.");
  return { ok: true, before: expectedBefore, requested: value, after: after.field.val, expectedAfter, page,
    binding: { rid }, verified: true, physicalInputUsed: false, ...guards };
});
