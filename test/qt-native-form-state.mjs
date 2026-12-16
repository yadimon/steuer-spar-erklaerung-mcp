import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { SSE_OPENAPI_DOCUMENT } from "../dist/api-openapi.js";
import { parseApiOperationArgs, SSE_MCP_TOOL_SCHEMAS } from "../dist/operation-catalog.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

const dir = tmpdir();
const config = { profileId: "2025", caseDir: dir, workspaceDir: dir, documentsDir: dir, resultDir: dir, backupsDir: dir };
const binding = { pid: 7, hwnd: 42 };
const windowContext = { ok: true, windows: [binding], boundMain: true, unique: true, title: "Synthetic case",
  inputTick: 21, exactLaunchCase: false, windowCaseMatch: null };
const dialogNodeName = "Forms.Section.(1)";
const widget = { enabled: true, inViewport: true, contentIsValid: true };
const edit = { ...widget, type: "Edit", objectName: "/.Amount", nodeName: dialogNodeName + ".Amount",
  label: "Amount", group: "Costs", readOnly: false, acceptableInput: true, hasValidator: true,
  hasInputMask: false, maxLength: 16, optionCount: null, contentIsValid: false };
const combo = { ...edit, type: "ComboBox", objectName: "/.Unit", nodeName: null, contentIsValid: null, label: "Unit",
  inViewport: false, acceptableInput: false, hasValidator: false, maxLength: null, optionCount: 2 };
const toggle = { ...combo, type: "CheckBox", objectName: "/.Flag", label: "Flag", group: null, optionCount: null,
  contentIsValid: true, acceptableInput: null };
const table = { ...widget, objectName: "/.Items", nodeName: dialogNodeName + ".Items", contentIsValid: null,
  modelRows: 8, modelColumns: 2, headers: ["Description", "Amount"], rowsMayIncludePlaceholders: true };
const observed = { ...binding, ok: true, controllerBound: true, mutationAttempted: false, formProtocol: 1, complete: true,
  heading: "Example", includeValues: false, dialogNodeName, dialogContentValid: false, fields: [edit, combo, toggle],
  tables: [table], uncovered: 1 };
const amount = { ...edit, value: "7,00", checked: null, empty: false, currentIndex: null };
const unit = { ...combo, value: "", checked: null, empty: true, currentIndex: -1 };
const checked = { ...toggle, value: null, checked: "mixed", empty: null, currentIndex: null };
const valued = { ...observed, includeValues: true, fields: [amount, unit, checked] };
const requested = { form: true };
const values = { form: true, includeValues: true };
const calls = [];
const worker = async op => { calls.push([op]); assert.fail("Form reads must never reach the worker"); };

async function trial(args, response, session = binding, expectedInputTick = 21, pageGuard = {}) {
  calls.length = 0;
  const client = {
    binding: session,
    async request(op, input) {
      calls.push([op, input]);
      return { result: structuredClone({ window_context: windowContext, form_state: response }[op]), durationMs: 1 };
    },
    async requestAcknowledged(op) { calls.push([op]); assert.fail("Unexpected Qt mutation"); },
  };
  const execute = createApiExecutor(config, worker, { qtNativeClient: client });
  const result = parseApiOperationResult("read_page", await execute("read_page", args, 10000));
  assert.deepEqual(calls, [
    ["window_context", { fieldContext: true, expectedCasePath: undefined }],
    ["form_state", { expectedRootHwnd: binding.hwnd, expectedPid: binding.pid, expectedWindowTitle: windowContext.title,
      expectedInputTick, includeValues: args.includeValues === true, ...pageGuard }],
  ]);
  return result;
}

const publicSchemas = SSE_OPENAPI_DOCUMENT.components.schemas;
assert.equal(publicSchemas.Args_read_page.properties.form.type, "boolean");
assert.equal(publicSchemas.Args_read_page.properties.includeValues.type, "boolean");
assert.ok(publicSchemas.Result_read_page.properties.form);
assert.deepEqual(SSE_MCP_TOOL_SCHEMAS.sse_read_page.parse(values), values);
assert.deepEqual(parseApiOperationArgs("read_page", {}), {});
assert.deepEqual(parseApiOperationArgs("read_page", { minX: 0, maxX: 50 }), { minX: 0, maxX: 50 });
for (const args of [{ includeValues: false }, { form: false, includeValues: true }, { form: true, minX: 0 },
  { form: true, maxX: 99 }, { form: true, includeValues: "true" }]) {
  assert.throws(() => parseApiOperationArgs("read_page", args));
}
assert.equal((await createApiExecutor(config, worker)("read_page", requested, 10000)).kind, "bad-args");
assert.deepEqual(calls, []);
const guard = { expectedPage: observed.heading };
assert.equal((await trial({ ...values, ...guard }, valued, binding, 21, guard)).ok, true);
assert.equal((await trial({ ...values, ...guard }, { ...valued, heading: "Other" }, binding, 21, guard)).kind, "native-contract");
assert.throws(() => parseApiOperationArgs("read_page", guard));


const plain = await trial(requested, { ...observed, privateDetail: "not projected" });
assert.equal(plain.ok, true, JSON.stringify(plain));
assert.equal(plain.backend, "qt");
assert.equal(plain.heading, observed.heading);
assert.equal(plain.privateDetail, undefined);
assert.equal(plain.lines, undefined);
assert.deepEqual(plain.form, {
  includeValues: false, dialogNodeName, dialogContentValid: false, uncovered: 1,
  fields: observed.fields, tables: observed.tables,
  summary: { invalidFields: 1, unassessedFields: 1, invalidTables: 0, unassessedTables: 1, unacceptableInputs: 1 },
});
const full = await trial(values, valued, { ...binding, desktop: "Synthetic" }, null);
assert.deepEqual(full.form, { ...plain.form, includeValues: true, fields: valued.fields });
assert.throws(() => parseApiOperationResult("read_page", { ok: true, form: { ...plain.form, fields: [amount] } }));
assert.throws(() => parseApiOperationResult("read_page", { ok: true, form: { ...full.form, fields: [edit] } }));
assert.throws(() => parseApiOperationResult("read_page", {
  ok: true, form: { ...plain.form, summary: { ...plain.form.summary, invalidFields: 0 } },
}));
const multi = { ...amount, type: "TextEdit", value: " \n ", maxLength: null, acceptableInput: null, hasValidator: false };
const multiline = await trial(values, { ...valued, fields: [multi] });
assert.deepEqual(multiline.form.fields, [multi]);
const empty = await trial(requested, { ...observed, dialogContentValid: null, fields: [], tables: [] });
assert.deepEqual(empty.form.fields, []);
assert.equal(empty.form.dialogContentValid, null);
assert.equal(empty.form.uncovered, 1);
const unavailable = await trial(requested, { ok: false, code: "form-unavailable", error: "private details" });
assert.equal(unavailable.kind, "form-unavailable");
assert.doesNotMatch(unavailable.error, /private details/u);
for (const patch of [{ controllerBound: false }, { mutationAttempted: true }, { outcomeUnknown: true },
  { complete: false }, { heading: "" }, { formProtocol: 0 }, { hwnd: 43 }, { pid: 8 }, { includeValues: true },
  { dialogNodeName: "Other" }, { dialogNodeName: "Forms.12345678" }, { fields: [amount] }, { fields: [{ ...edit, checked: null }] },
  { fields: [edit, edit] }, { fields: [{ ...edit, objectName: "/.Notiz", nodeName: null }] },
  { fields: [{ ...edit, contentIsValid: "false" }] }, { fields: [{ ...edit, label: "a".repeat(16385) }] },
  { fields: [{ ...edit, rid: "unexpected" }] }, { fields: [{ ...edit, optionCount: 1 }] }, { fields: Array(513).fill(edit) },
  { tables: [{ ...table, headers: [] }] }, { tables: [{ ...table, rowsMayIncludePlaceholders: false }] }]) {
  const refused = await trial(requested, { ...observed, ...patch });
  assert.equal(refused.kind, "native-contract");
  assert.equal(refused.form, undefined);
}
for (const bad of [{ ...amount, empty: true }, { ...unit, currentIndex: 2 }, { ...unit, currentIndex: null },
  { ...checked, type: "RadioButton" }, { ...checked, value: "text" }, { ...checked, empty: false }]) {
  assert.equal((await trial(values, { ...valued, fields: [bad] })).kind, "native-contract");
}
