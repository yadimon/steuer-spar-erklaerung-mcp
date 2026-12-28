import assert from "node:assert/strict";

// Read the same pages before and after the tour through the program.
export async function pageStatus(call, hwnd, offered, current) {
  const states = [];
  for (let index = 0; index < offered.length; index += 20) {
    const batch = offered.slice(index, index + 20);
    const paths = batch.map(page => page.path);
    const result = await call("case_page_status", { hwnd, paths });
    assert.deepEqual([result.backend, result.current, result.count], ["qt", current, paths.length]);
    assert.deepEqual(result.pages.map(({ path, kind, navigationPath }) => [path, kind, navigationPath]),
      batch.map(({ path, kind, navigationPath }) => [path, kind, navigationPath]));
    for (const page of result.pages) {
      assert.deepEqual([typeof page.visited, typeof page.markedReady, typeof page.markedUnready, "content" in page],
        ["boolean", "boolean", "boolean", false]);
    }
    states.push(...result.pages);
  }
  return states;
}

export async function verifyVisits(call, refused, hwnd, offered, before, toured, locked) {
  const after = await pageStatus(call, hwnd, offered, toured.current);
  assert.deepEqual(after.map(({ visited, ...rest }) => rest), before.map(({ visited, ...rest }) => rest),
    "Der Rundgang aendert keine ausdrueckliche Markierung.");
  assert(after.some((page, i) => page.visited && !before[i].visited), "Eine erstmals geoeffnete Seite gilt nun als besucht.");
  assert.deepEqual(after.filter((page, i) => !page.visited && before[i].visited), []);
  assert(after.filter(page => page.markedUnready).length <= toured.summary.markedUnready);
  await refused("case_page_status", { hwnd, paths: [offered[0].path, locked.path] }, "blocked");
  await refused("case_page_status", { hwnd, paths: [offered[0].path, "/.tdlNoSuchPageInAnyCase"] }, "not-found");
}
