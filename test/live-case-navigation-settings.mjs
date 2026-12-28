import assert from "node:assert/strict";

export async function navigationSettings(call, hwnd) {
  const result = await call("case_navigation_settings", { hwnd });
  assert.equal(result.backend, "qt");
  const { autoActivateOnGoto, filterItemActiveByDefault, availableFilterSet, storeCurrentNode } = result;
  const settings = { autoActivateOnGoto, filterItemActiveByDefault, availableFilterSet, storeCurrentNode };
  assert(Object.values(settings).every(value => typeof value === "boolean"));
  assert.deepEqual(["title", "path", "pages", "messages", "changes"].filter(key => key in result), []);
  return settings;
}
