import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead } from "./qt-native-extra-common.js";
import { changeCard, checkerContext, checkerFailure, checkerPage, inspectCard, requireChecker } from "./qt-native-checker-session.js";

/**
 * A complete collapsed list is a pure read. For expanded cards, bind every
 * target before collapsing the lowest first. Recheck the list after each.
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
    let page = await checkerPage(read);
    const tree = page.tree;
    if (!tree) throw new QtNativeTransportError("Der globale Steuerpruefer ist nicht offen.", "precondition-failed");
    if (!tree.on || !tree.w || !tree.h || !page.complete) return;
    const closed: string[] = [];
    if (page.details.length) {
      if (!client.extensionsAvailable?.checkerCard) return;
      if (!page.heading || page.dirty === undefined || page.details.length > 40) return;
      const context = await checkerContext(read, args);
      const targets = [];
      for (const { name } of [...page.details].sort((a, b) => b.y - a.y)) {
        targets.push(await inspectCard(read, page, name, context, false));
      }
      for (const proof of targets) {
        page = await changeCard(read, page, proof);
        closed.push(proof.params.expectedName);
      }
      const end = await checkerContext(read, args);
      requireChecker(!page.details.length && JSON.stringify(end) === JSON.stringify(context),
        "interference", "Die Schließung aller Karten ohne weitere Eingabe ist nicht bestätigt.");
    }
    const { result } = page;
    const { fragenWarnungenAngekuendigt, tippsAngekuendigt, fragenWarnungen, tippsZusatzinfos, sonstige } = result;
    return {
      ok: true, backend: "qt", nativeDurationMs: read.nativeDurationMs, physicalInputUsed: false,
      geschlossen: closed, anzahlGeschlossen: closed.length, konsistent: true,
      fragenWarnungenAngekuendigt, tippsAngekuendigt, fragenWarnungen, tippsZusatzinfos, sonstige,
      aufgeklappt: [], navigationSchritte: 0, fokusVerwendet: false, technischeFokusKarten: [],
      nichtGeschlossen: [], ohneOffeneKarten: true, ungespeichert: page.dirty ?? null,
      hinweis: "Prueferbaum ist wieder vollstaendig und ohne offene Detailkarten.",
    };
  } catch (error) {
    const failure = checkerFailure(error, read, signal);
    if (!failure.outcomeUnknown && failure.kind === "checker-unsupported") return;
    return failure;
  }
}
