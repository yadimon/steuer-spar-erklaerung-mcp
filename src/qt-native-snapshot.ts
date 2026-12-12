import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";

const text = z.string().max(65_536);
const integer = z.number().int().safe();
const nodeSchema = z.object({
  i: integer.nonnegative(), p: integer.min(-1), d: integer.min(0).max(16),
  type: text, name: text, aid: text, rid: z.string().regex(/^42\.-?\d+(?:\.4\.-?\d+)?$/u),
  x: integer, y: integer, w: integer.nonnegative(), h: integer.nonnegative(), on: z.boolean(),
  val: text.nullable(), ro: z.boolean().nullable(), checked: z.union([z.boolean(), z.literal("unbestimmt")]).nullable(),
  selected: z.boolean().nullable(), scroll: z.null(),
}).strict();
export type QtSnapshotNode = z.infer<typeof nodeSchema>;
const nativeRid = z.string().regex(/^42\.-?\d+(?:\.4\.-?\d+)?$/u);
const tableProofSchema = z.object({
  tableAid: text.min(1), tableRid: nativeRid, rowCount: integer.nonnegative(), columnCount: integer.nonnegative(),
  complete: z.boolean(), canFetchMore: z.boolean(), incompleteReason: text.nullable(),
  headers: z.array(text).max(64), hiddenColumns: z.array(integer.nonnegative()).max(64),
  hiddenRows: z.array(integer.nonnegative()).max(1000),
  rows: z.array(z.object({ row: integer.nonnegative(), names: z.array(text).max(64),
    rids: z.array(nativeRid).max(64) }).strict()).max(1000),
}).strict();
export type QtReceiptTableProof = z.infer<typeof tableProofSchema>;
export function validateQtReceiptTableProof(proof: QtReceiptTableProof): void {
  const unique = (values: number[], limit: number) => new Set(values).size === values.length && values.every(value => value < limit);
  const rids = proof.rows.flatMap(row => row.rids);
  const bounded = proof.rowCount <= 1000 && proof.columnCount >= 1 && proof.columnCount <= 64
    && proof.rowCount * proof.columnCount <= 20_000;
  if (!unique(proof.hiddenRows, proof.rowCount) || !unique(proof.hiddenColumns, proof.columnCount)
    || new Set(rids).size !== rids.length || rids.includes(proof.tableRid)
    || (proof.complete && (!bounded || proof.canFetchMore || proof.incompleteReason !== null
      || proof.rows.length !== proof.rowCount || proof.headers.length !== proof.columnCount
      || proof.rows.some((row, index) => row.row !== index || row.names.length !== proof.columnCount || row.rids.length !== proof.columnCount)))
    || (!proof.complete && (!proof.incompleteReason || proof.rows.length !== 0))) {
    throw new QtNativeTransportError("The native receipt table proof is incomplete or contradictory.", "native-contract");
  }
}
const snapshotSchema = z.object({
  ok: z.literal(true), controllerBound: z.literal(true), scope: z.literal("qt-accessibility-content"),
  navigationModelProtocol: z.literal(1).optional(),
  checkerStartProtocol: z.literal(1).optional(),
  saveProtocol: z.literal(1).optional(),
  publicFieldProtocol: z.literal(1).optional(),
  rowGuard: z.literal(true).optional(),
  hwnd: integer.positive(), windowEnabled: z.boolean(), modalBlocked: z.boolean(), nodes: z.array(nodeSchema).max(5000),
  activeModalHwnd: integer.nonnegative().optional(),
  foreground: z.boolean().optional(),
  tableProof: tableProofSchema.nullable().optional(),
  /** The root's own AutomationId and name; the root is never a node, but an owned window is listed by them. */
  root: z.object({ aid: text, name: text }).strict().optional(),
  windowRect: z.object({ x: integer, y: integer, w: integer.nonnegative(), h: integer.nonnegative() }).strict(),
  exactMatches: z.object({ name: z.array(integer.nonnegative()).optional(), aid: z.array(integer.nonnegative()).optional(),
    type: z.array(integer.nonnegative()).optional() }).strict(),
  stats: z.object({
    n: integer.nonnegative(), err: z.literal(0), cyc: z.literal(0), cycleRid: z.literal(""), cycleName: z.literal(""),
    truncated: z.boolean(), depthLimited: z.boolean(), valErr: z.literal(0), scrollErr: z.literal(0),
    source: z.literal("qt"), fallbackReason: z.literal(""), snapshotMs: z.number().finite().nonnegative(),
  }).strict(),
});
const fail = (kind: string, error: string): WorkerResult => ({ ok: false, backend: "qt", kind, error });
/** Leave room for the bridge's fixed queue deadline before submitting another read. */
export const MIN_READ_RETRY_BUDGET_MS = 2500;

/** A fresh GUI-thread content tree with UIA-compatible runtime IDs. No UIA client or PowerShell process. */
export async function readQtNativeSnapshot(
  client: QtNativeClient, args: Readonly<Record<string, unknown>>, timeoutMs: number, signal?: AbortSignal,
  internal?: { tableProofAidSuffix: string } | { rowGuard: true },
) {
  if (args.hwnd !== undefined && args.hwnd !== client.binding.hwnd) {
    throw new QtNativeTransportError("Requested window differs from the verified native session.", "stale-window");
  }
  const maxNodes = typeof args.maxNodes === "number" ? args.maxNodes : 4000;
  const withProof = internal && "tableProofAidSuffix" in internal;
  const rowGuard = internal && "rowGuard" in internal;
  const request = {
    maxNodes, ...(typeof args.toolTitle === "string" ? { toolTitle: args.toolTitle } : {}),
    ...(withProof ? { tableProof: { aidSuffix: internal.tableProofAidSuffix } } : {}),
    ...(rowGuard ? { rowGuard: true } : {}),
    ...(typeof args.allowedModalTitle === "string" ? { allowedModalTitle: args.allowedModalTitle } : {}),
    ...(typeof args.allowedModalHwnd === "number" ? { allowedModalHwnd: args.allowedModalHwnd } : {}),
    ...(args.withValues === false ? { withValues: false } : {}),
    ...(args.withCellStates === true ? { withCellStates: true } : {}),
    ...(Array.isArray(args.aidSuffixes) ? { aidSuffixes: args.aidSuffixes } : {}),
    ...(Array.isArray(args.aidContains) ? { aidContains: args.aidContains } : {}),
    ...(args.equalitySelectors ? { equalitySelectors: args.equalitySelectors } : {}),
  };
  const started = performance.now();
  let nativeDurationMs = 0;
  let read: Awaited<ReturnType<QtNativeClient["request"]>>;
  for (let attempt = 1; ; attempt++) {
    const remaining = attempt === 1 ? timeoutMs : Math.max(1, Math.floor(timeoutMs - (performance.now() - started)));
    read = await client.request("accessibility_snapshot", request, remaining, signal);
    nativeDurationMs += read.durationMs;
    // The bridge atomically cancelled this read while it was still queued.
    // A busy GUI after an acknowledged action does not justify replaying that
    // action. Only this exact read, on the same session, may be submitted again.
    const cancelledRead = read.result.ok === false && read.result.code === "GUI_QUEUE_TIMEOUT"
      && read.result.mutationAttempted === false && read.result.outcomeUnknown === false;
    // Leave room for the bridge's fixed 2000-ms queue deadline and its reply.
    // A shorter retry could retire an otherwise healthy framed connection.
    if (!cancelledRead || attempt === 3 || timeoutMs - (performance.now() - started) < MIN_READ_RETRY_BUDGET_MS + 50) break;
    if (signal?.aborted) throw new QtNativeTransportError("Native snapshot aborted before another read.", "aborted");
    try { await delay(50, undefined, { signal }); }
    catch (error) {
      if (signal?.aborted) throw new QtNativeTransportError("Native snapshot aborted before another read.", "aborted");
      throw error;
    }
    if (timeoutMs - (performance.now() - started) < MIN_READ_RETRY_BUDGET_MS) break;
  }
  if (!read.result.ok) throw new QtNativeTransportError(String(read.result.error ?? "Native snapshot failed."),
    String(read.result.code ?? "native-read"), read.result.outcomeUnknown === true);
  const parsed = snapshotSchema.parse(read.result);
  const hasProof = Object.hasOwn(parsed, "tableProof");
  if (parsed.rowGuard && !rowGuard) throw new QtNativeTransportError("Unexpected partial row guard.", "native-contract");
  if (withProof && !hasProof) throw new QtNativeTransportError(
    "The native package lacks the receipt table proof; rebuild or update the native package.", "native-contract");
  if (!withProof && hasProof) throw new QtNativeTransportError("An unrequested native table proof was returned.", "native-contract");
  if (parsed.tableProof) validateQtReceiptTableProof(parsed.tableProof);
  const invalid = (message: string) => { throw new QtNativeTransportError(message, "native-contract"); };
  if (args.toolTitle === undefined && parsed.hwnd !== client.binding.hwnd) invalid("Snapshot returned another window.");
  if (parsed.stats.n !== parsed.nodes.length || parsed.nodes.length > maxNodes
    || (parsed.stats.depthLimited && !parsed.stats.truncated)) invalid("Inconsistent native snapshot bounds.");
  const seen = new Set<string>();
  for (const [index, node] of parsed.nodes.entries()) {
    if (node.i !== index || node.p >= index || seen.has(node.rid)
      || (node.p < 0 ? node.d !== 0 : node.d !== parsed.nodes[node.p]!.d + 1)) invalid("Invalid native snapshot tree or identity.");
    seen.add(node.rid);
    if (args.withValues === false && [node.val, node.ro, node.checked, node.selected].some(value => value !== null))
      invalid("A structural snapshot unexpectedly returned values.");
  }
  const selectors = Object.keys((args.equalitySelectors ?? {}) as Record<string, unknown>).sort();
  if (JSON.stringify(Object.keys(parsed.exactMatches).sort()) !== JSON.stringify(selectors)) invalid("Missing native selector comparisons.");
  for (const matches of Object.values(parsed.exactMatches)) {
    if (matches && (new Set(matches).size !== matches.length || matches.some(index => index >= parsed.nodes.length)))
      invalid("Invalid native selector comparison indices.");
  }
  return { ...parsed, nativeDurationMs };
}

/** The bridge folds its depth bound into `truncated`; a failure names the bound that was hit so the remedy fits. */
export function nativeTreeBoundReason(stats: { depthLimited: boolean }, subject = "Der native Seitenbaum"): string {
  return stats.depthLimited ? `${subject} ist tiefer als die Lesegrenze von 16 Ebenen` : `${subject} ueberschreitet die Lesegrenze`;
}

export function qtSnapshotArguments(args: Readonly<Record<string, unknown>>, profile: ProductProfile): Record<string, unknown> {
  if (args.toolWindow === undefined) return { ...args };
  const windows = profile.pageObjectsCatalog.windows;
  const definition = Object.hasOwn(windows, String(args.toolWindow)) ? windows[String(args.toolWindow)] : undefined;
  if (!definition) throw new QtNativeTransportError("Unknown catalogued tool window.", "bad-args");
  const window = z.object({ role: z.string(), title: z.string().min(1).max(4096) }).parse(definition);
  if (!window.role.startsWith("nonmodal-")) throw new QtNativeTransportError("The catalogued window is not nonmodal.", "blocked");
  return { ...args, toolTitle: window.title };
}

export async function executeQtNativeSnapshot(
  client: QtNativeClient, args: Readonly<Record<string, unknown>>, timeoutMs: number, signal?: AbortSignal,
): Promise<WorkerResult> {
  const result = await readQtNativeSnapshot(client, args, timeoutMs, signal);
  const types = Array.isArray(args.types) ? args.types.map(value => String(value).toLowerCase()) : [];
  const nodes = result.nodes.filter(node => (!types.length || types.includes(node.type.toLowerCase())) && (!args.namedOnly || node.name));
  return {
    ok: true, backend: "qt", hwnd: result.hwnd, toolWindow: args.toolWindow ?? "", canaryMs: null,
    stats: result.stats, count: nodes.length, nodes, nativeDurationMs: result.nativeDurationMs,
    scope: result.scope, responsivenessCheck: "bounded-gui-thread",
  };
}

/** Snapshot runtime IDs also resolve through a fresh native read; no cached value or guessed QObject path. */
export async function executeQtSnapshotGetValue(
  client: QtNativeClient, args: Readonly<Record<string, unknown>>, timeoutMs: number, signal?: AbortSignal,
): Promise<WorkerResult> {
  const result = await readQtNativeSnapshot(client, { hwnd: args.hwnd, maxNodes: 5000 }, timeoutMs, signal);
  if (!result.windowEnabled || result.modalBlocked) return fail("window-obstructed", "The native window is disabled or blocked by a modal dialog.");
  if (result.stats.truncated) return fail("native-incomplete", "The current tree exceeds the native read bound.");
  const nodes = result.nodes.filter(node => node.rid === args.rid
    && (!args.aid || node.aid.endsWith(String(args.aid)))
    && (!args.type || node.type.toLowerCase() === String(args.type).toLowerCase())
    && (!args.name || (args.contains ? node.name.toLowerCase().includes(String(args.name).toLowerCase())
      : node.name.toLowerCase() === String(args.name).toLowerCase())));
  if (nodes.length !== 1) return fail("not-found", "The current native tree does not contain the selected runtime ID.");
  const node = nodes[0]!;
  if (node.val === null) return fail("no-readable-value", "The selected control does not expose a readable text value.");
  return { ok: true, backend: "qt", value: node.val, readOnly: node.ro, aufgeloestUeber: "selektor",
    node, nativeDurationMs: result.nativeDurationMs };
}
