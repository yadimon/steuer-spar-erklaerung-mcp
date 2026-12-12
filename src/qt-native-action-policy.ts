/** Match Test-SSEDestructiveAction after normalizing visible labels and AutomationIds. */
export const comparableForm = (text: string) => text.replaceAll("…", "").replaceAll("...", "").replaceAll("&", "").toLowerCase()
  .replaceAll("ä", "a").replaceAll("ö", "o").replaceAll("ü", "u").replaceAll("ß", "ss").replace(/[^\p{L}\p{N}]/gu, "");

const destructiveStems = [
  "losch", "entfernen", "zurucksetz", "verwerf", "datenubernahm", "datenubernehm", "datenimport", "importier", "uberschreib", "ersetzen",
];

export function destructiveAction(text: string): boolean {
  const label = comparableForm(text);
  return destructiveStems.some(stem => label.includes(stem));
}
