import assert from "node:assert/strict";
import { tryQtNativeAuxiliary } from "../dist/qt-native-auxiliary.js";
import { readProcessWindowInventory, textSha256, TIPS_TITLE } from "../dist/qt-native-projections.js";

export async function exerciseQtAuxiliary(client, profile, fixture) {
  const call = (operation, args) => tryQtNativeAuxiliary(operation, args, { qtNativeClient: client }, 4000, undefined, profile);
  const tips = async () => (await readProcessWindowInventory(client, 3000)).windows.filter(w => w.title === TIPS_TITLE);
  await fixture.command("open-tips");
  const [target] = await tips();
  assert(target);
  const { hwnd, pid } = target;
  const args = { hwnd, pid, titleFingerprint: textSha256(TIPS_TITLE) };
  assert.equal(await call("window_close", { ...args, hwnd: client.binding.hwnd }), undefined);
  const close = await call("window_close", args);
  assert.equal(close?.verified, true, JSON.stringify({ close, target }));
  assert.equal(close.onlyTargetRemoved, true);
  assert.equal(close.windowId, "taxTips");
  assert.equal(close.hwnd, hwnd);
  assert.deepEqual(await tips(), []);
  await fixture.command("open-tips");
  const dismiss = await call("dismiss", { hwnd: client.binding.hwnd });
  assert.equal(dismiss?.geschlossen, 1, JSON.stringify(dismiss));
  assert.deepEqual(await tips(), []);
}
