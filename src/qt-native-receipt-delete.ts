import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import {
  detailIdentityMatches, fail, receiptDetailFields, receiptEditableValues, receiptPolicySchema, type ReceiptListProjection,
} from "./qt-native-receipts.js";
import { readQtNativeSnapshot, type QtSnapshotNode } from "./qt-native-snapshot.js";
import { ReceiptRun, SHA256, visible } from "./qt-native-receipt-run.js";

const deletePolicySchema = receiptPolicySchema.and(z.object({
  controls: z.object({
    deleteReceipt: z.object({ automationIdSuffix: z.string().min(1), expectedName: z.string().min(1) }),
  }).passthrough(),
  deleteConfirmation: z.object({
    title: z.string().min(1), text: z.string().min(1), confirmButton: z.string().min(1), cancelButton: z.string().min(1),
    fingerprint: z.string().regex(/^[A-Fa-f0-9]{64}$/u),
  }).passthrough(),
}).passthrough());
type DeletePolicy = z.infer<typeof deletePolicySchema>;
type Run = ReceiptRun<DeletePolicy>;

function deleteArguments(args: Readonly<Record<string, unknown>>) {
  const rowRid = typeof args.rowRid === "string" ? args.rowRid : "";
  const rowFingerprint = typeof args.rowFingerprint === "string" ? args.rowFingerprint.toUpperCase() : "";
  const listFingerprint = typeof args.expectedListFingerprint === "string" ? args.expectedListFingerprint.toUpperCase() : "";
  const countBefore = Number(args.expectedCountBefore);
  const waitMs = args.waitMs === undefined ? 3500 : Number(args.waitMs);
  if (!rowRid || !SHA256.test(rowFingerprint) || !SHA256.test(listFingerprint))
    return fail("bad-args", "rowRid, rowFingerprint und expectedListFingerprint sind Pflicht.");
  if (!Number.isInteger(countBefore) || countBefore < 1 || countBefore > 100_000
    || !Number.isInteger(waitMs) || waitMs < 500 || waitMs > 10_000)
    return fail("bad-args", "expectedCountBefore oder waitMs liegt ausserhalb der Grenzen.");
  if (args.acknowledgeDelete !== true)
    return fail("acknowledgement-required", "Loeschen braucht acknowledgeDelete=true fuer genau die gebundene Belegzeile.");
  return { rowRid, rowFingerprint, listFingerprint, countBefore, waitMs };
}

/** The exact toolbar command: profiled suffix and name, one visible enabled button. */
async function deleteButton(run: Run) {
  const control = run.policy.controls.deleteReceipt;
  const snapshot = await readQtNativeSnapshot(run.client, { maxNodes: 5000, toolTitle: run.policy.title,
    aidSuffixes: [control.automationIdSuffix] }, run.budget(), run.signal);
  run.nativeDurationMs += snapshot.nativeDurationMs;
  const matches = snapshot.nodes.filter(node => node.aid.endsWith(control.automationIdSuffix) && node.type === "Button"
    && visible(node));
  return matches.length === 1 && matches[0]!.name === control.expectedName && matches[0]!.on ? matches[0]! : undefined;
}

/** The QMessageBox must show exactly the profiled title, text and two answers. */
async function confirmation(run: Run) {
  const expected = run.policy.deleteConfirmation;
  const windows = await run.inventory();
  const matches = windows.filter(window => window.title === expected.title);
  if (matches.length !== 1) return undefined;
  const snapshot = await readQtNativeSnapshot(run.client, { maxNodes: 200, toolTitle: expected.title, withValues: false },
    run.budget(), run.signal);
  run.nativeDurationMs += snapshot.nativeDurationMs;
  const texts = snapshot.nodes.filter(node => node.type === "Text" && visible(node));
  const buttons = snapshot.nodes.filter(node => node.type === "Button" && visible(node));
  const button = (name: string) => buttons.filter(node => node.name === name && node.on);
  const exact = texts.length === 1 && texts[0]!.name === expected.text && buttons.length === 2
    && button(expected.confirmButton).length === 1 && button(expected.cancelButton).length === 1;
  return { hwnd: matches[0]!.hwnd, exact, confirm: button(expected.confirmButton)[0], cancel: button(expected.cancelButton)[0] };
}

const contentOf = (list: ReceiptListProjection, exclude?: string) =>
  JSON.stringify(list.rows.filter(row => row.rowRid !== exclude).map(row => row.contentFingerprint));

/** Delete one exact receipt with Qt actions only: select, press "Löschen", answer the profiled confirmation. */
export async function tryQtNativeReceiptDelete(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, timeoutMs: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const parsed = deletePolicySchema.safeParse(profile.pageObjectsCatalog.windows.receiptManager);
  if (!parsed.success) return undefined;
  const input = deleteArguments(args);
  if ("ok" in input) return input;
  if (!dependencies.qtNativeClient && !dependencies.qtNativeClientFor) return undefined;
  const policy = parsed.data;
  const started = performance.now();
  const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, timeoutMs, signal);
  const run = new ReceiptRun<DeletePolicy>(client, policy, Math.floor(timeoutMs - (performance.now() - started)), signal);
  let clickBinding: Record<string, unknown> = { method: "already-open-detail", clickCount: 0 };
  let confirmationHwnd: number | undefined;
  let contentBefore: string | undefined;
  try {
    const before = await run.detail();
    if (before.state !== "list" || !before.list.rowsComplete)
      return fail("precondition-failed", "Belegliste ist nicht vollstaendig sichtbar; NICHT geloescht.");
    if (before.list.listFingerprint !== input.listFingerprint || before.list.count !== input.countBefore)
      return fail("stale", "Belegliste oder Zaehler hat sich seit sse_receipt_manager_list geaendert; NICHT geloescht.");
    const rows = before.list.rows.filter(row => row.rowRid === input.rowRid && row.rowFingerprint === input.rowFingerprint);
    if (rows.length !== 1) return fail("stale", `${rows.length} exakt gebundene Belegzeilen gefunden; NICHT geloescht.`);
    const row = rows[0]!;
    const windowsBefore = await run.inventory();
    if (windowsBefore.some(window => window.title === policy.deleteConfirmation.title || window.class === "#32770"))
      return fail("precondition-failed", "Ein modaler SSE-Dialog blockiert die Belegloeschung.");
    const dirtyBefore = await run.dirty(args.hwnd);
    const windowSetBefore = await run.windowSet();
    const remainingBefore = contentOf(before.list, row.rowRid);
    contentBefore = contentOf(before.list);

    // Select exactly this row; an already open detail of the same receipt needs no action.
    const showsRow = (nodes: QtSnapshotNode[]) => {
      const editable = receiptEditableValues(nodes, policy);
      return receiptDetailFields(nodes).length > 0 && editable.complete && detailIdentityMatches(editable.values, row, policy);
    };
    if (!showsRow(before.snapshot.nodes)) {
      const cells = row.cells.filter(cell => cell.rid === row.rowRid && cell.name);
      const target = before.snapshot.nodes.filter(node => cells.length === 1 && node.rid === cells[0]!.rid && node.type === "DataItem"
        && node.aid.endsWith(policy.list.tableAutomationIdSuffix) && node.name === cells[0]!.name);
      if (target.length !== 1) return fail("stale", "Die gebundene Belegzeile ist nicht eindeutig aktivierbar; NICHT geloescht.");
      const reply = await run.change("accessibility_action", { toolTitle: policy.title, expectedRootHwnd: before.snapshot.hwnd,
        action: "activate-table-cell",
        rid: target[0]!.rid, aid: target[0]!.aid, expectedName: target[0]!.name });
      clickBinding = { method: "qt-table-cell-activate", rid: target[0]!.rid, aid: target[0]!.aid, name: target[0]!.name,
        receiptAcknowledged: reply.receiptAcknowledged, mutationAckMs: reply.mutationAckMs };
    }
    const armed = await run.until(input.waitMs, async () => {
      const read = await run.detail();
      if (!showsRow(read.snapshot.nodes) || read.list.count !== input.countBefore) return undefined;
      return await deleteButton(run);
    });
    if (!armed) throw new QtNativeTransportError(
      "Die gebundene Belegzeile wurde nicht mit genau einer profilierten Loeschschaltflaeche angezeigt; keine Wiederholung.",
      "postcondition-failed");

    const deleteBinding = await run.press(armed, before.snapshot.hwnd);
    const dialog = await run.until(input.waitMs, async () => await confirmation(run));
    if (!dialog) throw new QtNativeTransportError(
      "Nach dem Loeschbefehl erschien nicht genau ein Bestaetigungsdialog; keine Wiederholung.", "postcondition-failed");
    confirmationHwnd = dialog.hwnd;
    if (!dialog.exact || !dialog.confirm) throw new QtNativeTransportError(
      "Loeschdialog stimmt nicht exakt mit Titel, Text und Schaltern des Produktprofils ueberein; NICHT bestaetigt.",
      "dialog-mismatch");
    // From here on the answer may already be dispatched: never press the cancel answer afterwards.
    confirmationHwnd = undefined;
    const confirmBinding = await run.press(dialog.confirm, dialog.hwnd, policy.deleteConfirmation.title);

    let previous: string | undefined;
    let stableSince = 0;
    let last: Record<string, unknown> | undefined;
    const observeDeleted = async () => {
      const windows = await run.inventory();
      const dialogClosed = !windows.some(window => window.hwnd === dialog.hwnd);
      if (!dialogClosed) return undefined;
      const read = await run.detail();
      const dirtyAfter = await run.dirty(args.hwnd);
      const windowSetUnchanged = await run.windowSet() === windowSetBefore;
      const deletedRowGone = !read.list.rows.some(candidate => candidate.rowRid === row.rowRid
        && candidate.rowFingerprint === row.rowFingerprint);
      const proof = { list: read.list, dialogClosed, dirtyAfter, windowSetUnchanged, deletedRowGone,
        remainingRowsUnchanged: contentOf(read.list) === remainingBefore };
      last = proof;
      const verified = read.list.rowsComplete && read.list.count === input.countBefore - 1 && deletedRowGone
        && proof.remainingRowsUnchanged && windowSetUnchanged && dirtyAfter === dirtyBefore;
      if (!verified) { previous = undefined; return undefined; }
      const key = `${read.list.listFingerprint}|${dirtyAfter}`;
      if (key !== previous) { previous = key; stableSince = performance.now(); return undefined; }
      return performance.now() - stableSince >= 200 ? true : undefined;
    };
    // Two equal verified observations at least 200 ms apart; a failed read in between restarts the proof.
    const stable = await run.until(input.waitMs + 700,
      () => observeDeleted().catch((error: unknown) => { previous = undefined; throw error; }));
    const proof = last as { list: ReceiptListProjection; dialogClosed: boolean; dirtyAfter: boolean; windowSetUnchanged: boolean;
      deletedRowGone: boolean; remainingRowsUnchanged: boolean } | undefined;
    const verified = Boolean(proof && proof.list.rowsComplete && proof.list.count === input.countBefore - 1 && proof.deletedRowGone
      && proof.remainingRowsUnchanged && proof.windowSetUnchanged && proof.dirtyAfter === dirtyBefore && stable === true);
    const common = {
      backend: "qt", pid: client.binding.pid, hwnd: before.snapshot.hwnd, mainHwnd: client.binding.hwnd, deletedRow: row,
      countBefore: input.countBefore, countAfter: proof?.list.count ?? null,
      listFingerprintBefore: input.listFingerprint, listFingerprintAfter: proof?.list.listFingerprint ?? null,
      confirmationFingerprint: policy.deleteConfirmation.fingerprint.toUpperCase(), confirmationMethod: "qt-accessibility-press",
      dialogClosed: proof?.dialogClosed ?? false, remainingRowsUnchanged: proof?.remainingRowsUnchanged ?? false,
      windowSetUnchanged: proof?.windowSetUnchanged ?? false, ungespeichertVorher: dirtyBefore,
      ungespeichertNachher: proof?.dirtyAfter ?? null, dirtyStateUnchanged: proof?.dirtyAfter === dirtyBefore,
      physicalInputUsed: false, foregroundLeaseUsed: false, clickBinding, deleteBinding, confirmBinding,
      rowVisibilityMethod: String(clickBinding.method), rowVisibilityAttempts: clickBinding.method === "qt-table-cell-activate" ? 1 : 0,
      nativeDurationMs: run.nativeDurationMs,
    };
    return verified ? { ok: true, ...common, verified: true, mutationStarted: true, outcomeUnknown: false } : {
      ok: false, kind: "postcondition-failed", ...common, verified: false, mutationStarted: true, outcomeUnknown: true,
      cleanupRequired: true,
      error: "Loeschung wurde bestaetigt, aber Dialogfreiheit, Zaehler, Restzeilen, Fenster oder Dirty-State sind nicht "
        + "vollstaendig bewiesen; NICHT wiederholen.",
    };
  } catch (error) {
    const kind = error instanceof QtNativeTransportError ? error.kind : "native-contract";
    const message = error instanceof Error ? error.message : String(error);
    // A still open confirmation is answered with its profiled cancel answer, deleting nothing.
    let confirmationCancelled = false;
    if (confirmationHwnd !== undefined) {
      const open = await confirmation(run).catch(() => undefined);
      if (open?.cancel && open.hwnd === confirmationHwnd) {
        confirmationCancelled = await run.press(open.cancel, open.hwnd, policy.deleteConfirmation.title).then(() => true, () => false)
          && await run.until(2000, async () => (await run.inventory()).some(window => window.hwnd === confirmationHwnd)
            ? undefined : true).catch(() => undefined) === true;
      }
    }
    if (!run.mutationStarted) return { ...fail(kind, message), mutationStarted: false, outcomeUnknown: false,
      physicalInputUsed: false, foregroundLeaseUsed: false };
    // The cancel answer of an unprofiled dialog proves nothing by itself: only the unchanged complete list does.
    const listAfterCancel = confirmationCancelled ? await run.detail().catch(() => undefined) : undefined;
    const unchanged = !!listAfterCancel && listAfterCancel.list.rowsComplete && listAfterCancel.list.count === input.countBefore
      && contentOf(listAfterCancel.list) === contentBefore;
    return {
      ok: false, backend: "qt", kind, verified: false, mutationStarted: true, outcomeUnknown: !unchanged,
      cleanupRequired: !unchanged, resultingState: unchanged ? "unchanged" : "unknown",
      physicalInputUsed: false, foregroundLeaseUsed: false, clickBinding,
      ...(confirmationHwnd !== undefined ? { confirmationCancelled, listUnchangedAfterCancel: unchanged } : {}),
      error: `${message} Belegloeschung nicht wiederholen; zuerst die Belegliste lesen.`,
    };
  }
}
