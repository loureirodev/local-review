import type {
  DiffSource,
  FileReviewState,
  ReviewComment,
  ReviewState,
  ReviewWalkthrough,
} from "@shared/types";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  use,
  useCallback,
  useMemo,
  useReducer,
} from "react";

// ===== State =====

export interface ReviewStateLocal {
  /** Every file with a review, also those off screen: for the export and what
   *  depends on it. To display, use `shownFiles` from `useReview()`. */
  allFiles: Record<string, FileReviewState>;
  /** The files of the view on screen. */
  shownPaths: string[];
  source: DiffSource | null;
  /** Loaded with the review and written back unchanged on export. */
  walkthrough: ReviewWalkthrough | null;
}

export const initialState: ReviewStateLocal = {
  allFiles: {},
  shownPaths: [],
  source: null,
  walkthrough: null,
};

// ===== Actions =====

export type ReviewAction =
  /** The files now on screen. Others stay only while they carry work. */
  | { type: "SHOW_FILES"; filePaths: string[] }
  | { type: "SET_SOURCE"; source: DiffSource }
  | { type: "LOAD_REVIEW"; reviewState: ReviewState }
  | { type: "TOGGLE_VIEWED"; filePath: string }
  | { type: "SET_VIEWED"; paths: string[]; viewed: boolean }
  | { type: "ADD_COMMENT"; comment: ReviewComment }
  | { type: "DELETE_COMMENT"; filePath: string; commentId: string }
  | {
      type: "UPDATE_COMMENT";
      filePath: string;
      commentId: string;
      body: string;
    };

export function reviewReducer(state: ReviewStateLocal, action: ReviewAction): ReviewStateLocal {
  switch (action.type) {
    case "SET_SOURCE":
      return { ...state, source: action.source };

    case "LOAD_REVIEW": {
      const files: Record<string, FileReviewState> = {};
      for (const file of action.reviewState.files) {
        files[file.path] = file;
      }
      return {
        ...state,
        allFiles: files,
        source: action.reviewState.source,
        walkthrough: action.reviewState.walkthrough ?? null,
      };
    }

    case "SHOW_FILES": {
      const files: Record<string, FileReviewState> = {};
      for (const path of action.filePaths) {
        files[path] = state.allFiles[path] ?? {
          path,
          viewed: false,
          comments: [],
        };
      }
      // Off screen (the other pending view, or gone from the diff), but nobody
      // deleted this work: the next export must still write it.
      for (const [path, file] of Object.entries(state.allFiles)) {
        if (!files[path] && (file.viewed || file.comments.length > 0)) files[path] = file;
      }
      return { ...state, allFiles: files, shownPaths: action.filePaths };
    }

    case "TOGGLE_VIEWED": {
      const file = state.allFiles[action.filePath];
      if (!file) return state;
      return {
        ...state,
        allFiles: {
          ...state.allFiles,
          [action.filePath]: { ...file, viewed: !file.viewed },
        },
      };
    }

    case "SET_VIEWED": {
      const files = { ...state.allFiles };
      for (const path of action.paths) {
        const file = files[path];
        if (file && file.viewed !== action.viewed) files[path] = { ...file, viewed: action.viewed };
      }
      return { ...state, allFiles: files };
    }

    case "ADD_COMMENT": {
      const file = state.allFiles[action.comment.filePath];
      if (!file) return state;
      return {
        ...state,
        allFiles: {
          ...state.allFiles,
          [action.comment.filePath]: {
            ...file,
            comments: [...file.comments, action.comment],
          },
        },
      };
    }

    case "DELETE_COMMENT": {
      const file = state.allFiles[action.filePath];
      if (!file) return state;
      return {
        ...state,
        allFiles: {
          ...state.allFiles,
          [action.filePath]: {
            ...file,
            comments: file.comments.filter((c) => c.id !== action.commentId),
          },
        },
      };
    }

    case "UPDATE_COMMENT": {
      const file = state.allFiles[action.filePath];
      if (!file) return state;
      return {
        ...state,
        allFiles: {
          ...state.allFiles,
          [action.filePath]: {
            ...file,
            comments: file.comments.map((c) =>
              c.id === action.commentId
                ? { ...c, body: action.body, ...(c.url ? { edited: true } : {}) }
                : c,
            ),
          },
        },
      };
    }

    default:
      return state;
  }
}

/** The review of the files on screen. */
export function selectShownFiles({
  allFiles,
  shownPaths,
}: Pick<ReviewStateLocal, "allFiles" | "shownPaths">): Record<string, FileReviewState> {
  const shown: Record<string, FileReviewState> = {};
  for (const path of shownPaths) {
    if (allFiles[path]) shown[path] = allFiles[path];
  }
  return shown;
}

// ===== Context =====

interface ReviewContextValue {
  state: ReviewStateLocal;
  /** The review of the files on screen. */
  shownFiles: Record<string, FileReviewState>;
  dispatch: Dispatch<ReviewAction>;
  addComment: (comment: ReviewComment) => void;
  deleteComment: (filePath: string, commentId: string) => void;
  updateComment: (filePath: string, commentId: string, body: string) => void;
  toggleViewed: (filePath: string) => void;
}

const ReviewContext = createContext<ReviewContextValue | null>(null);

export function ReviewProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reviewReducer, initialState);
  const { allFiles, shownPaths } = state;
  const shownFiles = useMemo(
    () => selectShownFiles({ allFiles, shownPaths }),
    [allFiles, shownPaths],
  );

  const addComment = useCallback((comment: ReviewComment) => {
    dispatch({ type: "ADD_COMMENT", comment });
  }, []);

  const deleteComment = useCallback((filePath: string, commentId: string) => {
    dispatch({ type: "DELETE_COMMENT", filePath, commentId });
  }, []);

  const updateComment = useCallback((filePath: string, commentId: string, body: string) => {
    dispatch({ type: "UPDATE_COMMENT", filePath, commentId, body });
  }, []);

  const toggleViewed = useCallback((filePath: string) => {
    dispatch({ type: "TOGGLE_VIEWED", filePath });
  }, []);

  return (
    <ReviewContext.Provider
      value={{
        state,
        shownFiles,
        dispatch,
        addComment,
        deleteComment,
        updateComment,
        toggleViewed,
      }}
    >
      {children}
    </ReviewContext.Provider>
  );
}

export function useReview(): ReviewContextValue {
  const ctx = use(ReviewContext);
  if (!ctx) {
    throw new Error("useReview must be used within a ReviewProvider");
  }
  return ctx;
}
