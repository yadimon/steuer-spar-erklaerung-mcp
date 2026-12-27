import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { createApiExecutor } from "../dist/api-executor.js";
import { isCaseNoteText } from "../dist/case-model-projection.js";
import { parseApiOperationArgs } from "../dist/operation-catalog.js";
import { parseApiOperationResult } from "../dist/result-contract.js";

// The API executor, the routing, the schema and the note executor run for real.
// Only the Qt transport, the vendor model and the program's note window are synthetic.
const dir = tmpdir();
const config = { profileId: "2025", caseDir: dir, workspaceDir: dir, documentsDir: dir, resultDir: dir, backupsDir: dir };
const binding = { pid: 7, hwnd: 42 };
const title = "Synthetic case";
const window_context = { ok: true, windows: [binding], boundMain: true, unique: true, title, inputTick: 21,
  exactLaunchCase: false, windowCaseMatch: null };
const node = (path, caption, children = []) => ({ caption, name: path.split(".").at(-1), node_type: "NODE", path, has_red_thread: true,
  content_info: { type: "DIALOG", dialog: "Dlg" }, has_data: true, children });
const outline = selected => ({ $schema: "./navigation.schema.json", version: "1.6", node_type: "ROOT", path: "/", name: "", caption: "",
  selected, content_info: { type: "NONE" }, children: [node("/.tdlFirm", "Company"), node("/.tdlTax", "Tax office"),
    node("/.tdlSend", "ELSTER-Versand", [node("/.tdlSend.tdlBase", "Base data")])] });
const target = { expectedRootHwnd: 42, expectedPid: 7, title, path: "/.tdlFirm" };

/**
 * One case_note_set through the API. `lag` counts the looks after the show command that still find no window;
 * `shows` is what the window presents instead of the page's note, `stores` what the case keeps instead of the request.
 */
async function trial(input, { open = "/.tdlFirm", note = "", windowOpen = false, possible = true, lag = 0, shows, stores,
  extensions = { caseModel: true, caseNote: true }, replies = {}, state = {}, receipt = true, timeoutMs = 10_000 } = {}) {
  const calls = [], writes = [], workers = [];
  let kept = note, visible = windowOpen, asked = false, looks = 0;
  const client = {
    binding, extensionsAvailable: extensions,
    async request(op) {
      calls.push(op);
      looks += Number(op === "case_note_state" && asked);
      visible ||= asked && looks > lag;
      const responses = {
        window_context,
        case_model: { ok: true, controllerBound: true, mutationAttempted: false, caseModelProtocol: 1, ...binding, outline: outline(open),
          pages: [] },
        case_note_state: { ok: true, controllerBound: true, mutationAttempted: false, caseNoteProtocol: 1, ...binding, current: open, found: true,
          possible, present: kept !== "", text: kept, window: visible, ...(visible && { shown: shows ?? kept }), ...state },
      };
      return { result: structuredClone(responses[op]), durationMs: 1 };
    },
    async requestAcknowledged(op, params) {
      writes.push([op, params]);
      const { action } = params;
      asked ||= action === "show";
      kept = action === "write" ? stores ?? params.text : kept;
      visible &&= action !== "hide";
      const results = {
        show: { dispatch: "case-note-show" },
        write: { dispatch: "case-note-write", present: kept !== "", text: kept },
        hide: { dispatch: "case-note-hide", closed: true },
      };
      return { receiptAcknowledged: receipt, durationMs: 1,
        result: { ok: true, controllerBound: true, mutationAttempted: true, physicalInputUsed: false, ...results[action], ...replies[action] } };
    },
  };
  const exec = createApiExecutor(config, async op => { workers.push(op); assert.fail("Unexpected Worker"); }, { qtNativeClient: client });
  const result = parseApiOperationResult("case_note_set", await exec("case_note_set", input, timeoutMs));
  assert.deepEqual(workers, []);
  return { result, calls, writes, kept: () => kept };
}
const outcome = ({ result, writes }) => [result.ok, result.kind, result.outcomeUnknown, writes.map(([, params]) => params.action)];
const set = (text, options) => trial({ casePath: "/.tdlFirm", text }, options);

// What a note may contain: the program's character set, lines and tabs.
assert.deepEqual(["", "Ask for the receipt", "Zeile 1\n\tZeile 2", "äöüß € „Zitat“ – ok", " ", "x".repeat(4000)].map(isCaseNoteText),
  Array(6).fill(true));
assert.deepEqual(["a\r\nb", "a\u0000b", "bell\u0007", "Привет", "smile 😀", "x".repeat(4001), 7, undefined, null].map(isCaseNoteText),
  Array(9).fill(false));
assert.deepEqual(parseApiOperationArgs("case_note_set", { casePath: "/.tdlFirm", text: "a\n\tb" }), { casePath: "/.tdlFirm", text: "a\n\tb" });
for (const args of [{ casePath: "/.tdlFirm" }, { text: "x" }, { casePath: "Firm", text: "x" }, { casePath: "/.tdlFirm", text: "a\rb" },
  { casePath: "/.tdlFirm", text: "x".repeat(4001) }, { casePath: "/.tdlFirm", text: "x", save: true }]) {
  assert.throws(() => parseApiOperationArgs("case_note_set", args), JSON.stringify(args).slice(0, 80));
}

// A first note: the window is opened by the program's command, takes the text, hands it to the case and is closed again.
const first = await set("Ask for the receipt\nbefore sending");
assert.deepEqual(first.writes, [["case_note", { ...target, action: "show" }],
  ["case_note", { ...target, action: "write", text: "Ask for the receipt\nbefore sending" }], ["case_note", { ...target, action: "hide" }]]);
assert.deepEqual([first.result.ok, first.result.backend, first.result.path, first.result.changed, first.result.note, "previous" in first.result,
  first.result.physicalInputUsed], [true, "qt", "/.tdlFirm", true, "Ask for the receipt\nbefore sending", false, false]);
assert.deepEqual(first.calls, ["window_context", "case_model", "case_note_state", "case_note_state"]);
assert.equal(first.kept(), "Ask for the receipt\nbefore sending");
// Changing a note names the one it replaces.
const changed = await set("New", { note: "Old" });
assert.deepEqual([changed.result.ok, changed.result.changed, changed.result.note, changed.result.previous, changed.kept()],
  [true, true, "New", "Old", "New"]);
// An empty text removes the note; the result carries no note then.
const removed = await set("", { note: "Old" });
assert.deepEqual([removed.result.ok, removed.result.changed, "note" in removed.result, removed.result.previous, removed.kept()],
  [true, true, false, "Old", ""]);
assert.deepEqual(removed.writes.map(([, params]) => [params.action, params.text]), [["show", undefined], ["write", ""], ["hide", undefined]]);
// The same text again: nothing is dispatched, with the window closed or open.
const same = await set("Old", { note: "Old" });
assert.deepEqual([same.result.ok, same.result.changed, same.result.note, "previous" in same.result, same.writes.length],
  [true, false, "Old", false, 0]);
assert.deepEqual(outcome(await set("", { windowOpen: true })), [true, undefined, undefined, []]);
// The window appears a few looks later: the one command is waited for, never repeated.
const late = await set("Late", { lag: 3 });
assert.deepEqual([late.result.ok, late.result.changed, late.writes.map(([, params]) => params.action), late.calls.length],
  [true, true, ["show", "write", "hide"], 7]);

// Refusals before anything is dispatched.
assert.deepEqual(outcome(await trial({ casePath: "/.tdlGone", text: "x" })), [false, "not-found", false, []]);
assert.deepEqual(outcome(await trial({ casePath: "/.tdlSend.tdlBase", text: "x" }, { open: "/.tdlSend.tdlBase" })), [false, "blocked", false, []]);
assert.deepEqual(outcome(await trial({ casePath: "/.tdlTax", text: "x" })), [false, "precondition-failed", false, []]);
assert.deepEqual(outcome(await set("x", { possible: false })), [false, "blocked", false, []]);
assert.deepEqual(outcome(await set("x", { extensions: { caseModel: true, caseNote: false } })), [false, "native-unsupported", false, []]);
// The user's own note window may hold text nobody sent yet: it is left alone.
const occupied = await set("x", { windowOpen: true, shows: "half a sentence" });
assert.deepEqual(outcome(occupied), [false, "dialog-open", false, []]);
assert.equal(occupied.kept(), "");
// A state the bridge cannot have: a note without text, a window without content.
for (const state of [{ present: true }, { shown: "x" }, { found: false }, { caseNoteProtocol: 2 }, { mutationAttempted: true }, { text: 7 }]) {
  assert.deepEqual(outcome(await set("x", { state })), [false, "native-contract", false, []], JSON.stringify(state));
}
assert.deepEqual(outcome(await set("x", { state: { ok: false, code: "case-model-stale", error: "Another case is open" } })),
  [false, "case-model-stale", false, []]);

// After the command nothing is repeated, and every doubt is reported as such.
// With only the write/close reserve left, probe once. A second read would
// show a matching window and incorrectly allow the write.
const noPollBudget = await set("Late", { lag: 1, timeoutMs: 1000 });
assert.deepEqual(outcome(noPollBudget), [false, "native-incomplete", true, ["show"]]);
assert.deepEqual(noPollBudget.calls, ["window_context", "case_model", "case_note_state", "case_note_state"]);
assert.equal(noPollBudget.kept(), "");
// The window never comes, or shows another text than the page's note.
assert.deepEqual(outcome(await set("x", { lag: 1000, timeoutMs: 2500 })), [false, "native-incomplete", true, ["show"]]);
assert.deepEqual(outcome(await set("x", { note: "Old", shows: "something else", timeoutMs: 2500 })), [false, "native-incomplete", true, ["show"]]);
// The case keeps another text than was asked for: the window is still closed, the result is a contradiction.
const altered = await set("Wanted", { stores: "Stored" });
assert.deepEqual(outcome(altered), [false, "native-contract", true, ["show", "write", "hide"]]);
assert.deepEqual(outcome(await set("x", { replies: { write: { dispatch: "something-else" } } })), [false, "native-contract", true,
  ["show", "write", "hide"]]);
// The note is written, but the window stays: reported as an open window, and the caller is told so after every late failure.
const stuck = await set("x", { replies: { hide: { closed: false } } });
assert.deepEqual(outcome(stuck), [false, "dialog-open", true, ["show", "write", "hide"]]);
assert.equal(stuck.kept(), "x");
assert.match(stuck.result.error, /Notizfenster des Programms kann noch offen sein/u);
assert.match(altered.result.error, /Notizfenster des Programms kann noch offen sein/u);
assert.doesNotMatch(occupied.result.error, /kann noch offen sein/u);
// The bridge refuses a step or its receipt is lost.
assert.deepEqual(outcome(await set("x", { replies: { show: { ok: false, mutationAttempted: false, code: "window-obstructed", error: "Busy" } } })),
  [false, "window-obstructed", false, ["show"]]);
assert.deepEqual(outcome(await set("x", { replies: { write: { ok: false, mutationAttempted: false, code: "note-window-unsynced", error: "Stale" } } })),
  [false, "note-window-unsynced", true, ["show", "write"]]);
assert.deepEqual(outcome(await set("x", { receipt: false })), [false, "native-contract", true, ["show"]]);

console.log("qt-native-case-note: ok");
