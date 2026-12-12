import { z } from "zod";
import { QtNativeTransportError } from "./qt-native-client.js";
import { PageRead } from "./qt-native-extra-common.js";
import { readOwnedWindowSubtrees } from "./qt-native-owned-windows.js";
import { qtNativeHeading } from "./qt-native-pages.js";
import { splitWindowScope } from "./qt-native-projections.js";
import { readQtNativeSnapshot, type QtSnapshotNode } from "./qt-native-snapshot.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

const sample = z.object({
  ok: z.literal(true), collectProtocol: z.literal(1), pid: z.number().int().positive(), hwnd: z.number().int().positive().safe(),
  probe: z.boolean(), controllerBound: z.literal(true), mutationAttempted: z.literal(false),
  privateBytes: z.number().int().positive().safe(), inputTick: z.number().int().min(0).max(0xffffffff),
  canaryOk: z.boolean().nullish(), canaryMs: z.number().finite().nonnegative().nullish(),
});
const maxNodes = 4000;

/** One binding and one initial input epoch span the entire segment. The
 * memory-only observation must precede every canary and every page walk. */
export class CollectSession extends PageRead {
  readonly inputGuard = { aktiv: false, baseline: null as number | null, beobachtet: null as number | null, eingriffErkannt: false };
  readonly resourceGuard = { privateStartBytes: 0, privateLastBytes: 0,
    privateAbsoluteLimitBytes: 1536 * 1024 * 1024, privateDeltaLimitBytes: 512 * 1024 * 1024 };
  private title?: string;
  private rootAid: string | undefined;

  private async sample(probe: boolean) {
    const { hwnd, pid } = this.client.binding;
    const reply = await this.client.request("collect_guard", { expectedRootHwnd: hwnd, expectedPid: pid, probe },
      this.budget(), this.signal);
    this.nativeDurationMs += reply.durationMs;
    const { result } = reply;
    if (!result.ok) throw new QtNativeTransportError(String(result.error ?? "SSE-Prozess nicht erreichbar."),
      String(result.code ?? "process-lost"), result.outcomeUnknown === true);
    const parsed = sample.safeParse(result);
    if (!parsed.success || parsed.data.pid !== pid || parsed.data.hwnd !== hwnd || parsed.data.probe !== probe)
      throw new QtNativeTransportError("Die Prozess- und Speicherbindung ist nicht vollständig.", "native-contract");
    return parsed.data;
  }

  async begin() {
    const initial = await this.sample(false);
    this.resourceGuard.privateStartBytes = this.resourceGuard.privateLastBytes = initial.privateBytes;
    this.inputGuard.aktiv = !this.client.binding.desktop;
    if (this.inputGuard.aktiv) this.inputGuard.baseline = this.inputGuard.beobachtet = initial.inputTick;
  }

  private input(tick: number) {
    if (!this.inputGuard.aktiv) return;
    this.inputGuard.beobachtet = tick;
    if (tick !== this.inputGuard.baseline) {
      this.inputGuard.eingriffErkannt = true;
      throw new QtNativeTransportError("Fremde Benutzereingabe während der Erfassung erkannt. Zustand neu lesen.", "interference");
    }
  }

  private memory(bytes: number, when: string) {
    const guard = this.resourceGuard;
    guard.privateLastBytes = bytes;
    if (bytes > guard.privateAbsoluteLimitBytes || bytes - guard.privateStartBytes > guard.privateDeltaLimitBytes)
      throw new QtNativeTransportError(`SSE-Speichergrenze ${when} erreicht. Segment vor weiterer Arbeit gestoppt.`, "degraded-memory");
  }

  async observe(when: string, capture: boolean, args: Readonly<Record<string, unknown>>) {
    const memory = await this.sample(false);
    this.memory(memory.privateBytes, when);
    this.input(memory.inputTick);
    const canary = await this.sample(true);
    this.memory(canary.privateBytes, when);
    if (canary.canaryOk !== true || canary.canaryMs == null || canary.canaryMs > 1500)
      throw new QtNativeTransportError(`Kanarienabfrage ${when} fehlgeschlagen. Segment gestoppt.`, "degraded");
    this.input(canary.inputTick);
    const identity = await verifyQtCaseBinding(this.client, args, this.budget(), this.signal, this.profile);
    this.nativeDurationMs += identity.nativeDurationMs;
    this.input(identity.inputTick);
    const { main, inventory, owned } = await this.windows();
    this.title ??= identity.title;
    if (main.title !== this.title || identity.title !== this.title || main.hung)
      throw new QtNativeTransportError("Die Bindung an das SSE-Fenster hat sich geändert.", "stale-window");
    if (inventory.visibleWindowCount > inventory.windows.length + inventory.untitledWindows.length)
      throw new QtNativeTransportError("Ein weiteres Popup ist sichtbar. Keine Seite erfasst.", "dialog-open");
    const snapshot = await readQtNativeSnapshot(this.client, { maxNodes }, this.budget(), this.signal);
    this.nativeDurationMs += snapshot.nativeDurationMs;
    if (!snapshot.windowEnabled || snapshot.modalBlocked)
      throw new QtNativeTransportError("Ein Dialog blockiert das gebundene Fenster.", "dialog-open");
    this.rootAid ??= snapshot.root?.aid;
    if (!this.rootAid || this.rootAid !== snapshot.root?.aid || !snapshot.nodes.length)
      throw new QtNativeTransportError("Der gebundene Seitenbaum fehlt oder wurde ausgetauscht.", "native-incomplete");
    const { own, foreign } = splitWindowScope(snapshot.nodes);
    if (!own.length) throw new QtNativeTransportError("Keine gebundenen Seitenelemente.", "native-incomplete");
    let truncated = snapshot.stats.truncated;
    if (capture && owned.length && !truncated) {
      const tools = await readOwnedWindowSubtrees(this.client, owned, maxNodes, "Sammlung", snapshot.nodes.length, this.budget, this.signal);
      if (tools.failure) throw new QtNativeTransportError(String(tools.failure.error), String(tools.failure.kind));
      this.nativeDurationMs += tools.subtrees.durationMs;
      foreign.push(...tools.subtrees.scopes);
      truncated = snapshot.nodes.length + tools.subtrees.nodes.length > maxNodes;
    }
    return { own, foreign, truncated, rootAid: this.rootAid, heading: qtNativeHeading(own, this.profile, true),
      rect: snapshot.windowRect, needsOwnedCapture: !capture && owned.length > 0 };
  }

  async advance(button: QtSnapshotNode, heading: string) {
    if (this.budget() < 1250) throw new QtNativeTransportError("Zeitbudget für Weiter und Rücklesung fehlt.", "timeout");
    const reply = await this.client.requestAcknowledged("accessibility_action", { action: "press", rid: button.rid, aid: button.aid,
      expectedName: button.name, expectedPage: heading, expectedInputTick: this.inputGuard.baseline,
      expectedWindowTitle: this.title, expectedRootHwnd: this.client.binding.hwnd, expectedPid: this.client.binding.pid },
    this.budget(), this.signal);
    this.nativeDurationMs += reply.durationMs;
    const { result: receipt } = reply;
    this.actionStarted ||= receipt.mutationAttempted === true;
    if (!receipt.ok) throw new QtNativeTransportError(String(receipt.error ?? "Weiter wurde nicht bestätigt."),
      String(receipt.code ?? "navigation-pattern-failed"), receipt.mutationAttempted !== false || receipt.outcomeUnknown === true);
    if (receipt.controllerBound !== true || receipt.mutationAttempted !== true || !reply.receiptAcknowledged
      || receipt.action !== "press" || receipt.rid !== button.rid || receipt.aid !== button.aid || receipt.name !== button.name)
      throw new QtNativeTransportError("Quittung gehört nicht zur gebundenen Weiter-Schaltfläche.", "native-contract", true);
  }
}
