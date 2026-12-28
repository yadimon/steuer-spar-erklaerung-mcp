import assert from "node:assert/strict";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { executeQtNativeCaseExplanations } from "../dist/qt-native-case-model.js";

export async function testCaseExplanations(trial) {
  const paths = ["/.tdlFirm", "/.tdlCars"];
  const text = "Erläuterung zur Aufteilung\n50 % – 25 €";
  const first = { path: paths[0], found: true, explanationPossible: true, hasExplanation: true, explanation: text };
  const second = { path: paths[1], found: true, explanationPossible: false, hasExplanation: false };
  const extensions = { caseModel: true, caseExplanations: true };
  const read = (update = {}, offered = extensions) => trial(executeQtNativeCaseExplanations, { paths },
    { extensions: offered, reply: { caseExplanationsProtocol: 1, pages: [first, second], ...update } });
  const { result, calls } = await read();
  assert.deepEqual([result.ok, result.count, result.current], [true, 2, paths[0]]);
  assert.deepEqual(result.pages, [
    { path: paths[0], kind: "page", navigationPath: ["Company"], explanationPossible: true, hasExplanation: true, explanation: text },
    { path: paths[1], kind: "list", navigationPath: ["Vehicles (1)"], explanationPossible: false, hasExplanation: false },
  ]);
  assert.deepEqual(calls.map(([op]) => op), ["window_context", "case_model"]);
  assert.deepEqual(calls[1][1], { expectedRootHwnd: 42, expectedPid: 7, title: "Synthetic case", outline: true, paths, pageInfo: "explanations" });
  for (const change of [{ caseExplanationsProtocol: undefined }, { pages: [second, first] },
    { pages: [{ ...first, explanation: undefined }, second] }, { pages: [first, { ...second, explanation: "" }] },
    { pages: [first, { ...second, explanationPossible: null }] }, { pages: [first, { ...second, hasExplanation: 1 }] }]) {
    const invalid = (await read(change)).result;
    assert.deepEqual([invalid.ok, invalid.kind, "pages" in invalid], [false, "native-contract", false]);
  }
  assert.equal((await read({}, { caseModel: true, caseNote: true })).result.kind, "native-unsupported");
  assert.equal((await read({ pages: [{ ...first, explanation: "€".repeat(180_000) }, second] })).result.kind, "too-large");
  assert.deepEqual(parseApiOperationArgs("case_explanations", { paths }), { paths });
  assert.throws(() => parseApiOperationArgs("case_explanations", { paths, text }));
}
