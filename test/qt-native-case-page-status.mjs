import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCasePageStatus } from "../dist/qt-native-case-model.js";

export async function testCasePageStatus(trial) {
  const paths = ["/.tdlCars", "/.tdlFirm"];
  const first = { path: paths[0], found: true, visited: false, markedReady: true, markedUnready: false };
  const second = { path: paths[1], found: true, visited: true, markedReady: false, markedUnready: true };
  const extensions = { caseModel: true, casePageStatus: true };
  const read = (update = {}, args = { paths }, offered = extensions) => trial(executeQtNativeCasePageStatus, args,
    { extensions: offered, reply: { casePageStatusProtocol: 1, pages: [first, second], ...update } });
  const { result, calls } = await read();
  assert.deepEqual([result.ok, result.count, result.current], [true, 2, paths[1]]);
  assert.deepEqual(result.pages, [
    { path: paths[0], kind: "list", navigationPath: ["Vehicles (1)"], visited: false, markedReady: true, markedUnready: false },
    { path: paths[1], kind: "page", navigationPath: ["Company"], visited: true, markedReady: false, markedUnready: true },
  ]);
  assert.deepEqual(calls.map(([op]) => op), ["window_context", "case_model"]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case", outline: true, paths, pageInfo: "status" });
  for (const change of [{ casePageStatusProtocol: 2 }, { pages: [second, first] }, { pages: [first] },
    { pages: [first, { ...second, markedReady: 0 }] }, { pages: [first, { ...second, visited: null }] },
    { pages: [first, { ...second, markedUnready: undefined }] }, { mutationAttempted: true }]) {
    const invalid = (await read(change)).result;
    assert.deepEqual([invalid.ok, invalid.kind, "pages" in invalid], [false, "native-contract", false]);
  }
  assert.equal((await read({}, { paths }, { caseModel: true })).result.kind, "native-unsupported");
  assert.equal((await read({}, { paths: [paths[0], paths[0]] })).result.kind, "bad-args");
  assert.deepEqual(parseApiOperationArgs("case_page_status", { paths }), { paths });
  for (const args of [{ paths: [] }, { paths: ["relative"] }, { paths: Array(21).fill(paths[0]) }, { paths, notes: true }]) {
    assert.throws(() => parseApiOperationArgs("case_page_status", args));
  }
}
