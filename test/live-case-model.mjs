/**
 * Fallmodell am echten Programm: Gliederung, Lesen ohne Hinspringen, eine
 * Seitennotiz, eine ungespeicherte Tabellenzeile, die Textsuche, die
 * Rueckgaengig-Liste und die Pruefhinweise.
 *
 * Die Reise haelt jede Aussage des Modells gegen einen unabhaengigen Leseweg:
 * die offene Seite, die sichtbare Tabelle, die Ueberschrift des Fensters und
 * das Prueferfenster des Programms.
 * Gelesen wird von einer anderen Seite aus; das Fenster muss dabei stehen
 * bleiben. Die Wegwerfkopie wird nie gespeichert und bleibt byteidentisch.
 *
 * Aufruf unter test/with-api.mjs mit der nativen Testlaufzeit:
 *   npm run test:live-case-model
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { callApiOperationEnvelope, readApiHealthz } from "../dist/api-client.js";
import { loadProductProfile } from "../dist/product-profiles.js";
import { formatCents, parseCents } from "./currency-cents.mjs";
import { profiledTablePage } from "./profiled-table-page.mjs";
import { pageStatus, verifyVisits } from "./live-case-page-status.mjs";
import { verifyExplanations, verifyWrittenExplanations } from "./live-case-explanations.mjs";
import { verifyCaseFileStatus } from "./live-case-file-status.mjs";
import { readContentVersions } from "./live-case-content-versions.mjs";
import { readCaseFileVersion } from "./live-case-file-version.mjs";
import { navigationSettings } from "./live-case-navigation-settings.mjs";
import { verifyActivation } from "./live-case-page-activation.mjs";
import { verifyFilterDetails } from "./live-case-filter-details.mjs";
import { verifyNoteRefusals, verifyPageNote } from "./live-case-page-notes.mjs";
import { verifyPageTopics } from "./live-case-page-topics.mjs";

assert(process.env.SSE_API_URL && process.env.SSE_TEST_CASE_DIR && process.env.SSE_TEST_NATIVE_PACKAGE,
  "Das Fallmodell braucht die isolierte Test-API und die native Testlaufzeit (SSE_TEST_NATIVE_PACKAGE).");
const profile = loadProductProfile(process.env.SSE_PROFILE_ID ?? "2025");
assert.equal(profile.status, "supported");
assert.equal(profile.operationAccess, "full");
const { heading: tableHeading, amountColumn, sumLabel, sumOccurrence } = profiledTablePage(profile.id);
const expectations = JSON.parse(readFileSync(join(profile.profileDir, "tests", "expectations.json"), "utf8"));
const sampleDirectory = process.env.SSE_MUSTER_DIR ?? join("C:\\Program Files\\Steuertipps\\SteuerSparErklaerung",
  profile.executable.installationFolderName, expectations.musterDirRelative);
const client = { baseUrl: process.env.SSE_API_URL };
client.expectedInstanceId = (await readApiHealthz(client)).instanceId;
let calls = 0;
async function invoke(operation, args, timeoutMs) {
  const result = (await callApiOperationEnvelope(operation, args, timeoutMs, client)).result;
  process.stdout.write(`${++calls}: ${operation}: ${result.ok ? "ok" : result.kind}\n`);
  return result;
}
async function call(operation, args = {}, timeoutMs = 120_000) {
  const result = await invoke(operation, args, timeoutMs);
  assert.equal(result.ok, true, `${operation}: ${JSON.stringify(result)}`);
  return result;
}
async function refused(operation, args, kind) {
  const result = await invoke(operation, args, 120_000);
  assert.deepEqual([result.ok, result.kind, result.outcomeUnknown], [false, kind, false], `${operation}: ${JSON.stringify(result)}`);
  return result;
}
const ADDED_AMOUNT = "0,17";
const textCells = row => row.filter(cell => typeof cell === "string");

async function withSample(mode, verify) {
  const definition = expectations.cases.find(entry => entry.mode === mode);
  assert(definition, "Dem Profil fehlt der Musterfall fuer " + mode + ".");
  const original = join(sampleDirectory, definition.file);
  assert(existsSync(original), "Der offizielle Musterfall fehlt.");
  const hash = path => createHash("sha256").update(readFileSync(path)).digest("hex");
  const originalHash = hash(original), suffix = extname(original), token = randomUUID();
  const sourceName = `case-model-source-${token}${suffix}`, caseName = `case-model-${token}${suffix}`;
  const caseRef = `cases:${caseName}`, casePath = join(process.env.SSE_TEST_CASE_DIR, caseName);
  copyFileSync(original, join(process.env.SSE_TEST_CASE_DIR, sourceName));

  let cleanup = async () => {};
  let primaryFailure;
  const finalFailures = [];
  try {
    assert.equal((await call("instances")).count, 0, "Die Reise startet nur ohne laufendes Programm.");
    const copied = await call("make_working_copy", { sourceRef: `cases:${sourceName}`, targetRef: caseRef, expectedSourceHash: originalHash });
    assert.equal(copied.verified, true);
    const launched = await call("launch", { caseRef, mode: definition.mode }, 300_000);
    assert.deepEqual([launched.ready, launched.blockedByDialog], [true, false]);
    const instance = { pid: launched.pid, hwnd: launched.instance.hwnd };
    cleanup = async () => assert.equal((await invoke("close", { ...instance, discardChanges: true, force: true }, 120_000)).ok, true);
    await verify(instance.hwnd, token);
    await call("close", { ...instance, discardChanges: true });
    cleanup = async () => {};
    assert.equal((await call("instances")).count, 0);
  } catch (error) {
    primaryFailure = error;
  } finally {
    try { await cleanup(); } catch (error) { finalFailures.push(error); }
    for (const path of [original, casePath]) {
      try { assert.equal(hash(path), originalHash, "Musterfall und Wegwerfkopie bleiben byteidentisch."); }
      catch (error) { finalFailures.push(error); }
    }
  }
  assert.deepEqual([primaryFailure, ...finalFailures].filter(Boolean).map(error => error.message), [],
    "Die Reise durch das Fallmodell ist gescheitert.");
}

await withSample("einur", async (hwnd, token) => {
  const startHeading = (await call("ui_state", { hwnd })).heading;
  await verifyCaseFileStatus(call, hwnd, false, startHeading);
  const versions = await readContentVersions(call, hwnd);
  const fileVersion = await readCaseFileVersion(call, hwnd);
  assert.equal(fileVersion[0], profile.taxYear, "Der Dateikopf des Musterfalls nennt das Profiljahr.");

  // The whole case at once: every page the program offers, in its own order.
  const outline = await call("case_outline", { hwnd });
  await verifyPageTopics(call, refused, hwnd, outline);
  assert.equal(outline.backend, "qt");
  assert.deepEqual([outline.count, outline.pages.length], [outline.total, outline.total]);
  assert(outline.total > 50, "Der Musterfall muss eine ganze Gliederung liefern.");
  assert.equal(new Set(outline.pages.map(page => page.path)).size, outline.total, "Jeder Seitenpfad ist eindeutig.");
  assert.deepEqual(outline.pages.map(page => page.navigationPath.at(-1)), outline.pages.map(page => page.caption));
  assert.equal(outline.pages.filter(page => page.path === outline.current).length, 1, "Die offene Seite steht in der Gliederung.");
  assert(outline.pages.some(page => page.gesperrt), "Uebermittlungsbereiche sind gekennzeichnet.");
  for (const kind of ["page", "list", "entry", "summary"]) {
    assert(outline.pages.some(page => page.kind === kind), `Die Gliederung enthaelt die Art '${kind}'.`);
  }
  // The counters of the program's own progress display come with the outline.
  const { summary } = outline;
  assert(summary.sections > 0, "Die Uebersicht zaehlt die Abschnitte des Falls.");
  assert(summary.visitedSections <= summary.sections, "Besucht sind hoechstens alle Abschnitte.");
  const filled = await call("case_outline", { hwnd, withData: true });
  assert.equal(filled.total, outline.total);
  assert(filled.count > 0 && filled.count < outline.total);
  assert.deepEqual(filled.pages.map(page => page.hasData), filled.pages.map(() => true));
  const list = outline.pages.find(page => page.kind === "list" && !page.gesperrt);
  const branch = await call("case_outline", { hwnd, under: list.path });
  // The tree itself says what belongs to the list: every caption chain that continues the list's own.
  const below = outline.pages.filter(page => page.navigationPath.length > list.navigationPath.length
    && list.navigationPath.every((caption, index) => page.navigationPath[index] === caption));
  assert(below.length > 0, "Die Liste hat Unterseiten.");
  assert.deepEqual(branch.pages.map(page => page.path), [list.path, ...below.map(page => page.path)]);

  // What the session holds besides the pages: nothing to undo yet, and the checker's messages with their targets.
  const untouched = await call("case_changes", { hwnd });
  assert.deepEqual([untouched.backend, untouched.canUndo, untouched.canRedo, untouched.count, untouched.redoCount, untouched.changes],
    ["qt", false, false, 0, 0, []]);
  const held = await call("case_checker", { hwnd });
  assert.deepEqual([held.backend, held.messages.length], ["qt", held.count]);
  assert(held.count > 0, "Der Musterfall traegt Pruefhinweise.");
  assert.equal(new Set(held.messages.map(message => message.id)).size, held.count, "Jeder Pruefhinweis hat eine eigene Kennung.");
  assert.deepEqual(held.messages.filter(message => !message.caption).map(message => message.id), [], "Jeder Pruefhinweis hat einen Titel.");
  const ofType = type => held.messages.filter(message => message.type === type).length;
  assert.deepEqual([summary.errors, summary.warnings, summary.infos], [ofType("error"), ofType("warning"), ofType("info")],
    "Die Uebersicht zaehlt die Pruefhinweise wie das Pruefermodell.");
  const aims = held.messages.flatMap(message => message.targets).filter(target => target.path);
  assert(aims.length > 0, "Mindestens ein Pruefhinweis nennt eine Seite des Falls.");
  assert.deepEqual(aims.map(target => target.navigationPath),
    aims.map(target => outline.pages.find(page => page.path === target.path).navigationPath), "Jedes Seitenziel steht in der Gliederung.");
  assert.deepEqual(aims.map(target => target.gesperrt === true),
    aims.map(target => outline.pages.find(page => page.path === target.path).gesperrt), "Ein Seitenziel ist gesperrt wie seine Seite.");

  // A second page to stand on: a top-level form whose heading is its tree name.
  const topLevel = outline.pages.filter(page => page.navigationPath.length === 1 && page.kind === "page" && page.content === "dialog"
    && !page.gesperrt && page.path !== outline.current).slice(0, 20);
  const candidates = await call("case_read", { hwnd, paths: topLevel.map(page => page.path) });
  assert.equal(candidates.backend, "qt");
  assert.deepEqual(candidates.pages.map(page => page.path), topLevel.map(page => page.path));
  const away = candidates.pages.find(page => page.caption === page.navigationPath[0] && page.fields.some(field => field.value));
  assert(away, "Der Musterfall braucht eine ausgefuellte Formularseite auf oberster Ebene.");
  // The program's own search finds a value where the model shows it, and nothing for a text no case contains.
  const known = away.fields.find(field => typeof field.value === "string" && /^\S[^\p{Cc}]{6,60}\S$/u.test(field.value));
  assert(known, "Die zweite Seite traegt einen laengeren Textwert.");
  const located = await call("case_outline", { hwnd, text: known.value });
  assert.deepEqual([located.backend, located.total, located.pages.length], ["qt", outline.total, located.count]);
  assert(located.pages.some(page => page.path === away.path), "Die Suche nennt die Seite, auf der der Wert steht.");
  assert(located.count < outline.total, "Die Suche grenzt die Gliederung ein.");
  assert.deepEqual(located.pages.map(page => page.gesperrt), located.pages.map(() => false), "Uebermittlungsbereiche bleiben der Suche verschlossen.");
  assert.deepEqual(located.pages, outline.pages.filter(page => located.pages.some(found => found.path === page.path)),
    "Treffer sind Seiten der Gliederung in deren Reihenfolge.");
  const absent = await call("case_outline", { hwnd, text: `kein-treffer-${token}` });
  assert.deepEqual([absent.total, absent.count, absent.pages], [outline.total, 0, []]);
  const afterReads = await call("ui_state", { hwnd });
  assert.deepEqual([afterReads.heading, afterReads.ungespeichert], [startHeading, false],
    "Lesen aus dem Modell blaettert nicht und veraendert den Fall nicht.");

  // A page note: the program's own note window takes it without keyboard or mouse; the model shows it at once.
  const NOTE = `Beleg nachreichen ${token.slice(0, 8)}\n\tzweite Zeile – „geprüft“ 12,50 €`;
  const elsewhere = topLevel.find(page => page.path !== away.path);
  await verifyPageNote(call, hwnd, away.path, outline.current, undefined);
  await verifyNoteRefusals(refused, hwnd, outline.pages.find(page => page.gesperrt), away.path);
  const explanations = await verifyExplanations(call, refused, hwnd, outline);
  assert.deepEqual([outline.pages.filter(page => page.note), summary.notes], [[], 0], "Der Musterfall traegt keine Notizen.");
  // A note belongs to the open page; other pages, transmission areas and unknown pages are refused untouched.
  await refused("case_note_set", { hwnd, casePath: away.path, text: NOTE }, "precondition-failed");
  await call("goto", { hwnd, casePath: away.path });
  await refused("case_note_set", { hwnd, casePath: elsewhere.path, text: NOTE }, "precondition-failed");
  await refused("case_note_set", { hwnd, casePath: outline.pages.find(page => page.gesperrt).path, text: NOTE }, "blocked");
  await refused("case_note_set", { hwnd, casePath: "/.tdlNoSuchPageInAnyCase", text: NOTE }, "not-found");
  assert.equal((await call("case_outline", { hwnd, withNote: true })).count, 0, "Eine Ablehnung hinterlaesst keine Notiz.");
  const noted = await call("case_note_set", { hwnd, casePath: away.path, text: NOTE });
  await verifyPageNote(call, hwnd, away.path, away.path, NOTE);
  assert.deepEqual([noted.backend, noted.path, noted.changed, noted.note, "previous" in noted, noted.physicalInputUsed],
    ["qt", away.path, true, NOTE, false, false]);
  const afterNote = await call("ui_state", { hwnd });
  await verifyCaseFileStatus(call, hwnd, true, away.caption);
  assert.deepEqual(await readCaseFileVersion(call, hwnd), fileVersion);
  assert.deepEqual(await readContentVersions(call, hwnd), versions, "Ein Seitenwechsel und eine Notiz lassen die Versionen unveraendert.");
  assert.deepEqual([afterNote.heading, afterNote.ungespeichert], [away.caption, true], "Die Notiz aendert den Fall, nicht die Seite.");
  const marked = await call("case_outline", { hwnd, withNote: true });
  assert.deepEqual([marked.total, marked.pages.map(page => [page.path, page.note]), marked.summary.notes], [outline.total, [[away.path, true]], 1]);
  assert.deepEqual((await call("case_outline", { hwnd })).pages.filter(page => page.note).map(page => page.path), [away.path]);
  const annotated = await call("case_read", { hwnd, paths: [away.path, elsewhere.path] });
  const explained = await call("case_explanations", { hwnd, paths: [away.path, elsewhere.path] });
  assert.deepEqual(explained.pages, [away, elsewhere].map(item => explanations.find(page => page.path === item.path)),
    "Eine persoenliche Notiz aendert keine Erlaeuterung.");
  assert.deepEqual(annotated.pages.map(page => page.note), [NOTE, undefined]);
  assert.deepEqual(annotated.pages[0].fields, away.fields, "Die Notiz aendert die Felder der Seite nicht.");
  // The same text again changes nothing; another text names the one it replaces.
  const repeated = await call("case_note_set", { hwnd, casePath: away.path, text: NOTE });
  assert.deepEqual([repeated.changed, repeated.note, "previous" in repeated], [false, NOTE, false]);
  const revised = await call("case_note_set", { hwnd, casePath: away.path, text: "Erledigt" });
  assert.deepEqual([revised.changed, revised.note, revised.previous], [true, "Erledigt", NOTE]);
  // From another page the note is still read, and it does not follow the window there.
  await call("goto", { hwnd, casePath: elsewhere.path });
  await verifyPageNote(call, hwnd, away.path, elsewhere.path, "Erledigt");
  assert.deepEqual((await call("case_read", { hwnd, paths: [away.path, elsewhere.path] })).pages.map(page => page.note), ["Erledigt", undefined]);
  // An empty text removes the note again.
  await call("goto", { hwnd, casePath: away.path });
  const cleared = await call("case_note_set", { hwnd, casePath: away.path, text: "" });
  await verifyPageNote(call, hwnd, away.path, away.path, undefined);
  assert.deepEqual([cleared.changed, "note" in cleared, cleared.previous], [true, false, "Erledigt"]);
  const bare = await call("case_outline", { hwnd, withNote: true });
  assert.deepEqual([bare.count, bare.pages, bare.summary.notes], [0, [], 0]);
  assert.equal("note" in (await call("case_read", { hwnd, paths: [away.path] })).pages[0], false);
  // Notes are no steps of the program's undo list.
  assert.equal((await call("case_changes", { hwnd })).count, 0);

  // The open table page: the model and the visible grid show the same rows.
  assert.equal((await call("goto", { hwnd, name: tableHeading, useSearch: true, maxSteps: 200 })).erreicht, true);
  const tablePath = (await call("case_outline", { hwnd })).current;
  const tableEntry = outline.pages.find(page => page.path === tablePath);
  assert.equal(tableEntry.caption, tableHeading);
  const grid = await call("table_read", { hwnd, sumLabel, sumOccurrence, noKeys: true });
  assert(grid.anzahl > 0, "Die profilierte Tabelle des Musterfalls enthaelt Zeilen.");
  const modelTable = async () => {
    const read = await call("case_read", { hwnd, paths: [tablePath] });
    assert.deepEqual([read.count, read.pages[0].path, read.pages[0].content], [1, tablePath, "dialog"]);
    const tables = read.pages[0].tables.filter(table => table.columns.some(column => column.caption === amountColumn));
    assert.equal(tables.length, 1, "Die Seite hat genau eine Tabelle mit der Betragsspalte.");
    return tables[0];
  };
  const openTable = await modelTable();
  assert.deepEqual(openTable.columns.map(column => column.caption), grid.kopf);
  // A text that will be typed into the table below is on no page yet.
  const ADDED_TEXT = `Suchprobe ${token.slice(0, 8)}`;
  const textColumn = grid.kopf.find(column => column !== amountColumn);
  assert(textColumn, "Die Tabelle hat neben dem Betrag eine weitere Spalte.");
  assert.equal((await call("case_outline", { hwnd, text: ADDED_TEXT })).count, 0);
  const gridText = grid.zeilen.map(row => row.map(String));
  const shownAsText = openTable.columns.map((_, index) => typeof openTable.rows[0].values[index] === "string");
  assert.deepEqual(openTable.rows.map(row => textCells(row.values)), gridText.map(row => row.filter((_, index) => shownAsText[index])));

  // From another page: the same rows without going there, and that page's own fields.
  const leave = async () => {
    const moved = await call("goto", { hwnd, name: away.caption, navigationPath: away.navigationPath });
    assert.deepEqual([moved.erreicht, moved.ueberschrift], [true, away.caption]);
  };
  await leave();
  const screen = JSON.stringify(await call("read_page", { hwnd }));
  const typed = away.fields.filter(field => typeof field.value === "string" && field.value && !field.value.includes("\n"));
  assert(typed.length >= 3, "Die zweite Seite traegt mehrere ausgefuellte Felder.");
  assert.deepEqual(typed.filter(field => !screen.includes(JSON.stringify(field.value).slice(1, -1))).map(field => field.label), [],
    "Jeder Feldwert des Modells steht auch auf der geoeffneten Seite.");
  const awayAgain = await call("case_read", { hwnd, paths: [away.path] });
  assert.deepEqual(awayAgain.pages[0].fields, away.fields, "Vor und nach dem Hinspringen liefert das Modell dieselben Felder.");
  assert.equal(awayAgain.current, away.path);
  assert.deepEqual(await modelTable(), openTable, "Die Tabelle wird gelesen, ohne dass ihre Seite offen ist.");
  assert.equal((await call("ui_state", { hwnd })).heading, away.caption, "Das Fenster bleibt auf der zweiten Seite stehen.");

  // An unsaved row is in the model at once, still without visiting the page.
  // The page is opened by its model path this time and takes the write like any other.
  const byPath = await call("goto", { hwnd, casePath: tablePath });
  assert.deepEqual([byPath.erreicht, byPath.ueberschrift, byPath.schritte, byPath.physicalInputUsed], [true, tableHeading, 1, false]);
  assert.equal((await call("case_outline", { hwnd, under: tablePath })).current, tablePath);
  const added = await call("table_add", {
    expectedPage: tableHeading, werte: grid.kopf.map(column => ({ [amountColumn]: ADDED_AMOUNT, [textColumn]: ADDED_TEXT })[column] ?? ""),
    sumLabel, sumOccurrence, expectedBefore: grid.summe,
    expectedAfter: formatCents(parseCents(grid.summe) + parseCents(ADDED_AMOUNT)), hwnd,
  });
  assert.equal(added.verified, true);
  await leave();
  const grown = await modelTable();
  assert.equal(grown.rows.length, openTable.rows.length + 1);
  assert.deepEqual(grown.rows.slice(0, -1), openTable.rows, "Die bestehenden Zeilen bleiben unveraendert.");
  assert.equal(grown.rows.at(-1).values[grown.columns.findIndex(column => column.caption === amountColumn)], ADDED_AMOUNT);
  // The search finds the unsaved text on exactly the page that holds it, without going there.
  assert.deepEqual((await call("case_outline", { hwnd, text: ADDED_TEXT })).pages.map(page => page.path), [tablePath]);
  // The note above already marked the case as changed; that the row was written is shown by the undo list below.
  assert.equal((await call("ui_state", { hwnd })).heading, away.caption);
  // The program's undo list names the new row: its page and the cell that was written.
  const logged = await call("case_changes", { hwnd });
  assert.deepEqual([logged.canUndo, logged.canRedo, logged.redoCount, logged.changes.length], [true, false, 0, logged.count]);
  assert(logged.count > 0, "Die neue Zeile steht in der Rueckgaengig-Liste.");
  assert.deepEqual(logged.changes.map(change => [change.path, change.navigationPath]),
    logged.changes.map(() => [tablePath, tableEntry.navigationPath]), "Jeder Schritt gehoert zur Tabellenseite.");
  assert.deepEqual(logged.changes.map(change => change.field.startsWith(grown.rows.at(-1).path + ".")), logged.changes.map(() => true),
    "Jeder Schritt nennt eine Zelle der neuen Zeile.");
  assert(logged.changes.some(change => change.description.includes(ADDED_AMOUNT)), "Ein Schritt nennt den eingegebenen Betrag.");
  assert.equal((await call("ui_state", { hwnd })).heading, away.caption, "Die Liste wird gelesen, ohne zu blaettern.");

  // Every page the case offers opens by its own path: lists, entries and summaries included.
  const beforeTour = await call("case_outline", { hwnd });
  const settings = await navigationSettings(call, hwnd);
  const offered = beforeTour.pages.filter(page => !page.gesperrt && page.content !== "none");
  assert(offered.length > 50, "Der Musterfall bietet viele freie Seiten.");
  const beforeVisits = await pageStatus(call, hwnd, offered, beforeTour.current);
  const shown = new Map();
  for (let index = 0; index < offered.length; index += 20) {
    const batch = await call("case_read", { hwnd, paths: offered.slice(index, index + 20).map(page => page.path) });
    // The heading the program shows: the page's own caption, else its name in the tree.
    batch.pages.forEach(page => shown.set(page.path, page.caption || page.navigationPath.at(-1)));
  }
  const visits = [];
  for (const page of offered) {
    const moved = await call("goto", { hwnd, casePath: page.path });
    visits.push([page.path, moved.erreicht, moved.ueberschrift, moved.schritte, moved.physicalInputUsed]);
  }
  assert.deepEqual(visits, offered.map((page, index) => [page.path, true, shown.get(page.path),
    Number(page.path !== [away.path, ...offered.map(entry => entry.path)][index]), false]));
  const toured = await call("case_outline", { hwnd, under: offered.at(-1).path });
  assert.deepEqual(await navigationSettings(call, hwnd), settings, "Die Rundreise aendert keine Navigationseinstellungen.");
  assert.equal(toured.current, offered.at(-1).path);
  await verifyVisits(call, refused, hwnd, offered, beforeVisits, toured, outline.pages.find(page => page.gesperrt));
  // The progress display counts the visit of every page.
  assert.deepEqual([toured.summary.sections, toured.summary.visitedSections >= summary.visitedSections,
    toured.summary.visitedSections <= summary.sections], [summary.sections, true, true]);
  for (const kind of ["list", "entry", "summary"]) {
    assert(offered.some(page => page.kind === kind), `Auch eine Seite der Art '${kind}' wurde geoeffnet.`);
  }
  // A path jump is an ordinary page change for the program: its history leads back.
  await call("goto", { hwnd, casePath: away.path });
  await call("goto", { hwnd, casePath: tablePath });
  const back = await call("goto", { hwnd, name: away.caption, direction: "Zurück", useSearch: false, maxSteps: 2 });
  assert.deepEqual([back.erreicht, back.ueberschrift], [true, away.caption]);
  assert.equal((await call("case_outline", { hwnd, under: away.path })).current, away.path);
  const again = await call("goto", { hwnd, casePath: away.path });
  assert.deepEqual([again.erreicht, again.schritte, again.weg], [true, 0, ["schon dort"]]);

  // What stays closed: transmission areas, and pages the case does not offer.
  const locked = outline.pages.find(page => page.gesperrt);
  await refused("goto", { hwnd, casePath: locked.path }, "blocked");
  await refused("goto", { hwnd, casePath: "/.tdlNoSuchPageInAnyCase" }, "not-found");
  assert.equal((await call("ui_state", { hwnd })).heading, away.caption, "Eine Ablehnung blaettert nicht.");
  await refused("case_read", { hwnd, paths: [locked.path] }, "blocked");
  await refused("case_read", { hwnd, paths: [tablePath, "/.tdlNoSuchPageInAnyCase"] }, "not-found");
  await refused("case_outline", { hwnd, under: "/.tdlNoSuchPageInAnyCase" }, "not-found");

  // The program's own checker window lists the messages the model holds.
  const before = await call("case_checker", { hwnd });
  const run = await call("checker_run", { hwnd }, 120_000);
  const listed = await call("checker_results", { hwnd });
  const titles = (...types) => before.messages.filter(message => types.includes(message.type)).map(message => message.caption).sort();
  const windowTitles = entries => entries.map(entry => entry.text).sort();
  assert.deepEqual([run.gesamt, listed.gesamt], [before.count, before.count]);
  assert.deepEqual([windowTitles(listed.fragenWarnungen), windowTitles(listed.tippsZusatzinfos), listed.sonstige],
    [titles("warning"), titles("info"), []]);
  assert.deepEqual((await call("case_checker", { hwnd })).messages.map(message => message.id), before.messages.map(message => message.id),
    "Der Prueflauf im Fenster aendert die Hinweise des Modells nicht.");
  await call("checker_close", { hwnd });
});

await withSample("normal", async hwnd => {
  const start = await call("ui_state", { hwnd });
  const settings = await navigationSettings(call, hwnd);
  const fileVersion = await readCaseFileVersion(call, hwnd);
  assert.equal(fileVersion[0], profile.taxYear, "Der Dateikopf des Musterfalls nennt das Profiljahr.");
  const outline = await call("case_outline", { hwnd });
  await verifyWrittenExplanations(call, refused, hwnd, outline);
  const items = await verifyActivation(call, refused, hwnd, outline);
  await verifyFilterDetails(call, refused, hwnd, outline, items);
  assert.deepEqual(await navigationSettings(call, hwnd), settings);
  assert.deepEqual(await readCaseFileVersion(call, hwnd), fileVersion);
  const end = await call("ui_state", { hwnd });
  assert.deepEqual([end.heading, end.ungespeichert], [start.heading, false]);
});

process.stdout.write("Fallmodell: Gliederung, Status, Versionen, Themen, Filter, Erlaeuterungen, Seitennotiz, ungespeicherte Zeile, Textsuche, Rueckgaengig-Liste, Pruefhinweise und " +
  `jede freie Seite ueber ihren Pfad bestanden (${calls} API-Aufrufe).\n`);
