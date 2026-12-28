import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCaseFileStatus } from "../dist/qt-native-case-insight.js";

export async function testCaseFileStatus(trial) {
  const extensions = { caseModel: true, caseInsight: true, caseFileStatus: true };
  const flags = { newFile: false, importedFile: true, readOnly: true };
  const read = (update = {}, offered = extensions) => trial(executeQtNativeCaseFileStatus, { hwnd: 42 }, { extensions: offered,
    reply: { ...flags, caseFileStatusProtocol: 1, fileName: "private", ...update } });
  const { result, calls } = await read();
  assert.deepEqual(result, { ok: true, backend: "qt", nativeDurationMs: 2, ...flags });
  assert.deepEqual(calls.map(([op]) => op), ["window_context", "case_insight"]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case",
    checker: false, changes: false, metadata: "fileStatus" });
  for (const bad of [{ newFile: 0 }, { importedFile: null }, { readOnly: undefined }, { caseFileStatusProtocol: 2 },
    { caseInsightProtocol: 0 }, { controllerBound: false }, { mutationAttempted: true }, { pid: 3 }, { hwnd: 43 }]) {
    const invalid = (await read(bad)).result;
    assert.deepEqual([invalid.ok, invalid.kind, "readOnly" in invalid], [false, "native-contract", false]);
  }
  for (const key of ["caseInsight", "caseFileStatus"]) {
    const denied = await read({}, { ...extensions, [key]: false });
    assert.deepEqual([denied.result.kind, denied.calls], ["native-unsupported", []]);
  }
  assert.deepEqual(parseApiOperationArgs("case_file_status", {}), {});
  assert.throws(() => parseApiOperationArgs("case_file_status", { fileName: "other" }));
}
