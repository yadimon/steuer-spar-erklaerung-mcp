import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import type { ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import type { QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { PageRead, type PageSnapshot } from "./qt-native-extra-common.js";
import { isSystemOverlay, psEquals } from "./qt-native-projections.js";
import { readQtNativeSnapshot, type QtSnapshotNode } from "./qt-native-snapshot.js";

type Args = Readonly<Record<string, unknown>>;
const number = z.number().int().safe();
const rid = z.string().regex(/^42\.-?\d+(?:\.4\.-?\d+)?$/u).max(128);
const text = z.string().max(4096);
const identity = z.object({
  depth: number.nonnegative(), rid, aid: text.min(1).max(2048), type: text.min(1).max(64),
  processId: number.positive(), nativeWindowHandle: number,
}).strict();
const provider = z.object({
  title: text.min(1), order: z.array(rid).min(1).max(5000),
  control: z.object({
    name: text, localizedType: text, enabled: z.boolean(), offscreen: z.boolean(), keyboardFocusable: z.boolean(), hasKeyboardFocus: z.boolean(),
    rect: z.object({ x: number, y: number, w: number.positive(), h: number.positive() }).strict(),
    ancestors: z.array(identity).min(2).max(32), rawLeaf: z.literal(true).nullable(),
    patternIds: z.array(number).max(21), helpText: text, itemStatus: text, valueText: text.optional(), documentText: text.optional(),
  }).strict(),
}).strict();
// The Framework's GetSupportedPatterns uses this order and these names.
const patterns = new Map([
  [10000, "Invoke"], [10001, "Selection"], [10002, "Value"], [10003, "RangeValue"], [10004, "Scroll"],
  [10005, "ExpandCollapse"], [10006, "Grid"], [10007, "GridItem"], [10008, "MultipleView"], [10009, "Window"],
  [10010, "SelectionItem"], [10011, "Dock"], [10012, "Table"], [10013, "TableItem"], [10014, "Text"],
  [10015, "Toggle"], [10016, "Transform"], [10017, "ScrollItem"], [10021, "SynchronizedInput"],
  [10020, "VirtualizedItem"], [10019, "ItemContainer"],
]);
function proof(condition: unknown): asserts condition {
  if (!condition) throw new QtNativeTransportError("Qt und UI Automation bestätigen nicht dieselbe Elementbindung.", "native-contract");
}

function project(snapshot: PageSnapshot, node: QtSnapshotNode, pid: number, observed: z.infer<typeof provider>,
  includeRaw: boolean, includePatterns: boolean) {
  const { control: c, order } = observed;
  const { ancestors, patternIds, rect } = c;
  proof(observed.title === snapshot.root?.name && order.length === snapshot.nodes.length
    && snapshot.nodes.every((n, i) => order[i] === n.rid));
  proof(ancestors.length === node.d + 2 && c.enabled === node.on && c.name.replace(/[\r\n\t]/gu, " ").trim() === node.name
    && rect.x === node.x && rect.y === node.y && rect.w === node.w && rect.h === node.h
    && c.rawLeaf === (includeRaw ? true : null));
  let index = node.i;
  for (const [depth, ancestor] of ancestors.entries()) {
    proof(ancestor.processId === pid && ancestor.depth === depth);
    if (depth === ancestors.length - 1) {
      proof(index === -1 && ancestor.type === "Window" && ancestor.nativeWindowHandle === snapshot.hwnd
        && ancestor.rid === "42." + snapshot.hwnd && ancestor.aid === snapshot.root.aid);
    } else {
      const current = snapshot.nodes[index];
      proof(current && current.aid === ancestor.aid && current.type === ancestor.type && current.rid === ancestor.rid);
      index = current.p;
    }
  }
  const wanted = [...patterns.keys()].filter(id => patternIds.includes(id));
  proof((includePatterns || !patternIds.length) && wanted.length === patternIds.length && wanted.every((id, i) => patternIds[i] === id)
    && patternIds.includes(10002) === (c.valueText !== undefined) && patternIds.includes(10014) === (c.documentText !== undefined));
  const texts: Array<{ source: string; text: string }> = [];
  function add(source: string, value?: string) {
    const text = value?.trim();
    if (text && !texts.some(item => psEquals(item.text, text))) texts.push({ source, text });
  }
  add("Current.Name", c.name);
  add("Current.HelpText", c.helpText);
  add("Current.ItemStatus", c.itemStatus);
  add("ValuePattern.Value", c.valueText);
  add("TextPattern.DocumentRange", c.documentText);
  const textCandidates = texts.map(item => ({ ...item, source: "UIA." + item.source }));
  const uia = { ...ancestors[0]!, name: c.name, localizedType: c.localizedType, rect, offscreen: c.offscreen,
    keyboardFocusable: c.keyboardFocusable, hasKeyboardFocus: c.hasKeyboardFocus,
    patterns: patternIds.map(id => patterns.get(id)! + "PatternIdentifiers.Pattern"), texts,
    ownRootAncestry: { source: "uia-control-view-own-root", nodes: ancestors, bound: true, complete: true, stopReason: "exact-bound-main-window" } };
  return { ok: true, hwnd: snapshot.hwnd, node, uia, rawDescendants: [], rawTruncated: false, msaaOverlaps: [], textCandidates,
    fazit: texts.some(item => !psEquals(item.text, node.name))
      ? "Zusaetzlicher strukturierter Text gefunden; OCR ist fuer dieses Element moeglicherweise entbehrlich."
      : "Kein zusaetzlicher strukturierter Text gefunden; OCR bleibt fuer dieses Element erforderlich." };
}

async function observe(read: PageRead, args: Args) {
  if (args.hwnd !== undefined && args.hwnd !== read.client.binding.hwnd)
    throw new QtNativeTransportError("Das gebundene Hauptfenster stimmt nicht überein.", "stale-window");
  const { main, inventory } = await read.windows();
  if (main.hung) throw new QtNativeTransportError("Das Hauptfenster reagiert nicht.", "hung");
  const peers = [...inventory.windows.filter(window => window.hwnd !== main.hwnd), ...inventory.untitledWindows];
  if (main.hwnd > 0x7fffffff || inventory.visibleWindowCount !== peers.length + 1 || peers.some(window => !isSystemOverlay(window))) return;
  // Neither button role carries a value, selection or toggle in the worker.
  // A structural snapshot avoids requesting unrelated field contents.
  const snapshot = await readQtNativeSnapshot(read.client, { maxNodes: 5000, withValues: false }, read.budget(), read.signal);
  read.nativeDurationMs += snapshot.nativeDurationMs;
  if (snapshot.modalBlocked || !snapshot.windowEnabled || snapshot.activeModalHwnd)
    throw new QtNativeTransportError("Ein Dialog blockiert das gebundene Fenster.", "dialog-open");
  if (snapshot.stats.truncated || snapshot.nodes.length >= 5000 || !snapshot.root?.aid
    || snapshot.nodes.some(n => n.p === -1 && n.type === "TitleBar")) return;
  proof(snapshot.root.name === main.title && !!main.title && main.title.length < 4095);
  const node = snapshot.nodes.find(n => n.rid === args.rid);
  if (!node) throw new QtNativeTransportError("Keine aktuelle UIA-RuntimeId gefunden.", "not-found");
  if (!["Button", "MenuItem"].includes(node.type) || !node.aid || !node.w || !node.h) return;
  const includePatterns = args.includePatterns !== false, includeRaw = args.includeRaw !== false;
  const timeoutMs = Math.min(5000, read.budget() - 1500);
  if (timeoutMs < 500) return;
  const { result, durationMs } = await read.client.request("accessibility_probe", {
    expectedWindowTitle: main.title, expectedRootHwnd: main.hwnd, expectedPid: main.pid,
    targetRid: node.rid, includePatterns, includeRaw, timeoutMs,
  }, read.budget(), read.signal);
  read.nativeDurationMs += durationMs;
  read.budget();
  if (result.ok === false && result.code === "UNSUPPORTED_OPERATION" && result.controllerBound === true
    && result.mutationAttempted === false && result.outcomeUnknown !== true) return;
  if (!result.ok && result.code !== "probe-unsupported") throw new QtNativeTransportError(
    String(result.error ?? "Die UIA-Prüfung ist unvollständig."), String(result.code ?? "native-contract"));
  proof(result.controllerBound === true && result.mutationAttempted === false && result.outcomeUnknown !== true
    && result.accessibilityProbeProtocol === 1 && result.targetRid === node.rid && result.includePatterns === includePatterns
    && result.includeRaw === includeRaw && result.timeoutMs === timeoutMs && result.hwnd === main.hwnd && result.pid === main.pid);
  if (result.code === "probe-unsupported") {
    proof(result.ok === false && result.provider === undefined && typeof result.error === "string" && result.error.length);
    return;
  }
  proof(result.ok === true);
  return project(snapshot, node, main.pid, provider.parse(result.provider), includeRaw, includePatterns);
}

/** The worker retains MSAA, flexible selectors and non-leaf RawView trees. */
export async function tryQtNativeAccessibilityProbe(
  args: Args, dependencies: QtNativeExecutorDependencies, budget: number,
  signal: AbortSignal | undefined, profile: ProductProfile,
): Promise<WorkerResult | undefined> {
  if (!rid.safeParse(args.rid).success || args.aid || args.type || args.name || args.contains || args.includeMsaa) return;
  const started = performance.now();
  const meta = { backend: "qt", providerBackend: "win32-uia", mutationAttempted: false, physicalInputUsed: false };
  let read: PageRead | undefined;
  try {
    const client = dependencies.qtNativeClient ?? await dependencies.qtNativeClientFor!(args, budget, signal);
    read = new PageRead(client, profile, budget - (performance.now() - started), signal);
    const result = await observe(read, args);
    return result && { ...result, ...meta, nativeDurationMs: read.nativeDurationMs };
  } catch (error) {
    const known = error instanceof QtNativeTransportError;
    return { ok: false, ...meta, nativeDurationMs: read?.nativeDurationMs ?? 0, retryable: false,
      kind: signal?.aborted ? "aborted" : known ? error.kind : "native-contract",
      error: known ? error.message : "Die Windows-Zugänglichkeitsdaten konnten nicht bestätigt werden." };
  }
}
