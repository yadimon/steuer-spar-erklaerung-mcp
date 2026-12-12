import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { executeNativeProduct } from "../dist/native-product.js";
import { parseNativeRestore, restoreArguments } from "../dist/native-product-restore.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const profile = loadProductProfile("2025");
const fingerprint = text => createHash("sha256").update(text).digest("hex").toUpperCase();
const loaderBuildIdentity = "SSE_NATIVE_BRIDGE_V2:" + "1".repeat(64);
const args = { pid: 7, hwnd: 42, titleFingerprint: fingerprint("SteuerSparErklärung 2025") };
const marker = { schemaVersion: 1, owner: "sse", name: "SyntheticRestore", pid: 7 };
const options = { operation: "window_restore", profile, executable: "C:\\Test\\SSE.exe", args, timeoutMs: 12000,
  package: { manifest: { buildIdentity: loaderBuildIdentity, profile: { id: "2025" } } } };
const main = { ...args, cls: "Qt692QWindowIcon", mainTitle: true, minimiert: true, visible: true, enabled: true, hung: false,
  ownerHwnd: 0, rootOwnerHwnd: 42, placementKnown: true, normalX: 100, normalY: 100, normalW: 1200, normalH: 900,
  x: -32000, y: -32000, w: 160, h: 26 };
const restored = { ...main, x: 100, y: 100, w: 1200, h: 900, minimiert: false };
const hidden = { ...main, mainTitle: false, hwnd: 55, titleFingerprint: fingerprint(profile.pageObjectsCatalog.windows.resultComparison.title),
  ownerHwnd: 42, visible: false, minimiert: false, normalW: 600, normalH: 400, x: 10, y: 20, w: 600, h: 400 };
const visible = { ...hidden, visible: true };
const receipt = { ok: true, loaderBuildIdentity, loaderMs: 1, restoreProtocol: 1, marker, ...args,
  attempted: true, acknowledged: true, before: [main, hidden], after: [restored, visible] };
const parse = (changes = {}, binding = marker) => parseNativeRestore({ ...receipt, ...changes }, binding, options);
const result = parse();
assert.equal(result.ok, true);
assert.equal(result.restored, true);
assert.equal(result.method, "ShowWindow(SW_RESTORE)");
assert.equal(result.verified, true);
assert.equal(result.peerWindowCount, 1);
assert.equal(result.peerWindowsUnchanged, true);
const serialized = '{"hwnd":55,"pid":7,"cls":"Qt692QWindowIcon","titleFingerprint":"' + hidden.titleFingerprint
  + '","minimiert":false,"visible":false,"enabled":true,"hung":false,"ownerHwnd":42,"rootOwnerHwnd":42,'
  + '"placementKnown":true,"normalX":100,"normalY":100,"normalW":600,"normalH":400,"x":10,"y":20,"w":600,"h":400}';
assert.equal(result.peerFingerprintBefore, fingerprint(serialized));
assert.equal(result.peerFingerprintAfter, result.peerFingerprintBefore);
parseApiOperationResult("window_restore", result);
const idle = { attempted: false, acknowledged: false, marker: null, before: [restored], after: [] };
const noop = parse(idle, null);
assert.equal(noop.alreadyRestored, true);
assert.equal(noop.peerFingerprintBefore, fingerprint(""));
assert.equal(noop.mutationAttempted, false);
assert.equal(noop.method, "none-already-restored");
assert.equal(parse({ ...idle, ok: false, kind: "unsupported-product-state", before: [main] }, null), undefined);
assert.equal(parse({ ...idle, ok: false, kind: "precondition-failed" }, null).outcomeUnknown, false);
assert.equal(parse({ before: [main, { ...hidden, visible: true, minimiert: true }] }).ok, true);
assert.equal(parse({ before: [main], after: [restored] }).ok, true);
const unknown = { ...hidden, titleFingerprint: fingerprint("Unknown") };
for (const changes of [
  { after: [main, hidden] }, { after: [visible] }, { after: [restored] }, { after: [restored, { ...visible, normalX: 101 }] },
  { after: [restored, { ...visible, enabled: false }] }, { after: [restored, { ...visible, hung: true }] },
  { after: [restored, { ...visible, ownerHwnd: 0 }] }, { after: [restored, { ...visible, rootOwnerHwnd: 59 }] },
  { after: [restored, { ...visible, titleFingerprint: fingerprint("Other") }] },
  { after: [restored, { ...visible, placementKnown: false }] }, { after: [{ ...restored, enabled: false }, visible] },
  { after: [{ ...restored, titleFingerprint: fingerprint("Changed") }, visible] },
  { after: [restored, visible, { ...visible, hwnd: 56 }] },
  { before: [main, unknown], after: [restored, { ...unknown, visible: true }] },
]) {
  const failure = parse(changes);
  assert.equal(failure.ok, false);
  assert.equal(failure.kind, "postcondition-failed");
  assert.equal(failure.outcomeUnknown, true);
  assert.equal(failure.retryable, false);
  parseApiOperationResult("window_restore", failure);
}
for (const changes of [
  { pid: 9 }, { hwnd: 43 }, { titleFingerprint: fingerprint("Mismatch") }, { marker: null }, { loaderBuildIdentity: "wrong" },
  { acknowledged: false }, { attempted: false }, { before: [main, main] }, { after: [restored, { ...visible, pid: 999 }] },
  { before: [{ ...main, enabled: false }] }, { before: [restored] }, { before: [hidden] },
]) assert.throws(() => parse(changes), { kind: "native-contract", outcomeUnknown: true });
assert.throws(() => parse({ marker: null }, null), { kind: "native-contract", outcomeUnknown: true });
assert.throws(() => parse({ before: [main, { ...hidden, visible: undefined }] }));
const unconfirmed = parse({ ok: false, kind: "interference", after: [], acknowledged: false });
assert.equal(unconfirmed.outcomeUnknown, true);
assert.equal(unconfirmed.reconciliationRequired, true);
assert.equal(unconfirmed.retryable, false);
assert.equal(parse({ ok: false, kind: "unsupported-product-state", after: [] }).outcomeUnknown, true);
assert.equal(restoreArguments(options).waitMs, 800);
assert.throws(() => restoreArguments({ ...options, args: { ...args, waitMs: 299 } }));
assert.equal((await executeNativeProduct({ ...options, signal: AbortSignal.abort() })).outcomeUnknown, false);

const root = tmpdir();
const workers = [], probes = [];
let response = unconfirmed;
const config = { profileId: "2025", caseDir: root, workspaceDir: root, resultDir: root, documentsDir: root, backupsDir: root };
const execute = createApiExecutor(config, async (operation, input, timeoutMs) => {
  workers.push({ operation, input, timeoutMs });
  return { ok: true, worker: true };
}, { nativeProduct: async (operation, input, timeoutMs) => { probes.push({ operation, input, timeoutMs }); return response; } });
assert.equal((await execute("window_restore", args, 12000)).outcomeUnknown, true);
assert.equal(probes.length, 1);
assert.deepEqual(workers, []);
response = result;
assert.equal((await execute("window_restore", args, 12000)).restored, true);
assert.deepEqual(workers, []);
response = undefined;
assert.equal((await execute("window_restore", args, 12000)).worker, true);
assert.equal(workers.length, 1);
assert.deepEqual(workers[0].input, args);
assert(workers[0].timeoutMs > 0 && workers[0].timeoutMs <= 12000);
