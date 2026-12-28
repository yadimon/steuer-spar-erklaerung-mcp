import assert from "node:assert/strict";
import { readModelPages } from "./live-case-page-batches.mjs";

export async function verifyPageTopics(call, refused, hwnd, outline) {
  const pages = await readModelPages(call, "case_page_topics", hwnd, outline);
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
