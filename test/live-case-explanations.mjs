import assert from "node:assert/strict";

export async function verifyExplanations(call, refused, hwnd, outline) {
  const free = outline.pages.filter(page => !page.gesperrt);
  const pages = [];
  for (let i = 0; i < free.length; i += 20) {
    const paths = free.slice(i, i + 20).map(page => page.path);
    const batch = await call("case_explanations", { hwnd, paths });
    assert.deepEqual([batch.backend, batch.current, batch.count], ["qt", outline.current, paths.length]);
    assert.deepEqual(batch.pages.map(page => page.path), paths);
    pages.push(...batch.pages);
  }
  for (const page of pages) {
    assert.deepEqual([typeof page.explanationPossible, typeof page.hasExplanation], ["boolean", "boolean"]);
    assert.equal("explanation" in page, page.hasExplanation);
    assert.equal("note" in page || "fields" in page, false);
  }
  assert(pages.some(page => page.explanationPossible), "Der Musterfall bietet Seiten fuer Erlaeuterungen.");
  assert.deepEqual(pages.filter(page => page.hasExplanation && typeof page.explanation !== "string"), []);
  const locked = outline.pages.find(page => page.gesperrt);
  await refused("case_explanations", { hwnd, paths: [free[0].path, locked.path] }, "blocked");
  await refused("case_explanations", { hwnd, paths: ["/.tdlNoSuchPageInAnyCase"] }, "not-found");
  return pages;
}
