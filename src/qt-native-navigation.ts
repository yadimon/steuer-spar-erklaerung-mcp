import { z } from "zod";
import { QtNativeTransportError, type QtNativeReply } from "./qt-native-client.js";
import { transmissionName } from "./qt-native-projections.js";

const navigationMatch = z.object({
  ok: z.literal(true), controllerBound: z.literal(true), mutationAttempted: z.literal(false),
  pathProtocol: z.literal(1).optional(), selected: z.boolean().optional(),
  complete: z.boolean(), hits: z.number().int().nonnegative(), visited: z.number().int().min(0).max(4096),
  candidate: z.object({ treeId: z.number().int().positive().safe(), modelId: z.number().int().positive().safe(),
    path: z.array(z.object({ row: z.number().int().nonnegative(), label: z.string().min(1) })).min(1).max(24) }).nullable(),
});

// Only a complete lookup with zero hits can permit the ordinary search path.
// Explicit paths are never converted into label searches on older bridges.
export function navigationResult(result: QtNativeReply, name: string, navigationPath?: readonly string[]) {
  if (!result.ok || result.outcomeUnknown === true)
    throw new QtNativeTransportError(String(result.error ?? "The navigation lookup was not confirmed."),
      String(result.code ?? "native-read"), result.outcomeUnknown === true);
  const { candidate, complete, hits, visited, selected, pathProtocol } = navigationMatch.parse(result);
  if (navigationPath && (pathProtocol !== 1 || typeof selected !== "boolean"))
    throw new QtNativeTransportError("The bridge cannot verify an exact navigation path.", "native-contract");
  if (hits > visited || candidate && (candidate.path.length > visited || candidate.path.some(node => node.row >= visited)))
    throw new QtNativeTransportError("The navigation model returned inconsistent row counts.", "native-contract");
  if (candidate) {
    if (!complete || hits !== 1 || candidate.path.at(-1)?.label !== name)
      throw new QtNativeTransportError("The exact navigation path could not be verified.", "native-contract");
    if (candidate.path.some(node => transmissionName(node.label)))
      throw new QtNativeTransportError("A transmission branch may not be activated.", "blocked");
    if (navigationPath && (navigationPath.length !== candidate.path.length || candidate.path.some((node, i) => node.label !== navigationPath[i])))
      throw new QtNativeTransportError("The bound branch has changed.", "navigation-model-stale");
  } else {
    if (!complete) throw new QtNativeTransportError("The navigation model could not be read completely.", "native-incomplete");
    if (hits > 1) throw new QtNativeTransportError("The requested navigation target occurs more than once.", "ambiguous");
    if (hits !== 0) throw new QtNativeTransportError("The navigation target is hidden, disabled or not selectable.", "navigation-blocked");
    if (navigationPath) throw new QtNativeTransportError("The exact navigation path was not found.", "not-found");
  }
  return { candidate, selected };
}
