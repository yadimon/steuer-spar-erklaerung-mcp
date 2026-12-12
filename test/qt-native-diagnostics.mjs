import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QtNativeTransportError } from "../dist/qt-native-client.js";
import { inspectNativeProduct } from "../dist/qt-native-health.js";
import { tryQtNativeScreenshot } from "../dist/qt-native-screenshot.js";

const binding = { pid: 7, hwnd: 42, creationTime: "13123456789123456" };
const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const temporary = mkdtempSync(join(tmpdir(), "sse-capture-"));
try {
  const shot = (args, patch, before, signal) => tryQtNativeScreenshot(args, { qtNativeClient: {
    binding, request: async (name, action) => {
      assert.equal(name, "window_png");
      assert.deepEqual(action, { expectedRootHwnd: 42, expectedPid: 7 });
      before?.();
      return { result: { ok: true, controllerBound: true, screenshotProtocol: 1, mutationAttempted: false,
        image, w: 1, h: 1, ...binding, ...patch }, durationMs: 1 };
    },
  } }, 5000, signal);
  const path = join(temporary, "test.png");
  assert.equal(await shot({}), undefined);
  assert.equal((await shot({ path, hwnd: 4 })).kind, "stale-window");
  assert.equal((await shot({ path }, {}, null, AbortSignal.abort())).kind, "aborted");
  const noWindow = { qtNativeClientFor: async () => { throw new QtNativeTransportError("no main", "no-window"); } };
  assert.equal(await tryQtNativeScreenshot({ path, hwnd: 7 }, noWindow, 1000), undefined);
  assert.equal((await tryQtNativeScreenshot({ path }, noWindow, 1000)).kind, "no-window");
  for (const patch of [{ w: 2 }, { h: -1 }, { pid: 1 }, { hwnd: 0 }, { controllerBound: false },
    { mutationAttempted: true }, { image: image + " " }, { image: image.slice(0, -4) }, { image: "AAAA" }]) {
    assert.equal((await shot({ path }, patch)).kind, "native-contract");
    assert.equal(existsSync(path), false);
  }
  assert.equal((await shot({ path, includeImage: true })).imageBase64, image);
  assert.equal((await shot({ path })).kind, "exists");
  assert.equal(readFileSync(path).toString("base64"), image);
  const second = join(temporary, "race.png");
  assert.equal((await shot({ path: second }, {}, () => writeFileSync(second, "foreign"))).kind, "exists");
  assert.equal(readFileSync(second, "utf8"), "foreign");
  assert.deepEqual(readdirSync(temporary).sort(), ["race.png", "test.png"]);
} finally { rmSync(temporary, { force: true, recursive: true }); }

const valid = { ok: true, guiThread: true, bridgeProtocol: 1, recoveryRequired: false, mutationAcknowledgmentRequired: false, ...binding };
for (const patch of [{ recoveryRequired: true }, { mutationAcknowledgmentRequired: true }, { pid: 1 }, { hwnd: 10 },
  { creationTime: "123" }, { guiThread: false }, { mutationAcknowledgmentRequired: undefined }]) {
  const calls = [];
  const client = { binding, request: async op => { calls.push(op); return { result: { ...valid, ...patch } }; } };
  const sessions = new Map([[42, { client }]]);
  const result = await inspectNativeProduct(sessions, { operation: "health", timeoutMs: 1000 });
  assert.equal(result.kind, patch.recoveryRequired || patch.mutationAcknowledgmentRequired ? "native-recovery" : "native-binding");
  assert.equal(result.reconciliationRequired, true);
  assert.equal(result.mutationAttempted, false);
  assert.deepEqual(calls, ["ping"]);
}
