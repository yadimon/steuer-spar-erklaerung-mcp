import assert from "node:assert/strict";
import { readModelPages } from "./live-case-page-batches.mjs";

export async function verifyExplanations(call, refused, hwnd, outline) {
  const pages = await readModelPages(call, "case_explanations", hwnd, outline);
  for (const page of pages) {
    assert.deepEqual([typeof page.explanationPossible, typeof page.hasExplanation], ["boolean", "boolean"]);
    assert.equal("explanation" in page, page.hasExplanation);
    assert.equal("note" in page || "fields" in page, false);
  }
  assert(pages.some(page => page.explanationPossible), "Der Musterfall bietet Seiten fuer Erlaeuterungen.");
  assert.deepEqual(pages.filter(page => page.hasExplanation && typeof page.explanation !== "string"), []);
  const locked = outline.pages.find(page => page.gesperrt);
  await refused("case_explanations", { hwnd, paths: [pages[0].path, locked.path] }, "blocked");
  await refused("case_explanations", { hwnd, paths: ["/.tdlNoSuchPageInAnyCase"] }, "not-found");
  return pages;
}

export async function verifyWrittenExplanations(call, refused, hwnd, outline) {
  const pages = await verifyExplanations(call, refused, hwnd, outline);
  const written = pages.filter(page => page.hasExplanation);
  assert(written.length > 0 && written.every(page => page.explanation.trim().length > 0),
    "Der Einkommensteuer-Musterfall muss ausgefuellte Erlaeuterungen liefern.");
  assert.deepEqual(await readModelPages(call, "case_explanations", hwnd, outline, written), written);
}
