import { projectCaseChanges, projectCaseChecker } from "./case-insight-projection.js";
import { CaseModelShapeError } from "./case-model-projection.js";
import { caseBranchLocked, readCaseModel } from "./qt-native-case-model.js";
import { QtNativeTransportError } from "./qt-native-client.js";
import { pageReader, type PageRead } from "./qt-native-extra-common.js";
import { verifyQtCaseBinding } from "./qt-native-ustva-case.js";

function check(valid: unknown): asserts valid {
  if (!valid) throw new QtNativeTransportError("Die Antwort des Fallmodells ist unvollständig.", "native-contract");
}

/**
 * The session objects behind the pages are read inside the program's process,
 * the way its own windows read them: as they stand. Nothing is checked again,
 * opened or undone.
 */
async function readCaseInsight(read: PageRead, args: Readonly<Record<string, unknown>>, part: "checker" | "changes") {
  if (!read.client.extensionsAvailable.caseInsight) {
    throw new QtNativeTransportError("Die geladene Qt-Brücke liest Prüfer und Rückgängig-Liste des Fallmodells nicht.", "native-unsupported");
  }
  const { outline, title } = await readCaseModel(read, args, []);
  const result = await requestInsight(read, title, part);
  return { outline, result };
}

const METADATA = {
  fileStatus: "caseFileStatus", contentVersions: "caseContentVersions", fileVersion: "caseFileVersion",
  navigationSettings: "caseNavigationSettings",
} as const;
type Metadata = keyof typeof METADATA;

async function requestInsight(read: PageRead, title: string, part: "checker" | "changes" | Metadata) {
  const { client, signal } = read;
  const { pid, hwnd } = client.binding;
  const { result, durationMs } = await client.request("case_insight",
    { expectedRootHwnd: hwnd, expectedPid: pid, title, checker: part === "checker", changes: part === "changes",
      ...(part in METADATA && { metadata: part }) }, read.budget(), signal);
  read.nativeDurationMs += durationMs;
  if (result.ok !== true) {
    throw new QtNativeTransportError(typeof result.error === "string" ? result.error : "Das Fallmodell konnte nicht gelesen werden.",
      typeof result.code === "string" && /^[a-z-]{1,40}$/u.test(result.code) ? result.code : "native-incomplete");
  }
  check(result.controllerBound === true && result.mutationAttempted === false && result.caseInsightProtocol === 1
    && result.pid === pid && result.hwnd === hwnd);
  return result;
}

// Metadata has no page references. The title and window binding suffice.
async function readMetadata(read: PageRead, args: Readonly<Record<string, unknown>>, part: Metadata) {
  const { client, signal } = read;
  const offered = client.extensionsAvailable;
  if (!offered.caseInsight || !offered[METADATA[part]]) {
    throw new QtNativeTransportError("Die geladene Qt-Brücke liest die angeforderten Falldaten nicht.", "native-unsupported");
  }
  const context = await verifyQtCaseBinding(client, args, read.budget(), signal, read.profile);
  read.nativeDurationMs += context.nativeDurationMs;
  const result = await requestInsight(read, context.title, part);
  check(result[METADATA[part] + "Protocol"] === 1);
  return result;
}

export const executeQtNativeCaseNavigationSettings = pageReader(async (read, args) => {
  const { autoActivateOnGoto, filterItemActiveByDefault, availableFilterSet, storeCurrentNode } =
    await readMetadata(read, args, "navigationSettings");
  const settings = { autoActivateOnGoto, filterItemActiveByDefault, availableFilterSet, storeCurrentNode };
  check(Object.values(settings).every(value => typeof value === "boolean"));
  return { ok: true, ...settings };
});

export const executeQtNativeCaseFileStatus = pageReader(async (read, args) => {
  const { newFile, importedFile, readOnly } = await readMetadata(read, args, "fileStatus");
  check(typeof newFile === "boolean" && typeof importedFile === "boolean" && typeof readOnly === "boolean");
  return { ok: true, newFile, importedFile, readOnly };
});

const isVersionPart = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 65535;

export const executeQtNativeCaseFileVersion = pageReader(async (read, args) => {
  const { majorVersion, minorVersion, techVersion } = await readMetadata(read, args, "fileVersion");
  check(isVersionPart(majorVersion) && isVersionPart(minorVersion) && isVersionPart(techVersion));
  return { ok: true, majorVersion, minorVersion, techVersion };
});

const isVersion = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 64 && /^\d+(?:\.\d+)*$/u.test(value);

export const executeQtNativeCaseContentVersions = pageReader(async (read, args) => {
  const { contentVersion, ericVersion } = await readMetadata(read, args, "contentVersions");
  check(isVersion(contentVersion) && isVersion(ericVersion));
  return { ok: true, contentVersion, ericVersion };
});

function projected<T>(project: () => T): T {
  try {
    return project();
  } catch (error) {
    if (error instanceof CaseModelShapeError) throw new QtNativeTransportError(error.message, "native-contract");
    throw error;
  }
}
/** A page inside a transmission area is named, and marked as one that stays closed. */
const marked = <T extends { navigationPath?: string[] }>(entry: T) =>
  ({ ...entry, ...(entry.navigationPath && caseBranchLocked(entry.navigationPath) && { gesperrt: true }) });

export const executeQtNativeCaseChecker = pageReader(async (read, args) => {
  const { outline, result } = await readCaseInsight(read, args, "checker");
  const checker = projected(() => projectCaseChecker(result.checker, outline.pages));
  const messages = checker.messages.map(message => ({ ...message, targets: message.targets.map(marked) }));
  return { ok: true, modelVersion: checker.modelVersion, state: checker.state, ...(checker.stateMessage && { stateMessage: checker.stateMessage }),
    count: messages.length, messages };
});

export const executeQtNativeCaseChanges = pageReader(async (read, args) => {
  const { outline, result } = await readCaseInsight(read, args, "changes");
  check(typeof result.canUndo === "boolean" && typeof result.canRedo === "boolean");
  const { changes, redo } = projected(() => projectCaseChanges(result.changes, outline.pages));
  return { ok: true, canUndo: result.canUndo, canRedo: result.canRedo, count: changes.length, changes: changes.map(marked),
    redoCount: redo.length, redo: redo.map(marked) };
});
