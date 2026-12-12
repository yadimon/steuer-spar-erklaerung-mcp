import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { QtNativeTransportError, type QtNativeReply } from "./qt-native-client.js";
import { pageReader, type PageRead } from "./qt-native-extra-common.js";

const position = z.number().int().min(0).max(0x7fffffff);
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const treeRange = z.object({
  binding: digest, value: position, maximum: position, step: position, anchor: digest,
  visible: z.array(z.string().max(16384)).min(1).max(512),
}).strict();

function parseRange(result: QtNativeReply, moved: boolean) {
  if (!result.ok || result.outcomeUnknown === true) {
    throw new QtNativeTransportError(String(result.error ?? "The navigation range could not be verified."),
      String(result.code ?? "scroll-state-unknown"), result.outcomeUnknown === true);
  }
  const state = treeRange.parse(result.state);
  if (result.controllerBound !== true || result.mutationAttempted !== moved || (moved && result.physicalInputUsed !== false)
    || state.value > state.maximum || (state.maximum > 0 && !state.step)) {
    throw new QtNativeTransportError("The navigation scrollbar returned inconsistent evidence.", "native-contract");
  }
  return state;
}

async function scrollTree(read: PageRead, args: Readonly<Record<string, unknown>>, top: boolean) {
  const direction = top ? "oben" : args.direction ?? "down";
  const steps = args.steps ?? (top ? 40 : 8);
  if ((!top && direction !== "down" && direction !== "up")
    || typeof steps !== "number" || !Number.isInteger(steps) || steps < 1 || steps > 80) {
    throw new QtNativeTransportError("Invalid navigation direction or step count.", "bad-args");
  }
  const snapshot = await read.snapshot();
  const trees = snapshot.nodes.filter(node => node.type === "Tree" && node.aid.endsWith("NavWidgetSSE"));
  const tree = trees[0];
  if (!tree || trees.length !== 1) throw new QtNativeTransportError("A unique navigation tree is required.",
    tree ? "ambiguous" : "not-found");
  if (!tree.on || !tree.w || !tree.h || !snapshot.root?.name)
    throw new QtNativeTransportError("The bound navigation tree is unavailable.", "navigation-blocked");
  const binding = { expectedRootHwnd: snapshot.hwnd, expectedPid: read.client.binding.pid,
    title: snapshot.root.name, aid: tree.aid, rid: tree.rid };
  const current = async () => {
    const reply = await read.client.request("tree_scroll_state", binding, read.budget(), read.signal);
    read.nativeDurationMs += reply.durationMs;
    return parseRange(reply.result, false);
  };
  const before = await current();
  const target = top ? 0 : Math.max(0, Math.min(before.maximum,
    before.value + (direction === "up" ? -1 : 1) * before.step * steps));
  const moved = target !== before.value;
  // The binding includes the model, geometry, current index and selection,
  // even when scrolling takes the selected row out of view.
  const confirmed = moved
    ? parseRange(await read.change("tree_scroll", { ...binding, before, target }), true) : before;
  if (confirmed.binding !== before.binding || confirmed.maximum !== before.maximum || confirmed.step !== before.step
    || confirmed.value !== target || (moved && confirmed.anchor === before.anchor)) {
    throw new QtNativeTransportError("Navigation movement or selection could not be verified.", "postcondition-failed");
  }
  const after = await current();
  if (!isDeepStrictEqual(after, confirmed))
    throw new QtNativeTransportError("The navigation viewport changed during readback.", "interference");
  return { ok: true, gerollt: direction, schritte: steps, ersterKnoten: after.visible[0],
    ...(top ? {} : { letzterKnoten: after.visible.at(-1) }), sichtbareKnoten: after.visible.slice(0, top ? 15 : 30),
    bewegt: moved, physicalInputUsed: false };
}

export const executeQtNativeTreeTop = pageReader((read, args) => scrollTree(read, args, true));
export const executeQtNativeTreeScroll = pageReader((read, args) => scrollTree(read, args, false));
