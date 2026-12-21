import type { SseApiServerConfig } from "./api-config.js";
import { DEFAULT_OPERATION_TIMEOUT_MS, type SseApiOperation, type WorkerResult } from "./api-contract.js";
import { configuredArgs, type ConfiguredArguments } from "./configured-args.js";
import type { ExecutionTelemetry } from "./execution-telemetry.js";
import { operationError } from "./executor-errors.js";
import { parseApiOperationArgs } from "./operation-catalog.js";
import { SSE_QT_ONLY_OPERATIONS } from "./operation-traits.js";
import type { ProductProfile } from "./product-profiles.js";
import { tryQtNativeDialogAnswer, tryQtNativeDialogList } from "./qt-native-dialog-answer.js";
import { tryQtNativeCheckerCard } from "./qt-native-checker-card.js";
import { tryQtNativeAccessibilityProbe } from "./qt-native-accessibility-probe.js";
import { tryQtNativeScroll } from "./qt-native-scroll.js";
import { tryQtNativeScreenshot } from "./qt-native-screenshot.js";
import { tryQtNativeCollect } from "./qt-native-collect.js";
import type { QtNativeRuntime } from "./qt-native-runtime.js";
import { tryQtNativeCheckerRun } from "./qt-native-checker-run.js";
import { tryQtNativeCheckerReset } from "./qt-native-checker-reset.js";
import { tryQtNativeWarning } from "./qt-native-warning.js";
import { tryQtNativeMenu } from "./qt-native-menus.js";
import { tryQtNativeCsvExport } from "./qt-native-csv-export.js";
import { tryQtNativeExportFolder } from "./qt-native-export-folder.js";
import { compareUiaSnapshots } from "./native-uia-reader.js";
import { tryQtNativePositionCreate } from "./qt-native-position-create.js";
import { tryQtNativeCaseSaveDialog, tryQtNativeSaveNewDialog } from "./qt-native-save-dialog.js";
import { tryQtNativeSaveAs } from "./qt-native-save-as.js";
import { tryQtNativeGuideLink } from "./qt-native-guide-link.js";
import { tryQtNativePageButton } from "./qt-native-navigation-buttons.js";
import { tryQtNativeAuxiliary } from "./qt-native-auxiliary.js";
import { tryQtNativeField, tryQtNativeFillFields } from "./qt-native-public-fields.js";
import { executeQtNativeOperation, isQtNativeOperation, type QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { tryQtNativeSave } from "./qt-native-save.js";
import { tryQtNativeReceiptImport } from "./qt-native-receipt-import.js";
import { tryQtNativeReceiptDelete } from "./qt-native-receipt-delete.js";
import { executeQtNativeUstvaStep } from "./qt-native-ustva-direct.js";
import { tryProfiledAdd } from "./table-profiled-add.js";
import { executeUstvaOperation, isUstvaOperation, type NestedApiExecutor } from "./ustva-executor.js";

const profiles = [
  "snapshot_compare",
  "checker_run", "save", "table_add", "table_add_rows", "menu", "menu_close", "menu_click", "checker_reset", "warning_popup_read",
  "toggle", "tracked_set_value", "window_close", "dismiss", "click", "checker_open", "checker_detail", "collect", "screenshot", "scroll", "accessibility_probe",
  "product_info", "instances", "health", "window_restore", "windows", "dialog_list", "dialog_answer", "close",
  "receipt_manager_import", "receipt_manager_delete",
] as const satisfies readonly SseApiOperation[];
type ProfiledOperation = typeof profiles[number];
function isProfiled(operation: SseApiOperation): operation is ProfiledOperation {
  return profiles.some(value => value === operation);
}

type WorkerCall = (operation: SseApiOperation, args: Record<string, unknown>, timeoutMs: number | undefined,
  signal?: AbortSignal) => Promise<WorkerResult>;
type ExportRoute = typeof tryQtNativeCsvExport;
/** Worker operations whose configured arguments a Qt route may take first. */
// The export folder and a new case's save dialog are told apart by their titles.
const fileDialogSelect: ExportRoute = async (args, dependencies, budget, signal, profile) =>
  await tryQtNativeExportFolder(args, dependencies, budget, signal, profile)
    ?? tryQtNativeSaveNewDialog(args, dependencies, budget, signal, profile);
const EXPORT_ROUTES: Partial<Record<SseApiOperation, ExportRoute>> = {
  export_csv: tryQtNativeCsvExport, file_dialog_select: fileDialogSelect, save_as: tryQtNativeSaveAs,
  position_create: tryQtNativePositionCreate, menu_click: tryQtNativeCaseSaveDialog,
};

/** Only validated public arguments reach these routes. A result, including a refusal, is always terminal. */
export function createQtNativeRouting(
  config: SseApiServerConfig, profile: ProductProfile,
  dependencies: QtNativeExecutorDependencies & { telemetry?: ExecutionTelemetry; nativeProduct?: QtNativeRuntime["product"]; nativeClose?: QtNativeRuntime["closeVisible"] },
  finish: (result: WorkerResult, refs?: Record<string, string>) => WorkerResult,
) {
  const enabled = !!(dependencies.qtNativeClient || dependencies.qtNativeClientFor);
  const measure = <T>(run: () => Promise<T>) => dependencies.telemetry?.enabled ? dependencies.telemetry.runQtNative(run) : run();

  async function direct(operation: SseApiOperation, args: Record<string, unknown>, timeoutMs: number | undefined,
    signal: AbortSignal | undefined, internalUstvaPage: boolean, execute: NestedApiExecutor) {
    if ((operation === "goto" || operation === "scroll") && args.navigationPath && !enabled)
      return operationError("navigationPath erfordert ein konfiguriertes Qt-Backend.", "bad-args");
    if (operation === "goto" && args.casePath !== undefined && !enabled)
      return operationError("casePath erfordert ein konfiguriertes Qt-Backend.", "bad-args");
    if (!enabled && ((operation === "read_page" && args.form === true) || (operation === "check" && args.validation === true)))
      return operationError("Diese Formularabfrage erfordert ein konfiguriertes Qt-Backend.", "bad-args");
    if (operation === "find" && args.includeStatus !== undefined && args.scope !== "navigation" && args.scope !== "current")
      return operationError("includeStatus erfordert scope=navigation oder current.", "bad-args");
    if (operation === "find" && args.offset !== undefined && !args.scope)
      return operationError("offset erfordert einen Qt-Katalog.", "bad-args");
    if (!enabled && (SSE_QT_ONLY_OPERATIONS as readonly string[]).includes(operation))
      return operationError("Diese Operation erfordert ein konfiguriertes Qt-Backend.", "bad-args");
    if (operation === "find" && args.scope && !enabled)
      return operationError("Diese Suche erfordert ein konfiguriertes Qt-Backend.", "bad-args");
    if (operation === "get_value" && args.selectorNamespace === "qt-object" && !enabled)
      return operationError("selectorNamespace:qt-object erfordert ein konfiguriertes Qt-Backend.", "bad-args");
    if (enabled && isQtNativeOperation(operation)
      && !(operation === "menu" && (args.name || args.alle))
      && !(operation === "get_value" && args.selectorNamespace === "uia")
      && !(operation === "table_read" && (args.noKeys === false || args.readMode === "grid"))) {
      const bound = operation === "combo_select" ? configuredArgs(operation, args, config) : { args, resourceRefs: {} };
      const run = () => executeQtNativeOperation(operation, bound.args, dependencies, timeoutMs, signal, profile, internalUstvaPage);
      return finish(await measure(run), bound.resourceRefs);
    }
    if (isUstvaOperation(operation)) {
      return executeUstvaOperation(operation, args, timeoutMs, signal, async (nested, nestedArgs, remaining, nestedSignal) => {
        if (enabled && (nested === "toggle" || nested === "tracked_set_value" || nested === "click")) {
          const bound = configuredArgs(nested, parseApiOperationArgs(nested, nestedArgs), config);
          const run = () => executeQtNativeUstvaStep(nested, bound.args, dependencies,
            remaining ?? DEFAULT_OPERATION_TIMEOUT_MS, nestedSignal, profile);
          return finish(await measure(run), bound.resourceRefs);
        }
        return execute(nested, nestedArgs, remaining, nestedSignal);
      }, { nativeFollowup: enabled });
    }
    return undefined;
  }

  // Partial profiles can decline an unsupported variant before dispatch. Any
  // time spent identifying it must come out of the original request budget.
  async function profiled(operation: ProfiledOperation,
    configured: ConfiguredArguments, timeoutMs: number | undefined, signal?: AbortSignal):
    Promise<{ result: WorkerResult } | { timeoutMs: number | undefined }> {
    const { args, resourceRefs } = configured;
    const start = performance.now(), budget = timeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS;
    const remaining = () => {
      const ms = Math.floor(budget - (performance.now() - start));
      if (signal?.aborted) throw Object.assign(new Error("Native operation aborted."), { kind: "aborted" });
      if (ms < 1) throw Object.assign(new Error("Native operation deadline exceeded."), { kind: "timeout" });
      return ms;
    };
    const append = operation === "table_add" || operation === "table_add_rows";
    const focuslessOnly = append && args.focuslessOnly === true;
    if (append) delete args.focuslessOnly;
    if (operation === "snapshot_compare") {
      if (!enabled || !dependencies.nativeUia) return { timeoutMs };
      const result = await compareUiaSnapshots(args, dependencies, budget, signal);
      if (result) return { result: finish(result, resourceRefs) };
      return { timeoutMs: remaining() };
    }
    if (operation === "close") {
      if (!dependencies.nativeClose) return { timeoutMs };
      const close = () => dependencies.nativeClose!(args, budget, signal);
      const result = await (dependencies.telemetry?.enabled ? dependencies.telemetry.runWin32(close) : close());
      return result ? { result: finish(result, resourceRefs) } : { timeoutMs: remaining() };
    }
    if (operation === "product_info" || operation === "instances" || operation === "health" || operation === "window_restore"
      || operation === "windows" || operation === "dialog_list") {
      if (args.process === "SteuertippsCenter") return { timeoutMs };
      const inspect = (ms: number) => {
        const run = () => dependencies.nativeProduct!(operation, args, ms, signal);
        return dependencies.telemetry?.enabled ? dependencies.telemetry.runWin32(run) : run();
      };
      if (dependencies.nativeProduct) {
        const result = await inspect(budget);
        if (result) return { result: finish(result, resourceRefs) };
      }
      if (enabled && operation === "dialog_list") {
        const result = await measure(() => tryQtNativeDialogList(args, dependencies, remaining(), signal, profile));
        if (result) return { result: finish(result, resourceRefs) };
        // The wizard can replace its startup frame during the first Qt bind.
        // Require a fresh, complete Win32 projection for the requested PID.
        // An empty window set alone cannot prove that the transition ended.
        if (dependencies.nativeProduct && typeof args.pid === "number") {
          const current = await inspect(remaining());
          if (current && (!current.ok || (Array.isArray(current.windows) && current.windows.some(w => w.pid === args.pid && w.kind === "main")
            && Array.isArray(current.dialogs) && current.dialogs.length === 0))) return { result: finish(current, resourceRefs) };
        }
      }
      return { timeoutMs: dependencies.nativeProduct || enabled ? remaining() : timeoutMs };
    }
    if (enabled) {
      const run = () => {
        switch (operation) {
          case "checker_run": return tryQtNativeCheckerRun(args, dependencies, budget, signal, profile);
          case "checker_open":
          case "checker_detail": return tryQtNativeCheckerCard(operation, args, dependencies, budget, signal, profile);
          case "accessibility_probe": return tryQtNativeAccessibilityProbe(args, dependencies, budget, signal, profile);
          case "scroll": return tryQtNativeScroll(args, dependencies, budget, signal, profile);
          case "screenshot": return tryQtNativeScreenshot(args, dependencies, budget, signal);
          case "collect": return tryQtNativeCollect(args, dependencies, budget, signal, profile);
          case "checker_reset": return tryQtNativeCheckerReset(args, dependencies, budget, signal, profile);
          case "click": return tryQtNativePageButton(args, dependencies, budget, signal, profile)
            .then(result => result ?? tryQtNativeGuideLink(args, dependencies, remaining(), signal, profile));
          case "dialog_answer": return tryQtNativeDialogAnswer(args, dependencies, budget, signal, profile);
          case "warning_popup_read": return tryQtNativeWarning(args, dependencies, budget, signal, profile);
          case "menu":
          case "menu_close":
          case "menu_click": return tryQtNativeMenu(operation, args, dependencies, budget, signal, profile);
          case "window_close":
          case "dismiss": return tryQtNativeAuxiliary(operation, args, dependencies, budget, signal, profile);
          case "toggle":
          case "tracked_set_value": return tryQtNativeField(operation, args, dependencies, budget, signal, profile);
          case "save": return tryQtNativeSave(args, dependencies, budget, signal, profile);
          case "receipt_manager_import": return tryQtNativeReceiptImport(args, dependencies, budget, signal, profile);
          case "receipt_manager_delete": return tryQtNativeReceiptDelete(args, dependencies, budget, signal, profile);
          case "table_add":
          case "table_add_rows": return tryProfiledAdd(operation, args, profile.pageObjectsCatalog, dependencies, remaining, signal);
        }
      };
      const result = await measure(run);
      if (result) return { result: finish(result, resourceRefs) };
      timeoutMs = Math.floor(budget - (performance.now() - start));
      if (timeoutMs < 1 || signal?.aborted) return { result: operationError("Zeitbudget für den Auftrag erschöpft.", "timeout") };
    }
    if (focuslessOnly) return { result: { ok: false, kind: "focusless-unavailable", verified: false,
      error: "Für diese Zeilenanlage steht kein fokusfreier Qt-Pfad zur Verfügung.",
      mutationStarted: false, outcomeUnknown: false, resultingState: "unchanged", retryable: false,
      physicalInputUsed: false, foregroundLeaseUsed: false } };
    return { timeoutMs };
  }
  const fillFields = enabled ? (actions: readonly { id: string; args: Record<string, unknown> }[], budget: number, signal?: AbortSignal) =>
    measure(() => tryQtNativeFillFields(actions, dependencies, budget, signal, profile)) : undefined;
  // Runs inside the executor's export folder lifecycle. A declined Qt route
  // leaves the worker only the remaining request budget.
  // Every other operation receives the worker's own promise, without added scheduling steps.
  function viaWorker(operation: SseApiOperation, args: Record<string, unknown>, timeoutMs: number | undefined,
    signal: AbortSignal | undefined, worker: WorkerCall): Promise<WorkerResult> {
    const route = enabled ? EXPORT_ROUTES[operation] : undefined;
    return route ? exportStep(route, operation, args, timeoutMs, signal, worker) : worker(operation, args, timeoutMs, signal);
  }
  async function exportStep(route: ExportRoute, operation: SseApiOperation, args: Record<string, unknown>,
    timeoutMs: number | undefined, signal: AbortSignal | undefined, worker: WorkerCall): Promise<WorkerResult> {
    const start = performance.now();
    const native = await measure(() => route(args, dependencies, timeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS, signal, profile));
    return native ?? worker(operation, args, timeoutMs === undefined ? undefined
      : Math.max(1, Math.floor(timeoutMs - (performance.now() - start))), signal);
  }
  /** The worker for a composite's bound private steps, with the same Qt routes in front. */
  const nested = (worker: WorkerCall): WorkerCall => (operation, args, timeoutMs, signal) =>
    viaWorker(operation, args, timeoutMs, signal, worker);
  return { enabled, direct, profiled, isProfiled, fillFields, viaWorker, nested };
}
