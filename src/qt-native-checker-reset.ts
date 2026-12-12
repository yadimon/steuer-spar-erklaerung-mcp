import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import {
  CHECKER_TREE_SUFFIX, checkerResultComplete, checkerResults, containerDescendants, dirtyState, splitWindowScope,
} from "./qt-native-projections.js";

/**
 * Read-CheckerComplete can prove the reset is already satisfied. The bridge
 * has no bound collapse action for checker TreeItems. Leave expanded cards
 * and inconclusive lists to the existing reset path before any interaction.
 */
export async function tryQtNativeCheckerReset(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const started = performance.now();
  let read: PageRead | undefined;
  try {
    if (signal?.aborted || budget < 1) throw new QtNativeTransportError("Zeitbudget für den Prüfer abgelaufen.", "native-timeout");
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    if (args.hwnd !== undefined && args.hwnd !== client.binding.hwnd)
      throw new QtNativeTransportError("Das gebundene Hauptfenster stimmt nicht überein.", "stale-window");
    read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const { main } = await read.windows();
    if (main.hung) throw new QtNativeTransportError("Das Hauptfenster antwortet nicht.", "hung");
    const snapshot = await read.snapshot();
    read.budget();
    if (snapshot.root?.name !== main.title)
      throw new QtNativeTransportError("Das Fallfenster hat sich während der Prüfung geändert.", "stale-window");
    if (snapshot.activeModalHwnd) throw new QtNativeTransportError("Ein Dialog blockiert den Prüfer.", "dialog-open");
    const { own } = splitWindowScope(snapshot.nodes);
    const trees = own.filter(node => node.type === "Tree" && node.aid.endsWith(CHECKER_TREE_SUFFIX));
    if (trees.length > 1) throw new QtNativeTransportError("Der Prüferbaum ist nicht eindeutig.", "ambiguous");
    const tree = trees[0];
    if (!tree) throw new QtNativeTransportError("Der globale Steuerpruefer ist nicht offen.", "precondition-failed");
    const result = checkerResults(own);
    if (!tree.on || !tree.w || !tree.h || result.aufgeklappt.length
      || !checkerResultComplete(result, { nodes: own, stats: snapshot.stats })) return undefined;
    // A clipped or unnamed card can escape the worker's height/name test.
    const items = containerDescendants(own, CHECKER_TREE_SUFFIX, "TreeItem", "Tree");
    const left = Math.min(...items.map(item => item.x));
    if (items.some(item => !item.name.trim() || !item.w || !item.h || item.x > left + 6)) return undefined;
    const { fragenWarnungenAngekuendigt, tippsAngekuendigt, fragenWarnungen, tippsZusatzinfos, sonstige } = result;
    return {
      ok: true, backend: "qt", nativeDurationMs: read.nativeDurationMs, physicalInputUsed: false,
      geschlossen: [], anzahlGeschlossen: 0, konsistent: true,
      fragenWarnungenAngekuendigt, tippsAngekuendigt, fragenWarnungen, tippsZusatzinfos, sonstige,
      aufgeklappt: [], navigationSchritte: 0, fokusVerwendet: false, technischeFokusKarten: [],
      nichtGeschlossen: [], ohneOffeneKarten: true, ungespeichert: dirtyState(own),
      hinweis: "Prueferbaum ist wieder vollstaendig und ohne offene Detailkarten.",
    };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    return {
      ok: false, backend: "qt", nativeDurationMs: read?.nativeDurationMs ?? 0,
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Der native Prüferbaum konnte nicht sicher gelesen werden.",
      outcomeUnknown: known && error.outcomeUnknown, mutationAttempted: false, retryable: false,
    };
  }
}
