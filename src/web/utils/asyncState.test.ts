import { describe, expect, test } from "bun:test";
import { type AsyncAction, asyncReducer, INITIAL_ASYNC_STATE } from "./asyncState";

const run = (...actions: AsyncAction[]) => actions.reduce(asyncReducer, INITIAL_ASYNC_STATE);

const stopped = { message: "Failed to fetch", unreachable: true };
const rejected = { message: "EACCES", unreachable: false };
const failed: AsyncAction[] = [
  { type: "LOAD_SUCCESS" },
  { type: "EXPORT_START" },
  { type: "EXPORT_ERROR", error: stopped },
];

describe("asyncReducer", () => {
  test("a failed export leaves the load error alone", () => {
    expect(run(...failed)).toEqual({
      loading: false,
      requestedStaged: null,
      loadError: null,
      exporting: false,
      exportError: stopped,
    });
  });

  test("a retry keeps the notice until it succeeds", () => {
    const retrying = run(...failed, { type: "EXPORT_START" });
    expect(retrying).toMatchObject({ exporting: true, exportError: stopped });
    expect(asyncReducer(retrying, { type: "EXPORT_SUCCESS" })).toMatchObject({
      exporting: false,
      exportError: null,
    });
  });

  test("a retry that fails shows the latest error", () => {
    const state = run(
      ...failed,
      { type: "EXPORT_START" },
      { type: "EXPORT_ERROR", error: rejected },
    );
    expect(state).toMatchObject({ exporting: false, exportError: rejected });
  });

  test("a failed load tells which view it was and keeps any failed export", () => {
    const loadError = { ...stopped, staged: true };
    const loading = run(...failed, { type: "LOAD_START", staged: true });
    expect(loading).toMatchObject({ loading: true, requestedStaged: true });
    const state = asyncReducer(loading, { type: "LOAD_ERROR", error: stopped });
    expect(state).toEqual({
      loading: false,
      requestedStaged: null,
      loadError,
      exporting: false,
      exportError: stopped,
    });
    const retrying = asyncReducer(state, { type: "LOAD_START", staged: true });
    expect(retrying.loadError).toEqual(loadError);
    // The view loading says nothing about the export.
    expect(asyncReducer(retrying, { type: "LOAD_SUCCESS" })).toMatchObject({
      requestedStaged: null,
      loadError: null,
      exportError: stopped,
    });
    expect(asyncReducer(state, { type: "EXPORT_SUCCESS" })).toMatchObject({
      loadError: null,
      exportError: null,
    });
  });

  test("a failed load outside the pending mode has no view", () => {
    expect(
      run({ type: "LOAD_START", staged: null }, { type: "LOAD_ERROR", error: rejected }),
    ).toMatchObject({ loading: false, loadError: { ...rejected, staged: null } });
  });
});
