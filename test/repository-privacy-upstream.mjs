import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

/** Validate every reviewed history reference, hashing identical Git blobs once. */
export function createReviewedUpstreamHistory(root, sources, runGit = execFileSync) {
  const objects = new Map(), hashes = new Map();
  const options = { cwd: root, windowsHide: true };
  return (lines) => {
    const bindings = lines.map((line) => {
      const match = line.endsWith(":blob:")
        ? /^([a-f0-9]{40,64}):([^:]+):blob:$/u.exec(line)
        : /^([a-f0-9]{40,64}):([^:]+):[0-9]+:/u.exec(line);
      return match && sources.has(match[2]) ? { object: `${match[1]}:${match[2]}`, path: match[2] } : null;
    });
    const pending = [...new Set(bindings.filter(Boolean).map((binding) => binding.object))]
      .filter((object) => !objects.has(object));
    if (pending.length) {
      const metadata = runGit("git", ["cat-file", "--batch-check"], {
        ...options, input: `${pending.join("\n")}\n`, encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
      });
      const rows = metadata.trimEnd().split(/\r?\n/u);
      assert.equal(rows.length, pending.length, "Every matching historical upstream reference needs object metadata.");
      rows.forEach((row, index) => {
        const match = /^([a-f0-9]{40,64}) blob ([0-9]+)$/u.exec(row);
        assert(match, "Historical upstream reference is not a readable blob.");
        assert(Number.isSafeInteger(Number(match[2])) && Number(match[2]) <= 2 * 1024 * 1024,
          "Historical upstream blob exceeds the existing read limit.");
        objects.set(pending[index], match[1]);
      });
    }
    for (const binding of bindings.filter(Boolean)) {
      const oid = objects.get(binding.object);
      if (!hashes.has(oid)) {
        const content = runGit("git", ["cat-file", "blob", oid], { ...options, maxBuffer: 2 * 1024 * 1024 });
        hashes.set(oid, createHash("sha256").update(content).digest("hex"));
      }
    }
    return lines.filter((_, index) => !bindings[index]
      || hashes.get(objects.get(bindings[index].object)) !== sources.get(bindings[index].path));
  };
}

// Scan immutable content once, retaining every path at which it was introduced.
// --objects alone would give only one name for a blob shared by several paths.
export function scanHistory(root, pattern, sources, env = process.env) {
  const options = { cwd: root, env, windowsHide: true, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 };
  const raw = execFileSync("git", [
    "log", "--all", "--full-history", "--root", "--diff-merges=separate", "--no-renames",
    "--raw", "--no-abbrev", "--format=%H", "-z",
  ], options).split("\0");
  assert.equal(raw.pop(), "", "Incomplete Git history output.");
  const byBlob = new Map();
  let revision;
  for (let i = 0; i < raw.length; i++) {
    const record = raw[i].trimStart();
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(record)) {
      revision = record;
      continue;
    }
    const change = /^:[0-7]{6} ([0-7]{6}) [a-f0-9]{40,64} ([a-f0-9]{40,64}) ([ADMT])$/u.exec(record);
    const path = raw[++i];
    assert(revision && change && path, "Unexpected Git history record.");
    const [, mode, oid, status] = change;
    if (status === "D" || mode === "160000") continue; // Deletion or gitlink, no file content.
    if (!byBlob.has(oid)) byBlob.set(oid, new Map());
    byBlob.get(oid).set(path, revision);
  }
  assert(byBlob.size > 0, "No historical files to scan.");
  const blobs = [...byBlob.keys()];
  const matches = [];
  for (let offset = 0; offset < blobs.length; offset += 300) {
    const batch = blobs.slice(offset, offset + 300);
    // Report object IDs only. Matched secrets must never appear in CI logs.
    const result = spawnSync("git", ["grep", "-l", "-I", "-i", "-P", "-e", pattern, ...batch, "--"], options);
    assert(!result.error && (result.status === 0 || result.status === 1) && !result.stderr,
      "Historical Git content scan failed.");
    if (result.status === 1) continue;
    for (const oid of result.stdout.trimEnd().split(/\r?\n/u)) {
      assert(batch.includes(oid), "Missing or unexpected Git grep result.");
      for (const [path, commit] of byBlob.get(oid)) matches.push(`${commit}:${path}:blob:`);
    }
  }
  const filter = createReviewedUpstreamHistory(root, sources,
    (command, args, opts) => execFileSync(command, args, { ...opts, env }));
  return filter(matches);
}
