import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCasePageNotes } from "../dist/qt-native-case-model.js";

export async function testCasePageNotes(trial) {
  const paths = ["/.tdlFirm", "/.tdlCars"];
  const extensions = { caseModel: true, casePageNotes: true };
  const first = { path: paths[0], found: true, notePossible: true, hasNote: true, note: "Beleg\n12 €" };
  const second = { path: paths[1], found: true, notePossible: false, hasNote: false };
  const read = (update = {}, offered = extensions) => trial(executeQtNativeCasePageNotes, { paths },
    { extensions: offered, reply: { casePageNotesProtocol: 1, pages: [first, second], ...update } });
  const { result, calls } = await read();
  assert.deepEqual(result.pages, [
    { path: paths[0], kind: "page", navigationPath: ["Company"], notePossible: true, hasNote: true, note: first.note },
    { path: paths[1], kind: "list", navigationPath: ["Vehicles (1)"], notePossible: false, hasNote: false },
  ]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case", outline: true, paths, pageInfo: "pageNotes" });
  for (const change of [{ casePageNotesProtocol: undefined }, { pages: [{ ...first, note: undefined }, second] },
    { pages: [first, { ...second, note: "" }] }, { pages: [first, { ...second, notePossible: null }] },
    { pages: [first, { ...second, hasNote: 1 }] }]) {
    const invalid = (await read(change)).result;
    assert.deepEqual([invalid.ok, invalid.kind, "pages" in invalid], [false, "native-contract", false]);
  }
  assert.equal((await read({}, { caseModel: true, caseNote: true })).result.kind, "native-unsupported");
  assert.deepEqual(parseApiOperationArgs("case_page_notes", { paths }), { paths });
  assert.throws(() => parseApiOperationArgs("case_page_notes", { paths, text: "" }));
}
