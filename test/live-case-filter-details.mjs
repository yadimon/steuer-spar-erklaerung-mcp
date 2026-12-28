import assert from "node:assert/strict";
import { readModelPages } from "./live-case-page-batches.mjs";

export async function verifyFilterDetails(call, refused, hwnd, outline, items) {
  const details = await readModelPages(call, "case_filter_details", hwnd, outline);
  const byPath = new Map(details.map(page => [page.path, page]));
  for (const key of ["filterCaption", "filterDescription", "interviewQuestion"]) {
    assert(details.every(page => typeof page[key] === "string"), key);
    assert(details.some(page => page[key].trim().length > 0), "Der Themenfilter liefert " + key);
  }
  for (const item of items) {
    assert.equal(byPath.get(item.path).filterCaption, item.caption);
  }
  const locked = outline.pages.find(page => page.gesperrt);
  await refused("case_filter_details", { hwnd, paths: [locked.path] }, "blocked");
  await refused("case_filter_details", { hwnd, paths: ["/.tdlNoSuchPageInAnyCase"] }, "not-found");
}
