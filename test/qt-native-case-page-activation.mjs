import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCasePageActivation } from "../dist/qt-native-case-model.js";

export async function testCasePageActivation(trial) {
  const paths = ["/.tdlCars"];
  const extensions = { caseModel: true, casePageActivation: true };
  const flags = { active: true, pathActive: false, explicitFilterItem: true, deactivatable: false };
  const read = (update = {}, protocol = 1, offered = extensions) => trial(executeQtNativeCasePageActivation, { paths },
    { extensions: offered, reply: { casePageActivationProtocol: protocol,
      pages: [{ path: paths[0], found: true, ...flags, content: "private", ...update }] } });
  const { result, calls } = await read();
  assert.deepEqual(result.pages, [{ path: paths[0], kind: "list", navigationPath: ["Vehicles (1)"], ...flags }]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case", outline: true, paths, pageInfo: "activation" });
  for (const key of Object.keys(flags)) {
    const invalid = (await read({ [key]: 1 })).result;
    assert.deepEqual([invalid.ok, invalid.kind, "pages" in invalid], [false, "native-contract", false]);
  }
  assert.equal((await read({}, 2)).result.kind, "native-contract");
  assert.equal((await read({}, 1, { caseModel: true, casePageStatus: true })).result.kind, "native-unsupported");
  assert.deepEqual(parseApiOperationArgs("case_page_activation", { paths }), { paths });
  assert.throws(() => parseApiOperationArgs("case_page_activation", { paths, active: true }));
}
