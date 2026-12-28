import assert from "node:assert/strict";

export async function readCaseFileVersion(call, hwnd) {
  const result = await call("case_file_version", { hwnd });
  assert.equal(result.backend, "qt");
  assert.deepEqual(["fileName", "path", "title", "header", "pages"].filter(key => key in result), []);
  const version = [result.majorVersion, result.minorVersion, result.techVersion];
  assert(version.every(part => Number.isInteger(part) && part >= 0 && part <= 65535));
  assert(result.majorVersion > 0);
  return version;
}
