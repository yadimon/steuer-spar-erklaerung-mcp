import { setTimeout as delay } from "node:timers/promises";
import { MenuSession } from "./qt-native-menu-session.js";
import { readQtValidation } from "./qt-native-validation.js";
import { pageReader, type PageRead } from "./qt-native-extra-common.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { qtNativeContentBounds, qtNativeHeading } from "./qt-native-pages.js";
import {
  CHECKER_TREE_SUFFIX, checkerResultComplete, checkerResults, containerDescendants, findContainerNode, psEquals,
  splitWindowScope, transmissionName,
} from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

export { executeQtNativeResultDetails } from "./qt-native-extra-result.js";
export { executeQtNativeReadFull, executeQtNativeScrollPage } from "./qt-native-extra-scroll.js";

/** Only immediate menu-bar children. Opening a menu or enumerating popups has a separate route. */
export const executeQtNativeMenu = pageReader(async (read, args) => {
  if (args.name || args.alle) throw new QtNativeTransportError("Die direkte Menüabfrage liest nur die Menüleiste.", "bad-args");
  const { main } = await read.windows();
  let menues: string[];
  // The menu-trigger handshake guarantees menu_state. Older bridges only
  // expose the bar as part of the full accessibility tree.
  if (read.client.extensionsAvailable?.menuTrigger) {
    const context = await verifyQtCaseBinding(read.client, args, read.budget(), read.signal, read.profile);
    read.nativeDurationMs += context.nativeDurationMs;
    if (context.title !== main.title) throw new QtNativeTransportError("Die Menüleiste gehört zu einem anderen Fenster.", "stale-window");
    const state = await new MenuSession(read, context.title, context.inputTick).observe();
    menues = [...state.menus].sort((a, b) => a.x - b.x).map(item => item.name);
  } else {
    const { nodes } = await read.snapshot();
    menues = splitWindowScope(nodes).own.filter(node => node.type === "MenuItem" && node.name
      && nodes[node.p]?.type === "MenuBar").sort((a, b) => a.x - b.x).map(node => node.name);
  }
  return { ok: true, menues, hinweis: "Mit name='Datei' oeffnen und die Eintraege lesen." };
});

const TITLE_SUFFIX = ".PrueferWidgetSSE.FrameTitle";

async function checkerBar(read: PageRead) {
  const { own } = splitWindowScope((await read.snapshot()).nodes);
  const trees = own.filter(node => node.type === "Tree" && node.aid.endsWith(CHECKER_TREE_SUFFIX));
  const titles = own.filter(node => node.type === "Group" && node.aid.endsWith(TITLE_SUFFIX));
  if (!own.length || trees.length > 1 || titles.length > 1) {
    throw new QtNativeTransportError("Die Ergebnisleiste des Prüfers ist nicht eindeutig lesbar.", "ambiguous");
  }
  return {
    tree: trees[0], title: titles[0], buttons: containerDescendants(own, TITLE_SUFFIX, "Button", "Group"),
    heading: qtNativeHeading(own, read.profile, true),
    dirty: findContainerNode(own, ".MainToolBar.tb_sichern", "Button")?.on ?? null,
  };
}

/** The checker has a different button one level above the title bar that must never be activated here. */
export const executeQtNativeCheckerClose = pageReader(async (read, args) => {
  const { main } = await read.windows();
  const before = await checkerBar(read);
  const { tree, title, heading: headingBefore, dirty: dirtyBefore } = before;
  if (!tree && !title) return {
    ok: true, closed: false, alreadyClosed: true, heading: headingBefore, ungespeichert: dirtyBefore,
    note: "Die Ergebnisleiste des globalen Steuerpruefers war bereits geschlossen.",
  };
  const button = before.buttons[0];
  if (!tree || !title || tree.aid !== title.aid.slice(0, -TITLE_SUFFIX.length) + "." + CHECKER_TREE_SUFFIX
    || before.buttons.length !== 1 || !button?.on || !button.w || !button.h || !button.aid.startsWith(title.aid + ".")
    || transmissionName(button.name)) {
    throw new QtNativeTransportError("Keine eindeutige Schließen-Schaltfläche in der Titelleiste des Prüfers.", "ambiguous");
  }
  if (!headingBefore || dirtyBefore === null) {
    throw new QtNativeTransportError("Seite oder Speicherstatus ist vor dem Schließen nicht belegt.", "precondition-failed");
  }
  const context = await verifyQtCaseBinding(read.client, args, read.budget(), read.signal, read.profile);
  read.nativeDurationMs += context.nativeDurationMs;
  if (main.title !== context.title || main.hung) throw new QtNativeTransportError("Das Fallfenster ist nicht stabil.", "stale-window");
  // expectedWindowTitle also enforces an exact name match for an unlabelled QAbstractButton on the GUI thread.
  const receipt = await read.change("accessibility_action", {
    expectedRootHwnd: main.hwnd, expectedPid: main.pid, expectedWindowTitle: context.title,
    expectedPage: headingBefore, expectedInputTick: read.client.binding.desktop ? null : context.inputTick,
    action: "press", rid: button.rid, aid: button.aid, expectedName: button.name,
  });
  if (receipt.action !== "press" || receipt.rid !== button.rid || receipt.aid !== button.aid || receipt.name !== button.name) {
    throw new QtNativeTransportError("Die Quittung bezeichnet einen anderen Schalter der Prüferleiste.", "native-contract");
  }
  // Honour an explicit wait. In the default case poll only the readback until Qt finishes closing the bar.
  const wait = typeof args.waitMs === "number" ? Math.max(300, Math.min(3000, args.waitMs)) : 0;
  const deadline = performance.now() + (wait || 900);
  let after: Awaited<ReturnType<typeof checkerBar>>;
  do {
    await delay(Math.min(wait || 50, read.budget()), undefined, { signal: read.signal });
    after = await checkerBar(read);
  } while (!wait && (after.tree || after.title) && after.heading === headingBefore && after.dirty === dirtyBefore
    && performance.now() < deadline);
  const { heading: headingAfter, dirty: dirtyAfter } = after;
  const end = await read.windows();
  if (after.tree || after.title || headingAfter !== headingBefore || dirtyAfter !== dirtyBefore
    || end.main.title !== context.title || end.main.hung) {
    return {
      ok: false, kind: "postcondition-failed", mutationStarted: true, outcomeUnknown: true, retryable: false, resultingState: "unknown",
      error: "Prueferleiste erreichte nicht den erwarteten geschlossenen, steuerneutralen Zustand; kein zweiter Klick.",
      closed: !after.tree, headingBefore, headingAfter, dirtyBefore, dirtyAfter, closeButtonRemaining: after.buttons.length,
    };
  }
  return {
    ok: true, closed: true, alreadyClosed: false, verified: true, headingBefore, headingAfter, dirtyBefore, dirtyAfter,
    note: "Nur die Ergebnisleiste des globalen Steuerpruefers wurde geschlossen; Seite und Dirty-State blieben invariant.",
  };
});

// The local page checker deliberately uses different length and heading filters from ui_state.
const EXCLUDED = ["Eingabehilfe", "Steuertipps", "Prüfer", "Mehr Details", "Zurzeit keine Hinweise zu diesem Dialog."];

/** One passive observation of the case window. Opening the global checker is a separate operation. */
export const executeQtNativeCheck = pageReader(async (read, args) => {
  if (args.validation === true) return readQtValidation(read, args);
  await read.windows();
  const snapshot = await read.snapshot();
  const nodes = splitWindowScope(snapshot.nodes).own;
  if (!nodes.length) throw new QtNativeTransportError("Der gebundene Seitenbaum ist leer.", "native-incomplete");
  const { minX, maxX } = qtNativeContentBounds(nodes, snapshot.windowRect);
  const items = nodes.filter(node => node.type === "TreeItem" && node.name);
  const prueferMeldungen = [...new Set(items.filter(node => node.x > maxX && node.name.length < 120
    && !EXCLUDED.some(name => psEquals(name, node.name))).map(node => node.name))];
  const baumFehler = [...new Set(items.filter(node => node.x < minX && /!\s*$/u.test(node.name)
    && !/PrueferWidgetSSE/iu.test(node.aid)).map(node => node.name))];
  const leerePflichtfelder = nodes.filter(node => node.type === "ComboBox" && node.x >= minX && node.x <= maxX && !node.val?.trim())
    .map(node => node.aid.split(".").at(-1)!);
  const bottom = snapshot.windowRect.y + snapshot.windowRect.h;
  const ergebnisAnzeige = nodes.filter(node => node.y > bottom - 200 && /^-?[\d.]+,\d{2}\s*€?$/u.test(node.name))
    .sort((a, b) => a.x - b.x).at(-1)?.name ?? null;
  const beanstandungsfrei = !prueferMeldungen.length && !baumFehler.length && !leerePflichtfelder.length;
  const checker = checkerResults(nodes);
  return {
    ok: true, beanstandungsfrei, seite: qtNativeHeading(nodes, read.profile),
    prueferMeldungen, baumFehler, leerePflichtfelder, ergebnisAnzeige,
    steuerpruefer: { ...checker, konsistent: checkerResultComplete(checker, { nodes, stats: snapshot.stats }) },
    urteil: beanstandungsfrei ? "Keine Beanstandung auf dieser Seite." : "Es liegen Beanstandungen vor.",
  };
});
