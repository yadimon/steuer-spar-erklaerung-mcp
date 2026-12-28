import assert from "node:assert/strict";

/** Match every page to the independent outline and require the open page to stay put. */
export async function readModelPages(call, operation, hwnd, outline, selection = outline.pages.filter(page => !page.gesperrt)) {
  const pages = [];
  for (let i = 0; i < selection.length; i += 20) {
    const batch = selection.slice(i, i + 20);
    const paths = batch.map(page => page.path);
    const result = await call(operation, { hwnd, paths });
    assert.deepEqual([result.backend, result.current, result.count], ["qt", outline.current, paths.length]);
    const place = ({ path, kind, navigationPath }) => [path, kind, navigationPath];
    assert.deepEqual(result.pages.map(place), batch.map(place));
    pages.push(...result.pages);
  }
  return pages;
}
