import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import { pageBindingFieldIds, resolvePageObjectDefinition, type ProductProfile } from "./product-profiles.js";
import { QtNativeTransportError, type QtNativeClient } from "./qt-native-client.js";
import { MIN_READ_RETRY_BUDGET_MS, readQtNativeSnapshot, type QtSnapshotNode } from "./qt-native-snapshot.js";
import { POSITION_OVERVIEW_HEADINGS, readPositionInventory } from "./position-inventory.js";

const byPosition = (a: QtSnapshotNode, b: QtSnapshotNode) => a.y - b.y || a.x - b.x;
// PowerShell's [int] conversion uses midpoint-to-even rounding, including negative coordinates.
function roundEven(value: number): number {
  const floor = Math.floor(value);
  return value - floor === 0.5 ? floor + (Math.abs(floor) % 2) : Math.round(value);
}
function contentBounds(nodes: QtSnapshotNode[], rect: { x: number; w: number }) {
  const nav = nodes.filter(node => node.type === "Tree" && node.w > 100).sort((a, b) => a.x - b.x)[0];
  let minX = nav ? nav.x + nav.w + 5 : roundEven(rect.x + rect.w * 0.28);
  const help = nodes.filter(node => ["eingabehilfe", "steuertipps"].includes(node.name.toLowerCase()) && node.x > minX)
    .sort((a, b) => a.x - b.x)[0];
  let maxX = help ? help.x - 10 : roundEven(rect.x + rect.w * 0.79);
  // Match the worker's exact container binding. Introduction text has no
  // Eingabehilfe/Steuertipps heading and may start left of the old fraction.
  const helpFrames = nodes.filter(node => node.aid.endsWith(".centralWidget.SearchSplitter.TopLevelHSplitter.LibraryFrameSSE"));
  if (helpFrames.length > 1) throw new QtNativeTransportError("The help column identity is ambiguous.", "native-incomplete");
  const helpFrame = helpFrames[0];
  if (helpFrame) {
    if (helpFrame.type !== "Group") {
      throw new QtNativeTransportError("The help column state is unavailable.", "native-incomplete");
    }
    // on is enabled state. Positive geometry bounds even a disabled pane;
    // zero geometry retains the existing closed-pane/owned-window behavior.
    if (helpFrame.w > 0 && helpFrame.h > 0) {
      // Use the same-tree client geometry as UIA, independent of the caller's
      // GetWindowRect DPI context or a guessed window-width fraction.
      const clientAid = helpFrame.aid.slice(0, -".SearchSplitter.TopLevelHSplitter.LibraryFrameSSE".length);
      const clients = nodes.filter(node => node.aid === clientAid);
      const client = clients[0];
      if (clients.length !== 1 || client?.type !== "Group" || client.w <= 0 || client.h <= 0) {
        throw new QtNativeTransportError("The help column client geometry is unavailable.", "native-incomplete");
      }
      if (!nav && helpFrame.x - 10 <= minX) minX = client.x;
      if (helpFrame.x - 10 <= minX || helpFrame.x + helpFrame.w > client.x + client.w + 1) {
        throw new QtNativeTransportError("The help column geometry contradicts the bound window.", "native-incomplete");
      }
      maxX = helpFrame.x - 10;
    }
  }
  return { minX, maxX, winX: rect.x, winW: rect.w, navErkannt: !!nav };
}
function heading(nodes: QtSnapshotNode[], profile?: ProductProfile, visibleOnly = false): string | null {
  const parsed = z.object({ headingContainerAutomationIdSuffix: z.string().min(1) }).safeParse(profile?.pageObjectsCatalog.windows.main);
  if (!parsed.success) throw new QtNativeTransportError("Page catalogue has no heading container selector.", "invalid-catalog");
  const containers = nodes.filter(node => node.aid.endsWith(parsed.data.headingContainerAutomationIdSuffix));
  if (containers.length !== 1) return null;
  const descendants = new Set([containers[0]!.i]);
  const texts: QtSnapshotNode[] = [];
  for (const node of nodes) {
    if (descendants.has(node.p)) {
      descendants.add(node.i);
      if (node.type === "Text" && (!visibleOnly || (node.w > 0 && node.h > 0))) texts.push(node);
    }
  }
  return texts.sort(byPosition)[0]?.name ?? null;
}

export { contentBounds as qtNativeContentBounds, heading as qtNativeHeading };

/** A known page uses its exact catalogue label, just as the worker does. */
export function qtNativeKnownHeading(nodes: QtSnapshotNode[], profile: ProductProfile, page: Record<string, unknown>): string | null {
  const relativeAid = typeof page.headingAutomationIdRelative === "string" ? page.headingAutomationIdRelative : "";
  if (!relativeAid) return heading(nodes, profile);
  const matches = nodes.filter(node => node.type === "Text" && node.on && node.w > 0 && node.h > 0
    && (node.aid === relativeAid || node.aid.endsWith(relativeAid)));
  return matches.length === 1 ? matches[0]!.name : null;
}

export function knownHeadingMatches(actual: string | null, page: Record<string, unknown>): boolean {
  if (!actual) return false;
  if (actual === page.heading) return true;
  if (page.headingNumberedTitle === true && /^[1-9][0-9]*\. \S.*$/u.test(actual)) return true;
  const prefix = typeof page.headingPrefix === "string" ? page.headingPrefix : "";
  if (prefix && actual.startsWith(prefix)) return true;
  const numberedLabel = typeof page.headingNumberedLabel === "string" ? page.headingNumberedLabel : "";
  if (!numberedLabel) return false;
  const match = /^(?<number>[1-9][0-9]*)\. (?<label>.+)$/u.exec(actual);
  if (!match?.groups?.label) return false;
  return match.groups.label === numberedLabel || match.groups.label.startsWith(numberedLabel + ": ");
}

function knownFieldValue(node: QtSnapshotNode, controlType: string): string | null {
  if (controlType === "CheckBox") {
    if (node.checked === true) return "True";
    if (node.checked === false) return "False";
    if (node.checked === "unbestimmt") return "Indeterminate";
  }
  return node.val;
}

const fail = (kind: string, error: string): WorkerResult => ({ ok: false, backend: "qt", kind, error });

function knownEpoch(
  hwnd: number,
  currentHeading: string | null,
  dirty: boolean | null,
  fields: Array<{ id: string; value: string | null; enabled: boolean; readOnly: boolean | null; x: number; y: number; w: number; h: number }>,
): string {
  // This property order mirrors Get-KnownPageState's epochBody exactly.
  return createHash("sha256").update(JSON.stringify({ hwnd, heading: currentHeading, dirty, fields }), "utf8")
    .digest("hex").toUpperCase();
}

/** Read a catalogued page state without starting a PowerShell worker. */
export async function executeQtNativeKnownPageState(
  client: QtNativeClient,
  args: Readonly<Record<string, unknown>>,
  timeoutMs: number,
  signal?: AbortSignal,
  profile?: ProductProfile,
  onSnapshot?: (data: Awaited<ReturnType<typeof readQtNativeSnapshot>>) => void,
): Promise<WorkerResult> {
  if (!profile || typeof args.pageId !== "string" || !args.pageId) {
    return fail("bad-args", "known_page_state requires pageId and a product profile.");
  }
  const resolved = resolvePageObjectDefinition(profile.pageObjectsCatalog, args.pageId);
  if (resolved.status !== "found") {
    return fail(resolved.status === "ambiguous" ? "ambiguous" : "not-found", "The requested page object is not unique.");
  }
  const result = await readQtNativeSnapshot(client, { hwnd: args.hwnd, maxNodes: 5000 }, timeoutMs, signal);
  if (!result.windowEnabled || result.modalBlocked) {
    return fail("window-obstructed", "The native window is disabled or blocked by a modal dialog.");
  }
  if (result.stats.truncated) return fail("native-incomplete", "The current native tree exceeds the page-state read bound.");
  onSnapshot?.(result);
  const page = resolved.page as Record<string, unknown>;
  const currentHeading = qtNativeKnownHeading(result.nodes, profile, page);
  const rawFields = page.fields && typeof page.fields === "object" && !Array.isArray(page.fields)
    ? page.fields as Record<string, unknown> : {};
  const fields: Array<Record<string, unknown>> = [];
  const exactBindingFields = new Set<string>();
  const epochFields: Array<{ id: string; value: string | null; enabled: boolean; readOnly: boolean | null; x: number; y: number; w: number; h: number }> = [];
  for (const [fieldId, rawDefinition] of Object.entries(rawFields)) {
    const definition = rawDefinition as Record<string, unknown>;
    const relativeAid = typeof definition.automationIdRelative === "string" ? definition.automationIdRelative : "";
    const suffix = typeof definition.automationIdSuffix === "string" ? definition.automationIdSuffix : "";
    const controlType = typeof definition.controlType === "string" ? definition.controlType : "";
    const exact = relativeAid ? result.nodes.filter(node => node.aid === relativeAid || node.aid.endsWith(relativeAid)) : [];
    // A shorter readback selector cannot establish page identity. Count all
    // exact-path matches before checking type, as native goto does.
    if (exact.length === 1 && exact[0]!.type === controlType) exactBindingFields.add(fieldId);
    const suffixMatches = suffix ? result.nodes.filter(node => node.aid.endsWith(suffix)) : [];
    const candidates = (exact.length ? exact : suffixMatches).filter(node => node.type === controlType);
    if (candidates.length > 1) return fail("ambiguous", `Known field '${fieldId}' is not uniquely bound in the native tree.`);
    const node = candidates[0];
    const value = node ? knownFieldValue(node, controlType) : null;
    const enabled = node?.on ?? false;
    const readOnly = node?.ro ?? null;
    const field = {
      fieldId,
      label: String(definition.label ?? ""),
      controlType,
      valueKind: String(definition.valueKind ?? ""),
      writeTool: typeof definition.writeTool === "string" ? definition.writeTool : null,
      automationIdSuffix: suffix,
      present: Boolean(node),
      value,
      enabled,
      readOnly,
      x: node?.x ?? -1,
      y: node?.y ?? -1,
      w: node?.w ?? 0,
      h: node?.h ?? 0,
    };
    fields.push(field);
    epochFields.push({ id: fieldId, value, enabled, readOnly, x: field.x, y: field.y, w: field.w, h: field.h });
  }
  const dirtyNode = result.nodes.find(node => node.type === "Button" && node.aid.endsWith(".MainToolBar.tb_sichern"));
  const dirty = dirtyNode?.on ?? null;
  const bindingIds = pageBindingFieldIds(page);
  return {
    ok: true,
    backend: "qt",
    pageId: args.pageId,
    expectedHeading: String(page.heading),
    onExpectedPage: knownHeadingMatches(currentHeading, page) && bindingIds !== null &&
      bindingIds.every(id => exactBindingFields.has(id)),
    heading: currentHeading,
    dirty,
    fields,
    epoch: knownEpoch(result.hwnd, currentHeading, dirty, epochFields),
    hwnd: result.hwnd,
    pid: client.binding.pid,
    foreground: result.foreground ?? false,
    dialogs: [],
    privateValuesPersisted: false,
    nativeDurationMs: result.nativeDurationMs,
  };
}

export async function executeQtNativeReadPage(
  client: QtNativeClient, args: Readonly<Record<string, unknown>>, timeoutMs: number, signal?: AbortSignal, profile?: ProductProfile,
): Promise<WorkerResult> {
  const result = await readQtNativeSnapshot(client, args, timeoutMs, signal);
  const bounds = contentBounds(result.nodes, result.windowRect);
  const minX = typeof args.minX === "number" ? args.minX : bounds.minX;
  const maxX = typeof args.maxX === "number" ? args.maxX : bounds.maxX;
  const lines = qtNativePageLines(result.nodes, minX, maxX);
  return { ok: true, backend: "qt", heading: heading(result.nodes, profile), bounds, lines, stats: result.stats,
    nativeDurationMs: result.nativeDurationMs };
}

/** Group cells into lines inside each viewport, before deduplicating across scroll positions. */
export function qtNativePageLines(nodes: readonly QtSnapshotNode[], minX: number, maxX: number) {
  const keep = new Set(["Text", "DataItem", "Edit", "CheckBox", "Header", "RadioButton", "Button", "Hyperlink", "ComboBox"]);
  const rows = nodes.filter(node => (node.name || node.val?.trim()) && node.x >= minX && node.x <= maxX && keep.has(node.type)).sort(byPosition);
  const lines: { y: number; cells: string[] }[] = [];
  let anchor: QtSnapshotNode | undefined;
  for (const node of rows) {
    const overlap = anchor ? Math.min(node.y + node.h, anchor.y + anchor.h) - Math.max(node.y, anchor.y) : 0;
    if (!anchor || (Math.abs(node.y - anchor.y) > 12 && overlap <= Math.max(1, Math.min(node.h, anchor.h)) / 2)) {
      anchor = node;
      lines.push({ y: node.y, cells: [] });
    }
    lines.at(-1)!.cells.push(node.val?.trim() ? (node.name ? `${node.name} = ${node.val}` : node.val) : node.name);
  }
  return lines;
}

/** Same transmission-name boundary as Test-Versand; this projection never offers a blocked action. */
function transmissionName(name: string): boolean {
  const normalized = name.toLowerCase().replaceAll("ä", "a").replaceAll("ö", "o").replaceAll("ü", "u").replaceAll("ß", "ss")
    .replace(/[^\p{L}\p{N}]/gu, "");
  return ["elster", "versend", "versand", "ubermittl", "ubermittel", "abschick", "nachreich", "abschliess", "datenubertrag", "transfer"]
    .some(stem => normalized.includes(stem)) || normalized.startsWith("senden");
}

export async function executeQtNativeSubpages(
  client: QtNativeClient, args: Readonly<Record<string, unknown>>, timeoutMs: number, signal?: AbortSignal,
): Promise<WorkerResult> {
  const result = await readQtNativeSnapshot(client, args, timeoutMs, signal);
  const bounds = contentBounds(result.nodes, result.windowRect);
  if (result.stats.truncated) throw new QtNativeTransportError("The subpage tree exceeds the native read bound.", "native-incomplete");
  const pageNodes = result.nodes.filter(node => node.aid.toLowerCase().includes(".redthreadcontent.") && node.x >= bounds.minX && node.x <= bounds.maxX);
  const texts = pageNodes.filter(node => node.type === "Text" && node.name), values = pageNodes.filter(node => node.type === "Edit");
  const buttons = pageNodes.filter(node => (node.type === "Button" && (node.name || node.aid.toLowerCase().endsWith(".button")))
    || (node.type === "Hyperlink" && node.name))
    .filter(node => !["zurück", "weiter"].includes(node.name.toLowerCase()))
    .sort((a, b) => a.y - b.y || Number(a.type !== "Hyperlink") - Number(b.type !== "Hyperlink") || a.x - b.x);
  const seen = new Set<string>();
  const subpages: Record<string, unknown>[] = [];
  for (const button of buttons) {
    if (transmissionName(button.name)) continue;
    const caption = texts.filter(node => node.p === button.p).sort((a, b) => a.x - b.x)[0]
      ?? texts.filter(node => Math.abs(node.y - button.y) <= 14 && node.x < button.x).sort((a, b) => b.x - a.x)[0];
    const value = values.filter(node => node.p === button.p).sort((a, b) => a.x - b.x)[0];
    const name = button.name || "Öffnen", key = `${name}|${caption?.name ?? ""}|${button.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    subpages.push({ schalter: name, fuehrt_zu: caption?.name ?? null, wert: value?.val ?? null, typ: button.type,
      aktiviert: button.on, aid: button.aid, rid: button.rid, y: button.y,
      werkzeug: button.type === "Button" ? "sse_click (rid)" : "sse_click_point (nicht versteckt)" });
  }
  return { ok: true, backend: "qt", anzahl: subpages.length, unterseiten: subpages, nativeDurationMs: result.nativeDurationMs,
    hinweis: "Hyperlinks sind bei doppelt exponierten Qt-Unterseiten der bevorzugte, PID-/Root-verifizierte Weg per sse_click_point. "
      + "Reine oder unbeschriftete Buttons per rid mit sse_click oeffnen. "
      + "Zurueck ueber sse_click name='Zurück'; es fuehrt zur zuvor angezeigten Seite, nicht zum Vorgaenger im Blaetterpfad." };
}

const POSITION_OVERVIEW_READS = 20;

/** Read the catalogue overview's visible position links without a worker. */
export async function executeQtNativePositions(
  client: QtNativeClient, args: Readonly<Record<string, unknown>>, timeoutMs: number, signal?: AbortSignal, profile?: ProductProfile,
): Promise<WorkerResult> {
  const action = args.aktion === undefined ? "list" : String(args.aktion);
  if (action !== "list") {
    if (action === "add" || action === "delete") {
      return fail("blocked", "Positionen anlegen oder loeschen bleibt ohne eigenen Seiten-, Feld-, Summen- und Dialogvertrag gesperrt.");
    }
    return fail("bad-args", `Unbekannte aktion '${action}' (erlaubt: list)`);
  }
  const started = performance.now();
  let boundHeading: string | null = null, nativeDurationMs = 0;
  let incomplete: WorkerResult | undefined;
  for (let attempt = 1; ; attempt++) {
    const remaining = Math.max(1, Math.floor(timeoutMs - (performance.now() - started)));
    if (incomplete && remaining < MIN_READ_RETRY_BUDGET_MS) return incomplete;
    const result = await readQtNativeSnapshot(client, { hwnd: args.hwnd, maxNodes: 4000 }, remaining, signal);
    nativeDurationMs += result.nativeDurationMs;
    if (!result.windowEnabled || result.modalBlocked)
      return fail("window-obstructed", "The native window is disabled or blocked by a modal dialog.");
    const currentHeading = heading(result.nodes, profile, true);
    if (attempt === 1) boundHeading = currentHeading;
    if (currentHeading !== boundHeading)
      return fail("position-inventory-incomplete", "Die Positionsuebersicht wechselte waehrend der Lesung.");
    const inventory = readPositionInventory(result.nodes, result.stats, currentHeading);
    if (inventory.ok) {
      const positionen = inventory.rows.map(row => row.name);
      return { ok: true, backend: "qt", positionen, anzahl: positionen.length,
        hinweis: positionen.length ? null : "Die vollstaendig gelesene Uebersicht enthaelt keine Positionen.", nativeDurationMs };
    }
    // Qt can expose the new heading before its queued overview body, which was seen to take
    // longer than two short pauses. Only reread that same page, for about half a second;
    // incomplete trees and navigation remain failures.
    incomplete = fail("position-inventory-incomplete", inventory.error);
    if (attempt === POSITION_OVERVIEW_READS || result.stats.truncated || !POSITION_OVERVIEW_HEADINGS.some(value => value === currentHeading)
      || timeoutMs - (performance.now() - started) < MIN_READ_RETRY_BUDGET_MS + 75) return incomplete;
    if (signal?.aborted) throw new QtNativeTransportError("Position inventory read cancelled.", "aborted");
    try { await delay(25, undefined, { signal }); }
    catch (error) {
      if (signal?.aborted) throw new QtNativeTransportError("Position inventory read cancelled.", "aborted");
      throw error;
    }
    if (timeoutMs - (performance.now() - started) < MIN_READ_RETRY_BUDGET_MS + 50) return incomplete;
  }
}
