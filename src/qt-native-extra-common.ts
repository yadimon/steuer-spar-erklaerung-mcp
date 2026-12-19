import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { readBoundWindows } from "./qt-native-owned-windows.js";
import { nativeTreeBoundReason, readQtNativeSnapshot } from "./qt-native-snapshot.js";

export type PageSnapshot = Awaited<ReturnType<typeof readQtNativeSnapshot>>;

/** One deadline for window inventory, reads, optional movement and verified readback. */
export class PageRead {
  nativeDurationMs = 0;
  actionStarted = false;
  private readonly deadline: number;
  constructor(readonly client: QtNativeClient, readonly profile: ProductProfile, timeoutMs: number, readonly signal?: AbortSignal) {
    this.deadline = performance.now() + timeoutMs;
  }

  readonly budget = () => {
    const remaining = Math.floor(this.deadline - performance.now());
    if (this.signal?.aborted) throw new QtNativeTransportError("Page read cancelled.", "aborted");
    if (remaining < 1) throw new QtNativeTransportError("Page read deadline exceeded.", "native-timeout");
    return remaining;
  };

  async windows() {
    const bound = await readBoundWindows(this.client, this.profile, "Seite", this.budget, this.signal);
    if (bound.failure) throw new QtNativeTransportError(String(bound.failure.error), String(bound.failure.kind));
    this.nativeDurationMs += bound.windows.inventory.durationMs;
    return bound.windows;
  }

  async snapshot(toolTitle?: string, tableProofAidSuffix?: string) {
    const snapshot = await readQtNativeSnapshot(this.client, { maxNodes: 5000, toolTitle }, this.budget(), this.signal,
      tableProofAidSuffix ? { tableProofAidSuffix } : undefined);
    this.nativeDurationMs += snapshot.nativeDurationMs;
    if (!snapshot.windowEnabled || snapshot.modalBlocked) {
      throw new QtNativeTransportError("Ein Dialog blockiert das gebundene Fenster.", "dialog-open");
    }
    if (snapshot.stats.truncated) {
      throw new QtNativeTransportError(nativeTreeBoundReason(snapshot.stats), "native-incomplete");
    }
    if (!toolTitle && !snapshot.nodes.length) throw new QtNativeTransportError("Der native Seitenbaum ist leer.", "native-incomplete");
    return snapshot;
  }

  async change(operation: "accessibility_action" | "page_scroll" | "tree_scroll" | "navigation_reveal" | "combo_select" | "auxiliary_close"
    | "checker_expand" | "checker_collapse" | "web_link_activate" | "case_goto" | "case_note", target: Record<string, unknown>) {
    const reply = await this.client.requestAcknowledged(operation, target, this.budget(), this.signal);
    this.nativeDurationMs += reply.durationMs;
    const { result } = reply;
    this.actionStarted ||= result.mutationAttempted === true;
    if (!result.ok) throw new QtNativeTransportError(String(result.error ?? "The Qt operation failed."),
      String(result.code ?? "native-action"), result.outcomeUnknown === true);
    if (result.controllerBound !== true || result.mutationAttempted !== true || !reply.receiptAcknowledged) {
      throw new QtNativeTransportError("The Qt action has no confirmed dispatch.", "native-contract", true);
    }
    return result;
  }
}

/** A readback failure after movement must never turn into permission to reissue the action. */
export function pageReader(run: (read: PageRead, args: Readonly<Record<string, unknown>>) => Promise<WorkerResult>) {
  return async (client: QtNativeClient, args: Readonly<Record<string, unknown>>, timeoutMs: number,
    signal?: AbortSignal, profile?: ProductProfile): Promise<WorkerResult> => {
    if (!profile) return { ok: false, backend: "qt", kind: "bad-args", error: "Product profile missing." };
    if (args.hwnd !== undefined && args.hwnd !== client.binding.hwnd) {
      return { ok: false, backend: "qt", kind: "stale-window", error: "Das gebundene Hauptfenster stimmt nicht mehr." };
    }
    const read = new PageRead(client, profile, timeoutMs, signal);
    try {
      return { ...await run(read, args), backend: "qt", nativeDurationMs: read.nativeDurationMs };
    } catch (error) {
      const known = error instanceof QtNativeTransportError;
      const started = read.actionStarted || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true);
      const unknown = started || (known && error.outcomeUnknown);
      return { ok: false, backend: "qt", nativeDurationMs: read.nativeDurationMs,
        kind: known ? error.kind : "native-contract", error: known ? error.message : "The native page response was invalid.",
        outcomeUnknown: unknown, ...(unknown ? { retryable: false, resultingState: "unknown" } : {}),
        ...(started ? { mutationStarted: true } : {}) };
    }
  };
}
