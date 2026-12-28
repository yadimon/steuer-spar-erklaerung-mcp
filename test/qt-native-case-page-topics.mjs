import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCasePageTopics } from "../dist/qt-native-case-model.js";

export async function testCasePageTopics(trial) {
  const paths = ["/.tdlFirm"];
  const extensions = { caseModel: true, casePageTopics: true };
  const names = { helpTopic: "CompanyHelp", guideTopic: "", sectionName: "Betrieb" };
  const read = (update = {}, protocol = 1, offered = extensions) => trial(executeQtNativeCasePageTopics, { paths },
    { extensions: offered, reply: { casePageTopicsProtocol: protocol,
      pages: [{ path: paths[0], found: true, ...names, arguments: "private", ...update }] } });
  const { result, calls } = await read();
  assert.deepEqual(result.pages, [{ path: paths[0], kind: "page", navigationPath: ["Company"], ...names }]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case", outline: true, paths, pageInfo: "topics" });
  for (const bad of [{ helpTopic: null }, { guideTopic: "a\tb" }, { sectionName: "x".repeat(513) }, { helpTopic: "a/b" },
    { sectionName: "a\\b" }, { path: "/.tdlCars" }]) {
    assert.equal((await read(bad)).result.kind, "native-contract");
  }
  assert.equal((await read({}, 2)).result.kind, "native-contract");
  assert.equal((await read({}, 1, { caseModel: true })).result.kind, "native-unsupported");
  assert.deepEqual(parseApiOperationArgs("case_page_topics", { paths }), { paths });
  assert.throws(() => parseApiOperationArgs("case_page_topics", { paths, open: true }));
}
