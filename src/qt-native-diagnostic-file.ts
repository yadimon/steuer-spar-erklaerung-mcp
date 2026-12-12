import { createHash, randomUUID } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { link, lstat, open, realpath, stat } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { sameFileIdentity, sameFileState } from "./file-identity.js";
import { MAX_JSON_FILE_BYTES } from "./json-files.js";
import { removeOwnedFilePrefix } from "./owned-file.js";
import { QtNativeTransportError } from "./qt-native-client.js";

type Destination = { path: string; directory: string; identity: BigIntStats };
const failure = (message: string, kind = "write-failed", published = false) =>
  new QtNativeTransportError(message, kind, published);
const exists = () => failure("Zieldatei existiert bereits. Für jedes Segment eine neue resultRef verwenden.", "exists");

/** Resolve the configured results path and reject an occupied name before
 * acquiring a Qt session. lstat also catches a dangling link at the target. */
export async function diagnosticDestination(args: Readonly<Record<string, unknown>>, extension: ".json" | ".png"): Promise<Destination | undefined> {
  if ("expectedOutputHashBefore" in args) throw failure("Überschreiben ist für Diagnose-Segmente gesperrt.", "blocked");
  if ("resultRef" in args) throw failure("Unaufgelöste resultRef.", "bad-args");
  if (args.path === undefined) return;
  const path = args.path;
  if (typeof path !== "string" || !isAbsolute(path) || extname(path).toLowerCase() !== extension)
    throw failure(`Das Ziel muss eine ${extension}-Datei sein.`, "bad-args");
  const directory = await realpath(dirname(path)).catch(() => undefined);
  if (!directory) throw failure("Der Zielordner wurde nicht gefunden.", "not-found");
  const identity = await stat(directory, { bigint: true });
  if (!identity.isDirectory()) throw failure("Der Zielordner wurde nicht gefunden.", "not-found");
  const occupied = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw failure("Das Ziel lässt sich nicht prüfen.");
    return undefined;
  });
  if (occupied) throw exists();
  return { path: join(directory, basename(path)), directory, identity };
}

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex").toUpperCase();

/** Publish a complete, flushed sibling in one no-replace filesystem operation.
 * rename() can replace a competing file. Never unlink the public destination,
 * even if its identity or bytes change before the final readback. */
export async function publishDiagnostic(target: Destination, bytes: Buffer, budget: () => number) {
  if (bytes.length > MAX_JSON_FILE_BYTES) throw failure("Die Datei überschreitet die Prüfgrenze.", "output-limit");
  const { directory, identity, path } = target;
  const verifyParent = async () => {
    const current = await lstat(directory, { bigint: true });
    if (!current.isDirectory() || !sameFileIdentity(identity, current) || await realpath(directory) !== directory)
      throw failure("Der Zielordner wurde ersetzt.");
  };
  const temporary = join(directory, `.sse-diagnostic-${randomUUID()}.tmp`);
  const expected = hash(bytes);
  let owned: BigIntStats | undefined, published = false;
  try {
    await verifyParent();
    budget();
    const stage = await open(temporary, "wx+", 0o600);
    try {
      owned = await stage.stat({ bigint: true });
      await stage.writeFile(bytes);
      await stage.sync();
    } finally { await stage.close(); }
    await verifyParent();
    const ready = await lstat(temporary, { bigint: true });
    if (!ready.isFile() || !sameFileIdentity(ready, owned) || ready.size !== BigInt(bytes.length))
      throw failure("Die vorbereitete Datei wurde verändert.");
    budget();
    await link(temporary, path);
    published = true;
    const output = await open(path, "r");
    try {
      const before = await output.stat({ bigint: true });
      if (!before.isFile() || !sameFileIdentity(owned, before) || before.size !== BigInt(bytes.length))
        throw failure("Die Datei wurde ersetzt.", "output-changed", true);
      const content = Buffer.alloc(bytes.length);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await output.read(content, offset, bytes.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== bytes.length || hash(content) !== expected || !sameFileState(before, await output.stat({ bigint: true }))
        || !sameFileState(before, await lstat(path, { bigint: true })))
        throw failure("Die gespeicherte Datei ist nicht stabil.", "output-changed", true);
    } finally { await output.close(); }
    return expected;
  } catch (error) {
    if (error instanceof QtNativeTransportError) throw error;
    if ((error as NodeJS.ErrnoException).code === "EEXIST" && !published) throw exists();
    throw failure("Diagnoseartefakt konnte nicht sicher geschrieben werden.", "write-failed", published);
  } finally {
    if (owned && !(await removeOwnedFilePrefix(temporary, owned, bytes)).removed)
      throw failure("Die temporäre Datei konnte nicht sicher entfernt werden.", "write-failed", published);
  }
}
