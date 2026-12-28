import assert from "node:assert/strict";
import { readModelPages } from "./live-case-page-batches.mjs";

export async function verifyActivation(call, refused, hwnd, outline) {
  const flags = await readModelPages(call, "case_page_activation", hwnd, outline);
  const byPath = new Map(flags.map(page => [page.path, page]));
  const filters = outline.pages.filter(page => !page.gesperrt && page.content === "filter");
  const items = (await readModelPages(call, "case_read", hwnd, outline, filters)).flatMap(page => page.items);
  const offered = items.filter(item => byPath.has(item.path));
  assert(offered.length > 0, "Der Themenfilter muss Seiten der Gliederung wiedergeben.");
  for (const item of offered) {
    const page = byPath.get(item.path);
    assert.deepEqual([page.active, page.deactivatable], [item.active, item.deactivatable]);
  }
  for (const key of ["explicitFilterItem", "deactivatable"]) {
    assert.deepEqual(new Set(flags.map(page => page[key])), new Set([true, false]), key);
  }
  assert(flags.every(page => typeof page.pathActive === "boolean" && typeof page.active === "boolean"));
  const locked = outline.pages.find(page => page.gesperrt);
  await refused("case_page_activation", { hwnd, paths: [flags[0].path, locked.path] }, "blocked");
  await refused("case_page_activation", { hwnd, paths: ["/.tdlNoSuchPageInAnyCase"] }, "not-found");
  return offered;
}
