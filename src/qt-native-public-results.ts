import { setTimeout as delay } from "node:timers/promises";
import { tryQtNativeAuxiliary } from "./qt-native-auxiliary.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { PageRead } from "./qt-native-extra-common.js";
import { currentWindow, openResultWindow, resultDetailsFromGrid, VALUE_TABLE_SUFFIX } from "./qt-native-extra-result.js";
import { dirtyState, psEquals, textSha256, type QtProcessWindow, type ResultDetailRow } from "./qt-native-projections.js";

type Rows = readonly ResultDetailRow[];
export type ResultChange = { name: string; vorher: string | null; nachher: string | null };
export type TrackedStep = { complete: boolean; diff: ResultChange[]; rowsBefore: number; rowsAfter: number };

/** The worker reads a recomputation 500 ms after the commit and waits at most 8 s for a complete table. */
const SETTLE_MS = 500;
const READ_MS = 8000;
/** Every read leaves enough budget to close a window of our own again. */
const CLOSE_RESERVE_MS = 2500;

export type TrackingClose = { closed: boolean; outcomeUnknown: boolean };

/** A freshly opened table must read the same twice; a known open table needs one complete read. */
async function readRows(read: PageRead, window: QtProcessWindow, stable: boolean): Promise<Rows | undefined> {
  const deadline = performance.now() + Math.min(read.budget() - CLOSE_RESERVE_MS, READ_MS);
  let previous: string | null | undefined;
  for (;;) {
    const snapshot = await read.snapshot(window.title, VALUE_TABLE_SUFFIX);
    if (snapshot.hwnd !== window.hwnd) throw new QtNativeTransportError("Die Werte-Info hat das Fenster gewechselt.", "stale-window");
    const details = resultDetailsFromGrid(snapshot);
    if (details.vollstaendig && (!stable || details.fingerprint === previous)) return details.zeilen;
    previous = details.vollstaendig ? details.fingerprint : undefined;
    if (performance.now() >= deadline) return undefined;
    await delay(Math.min(details.vollstaendig ? 100 : 400, read.budget()), undefined, { signal: read.signal });
  }
}

/** ConvertTo-SSETableNumber: the exact decimal as canonical text, or null for anything else. */
function tableNumber(value: string | undefined): string | null {
  const text = (value ?? "").trim().replace(/\s/gu, "");
  let normalized: string;
  if (/^-?\d+$/u.test(text)) normalized = text;
  else if (/^-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$/u.test(text)) normalized = text.replaceAll(".", "").replace(",", ".");
  else if (/^-?\d+\.\d+$/u.test(text)) normalized = text.replace(/^-/u, "").split(".")[1]!.length === 3 ? text.replace(".", "") : text;
  else if (/^-?\d{1,3}(?:\.\d{3}){2,}$/u.test(text)) normalized = text.replaceAll(".", "");
  else return null;
  const negative = normalized.startsWith("-");
  const [whole, fraction = ""] = normalized.replace(/^-/u, "").split(".");
  const kept = fraction.replace(/0+$/u, "");
  const digits = whole!.replace(/^0+(?=\d)/u, "") + (kept ? "." + kept : "");
  return negative && /[1-9]/u.test(digits) ? "-" + digits : digits;
}

/** Test-SSEScalarEqual: equal after removing spaces and reading a comma as a point, or the same table number. */
function scalarEqual(left: string | undefined, right: string | undefined) {
  const scalar = (value: string | undefined) => (value ?? "").replace(/\s/gu, "").replaceAll(",", ".").trim();
  if (psEquals(scalar(left), scalar(right))) return true;
  const a = tableNumber(left), b = tableNumber(right);
  return a !== null && a === b;
}

/** Compare-TrackedResultRows: the current value per observed name, in name order. */
export function diffResultRows(before: Rows, after: Rows): ResultChange[] {
  const current = (rows: Rows) => new Map(rows.filter(row => row.beobachteterWert).map(row => [row.beobachteterWert, row.aktuell]));
  const was = current(before), now = current(after);
  return [...new Set([...was.keys(), ...now.keys()])].sort((a, b) => a.localeCompare(b, "de"))
    .filter(name => !scalarEqual(was.get(name), now.get(name)))
    .map(name => ({ name, vorher: was.get(name) ?? null, nachher: now.get(name) ?? null }));
}

/** One comparison window spans a field plan. Only a window opened here is closed again. */
export class ResultTracking {
  private constructor(private readonly read: PageRead, readonly window: QtProcessWindow, readonly opened: boolean,
    private rows: Rows) {}

  static async start(read: PageRead): Promise<ResultTracking> {
    const known = await currentWindow(read);
    if (known) {
      const rows = await readRows(read, known, false);
      if (!rows) throw new QtNativeTransportError("Der Ergebnisstand vor der Änderung war nicht vollständig lesbar.", "precondition-failed");
      return new ResultTracking(read, known, false, rows);
    }
    const main = await read.snapshot();
    if (dirtyState(main.nodes) === null) {
      throw new QtNativeTransportError("Speicherstatus ist vor dem Öffnen der Werte-Info nicht nachgewiesen.", "precondition-failed");
    }
    if (read.budget() <= CLOSE_RESERVE_MS + 500) throw new QtNativeTransportError("Zeitbudget für die Werte-Info fehlt.", "timeout");
    let window: QtProcessWindow | undefined;
    try {
      await openResultWindow(read, main);
      const deadline = performance.now() + Math.min(read.budget() - CLOSE_RESERVE_MS, READ_MS);
      while (!(window = await currentWindow(read))) {
        if (performance.now() >= deadline) {
          throw new QtNativeTransportError("Die Werte-Info ist nach dem Öffnen nicht erschienen.", "postcondition-failed", true);
        }
        await delay(Math.min(50, read.budget()), undefined, { signal: read.signal });
      }
      const rows = await readRows(read, window, true);
      if (!rows) throw new QtNativeTransportError("Der Ergebnisstand vor der Änderung war nicht vollständig lesbar.", "precondition-failed");
      // Opening the comparison is not a field change.
      read.actionStarted = false;
      return new ResultTracking(read, window, true, rows);
    } catch (error) {
      const known = error instanceof QtNativeTransportError;
      // Only a refusal before the press leaves nothing of ours open.
      if (!window && !read.actionStarted && known && !error.outcomeUnknown) throw error;
      // Otherwise the window may be open: it is closed again, or the outcome is reported unknown.
      const { closed } = window ? await new ResultTracking(read, window, true, []).close() : { closed: false };
      const kind = read.signal?.aborted ? "aborted" : known ? error.kind : "native-contract";
      const message = error instanceof Error ? error.message : "Die Werte-Info konnte nicht sicher geöffnet werden.";
      if (!closed) throw new QtNativeTransportError(message, kind, true);
      read.actionStarted = false;
      throw new QtNativeTransportError(message, kind);
    }
  }

  /** Read once after a confirmed forward commit; the new rows become the next step's baseline. */
  async after(committedAt: number | null): Promise<TrackedStep> {
    const before = this.rows;
    if (committedAt === null) return { complete: true, diff: [], rowsBefore: before.length, rowsAfter: before.length };
    // The application already recomputes while we verify the field and the surrounding page.
    const readyAt = committedAt + SETTLE_MS;
    for (let remaining = readyAt - performance.now(); remaining > 0; remaining = readyAt - performance.now()) {
      await delay(Math.ceil(remaining), undefined, { signal: this.read.signal });
    }
    const rows = await readRows(this.read, this.window, false);
    if (rows) this.rows = rows;
    return { complete: !!rows, diff: rows ? diffResultRows(before, rows) : [], rowsBefore: before.length, rowsAfter: rows?.length ?? 0 };
  }

  /**
   * Like Close-TrackedResultWindow: closed when nothing of ours remains open. A declined close
   * dispatched nothing; a failed or interrupted one may have left the window in any state.
   */
  async close(): Promise<TrackingClose> {
    if (!this.opened) return { closed: true, outcomeUnknown: false };
    let result;
    try {
      result = await tryQtNativeAuxiliary("window_close", { pid: this.window.pid, hwnd: this.window.hwnd,
        titleFingerprint: textSha256(this.window.title), waitMs: 2000 }, { qtNativeClient: this.read.client },
      this.read.budget(), this.read.signal, this.read.profile);
    } catch {
      return { closed: false, outcomeUnknown: true };
    }
    if (!result) return { closed: false, outcomeUnknown: false };
    return result.ok === true && result.closed === true ? { closed: true, outcomeUnknown: false }
      : { closed: false, outcomeUnknown: result.outcomeUnknown !== false || result.mutationStarted === true };
  }
}
