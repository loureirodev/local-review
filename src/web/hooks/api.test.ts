import { afterEach, expect, spyOn, test } from "bun:test";
import type { ReviewState } from "@shared/types";
import { HttpError, submitReview, UnreachableError } from "./api";

const review: ReviewState = { timestamp: "", source: { type: "agent" }, files: [] };
const fetchSpy = spyOn(globalThis, "fetch");
afterEach(() => {
  fetchSpy.mockReset();
});

const failure = () =>
  submitReview(review, "/repo/review.xml").then(
    () => null,
    (err) => err,
  );

test("no answer is unreachable", async () => {
  fetchSpy.mockRejectedValue(new TypeError("Failed to fetch"));
  const err = await failure();
  expect(err).toBeInstanceOf(UnreachableError);
  expect(err.message).toBe("Failed to fetch");
});

test("an error response carries the server's message", async () => {
  fetchSpy.mockResolvedValue(Response.json({ error: "EACCES" }, { status: 500 }));
  const err = await failure();
  expect(err).toBeInstanceOf(HttpError);
  expect(err.message).toBe("EACCES");
});

test("a response that is not JSON is still an answer", async () => {
  fetchSpy.mockResolvedValue(new Response("<html>"));
  const err = await failure();
  expect(err).toBeInstanceOf(Error);
  expect(err).not.toBeInstanceOf(UnreachableError);
});
