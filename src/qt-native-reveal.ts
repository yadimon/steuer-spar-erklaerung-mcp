import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { QtNativeTransportError } from "./qt-native-client.js";
import { pageReader } from "./qt-native-extra-common.js";
import { navigationResult } from "./qt-native-navigation.js";
import { qtNativeHeading } from "./qt-native-pages.js";
import { transmissionName } from "./qt-native-projections.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

const viewport = z.object({
  visible: z.boolean(), selection: z.string().regex(/^[a-f0-9]{64}$/u),
  viewId: z.number().int().positive().safe(), selectionId: z.number().int().positive().safe(),
}).strict();

/** An explicit navigation path can only reveal that exact row. No generic
 * ScrollItem action, foreground lease, search, or selection is permitted. */
export const revealNavigation = pageReader(async (read, args) => {
  const path = args.navigationPath;
  if (!Array.isArray(path) || !path.length || (args.mode ?? "intoview") !== "intoview" || args.contains
    || args.vPercent !== undefined || args.hPercent !== undefined || args.name !== undefined && args.name !== path.at(-1))
    throw new QtNativeTransportError("navigationPath braucht den exakten Pfad ohne Prozentangaben.", "bad-args");
  if (path.some(transmissionName)) throw new QtNativeTransportError("Gesperrter Navigationszweig.", "blocked");
  const { client, signal, profile } = read;
  const { hwnd, pid, desktop } = client.binding;
  const context = await verifyQtCaseBinding(client, args, read.budget(), signal, profile);
  read.nativeDurationMs += context.nativeDurationMs;
  const snapshot = await read.snapshot();
  const trees = snapshot.nodes.filter(n => n.type === "Tree" && n.aid.endsWith("NavWidgetSSE"));
  const heading = qtNativeHeading(snapshot.nodes, profile, true);
  const tree = trees[0];
  if (!heading || !tree?.on || trees.length !== 1 || snapshot.root?.name !== context.title || snapshot.navigationModelProtocol !== 1)
    throw new QtNativeTransportError("Kein eindeutig gebundener Navigationsbaum.", "native-incomplete");
  const name = path.at(-1) as string;
  const request = { expectedRootHwnd: hwnd, expectedPid: pid, title: context.title, heading,
    aid: tree.aid, rid: tree.rid, name, navigationPath: path, inspectView: true, expectedInputTick: desktop ? null : context.inputTick };
  const lookup = async () => {
    const reply = await client.request("navigation_lookup", request, read.budget(), signal);
    read.nativeDurationMs += reply.durationMs;
    read.budget();
    const { candidate, selected } = navigationResult(reply.result, name, path);
    if (!candidate) throw new QtNativeTransportError("Knoten nicht gefunden.", "not-found");
    return { candidate, selected, view: viewport.parse(reply.result.view) };
  };
  const before = await lookup();
  const moved = !before.view.visible;
  if (moved) {
    const result = await read.change("navigation_reveal", { ...request, ...before });
    if (result.dispatch !== "qt-navigation-reveal" || result.physicalInputUsed !== false || result.outcomeUnknown === true)
      throw new QtNativeTransportError("Die Baumbewegung ist nicht bestätigt.", "native-contract", true);
    const after = await lookup();
    if (!isDeepStrictEqual(after, { ...before, view: { ...before.view, visible: true } }))
      throw new QtNativeTransportError("Ziel, Auswahl oder Sichtbarkeit nach dem Scrollen unbestätigt.", "postcondition-failed", true);
  }
  return { ok: true, mode: "intoview", scrolledTo: name, verified: true, mutationAttempted: moved, physicalInputUsed: false };
});
