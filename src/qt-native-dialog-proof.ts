import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import { projectSimpleDialogList } from "./native-desktop-status.js";
import { SSE_DIALOG_BUTTONS } from "./operation-schema-primitives.js";
import { QtNativeTransportError, type QtNativeReply } from "./qt-native-client.js";
import type { PageRead } from "./qt-native-extra-common.js";
import type { MainWindowBinding } from "./qt-native-owned-windows.js";
import { isSystemOverlay, psEquals, textSha256, transmissionName, type QtProcessWindow } from "./qt-native-projections.js";
import type { QtSnapshotNode } from "./qt-native-snapshot.js";

export type WarningMode = "read" | "list" | "answer";
const normalized = (text: string) => text.replace(/[\s\u0085]+/gu, " ").trim();
const fail = (kind: string, message: string) => new QtNativeTransportError(message, kind);
const digest = z.string().regex(/^[A-F0-9]{64}$/u);
const positive = z.number().int().positive().safe();
const tick = z.number().int().nonnegative().max(0xffffffff);
const recognition = z.object({
  text: z.string().min(1).max(262144), language: z.string().min(1).max(128), lineCount: positive,
}).strict();
const provider = z.array(z.object({
  type: z.enum(["Button", "Pane", "Text", "TreeItem"]), name: z.string().min(1).max(4096), on: z.boolean(),
  rid: z.string().regex(/^42(?:\.-?\d+){1,15}$/u), aid: z.string().max(4096),
}).strict()).min(1).max(1200);
const providerWindows = z.array(z.object({
  hwnd: positive, pid: positive, x: z.number().int(), y: z.number().int(), w: z.number().int().nonnegative(), h: z.number().int().nonnegative(),
  cls: z.string().min(1).max(255), title: z.string().max(510), minimiert: z.boolean(), hung: z.boolean(),
}).strict()).min(1).max(256);
type WindowSet = z.infer<typeof providerWindows>;
type WarningIdentity = { expectedRootHwnd: number; expectedPid: number; hwnd: number; title: string };

// Only the broker can supply the worker's system-aware coordinates and full
// UIA control view. Cross-check both against the process-local Qt evidence.
function checkWindows(reply: QtNativeReply, binding: MainWindowBinding, dialog: QtProcessWindow, closed: boolean) {
  const { inventory } = binding;
  const expected = inventory.windows.filter(w => !(closed && w.hwnd === dialog.hwnd));
  const windows = providerWindows.parse(reply.windows);
  // Input indicators can appear after the first provider call. Only these
  // known untitled overlays may change, and they stay in the reported list.
  if (reply.providerComplete !== true || reply.warningCaptureProtocol !== 1 || expected.length !== windows.filter(w => w.title).length
    || new Set(windows.map(w => w.hwnd)).size !== windows.length || windows.some(w => w.hung || w.minimiert || w.pid !== binding.main.pid
      || (w.title ? !expected.some(e => e.hwnd === w.hwnd && e.class === w.cls && e.title === w.title)
        : !isSystemOverlay({ ...w, class: w.cls }))))
    throw fail(closed ? "postcondition-failed" : "stale-window", "Die sichtbaren Fenster stimmen nicht mit der gebundenen Warnung überein.");
  const simple = projectSimpleDialogList(windows.filter(w => w.hwnd !== dialog.hwnd), { ok: true });
  if (!simple || !Array.isArray(simple.windows)) throw fail("dialog-unreadable", "Ein weiteres Fenster ist nicht sicher zugeordnet.");
  return { windows, peers: simple.windows as Record<string, unknown>[] };
}

function providerDecision(data: unknown, nodes: QtSnapshotNode[], hwnd: number) {
  // CUIAutomation can expose the Win32 non-client caption control in addition
  // to the content view returned by the worker's proxy-free UIA walk. Remove
  // only this exact HWND-bound system provider ID, never a Qt Close button.
  const caption = "42." + (hwnd | 0) + ".3.-2147483647." + (hwnd | 0) + ".-2.5";
  const all = provider.parse(data);
  const items = all.filter(n => !(n.type === "Button" && n.aid === "Close" && n.rid === caption));
  const canonical = (node: Pick<QtSnapshotNode, "type" | "name" | "on" | "rid" | "aid">) =>
    JSON.stringify([node.type, ["Button", "Pane"].includes(node.type) ? node.name : normalized(node.name), node.on, node.rid, node.aid]);
  const qt = nodes.filter(n => n.name && ["Button", "Pane", "Text", "TreeItem"].includes(n.type));
  if (new Set(all.map(n => n.rid)).size !== all.length || JSON.stringify(items.map(canonical).sort()) !== JSON.stringify(qt.map(canonical).sort()))
    throw fail("dialog-unreadable", "Qt und UI Automation liefern unterschiedliche Texte oder Aktionen des Prüfhinweises.");
  const buttons = items.flatMap(node => {
    if (node.type !== "Button" && node.type !== "Pane") return [];
    const name = SSE_DIALOG_BUTTONS.find(label => psEquals(label, node.name));
    return name ? [{ name, enabled: node.on, rid: node.rid, type: node.type, source: "uia", path: null }] : [];
  });
  const texts = [...new Set(items.filter(n => n.type === "Text" || n.type === "TreeItem").map(n => normalized(n.name)).filter(Boolean))];
  return { buttons, texts };
}

function verifyReply(result: QtNativeReply, identity: WarningIdentity, mutation = false) {
  if (!result.ok) throw new QtNativeTransportError(String(result.error ?? "Warnfenster nicht lesbar."),
    String(result.code ?? "dialog-unreadable"), result.outcomeUnknown === true);
  if (result.controllerBound !== true || result.mutationAttempted !== mutation || result.outcomeUnknown === true
    || result.pid !== identity.expectedPid || result.hwnd !== identity.hwnd || result.mainHwnd !== identity.expectedRootHwnd || result.title !== identity.title)
    throw fail("native-contract", "Die Warnung ist nicht an die angeforderte Sitzung gebunden.");
}

async function observe(read: PageRead, op: "warning_capture" | "warning_check", identity: WarningIdentity, details: Record<string, unknown>) {
  const { result, durationMs } = await read.client.request(op, { ...identity, ...details }, read.budget(), read.signal);
  read.nativeDurationMs += durationMs;
  read.budget();
  verifyReply(result, identity);
  if ((op === "warning_capture" ? result.warningCaptureProtocol : result.warningCheckProtocol) !== 1 || typeof result.closed !== "boolean")
    throw fail("native-contract", "Die Antwort enthält keine vollständige Prüfung des Dialogfensters.");
  return result;
}

async function readAfterDismissal(read: PageRead, identity: WarningIdentity, waitMs: number, binding: MainWindowBinding, dialog: QtProcessWindow) {
  const deadline = performance.now() + waitMs;
  while (performance.now() < deadline) {
    const poll = await observe(read, "warning_check", identity, { expectClosed: true, readAfter: false });
    if (poll.closed) {
      await delay(Math.min(read.budget(), 200), undefined, { signal: read.signal });
      break;
    }
    await delay(Math.min(100, read.budget(), Math.max(1, deadline - performance.now())), undefined, { signal: read.signal });
  }
  const final = await observe(read, "warning_check", identity, { expectClosed: true, readAfter: true });
  if (!final.closed) throw fail("postcondition-failed", "Das Warnfenster wurde nicht nachweislich geschlossen. Keine Wiederholung.");
  const { windows } = checkWindows(final, binding, dialog, true);
  return { windows, dirty: z.boolean().parse(final.dirty) };
}

function pngImage(raw: QtNativeReply, include: boolean): string | null {
  if (!include && raw.image === undefined) return null;
  if (!include || typeof raw.image !== "string" || textSha256(raw.image) !== raw.imageDigest) throw fail("native-contract", "Unerwartetes Warnungsbild.");
  const png = Buffer.from(raw.image, "base64");
  if (png.length < 33 || png.length > 11 * 1024 * 1024 || png.toString("base64") !== raw.image
    || png.readBigUInt64BE() !== 0x89504e470d0a1a0an || png.readUInt32BE(16) !== raw.w || png.readUInt32BE(20) !== raw.h)
    throw fail("native-contract", "Ungültiges Kontrollbild.");
  return raw.image;
}

function descriptor(windows: WindowSet, peers: Record<string, unknown>[], dialog: QtProcessWindow,
  decision: ReturnType<typeof providerDecision>, fingerprint: string): WorkerResult {
  const entries = windows.map(({ hung: _hung, ...w }) => w.hwnd !== dialog.hwnd ? peers.find(p => p.hwnd === w.hwnd)! : {
    ...w, kind: "qt-dialog", ...decision, fingerprint, recoveryPrompt: false, requiresCaseBinding: false, updatePrompt: false,
    uiaReadOk: true, uiaError: null, msaaReadOk: false, msaaError: null,
  });
  return { ok: true, windows: entries, count: entries.length, dialogs: entries.filter(w => w.kind === "qt-dialog") };
}

export async function warningTransaction(read: PageRead, mode: WarningMode, args: Readonly<Record<string, unknown>>, binding: MainWindowBinding,
  dialog: QtProcessWindow, nodes: QtSnapshotNode[], content: WorkerResult & { fingerprint: string }): Promise<WorkerResult> {
  const identity = { expectedRootHwnd: binding.main.hwnd, expectedPid: binding.main.pid, hwnd: dialog.hwnd, title: dialog.title };
  const treeDigest = textSha256(JSON.stringify(nodes.map(n => [n.i, n.p, n.d, n.type, n.name, n.on, n.aid, n.rid, n.x, n.y, n.w, n.h])));
  const ocr = mode !== "list", includeImage = mode === "read" && args.includeImage === true;
  const raw = await observe(read, "warning_capture", identity, { treeDigest, ocr, includeImage, readDirty: mode === "answer" });
  if (raw.closed || raw.treeDigest !== treeDigest || raw.ocr !== ocr || raw.includeImage !== includeImage || raw.readDirty !== (mode === "answer"))
    throw fail("native-contract", "Die Prüfung des Warnfensters ist unvollständig.");
  const inputTick = tick.parse(raw.inputTick);
  const { windows, peers } = checkWindows(raw, binding, dialog, false);
  const decision = providerDecision(raw.provider, nodes, dialog.hwnd);
  const imageDigest = ocr ? digest.parse(raw.imageDigest) : z.literal("").parse(raw.imageDigest);
  const image = pngImage(raw, includeImage);
  const proof = { treeDigest, imageDigest, ocr };
  if (mode !== "answer") {
    const check = await observe(read, "warning_check", identity, proof);
    if (check.closed || check.treeDigest !== treeDigest || check.imageDigest !== imageDigest)
      throw fail("stale-window", "Die Warnung hat sich während des Lesens geändert.");
  }
  if (mode === "list") return descriptor(windows, peers, dialog, decision, content.fingerprint);
  const body = recognition.parse(raw.recognition);
  if (!body.text.trim() || !positive.safeParse(raw.w).success || !positive.safeParse(raw.h).success)
    throw fail("dialog-unreadable", "Windows-OCR hat keinen verwertbaren Warnungstext geliefert.");
  const bodyFingerprint = textSha256(body.text);
  if (mode === "read") return { ...content, leseweg: "qt-uia-title-actions-plus-ocr-body", uiaReadOk: true,
    ocrVerwendet: true, ocrOk: true, sprache: body.language, zeilen: body.lineCount, text: body.text, bodyFingerprint, bildBase64: image,
    hinweis: "Qt und UI Automation bestätigen die Meldungstitel und Aktionen. Windows-OCR liest den Fließtext des gebundenen Warnfensters." };

  const expectedFingerprint = String(args.fingerprint).toUpperCase(), expectedBodyFingerprint = String(args.bodyFingerprint).toUpperCase();
  if (expectedFingerprint !== content.fingerprint) return { ok: false, kind: "fingerprint-mismatch",
    error: "Der Prüfhinweis hat sich geändert. Keine Antwort ausgeführt.", expectedFingerprint, actualFingerprint: content.fingerprint,
    title: dialog.title, ...decision, mutationAttempted: false };
  if (expectedBodyFingerprint !== bodyFingerprint) return { ok: false, kind: "body-fingerprint-mismatch",
    error: "Der OCR-Text hat sich geändert. Keine Antwort ausgeführt.", expectedBodyFingerprint, actualBodyFingerprint: bodyFingerprint,
    title: dialog.title, hwnd: dialog.hwnd, mutationAttempted: false };
  if ([dialog.title, body.text, ...nodes.map(node => node.name)].some(transmissionName))
    throw fail("blocked", "Der Prüfhinweis enthält einen Übermittlungsbezug.");
  const targets = nodes.filter(n => (n.type === "Button" || n.type === "Pane") && psEquals(n.name, "Jetzt ignorieren"));
  const target = targets[0];
  if (targets.length !== 1 || !target || target.type !== "Button" || target.name !== "Jetzt ignorieren" || !target.on || !target.aid
    || target.w <= 0 || target.h <= 0) throw fail("ambiguous", "Die passive Warnungsaktion ist nicht eindeutig gebunden.");
  const before = z.boolean().parse(raw.dirty);
  const command = { ...identity, ...proof, button: target.name, aid: target.aid, rid: target.rid, expectedInputTick: inputTick };
  if (read.budget() <= 200) throw fail("native-timeout", "Für die Kontrolle der Antwort fehlt die Zeit.");
  const reply = await read.client.requestAcknowledged("warning_dismiss", command, read.budget(), read.signal);
  read.nativeDurationMs += reply.durationMs;
  const result = reply.result;
  read.actionStarted = result.mutationAttempted === true;
  verifyReply(result, identity, true);
  if (reply.receiptAcknowledged !== true || result.warningDismissProtocol !== 1 || result.treeDigest !== treeDigest
    || result.imageDigest !== imageDigest || result.rid !== target.rid || result.aid !== target.aid || result.button !== target.name || result.inputTick !== inputTick)
    throw new QtNativeTransportError("Die Aktion wurde nicht eindeutig bestätigt. Keine Wiederholung.", "native-contract", true);
  const after = await readAfterDismissal(read, identity, Number(args.waitMs ?? 900), binding, dialog);
  return { ok: true, answered: target.name, requestedAnswer: args.button, method: "Qt QAbstractButton::click", hwnd: dialog.hwnd,
    closed: true, advancedToChildDialog: false, verified: true, recoveryDiscarded: false, caseHashUnchanged: null,
    caseBindingModeAfter: null, startedWithoutCaseFile: null, ungespeichertVorher: before, ungespeichertNachher: after.dirty,
    ungespeichertEingefuehrt: !before && after.dirty, newDialogs: [],
    windows: after.windows.map(({ hung, ...window }) => ({ ...window, haengt: hung })) };
}
