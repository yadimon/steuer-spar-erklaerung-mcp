import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { executeNativeClose, parseNativeClose } from "../dist/native-close.js";
import { createApiExecutor } from "../dist/api-executor.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

import { unsupportedLoaderMode } from "../dist/native-loader-mode.js";

const modeError = { ok: false, error: "Unsupported loader mode" };
const diagnostic = Buffer.from(JSON.stringify(modeError));
assert.equal(unsupportedLoaderMode(1, null, 0, diagnostic), true);
for (const args of [[0, null, 0, diagnostic], [1, "SIGTERM", 0, diagnostic], [1, null, 1, diagnostic],
  [1, null, 0, Buffer.from(JSON.stringify({ ...modeError, mutationAttempted: true }))], [1, null, 0, Buffer.from("{")]]) {
  assert.equal(unsupportedLoaderMode(...args), false);
}
const loaderBuildIdentity = "SyntheticBuild";
const args = { hwnd: 42, pid: 7 };
const creationTime = "134000000000000000";
const options = { args, executable: "C:\\Test\\SSE.exe", timeoutMs: 30000, creationTime,
  package: { loaderPath: "must-not-run.exe", manifest: { buildIdentity: loaderBuildIdentity } } };
const clean = { ok: true, closeProtocol: 1, loaderBuildIdentity, loaderMs: 250, ...args, creationTime,
  mutationAttempted: true, closeRequested: true, outcomeUnknown: false, stillRunning: false,
  wasHung: false, killed: false, sollteSpeichern: false, speichernAntwort: null, unsavedChanges: false, discardChanges: false };
const parse = (patch, input = {}) => parseNativeClose({ ...clean, ...patch }, { ...options, args: { ...args, ...input } });
const accepted = parse({});
assert.equal(accepted.backend, "win32-uia");
assert.equal(accepted.stillRunning, false);
assert.equal(accepted.creationTime, undefined);
assert.equal(accepted.loaderBuildIdentity, undefined);
assert.equal(accepted.nativeMs, clean.loaderMs);
assert.equal(parse({ tipsVerified: true }).tipsVerified, true);
parseApiOperationResult("close", accepted);
assert.equal(parseNativeClose(clean, { ...options, args: { hwnd: args.hwnd } }).pid, args.pid);
const discard = { discardChanges: true };
const answer = { ...discard, unsavedChanges: true, speichernAntwort: "Nein" };
const forced = { ...discard, force: true };
const killed = { ...discard, killed: true, closeRequested: false, unsavedChanges: undefined };
assert.equal(parse(answer, discard).speichernAntwort, "Nein");
// The tips window may stay beside an answered save question; a forced end or a hung process never counts it as verified.
assert.deepEqual([parse({ ...answer, tipsVerified: true }, discard).speichernAntwort, parse({ ...answer, tipsVerified: true }, discard).tipsVerified],
  ["Nein", true]);
assert.equal(parse({ ...discard, tipsVerified: true }, discard).tipsVerified, true);
// The product asks to save changed settings even while its save button is off; the discard release covers that answer too.
assert.deepEqual([parse({ ...answer, unsavedChanges: false }, discard).speichernAntwort, parse({ ...answer, unsavedChanges: false }, discard).unsavedChanges],
  ["Nein", false]);
assert.equal(parse(killed, forced).killed, true);
assert.equal(parse({ ...killed, wasHung: true }, discard).killed, true);
const refused = { ok: false, error: "Synthetic refusal", kind: "confirmation-required", stillRunning: true,
  mutationAttempted: false, closeRequested: false, unsavedChanges: true };
const dirty = parse(refused);
assert.equal(dirty.unsavedChanges, true);
assert.equal(dirty.mutationAttempted, false);
const stale = parse({ ...refused, kind: "ownership", pid: undefined, creationTime: undefined, stillRunning: null, unsavedChanges: undefined });
assert.equal(parseApiOperationResult("close", stale).kind, "ownership");
const unsupported = { ...refused, kind: "close-unsupported", unsavedChanges: undefined };
assert.equal(parse(unsupported), undefined);
const unanswered = { ok: false, kind: "dialog-open", error: "Synthetic close dialog", stillRunning: true, outcomeUnknown: true };
const pending = parse(unanswered);
assert.equal(pending.closeRequested, true);
assert.equal(pending.retryable, false);
assert.equal(pending.reconciliationRequired, true);
const noReceipt = parse({ ...unanswered, kind: "state-unknown", closeRequested: false, stillRunning: null });
assert.equal(noReceipt.outcomeUnknown, true);
assert.equal(parseApiOperationResult("close", noReceipt).stillRunning, null);
for (const [patch, input] of [
  [{ hwnd: 1 }], [{ pid: 8 }], [{ creationTime: "134000000000000001" }], [{ creationTime: undefined }],
  [{ closeProtocol: 2 }], [{ loaderBuildIdentity: "Other" }], [{ stillRunning: true }], [{ outcomeUnknown: true }],
  [{ mutationAttempted: false }], [{ closeRequested: false }], [{ sollteSpeichern: true }], [{ unsavedChanges: true }],
  [{ unsavedChanges: undefined }], [{ wasHung: true }], [{ killed: true }], [{ speichernAntwort: "Nein" }],
  [answer], [{ ...answer, speichernAntwort: "Ja" }, discard], [{ ...answer, unsavedChanges: false }],
  [killed, discard], [{ ...killed, closeRequested: true }, forced], [{ ...killed, discardChanges: false, wasHung: true }],
  [{ ...killed, tipsVerified: true }, forced], [{ ...killed, wasHung: true, tipsVerified: true }, discard],
  [{ ...unsupported, tipsVerified: true }],
  [{ ...killed, ...unanswered, kind: "postcondition-failed" }, forced],
  [{ ...unanswered, outcomeUnknown: false }], [{ ...unanswered, kind: "close-unsupported" }],
  [{ ...unsupported, mutationAttempted: true, outcomeUnknown: true, unsavedChanges: false }],
  [{ ...unsupported, pid: undefined, creationTime: undefined, stillRunning: null }],
]) assert.throws(() => parse(patch, input), { kind: "native-contract", outcomeUnknown: true });

for (const [input, kind, message] of [
  [{ force: true, save: true }, "bad-args", /unvereinbar/u],
  [{ force: true }, "confirmation-required", /discardChanges=true/u],
  [{ save: true }, "confirmation-required", /sse_save/u],
  [{ save: true, ...discard }, "bad-args", /discardChanges/u],
  [{ hwnd: 0 }, "bad-args", /Hauptfenster/u], [{ pid: -1 }, "bad-args", /Hauptfenster/u],
  [{ discardChanges: "true" }, "bad-args", /Hauptfenster/u],
]) {
  const result = await executeNativeClose({ ...options, args: { ...args, ...input } });
  assert.equal(result.kind, kind);
  assert.match(result.error, message);
  assert.equal(result.outcomeUnknown, false);
  assert.equal(result.mutationAttempted, false);
}
assert.equal((await executeNativeClose({ ...options, signal: AbortSignal.abort() })).kind, "aborted");

const root = tmpdir(), calls = [], workers = [];
const config = { profileId: "2025", caseDir: root, workspaceDir: root, resultDir: root, documentsDir: root, backupsDir: root };
let response = pending;
const execute = createApiExecutor(config, async (op, input) => {
  workers.push([op, input]);
  return { ok: true, worker: true };
}, { nativeClose: async (input, timeoutMs) => { calls.push([input, timeoutMs]); return response; } });
for (const native of [pending, noReceipt, stale, dirty, accepted]) {
  response = native;
  const output = await execute("close", args, 30000);
  assert.equal(output.ok, native.ok);
  assert.equal(output.kind, native.kind);
  assert.equal(output.outcomeUnknown, native.outcomeUnknown);
}
assert.deepEqual(workers, [], "A refused, unconfirmed or confirmed close must not be replayed.");
assert.equal(calls.length, 5);
response = undefined;
assert.equal((await execute("close", args, 30000)).worker, true);
assert.deepEqual(workers, [["close", args]]);
assert.equal(calls.length, 6);
assert.deepEqual(calls[0][0], args);
assert(calls[0][1] > 0 && calls[0][1] <= 30000);
