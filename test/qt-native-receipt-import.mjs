import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { receiptGridFixture } from "./qt-native-receipt-grid-fixture.mjs";
import { QtNativeAcknowledgmentError } from "../dist/qt-native-client.js";
import { tryQtNativeReceiptImport } from "../dist/qt-native-receipt-import.js";
import { receiptList, receiptPolicySchema } from "../dist/qt-native-receipts.js";
import { loadProductProfile } from "../dist/product-profiles.js";

const profile = loadProductProfile("2025");
const catalog = profile.pageObjectsCatalog.windows.receiptManager;
const policy = receiptPolicySchema.parse(catalog);
const directory = mkdtempSync(join(tmpdir(), "qt-receipt-import-"));
const pdf = join(directory, "synthetic.pdf");
writeFileSync(pdf, "%PDF-1.4\nsynthetic receipt\n%%EOF\n");
const hash = createHash("sha256").update("%PDF-1.4\nsynthetic receipt\n%%EOF\n").digest("hex").toUpperCase();
const MAIN = 42, MANAGER = 84, DIALOG = 168;

function fixture(options = {}) {
  const calls = [];
  let draft = Boolean(options.draftBefore), selecting = false, dialog = Boolean(options.dialogBefore);
  let imported = false, cancelled = false, busy = options.busyAfterOpen ?? 0;
  const nodes = () => {
    const list = [];
    const add = (type, name, aid, extra = {}) => {
      const i = list.length;
      list.push({ i, p: i ? 0 : -1, d: i ? 1 : 0, type, name, aid, rid: `42.84.4.${i + 1}`, x: 10, y: 20 + i, w: 80, h: 20,
        on: true, val: null, ro: null, checked: null, selected: null, scroll: null, ...extra });
    };
    add("Group", "", "receipt", { w: 1000, h: 600 });
    add("Button", "Neuer Beleg", "receipt.btn_new");
    add("Button", "Mehrere Belege", "receipt.btn_newPopup");
    add("Button", "Home", "receipt.pushButton_home");
    add("Table", "", "receipt.tableWidget_mainTabel", { x: 0, y: 100, w: 900, h: 300 });
    add("Text", `MEINE BELEGE (${draft ? 2 : 1})`, "receipt.label_infoText1");
    add("Edit", "", "receipt.widget_mainWindowInfoBar.frame_container.lineEdit_suche", { val: "" });
    for (const [row, title] of [[0, "Existing receipt"], ...(draft ? [[1, "Neuer Beleg*"]] : [])]) {
      for (let column = 0; column < 9; column++) add("DataItem", column === 2 ? title : "", "receipt.tableWidget_mainTabel",
        { x: column * 80, y: 140 + row * 30 });
    }
    if (draft) {
      const area = "receipt.widget_detailPanel.panel_asset.DetailPagePreview.panel_asset.stackedWidget_assetPreview";
      add("Custom", "", area);
      if (selecting && !(imported && !options.previewNeverChanges)) {
        add("Text", "", area + ".page_selectAsset");
        add("Button", options.addFileName ?? "Datei auswählen", area + ".page_selectAsset.btn_addFile");
      } else {
        add("Group", "", area + ".page_preview");
        add("Image", "", area + ".page_preview.previewContainer");
      }
    }
    return list;
  };
  const before = receiptList(nodes(), policy, receiptGridFixture(nodes()));
  assert(!("error" in before));
  const client = { binding: { hwnd: MAIN, pid: 99 },
    request: async (operation, args) => {
      calls.push(operation);
      if (operation === "window_inventory") {
        const windows = [
          { hwnd: MAIN, order: 0, pid: 99, class: "Qt692QWindowIcon", title: "SteuerSparErklärung 2025", x: 0, y: 0, w: 1000, h: 600, minimized: false, hung: false },
          { hwnd: MANAGER, order: 1, pid: 99, class: "Qt692QWindow", title: "BelegManager", x: 100, y: 100, w: 800, h: 500, minimized: false, hung: false },
          ...(dialog ? [{ hwnd: DIALOG, order: 2, pid: 99, class: "#32770", title: "Öffnen", x: 100, y: 100, w: 600, h: 400, minimized: false, hung: false }] : []),
        ];
        return { durationMs: 1, result: { ok: true, windows, visibleWindowCount: windows.length, productWindowCount: windows.length, untitledWindows: [] } };
      }
      assert.equal(operation, "accessibility_snapshot");
      const tool = args.toolTitle === policy.title;
      if (tool && imported && busy > 0) {
        busy--;
        return { durationMs: 1, result: { ok: false, code: "GUI_PREPARATION_CANCELLED", mutationAttempted: false,
          outcomeUnknown: false, error: "GUI busy" } };
      }
      assert(tool || args.allowedModalTitle === policy.title, "Main-window reads must admit only the receipt manager as modal");
      const list = tool ? nodes() : [{ i: 0, p: -1, d: 0, type: "Button", name: "Speichern", aid: "main.MainToolBar.tb_sichern",
        rid: "42.42.4.1", x: 0, y: 0, w: 50, h: 20, on: Boolean(options.dirtyDrift && imported), val: null, ro: null, checked: null,
        selected: null, scroll: null }];
      return { durationMs: 2, result: { ok: true, controllerBound: true, scope: "qt-accessibility-content", hwnd: tool ? MANAGER : MAIN,
        windowRect: { x: 0, y: 0, w: 1000, h: 600 }, windowEnabled: true, modalBlocked: dialog,
        ...(args.tableProof ? { tableProof: receiptGridFixture(list) } : {}), exactMatches: {}, nodes: list,
        stats: { n: list.length, err: 0, cyc: 0, cycleRid: "", cycleName: "", truncated: false, depthLimited: false, valErr: 0,
          scrollErr: 0, source: "qt", fallbackReason: "", snapshotMs: 1 } } };
    },
    requestAcknowledged: async (operation, args) => {
      calls.push(operation + (args.cancel ? ":cancel" : args.aid ? ":" + args.aid.slice(args.aid.lastIndexOf(".") + 1) : ""));
      if (operation === "accessibility_action") {
        assert.equal(args.toolTitle, policy.title); assert.equal(args.action, "press");
        assert.equal(args.expectedRootHwnd, MANAGER, "Every press binds the exact manager window");
        if (args.aid.endsWith(".btn_new")) { draft = true; selecting = true; }
        else { assert(args.aid.endsWith(".btn_addFile")); assert.equal(args.expectedName, "Datei auswählen"); dialog = true; }
        return { durationMs: 1, mutationAckMs: 0, receiptAcknowledged: true, result: { ok: true, mutationAttempted: true } };
      }
      assert.equal(operation, "file_dialog_open");
      assert.deepEqual([args.expectedTitle, args.expectedOwnerTitle, args.expectedOwnerHwnd], ["Öffnen", "BelegManager", MANAGER]);
      if (args.cancel) { dialog = Boolean(options.cancelIgnored); cancelled = true;
        return { durationMs: 1, mutationAckMs: 0, receiptAcknowledged: true, result: { ok: true, mutationAttempted: true, cancelPosted: true } }; }
      assert.equal(args.path, pdf);
      if (options.dialogRefuses) return { durationMs: 1, mutationAckMs: 0, receiptAcknowledged: false,
        result: { ok: false, mutationAttempted: false, code: "dialog-unmapped", error: "No exact field" } };
      if (options.lostAcknowledgment) throw new QtNativeAcknowledgmentError("lost", "native-ack", { ok: true, id: 1, mutationAttempted: true });
      if (!options.dialogStaysOpen) { dialog = false; imported = true; }
      return { durationMs: 1, mutationAckMs: 0, receiptAcknowledged: true,
        result: { ok: true, mutationAttempted: true, dialogHwnd: DIALOG, pathShown: true, openPosted: true } };
    },
  };
  const args = { expectedPath: pdf, expectedHash: hash, expectedListFingerprint: before.listFingerprint,
    expectedCountBefore: before.count, acknowledgeImport: true, hwnd: MAIN, waitMs: 500 };
  return { calls, args, state: () => ({ cancelled }),
    run: (overrides = {}, dependencies = { qtNativeClient: client }) =>
      tryQtNativeReceiptImport({ ...args, ...overrides }, dependencies, 8000, undefined, profile) };
}

try {
  const success = fixture();
  const result = await success.run();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.verified, true);
  assert.equal(result.backend, "qt");
  assert.equal(result.physicalInputUsed, false);
  assert.equal(result.foregroundLeaseUsed, false);
  assert.equal(result.sourceHashStable, true);
  assert.equal(result.countAfter, 2);
  assert.equal(result.importedRow.primaryText, "Neuer Beleg*");
  assert.equal(result.previewChanged, true);
  assert.equal(result.dialogClosed, true);
  assert.equal(result.windowSetUnchanged, true);
  assert.equal(result.dirtyStateUnchanged, true);
  assert.deepEqual(success.calls.filter(call => call.includes(":") || call === "file_dialog_open"),
    ["accessibility_action:btn_new", "accessibility_action:btn_addFile", "file_dialog_open"]);

  // Every refusal before the first press leaves the UI untouched.
  for (const [overrides, kind] of [
    [{ expectedHash: "0".repeat(64) }, "precondition-failed"],
    [{ acknowledgeImport: false }, "acknowledgement-required"],
    [{ expectedListFingerprint: "A".repeat(64) }, "stale"],
    [{ expectedCountBefore: 2 }, "stale"],
    [{ expectedPath: join(directory, "missing.pdf") }, "not-found"],
  ]) {
    const refused = fixture();
    const outcome = await refused.run(overrides);
    assert.equal(outcome.ok, false); assert.equal(outcome.kind, kind, JSON.stringify(outcome));
    assert.equal(refused.calls.some(call => call.includes(":") || call.startsWith("file_dialog")), false, kind);
  }
  const text = join(directory, "not-a.pdf");
  writeFileSync(text, "plain text");
  const textHash = createHash("sha256").update("plain text").digest("hex").toUpperCase();
  assert.equal((await fixture().run({ expectedPath: text, expectedHash: textHash })).kind, "unsupported-format");

  // Without a native client the worker keeps the operation.
  assert.equal(await fixture().run({}, {}), undefined);

  // A refused dialog selection dismisses exactly that dialog and reports an unknown draft.
  const refusedDialog = fixture({ dialogRefuses: true });
  const refusal = await refusedDialog.run();
  assert.equal(refusal.ok, false); assert.equal(refusal.kind, "dialog-unmapped");
  assert.equal(refusal.cleanupRequired, true); assert.equal(refusal.outcomeUnknown, true);
  assert.equal(refusal.dialogCancelled, true); assert.equal(refusedDialog.state().cancelled, true);

  const lost = fixture({ lostAcknowledgment: true });
  const lostResult = await lost.run();
  assert.equal(lostResult.ok, false); assert.equal(lostResult.outcomeUnknown, true); assert.equal(lostResult.dialogCancelled, true);

  const open = fixture({ dialogStaysOpen: true });
  const openResult = await open.run();
  assert.equal(openResult.kind, "postcondition-failed"); assert.equal(openResult.dialogCancelled, true);

  for (const option of ["previewNeverChanges", "dirtyDrift"]) {
    const drift = await fixture({ [option]: true }).run();
    assert.equal(drift.ok, false, option); assert.equal(drift.verified, false, option);
    assert.equal(drift.kind, "postcondition-failed", option); assert.equal(drift.cleanupRequired, true, option);
  }
  // An existing draft or an open dialog refuses before any press.
  for (const option of ["draftBefore", "dialogBefore"]) {
    const blocked = fixture({ [option]: true });
    const outcome = await blocked.run();
    assert.equal(outcome.ok, false, option);
    assert.equal(outcome.kind, option === "draftBefore" ? "draft-exists" : "window-obstructed", option);
    assert.equal(blocked.calls.some(call => call.includes(":") || call.startsWith("file_dialog")), false, option);
  }

  // A GUI busy loading the preview cancels reads before dispatch; the import still verifies.
  const busy = await fixture({ busyAfterOpen: 4 }).run();
  assert.equal(busy.ok, true, JSON.stringify(busy)); assert.equal(busy.verified, true);

  // A posted Cancel that leaves the dialog open is never reported as cancelled.
  const ignored = await fixture({ dialogRefuses: true, cancelIgnored: true }).run();
  assert.equal(ignored.ok, false); assert.equal(ignored.dialogCancelled, false); assert.equal(ignored.cleanupRequired, true);

  const renamed = await fixture({ addFileName: "Anhängen" }).run();
  assert.equal(renamed.ok, false); assert.equal(renamed.kind, "postcondition-failed");
  assert.equal(renamed.attachClickBinding, undefined, "A renamed attach button must never be pressed");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
console.log("qt-native-receipt-import ok");
