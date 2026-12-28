import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCaseNavigationSettings } from "../dist/qt-native-case-insight.js";

export async function testCaseNavigationSettings(trial) {
  const extensions = { caseModel: true, caseInsight: true, caseNavigationSettings: true };
  const settings = { autoActivateOnGoto: true, filterItemActiveByDefault: false, availableFilterSet: true, storeCurrentNode: false };
  const read = (update = {}, offered = extensions) => trial(executeQtNativeCaseNavigationSettings, {}, { extensions: offered,
    reply: { ...settings, caseNavigationSettingsProtocol: 1, title: "private", ...update } });
  const { result, calls } = await read();
  assert.deepEqual(result, { ok: true, backend: "qt", nativeDurationMs: 2, ...settings });
  assert.deepEqual(calls.map(([op]) => op), ["window_context", "case_insight"]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case",
    checker: false, changes: false, metadata: "navigationSettings" });
  for (const key of Object.keys(settings)) {
    const invalid = (await read({ [key]: "true" })).result;
    assert.deepEqual([invalid.ok, invalid.kind, "storeCurrentNode" in invalid], [false, "native-contract", false]);
  }
  assert.equal((await read({ caseNavigationSettingsProtocol: 2 })).result.kind, "native-contract");
  assert.equal((await read({}, { caseModel: true, caseInsight: true })).result.kind, "native-unsupported");
  assert.deepEqual(parseApiOperationArgs("case_navigation_settings", { hwnd: 42 }), { hwnd: 42 });
  assert.throws(() => parseApiOperationArgs("case_navigation_settings", { storeCurrentNode: false }));
}
