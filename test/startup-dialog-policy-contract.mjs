import assert from "node:assert/strict";
import { classifyPassiveStartupDialog, megaStartupButton } from "./startup-dialog-policy.mjs";

const dialog = (title, texts, buttons) => ({
  title,
  texts,
  buttons: buttons.map((name) => ({ name, enabled: true })),
});

const exactProfitNotice = dialog(
  "Gewinn aktualisiert!",
  ["Der Gewinn des Betriebs \u00BBMuster\u00AB wurde aktualisiert."],
  ["OK"],
);
assert.equal(classifyPassiveStartupDialog(exactProfitNotice), "OK");

for (const unsafe of [
  dialog("Steuerprogramm", ["Es wurde eine Wiederherstellungsdatei gefunden."], ["Ja", "Nein"]),
  dialog("Aktualisierung fehlgeschlagen!", ["Der importierte Steuerfall konnte nicht aktualisiert werden."], ["OK"]),
  dialog("Gewinn aktualisiert!", ["der Gewinn des Betriebs \u00BBMuster\u00AB wurde aktualisiert."], ["OK"]),
  dialog("Gewinn aktualisiert!", ["Der Gewinn des Betriebs Muster wurde aktualisiert."], ["OK"]),
  dialog("Gewinn aktualisiert!", ["Der Gewinn des Betriebs \u00BBMuster\u00AB wurde aktualisiert."], ["OK", "Details"]),
]) {
  assert.equal(classifyPassiveStartupDialog(unsafe), null, JSON.stringify(unsafe));
}

const offer = {
  ...dialog("Online Update", ["Eine neue Programmversion ist verfügbar!"], ["Abbrechen"]),
  pid: 7, hwnd: 42, fingerprint: "a".repeat(64), kind: "qt-dialog",
  recoveryPrompt: false, requiresCaseBinding: false, updatePrompt: true, unsupportedButtons: ["Weiter"],
};
assert.equal(classifyPassiveStartupDialog(offer), null);
assert.equal(megaStartupButton(offer, 7), "Abbrechen");
assert.equal(megaStartupButton(offer, 8), null);
for (const change of [
  { updatePrompt: false }, { fingerprint: null }, { recoveryPrompt: true }, { requiresCaseBinding: true },
  { kind: "native-dialog" }, { title: "Update" }, { texts: [] }, { unsupportedButtons: [] },
  { buttons: [{ name: "Abbrechen", enabled: false }] }, { buttons: [...offer.buttons, { name: "Weiter", enabled: true }] },
]) assert.equal(megaStartupButton({ ...offer, ...change }, 7), null);
process.stdout.write("Live startup policy: passive profit notice and Mega-only cancellation of a bound update offer passed.\n");
