import { createHash } from "node:crypto";
import { existsSync, openSync, readSync, closeSync, readFileSync, statSync } from "node:fs";
import { extname, isAbsolute, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { processWindowInventorySchema } from "./qt-native-projections.js";
import {
  detailBindingFingerprint, fail, receiptDetailFields, receiptDetailSnapshot, receiptDirtyState, receiptEditableValues,
  receiptFingerprint, receiptList, receiptPolicySchema, receiptState, receiptWindowSet, type ReceiptListProjection,
} from "./qt-native-receipts.js";
import type { QtSnapshotNode } from "./qt-native-snapshot.js";

const control = z.object({ automationIdSuffix: z.string().min(1), expectedName: z.string().min(1) });
const importPolicySchema = receiptPolicySchema.and(z.object({
  controls: z.object({
    newReceipt: control,
    addFile: control,
    assetPreview: z.object({
      automationIdSuffix: z.string().min(1),
      selectPageAutomationIdSuffix: z.string().min(1),
      previewPageAutomationIdSuffix: z.string().min(1),
      previewImageAutomationIdSuffix: z.string().min(1),
    }),
  }).passthrough(),
  importDialog: z.object({
    title: z.literal("Öffnen"),
    class: z.literal("#32770"),
    supportedExtensions: z.array(z.string().min(2)).min(1),
  }).passthrough(),
}).passthrough());
type ImportPolicy = z.infer<typeof importPolicySchema>;
type Detail = Awaited<ReturnType<typeof receiptDetailSnapshot>>;

const SHA256 = /^[A-F0-9]{64}$/u;
const TRANSITIONAL = new Set(["state-unknown", "profile-contract", "native-incomplete", "window-obstructed", "precondition-failed"]);
/** A GUI thread busy loading the preview may cancel a read before dispatch; that read never ran. */
const BUSY = new Set(["GUI_QUEUE_TIMEOUT", "GUI_PREPARATION_CANCELLED"]);
const fileHash = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex").toUpperCase();
function pdfHeader(path: string) {
  const handle = openSync(path, "r");
  try {
    const bytes = Buffer.alloc(5);
    return readSync(handle, bytes, 0, 5, 0) === 5 && bytes.toString("latin1") === "%PDF-";
  } finally { closeSync(handle); }
}

const visible = (node: QtSnapshotNode) => node.w > 0 && node.h > 0;
const single = (nodes: QtSnapshotNode[], suffix: string) => {
  const matches = nodes.filter(node => visible(node) && node.aid.endsWith(suffix));
  return matches.length === 1 ? matches[0]! : undefined;
};
/** Structural projection of the attachment area: the page a draft shows names its preview state exactly. */
function previewProjection(nodes: QtSnapshotNode[], policy: ImportPolicy) {
  const preview = policy.controls.assetPreview;
  const area = nodes.filter(node => visible(node) && node.aid.includes(preview.automationIdSuffix))
    .map(node => ({ aid: node.aid.slice(node.aid.lastIndexOf(preview.automationIdSuffix)), type: node.type, name: node.name, on: node.on }))
    .sort((left, right) => left.aid.localeCompare(right.aid));
  const selecting = !!single(nodes, preview.selectPageAutomationIdSuffix);
  const image = single(nodes, preview.previewImageAutomationIdSuffix);
  return {
    fingerprint: receiptFingerprint(area),
    selecting,
    showsPreview: !selecting && !!single(nodes, preview.previewPageAutomationIdSuffix) && image?.type === "Image",
  };
}

class ImportRun {
  private readonly started = performance.now();
  mutationStarted = false;
  nativeDurationMs = 0;
  transitionalError: string | undefined;
  constructor(readonly client: QtNativeClient, readonly policy: ImportPolicy, readonly timeoutMs: number,
    readonly signal?: AbortSignal) {}

  budget() {
    const value = Math.floor(this.timeoutMs - (performance.now() - this.started));
    if (value < 1) throw new QtNativeTransportError("Native receipt import deadline expired.", "native-timeout", this.mutationStarted);
    return value;
  }
  async detail(): Promise<{ snapshot: Detail; list: ReceiptListProjection; state: string }> {
    const snapshot = await receiptDetailSnapshot(this.client, this.policy, this.budget(), this.signal);
    this.nativeDurationMs += snapshot.nativeDurationMs;
    if (!snapshot.windowEnabled || snapshot.modalBlocked || snapshot.stats.truncated)
      throw new QtNativeTransportError("The receipt manager is unavailable, obstructed or not completely readable.", "window-obstructed", this.mutationStarted);
    const state = receiptState(snapshot.nodes, snapshot.hwnd, this.policy);
    if (state.error) throw new QtNativeTransportError(String(state.error.error), String(state.error.kind), this.mutationStarted);
    const list = receiptList(snapshot.nodes, this.policy, snapshot.tableProof);
    if ("error" in list) throw new QtNativeTransportError(String(list.error.error), String(list.error.kind), this.mutationStarted);
    return { snapshot, list, state: state.state };
  }
  async inventory() {
    const measured = await this.client.request("window_inventory", {}, this.budget(), this.signal);
    this.nativeDurationMs += measured.durationMs;
    const parsed = processWindowInventorySchema.safeParse(measured.result);
    if (!parsed.success) throw new QtNativeTransportError("The process window inventory is invalid.", "native-contract", this.mutationStarted);
    return parsed.data.windows;
  }
  async dirty(hwnd: unknown) {
    const read = await receiptDirtyState(this.client, hwnd, this.policy.title, this.budget(), this.signal);
    if (read.error) throw new QtNativeTransportError(String(read.error.error), String(read.error.kind), this.mutationStarted);
    this.nativeDurationMs += read.durationMs!;
    return read.dirty!;
  }
  async windowSet() {
    const read = await receiptWindowSet(this.client, this.budget(), this.signal);
    if (read.error) throw new QtNativeTransportError(String(read.error.error), String(read.error.kind), this.mutationStarted);
    this.nativeDurationMs += read.durationMs!;
    return read.fingerprint!;
  }
  /** Every dispatch is acknowledged; a lost acknowledgement makes the outcome unknown, never retried. */
  async change(operation: string, args: Record<string, unknown>) {
    try {
      const reply = await this.client.requestAcknowledged(operation, args, this.budget(), this.signal);
      this.nativeDurationMs += reply.durationMs;
      if (reply.result.mutationAttempted === true) this.mutationStarted = true;
      if (reply.result.ok !== true) {
        throw new QtNativeTransportError(String(reply.result.error ?? `${operation} was refused.`),
          String(reply.result.code ?? "native-action"), reply.result.mutationAttempted === true);
      }
      return reply;
    } catch (error) {
      if (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true) this.mutationStarted = true;
      throw error;
    }
  }
  async press(node: QtSnapshotNode) {
    const reply = await this.change("accessibility_action", {
      toolTitle: this.policy.title, action: "press", rid: node.rid, aid: node.aid, expectedName: node.name,
    });
    return { method: "qt-accessibility-press", rid: node.rid, aid: node.aid, name: node.name,
      receiptAcknowledged: reply.receiptAcknowledged, mutationAckMs: reply.mutationAckMs };
  }
  /** Transitional UI states may fail a read; only the deadline turns them into a failure. */
  async until<T>(waitMs: number, probe: () => Promise<T | undefined>): Promise<T | undefined> {
    const deadline = performance.now() + waitMs;
    for (;;) {
      let value: T | undefined;
      try { value = await probe(); }
      catch (error) {
        if (!(error instanceof QtNativeTransportError)
          || !(TRANSITIONAL.has(error.kind) || (BUSY.has(error.kind) && !error.outcomeUnknown))) throw error;
        this.transitionalError = error.message;
      }
      if (value !== undefined || performance.now() >= deadline) return value;
      await delay(Math.min(100, Math.max(1, deadline - performance.now())), undefined, { signal: this.signal });
    }
  }
}

function importArguments(args: Readonly<Record<string, unknown>>, policy: ImportPolicy) {
  const path = typeof args.expectedPath === "string" && isAbsolute(args.expectedPath) ? resolve(args.expectedPath) : "";
  const hash = typeof args.expectedHash === "string" ? args.expectedHash.toUpperCase() : "";
  const listFingerprint = typeof args.expectedListFingerprint === "string" ? args.expectedListFingerprint.toUpperCase() : "";
  const countBefore = args.expectedCountBefore === undefined ? 0 : Number(args.expectedCountBefore);
  const waitMs = args.waitMs === undefined ? 3500 : Number(args.waitMs);
  if (!path || !SHA256.test(hash) || !SHA256.test(listFingerprint))
    return { error: fail("bad-args", "expectedPath, expectedHash und expectedListFingerprint sind Pflicht.") };
  if (!Number.isSafeInteger(countBefore) || countBefore < 0 || countBefore > 100_000
    || !Number.isSafeInteger(waitMs) || waitMs < 500 || waitMs > 10_000)
    return { error: fail("bad-args", "expectedCountBefore oder waitMs liegt ausserhalb des erlaubten Bereichs.") };
  if (args.acknowledgeImport !== true)
    return { error: fail("acknowledgement-required", "Belegimport braucht acknowledgeImport=true fuer genau die hashgebundene Quelldatei.") };
  if (!existsSync(path) || !statSync(path).isFile()) return { error: fail("not-found", "Belegdatei fehlt.") };
  const extension = extname(path).toLowerCase();
  if (!policy.importDialog.supportedExtensions.map(value => value.toLowerCase()).includes(extension) || !pdfHeader(path))
    return { error: fail("unsupported-format", "Der BelegManager-Import unterstuetzt ausschliesslich gueltige PDF-Dateien; die UI wurde NICHT bedient.") };
  if (fileHash(path) !== hash) return { error: fail("precondition-failed", "Belegdatei-Hash stimmt nicht; BelegManager wurde NICHT bedient.") };
  return { path, hash, listFingerprint, countBefore, waitMs };
}

/**
 * Import one hash-bound PDF as a new draft without any physical input: the
 * catalogued Qt buttons are pressed in-process and the native open dialog the
 * second one opens is answered by the bridge with the exact path.
 */
export async function tryQtNativeReceiptImport(args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies,
  timeoutMs: number, signal: AbortSignal | undefined, profile: ProductProfile): Promise<WorkerResult | undefined> {
  const parsed = importPolicySchema.safeParse(profile.pageObjectsCatalog.windows.receiptManager);
  if (!parsed.success) return undefined;
  const policy = parsed.data;
  const input = importArguments(args, policy);
  if ("error" in input) return input.error;
  const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor?.(args, timeoutMs, signal);
  if (!client) return undefined;
  const run = new ImportRun(client, policy, timeoutMs, signal);
  let createClickBinding: Record<string, unknown> | undefined;
  let attachClickBinding: Record<string, unknown> | undefined;
  let dialogOpen: { owner: number } | undefined;
  try {
    const before = await run.detail();
    if (before.state !== "list" || !before.list.rowsComplete)
      return fail("precondition-failed", "Belegliste ist nicht vollstaendig sichtbar; NICHT importiert.");
    if (before.list.listFingerprint !== input.listFingerprint || before.list.count !== input.countBefore)
      return fail("stale", "Belegliste oder Zaehler hat sich seit sse_receipt_manager_list geaendert; NICHT importiert.");
    if (before.list.draftCount !== 0)
      return fail("draft-exists", "Vor dem Import existiert mindestens ein Belegentwurf. Diesen zuerst bewusst lesen, vervollstaendigen oder loeschen.");
    const windowsBefore = await run.inventory();
    if (windowsBefore.some(window => window.class === policy.importDialog.class))
      return fail("precondition-failed", "Ein modaler SSE-Dialog blockiert den Belegimport.");
    const manager = windowsBefore.filter(window => window.title === policy.title);
    if (manager.length !== 1 || manager[0]!.hwnd !== before.snapshot.hwnd)
      return fail("stale-window", "BelegManager-Fenster ist nicht mehr eindeutig.");
    const dirtyBefore = await run.dirty(args.hwnd);
    const windowSetBefore = await run.windowSet();
    const newButton = single(before.snapshot.nodes, policy.controls.newReceipt.automationIdSuffix);
    if (!newButton || newButton.type !== "Button" || !newButton.on || newButton.name !== policy.controls.newReceipt.expectedName)
      return fail("precondition-failed", "Katalogisierte Schaltflaeche Neuer Beleg ist nicht genau einmal sichtbar und aktiv.");
    const existing = JSON.stringify(before.list.rows.map(row => row.contentFingerprint).sort());

    createClickBinding = await run.press(newButton);
    const created = await run.until(input.waitMs, async () => {
      const read = await run.detail();
      const drafts = read.list.rows.filter(row => row.draft);
      const add = single(read.snapshot.nodes, policy.controls.addFile.automationIdSuffix);
      const preview = previewProjection(read.snapshot.nodes, policy);
      return read.list.rowsComplete && read.list.count === input.countBefore + 1 && drafts.length === 1
        && add?.type === "Button" && add.on && add.name === policy.controls.addFile.expectedName && preview.selecting
        ? { add, preview } : undefined;
    });
    if (!created) throw new QtNativeTransportError(
      "Neuer Beleg wurde nicht als genau ein gebundener Entwurf mit Dateiflaeche nachgewiesen; nicht erneut anlegen.", "postcondition-failed", true);

    attachClickBinding = await run.press(created.add);
    const dialog = await run.until(input.waitMs, async () => {
      const windows = await run.inventory();
      const dialogs = windows.filter(window => window.class === policy.importDialog.class && window.title === policy.importDialog.title);
      return dialogs.length === 1 ? dialogs[0] : dialogs.length > 1 ? null : undefined;
    });
    if (!dialog) throw new QtNativeTransportError(
      "Dateiflaeche oeffnete nicht genau einen profilierten Belegimport-Dialog; neuen Entwurf vor einem weiteren Versuch bewusst pruefen.",
      "postcondition-failed", true);
    dialogOpen = { owner: before.snapshot.hwnd };
    const selection = await run.change("file_dialog_open", {
      expectedTitle: policy.importDialog.title, expectedOwnerTitle: policy.title,
      expectedOwnerHwnd: before.snapshot.hwnd, path: input.path,
    });
    if (selection.result.dialogHwnd !== dialog.hwnd || selection.result.pathShown !== true || selection.result.openPosted !== true)
      throw new QtNativeTransportError("Die Dialogquittung bestaetigt Pfad und Oeffnen nicht.", "native-contract", true);
    const dialogPosted = performance.now();

    // Return early only after every file, preview, list, window, dialog and dirty proof held twice.
    let stableSince: number | undefined;
    let last: Record<string, unknown> = {};
    await run.until(input.waitMs + 700, async () => {
      // Any failed observation restarts the stability window.
      const observed = stableSince;
      stableSince = undefined;
      // While the dialog is the modal, the manager cannot be read; wait for it to close first.
      const windows = await run.inventory();
      const dialogClosed = !windows.some(window => window.hwnd === dialog.hwnd || window.class === policy.importDialog.class);
      if (!dialogClosed) return undefined;
      dialogOpen = undefined;
      const read = await run.detail();
      const drafts = read.list.rows.filter(row => row.draft);
      const preview = previewProjection(read.snapshot.nodes, policy);
      const sourceHash = fileHash(input.path);
      const windowSetAfter = await run.windowSet();
      const dirtyAfter = await run.dirty(args.hwnd);
      const values = receiptEditableValues(read.snapshot.nodes, policy);
      last = {
        read, drafts, preview, sourceHash, dialogClosed, dirtyAfter,
        windowSetUnchanged: windowSetAfter === windowSetBefore,
        existingRowsUnchanged: JSON.stringify(read.list.rows.filter(row => !row.draft).map(row => row.contentFingerprint).sort()) === existing,
        detailFingerprint: detailBindingFingerprint(values.values),
      };
      const verified = dialogClosed && sourceHash === input.hash && preview.showsPreview
        && preview.fingerprint !== created.preview.fingerprint && read.list.rowsComplete
        && read.list.count === input.countBefore + 1 && drafts.length === 1 && last.existingRowsUnchanged === true
        && last.windowSetUnchanged === true && dirtyAfter === dirtyBefore;
      if (!verified) return undefined;
      stableSince = observed ?? performance.now();
      return performance.now() - stableSince >= 200 ? true : undefined;
    });
    if (dialogOpen) throw new QtNativeTransportError("Belegimport-Dialog ist nach Oeffnen noch vorhanden; keine Wiederholung.",
      "postcondition-failed", true);
    const proof = last as {
      read: Awaited<ReturnType<ImportRun["detail"]>>; drafts: ReceiptListProjection["rows"];
      preview: ReturnType<typeof previewProjection>; sourceHash: string; dialogClosed: boolean; dirtyAfter: boolean;
      windowSetUnchanged: boolean; existingRowsUnchanged: boolean; detailFingerprint: string | null;
    };
    const verified = stableSince !== undefined && performance.now() - stableSince >= 200;
    const common = {
      backend: "qt", pid: client.binding.pid, hwnd: before.snapshot.hwnd, mainHwnd: client.binding.hwnd,
      managerHwnd: before.snapshot.hwnd, selected: input.path, sha256: proof.sourceHash,
      countBefore: input.countBefore, countAfter: proof.read?.list.count,
      listFingerprintBefore: input.listFingerprint, listFingerprintAfter: proof.read?.list.listFingerprint,
      importedRow: proof.drafts?.[0], previewFingerprintBefore: created.preview.fingerprint,
      previewFingerprintAfter: proof.preview?.fingerprint, previewChanged: proof.preview?.fingerprint !== created.preview.fingerprint,
      ...(proof.detailFingerprint ? { detailFingerprint: proof.detailFingerprint } : {}),
      fields: proof.read ? receiptDetailFields(proof.read.snapshot.nodes) : [],
      sourceHashStable: proof.sourceHash === input.hash, existingRowsUnchanged: proof.existingRowsUnchanged,
      dialogClosed: proof.dialogClosed, windowSetUnchanged: proof.windowSetUnchanged,
      ungespeichertVorher: dirtyBefore, ungespeichertNachher: proof.dirtyAfter, dirtyStateUnchanged: proof.dirtyAfter === dirtyBefore,
      physicalInputUsed: false, foregroundLeaseUsed: false, createClickBinding, attachClickBinding,
      dialogWaitMs: Math.round(performance.now() - dialogPosted), nativeDurationMs: run.nativeDurationMs,
    };
    return verified ? { ok: true, ...common, verified: true, mutationStarted: true, outcomeUnknown: false, resultingState: "completed-verified" } : {
      ok: false, kind: "postcondition-failed", ...common, verified: false, mutationStarted: true, outcomeUnknown: true,
      resultingState: "unknown", cleanupRequired: true,
      error: "Belegimport wurde ausgeloest, aber Datei-, Vorschau-, Listen-, Fenster-, Dialog- oder Dirty-State-Nachweis "
        + "ist unvollstaendig; NICHT wiederholen. Den gemeldeten neuen Entwurf zuerst lesen oder loeschen.",
    };
  } catch (error) {
    const kind = error instanceof QtNativeTransportError ? error.kind : "native-contract";
    const message = error instanceof Error ? error.message : String(error);
    if (!run.mutationStarted) return { ...fail(kind, message), mutationStarted: false, outcomeUnknown: false, resultingState: "unchanged",
      physicalInputUsed: false, foregroundLeaseUsed: false };
    // A dialog left open would block SSE; dismiss exactly that dialog, opening nothing.
    // Only an observed disappearance of that dialog counts as cancelled.
    let dialogCancelled = false;
    if (dialogOpen) {
      const posted = await run.change("file_dialog_open", { expectedTitle: policy.importDialog.title,
        expectedOwnerTitle: policy.title, expectedOwnerHwnd: dialogOpen.owner, cancel: true })
        .then(reply => reply.result.cancelPosted === true, () => false);
      dialogCancelled = posted && await run.until(2000, async () => {
        const windows = await run.inventory();
        return windows.some(window => window.class === policy.importDialog.class) ? undefined : true;
      }).catch(() => undefined) === true;
    }
    return {
      ok: false, backend: "qt", kind, verified: false, mutationStarted: true, outcomeUnknown: true, resultingState: "unknown",
      cleanupRequired: true, physicalInputUsed: false, foregroundLeaseUsed: false, createClickBinding, attachClickBinding,
      ...(dialogOpen ? { dialogCancelled } : {}),
      error: `${message} Belegimport nicht wiederholen; den neuen Entwurf zuerst lesen oder loeschen.`,
    };
  }
}
