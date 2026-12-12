import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { QtNativeTransportError, type QtNativeReply } from "./qt-native-client.js";
import { pageReader, type PageRead, type PageSnapshot } from "./qt-native-extra-common.js";
import { qtNativeHeading, qtNativePageLines } from "./qt-native-pages.js";
import { splitWindowScope } from "./qt-native-projections.js";

const CONTENT = ".centralWidget.SearchSplitter.TopLevelHSplitter.RedThreadContent.ClientFrameSSE";
const AREA = CONTENT + ".DialogWidget.DialogScrollArea";
const coordinate = z.number().int().safe();
const length = coordinate.positive();
const rect = z.tuple([coordinate, coordinate, length, length]);
const rid = z.string().regex(/^42\.-?\d+(?:\.4\.-?\d+)?$/u);
const rangeSchema = z.object({
  rootAid: z.string().min(1).max(65536),
  contentRid: rid, areaRid: rid, viewRid: rid, bodyRid: rid, barRid: rid,
  content: rect, area: rect, view: rect, bar: z.tuple([coordinate, coordinate, coordinate.nonnegative(), coordinate.nonnegative()]),
  bodyX: coordinate, bodyY: coordinate, bodyHeight: length, bodyWidth: length,
  value: coordinate.nonnegative(), maximum: coordinate.nonnegative(),
}).strict();
type PageRange = z.infer<typeof rangeSchema>;

function parseState(result: QtNativeReply): PageRange {
  if (!result.ok) throw new QtNativeTransportError(String(result.error ?? "Page range read failed."),
    String(result.code ?? "scroll-state-unknown"), result.outcomeUnknown === true);
  const state = rangeSchema.parse(result.state);
  const { contentRid, areaRid, viewRid, bodyRid, barRid, maximum, value, bodyY, bodyHeight, view, bar } = state;
  if (result.controllerBound !== true || new Set([contentRid, areaRid, viewRid, bodyRid, barRid]).size !== 5
    || value > maximum || maximum !== Math.max(0, bodyHeight - view[3])
    || (maximum > 0 ? bodyY !== -value || !bar[2] || !bar[3] : bodyY < 0 || bodyY + bodyHeight > view[3])) {
    throw new QtNativeTransportError("The page range does not match the observed form.", "native-contract");
  }
  return state;
}

function identity(read: PageRead) {
  return { expectedRootHwnd: read.client.binding.hwnd, expectedPid: read.client.binding.pid };
}

async function current(read: PageRead) {
  const reply = await read.client.request("page_scroll_state", identity(read), read.budget(), read.signal);
  read.nativeDurationMs += reply.durationMs;
  return parseState(reply.result);
}

/** The bridge checks the entire previous state immediately before setValue and verifies synchronous movement. */
async function move(read: PageRead, before: PageRange, target: number) {
  if (before.value === target) return before;
  const after = parseState(await read.change("page_scroll", { ...identity(read), before, target }));
  if (!isDeepStrictEqual(after, { ...before, value: target, bodyY: 0 - target })) {
    throw new QtNativeTransportError("Die bestätigte Seitenbewegung entspricht nicht dem Ziel.", "postcondition-failed");
  }
  return after;
}

async function verify(read: PageRead, expected: PageRange) {
  if (!isDeepStrictEqual(await current(read), expected)) {
    throw new QtNativeTransportError("Seitenbereich, Position oder Geometrie haben sich geändert.", "incomplete");
  }
}

async function initial(read: PageRead) {
  if (!z.object({ contentAutomationId: z.literal(CONTENT) }).safeParse(read.profile.pageObjectsCatalog.windows.main).success) {
    throw new QtNativeTransportError("Das Profil hat keinen unterstützten Formularbereich.", "invalid-catalog");
  }
  await read.windows();
  const snapshot = await read.snapshot();
  const nodes = splitWindowScope(snapshot.nodes).own;
  const root = snapshot.root?.aid;
  if (!root) throw new QtNativeTransportError("Das gebundene Hauptfenster ist unbekannt.", "stale-window");
  if (nodes.some(node => node.aid === root + AREA)) {
    const range = await current(read);
    const { form } = boundForm(snapshot, range);
    return { range, heading: qtNativeHeading(form, read.profile) };
  }

  // The introduction page hosts a web document instead of a form. As in the
  // worker's non-ScrollPattern branch, report the exposed page lines only.
  // Neither the missing range nor a zero-size Document proves its HTML visible.
  const content = nodes.filter(node => node.aid === root + CONTENT);
  const guides = nodes.filter(node => node.aid === root + CONTENT + ".GuideViewer");
  const frame = content[0], guide = guides[0];
  if (content.length !== 1 || !frame?.on || !frame.w || !frame.h || guides.length !== 1 || !guide?.on
    || !guide.w || !guide.h || guide.p !== frame.i || guide.type !== "Group"
    || !nodes.some(node => node.p === guide.i && node.type === "Document")) {
    throw new QtNativeTransportError("Kein eindeutig gebundener Seitenbereich.", "scroll-state-unknown");
  }
  const form = descendants(nodes, frame.i);
  const heading = qtNativeHeading(form, read.profile);
  if (!heading) throw new QtNativeTransportError("Die Überschrift der Einführungsseite fehlt.", "incomplete");
  const lines = qtNativePageLines(form, frame.x, frame.x + frame.w);
  return { guide: { heading, lines } };
}

const position = (state: PageRange) => 100 * state.value / state.maximum;

export const executeQtNativeScrollPage = pageReader(async (read, args) => {
  const mode = args.mode ?? "info";
  const percent = args.vPercent ?? 100;
  const direction = args.direction ?? "down";
  if ((mode !== "info" && mode !== "percent" && mode !== "amount")
    || typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100
    || (direction !== "up" && direction !== "down")) {
    throw new QtNativeTransportError("Ungültige Rollposition oder Richtung.", "bad-args");
  }
  const { range: before, guide } = await initial(read);
  if (guide) {
    if (mode !== "info") throw new QtNativeTransportError("Die Einführung hat keinen nachgewiesenen Formular-Rollbereich.", "no-scroll-pattern");
    return { ok: true, scrollbar: false, hinweis: "Die Einführung zeigt ein eingebettetes Dokument ohne nachgewiesenen Formular-Rollbereich." };
  }
  if (!before.maximum) {
    return { ok: true, scrollbar: false, hinweis: "Der exakt gebundene Seiteninhalt passt in seinen Viewport." };
  }
  if (mode === "info") {
    return { ok: true, scrollbar: true, position: position(before), sichtbarerAnteil: 100 * before.view[3] / before.bodyHeight,
      bereich: "Inhaltsbereich" };
  }
  const target = mode === "percent" ? Math.round(before.maximum * percent / 100)
    : Math.max(0, Math.min(before.maximum, before.value + (direction === "up" ? -1 : 1) * before.view[3]));
  const after = await move(read, before, target);
  await verify(read, after);
  return { ok: true, scrollbar: true, vorher: position(before), nachher: position(after), bewegt: target !== before.value,
    bereich: "Inhaltsbereich", hinweis: "Seitenposition und Inhaltsbewegung frisch geprueft; Zielfelder vor Eingaben neu lesen." };
});

function descendants(nodes: PageSnapshot["nodes"], root: number) {
  const seen = new Set([root]);
  return nodes.filter(node => {
    if (!seen.has(node.p)) return false;
    seen.add(node.i);
    return true;
  });
}

function boundForm(snapshot: PageSnapshot, range: PageRange) {
  const nodes = splitWindowScope(snapshot.nodes).own;
  const match = (suffix: string, id: string) => {
    const matches = nodes.filter(node => node.aid === range.rootAid + suffix);
    const node = matches[0];
    if (matches.length !== 1 || !node?.on || !node.w || !node.h || node.rid !== id) {
      throw new QtNativeTransportError("Der gebundene Formularbereich ist nicht eindeutig lesbar.", "incomplete");
    }
    return node;
  };
  if (snapshot.root?.aid !== range.rootAid) throw new QtNativeTransportError("Das Hauptfenster hat gewechselt.", "stale-window");
  const content = match(CONTENT, range.contentRid);
  const area = match(AREA, range.areaRid);
  const view = match(AREA + ".qt_scrollarea_viewport", range.viewRid);
  const body = match(AREA + ".qt_scrollarea_viewport.DialogUI", range.bodyRid);
  const form = descendants(nodes, content.i);
  if (!form.includes(area) || view.p !== area.i || body.p !== view.i) {
    throw new QtNativeTransportError("Der Seitenbereich liegt außerhalb des gebundenen Formulars.", "incomplete");
  }
  return { form, view, body, minX: content.x, maxX: content.x + content.w };
}

/** All stages must belong to the same form. Never restore by guessing after identity or layout drift. */
export const executeQtNativeReadFull = pageReader(async read => {
  const start = await initial(read);
  if (start.guide) {
    const zeilen = [...new Set(start.guide.lines.map(line => line.cells.join("  ::  ")).filter(text => text.trim()))];
    return { ok: true, ueberschrift: start.guide.heading, gerollt: false, stufen: 0, anzahl: zeilen.length, zeilen,
      hinweis: "Einführung ohne Formular-Rollbereich. Nur die von Qt zugänglichen Zeilen sind enthalten. Das eingebettete Dokument ist nicht vollständig auslesbar." };
  }
  let state = start.range;
  const targets = state.maximum ? [20, 40, 60, 80, 100].map(percent => Math.round(state.maximum * percent / 100)) : [];
  if (targets.some((target, i) => target - (targets[i - 1] ?? 0) > state.view[3] - 4)) {
    throw new QtNativeTransportError("Die Lesestufen decken die Seite nicht lückenlos ab.", "incomplete");
  }
  const heading = start.heading;
  if (!heading) throw new QtNativeTransportError("Die Seitenüberschrift fehlt.", "incomplete");
  const lines = new Map<string, { section: number; y: number }>();
  for (const target of [0, ...targets]) {
    state = await move(read, state, target);
    const { form, view, body, minX, maxX } = boundForm(await read.snapshot(), state);
    const observed = qtNativeHeading(form, read.profile);
    if (heading !== observed) {
      throw new QtNativeTransportError("Die Seitenüberschrift fehlt oder hat gewechselt.", "incomplete");
    }
    await verify(read, state);
    // Qt can expose offscreen cells whose projected y coincides with the fixed
    // header or footer. Never merge those into the same row. Order body lines
    // in the document's coordinates instead of the current viewport's.
    const moving = new Set(descendants(form, body.i));
    const fixed = form.filter(node => !moving.has(node));
    const append = (nodes: PageSnapshot["nodes"], section: number, offset = 0) => {
      for (const line of qtNativePageLines(nodes, minX, maxX)) {
        const text = line.cells.join("  ::  ");
        if (text.trim() && !lines.has(text)) lines.set(text, { section, y: line.y - offset });
      }
    };
    append(fixed.filter(node => node.y < view.y), 0);
    append([...moving], 1, body.y);
    append(fixed.filter(node => node.y >= view.y), 2);
  }
  if (targets.length) await verify(read, await move(read, state, 0));
  const zeilen = [...lines].sort((a, b) => a[1].section - b[1].section || a[1].y - b[1].y).map(([text]) => text);
  return { ok: true, ueberschrift: heading, gerollt: !!targets.length, stufen: targets.length, anzahl: zeilen.length, zeilen,
    hinweis: targets.length ? "Seite wurde in 5 Stufen gerollt und zusammengefuegt." : "Seite ohne zusaetzlichen Rollschritt gelesen." };
});
