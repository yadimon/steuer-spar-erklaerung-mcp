import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { SSE_OPENAPI_DOCUMENT } from "../dist/api-openapi.js";
import { parseApiOperationArgs, SSE_MCP_TOOL_SCHEMAS } from "../dist/operation-catalog.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const dir = tmpdir();
const config = { profileId: "2025", caseDir: dir, workspaceDir: dir, documentsDir: dir, resultDir: dir, backupsDir: dir };
const binding = { pid: 7, hwnd: 42 };
const ok = { ok: true, controllerBound: true, mutationAttempted: false };
const main = { ...binding, title: "SteuerSparErklärung 2025", class: "Qt692QWindowIcon",
  order: 0, x: 0, y: 0, w: 1000, h: 700, minimized: false, hung: false };
const context = { ...ok, windows: [main], boundMain: true, unique: true, title: main.title,
  inputTick: 21, exactLaunchCase: false, windowCaseMatch: null };
const heading = "Übersicht";
const node = (i, type, name, extra = {}) => ({ i, type, name, aid: "window.item", rid: "42." + (100 + i), p: -1, d: 0,
  x: 300, y: 40, w: 100, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
const nodes = [
  node(0, "Group", "", { aid: "window.ClientFrameSSE.ClientHeader" }), node(1, "Text", heading, { p: 0, d: 1 }),
  node(2, "TreeItem", "Unrelated tab", { x: 850 }), node(3, "ComboBox", "", { on: false, aid: "window.Optional", val: "" }),
];
const snapshot = { ...ok, hwnd: 42, windowEnabled: true, modalBlocked: false, scope: "qt-accessibility-content",
  root: { aid: "window", name: main.title }, nodes, windowRect: { x: 0, y: 0, w: 1000, h: 700 }, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false,
    valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } };
const inventory = { ...ok, windows: [main], visibleWindowCount: 1, productWindowCount: 1, untitledWindows: [] };
const row = (text, depth = 0) => ({ text, depth });
const none = row("Zurzeit keine Hinweise zu diesem Dialog.");
const fields = { available: true, checked: 5, uncovered: 1, dialogContentValid: true, invalid: [] };
const absent = { available: false, checked: 0, uncovered: 0, dialogContentValid: null, invalid: [] };
const evidence = { ...ok, ...binding, heading, complete: true, validationProtocol: 1,
  fields, preview: { reason: null, rows: [none] } };
const requested = { hwnd: 42, validation: true, expectedPage: heading };
const direct = [
  ["window_context", { fieldContext: true, expectedCasePath: undefined }],
  ["validation_preview", { expectedRootHwnd: 42, expectedPid: 7, expectedWindowTitle: main.title, expectedInputTick: 21, expectedPage: heading }],
];
const standard = [["window_inventory", {}], ["accessibility_snapshot", { maxNodes: 5000 }]];
const calls = [];
const worker = async op => { calls.push([op]); assert.fail("Unexpected worker dispatch"); };

async function trial(change = {}, { args = requested, session = binding, page = snapshot, bound = context, expected = direct } = {}) {
  const replies = { window_inventory: inventory, accessibility_snapshot: page, window_context: bound,
    validation_preview: { ...evidence, ...change } };
  calls.length = 0;
  const client = {
    binding: session,
    async request(op, input) {
      calls.push([op, input]);
      return { result: structuredClone(replies[op]), durationMs: 1 };
    },
    async requestAcknowledged(op) { calls.push([op]); assert.fail("Unexpected Qt mutation"); },
  };
  const execute = createApiExecutor(config, worker, { qtNativeClient: client });
  const result = parseApiOperationResult("check", await execute("check", args, 10000));
  assert.deepEqual(calls, expected);
  return result;
}

const schemas = SSE_OPENAPI_DOCUMENT.components.schemas;
assert.equal(schemas.Args_check.properties.validation.type, "boolean");
assert.ok(schemas.Result_check.properties.validation);
assert.deepEqual(SSE_MCP_TOOL_SCHEMAS.sse_check_page.parse(requested), requested);
assert.deepEqual(parseApiOperationArgs("check", {}), {});
assert.throws(() => parseApiOperationArgs("check", { validation: "true" }));
assert.equal((await createApiExecutor(config, worker)("check", requested, 10000)).kind, "bad-args");
assert.deepEqual(calls, []);
for (const args of [{}, { validation: false }]) {
  const legacy = await trial({}, { args, expected: standard });
  assert.equal(legacy.validation, undefined);
  assert.deepEqual(legacy.leerePflichtfelder, ["Optional"]);
  assert.deepEqual(legacy.prueferMeldungen, ["Unrelated tab"]);
}

assert.throws(() => parseApiOperationArgs("check", { expectedPage: heading }));
const { expectedPage, ...unbound } = direct[1][1];
const byCurrent = await trial({}, { args: { validation: true }, expected: [direct[0], ["validation_preview", unbound]] });
assert.equal(byCurrent.seite, heading);
assert.equal(byCurrent.steuerpruefer, undefined);
assert.equal(byCurrent.baumFehler, undefined);
const clear = await trial({ privateDetail: "not projected" });
assert.equal(clear.ok, true);
assert.equal(clear.beanstandungsfrei, true);
assert.equal(clear.leerePflichtfelder, null);
assert.equal(clear.privateDetail, undefined);
assert.deepEqual(clear.prueferMeldungen, []);
assert.deepEqual(clear.validation, { state: "clear", fields,
  preview: { state: "none", messages: [], details: [], reason: null } });

// Two field violations can coexist with a positive dialog flag. Each tree
// title is repeated on a child, even when there is just one diagnostic.
const invalid = [{ objectName: "/.Company.Type", label: "Art", type: "Edit" },
  { objectName: "/.Company.Street", label: "Straße", type: "Edit" }];
const missing = ["Art des Unternehmens fehlt!", "Keine Straße angegeben!"];
const rows = missing.flatMap(text => [row(text), row(text, 1)]);
const issues = await trial({ fields: { ...fields, invalid }, preview: { rows, reason: null } });
assert.equal(issues.ok, true);
assert.equal(issues.validation.state, "issues");
assert.equal(issues.beanstandungsfrei, false);
assert.deepEqual(issues.prueferMeldungen, missing);
assert.deepEqual(issues.validation.preview, { state: "messages", messages: missing, details: [[], []], reason: null });
assert.deepEqual(issues.validation.fields.invalid, invalid);
assert.throws(() => parseApiOperationResult("check", { ok: true, validation: { ...issues.validation, state: "clear" } }));
assert.throws(() => parseApiOperationResult("check", { ok: true, validation: {
  ...issues.validation, preview: { ...issues.validation.preview, details: [] },
} }));
assert.throws(() => parseApiOperationResult("check", { ok: true, validation: {
  ...clear.validation, preview: { ...clear.validation.preview, reason: "hidden" },
} }));

const long = "Bitte überprüfen 🧾 ".repeat(24);
const detail = "Übrig\nbleibt…";
const repeated = await trial({ fields: absent, preview: { reason: null,
  rows: [row(long), row(long, 1), row(detail, 1), row(detail, 1), row("Information", 2), row(long)] } },
{ session: { ...binding, desktop: "workspace" }, expected: [direct[0], ["validation_preview", { ...direct[1][1], expectedInputTick: null }]] });
assert.equal(repeated.beanstandungsfrei, false);
assert.deepEqual(repeated.prueferMeldungen, [long, long]);
assert.deepEqual(repeated.validation.preview.details, [[detail, detail, "Information"], []]);
for (const reason of ["missing", "empty", "hidden", "disabled"]) {
  const unknown = await trial({ preview: { reason, rows: [] } });
  assert.equal(unknown.ok, true);
  assert.equal(unknown.beanstandungsfrei, null);
  assert.equal(unknown.validation.state, "unknown");
  assert.deepEqual(unknown.validation.preview, { reason, state: "unknown", messages: [], details: [] });
}
for (const value of [absent, { ...fields, dialogContentValid: null }]) {
  assert.equal((await trial({ fields: value })).beanstandungsfrei, null);
}
for (const value of [{ ...fields, invalid }, { ...fields, dialogContentValid: false }]) {
  assert.equal((await trial({ fields: value })).beanstandungsfrei, false);
  assert.equal((await trial({ fields: value, preview: { reason: "hidden", rows: [] } })).validation.state, "issues");
}

const prefix = await trial({ preview: { rows: [row(none.text + " Weiterer Hinweis.")], reason: null } });
assert.equal(prefix.validation.preview.state, "messages");
for (const change of [
  { controllerBound: false }, { complete: false }, { mutationAttempted: true }, { hwnd: 43 }, { pid: 8 },
  { validationProtocol: 2 }, { heading: "Andere Seite" }, { fields: undefined },
  { preview: { reason: "hidden", rows: [none] } },
  ...[[], [none, none], [none, row("Hinweis")], [row(" ")], [row("x\0y")], [row("\ud800")], [row("a", 1)],
    [row("a"), row("b", 2)], [row("a".repeat(16385))], Array(257).fill(row("a")), Array(3).fill(row("ü".repeat(16384)))]
    .map(bad => ({ preview: { reason: null, rows: bad } })),
  ...[{ ...absent, checked: 1 }, { ...fields, checked: 1, invalid }, { ...fields, invalid: [invalid[0], invalid[0]] },
    { ...fields, invalid: [{ ...invalid[0], objectName: "/.Notiz" }] },
    { ...fields, invalid: [{ ...invalid[0], value: "private" }] }, { ...fields, invalid: [{ ...invalid[0], objectName: "bad" }] }]
    .map(bad => ({ fields: bad })),
]) {
  const failure = await trial(change);
  assert.equal(failure.ok, false);
  assert.equal(failure.kind, "native-contract");
  assert.equal(failure.validation, undefined);
  assert.equal(failure.beanstandungsfrei, undefined);
}
assert.equal((await trial({ ok: false, code: "interference", error: "private" })).kind, "interference");
const privateError = await trial({ ok: false, code: "private metadata", error: "private" });
assert.equal(privateError.kind, "native-incomplete");
assert.doesNotMatch(privateError.error, /private/u);
assert.equal((await trial({ outcomeUnknown: true })).outcomeUnknown, true);
assert.equal((await trial({}, { args: {}, page: { ...snapshot, stats: { ...snapshot.stats, truncated: true } }, expected: standard })).kind, "native-incomplete");
for (const bound of [{ ...context, boundMain: false }, { ...context, windows: [] }, { ...context, title: "" }]) {
  assert.equal((await trial({}, { bound, expected: [direct[0]] })).kind, "stale-window");
}
assert.equal((await trial({ ok: false, code: "stale" })).kind, "stale");
