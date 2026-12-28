import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCaseFilterDetails } from "../dist/qt-native-case-model.js";

export async function testCaseFilterDetails(trial) {
  const paths = ["/.tdlCars"];
  const extensions = { caseModel: true, caseFilterDetails: true };
  const texts = { filterCaption: "Vehicles", filterDescription: "Business vehicles", interviewQuestion: "Any vehicles?" };
  const read = (update = {}, protocol = 1, offered = extensions) => trial(executeQtNativeCaseFilterDetails, { paths },
    { extensions: offered, reply: { caseFilterDetailsProtocol: protocol,
      pages: [{ path: paths[0], found: true, ...texts, privateValue: "private", ...update }] } });
  const { result, calls } = await read();
  assert.deepEqual(result.pages, [{ path: paths[0], kind: "list", navigationPath: ["Vehicles (1)"], ...texts }]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case", outline: true, paths, pageInfo: "filterDetails" });
  for (const key of Object.keys(texts)) {
    const invalid = (await read({ [key]: null })).result;
    assert.deepEqual([invalid.ok, invalid.kind, "pages" in invalid], [false, "native-contract", false]);
  }
  assert.equal((await read({}, 2)).result.kind, "native-contract");
  assert.equal((await read({}, 1, { caseModel: true, casePageActivation: true })).result.kind, "native-unsupported");
  assert.deepEqual(parseApiOperationArgs("case_filter_details", { paths }), { paths });
  assert.throws(() => parseApiOperationArgs("case_filter_details", { paths, update: true }));
}
