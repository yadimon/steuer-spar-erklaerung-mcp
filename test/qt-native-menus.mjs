import assert from "node:assert/strict";
import { loadProductProfile } from "../dist/product-profiles.js";
import { MenuSession } from "../dist/qt-native-menu-session.js";
import { tryQtNativeMenu } from "../dist/qt-native-menus.js";
import "./qt-native-menu-trigger.mjs";
import "./qt-native-csv-export.mjs";
import "./qt-native-csv-export-answer.mjs";
import "./qt-native-csv-export-link.mjs";
import "./qt-native-csv-export-list.mjs";
import "./qt-native-export-folder.mjs";
import "./qt-native-save-as.mjs";
import "./qt-native-save-dialog.mjs";

const profile = loadProductProfile("2025");
const title = "SteuerSparErklärung 2025";
const binding = { pid: 123, hwnd: 42 };
const context = { expectedRootHwnd: 42, expectedPid: 123, expectedWindowTitle: title, expectedInputTick: 21 };
const bar = (name, id) => ({ name, on: true, rid: "42.42.4." + id, x: id * 20, barId: 1, actionId: id + 10, menuId: id + 20 });
const file = bar("Datei", 1), blocked = bar("ELSTER", 2), edit = bar("Bearbeiten", 3);
const menus = [edit, blocked, file];
const bound = { ...context, expectedMenus: menus };
const idle = { menuProtocol: 1, foregroundReady: true, popupHwnd: 0, popupCount: 0, activeRid: "", menus };
const active = { ...idle, popupHwnd: 77, popupCount: 1, activeRid: file.rid };
const entries = [
  { name: "Öffnen", on: true, rid: "42.77.4.101" },
  { name: "Löschen", on: false, rid: "42.77.4.102" },
  { name: "Senden", on: true, rid: "42.77.4.103" },
];
const windowContext = ["window_context", { fieldContext: true, expectedCasePath: undefined },
  { boundMain: true, unique: true, windows: [binding], title, inputTick: 21, exactLaunchCase: false, windowCaseMatch: null }];
const initial = ["menu_state", context, idle], opened = ["menu_state", context, active];
const state = result => ["menu_state", bound, result];
const read = (all, result, menu = file) => ["menu_state", { ...bound, rid: menu.rid, all }, result];
const action = (operation, menu, hwnd, receipt = true, extra = {}) => [operation,
  { ...bound, rid: menu.rid, expectedPopupHwnd: hwnd },
  { action: operation, menuProtocol: 1, rid: menu.rid, menuId: menu.menuId, ...extra }, true, receipt];
const openFile = action("menu_open", file, 0), closeFile = action("menu_close", file, 77);

// Assert every observation, exact binding, action and receipt in order. Any
// extra read, replay, unsupported fallback or partial tree fails the transcript.
async function run(operation, args, transcript) {
  const calls = [];
  const send = acknowledged => async (op, params, timeout) => {
    const [, , result, , receiptAcknowledged = false] = transcript[calls.length];
    calls.push([op, params, acknowledged]);
    assert.ok(timeout > 0 && timeout <= 5000);
    return { result: { ok: true, controllerBound: true, mutationAttempted: acknowledged, ...result },
      durationMs: 1, receiptAcknowledged };
  };
  const client = { binding, extensionsAvailable: { menuTrigger: true }, request: send(false), requestAcknowledged: send(true) };
  const result = await tryQtNativeMenu(operation, args, { qtNativeClient: client }, 5000, undefined, profile);
  assert.deepEqual(calls, transcript.map(([op, params, , acknowledged = false]) => [op, params, acknowledged]));
  return result;
}

assert.equal(await tryQtNativeMenu("menu_click", { name: "Steuerprüfer" }, { qtNativeClient: { binding } }, 5000, undefined, profile), undefined);
assert.equal(await run("menu_click", { name: "Senden" }, []), undefined);
assert.equal((await run("menu_click", { name: "Steuerprüfer" }, [windowContext, opened])).kind, "precondition-failed");
const extras = bar("Extras", 4);
const popup = { ...active, activeRid: extras.rid, menus: [extras] };
const entry = { name: "Steuerprüfer", rid: "42.77.4.101", on: true };
assert.equal((await run("menu_click", { name: entry.name }, [
  windowContext, ["menu_state", context, popup],
  ["menu_state", { ...context, expectedMenus: [extras], rid: extras.rid, all: false }, { ...popup, entries: [entry] }],
])).kind, "precondition-failed");
async function checkTrigger(mode) {
  const selected = { ...entry, commandId: 99 };
  let triggered = 0;
  const client = { binding, requestAcknowledged: async (operation, args) => {
    triggered++;
    assert.equal(operation, "menu_trigger");
    assert.equal(args.expectedPopupHwnd, popup.popupHwnd);
    assert.deepEqual(args.entry, selected);
    return { result: { ok: true, controllerBound: true, mutationAttempted: true, menuProtocol: 1, action: operation,
      rid: extras.rid, menuId: mode === "other-menu" ? 9 : extras.menuId,
      entry: mode === "other-entry" ? { ...selected, commandId: 89 } : selected },
    durationMs: 1, receiptAcknowledged: mode !== "missing-receipt" };
  } };
  const session = new MenuSession({ client, budget: () => 1000, nativeDurationMs: 0 }, title, 21);
  try {
    await session.trigger(extras, popup, selected, false);
  } finally {
    assert.equal(triggered, 1);
  }
}
await checkTrigger("confirmed");
for (const mode of ["missing-receipt", "other-entry", "other-menu"]) {
  await assert.rejects(checkTrigger(mode), { kind: "native-contract", outcomeUnknown: true });
}

const named = { name: "datei" }, all = { alle: true };
assert.equal((await run("menu", { ...all, ...named }, [])).kind, "bad-args");
assert.equal((await run("menu", { name: "&ELSTER" }, [])).kind, "blocked");
assert.equal((await run("menu", { ...named, hwnd: 21 }, [])).kind, "stale-window");
assert.equal(await run("menu", named, [windowContext, ["menu_state", context, { ...idle, foregroundReady: false }]]), undefined);
assert.equal(await run("menu", named, [windowContext, ["menu_state", context,
  { ok: false, code: "menu-unsupported", error: "No menu" }]]), undefined);
assert.equal((await run("menu", named, [windowContext, ["menu_state", context, { ...idle, menuProtocol: 0 }]])).kind, "native-contract");
assert.equal((await run("menu", all, [windowContext, opened])).kind, "precondition-failed");
assert.equal((await run("menu", { name: "Unbekannt" }, [windowContext, initial])).kind, "not-found");
const expanded = await run("menu", named, [windowContext, initial, openFile, read(false, { ...active, entries })]);
assert.equal(expanded.ok, true);
assert.equal(expanded.backend, "qt");
assert.equal(expanded.menue, "datei");
assert.equal(expanded.anzahl, 3);
assert.deepEqual(expanded.eintraege[1], { name: "Löschen", aktiv: false, gesperrt: false, destruktiv: true, hwnd: 77, rid: entries[1].rid });
assert.equal(expanded.eintraege[2].gesperrt, true);
assert.deepEqual(await run("menu", named, [windowContext, opened, read(false, { ...active, entries })]),
  { ...expanded, nativeDurationMs: 3 });
const closed = await run("menu_close", { name: "&Datei Strg+A" }, [windowContext, opened, closeFile, state(idle)]);
assert.equal(closed.verified, true);
assert.deepEqual(closed.collapsed, ["Datei"]);
assert.equal(closed.popupCountBefore, 1);
assert.equal(closed.popupCountAfter, 0);
const transition = { ok: false, code: "menu-transition", error: "Popup transition" };
const delayed = await run("menu", named, [windowContext, initial, openFile, read(false, transition), read(false, { ...active, entries })]);
assert.deepEqual(delayed, { ...expanded, nativeDurationMs: 5 });
const later = await run("menu_close", {}, [windowContext, opened, closeFile, state(transition), state(idle)]);
assert.deepEqual(later, { ...closed, nativeDurationMs: 5 });
const noop = await run("menu_close", {}, [windowContext, initial, state(idle)]);
assert.equal(noop.verified, true);
assert.deepEqual(noop.collapsed, []);
const mismatch = await run("menu_close", { name: "Bearbeiten" }, [windowContext, opened, state(active)]);
assert.equal(mismatch.kind, "postcondition-failed");
assert.equal(mismatch.popupCountAfter, 1);
assert.deepEqual(mismatch.collapsed, []);

const first = [windowContext, initial, openFile, read(true, { ...active, entries }), closeFile, state(idle)];
const editing = { ...active, activeRid: edit.rid };
const tree = await run("menu", all, [...first, action("menu_open", edit, 0),
  read(true, { ...editing, entries }, edit), action("menu_close", edit, 77), state(idle)]);
assert.deepEqual(tree.menues, ["Datei", "ELSTER", "Bearbeiten"]);
assert.deepEqual(tree.baum[0].eintraege[1], { name: "Löschen", aktiv: false, gesperrt: false, destruktiv: true });
assert.deepEqual(tree.baum[1], { name: "ELSTER", gesperrt: true, anzahl: 0, eintraege: [] });
const partial = await run("menu", all, [...first, action("menu_open", edit, 0),
  read(true, { ...editing, entries: [] }, edit), state(editing), action("menu_close", edit, 77), state(idle)]);
assert.equal(partial.kind, "postcondition-failed");
assert.equal(partial.baum, undefined);
assert.equal(partial.retryable, false);
assert.equal(partial.cleanupRequired, undefined);
const wrongHost = await run("menu", named, [windowContext, initial, openFile,
  read(false, { ...active, entries: [{ ...entries[0], rid: "42.88.4.1" }] }), state(editing)]);
assert.equal(wrongHost.kind, "native-contract");
assert.equal(wrongHost.cleanupRequired, true);
assert.equal(wrongHost.outcomeUnknown, true);
const lost = await run("menu", named, [windowContext, initial, action("menu_open", file, 0, false)]);
assert.equal(lost.kind, "native-contract");
assert.equal(lost.outcomeUnknown, true);
assert.equal(lost.retryable, false);
assert.equal(lost.cleanupRequired, true);
const refused = await run("menu", named, [windowContext, initial, action("menu_open", file, 0, false,
  { ok: false, mutationAttempted: false, code: "stale", error: "Bar replaced" })]);
assert.equal(refused.kind, "stale");
assert.equal(refused.outcomeUnknown, false);

/** Run by the owned Qt fixture on its isolated desktop. */
export async function exerciseQtMenus(client, product, uiaSnapshot) {
  const invoke = (op, args) => tryQtNativeMenu(op, { hwnd: client.binding.hwnd, ...args },
    { qtNativeClient: client }, 10_000, undefined, product);
  const { result: live } = await client.request("window_context", { fieldContext: true });
  const identity = { expectedRootHwnd: client.binding.hwnd, expectedPid: client.binding.pid,
    expectedWindowTitle: live.title, expectedInputTick: null };
  const { result: inventory } = await client.request("menu_state", identity);
  assert.equal(inventory.ok, true, JSON.stringify(inventory));
  const forbidden = inventory.menus.find(menu => menu.name === "ELSTER");
  const refused = await client.requestAcknowledged("menu_open", {
    ...identity, rid: forbidden.rid, expectedMenus: inventory.menus, expectedPopupHwnd: 0,
  });
  assert.equal(refused.result.code, "blocked");
  assert.equal(refused.result.mutationAttempted, false);
  const stale = await client.requestAcknowledged("menu_open", {
    ...identity, rid: inventory.menus[0].rid, expectedMenus: inventory.menus.slice(1), expectedPopupHwnd: 0,
  });
  assert.equal(stale.result.code, "stale");
  assert.equal(stale.result.mutationAttempted, false);
  const result = await invoke("menu", { name: "Datei" });
  assert.equal(result?.ok, true, JSON.stringify(result));
  assert.doesNotMatch(result.hinweis, /sse_menu_click/u);
  assert.deepEqual(result.eintraege.map(item => item.name), ["Opening 1", "Löschen", "Senden"]);
  assert.equal(result.eintraege[1].aktiv, false);
  assert.equal(result.eintraege[1].destruktiv, true);
  assert.equal(result.eintraege[2].gesperrt, true);
  assert.ok(result.eintraege.every(item => item.hwnd > 0 && item.rid.startsWith(`42.${item.hwnd | 0}.4.`)));
  const popup = await uiaSnapshot(result.eintraege[0].hwnd);
  assert.deepEqual(result.eintraege.map(({ name, aktiv, rid }) => ({ name, on: aktiv, rid })),
    popup.nodes.filter(node => node.type === "MenuItem" && node.name).map(({ name, on, rid }) => ({ name, on, rid })));
  assert.equal((await invoke("menu", all)).kind, "precondition-failed");
  assert.equal((await invoke("menu_close", { name: "Kontrolle" })).verified, false);
  const close = await invoke("menu_close", { name: "Datei" });
  assert.equal(close.verified, true, JSON.stringify(close));
  assert.deepEqual(close.collapsed, ["Datei"]);
  assert.ok(close.popupCountBefore > 0);
  assert.equal(close.popupCountAfter, 0);
  const full = await invoke("menu", all);
  assert.equal(full?.ok, true, JSON.stringify(full));
  assert.doesNotMatch(full.hinweis, /sse_menu_click/u);
  assert.deepEqual(full.menues, ["Datei", "ELSTER", "Kontrolle"]);
  assert.equal(full.baum[0].eintraege[0].name, "Opening 2");
  assert.equal(full.baum[1].gesperrt, true);
  assert.equal(full.baum[2].eintraege[0].name, "Forbidden 0 triggered 0");
  assert.equal((await invoke("menu_close", {})).popupCountBefore, 0);
}
