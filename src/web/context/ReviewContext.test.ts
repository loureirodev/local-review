import { describe, expect, test } from "bun:test";
import type { ReviewComment, ReviewWalkthrough } from "@shared/types";
import {
  initialState,
  type ReviewStateLocal,
  reviewReducer,
  selectShownFiles,
} from "./ReviewContext";

function withFiles(viewed: Record<string, boolean>): ReviewStateLocal {
  return {
    ...initialState,
    allFiles: Object.fromEntries(
      Object.entries(viewed).map(([path, v]) => [path, { path, viewed: v, comments: [] }]),
    ),
  };
}

const viewedOf = (state: ReviewStateLocal) =>
  Object.fromEntries(Object.values(state.allFiles).map((f) => [f.path, f.viewed]));

describe("SET_VIEWED", () => {
  const mixed = withFiles({ a: true, b: false, c: false, d: true });

  test("marks every listed file viewed, whatever its state", () => {
    const next = reviewReducer(mixed, { type: "SET_VIEWED", paths: ["a", "b", "c"], viewed: true });
    expect(viewedOf(next)).toEqual({ a: true, b: true, c: true, d: true });
  });

  test("marks every listed file not viewed and leaves the rest", () => {
    const next = reviewReducer(mixed, { type: "SET_VIEWED", paths: ["a", "b"], viewed: false });
    expect(viewedOf(next)).toEqual({ a: false, b: false, c: false, d: true });
  });

  test("ignores paths that are not review files", () => {
    const next = reviewReducer(mixed, { type: "SET_VIEWED", paths: ["zzz"], viewed: true });
    expect(viewedOf(next)).toEqual(viewedOf(mixed));
  });
});

describe("SHOW_FILES", () => {
  const show = (state: ReviewStateLocal, ...filePaths: string[]) =>
    reviewReducer(state, { type: "SHOW_FILES", filePaths });
  const comment: ReviewComment = {
    id: "1",
    filePath: "a",
    line: 1,
    side: "addition",
    body: "x",
    createdAt: "",
  };

  test("a commented file survives switching to paths without it and back", () => {
    const commented = reviewReducer(show(initialState, "a", "b"), { type: "ADD_COMMENT", comment });
    const away = show(commented, "c");
    expect(away.allFiles.a.comments).toEqual([comment]);
    expect(show(away, "a", "b").allFiles.a.comments).toEqual([comment]);
  });

  test("a viewed file survives too", () => {
    const away = show(withFiles({ a: true }), "c");
    expect(viewedOf(away)).toEqual({ a: true, c: false });
    expect(viewedOf(show(away, "a"))).toEqual({ a: true });
  });

  test("drops the untouched files that left", () => {
    expect(viewedOf(show(withFiles({ a: false, b: false }), "b"))).toEqual({ b: false });
  });

  test("only the files on screen are shown", () => {
    const away = show(withFiles({ a: true, b: true }), "b", "c");
    expect(Object.keys(away.allFiles).sort()).toEqual(["a", "b", "c"]);
    expect(Object.keys(selectShownFiles(away))).toEqual(["b", "c"]);
    expect(selectShownFiles(show(away))).toEqual({});
  });
});

test("LOAD_REVIEW keeps the walkthrough", () => {
  const walkthrough: ReviewWalkthrough = { intent: "Why", steps: [] };
  const next = reviewReducer(initialState, {
    type: "LOAD_REVIEW",
    reviewState: { timestamp: "t", source: { type: "agent" }, walkthrough, files: [] },
  });
  expect(next.walkthrough).toBe(walkthrough);
});
