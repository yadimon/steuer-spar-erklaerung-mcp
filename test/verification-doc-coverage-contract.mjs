import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const coverage = JSON.parse(readFileSync(new URL("./operation-coverage.json", import.meta.url), "utf8"));
const verification = readFileSync(new URL("../docs/VERIFIKATION.md", import.meta.url), "utf8").replace(/\r\n/gu, "\n");
const operations = Object.entries(coverage.operations ?? {});
const live = operations.filter(([, value]) => value.live === "functional");
const missing = operations.filter(([, value]) => value.live !== "functional").map(([name]) => name).sort();
const isoliert = operations.filter(([, value]) => value.liveEvidence === "isoliert").map(([name]) => name).sort();

assert(operations.length > 0, "Operation-Coverage-Ledger ist leer");
assert.equal(live.length + missing.length, operations.length);
assert.deepEqual(isoliert, [
  "instances",
  "receipt_manager_action",
  "receipt_manager_bulk_upsert",
  "receipt_manager_classification_options",
  "receipt_manager_classify",
  "receipt_manager_delete",
  "receipt_manager_import",
  "receipt_manager_link",
  "receipt_manager_list",
  "receipt_manager_read",
  "vast_apply",
  "vast_dialog_read",
  "vast_mapping_options",
  "vast_mapping_select",
  "vast_row_details",
  "vast_row_set_expanded",
], "Der externe Live-Nachweis muss auf BelegManager, instances und VaSt begrenzt bleiben.");

const qtNativ = operations.filter(([, value]) => value.liveEvidence === "qt-nativ").map(([name]) => name).sort();
assert.deepEqual(qtNativ, ["case_changes", "case_checker", "case_content_versions", "case_explanations", "case_file_status", "case_file_version", "case_filter_details", "case_navigation_settings", "case_note_set", "case_outline", "case_page_activation", "case_page_notes", "case_page_status", "case_page_topics", "case_read"],
  "Der Qt-Nachweis muss auf die Operationen ohne Worker-Weg begrenzt bleiben.");
for (const name of qtNativ) {
  assert(verification.includes(`\`${name}\``), `VERIFIKATION.md nennt die Qt-only-Operation '${name}' nicht.`);
}
assert(verification.includes("npm run test:live-case-model"), "VERIFIKATION.md nennt die Qt-Reise des Fallmodells nicht.");

const liveClaim = verification.match(
  /Dort stehen (\d+) der (\d+)\s+Operationen/u,
);
assert(liveClaim, "VERIFIKATION.md nennt keinen aktuellen Live-Funktionsstand");
assert.deepEqual(
  liveClaim.slice(1).map(Number),
  [live.length, operations.length],
  "Aktueller Live-Funktionsstand widerspricht operation-coverage.json",
);

const missingClaim = verification.match(
  /Noch (\d+) der (\d+) Operationen sind nicht\s+live-funktional belegt/u,
);
assert(missingClaim, "VERIFIKATION.md nennt keine aktuelle Live-Restluecke");
assert.deepEqual(
  missingClaim.slice(1).map(Number),
  [missing.length, operations.length],
  "Dokumentierte Live-Restluecke widerspricht operation-coverage.json",
);

const missingMarker = "Positive funktionale Nachweise fehlen für";
assert.equal(verification.split(missingMarker).length, 2, "Die Liste fehlender Nachweise muss genau einmal vorkommen.");
const missingStart = verification.indexOf(missingMarker);
const missingEnd = verification.indexOf("\n\n", missingStart);
assert(missingStart >= 0 && missingEnd > missingStart, "Abschnitt mit fehlenden Live-Operationen ist nicht eindeutig");
const documentedMissing = [...verification.slice(missingStart, missingEnd).matchAll(/`([a-z][a-z0-9_]*)`/gu)]
  .map((match) => match[1])
  .sort();
assert.deepEqual(documentedMissing, missing,
  "Dokumentierte Namen der Live-Restluecke widersprechen operation-coverage.json");

process.stdout.write(
  `Verifikationsdoku: ${live.length}/${operations.length} live, davon ${isoliert.length} aus abgeschotteten Laeufen ` +
  `und ${qtNativ.length} aus der Qt-Reise, ` +
  `${missing.length} Restoperationen ledgergebunden.\n`,
);
