import type { SseApiServerConfig } from "./api-config.js";
import { DEFAULT_OPERATION_TIMEOUT_MS, type SseApiOperation, type WorkerResult } from "./api-contract.js";
import { configuredArgs, type ConfiguredArguments } from "./configured-args.js";
import type { ExecutionTelemetry } from "./execution-telemetry.js";
import { operationError } from "./executor-errors.js";
import { parseApiOperationArgs } from "./operation-catalog.js";
import type { ProductProfile } from "./product-profiles.js";
import { tryQtNativeCheckerRun } from "./qt-native-checker-run.js";
import { tryQtNativeCheckerReset } from "./qt-native-checker-reset.js";
import { tryQtNativeWarning } from "./qt-native-warning.js";
import { tryQtNativeMenu } from "./qt-native-menus.js";
import { tryQtNativePageButton } from "./qt-native-navigation-buttons.js";
import { tryQtNativeAuxiliary } from "./qt-native-auxiliary.js";
import { tryQtNativeField, tryQtNativeFillFields } from "./qt-native-public-fields.js";
import { executeQtNativeOperation, isQtNativeOperation, type QtNativeExecutorDependencies } from "./qt-native-executor.js";
import { tryQtNativeSave } from "./qt-native-save.js";
import { executeQtNativeUstvaStep } from "./qt-native-ustva-direct.js";
import { tryProfiledAdd } from "./table-profiled-add.js";
import { executeUstvaOperation, isUstvaOperation, type NestedApiExecutor } from "./ustva-executor.js";

const profiles = [
  "checker_run", "save", "table_add", "table_add_rows", "menu", "menu_close", "checker_reset", "warning_popup_read",
  "toggle", "tracked_set_value", "window_close", "dismiss", "click",
] as const satisfies readonly SseApiOperation[];
type ProfiledOperation = typeof profiles[number];
function isProfiled(operation: SseApiOperation): operation is ProfiledOperation {
  return profiles.some(value => value === operation);
}

/** Only validated public arguments reach these routes. A result, including a refusal, is always terminal. */
export function createQtNativeRouting(
  config: SseApiServerConfig, profile: ProductProfile,
  dependencies: QtNativeExecutorDependencies & { telemetry?: ExecutionTelemetry },
  finish: (result: WorkerResult, refs?: Record<string, string>) => WorkerResult,
) {
  const enabled = !!(dependencies.qtNativeClient || dependencies.qtNativeClientFor);
  const measure = <T>(run: () => Promise<T>) => dependencies.telemetry?.enabled ? dependencies.telemetry.runQtNative(run) : run();

  async function direct(operation: SseApiOperation, args: Record<string, unknown>, timeoutMs: number | undefined,
    signal: AbortSignal | undefined, internalUstvaPage: boolean, execute: NestedApiExecutor) {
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
      if (ms < 1 || signal?.aborted) throw new Error("Native operation deadline exceeded.");
      return ms;
    };
    const append = operation === "table_add" || operation === "table_add_rows";
    const focuslessOnly = append && args.focuslessOnly === true;
    if (append) delete args.focuslessOnly;
    if (enabled) {
      const run = () => operation === "checker_run" ? tryQtNativeCheckerRun(args, dependencies, budget, signal, profile)
        : operation === "checker_reset" ? tryQtNativeCheckerReset(args, dependencies, budget, signal, profile)
        : operation === "click" ? tryQtNativePageButton(args, dependencies, budget, signal, profile)
        : operation === "warning_popup_read" ? tryQtNativeWarning(args, dependencies, budget, signal, profile)
        : operation === "menu" || operation === "menu_close" ? tryQtNativeMenu(operation, args, dependencies, budget, signal, profile)
        : operation === "window_close" || operation === "dismiss" ? tryQtNativeAuxiliary(operation, args, dependencies, budget, signal, profile)
        : operation === "toggle" || operation === "tracked_set_value" ? tryQtNativeField(operation, args, dependencies, budget, signal, profile)
        : operation === "save" ? tryQtNativeSave(args, dependencies, budget, signal, profile)
        : tryProfiledAdd(operation, args, profile.pageObjectsCatalog, dependencies, remaining, signal);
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
  return { direct, profiled, isProfiled, fillFields };
}
