import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCaseContentVersions } from "../dist/qt-native-case-insight.js";

export async function testCaseContentVersions(trial) {
  const extensions = { caseModel: true, caseInsight: true, caseContentVersions: true };
  const versions = { contentVersion: "1.02", ericVersion: "9.8.7.6" };
  const read = (update = {}, offered = extensions) => trial(executeQtNativeCaseContentVersions, {}, { extensions: offered,
    reply: { ...versions, caseContentVersionsProtocol: 1, title: "private", ...update } });
  const { result, calls } = await read();
  assert.deepEqual(result, { ok: true, backend: "qt", nativeDurationMs: 2, ...versions });
  assert.deepEqual(calls.map(([op]) => op), ["window_context", "case_insight"]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case",
    checker: false, changes: false, metadata: "contentVersions" });
  for (const bad of [{ contentVersion: "" }, { ericVersion: "path/file" }, { ericVersion: "2..2" }, { contentVersion: "1".repeat(65) },
    { contentVersion: null }, { ericVersion: 2 }, { caseContentVersionsProtocol: 2 }, { mutationAttempted: true }]) {
    const invalid = (await read(bad)).result;
    assert.deepEqual([invalid.ok, invalid.kind, "contentVersion" in invalid], [false, "native-contract", false]);
  }
  const denied = await read({}, { caseModel: true, caseInsight: true, caseFileStatus: true });
  assert.deepEqual([denied.result.kind, denied.calls], ["native-unsupported", []]);
  assert.deepEqual(parseApiOperationArgs("case_content_versions", { hwnd: 42 }), { hwnd: 42 });
  assert.throws(() => parseApiOperationArgs("case_content_versions", { update: true }));
}
