import { performance } from "node:perf_hooks";
import { DEFAULT_OPERATION_TIMEOUT_MS, MAX_WORKSPACE_PDF_BYTES, type SseApiOperation, type WorkerResult } from "./api-contract.js";
import { ExecutorArgumentError, operationError } from "./executor-errors.js";
import {
  assertResourceWriteBoundary,
  formatResourceReference,
  resolveResourceReference,
  type ResourceArea,
  type ResourceRoots,
  type ResolvedResourceReference,
} from "./resources.js";
import { runScenario, type ScenarioExecutor } from "./scenario.js";
import { decodeWorkspaceUtf8, listWorkspaceFilesBounded, readWorkspaceBytes, writeWorkspaceText } from "./workspace.js";
import { extractWorkspaceDocument } from "./workspace-document.js";
import { assertInstalledLetterPath, installedLetterDirectory } from "./product-letters.js";
import { PRODUCT_LETTER_FILENAME } from "./operation-schema-primitives.js";
import type { ProductProfile } from "./product-profiles.js";

const WORKSPACE_EXECUTOR_OPERATIONS = [
  "workspace_file_list",
  "workspace_file_read_text",
  "workspace_file_write_text",
  "scenario_run",
] as const satisfies readonly SseApiOperation[];
type WorkspaceExecutorOperation = typeof WORKSPACE_EXECUTOR_OPERATIONS[number];

export function isWorkspaceExecutorOperation(
  operation: SseApiOperation,
): operation is WorkspaceExecutorOperation {
  return (WORKSPACE_EXECUTOR_OPERATIONS as readonly SseApiOperation[]).includes(operation);
}

function resourceArgument(
  roots: ResourceRoots,
  ref: string,
  area: unknown,
  defaultArea: ResourceArea,
  allowedAreas: readonly ResourceArea[],
): ResolvedResourceReference {
  if (ref.includes(":")) {
    if (area !== undefined) {
      throw new ExecutorArgumentError("'area' darf nicht zusammen mit einer vollstaendigen Ressourcenreferenz stehen.");
    }
    return resolveResourceReference(roots, ref, allowedAreas);
  }
  const selectedArea = area === undefined ? defaultArea : String(area);
  if (!allowedAreas.includes(selectedArea as ResourceArea)) {
    throw new ExecutorArgumentError(`Ressourcenbereich '${selectedArea}' ist fuer diesen Aufruf nicht erlaubt.`);
  }
  return resolveResourceReference(roots, formatResourceReference(selectedArea as ResourceArea, ref), allowedAreas);
}

export interface WorkspaceExecutorContext {
  roots: ResourceRoots;
  profile: ProductProfile;
  worker: ScenarioExecutor;
  nativeProductInfo?: (timeoutMs: number, signal?: AbortSignal) => Promise<WorkerResult | undefined>;
  workspaceDir: string;
  resultDir: string;
  timeoutMs: number | undefined;
  signal?: AbortSignal;
  execute: ScenarioExecutor;
  redactPaths: <T>(value: T) => T;
  /** Interne Testuhr fuer deterministische synchrone Deadline-Grenzen. */
  now?: () => number;
}

export async function executeWorkspaceOperation(
  operation: WorkspaceExecutorOperation,
  args: Record<string, unknown>,
  context: WorkspaceExecutorContext,
): Promise<WorkerResult> {
  const { roots, workspaceDir, resultDir, timeoutMs, signal, execute, redactPaths } = context;
  const now = context.now ?? (() => performance.now());
  const effectiveTimeoutMs = timeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS;
  const startedAt = now();
  const stopped = (activity: string): WorkerResult | undefined => {
    if (signal?.aborted) return operationError(`API-Client hat ${activity} abgebrochen.`, "aborted");
    if (now() - startedAt >= effectiveTimeoutMs) {
      return operationError(`Zeitbudget fuer ${activity} ist aufgebraucht.`, "timeout");
    }
    return undefined;
  };
  const readResource = async (ref: string) => {
    if (!ref.startsWith("templates:") && args.area !== "templates") {
      return resourceArgument(roots, ref, args.area, "workspace", ["cases", "documents", "workspace", "results", "backups"]);
    }
    if (ref.includes(":") && args.area !== undefined) throw new ExecutorArgumentError("Vorlagenreferenz und area duerfen nicht kombiniert werden.");
    const name = ref.startsWith("templates:") ? ref.slice("templates:".length) : ref;
    if (operation === "workspace_file_list" ? name !== "." : !PRODUCT_LETTER_FILENAME.test(name)) {
      throw new ExecutorArgumentError("Der Vorlagenkatalog erwartet templates:. oder den exakten Namen eines RTF-Musterbriefs.");
    }
    if ((args.format !== undefined && args.format !== "rtf") || args.pageNumber !== undefined) {
      throw new ExecutorArgumentError("Installierte SSE-Musterbriefe werden als RTF-Klartext gelesen.");
    }
    // The public executor redacts executable paths inside configured roots.
    // Bind the directory to the raw product identity before disclosing any file.
    const remaining = () => {
      if (signal?.aborted) throw Object.assign(new Error("Vorlagenpruefung abgebrochen."), { kind: "aborted" });
      const ms = Math.floor(effectiveTimeoutMs - (now() - startedAt));
      if (ms < 1) throw Object.assign(new Error("Zeitbudget fuer die Vorlagenpruefung ist aufgebraucht."), { kind: "timeout" });
      return ms;
    };
    const native = await context.nativeProductInfo?.(remaining(), signal);
    const product = native === undefined ? await context.worker("product_info", {}, remaining(), signal) : native;
    remaining();
    const root = installedLetterDirectory(product, context.profile);
    assertInstalledLetterPath(root, name);
    return { area: "templates" as const, root, relativePath: name, ref: `templates:${name}` };
  };
  switch (operation) {
    case "workspace_file_list": {
      const ref = typeof args.ref === "string" ? args.ref : ".";
      const limit = args.limit === undefined ? 500 : Number(args.limit);
      const beforeList = stopped("die Workspace-Dateiliste");
      if (beforeList) return redactPaths(beforeList);
      const resource = await readResource(ref);
      const remainingTimeoutMs = Math.max(0, effectiveTimeoutMs - (now() - startedAt));
      const listing = await listWorkspaceFilesBounded(
        resource.root,
        resource.relativePath,
        limit,
        args.includeHashes !== false,
        {
          timeoutMs: remainingTimeoutMs,
          ...(signal ? { signal } : {}),
          ...(args.nameContains ? { nameContains: args.nameContains as string[] } : {}),
          ...(resource.area === "templates" ? { topLevelFiles: PRODUCT_LETTER_FILENAME } : {}),
        },
      );
      if (resource.area === "templates") assertInstalledLetterPath(resource.root, ".");
      return redactPaths({
        ok: true,
        ref: resource.ref,
        files: listing.files.map((file) => ({
          ...file,
          ref: resource.area === "templates" ? `templates:${file.ref}` : formatResourceReference(resource.area, file.ref),
        })),
        truncated: listing.truncated,
      });
    }
    case "workspace_file_read_text": {
      const beforeRead = stopped("das Lesen der Workspace-Textdatei");
      if (beforeRead) return redactPaths(beforeRead);
      const resource = await readResource(String(args.ref));
      if (args.pageNumber !== undefined && args.format !== "pdf-ocr") {
        throw new ExecutorArgumentError("pageNumber gehoert ausschliesslich zu format='pdf-ocr'.");
      }
      const { info, buffer } = readWorkspaceBytes(resource.root, resource.relativePath,
        args.format === "pdf-ocr" ? MAX_WORKSPACE_PDF_BYTES : undefined);
      if (resource.area === "templates") assertInstalledLetterPath(resource.root, resource.relativePath);
      if (typeof args.expectedSourceHash === "string" && args.expectedSourceHash.toLowerCase() !== info.sha256) {
        return operationError("Der SHA256 der Quelldatei stimmt nicht mehr mit expectedSourceHash überein.", "precondition-failed");
      }
      const format = resource.area === "templates" ? "rtf" : args.format;
      const document = format === "rtf" || format === "pdf-ocr"
        ? await extractWorkspaceDocument(buffer, format, Number(args.pageNumber ?? 1),
          Math.floor(effectiveTimeoutMs - (now() - startedAt)), signal)
        : { text: decodeWorkspaceUtf8(buffer) };
      const afterRead = stopped("das Lesen der Workspace-Textdatei");
      if (afterRead) return redactPaths(afterRead);
      return { ...redactPaths({ ok: true, ...info, ref: resource.ref }), ...document };
    }
    case "workspace_file_write_text": {
      // Der exklusive Schreibpfad ist auf 1 MiB begrenzt und derzeit
      // synchron. Vor dem ersten Dateizugriff wird deshalb sicher gestoppt;
      // nach einem angelegten Ziel darf kein spaeter Timeout einen Retry nahelegen.
      const beforeWrite = stopped("das Schreiben der Workspace-Textdatei");
      if (beforeWrite) return redactPaths(beforeWrite);
      const resource = resourceArgument(roots, String(args.ref), args.area, "workspace", ["workspace", "results"]);
      assertResourceWriteBoundary(roots, resource);
      const info = writeWorkspaceText(resource.root, resource.relativePath, String(args.text));
      return redactPaths({ ok: true, ...info, ref: resource.ref });
    }
    case "scenario_run": {
      const scenarioResource = resourceArgument(roots, String(args.scenarioRef), undefined, "workspace", ["workspace"]);
      const resultResource = typeof args.resultRef === "string"
        ? resourceArgument(roots, args.resultRef, undefined, "results", ["results"])
        : undefined;
      const scenarioResult = await runScenario(
        workspaceDir,
        resultDir,
        scenarioResource.relativePath,
        resultResource?.relativePath,
        timeoutMs,
        signal,
        execute,
      );
      const stableResultRef = resultResource?.ref ??
        (typeof scenarioResult.resultRef === "string"
          ? formatResourceReference("results", scenarioResult.resultRef)
          : undefined);
      return redactPaths({
        ...scenarioResult,
        scenarioRef: scenarioResource.ref,
        ...(stableResultRef ? { resultRef: stableResultRef } : {}),
      });
    }
  }
}
