import { setTimeout as delay } from "node:timers/promises";
import type { z } from "zod";
import { QtNativeAcknowledgmentError, QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { processWindowInventorySchema } from "./qt-native-projections.js";
import {
  receiptDetailSnapshot, receiptDirtyState, receiptList, receiptPolicySchema, receiptState, receiptWindowSet,
  type ReceiptListProjection,
} from "./qt-native-receipts.js";
import type { QtSnapshotNode } from "./qt-native-snapshot.js";

/** Shared run of an acknowledged, input-free receipt-manager transaction. */
type ReceiptPolicy = z.infer<typeof receiptPolicySchema>;
type Detail = Awaited<ReturnType<typeof receiptDetailSnapshot>>;

export const SHA256 = /^[A-F0-9]{64}$/u;
const TRANSITIONAL = new Set(["state-unknown", "profile-contract", "native-incomplete", "window-obstructed", "precondition-failed"]);
/** A GUI thread busy loading the preview may cancel a read before dispatch; that read never ran. */
const BUSY = new Set(["GUI_QUEUE_TIMEOUT", "GUI_PREPARATION_CANCELLED"]);
export const visible = (node: QtSnapshotNode) => node.w > 0 && node.h > 0;
export const single = (nodes: QtSnapshotNode[], suffix: string) => {
  const matches = nodes.filter(node => visible(node) && node.aid.endsWith(suffix));
  return matches.length === 1 ? matches[0]! : undefined;
};

/** Navigation and detail close update on a later UI tick. Opening a row can finish synchronously. */
export const RECEIPT_TRANSITION_MS = 100;
export async function waitForReceiptTransition(deadline: number, signal?: AbortSignal) {
  const left = deadline - performance.now();
  if (left > 0) await delay(Math.min(left, RECEIPT_TRANSITION_MS), undefined, { signal });
}

/** Once a passive read misses a transition, check again promptly, then back off. */
export async function retryReceiptRead(deadline: number, attempt: number, signal?: AbortSignal) {
  const left = deadline - performance.now();
  if (left <= 0) return false;
  await delay(Math.min(left, 25 * Math.min(attempt, 4)), undefined, { signal });
  return performance.now() < deadline;
}

export class ReceiptRun<Policy extends ReceiptPolicy = ReceiptPolicy> {
  private readonly started = performance.now();
  mutationStarted = false;
  nativeDurationMs = 0;
  transitionalError: string | undefined;
  constructor(readonly client: QtNativeClient, readonly policy: Policy, readonly timeoutMs: number,
    readonly signal?: AbortSignal) {}

  budget() {
    const value = Math.floor(this.timeoutMs - (performance.now() - this.started));
    if (value < 1) throw new QtNativeTransportError("Native receipt deadline expired.", "native-timeout", this.mutationStarted);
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
  /** expectedRootHwnd binds the press to the exact window the node was read from. */
  async press(node: QtSnapshotNode, expectedRootHwnd: number, toolTitle = this.policy.title) {
    const reply = await this.change("accessibility_action", {
      toolTitle, expectedRootHwnd, action: "press", rid: node.rid, aid: node.aid, expectedName: node.name,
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
