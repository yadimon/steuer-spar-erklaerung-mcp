import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCaseFileVersion } from "../dist/qt-native-case-insight.js";

export async function testCaseFileVersion(trial) {
  const extensions = { caseModel: true, caseInsight: true, caseFileVersion: true };
  const parts = { majorVersion: 31, minorVersion: 0, techVersion: 65535 };
  const read = (update = {}, offered = extensions) => trial(executeQtNativeCaseFileVersion, {}, { extensions: offered,
    reply: { ...parts, caseFileVersionProtocol: 1, fileName: "private", ...update } });
  const { result, calls } = await read();
  assert.deepEqual(result, { ok: true, backend: "qt", nativeDurationMs: 2, ...parts });
  assert.deepEqual(calls.map(([op]) => op), ["window_context", "case_insight"]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case",
    checker: false, changes: false, metadata: "fileVersion" });
  for (const bad of [{ majorVersion: -1 }, { minorVersion: 65536 }, { techVersion: 1.5 }, { minorVersion: "1" },
    { techVersion: null }, { caseFileVersionProtocol: 2 }, { controllerBound: false }]) {
    const invalid = (await read(bad)).result;
    assert.deepEqual([invalid.ok, invalid.kind, "majorVersion" in invalid], [false, "native-contract", false]);
  }
  const denied = await read({}, { caseModel: true, caseInsight: true, caseContentVersions: true });
  assert.deepEqual([denied.result.kind, denied.calls], ["native-unsupported", []]);
  assert.deepEqual(parseApiOperationArgs("case_file_version", { hwnd: 42 }), { hwnd: 42 });
  assert.throws(() => parseApiOperationArgs("case_file_version", { path: "other" }));
}
