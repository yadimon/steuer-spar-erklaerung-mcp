import assert from "node:assert/strict";
import { receiptGridFixture } from "./qt-native-receipt-grid-fixture.mjs";
import { QtNativeAcknowledgmentError } from "../dist/qt-native-client.js";
import { tryQtNativeReceiptDelete } from "../dist/qt-native-receipt-delete.js";
import { receiptList, receiptPolicySchema } from "../dist/qt-native-receipts.js";
import { loadProductProfile } from "../dist/product-profiles.js";

const profile = loadProductProfile("2025");
const catalog = profile.pageObjectsCatalog.windows.receiptManager;
const policy = receiptPolicySchema.parse(catalog);
const confirmation = catalog.deleteConfirmation;
const MAIN = 42, MANAGER = 84, CONFIRM = 300;
const target = { title: "Synthetic receipt", date: "2025-01-01", documentNumber: "DOC-1", amount: "12,34",
  vatRate: "19", net: false, note: "Note" };

/** A receipt manager with the target and one other receipt; every Qt action changes only what SSE would. */
function fixture(options = {}) {
  const calls = [];
  let open = false, asking = false, deleted = false, cancelled = false, readsAfterDelete = 0;
  const nodes = () => {
    const list = [];
    const add = (type, name, aid, extra = {}) => {
      const i = list.length;
      list.push({ i, p: i ? 0 : -1, d: i ? 1 : 0, type, name, aid, rid: i ? `42.84.4.${i + 1}` : "42.84", x: 100, y: 20 + i,
        w: 80, h: 20, on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
    };
    const rows = [...(deleted ? [] : [[target.title, target.documentNumber]]),
      [options.otherRowDrift && deleted ? "Foreign change" : "Other receipt", "OTHER-1"]];
    add("Group", "", "receipt", { w: 1000, h: 600 });
    add("Button", "Neuer Beleg", "receipt.btn_new");
    add("Button", "Mehrere Belege", "receipt.btn_newPopup");
    add("Button", "Home", "receipt.pushButton_home");
    add("Table", "", "receipt.tableWidget_mainTabel", { x: 0, y: 100, w: 900, h: 300 });
    add("Text", `MEINE BELEGE (${rows.length})`, "receipt.label_infoText1");
    add("Edit", "", "receipt.widget_mainWindowInfoBar.frame_container.lineEdit_suche", { val: "" });
    ["", "", "Bezeichnung", "Typ", "Datum", "Erstellt", "Geändert", "Ungelesen", "Nummer"].forEach((name, column) =>
      add("Header", name, "receipt.tableWidget_mainTabel", { x: column * 80, y: 100 }));
    rows.forEach(([title, number], row) => {
      for (let column = 0; column < 9; column++) add("DataItem", column === 2 ? title + "*" : column === 8 ? number : "",
        "receipt.tableWidget_mainTabel", { x: column * 80, y: 140 + row * 30 });
    });
    // Same suffix family as the toolbar command, but nameless: it deletes only an attached file.
    add("Button", "", "receipt.widget_detailPanel.stackedWidget_assetPreview.page_preview.previewContainer.btn_delete");
    add("Button", options.renamedDelete ?? "Löschen", "receipt.page_mainTable.widget_mainWindowToolbar.frame_toolbar.btn_delete",
      { on: open && !deleted });
    if (open && !deleted) {
      for (const [field, definition] of Object.entries(policy.controls.editableFields)) {
        const value = field === "date" ? target.date.split("-").reverse().join(".") : field === "vatRate" ? target.vatRate + " %" : target[field];
        add(definition.controlType, field === "net" ? "Netto" : "", "receipt.widget_detailPanel" + definition.automationIdSuffix,
          field === "net" ? { checked: value } : { val: value, ro: false });
      }
      add("Button", policy.controls.detailClose.expectedName, "receipt.widget_detailPanel" + policy.controls.detailClose.automationIdSuffix);
    }
    return list;
  };
  const dialogNodes = () => [
    { type: "Image", name: "", aid: "SSE_Application.QMessageBox.qt_msgboxex_icon_label" },
    { type: "Text", name: options.foreignText ?? confirmation.text, aid: "SSE_Application.QMessageBox.qt_msgbox_label" },
    { type: "Group", name: "", aid: "SSE_Application.QMessageBox.qt_msgbox_buttonbox" },
    { type: "Button", name: confirmation.confirmButton, aid: "SSE_Application.QMessageBox.qt_msgbox_buttonbox.QPushButton" },
    { type: "Button", name: confirmation.cancelButton, aid: "SSE_Application.QMessageBox.qt_msgbox_buttonbox.QPushButton" },
  ].map((node, i) => ({ i, p: i ? 0 : -1, d: i ? 1 : 0, rid: `42.300.4.${i + 1}`, x: 10, y: 10 + i * 20, w: 60, h: 20, on: true,
    val: null, ro: null, checked: null, selected: null, scroll: null, ...node }));
  const before = receiptList(nodes(), policy, receiptGridFixture(nodes()));
  assert(!("error" in before));
  const client = { binding: { hwnd: MAIN, pid: 99 },
    request: async (operation, args) => {
      calls.push(operation);
      if (operation === "window_inventory") {
        const windows = [
          { hwnd: MAIN, order: 0, pid: 99, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025", x: 0, y: 0, w: 1000, h: 600, minimized: false, hung: false },
          { hwnd: MANAGER, order: 1, pid: 99, class: "Qt692QWindow", title: "BelegManager", x: 100, y: 100, w: 800, h: 500, minimized: false, hung: false },
          ...(asking ? [{ hwnd: CONFIRM, order: 2, pid: 99, class: "Qt692QWindowIcon", title: confirmation.title, x: 100, y: 100, w: 500, h: 200, minimized: false, hung: false }] : []),
        ];
        return { durationMs: 1, result: { ok: true, windows, visibleWindowCount: windows.length, productWindowCount: windows.length, untitledWindows: [] } };
      }
      assert.equal(operation, "accessibility_snapshot");
      const dialog = args.toolTitle === confirmation.title;
      const tool = args.toolTitle === policy.title;
      assert(dialog || tool || args.allowedModalTitle === policy.title);
      // Optionally only the first manager read after the deletion is unobstructed.
      const obstructed = tool && deleted && !!options.obstructAfterDelete && ++readsAfterDelete > 1;
      const list = dialog ? dialogNodes() : tool ? nodes() : [{ i: 0, p: -1, d: 0, type: "Button", name: "Speichern",
        aid: "main.MainToolBar.tb_sichern", rid: "42.42.4.1", x: 0, y: 0, w: 50, h: 20, on: Boolean(options.dirtyDrift && deleted),
        val: null, ro: null, checked: null, selected: null, scroll: null }];
      return { durationMs: 2, result: { ok: true, controllerBound: true, scope: "qt-accessibility-content",
        hwnd: dialog ? CONFIRM : tool ? MANAGER : MAIN, windowRect: { x: 0, y: 0, w: 1000, h: 600 }, windowEnabled: true,
        modalBlocked: (asking && !dialog) || obstructed, ...(args.tableProof ? { tableProof: receiptGridFixture(list) } : {}),
        exactMatches: {}, nodes: list, stats: { n: list.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false,
          depthLimited: false, valErr: 0, scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } } };
    },
    requestAcknowledged: async (operation, args) => {
      assert.equal(operation, "accessibility_action");
      const dialog = args.toolTitle === confirmation.title;
      assert.equal(args.expectedRootHwnd, dialog ? CONFIRM : MANAGER, "Every action binds its exact window");
      const node = (dialog ? dialogNodes() : nodes()).find(candidate => candidate.rid === args.rid && candidate.aid === args.aid);
      assert(node, "Every action binds a freshly observed node");
      assert.equal(args.expectedName, node.name);
      calls.push(`${args.action}:${node.name}`);
      if (args.action === "activate-table-cell") { assert.equal(node.name, target.title + "*"); open = true; }
      else if (!dialog) {
        assert(node.aid.endsWith(".frame_toolbar.btn_delete"), "Only the toolbar command may be pressed");
        asking = !options.noConfirmation;
      } else if (node.name === confirmation.cancelButton) { asking = false; cancelled = true; deleted = !!options.cancelDeletes; }
      else {
        if (options.lostAcknowledgment) throw new QtNativeAcknowledgmentError("lost", "native-ack", { ok: true, id: 1, mutationAttempted: true });
        asking = false; deleted = true;
      }
      return { durationMs: 1, mutationAckMs: 0, receiptAcknowledged: true, result: { ok: true, mutationAttempted: true } };
    },
  };
  const row = before.rows.find(candidate => candidate.primaryText.startsWith(target.title));
  const args = { rowRid: row.rowRid, rowFingerprint: row.rowFingerprint, expectedListFingerprint: before.listFingerprint,
    expectedCountBefore: before.count, acknowledgeDelete: true, hwnd: MAIN, waitMs: 500 };
  return { calls, state: () => ({ deleted, cancelled, asking }),
    run: (overrides = {}, dependencies = { qtNativeClient: client }) =>
      tryQtNativeReceiptDelete({ ...args, ...overrides }, dependencies, 8000, undefined, profile) };
}

const actions = (calls) => calls.filter(call => call.includes(":"));

const success = fixture();
const result = await success.run();
assert.equal(result.ok, true, JSON.stringify(result));
assert.equal(result.verified, true);
assert.equal(result.countAfter, 1);
assert.equal(result.remainingRowsUnchanged, true);
assert.equal(result.dialogClosed, true);
assert.equal(result.physicalInputUsed, false);
assert.equal(result.foregroundLeaseUsed, false);
assert.equal(result.confirmationMethod, "qt-accessibility-press");
assert.deepEqual(actions(success.calls), [`activate-table-cell:${target.title}*`, "press:Löschen", `press:${confirmation.confirmButton}`]);

// Refusals before any action leave the manager untouched.
for (const [overrides, kind] of [
  [{ acknowledgeDelete: false }, "acknowledgement-required"],
  [{ expectedListFingerprint: "A".repeat(64) }, "stale"],
  [{ expectedCountBefore: 3 }, "stale"],
  [{ rowFingerprint: "B".repeat(64) }, "stale"],
  [{ rowRid: "" }, "bad-args"],
]) {
  const refused = fixture();
  const outcome = await refused.run(overrides);
  assert.equal(outcome.ok, false); assert.equal(outcome.kind, kind, JSON.stringify(outcome));
  assert.deepEqual(actions(refused.calls), [], kind);
}
// Without a native client the worker keeps the operation.
assert.equal(await fixture().run({}, {}), undefined);

// A foreign confirmation text is answered with the profiled cancel answer and nothing is deleted.
const foreign = fixture({ foreignText: "Soll die hinterlegte Belegdatei unwiderruflich gelöscht werden?" });
const foreignResult = await foreign.run();
assert.equal(foreignResult.ok, false); assert.equal(foreignResult.kind, "dialog-mismatch");
assert.equal(foreignResult.confirmationCancelled, true); assert.equal(foreignResult.outcomeUnknown, false);
assert.equal(foreignResult.listUnchangedAfterCancel, true); assert.equal(foreignResult.resultingState, "unchanged");
assert.equal(foreign.state().deleted, false); assert.equal(foreign.state().cancelled, true);
assert(!actions(foreign.calls).includes(`press:${confirmation.confirmButton}`));

// Only the reread list proves that the cancel answer of an unprofiled dialog deleted nothing.
const cancelDeleted = await fixture({ foreignText: "Unbekannte Rückfrage", cancelDeletes: true }).run();
assert.equal(cancelDeleted.confirmationCancelled, true); assert.equal(cancelDeleted.listUnchangedAfterCancel, false);
assert.equal(cancelDeleted.outcomeUnknown, true); assert.equal(cancelDeleted.resultingState, "unknown");
assert.equal(cancelDeleted.cleanupRequired, true);

// One verified read followed by obstructed reads never proves a stable deletion.
const obstructed = await fixture({ obstructAfterDelete: true }).run();
assert.equal(obstructed.ok, false); assert.equal(obstructed.verified, false); assert.equal(obstructed.outcomeUnknown, true);
assert.equal(obstructed.cleanupRequired, true);

// A renamed toolbar command is never pressed.
const renamed = fixture({ renamedDelete: "Entfernen" });
const renamedResult = await renamed.run();
assert.equal(renamedResult.ok, false); assert.equal(renamedResult.kind, "postcondition-failed");
assert(!actions(renamed.calls).some(call => call.startsWith("press:")));

// No confirmation appears: nothing is confirmed, the outcome is reported, not replayed.
const silent = fixture({ noConfirmation: true });
const silentResult = await silent.run();
assert.equal(silentResult.ok, false); assert.equal(silentResult.cleanupRequired, true);
assert.equal(silent.state().deleted, false);

// A lost acknowledgement of the confirmation makes the outcome unknown.
const lostRun = fixture({ lostAcknowledgment: true });
const lost = await lostRun.run();
assert.equal(lost.ok, false); assert.equal(lost.outcomeUnknown, true); assert.equal(lost.cleanupRequired, true);
assert(!actions(lostRun.calls).includes(`press:${confirmation.cancelButton}`), "An uncertain answer is never countermanded");

// Drift in other rows or the dirty state is never reported as verified.
for (const option of ["otherRowDrift", "dirtyDrift"]) {
  const drift = await fixture({ [option]: true }).run();
  assert.equal(drift.ok, false, option); assert.equal(drift.verified, false, option); assert.equal(drift.cleanupRequired, true, option);
}
console.log("qt-native-receipt-delete ok");
