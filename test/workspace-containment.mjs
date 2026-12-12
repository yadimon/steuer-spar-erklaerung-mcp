import assert from "node:assert/strict";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import {
  ensureWorkspace,
  listWorkspaceFiles,
  MAX_LIST_HASH_BYTES,
  MAX_TEXT_FILE_BYTES,
  readWorkspaceText,
  resolveWorkspacePath,
  writeWorkspaceText,
} from "../dist/workspace.js";
import { createApiExecutor } from "../dist/api-executor.js";

const temporary = mkdtempSync(join(tmpdir(), "sse-workspace-contract-"));
const root = join(temporary, "root");
const outside = join(temporary, "outside");
ensureWorkspace(root);
mkdirSync(outside);

try {
  for (const invalid of ["../escape.txt", "..\\escape.txt", "C:drive-relative.txt", "C:\\absolute.txt", "\\\\server\\share\\x", "nul\0x"]) {
    assert.throws(() => resolveWorkspacePath(root, invalid, true), /relativer Pfad|verlaesst/);
  }

  const link = join(root, "outside-link");
  symlinkSync(outside, link, "junction");
  assert.throws(() => resolveWorkspacePath(root, "outside-link/escape.txt", true), /ausserhalb/);
  assert.throws(() => resolveWorkspacePath(root, "outside-link/a/b/escape.txt", true), /ausserhalb/);
  assert.equal(existsSync(join(outside, "a")), false, "Junction darf ausserhalb keine Ordner anlegen");
  assert(!listWorkspaceFiles(root).some((entry) => entry.ref.includes("outside-link")),
    "Dateiliste darf Junctions weder verfolgen noch veroeffentlichen");

  const created = writeWorkspaceText(root, "inputs/value.txt", "eins\n");
  assert.equal(readWorkspaceText(root, "inputs/value.txt").text, "eins\n");
  assert.throws(() => writeWorkspaceText(root, "inputs/value.txt", "zwei\n"), /existiert bereits/);
  assert.equal(readWorkspaceText(root, "inputs/value.txt").info.sha256, created.sha256);
  const second = writeWorkspaceText(root, "inputs/value-v2.txt", "zwei\n");
  assert.notEqual(second.sha256, created.sha256);

  writeFileSync(join(root, "inputs", "invalid-utf8.txt"), Buffer.from([0xc3, 0x28]));
  assert.throws(
    () => readWorkspaceText(root, "inputs/invalid-utf8.txt"),
    /kein gueltiges UTF-8/,
    "Ungueltige Bytes duerfen nicht still durch Ersetzungszeichen veraendert werden",
  );
  const oversizedText = join(root, "inputs", "oversized.txt");
  writeFileSync(oversizedText, "x", "utf8");
  truncateSync(oversizedText, MAX_LIST_HASH_BYTES + 1);
  assert.throws(() => readWorkspaceText(root, "inputs/oversized.txt"), /groesser/);
  const oversizedListing = listWorkspaceFiles(root, "inputs", 500);
  const oversizedEntry = oversizedListing.find((entry) => entry.ref.endsWith("oversized.txt"));
  assert.equal(oversizedEntry?.sha256, null);
  assert.equal(oversizedEntry?.hashOmitted, true);

  writeFileSync(join(root, "a.txt"), "a");
  writeFileSync(join(root, "b.txt"), "b");
  const limited = listWorkspaceFiles(root, ".", 2);
  assert.equal(limited.length, 2);
  assert(limited.every((entry) => !isAbsolute(entry.ref) && typeof entry.sha256 === "string"));
  const withoutHashes = listWorkspaceFiles(root, ".", 2, false);
  assert(withoutHashes.every((entry) => entry.sha256 === null && entry.hashOmitted === true));
  assert.throws(() => listWorkspaceFiles(root, ".", 500, true, 1), /Ordnerlimit von 1/);
  assert.throws(() => listWorkspaceFiles(root, ".", 0), /Dateilimit.*zwischen 1 und 2000/);
  assert(readFileSync(join(root, "inputs", "value.txt"), "utf8").includes("eins"));
  const execute = createApiExecutor(
    {
      host: "127.0.0.1",
      port: 1,
      configPath: join(temporary, "config.json"),
      workspaceDir: root,
      resultDir: join(root, "results"),
    },
    async () => ({ ok: true }),
  );
  for (const limit of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN, 1.5]) {
    const invalidLimit = await execute("workspace_file_list", { limit }, 1_000);
    assert.equal(invalidLimit.ok, false);
    assert.match(invalidLimit.error, /ganze Zahl/);
  }
  const productDir = join(temporary, "Steuerjahr 2025");
  const executable = join(productDir, "SSE.exe");
  const templates = join(productDir, "vorlagen");
  mkdirSync(join(templates, "nested"), { recursive: true });
  writeFileSync(executable, "synthetic product identity fixture");
  writeFileSync(join(templates, "Antrag.rtf"), "{\\rtf1\\ansi Testbrief}");
  writeFileSync(join(templates, "notes.txt"), "not a letter");
  writeFileSync(join(templates, "nested", "Nested.rtf"), "{\\rtf1 nested}");
  linkSync(join(templates, "notes.txt"), join(templates, "Linked.rtf"));
  const product = { ok: true, profileId: "2025", profileStatus: "supported",
    defaultExecutable: { path: executable, exists: true, supported: true }, catalogCompatibility: { compatible: true } };
  const letterApi = createApiExecutor({ host: "127.0.0.1", port: 1, configPath: join(temporary, "config.json"),
    workspaceDir: root, resultDir: join(root, "results") }, async (operation) => {
    assert.equal(operation, "product_info");
    return product;
  });
  const catalogue = await letterApi("workspace_file_list", { area: "templates" });
  assert.equal(catalogue.ok, true, JSON.stringify(catalogue));
  assert.deepEqual(catalogue.files.map(file => file.ref), ["templates:Antrag.rtf"]);
  const letterArgs = { ref: catalogue.files[0].ref, expectedSourceHash: catalogue.files[0].sha256 };
  assert.equal((await letterApi("workspace_file_read_text", letterArgs)).text.trim(), "Testbrief");
  assert.equal((await letterApi("workspace_file_read_text", { ref: "templates:Linked.rtf" })).ok, false);
  assert.equal((await letterApi("workspace_file_read_text", { area: "templates", ref: "nested/Nested.rtf" })).kind, "bad-args");
  assert.equal((await letterApi("workspace_file_write_text", { ref: "templates:Other.rtf", text: "txt" })).ok, false);
  // A configured resource root can mask the executable in a public product_info
  // result. Both template operations must bind the raw verified file internally.
  const templateConfig = { host: "127.0.0.1", port: 1, configPath: join(temporary, "config.json"),
    workspaceDir: root, resultDir: join(root, "results"), caseDir: productDir };
  const observations = [];
  const fallback = [];
  const templateWorker = async (operation, args, ms) => {
    fallback.push([operation, args, ms]);
    return product;
  };
  const nativeLetters = createApiExecutor(templateConfig, templateWorker, {
    nativeProduct: async (operation, args, ms) => {
      observations.push([operation, args, ms]);
      return product;
    },
  });
  const external = await nativeLetters("product_info", {});
  assert.equal(external.defaultExecutable.path, "cases:SSE.exe");
  const directCatalogue = await nativeLetters("workspace_file_list", { ref: "templates:." }, 5000);
  assert.deepEqual(directCatalogue.files, catalogue.files);
  const directText = await nativeLetters("workspace_file_read_text", letterArgs, 5000);
  assert.equal(directText.text.trim(), "Testbrief");
  assert.equal(directText.ref, letterArgs.ref);
  assert.equal((await nativeLetters("workspace_file_read_text", { ref: "templates:Linked.rtf" }, 5000)).ok, false);
  assert.equal((await nativeLetters("workspace_file_list", { area: "templates", ref: "nested" })).kind, "bad-args");
  assert.equal((await nativeLetters("workspace_file_list", { area: "workspace" })).ok, true);
  assert.deepEqual(observations.map(([op, args]) => [op, args]), Array(4).fill(["product_info", {}]));
  assert(observations.slice(1).every(([, , ms]) => ms > 0 && ms <= 5000));
  const denied = createApiExecutor(templateConfig, templateWorker, {
    nativeProduct: async () => ({ ok: false, kind: "native-binding" }),
  });
  assert.equal((await denied("workspace_file_read_text", letterArgs)).kind, "native-binding");
  const abort = new AbortController();
  const cancelled = createApiExecutor(templateConfig, templateWorker, {
    nativeProduct: async () => { abort.abort(); return undefined; },
  });
  assert.equal((await cancelled("workspace_file_list", { area: "templates" }, 5000, abort.signal)).kind, "aborted");
  assert.deepEqual(fallback, []);
  const legacyLetters = createApiExecutor(templateConfig, templateWorker, { nativeProduct: async () => undefined });
  assert.deepEqual((await legacyLetters("workspace_file_list", { area: "templates" }, 5000)).files, catalogue.files);
  assert.equal(fallback.length, 1);
  assert.deepEqual(fallback[0].slice(0, 2), ["product_info", {}]);
  assert(fallback[0][2] > 0 && fallback[0][2] <= 5000);
  product.defaultExecutable.supported = false;
  const unavailable = await letterApi("workspace_file_read_text", letterArgs);
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.text, undefined);
  process.stdout.write("Workspace-Sandbox: Traversal, Junctions, Leselimits und exklusive Schreibziele bestanden\n");
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
