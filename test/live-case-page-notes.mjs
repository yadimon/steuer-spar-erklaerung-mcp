import assert from "node:assert/strict";

/** Before writing, after a multi-line edit, from another page and after deletion. */
export async function verifyPageNote(call, hwnd, path, current, expectedNote) {
  const result = await call("case_page_notes", { hwnd, paths: [path] });
  assert.deepEqual([result.backend, result.current, result.count], ["qt", current, 1]);
  const page = result.pages[0];
  assert.deepEqual([page.path, page.notePossible, page.hasNote, "note" in page, page.note],
    [path, true, expectedNote !== undefined, expectedNote !== undefined, expectedNote]);
  assert.deepEqual(["content", "fields", "tables", "explanation"].filter(key => key in page), []);
}

export async function verifyNoteRefusals(refused, hwnd, locked, path) {
  await refused("case_page_notes", { hwnd, paths: [path, locked.path] }, "blocked");
  await refused("case_page_notes", { hwnd, paths: [path, "/.tdlNoSuchPageInAnyCase"] }, "not-found");
}
