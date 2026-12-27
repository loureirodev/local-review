import { afterEach, expect, test } from "bun:test";
import { addDraft, hasDrafts, removeDraft } from "./drafts";

afterEach(() => {
  removeDraft("a");
  removeDraft("b");
});

test("an editor counts from when it is added until it is removed", () => {
  expect(hasDrafts()).toBe(false);
  addDraft("a");
  expect(hasDrafts()).toBe(true);
  removeDraft("a");
  expect(hasDrafts()).toBe(false);
});

test("closing one of two editors leaves the other", () => {
  addDraft("a");
  addDraft("b");
  removeDraft("a");
  expect(hasDrafts()).toBe(true);
  removeDraft("b");
  expect(hasDrafts()).toBe(false);
});
