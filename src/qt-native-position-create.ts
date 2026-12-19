import { win32 } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { WorkerResult } from "./api-contract.js";
import { readCaseFileSha256 } from "./case-file.js";
import { readPositionInventory } from "./position-inventory.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeAcknowledgmentError, QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { activateGuideLink } from "./qt-native-guide-link.js";
import { observe, requireProof } from "./qt-native-navigation-buttons.js";
import type { QtSnapshotNode } from "./qt-native-snapshot.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

const OVERVIEW = "Erlöse Lieferungen/Leistungen";
const NET = /^-?(?:\d{1,3}(?:\.\d{3})*|\d+),\d{2}$/u;
const ARGUMENTS = new Set(["hwnd", "expectedCasePath", "expectedCaseHash", "backupPath", "name", "expectedPositions"]);
const STEP_WAIT_MS = 3000, MIN_STEP_WAIT_MS = 250;
const ROLLBACK = { attempted: false, reason: "Teilstand bewusst neu lesen; keine blinde Wiederholung oder Loeschung einer Position." };
type Row = { name: string; net: string };
type State = Awaited<ReturnType<typeof observe>>;

function expectedRows(value: unknown): Row[] | undefined {
  if (!Array.isArray(value) || value.length > 50) return undefined;
  const rows = value.map(item => ({ name: (item as Row | null)?.name, net: (item as Row | null)?.net }));
  return rows.every(row => typeof row.name === "string" && !!row.name && typeof row.net === "string" && NET.test(row.net))
    && new Set(rows.map(row => row.name)).size === rows.length ? rows as Row[] : undefined;
}
const sameRows = (actual: readonly Row[], wanted: readonly Row[]) => actual.length === wanted.length
  && wanted.every(row => actual.filter(item => item.name === row.name && item.net === row.net).length === 1);

/** A new income position: one writable name, 19 percent, no amounts and no table values. */
function emptyPosition(state: State, taken: readonly string[], named?: string) {
  const fields = state.nodes.filter(node => node.type === "Edit" && node.aid.includes(".DialogUI.") && node.aid.endsWith(".Text")
    && node.ro === false);
  const rates = state.nodes.filter(node => node.type === "ComboBox" && node.aid.endsWith(".AuswahlUStSatz"));
  const sums = [".Tabelle.SummeErl.Wert", ".Tabelle.SummeUSt.Wert"].map(suffix =>
    state.nodes.filter(node => node.type === "Edit" && node.aid.endsWith(suffix)));
  const cells = state.nodes.filter(node => node.type === "DataItem" && node.aid.includes(".Tabelle."));
  const field = fields[0], heading = state.heading ?? "";
  return (heading === "Einnahmen" || heading.startsWith("Einnahmen:")) && fields.length === 1 && field && field.on && field.val !== null
    && rates.length === 1 && rates[0]!.val === "19" && sums.every(sum => sum.length === 1 && ["", "0", "0,00"].includes(String(sum[0]!.val)))
    && cells.every(cell => ["", "0", "0,00", "19"].includes(cell.name))
    && (named === undefined ? !taken.includes(String(field.val)) : field.val === named && heading === `Einnahmen: ${named}`)
    ? field : undefined;
}

/**
 * Creates one empty income position without mouse clicks: the guide's create
 * link, the name written into the bound edit, back to the overview, and the
 * new row opened once more as the proof. The worker's preconditions decide
 * before the first link; whatever they would refuse is left to the worker.
 * After the first link every outcome is final and nothing is repeated.
 */
export async function tryQtNativePositionCreate(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const { name, expectedCasePath: casePath, expectedCaseHash: caseHash, backupPath } = args;
  // The page compares link texts with whitespace collapsed; a name that such a comparison could confuse is the worker's.
  const expected = expectedRows(args.expectedPositions ?? []);
  if (profile.id !== "2025" || Object.keys(args).some(key => !ARGUMENTS.has(key)) || !Number.isSafeInteger(args.hwnd)
    || typeof name !== "string" || !name || name.length > 80 || name !== name.trim() || /[\r\n\t\u00bb\u00ab<>]/u.test(name)
    || typeof casePath !== "string" || typeof backupPath !== "string" || typeof caseHash !== "string" || !/^[a-f0-9]{64}$/iu.test(caseHash)
    || /\s{2,}|[^\S ]/u.test(name) || !expected || expected.some(row => row.name === name)
    || win32.resolve(backupPath).toLowerCase() === win32.resolve(casePath).toLowerCase()) return undefined;
  const started = performance.now();
  let page: PageRead | undefined, begun = false, untouched = false, beforePositions: Row[] = [], afterPositions: Row[] = [];
  try {
    const backupHash = await readCaseFileSha256(backupPath, profile, { timeoutMs: budget, ...(signal ? { signal } : {}) });
    if (backupHash !== caseHash.toUpperCase()) return undefined;
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    if (!client.extensionsAvailable?.webLink) return undefined;
    const read = page = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const identity = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
    read.nativeDurationMs += identity.nativeDurationMs;
    const { title } = identity;
    const look = () => observe(read, title);
    const first = await look();
    // Four page changes and their readbacks share the budget; too little of it is the worker's to judge.
    const stepWait = Math.min(STEP_WAIT_MS, Math.floor(read.budget() / 8));
    // Qt publishes a heading before the guide below it; each step waits for its complete page.
    const until = async <T>(accept: (state: State) => T | undefined, message: string) => {
      const deadline = performance.now() + stepWait;
      for (;;) {
        const state = await look();
        requireProof(state.peers === first.peers, "interference", "Fenster oder Dialoge haben sich während der Anlage geändert.");
        const accepted = accept(state);
        if (accepted !== undefined) return { state, accepted };
        requireProof(performance.now() < deadline, "postcondition-failed", message);
        await delay(30, undefined, { signal });
      }
    };
    const overview = (state: State) => {
      const inventory = readPositionInventory(state.nodes, state.stats, state.heading, [OVERVIEW]);
      return inventory.ok ? inventory : undefined;
    };
    const press = async (state: State, node: QtSnapshotNode, more: Record<string, unknown>) => read.change("accessibility_action", {
      expectedRootHwnd: client.binding.hwnd, expectedPid: client.binding.pid, expectedWindowTitle: title, expectedPage: state.heading,
      expectedInputTick: client.binding.desktop ? null : identity.inputTick, rid: node.rid, aid: node.aid, expectedName: node.name, ...more });
    const link = async (text: string) => {
      const outcome = await activateGuideLink(read, text, title, identity.inputTick);
      requireProof(outcome.clicked === true, "precondition-failed", `Der Link '${text}' ist auf der Seite nicht genau einmal sichtbar.`);
    };

    // The worker reads the same overview once; a guide that is still loading gets its bounded wait here.
    if (first.heading !== OVERVIEW || stepWait < MIN_STEP_WAIT_MS) return undefined;
    const start = await until(overview, "Die Positionsübersicht ist nicht vollständig lesbar.").catch(() => undefined);
    if (!start || !sameRows(start.accepted.rows, expected) || read.budget() < 4 * stepWait) return undefined;
    beforePositions = start.accepted.rows;

    begun = true;
    // A create link the page did not click proves that nothing was started.
    const created = await activateGuideLink(read, start.accepted.createCaption, title, identity.inputTick);
    untouched = created.clicked !== true;
    requireProof(!untouched, "precondition-failed", "Der Erfassungslink ist auf der Seite nicht genau einmal sichtbar; nichts angelegt.");
    const fresh = await until(state => emptyPosition(state, expected.map(row => row.name)),
      "Neue Einnahmenposition ist nicht eindeutig leer und mit 19 Prozent gebunden.");
    const written = await press(fresh.state, fresh.accepted, { action: "replace-edit-text", expectedValue: fresh.accepted.val, value: name });
    requireProof(written.rid === fresh.accepted.rid && written.action === "replace-edit-text" && written.value === name,
      "native-contract", "Quittung gehört nicht zum Namensfeld.");
    const named = await until(state => {
      const back = state.nodes.filter(node => node.type === "Button" && node.name === "Zurück" && node.on && node.w > 0 && node.h > 0);
      const fields = state.nodes.filter(node => node.rid === fresh.accepted.rid && node.val === name);
      return back.length === 1 && fields.length === 1 ? back[0] : undefined;
    }, "Die Bezeichnung der neuen Position wurde nicht übernommen.");
    await press(named.state, named.accepted, { action: "press" });
    const listed = await until(state => {
      const inventory = overview(state);
      return inventory && sameRows(inventory.rows, [...expected, { name, net: "0,00" }]) ? inventory : undefined;
    }, "Positionsname oder Nettosumme stimmt nach der Anlage nicht.");
    afterPositions = listed.accepted.rows;
    await link(`»${name}« bearbeiten`);
    const verified = await until(state => emptyPosition(state, [], name), "Bezeichnung der neuen Position stimmt nicht.");
    const end = await verifyQtCaseBinding(client, { hwnd: args.hwnd }, read.budget(), signal, profile);
    read.nativeDurationMs += end.nativeDurationMs;
    requireProof(end.title === title && (client.binding.desktop || end.inputTick === identity.inputTick), "interference",
      "Benutzereingabe oder Fenster haben sich während der Anlage geändert.");
    return { ok: true, backend: "qt", verified: true, mutationStarted: true, cleanupRequired: false, name, page: verified.state.heading,
      beforePositions, afterPositions, physicalInputUsed: false, nativeDurationMs: read.nativeDurationMs };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    // Only a link handed to the page, or a failure that cannot rule that out, may have started a position.
    const dispatched = begun && !untouched && (page?.actionStarted === true || !known || error.outcomeUnknown
      || (error instanceof QtNativeAcknowledgmentError && error.mutationResult.mutationAttempted === true));
    // Nothing was dispatched: the worker may still decide and report.
    if (!dispatched && !untouched && !signal?.aborted) return undefined;
    return { ok: false, backend: "qt", kind: signal?.aborted ? "aborted" : "position-create-incomplete",
      error: known ? error.message : "Die Positionsanlage konnte nativ nicht bestätigt werden.",
      verified: false, mutationStarted: dispatched, cleanupRequired: dispatched, name, beforePositions, afterPositions, rollback: ROLLBACK,
      physicalInputUsed: false, nativeDurationMs: page?.nativeDurationMs ?? 0 };
  }
}
