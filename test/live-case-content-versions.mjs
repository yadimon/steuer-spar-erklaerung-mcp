import assert from "node:assert/strict";

export async function readContentVersions(call, hwnd) {
  const result = await call("case_content_versions", { hwnd });
  assert.equal(result.backend, "qt");
  assert.match(result.contentVersion, /^\d+(?:\.\d+)*$/u);
  assert.match(result.ericVersion, /^\d+(?:\.\d+)+$/u);
  assert.deepEqual(["fileName", "path", "title", "pages", "messages"].filter(key => key in result), []);
  return [result.contentVersion, result.ericVersion];
}
