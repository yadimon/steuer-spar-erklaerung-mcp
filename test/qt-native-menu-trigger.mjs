import assert from "node:assert/strict";
import { loadProductProfile } from "../dist/product-profiles.js";
import { tryQtNativeMenu } from "../dist/qt-native-menus.js";

const profile = loadProductProfile("2025");
const binding = { pid: 7, hwnd: 42 };
const main = { ...binding, title: "SteuerSparErklärung 2025", class: "Qt692QWindowIcon",
  x: 0, y: 0, w: 1200, h: 800, order: 0, minimized: false, hung: false };
const plain = { pid: binding.pid, hwnd: 77, class: "Qt692QWindowPopupSaveBits",
  x: 200, y: 44, w: 190, h: 310, order: 1, minimized: false, hung: false };
const overlay = { ...plain, class: "UAC_Indicator", hwnd: 82, order: 2, w: 30, h: 30 };
const extras = { name: "Extras", rid: "42.42.4.10", on: true, x: 200, barId: 1, actionId: 2, menuId: 3 };
const entry = { name: "Steuerprüfer", rid: "42.77.4.12", on: true, commandId: 4 };
const closed = { foregroundReady: true, menuProtocol: 1, menus: [extras], activeRid: "", popupCount: 0, popupHwnd: 0 };
const opened = { ...closed, activeRid: extras.rid, popupCount: 1, popupHwnd: plain.hwnd };
const shadow = { ok: false, code: "menu-transition", error: "Shadow remains." };
const save = { i: 0, p: -1, d: 0, type: "Button", name: "Speichern", aid: "main.MainToolBar.tb_sichern",
  rid: "42.42.4.1", x: 30, y: 40, w: 45, h: 30, on: false, val: null, checked: null, selected: null, ro: null, scroll: null };
const tree = { ...save, i: 1, rid: "42.42.4.2", type: "Tree", name: "", aid: "main.PrueferWidgetSSE.SteuerPruefer", on: true };
const page = nodes => ({ scope: "qt-accessibility-content", hwnd: main.hwnd, windowEnabled: true, modalBlocked: false,
  windowRect: { x: 0, y: 0, w: main.w, h: main.h }, nodes, exactMatches: {},
  stats: { n: nodes.length, err: 0, cyc: 0, cycleName: "", cycleRid: "", depthLimited: false,
    truncated: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } });
const windows = (listed, count) => ({ windows: [main, ...listed.filter(w => w.title)],
  untitledWindows: [overlay, ...listed.filter(w => !w.title)], visibleWindowCount: count, productWindowCount: count });
const start = ["window_context", "menu_state", "menu_state", "window_inventory"];
const dispatch = [...start, "accessibility_snapshot", "menu_trigger"];
const finish = ["menu_state", "window_inventory", "accessibility_snapshot"];

async function trial({ desktop = "Synthetic", listed = [plain], count = 3, popupCount = 1, waitMs = 1000,
  after = [], receipt = true, remaining = [] } = {}) {
  const popup = { ...opened, popupCount };
  const states = [popup, { ...popup, entries: [entry] }, ...after, closed];
  const inventory = [windows(listed, count), windows(remaining, 2 + remaining.length)];
  const pages = [page([save]), page([save, tree])];
  const calls = [], writes = [];
  const client = {
    binding: { ...binding, desktop },
    extensionsAvailable: { menuTrigger: true },
    async request(op) {
      calls.push(op);
      const data = op === "window_context" ? { boundMain: true, unique: true, windows: [binding],
        title: main.title, inputTick: 21, exactLaunchCase: false, windowCaseMatch: null }
        : op === "menu_state" ? states.shift() : op === "window_inventory" ? inventory.shift() : pages.shift();
      return { result: { ok: true, controllerBound: true, mutationAttempted: false, ...data }, durationMs: 1 };
    },
    async requestAcknowledged(op, args) {
      calls.push(op);
      writes.push(args);
      return { receiptAcknowledged: receipt, durationMs: 1, result: { ok: true, controllerBound: true, mutationAttempted: true,
        menuProtocol: 1, action: op, menuId: extras.menuId, rid: extras.rid, entry } };
    },
  };
  const result = await tryQtNativeMenu("menu_click", { name: entry.name, waitMs }, { qtNativeClient: client }, 5000, undefined, profile);
  assert.ok(writes.length <= 1);
  if (writes.length) assert.deepEqual(writes[0], { expectedPid: binding.pid, expectedRootHwnd: binding.hwnd,
    expectedWindowTitle: main.title, expectedInputTick: desktop ? null : 21, expectedMenus: [extras],
    expectedPopupHwnd: plain.hwnd, rid: extras.rid, expectedDirty: false, entry });
  return { calls, result };
}

for (const options of [{}, { listed: [{ ...plain, title: "Extras" }] },
  { desktop: "", listed: [], count: 4, popupCount: 2 }]) {
  const { calls, result } = await trial({ ...options, after: [shadow] });
  assert.deepEqual(calls, [...dispatch, "menu_state", ...finish]);
  assert.equal(result.verified, true);
  assert.equal(result.ausgeloest, entry.name);
  assert.equal(result.fenster, 2);
}
for (const options of [
  { desktop: "" }, { count: 4 }, { popupCount: 2, count: 4 }, { listed: [plain, plain], count: 4 },
  { listed: [{ ...plain, pid: 8 }] }, { listed: [{ ...plain, hwnd: 78 }] }, { listed: [{ ...plain, hung: true }] },
  { listed: [{ ...plain, class: "Qt692QWindowPopupSaveBits2" }] },
  { listed: [{ ...plain, class: "UAC_Indicator", w: 30, h: 30 }], count: 4 },
  { listed: [plain, { ...plain, hwnd: 80, title: "Steuer-Spar-Tipps" }], count: 4 },
]) {
  const { calls, result } = await trial(options);
  assert.deepEqual(calls, start);
  assert.equal(result.kind, "precondition-failed");
  assert.equal(result.mutationAttempted, false);
}
for (const [options, kind, expected] of [
  [{ after: [shadow], waitMs: 0 }, "menu-transition", ["menu_state"]],
  [{ after: [{ ...shadow, outcomeUnknown: true }] }, "menu-transition", ["menu_state"]],
  [{ after: [shadow, { ...shadow, code: "interference" }] }, "interference", ["menu_state", "menu_state"]],
  [{ after: [opened] }, "postcondition-failed", ["menu_state"]],
  [{ receipt: false }, "native-contract", []],
  [{ remaining: [plain] }, "precondition-failed", ["menu_state", "window_inventory"]],
]) {
  const { calls, result } = await trial(options);
  assert.deepEqual(calls, [...dispatch, ...expected]);
  assert.equal(result.kind, kind);
  assert.equal(result.outcomeUnknown, true);
  assert.equal(result.retryable, false);
}

// SSE builds the receipt manager as an application-modal window inside the
// triggered slot. The bridge posts that trigger; the outcome comes from the
// complete inventory and a dirty read that admits exactly that modal title.
{
  const receipts = { name: "BelegManager", rid: "42.77.4.13", on: true, commandId: 5 };
  const manager = { pid: binding.pid, hwnd: 91, title: "BelegManager", class: "Qt692QWindow",
    x: 190, y: 140, w: 3400, h: 1800, order: 1, minimized: false, hung: false };
  const busy = { ok: false, code: "GUI_QUEUE_TIMEOUT", error: "Busy.", mutationAttempted: false, outcomeUnknown: false };
  const popup = { ...opened, popupCount: 1 };
  async function managerTrial(results) {
    const states = [popup, { ...popup, entries: [entry, receipts] }];
    const script = [windows([plain], 3), page([save]), ...results];
    const calls = [], snapshots = [];
    const client = {
      binding: { ...binding, desktop: "Synthetic" },
      extensionsAvailable: { menuTrigger: true },
      async request(op, args) {
        calls.push(op);
        if (op === "accessibility_snapshot") snapshots.push(args);
        const data = op === "window_context" ? { boundMain: true, unique: true, windows: [binding],
          title: main.title, inputTick: 21, exactLaunchCase: false, windowCaseMatch: null }
          : op === "menu_state" ? states.shift() : script.shift();
        return { result: data.ok === false ? data : { ok: true, controllerBound: true, mutationAttempted: false, ...data }, durationMs: 1 };
      },
      async requestAcknowledged(op) {
        calls.push(op);
        return { receiptAcknowledged: true, durationMs: 1, result: { ok: true, controllerBound: true, mutationAttempted: true,
          menuProtocol: 1, action: op, menuId: extras.menuId, rid: extras.rid, entry: receipts, deferred: true } };
      },
    };
    const result = await tryQtNativeMenu("menu_click", { name: receipts.name, waitMs: 1000 }, { qtNativeClient: client },
      5000, undefined, profile);
    return { calls, result, snapshots };
  }
  const managerWindows = { windows: [main, manager], untitledWindows: [overlay], visibleWindowCount: 3, productWindowCount: 3 };
  const opened1 = await managerTrial([busy, managerWindows, page([save])]);
  assert.deepEqual(opened1.calls, [...dispatch, "window_inventory", "window_inventory", "accessibility_snapshot"]);
  assert.equal(opened1.result.verified, true);
  assert.equal(opened1.result.ausgeloest, "BelegManager");
  assert.equal(opened1.result.method, "qt-action-trigger");
  assert.equal(opened1.snapshots.at(-1).allowedModalTitle, "BelegManager");
  const dirtied = await managerTrial([managerWindows, page([{ ...save, on: true }])]);
  assert.equal(dirtied.result.kind, "postcondition-failed");
  assert.equal(dirtied.result.outcomeUnknown, true);
  const unknown = await managerTrial([{ ...busy, outcomeUnknown: true }]);
  assert.equal(unknown.result.kind, "GUI_QUEUE_TIMEOUT");
  assert.equal(unknown.result.outcomeUnknown, true);
}
