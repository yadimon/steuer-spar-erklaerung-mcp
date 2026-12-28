import assert from "node:assert/strict";

// The sample carries the import flag. Copying it or leaving an unsaved note preserves its origin.
export async function verifyCaseFileStatus(call, hwnd, unsaved, heading) {
  const result = await call("case_file_status", { hwnd });
  assert.deepEqual([result.backend, result.newFile, result.importedFile, result.readOnly], ["qt", false, true, false]);
  assert.deepEqual(["fileName", "path", "caseRef", "title", "pages"].filter(key => key in result), []);
  const after = await call("ui_state", { hwnd });
  assert.deepEqual([after.ungespeichert, after.heading], [unsaved, heading]);
}
