import { setTimeout as delay } from "node:timers/promises";
import { tryQtNativeAuxiliary } from "./qt-native-auxiliary.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { PageRead } from "./qt-native-extra-common.js";
import { currentWindow, openResultWindow, resultDetailsFromGrid, VALUE_TABLE_SUFFIX } from "./qt-native-extra-result.js";
import { dirtyState, textSha256, type QtProcessWindow, type ResultDetailRow } from "./qt-native-projections.js";

type Rows = readonly ResultDetailRow[];
export type ResultChange = { name: string; vorher: string | null; nachher: string | null };
export type TrackedStep = { complete: boolean; diff: ResultChange[]; rowsBefore: number; rowsAfter: number };

/** The worker reads a recomputation 500 ms after the commit and waits at most 8 s for a complete table. */
const SETTLE_MS = 500;
const READ_MS = 8000;

/** A freshly opened table must read the same twice; a known open table needs one complete read. */
async function readRows(read: PageRead, window: QtProcessWindow, stable: boolean): Promise<Rows | undefined> {
  const deadline = performance.now() + Math.min(read.budget(), READ_MS);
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

/** Compare-TrackedResultRows: the current value per observed name, in name order. */
export function diffResultRows(before: Rows, after: Rows): ResultChange[] {
  const current = (rows: Rows) => new Map(rows.filter(row => row.beobachteterWert).map(row => [row.beobachteterWert, row.aktuell]));
  const was = current(before), now = current(after);
  return [...new Set([...was.keys(), ...now.keys()])].sort((a, b) => a.localeCompare(b, "de"))
    .filter(name => was.get(name) !== now.get(name))
    .map(name => ({ name, vorher: was.get(name) ?? null, nachher: now.get(name) ?? null }));
}

/** One comparison window spans a field plan. Only a window opened here is closed again. */
export class ResultTracking {
  private constructor(private readonly read: PageRead, readonly window: QtProcessWindow, readonly opened: boolean,
    private rows: Rows) {}

  static async start(read: PageRead): Promise<ResultTracking> {
    let window = await currentWindow(read);
    const opened = !window;
    if (!window) {
      const main = await read.snapshot();
      if (dirtyState(main.nodes) === null) {
        throw new QtNativeTransportError("Speicherstatus ist vor dem Öffnen der Werte-Info nicht nachgewiesen.", "precondition-failed");
      }
      await openResultWindow(read, main);
      const deadline = performance.now() + Math.min(read.budget(), READ_MS);
      while (!(window = await currentWindow(read))) {
        if (performance.now() >= deadline) {
          throw new QtNativeTransportError("Die Werte-Info ist nach dem Öffnen nicht erschienen.", "postcondition-failed", true);
        }
        await delay(Math.min(50, read.budget()), undefined, { signal: read.signal });
      }
    }
    const rows = await readRows(read, window, opened);
    const tracking = new ResultTracking(read, window, opened, rows ?? []);
    // Opening the comparison is not a field change. A failed baseline leaves no window of ours behind.
    read.actionStarted = false;
    if (!rows) {
      const closed = await tracking.close();
      throw new QtNativeTransportError("Der Ergebnisstand vor der Änderung war nicht vollständig lesbar.", "precondition-failed", !closed);
    }
    return tracking;
  }

  /** Read once after a confirmed forward commit; the new rows become the next step's baseline. */
  async after(changed: boolean): Promise<TrackedStep> {
    const before = this.rows;
    if (!changed) return { complete: true, diff: [], rowsBefore: before.length, rowsAfter: before.length };
    await delay(SETTLE_MS, undefined, { signal: this.read.signal });
    const rows = await readRows(this.read, this.window, false);
    if (rows) this.rows = rows;
    return { complete: !!rows, diff: rows ? diffResultRows(before, rows) : [], rowsBefore: before.length, rowsAfter: rows?.length ?? 0 };
  }

  /** Like Close-TrackedResultWindow: true when nothing of ours remains open. Never throws. */
  async close(): Promise<boolean> {
    if (!this.opened) return true;
    try {
      const result = await tryQtNativeAuxiliary("window_close", { pid: this.window.pid, hwnd: this.window.hwnd,
        titleFingerprint: textSha256(this.window.title), waitMs: 2000 }, { qtNativeClient: this.read.client },
      this.read.budget(), this.read.signal, this.read.profile);
      return result?.ok === true && result.closed === true;
    } catch {
      return false;
    }
  }
}
