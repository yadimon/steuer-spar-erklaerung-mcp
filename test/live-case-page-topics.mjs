import assert from "node:assert/strict";

export async function verifyPageTopics(call, refused, hwnd, outline) {
  const free = outline.pages.filter(page => !page.gesperrt);
  const pages = [];
  for (let i = 0; i < free.length; i += 20) {
    const paths = free.slice(i, i + 20).map(page => page.path);
    const batch = await call("case_page_topics", { hwnd, paths });
    assert.deepEqual([batch.backend, batch.current, batch.count], ["qt", outline.current, paths.length]);
    assert.deepEqual(batch.pages.map(page => page.path), paths);
    pages.push(...batch.pages);
  }
  for (const key of ["helpTopic", "guideTopic", "sectionName"]) {
    assert(pages.every(page => typeof page[key] === "string"), key);
    assert(pages.some(page => page[key].length > 0), "Der Musterfall nennt " + key);
  }
  const locked = outline.pages.find(page => page.gesperrt);
  await refused("case_page_topics", { hwnd, paths: [locked.path] }, "blocked");
  await refused("case_page_topics", { hwnd, paths: ["/.tdlNoSuchPageInAnyCase"] }, "not-found");
  const reversed = pages.slice(0, 3).reverse();
  const again = await call("case_page_topics", { hwnd, paths: reversed.map(page => page.path) });
  assert.deepEqual(again.pages, reversed);
}
