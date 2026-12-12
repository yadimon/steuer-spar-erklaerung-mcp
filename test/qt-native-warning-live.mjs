import assert from "node:assert/strict";
import { tryQtNativeWarning } from "../dist/qt-native-warning.js";
import { tryQtNativeDialogAnswer, tryQtNativeDialogList } from "../dist/qt-native-dialog-answer.js";
import { readProcessWindowInventory, textSha256 } from "../dist/qt-native-projections.js";
import { receiptLinkDialogFingerprint } from "../dist/qt-native-receipt-link-dialog.js";

/** Real modal, Windows UIA and OCR. Changing only painted pixels must leave
 * the structural decision intact while preventing the stale dismissal. */
export async function exerciseQtWarning(client, profile, fixture, uiaSnapshot) {
  const invoke = (handler, args) => handler(args, { qtNativeClient: client }, 10_000, undefined, profile);
  assert.equal(await fixture.command("open-warning"), "open-warning");
  try {
    const inventory = await readProcessWindowInventory(client, 3000);
    const warning = inventory.windows.find(w => w.title === "Die Prüfung hat ergeben ...");
    assert(warning, JSON.stringify(inventory));
    const { hwnd, pid } = warning;
    const list = await invoke(tryQtNativeDialogList, { pid });
    assert.equal(list?.ok, true, JSON.stringify({ list, inventory }));
    assert.equal(list.dialogs.length, 1);
    const [dialog] = list.dialogs;
    assert.equal(dialog.hwnd, hwnd);
    assert.equal(dialog.uiaReadOk, true);
    assert.equal(dialog.buttons.filter(b => b.name === "Jetzt ignorieren" && b.enabled).length, 1);
    const oracle = await uiaSnapshot(hwnd);
    assert.equal(dialog.fingerprint, receiptLinkDialogFingerprint(warning.title, oracle.nodes));
    const structural = await invoke(tryQtNativeWarning, { hwnd, ocr: false });
    assert.equal(structural?.fingerprint, dialog.fingerprint);
    assert.equal(structural.ocrVerwendet, false);
    assert(!JSON.stringify(dialog).includes("12345"), "Painted text must not come from UIA.");
    const before = await invoke(tryQtNativeWarning, { hwnd, includeImage: true });
    assert.equal(before?.ok, true, JSON.stringify(before?.error));
    assert.equal(before.fingerprint, dialog.fingerprint);
    assert.equal(before.bodyFingerprint, textSha256(before.text));
    assert.match(before.text, /12345/u);
    assert.match(before.bildBase64, /^iVBORw0KGgo/u);
    assert.equal(before.ocrOk, true);
    const args = { hwnd, button: "Jetzt ignorieren", fingerprint: before.fingerprint, bodyFingerprint: before.bodyFingerprint };
    // Change the real painted body between native OCR and dispatch. The DLL
    // must re-render and reject the stale image before claiming its permit.
    const changedAtDispatch = {
      binding: client.binding, request: client.request.bind(client),
      async requestAcknowledged(operation, ...rest) {
        assert.equal(operation, "warning_dismiss");
        assert.equal(await fixture.command("change-warning"), "change-warning");
        return client.requestAcknowledged(operation, ...rest);
      },
    };
    const refused = await tryQtNativeDialogAnswer(args, { qtNativeClient: changedAtDispatch }, 10_000, undefined, profile);
    assert.equal(refused?.kind, "body-fingerprint-mismatch", JSON.stringify(refused));
    assert.equal(refused.mutationAttempted, false);
    const stale = await invoke(tryQtNativeDialogAnswer, args);
    assert.equal(stale?.kind, "body-fingerprint-mismatch", JSON.stringify(stale));
    assert.equal(stale.mutationAttempted, false);
    assert.equal(await fixture.command("warning-answers"), "0");
    const current = await invoke(tryQtNativeWarning, { hwnd: client.binding.hwnd });
    assert.equal(current?.ok, true, JSON.stringify(current));
    assert.equal(current.bildBase64, null);
    assert.equal(current.fingerprint, before.fingerprint);
    assert.notEqual(current.bodyFingerprint, before.bodyFingerprint);
    assert.match(current.text, /98765/u);
    const result = await invoke(tryQtNativeDialogAnswer, { ...args, bodyFingerprint: current.bodyFingerprint });
    assert.equal(result?.verified, true, JSON.stringify(result));
    assert.equal(result.closed, true);
    assert.equal(result.ungespeichertVorher, false);
    assert.equal(result.ungespeichertNachher, false);
    assert.deepEqual(result.newDialogs, []);
    assert.equal(await fixture.command("warning-answers"), "1");
    assert(!(await readProcessWindowInventory(client, 3000)).windows.some(w => w.hwnd === hwnd));
  } finally {
    assert.equal(await fixture.command("remove-warning"), "remove-warning");
  }
}
