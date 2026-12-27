/** A failed request. With a review on screen it is a notice: it must not
 *  replace the review. */
export interface RequestFailure {
  message: string;
  /** The server did not answer, as opposed to answering with an error. */
  unreachable: boolean;
}

interface AsyncState {
  loading: boolean;
  /** The pending view being loaded, until it is on screen or fails. Null when
   *  idle and in the other launch modes. */
  requestedStaged: boolean | null;
  loadError: LoadFailure | null;
  exporting: boolean;
  exportError: RequestFailure | null;
}

export interface LoadFailure extends RequestFailure {
  /** The pending view that could not be loaded; null in the other modes. */
  staged: boolean | null;
}

export type AsyncAction =
  | { type: "LOAD_START"; staged: boolean | null }
  | { type: "LOAD_SUCCESS" }
  | { type: "LOAD_ERROR"; error: RequestFailure }
  | { type: "EXPORT_START" }
  | { type: "EXPORT_SUCCESS" }
  | { type: "EXPORT_ERROR"; error: RequestFailure };

export const INITIAL_ASYNC_STATE: AsyncState = {
  loading: true,
  requestedStaged: null,
  loadError: null,
  exporting: false,
  exportError: null,
};

export function asyncReducer(state: AsyncState, action: AsyncAction): AsyncState {
  switch (action.type) {
    case "LOAD_START":
      // The notices stay during a retry, so they do not flicker.
      return { ...state, loading: true, requestedStaged: action.staged };
    case "LOAD_SUCCESS":
      return { ...state, loading: false, requestedStaged: null, loadError: null };
    case "LOAD_ERROR":
      return {
        ...state,
        loading: false,
        requestedStaged: null,
        loadError: { ...action.error, staged: state.requestedStaged },
      };
    case "EXPORT_START":
      return { ...state, exporting: true };
    case "EXPORT_SUCCESS":
      // The server is back and the work is saved: a failed load is old news.
      return { ...state, exporting: false, exportError: null, loadError: null };
    case "EXPORT_ERROR":
      return { ...state, exporting: false, exportError: action.error };
  }
}
