const PASSIVE_PROFIT_NOTICE =
  /^Der Gewinn des Betriebs \u00BB[^\u00BB\u00AB\r\n]+\u00AB wurde aktualisiert\.$/u;

/**
 * Returns the passive answer shared by live tests.
 * Recovery and import dialogs intentionally remain unanswered here:
 * dismissing them can mutate state outside the disposable test copy.
 */
export function classifyPassiveStartupDialog(dialog) {
  const buttons = dialog?.buttons ?? [];
  const text = (dialog?.texts ?? []).join(" ");
  if (dialog?.title === "Gewinn aktualisiert!" &&
      PASSIVE_PROFIT_NOTICE.test(text) &&
      buttons.length === 1 && buttons[0]?.name === "OK") {
    return "OK";
  }
  return null;
}

/** Only the disposable Mega launch may decline an identified update offer. */
export function megaStartupButton(dialog, pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || dialog?.pid !== pid ||
      !Number.isSafeInteger(dialog.hwnd) || dialog.hwnd <= 0 || !/^[a-f0-9]{64}$/iu.test(dialog.fingerprint) ||
      dialog.recoveryPrompt !== false || dialog.requiresCaseBinding !== false) return null;
  if (dialog.updatePrompt === true) {
    const buttons = dialog.buttons;
    const blocked = dialog.unsupportedButtons;
    return dialog.kind === "qt-dialog" && dialog.title === "Online Update" &&
      Array.isArray(buttons) && buttons.length === 1 && buttons[0]?.name === "Abbrechen" && buttons[0].enabled === true &&
      Array.isArray(blocked) && blocked.length === 1 && blocked[0] === "Weiter" &&
      Array.isArray(dialog.texts) && dialog.texts.some(text => /Eine neue Programmversion ist verfügbar/u.test(text))
      ? "Abbrechen" : null;
  }
  return classifyPassiveStartupDialog(dialog);
}
