import { createHash } from "node:crypto";
import { z } from "zod";
import type { WorkerResult } from "./api-contract.js";
import type { DesktopMarker } from "./desktop-marker.js";
import type { NativeProductOptions } from "./native-product-contract.js";
import { QtNativeTransportError } from "./qt-native-client.js";

const pid = z.number().int().positive().max(0x7fffffff);
const hwnd = z.number().int().positive().safe();
const hash = z.string().regex(/^[A-F0-9]{64}$/u);
const coordinate = z.number().int().min(-0x80000000).max(0x7fffffff);
const item = z.object({
  hwnd, pid, cls: z.string().min(1).max(255), titleFingerprint: hash,
  minimiert: z.boolean(), visible: z.boolean(), enabled: z.boolean(), hung: z.boolean(),
  ownerHwnd: z.number().int().nonnegative().safe(), rootOwnerHwnd: hwnd,
  placementKnown: z.boolean(), normalX: coordinate, normalY: coordinate, normalW: coordinate, normalH: coordinate,
  x: coordinate, y: coordinate, w: coordinate, h: coordinate, mainTitle: z.boolean(),
}).strict();
type Item = z.infer<typeof item>;
const receipt = z.object({
  restoreProtocol: z.literal(1), loaderBuildIdentity: z.string(), loaderMs: z.number().finite().nonnegative(),
  ok: z.boolean(), attempted: z.boolean(), acknowledged: z.boolean(), pid, hwnd, titleFingerprint: hash,
  marker: z.object({ schemaVersion: z.union([z.literal(1), z.literal(0)]), name: z.string(), owner: z.literal("sse"), pid }).strict().nullable(),
  before: z.array(item).max(256), after: z.array(item).max(256),
  kind: z.enum(["unsupported-product-state", "native-contract", "native-binding", "ownership", "unsupported-version", "bad-args",
    "stale-window", "precondition-failed", "interference", "desktop-marker-invalid"]).optional(),
}).strict();
const invalid = () => new QtNativeTransportError("Die native Wiederherstellung ist nicht sicher belegt.", "native-contract", true);
const sha = (text: string) => createHash("sha256").update(text).digest("hex").toUpperCase();

export function restoreArguments(options: NativeProductOptions) {
  const { args } = options;
  return { pid: pid.parse(args.pid), hwnd: hwnd.parse(args.hwnd), titleFingerprint: hash.parse(String(args.titleFingerprint).toUpperCase()),
    waitMs: z.number().int().min(300).max(10000).parse(args.waitMs ?? 800),
    expectedProfile: options.package.manifest.profile, deadlineUnixMs: Date.now() + options.timeoutMs - 200 };
}

function isMain(target: Item | undefined, title: string) {
  return target && target.mainTitle && target.cls === "Qt692QWindowIcon" && target.titleFingerprint === title
    && (target.w >= 900 || target.minimiert) && target.visible && target.enabled && !target.hung
    && target.ownerHwnd === 0 && target.rootOwnerHwnd === target.hwnd;
}

function toolTitles(options: NativeProductOptions) {
  const tool = z.object({ title: z.string().min(1), closePolicy: z.literal("allow-exact-nonmodal-close"),
    role: z.enum(["nonmodal-help-window", "nonmodal-result-window", "nonmodal-tool-window"]) });
  const allowed = new Set<string>();
  for (const raw of Object.values(options.profile.pageObjectsCatalog.windows)) {
    const parsed = tool.safeParse(raw);
    if (parsed.success) allowed.add(sha(parsed.data.title));
  }
  return allowed;
}

// Keep peer records in the exact property order of Get-SSEWindowRestorePeerSet.
// The only allowed transition is a catalogued tool becoming visible, with its
// original owner, title, enabled state and normal placement all still proved.
function peers(windows: Item[], main: number, before: Item[], titles: Set<string>) {
  const records = windows.filter(w => w.hwnd !== main).sort((a, b) => a.hwnd - b.hwnd).map(window => {
    const { mainTitle: _mainTitle, ...record } = window;
    const previous = before.find(w => w.hwnd === window.hwnd);
    if (previous && titles.has(previous.titleFingerprint) && /^Qt\d+QWindow(?:Icon)?$/u.test(previous.cls)
      && (!previous.visible || previous.minimiert) && window.visible && !window.minimiert
      && previous.enabled && window.enabled && !previous.hung && !window.hung
      && previous.ownerHwnd > 0 && previous.rootOwnerHwnd === main && previous.ownerHwnd === window.ownerHwnd
      && previous.rootOwnerHwnd === window.rootOwnerHwnd && previous.cls === window.cls && previous.titleFingerprint === window.titleFingerprint
      && previous.placementKnown && window.placementKnown && previous.normalW > 0 && previous.normalH > 0
      && previous.normalX === window.normalX && previous.normalY === window.normalY
      && previous.normalW === window.normalW && previous.normalH === window.normalH) {
      for (const key of ["x", "y", "w", "h"] as const) record[key] = previous[key];
      record.visible = previous.visible;
      record.minimiert = previous.minimiert;
    }
    return record;
  });
  // PowerShell's pipeline serializes zero, one and several records differently.
  const json = records.length === 0 ? "" : JSON.stringify(records.length === 1 ? records[0] : records);
  return { count: records.length, fingerprint: sha(json) };
}

export function parseNativeRestore(raw: unknown, marker: DesktopMarker | null, options: NativeProductOptions): WorkerResult | undefined {
  const result = receipt.parse(raw);
  const { pid, hwnd, titleFingerprint, before, after, attempted, acknowledged, kind } = result;
  if (result.loaderBuildIdentity !== options.package.manifest.buildIdentity || options.operation !== "window_restore"
    || options.args.pid !== pid || options.args.hwnd !== hwnd || String(options.args.titleFingerprint).toUpperCase() !== titleFingerprint
    || marker?.name !== result.marker?.name || marker?.pid !== result.marker?.pid || marker?.schemaVersion !== result.marker?.schemaVersion
    || marker?.owner !== result.marker?.owner || (marker && marker.pid !== pid)
    || (attempted && (!marker || /^Default$/iu.test(marker.name))) || (acknowledged && !attempted) || result.ok === Boolean(kind)
    || (!attempted && after.length) || (result.ok && attempted !== acknowledged)) throw invalid();
  for (const group of [before, after]) {
    if (group.some(w => w.pid !== pid) || new Set(group.map(w => w.hwnd)).size !== group.length) throw invalid();
  }
  const metadata = { backend: "win32", nativeMs: result.loaderMs, pid, hwnd, titleFingerprint,
    mutationAttempted: attempted, physicalInputUsed: false, retryable: false };
  if (!result.ok) {
    if (kind === "unsupported-product-state" && !attempted) return undefined;
    return { ...metadata, ok: false, kind: kind!, outcomeUnknown: attempted, reconciliationRequired: attempted,
      error: "Wiederherstellung nicht bestätigt. Fensterzustand vor weiteren Aktionen prüfen." };
  }
  const target = before.find(w => w.hwnd === hwnd);
  if (!target || !isMain(target, titleFingerprint) || target.minimiert !== attempted) throw invalid();
  const titles = toolTitles(options), prior = peers(before, hwnd, [], titles);
  const other = attempted ? peers(after, hwnd, before, titles) : prior;
  const end = attempted ? after.find(w => w.hwnd === hwnd) : target;
  const targetUnchanged = !!isMain(end, titleFingerprint);
  const peerWindowsUnchanged = prior.count === other.count && prior.fingerprint === other.fingerprint;
  const restored = attempted && targetUnchanged && end?.minimiert === false;
  const common = { ...metadata, restored, minimizedBefore: attempted, minimizedAfter: end?.minimiert ?? null,
    peerWindowsUnchanged, peerFingerprintBefore: prior.fingerprint, peerFingerprintAfter: other.fingerprint };
  if (!peerWindowsUnchanged || (attempted && !restored)) return { ...common, ok: false, kind: "postcondition-failed",
    error: "Ziel- oder Nebenfenster haben sich unerwartet verändert. Fensterzustand neu lesen.",
    outcomeUnknown: true, reconciliationRequired: true, targetUnchanged, peerWindowCountBefore: prior.count, peerWindowCountAfter: other.count };
  return { ...common, ok: true, verified: true, outcomeUnknown: false, alreadyRestored: !attempted, peerWindowCount: prior.count,
    ...(attempted ? { targetUnchanged } : {}), method: attempted ? "ShowWindow(SW_RESTORE)" : "none-already-restored" };
}
