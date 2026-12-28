import { createConnection } from "node:net";
import { performance } from "node:perf_hooks";
import type { Duplex } from "node:stream";
import { QtNativeAcknowledgmentError, QtNativeTransportError, validateQtNativeBinding } from "./qt-native-binding.js";
import type { QtNativeAcknowledgedMeasurement, QtNativeBinding, QtNativeMeasurement, QtNativeReply } from "./qt-native-binding.js";
export { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-binding.js";
export type { QtNativeAcknowledgedMeasurement, QtNativeBinding, QtNativeMeasurement, QtNativeReply } from "./qt-native-binding.js";

const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** A rejected GUI ping proves no peer identity; preserve only fixed failure codes and truthful outcome evidence. */
export function rejectQtNativePing(result: QtNativeReply): void {
  if (result.ok !== false) return;
  const kind = result.code === "GUI_QUEUE_TIMEOUT" || result.code === "GUI_OPERATION_TIMEOUT" ? result.code : "native-handshake";
  throw new QtNativeTransportError(`Native readiness rejected: ${kind}.`, kind, result.outcomeUnknown !== false);
}

function negotiatedExtensions(offered?: Record<string, unknown>) {
  const caseModel = offered?.caseModelProtocol === 1;
  const caseInsight = caseModel && offered?.caseInsightProtocol === 1;
  return Object.freeze({
    checkerCard: offered?.checkerCardProtocol === 1, menuTrigger: offered?.menuTriggerProtocol === 1,
    csvExport: offered?.menuTriggerProtocol === 1 && offered?.csvExportTriggerProtocol === 1,
    exportFolder: offered?.exportFolderProtocol === 1,
    saveAs: offered?.menuTriggerProtocol === 1 && offered?.saveAsProtocol === 1, webLink: offered?.webLinkProtocol === 1,
    exportLink: offered?.webLinkProtocol === 1 && offered?.exportLinkProtocol === 1,
    caseModel,
    caseGoto: caseModel && offered?.caseGotoProtocol === 1,
    caseInsight,
    caseText: caseModel && offered?.caseTextProtocol === 2,
    caseSummary: caseModel && offered?.caseSummaryProtocol === 1,
    casePageStatus: caseModel && offered?.casePageStatusProtocol === 1,
    caseExplanations: caseModel && offered?.caseExplanationsProtocol === 1,
    caseFileStatus: caseInsight && offered?.caseFileStatusProtocol === 1,
    caseContentVersions: caseInsight && offered?.caseContentVersionsProtocol === 1,
    casePageTopics: caseModel && offered?.casePageTopicsProtocol === 1,
    casePageActivation: caseModel && offered?.casePageActivationProtocol === 1,
    caseFilterDetails: caseModel && offered?.caseFilterDetailsProtocol === 1,
    caseFileVersion: caseInsight && offered?.caseFileVersionProtocol === 1,
    caseNavigationSettings: caseInsight && offered?.caseNavigationSettingsProtocol === 1,
    casePageNotes: caseModel && offered?.casePageNotesProtocol === 1,
    caseNote: caseModel && offered?.caseNoteProtocol === 1
  });
}

interface PendingRequest {
  resolve(value: QtNativeMeasurement): void;
  reject(error: Error): void;
  startedAt: number;
  timer: NodeJS.Timeout;
  removeAbortListener(): void;
}

/**
 * Framed local transport for the in-process Qt bridge. It never retries a
 * submitted request: a broken connection cannot prove a mutation did not run.
 * Callers must establish the binding with the verified native loader first.
 */
export class QtNativeClient {
  private extensions = negotiatedExtensions();
  get extensionsAvailable() { return this.extensions; }

  private nextId = 0;
  private pending = new Map<number, PendingRequest>();
  private responseHeader = Buffer.allocUnsafe(4);
  private responseHeaderBytes = 0;
  private responseLength = 0;
  private responseBody: Buffer | undefined;
  private responseBodyBytes = 0;
  private failure: QtNativeTransportError | undefined;
  private acknowledging = false;

  private constructor(private socket: Duplex, readonly binding: Readonly<QtNativeBinding>) {
    socket.on("data", chunk => this.acceptData(chunk));
    socket.on("error", () => this.fail("Native pipe failed.", "native-connection", this.pending.size > 0));
    socket.on("close", () => this.fail("Native pipe closed.", "native-connection", this.pending.size > 0));
    socket.on("end", () => this.fail("Native response stream ended.", "native-connection", this.pending.size > 0));
  }

  static async connect(binding: QtNativeBinding, timeoutMs = 5_000): Promise<QtNativeClient> {
    validateQtNativeBinding(binding, timeoutMs);
    const socket = createConnection(binding.pipe);
    const client = new QtNativeClient(socket, Object.freeze({ ...binding }));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        const error = client.fail("Native connection deadline exceeded.", "native-connect-timeout");
        reject(error);
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        socket.off("connect", connected);
        socket.off("error", failed);
        socket.off("close", closed);
      };
      const connected = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(client.failure ?? client.fail("Native connection failed.", "native-connection")); };
      const closed = () => { cleanup(); reject(client.failure ?? client.fail("Native connection closed before readiness.", "native-connection")); };
      socket.once("connect", connected);
      socket.once("error", failed);
      socket.once("close", closed);
    });
    return client.handshake(timeoutMs);
  }

  /** Take ownership of a ready byte stream whose OS peer the native broker has verified. */
  static async connectStream(binding: QtNativeBinding, stream: Duplex, timeoutMs = 5_000): Promise<QtNativeClient> {
    try {
      validateQtNativeBinding(binding, timeoutMs);
      if (stream.destroyed || !stream.readable || !stream.writable || stream.readableObjectMode || stream.writableObjectMode) {
        throw new QtNativeTransportError("Native transport must be a live binary duplex stream.", "native-stream");
      }
    } catch (error) { stream.destroy(); throw error; }
    const client = new QtNativeClient(stream, Object.freeze({ ...binding }));
    stream.resume();
    return client.handshake(timeoutMs);
  }

  private async handshake(timeoutMs: number): Promise<QtNativeClient> {
    try {
      const binding = this.binding;
      const { result } = await this.request("ping", {}, timeoutMs);
      rejectQtNativePing(result);
      const mismatches = [
        result.ok !== true ? "ok" : undefined,
        result.pid !== binding.pid ? "pid" : undefined,
        result.hwnd !== binding.hwnd ? "hwnd" : undefined,
        result.creationTime !== binding.creationTime ? "creationTime" : undefined,
        result.bridgeProtocol !== 1 ? "bridgeProtocol" : undefined,
        result.guiThread !== true ? "guiThread" : undefined,
      ].filter((field): field is string => field !== undefined);
      if (mismatches.length) {
        throw new QtNativeTransportError(`Native peer mismatch: ${mismatches.join(", ")}.`, "native-peer");
      }
      // Only a verified handshake opts a bridge into new mutations.
      const offered = result.capabilities as Record<string, unknown> | undefined;
      this.extensions = negotiatedExtensions(offered);
      return this;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  request(
    operation: string,
    args: Readonly<Record<string, unknown>> = {},
    timeoutMs = 5_000,
    signal?: AbortSignal,
  ): Promise<QtNativeMeasurement> {
    if (this.acknowledging) return Promise.reject(new QtNativeTransportError("A native receipt transaction is in progress.", "native-transaction-busy"));
    return this.requestFrame(operation, args, timeoutMs, signal);
  }

  /** Receive a complete reply and acknowledge its mutation receipt within one deadline; never replay. */
  async requestAcknowledged(
    operation: string, args: Readonly<Record<string, unknown>> = {}, timeoutMs = 5_000, signal?: AbortSignal,
  ): Promise<QtNativeAcknowledgedMeasurement> {
    if (this.acknowledging || this.pending.size) throw new QtNativeTransportError("The native transport already has an active request.", "native-transaction-busy");
    this.acknowledging = true;
    const started = performance.now();
    try {
      const received = await this.requestFrame(operation, args, timeoutMs, signal);
      const result = received.result, receipt = result.mutationReceipt;
      const invalid = (message: string, kind = "native-mutation-receipt") => {
        this.fail(message, kind, true);
        return new QtNativeAcknowledgmentError(message, kind, result);
      };
      if (typeof result.mutationAttempted !== "boolean") throw invalid("Native reply did not identify whether a mutation was attempted.");
      if ((result.outcomeUnknown !== undefined && typeof result.outcomeUnknown !== "boolean") || (result.ok && result.outcomeUnknown === true)) {
        throw invalid("Native reply has inconsistent outcome evidence.");
      }
      if (receipt === undefined && (!result.mutationAttempted || result.outcomeUnknown === true)) {
        return { ...received, durationMs: performance.now() - started, mutationAckMs: 0, receiptAcknowledged: false };
      }
      if (!result.mutationAttempted || result.outcomeUnknown === true || typeof receipt !== "string"
        || !/^[1-9][0-9]{0,19}$/u.test(receipt) || BigInt(receipt) > 0xffffffffffffffffn) {
        throw invalid("Native reply has no valid receipt for its known attempted mutation.");
      }
      const remaining = Math.floor(timeoutMs - (performance.now() - started));
      if (remaining < 1) throw invalid("Mutation reply received after its acknowledgment budget expired.", "native-timeout");
      try {
        const acknowledgment = await this.requestFrame("mutation_ack", { receipt }, remaining, signal);
        if (acknowledgment.result.ok !== true || acknowledgment.result.acknowledged !== true
          || acknowledgment.result.receipt !== receipt
          || (acknowledgment.result.outcomeUnknown !== undefined && acknowledgment.result.outcomeUnknown !== false)) {
          throw invalid("Native peer did not acknowledge the exact mutation receipt.");
        }
        return { ...received, durationMs: performance.now() - started, mutationAckMs: acknowledgment.durationMs, receiptAcknowledged: true };
      } catch (error) {
        if (error instanceof QtNativeAcknowledgmentError) throw error;
        throw invalid("Mutation reply received but acknowledgment failed; inspect the result and do not resend the mutation.",
          error instanceof QtNativeTransportError ? error.kind : "native-mutation-receipt");
      }
    } finally { this.acknowledging = false; }
  }

  private requestFrame(
    operation: string, args: Readonly<Record<string, unknown>>, timeoutMs: number, signal?: AbortSignal,
  ): Promise<QtNativeMeasurement> {
    if (this.failure) return Promise.reject(this.failure);
    if (!/^[a-z][a-z0-9_]{0,63}$/u.test(operation)
      || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000
      || ["id", "op", "nonce"].some(field => Object.hasOwn(args, field))) {
      return Promise.reject(new QtNativeTransportError("Invalid native request envelope.", "native-request"));
    }
    if (signal?.aborted) return Promise.reject(new QtNativeTransportError("Native request cancelled before submission.", "aborted"));
    if (this.pending.size >= 32) return Promise.reject(new QtNativeTransportError("Native request queue is full.", "native-queue-full"));
    const id = ++this.nextId;
    let payload: Buffer;
    try { payload = Buffer.from(JSON.stringify({ ...args, id, op: operation, nonce: this.binding.nonce })); }
    catch { return Promise.reject(new QtNativeTransportError("Native request is not JSON serializable.", "native-request")); }
    if (payload.byteLength > MAX_REQUEST_BYTES) {
      return Promise.reject(new QtNativeTransportError("Native request exceeds the frame limit.", "native-request-size"));
    }
    if (signal?.aborted) return Promise.reject(new QtNativeTransportError("Native request cancelled before submission.", "aborted"));
    const header = Buffer.allocUnsafe(4);
    header.writeUInt32LE(payload.byteLength);
    return new Promise<QtNativeMeasurement>((resolve, reject) => {
      const abort = () => this.fail("Native request cancelled after submission; completion must be checked before retry.", "aborted", true);
      const timer = setTimeout(() => {
        this.fail("Native response deadline exceeded; completion must be checked before retry.", "native-timeout", true);
      }, timeoutMs);
      this.pending.set(id, {
        resolve, reject, timer, startedAt: performance.now(),
        removeAbortListener: () => signal?.removeEventListener("abort", abort),
      });
      signal?.addEventListener("abort", abort, { once: true });
      try { this.socket.write(Buffer.concat([header, payload])); }
      catch { this.fail("Native request submission failed; completion must be checked before retry.", "native-connection", true); }
    });
  }

  close(): void {
    this.fail("Native session closed by its owner.", "native-closed", this.pending.size > 0);
  }

  private acceptData(chunk: Buffer): void {
    if (this.failure) return;
    try {
      if (!Buffer.isBuffer(chunk)) throw new Error("Native response stream must provide binary chunks.");
      // No request can return more than one bounded response. Outstanding
      // request count is also bounded, preventing an unbounded receive queue.
      const bufferedBytes = this.responseLength ? 4 + this.responseBodyBytes : this.responseHeaderBytes;
      if (bufferedBytes + chunk.byteLength > (MAX_RESPONSE_BYTES + 4) * Math.max(1, this.pending.size)) {
        throw new Error("Native receive buffer exceeded its bound.");
      }
      let offset = 0;
      while (offset < chunk.byteLength) {
        if (this.responseLength === 0) {
          const headerBytes = Math.min(4 - this.responseHeaderBytes, chunk.byteLength - offset);
          chunk.copy(this.responseHeader, this.responseHeaderBytes, offset, offset + headerBytes);
          this.responseHeaderBytes += headerBytes;
          offset += headerBytes;
          if (this.responseHeaderBytes < 4) return;
          this.responseLength = this.responseHeader.readUInt32LE(0);
          if (this.responseLength === 0 || this.responseLength > MAX_RESPONSE_BYTES) {
            throw new Error("Invalid native response frame length.");
          }
        }
        const available = chunk.byteLength - offset;
        if (available === 0) return;
        if (!this.responseBody && available >= this.responseLength) {
          // A complete body can be decoded directly. Fragmented bodies own one
          // bounded allocation; each arriving byte is copied only once.
          const body = chunk.subarray(offset, offset + this.responseLength);
          offset += this.responseLength;
          this.resetResponseFrame();
          this.acceptResponse(body);
        } else {
          this.responseBody ??= Buffer.allocUnsafe(this.responseLength);
          const bodyBytes = Math.min(this.responseLength - this.responseBodyBytes, available);
          chunk.copy(this.responseBody, this.responseBodyBytes, offset, offset + bodyBytes);
          this.responseBodyBytes += bodyBytes;
          offset += bodyBytes;
          if (this.responseBodyBytes < this.responseLength) return;
          const body = this.responseBody;
          this.resetResponseFrame();
          this.acceptResponse(body);
        }
      }
    } catch {
      this.fail("Invalid native response frame.", "native-protocol", true);
    }
  }

  private resetResponseFrame(): void {
    this.responseHeaderBytes = 0;
    this.responseLength = 0;
    this.responseBody = undefined;
    this.responseBodyBytes = 0;
  }

  private acceptResponse(body: Buffer): void {
    const value: unknown = JSON.parse(UTF8.decode(body));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Native response must be an object.");
    const response = value as Partial<QtNativeReply>;
    if (!Number.isSafeInteger(response.id) || typeof response.ok !== "boolean") throw new Error("Invalid native response envelope.");
    const pending = this.pending.get(response.id!);
    if (!pending) throw new Error("Native response has an unknown or repeated request id.");
    this.pending.delete(response.id!);
    clearTimeout(pending.timer);
    pending.removeAbortListener();
    pending.resolve({ result: response as QtNativeReply, durationMs: performance.now() - pending.startedAt });
  }

  private fail(message: string, kind: string, outcomeUnknown = false): QtNativeTransportError {
    this.failure ??= new QtNativeTransportError(message, kind, outcomeUnknown);
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.removeAbortListener();
      pending.reject(this.failure);
    }
    this.pending.clear();
    this.resetResponseFrame();
    this.socket.destroy();
    return this.failure;
  }
}
