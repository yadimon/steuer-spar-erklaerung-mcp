import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { revealNavigation } from "./qt-native-reveal.js";
import { PageRead } from "./qt-native-extra-common.js";
import { nativeWildcard } from "./qt-native-find.js";
import { isSystemOverlay } from "./qt-native-projections.js";
import { readQtNativeSnapshot, type QtSnapshotNode } from "./qt-native-snapshot.js";

const containers = ["Pane", "Custom", "Group", "Table", "List", "Tree", "Document"];
const rid = z.string().regex(/^42\.-?\d+(?:\.4\.-?\d+)?$/u);
const values = z.object({
  vScrollable: z.boolean(), hScrollable: z.boolean(),
  vPercent: z.union([z.literal(-1), z.number().min(0).max(100)]), vView: z.number().min(0).max(100),
}).strict();
const provider = z.object({
  title: z.string().min(1).max(4094),
  order: z.array(rid).min(1).max(4000),
  tested: z.array(z.object({
    rid, present: z.boolean(), type: z.string().optional(), name: z.string().optional(), aid: z.string().optional(),
    values: values.optional(),
  }).strict()).max(4000),
}).strict();
function requireBinding(ok: unknown): asserts ok {
  if (!ok) throw new QtNativeTransportError("Qt-Baum und Windows-Scrollmuster stimmen nicht eindeutig überein.", "native-contract");
}

function project(nodes: QtSnapshotNode[], target: QtSnapshotNode | undefined, probe: z.infer<typeof provider>) {
  requireBinding(nodes.length === probe.order.length && nodes.every((node, i) => node.rid === probe.order[i]));
  const expected = target ? [target] : nodes.filter(node => containers.includes(node.type));
  requireBinding(probe.tested.length === expected.length);
  const list = [];
  for (const [index, match] of probe.tested.entries()) {
    const node = expected[index]!;
    requireBinding(match.rid === node.rid && match.type === (target ? undefined : node.type)
      && !!match.values === (!target && match.present));
    if (target || match.present) {
      requireBinding(match.aid === node.aid && match.name?.replace(/[\r\n\t]/gu, " ").trim() === node.name);
    }
    if (!match.values) continue;
    const { type, name, aid, x, y, w, h, rid } = node;
    list.push({ node: { type, name, aid, x, y, w, h, rid }, ...match.values });
  }
  return list;
}

async function observe(read: PageRead, args: Readonly<Record<string, unknown>>): Promise<WorkerResult | undefined> {
  if (args.hwnd !== undefined && args.hwnd !== read.client.binding.hwnd)
    throw new QtNativeTransportError("Das gebundene Hauptfenster stimmt nicht überein.", "stale-window");
  const mode = args.mode ?? "intoview", item = mode === "intoview";
  const { main, inventory } = await read.windows();
  if (main.hung) throw new QtNativeTransportError("Das gebundene Hauptfenster antwortet nicht.", "hung");
  // The worker includes owned windows in its control tree. The direct Qt
  // snapshot contains only the main content, so never compare unequal scopes.
  const peers = [...inventory.windows.filter(window => window.hwnd !== main.hwnd), ...inventory.untitledWindows];
  if (inventory.visibleWindowCount !== peers.length + 1 || peers.some(window => !isSystemOverlay(window))) return;
  const name = typeof args.name === "string" ? args.name : "";
  const match = item && args.contains && name ? nativeWildcard("*" + name + "*") : undefined;
  const snapshot = await readQtNativeSnapshot(read.client,
    { maxNodes: 4000, withValues: false, ...(item && name && !match && { equalitySelectors: { name } }) }, read.budget(), read.signal);
  read.nativeDurationMs += snapshot.nativeDurationMs;
  if (snapshot.modalBlocked || !snapshot.windowEnabled || snapshot.activeModalHwnd)
    throw new QtNativeTransportError("Ein Dialog blockiert das gebundene Fenster.", "dialog-open");
  if (snapshot.stats.truncated || snapshot.nodes.length >= 4000 || !snapshot.nodes.length)
    throw new QtNativeTransportError("Der Scrollbereich ist nicht vollständig lesbar.", "native-incomplete");
  if (snapshot.nodes.some(node => node.p === -1 && node.type === "TitleBar")) return;
  requireBinding(snapshot.root?.name === main.title && main.title.length < 4095);
  const target = item ? snapshot.nodes.find(n => match ? match(n.name) : snapshot.exactMatches.name?.includes(n.i)) : undefined;
  if (item && !target) throw new QtNativeTransportError("name eines Elements noetig, das sichtbar werden soll.", "bad-args");
  const targetRid = target?.rid ?? "";
  const timeoutMs = Math.min(5000, read.budget() - 1500);
  if (timeoutMs < 500) return;
  const { result, durationMs } = await read.client.request("scroll_probe", {
    expectedWindowTitle: main.title, expectedRootHwnd: main.hwnd, expectedPid: main.pid, targetRid, timeoutMs,
  }, read.budget(), read.signal);
  read.nativeDurationMs += durationMs;
  read.budget();
  if (result.ok === false && result.code === "UNSUPPORTED_OPERATION" && result.controllerBound === true
    && result.mutationAttempted === false && result.outcomeUnknown !== true) return;
  if (!result.ok && result.code !== "scroll-unsupported") throw new QtNativeTransportError(String(result.error ?? "Scrollprüfung fehlgeschlagen."),
    String(result.code ?? "native-contract"), result.outcomeUnknown === true);
  requireBinding(result.controllerBound === true && result.mutationAttempted === false && result.scrollProbeProtocol === 1
    && result.pid === main.pid && result.hwnd === main.hwnd && result.targetRid === targetRid && result.timeoutMs === timeoutMs
    && result.outcomeUnknown !== true);
  if (result.code === "scroll-unsupported") {
    requireBinding(result.ok === false && result.provider === undefined && typeof result.error === "string" && result.error.length);
    return;
  }
  const observed = provider.parse(result.provider);
  requireBinding(observed.title === main.title);
  const scrollables = project(snapshot.nodes, target, observed);
  if (mode === "list") return { ok: true, count: scrollables.length, scrollables };
  // The external provider probe has no mutation authority. Only the normal
  // worker path can apply a supported UIA pattern, once, against a fresh tree.
  if (item ? observed.tested[0]!.present : scrollables.some(s => s.vScrollable)) return;
  return { ok: false, kind: "no-scroll-pattern", retryable: false, outcomeUnknown: false,
    error: item ? "Element bietet kein ScrollItemPattern." : "Kein scrollbarer Container gefunden." };
}

export async function tryQtNativeScroll(
  args: Readonly<Record<string, unknown>>, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  const started = performance.now();
  const meta = { backend: "qt", ...(args.navigationPath === undefined ? { patternBackend: "win32-uia" } : {}),
    mutationAttempted: false, physicalInputUsed: false };
  let read: PageRead | undefined;
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    if (args.navigationPath !== undefined)
      return await revealNavigation(client, args, budget - (performance.now() - started), signal, profile);
    read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const result = await observe(read, args);
    return result && { ...result, ...meta, nativeDurationMs: read.nativeDurationMs };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    return { ok: false, ...meta, nativeDurationMs: read?.nativeDurationMs ?? 0, retryable: false,
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Die Bindung für die Scrollaktion konnte nicht bestätigt werden." };
  }
}
