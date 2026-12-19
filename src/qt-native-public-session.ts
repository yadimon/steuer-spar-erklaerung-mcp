import type { WorkerResult } from "./api-contract.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { PageRead, type PageSnapshot } from "./qt-native-extra-common.js";
import { executeQtNativeKnownPageState, qtNativeHeading, qtNativeKnownHeading } from "./qt-native-pages.js";
import { dirtyState, isSystemOverlay, textSha256, transmissionName } from "./qt-native-projections.js";
import { ensure, type FieldSpec } from "./qt-native-public-profile.js";
import type { ResultTracking } from "./qt-native-public-results.js";
import type { QtSnapshotNode } from "./qt-native-snapshot.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

type Guard = { title: string; tick: number | null; fingerprint: string };
export type Observation = {
  state: WorkerResult | null; node: QtSnapshotNode; heading: string; guard: Guard;
  dirty: boolean; value: boolean | string;
};

function resolveTarget(spec: FieldSpec, snapshot: PageSnapshot) {
  const { args, relativeAid, type } = spec;
  const candidates = snapshot.nodes.filter(n => n.aid.endsWith(relativeAid));
  const node = candidates[0];
  ensure(candidates.length === 1 && node, candidates.length ? "ambiguous" : "not-found", "Feldbindung ist nicht eindeutig.");
  ensure(node.type === type && node.on && node.w > 0 && node.h > 0 && !transmissionName(node.name)
    && !transmissionName(node.aid), "blocked", "Das Ziel ist inaktiv oder gesperrt.");
  if (typeof args.aid === "string" && args.aid) {
    const exact = snapshot.nodes.filter(n => n.aid === args.aid);
    const matching = exact.length ? exact : snapshot.nodes.filter(n => n.aid.endsWith(String(args.aid)) && n.type === type);
    ensure(matching.length === 1 && matching[0] === node, "ambiguous", "Die AutomationId stimmt nicht eindeutig überein.");
  }
  ensure((!args.rid || args.rid === node.rid) && (!args.name || args.name === node.name),
    "stale", "Beschriftung oder RuntimeId hat sich geändert.");
  const value = type === "CheckBox" ? node.checked : node.val;
  ensure(type === "CheckBox" ? typeof value === "boolean" : node.ro === false && typeof value === "string",
    "bad-target", "Feld ist nicht lesbar oder schreibgeschützt.");
  ensure(value !== null, "unreadable", "Kein sicherer Feldwert.");
  return { node, value };
}

/** Every forward and reverse step shares the original window and user-input proofs. */
export class FieldSession extends PageRead {
  immediateReadbacks = 0;
  /** Present on a visible desktop unless the caller disabled result comparison. */
  tracking?: ResultTracking;
  private initial?: Guard;
  private windowChangeAccepted = false;
  private heading?: string;
  private epoch: unknown;
  private readonly identities = new Map<string, string>();

  private async guard(spec: FieldSpec) {
    const { main, inventory } = await this.windows();
    const context = await verifyQtCaseBinding(this.client, spec.args, this.budget(), this.signal, this.profile);
    this.nativeDurationMs += context.nativeDurationMs;
    ensure(main.title === context.title && !main.hung, "interference", "Das Fallfenster wurde ausgetauscht oder reagiert nicht.");
    if (spec.type === "Edit") {
      ensure(inventory.productWindowCount === inventory.visibleWindowCount, "ambiguous", "Weiteres Produktfenster erkannt.");
    }
    const fingerprint = textSha256(JSON.stringify(inventory.windows.filter(w => !isSystemOverlay(w)).map(
      w => [w.hwnd, w.pid, w.title, w.class, w.x, w.y, w.w, w.h, w.minimized])));
    const guard = { title: context.title, tick: this.client.binding.desktop ? null : context.inputTick, fingerprint };
    if (this.windowChangeAccepted && this.initial) this.initial = { ...this.initial, fingerprint };
    this.windowChangeAccepted = false;
    this.initial ??= guard;
    ensure(guard.title === this.initial.title && guard.tick === this.initial.tick && fingerprint === this.initial.fingerprint,
      "interference", "Eingabe oder Fensterbindung hat sich geändert.");
    return guard;
  }

  /** The comparison window this session just opened is part of the window set from the next guard on. */
  acceptWindowChange() {
    this.windowChangeAccepted = true;
  }

  async observe(spec: FieldSpec, ownChange = false): Promise<Observation> {
    const definition = this.profile.pageObjectsCatalog.pages[spec.pageId];
    if (typeof spec.args.expectedCasePath === "string") {
      ensure(definition && spec.args.expectedCasePath.toLowerCase().endsWith("." + String(definition.documentType).toLowerCase()),
        "case-mismatch", "Feld und Falldatei gehören zu verschiedenen Dokumenttypen.");
    }
    if (!this.initial) await this.guard(spec);
    let snapshot: PageSnapshot | undefined;
    let state: WorkerResult | null = null;
    // A checkbox can itself reveal other controls on a topic filter. Only
    // its own exact relative path and the requested page must be present.
    if (spec.type === "CheckBox") snapshot = await this.snapshot();
    else {
      state = await executeQtNativeKnownPageState(this.client, { pageId: spec.pageId, hwnd: this.client.binding.hwnd },
        this.budget(), this.signal, this.profile, data => { snapshot = data; });
      ensure(state.ok && state.onExpectedPage === true && typeof state.epoch === "string" && snapshot,
        state.kind ?? "precondition-failed", state.error ?? "Die erwartete Katalogseite ist nicht aktiv.");
      this.nativeDurationMs += snapshot.nativeDurationMs;
      ensure(ownChange || !this.epoch || this.epoch === state.epoch, "interference", "Die Seitenepoche ist nicht mehr aktuell.");
      this.epoch = state.epoch;
    }
    ensure(snapshot.publicFieldProtocol === 1, "unsupported", "Die Qt-Brücke unterstützt diese Feldbindung nicht.");
    const heading = qtNativeHeading(snapshot.nodes, this.profile, true);
    ensure(heading && (!state || heading === state.heading) && !transmissionName(heading)
      && definition && qtNativeKnownHeading(snapshot.nodes, this.profile, definition) === heading
      && (spec.args.expectedPage === undefined || spec.args.expectedPage === heading),
    "precondition-failed", "Abweichende oder gesperrte Seitenüberschrift.");
    this.heading ??= heading;
    ensure(heading === this.heading, "interference", "Die Seite hat sich geändert.");
    const dirty = dirtyState(snapshot.nodes);
    ensure(typeof dirty === "boolean" && snapshot.nodes.filter(n => n.aid.endsWith(".MainToolBar.tb_sichern")).length === 1,
      "native-incomplete", "Der Speicherzustand ist nicht eindeutig lesbar.");
    const { node, value } = resolveTarget(spec, snapshot);
    const identity = JSON.stringify([node.rid, node.aid, node.name]);
    ensure(!this.identities.has(spec.relativeAid) || this.identities.get(spec.relativeAid) === identity,
      "interference", "Das gebundene Feld wurde ausgetauscht.");
    this.identities.set(spec.relativeAid, identity);
    return { state, node, heading, guard: await this.guard(spec), dirty, value };
  }

  async dispatch(spec: FieldSpec, before: Observation, value: string | boolean) {
    ensure(this.budget() >= 150, "timeout", "Zeitbudget für Aktion und Rücklesung fehlt.");
    const { node, guard, heading } = before;
    const action = spec.type === "Edit" ? "replace-edit-text" : "toggle-check-box";
    const result = await this.change("accessibility_action", {
      action, aid: node.aid, rid: node.rid, expectedName: node.name,
      expectedRootHwnd: this.client.binding.hwnd, expectedPid: this.client.binding.pid,
      expectedWindowTitle: guard.title, expectedPage: heading, expectedInputTick: guard.tick,
      ...(spec.args.expectedCasePath ? { expectedCasePath: spec.args.expectedCasePath } : {}),
      ...(spec.type === "Edit" ? { expectedValue: before.value, value, requirePlainLineEdit: true }
        : { expectedChecked: before.value, checked: value }),
    }).catch((error: unknown) => {
      if (error instanceof QtNativeTransportError) throw error;
      throw new QtNativeTransportError("Die native Aktion lieferte keine auswertbare Bestätigung.", "native-contract", true);
    });
    ensure(result.action === action && result.aid === node.aid && result.rid === node.rid && result.name === node.name
      && (spec.type === "Edit" ? result.plainLineEdit === true && result.value === value : result.checked === value),
    "native-contract", "Die Quittung bestätigt das gebundene Ziel und den angeforderten Wert nicht.");
  }
}
