import assert from "node:assert/strict";
import { createApiExecutor } from "../dist/api-executor.js";
import { executeNativeDesktopStatus, parseNativeDesktopStatus } from "../dist/native-desktop-status.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

export async function verifyNativeDesktopInventory(config, options, marker, raw) {
  const center = await executeNativeDesktopStatus({
    ...options, forInventory: true, readMarker: () => ({ ...marker, owner: "center-test" }),
  });
  assert.equal(center.kind, "desktop-marker-owner");
  const main = { ...raw.windows[0], title: "SteuerSparErklärung – Beispiel" };
  const overlay = { ...main, hwnd: 44, cls: "UAC_InputIndicatorOverlayWnd", title: "", w: 40, h: 40 };
  const tips = { ...main, hwnd: 45, title: "Steuer-Spar-Tipps", w: 360, h: 220 };
  const from = (windows, additionalInstances = []) =>
    parseNativeDesktopStatus({ ...raw, windows, additionalInstances, windowCoordinates: "system-aware" },
      marker, { ...options, forInventory: true });
  const verified = from([main, tips, overlay]);
  const workers = [], probes = [];
  let status = verified;
  const execute = createApiExecutor(config, async (operation, args, timeoutMs) => {
    workers.push({ operation, args, timeoutMs });
    return { ok: true, worker: true };
  }, {
    nativeDesktopStatus: async (timeoutMs, signal, forInventory) => {
      probes.push({ timeoutMs, forInventory });
      return status;
    },
  });
  for (const args of [{}, { process: "SSE" }]) {
    const listed = await execute("windows", args, 12000);
    assert.equal(listed.backend, "win32");
    assert.deepEqual(listed.windows, verified.fenster);
    assert.equal(listed.processIdentity, undefined);
    parseApiOperationResult("windows", listed);
  }
  for (const args of [{}, { pid: marker.pid }]) {
    const inventory = await execute("dialog_list", args, 12000);
    assert.equal(inventory.backend, "win32");
    assert.equal(inventory.count, 3);
    assert.deepEqual(inventory.dialogs, []);
    assert.deepEqual(inventory.windows.map(w => w.kind), ["main", "tips", "shadow"]);
    assert.deepEqual(inventory.windows[0], {
      hwnd: main.hwnd, pid: main.pid, cls: main.cls, title: main.title, kind: "main",
      x: main.x, y: main.y, w: main.w, h: main.h, minimiert: false,
      buttons: [], texts: [], fingerprint: null, recoveryPrompt: false, requiresCaseBinding: false, updatePrompt: false,
      uiaReadOk: false, uiaError: null, msaaReadOk: false, msaaError: null,
    });
    parseApiOperationResult("dialog_list", inventory);
  }
  assert.deepEqual(workers, []);
  assert.deepEqual(probes, Array(4).fill({ timeoutMs: 12000, forInventory: true }));
  assert.equal((await execute("windows", { process: "SteuertippsCenter" })).worker, true);
  assert.equal(probes.length, 4);
  assert.equal((await execute("dialog_list", { pid: marker.pid + 1 })).worker, true);
  for (const windows of [
    [main, { ...overlay, cls: "#32770" }], [main, { ...overlay, cls: "Qt692QWindowIcon" }],
    [main, { ...overlay, w: 81 }], [main, { ...overlay, title: "Unknown" }],
    [main, { ...main, hwnd: 47 }], [{ ...main, w: 518, h: 260 }], [overlay],
  ]) {
    status = from(windows);
    assert.equal((await execute("dialog_list", {})).worker, true);
  }
  for (const omitted of [from([main], [{ ...main, hwnd: 43, pid: 100 }]), from([]),
    parseNativeDesktopStatus({ ...raw, windows: [main] }, marker, { ...options, forInventory: true }),
    { ok: true, aktiv: false, desktop: null, markeVeraltet: false }]) {
    status = omitted;
    assert.equal((await execute("windows", {})).worker, true);
    assert.equal((await execute("dialog_list", {})).worker, true);
  }
  const before = workers.length;
  status = { ok: false, kind: "worker-busy", backend: "win32", error: "Busy" };
  assert.deepEqual(await execute("windows", {}), status);
  assert.deepEqual(await execute("dialog_list", {}), status);
  status = { ...verified, fenster: [verified.fenster[0], verified.fenster[0]] };
  assert.equal((await execute("dialog_list", {})).kind, "native-contract");
  assert.equal(workers.length, before, "A failed native read must never trigger a second inventory.");
  const abort = new AbortController();
  const cancelled = createApiExecutor(config, async () => assert.fail("Cancelled inventory reached worker"), {
    nativeDesktopStatus: async () => {
      abort.abort();
      return from([main], [{ ...main, hwnd: 43, pid: 100 }]);
    },
  });
  assert.equal((await cancelled("windows", {}, 12000, abort.signal)).kind, "aborted");
}
