import { type FileDiffMetadata, parsePatchFiles } from "@pierre/diffs";
import type {
  FileReviewState,
  FolderTreeResponse,
  LaunchSource,
  ReviewState,
  SessionResponse,
} from "@shared/types";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Button } from "./components/Button";
import CommentsList from "./components/comments/CommentsList";
import {
  type CommentIndexSource,
  type IndexedComment,
  stepComment,
  useCommentIndex,
} from "./components/comments/useCommentIndex";
import DiffViewer, {
  type DiffFocus,
  type NavigationTarget,
  type ViewerContent,
} from "./components/DiffViewer";
import type { FolderFileState } from "./components/diff/diffParsing";
import ErrorBoundary from "./components/ErrorBoundary";
import FailureNotice from "./components/FailureNotice";
import FileTree, { type FileInfo } from "./components/FileTree";
import Layout from "./components/Layout";
import ShortcutsDialog from "./components/ShortcutsDialog";
import SidebarFooter from "./components/sidebar/SidebarFooter";
import SidebarHeader, { type SidebarView } from "./components/sidebar/SidebarHeader";
import Toolbar from "./components/Toolbar";
import { WalkthroughBar, WalkthroughHeader } from "./components/walkthrough/WalkthroughBlocks";
import WalkthroughList from "./components/walkthrough/WalkthroughList";
import { CollapseProvider } from "./context/CollapseContext";
import { ReviewProvider, useReview } from "./context/ReviewContext";
import {
  fetchDiff,
  fetchFolderFile,
  fetchFolderTree,
  fetchReview,
  fetchSession,
  HttpError,
  submitReview,
  toRequestFailure,
} from "./hooks/api";
import { useMountEffect } from "./hooks/useMountEffect";
import { isNarrowScreen } from "./hooks/useNarrowScreen";
import { SettingsProvider } from "./hooks/useSettings";
import { useGlobalShortcuts } from "./shortcuts/useGlobalShortcuts";
import { asyncReducer, INITIAL_ASYNC_STATE, type LoadFailure } from "./utils/asyncState";
import { hasDrafts } from "./utils/drafts";
import { createLoadQueue, type LoadOutcome } from "./utils/loadQueue";
import { commentsSignature, pageTitle, viewedSignature } from "./utils/pageTitle";
import { compareByTreeOrder } from "./utils/treeOrder";
import {
  ALL_FILES,
  focusForPath,
  focusKey,
  focusPaths,
  INTENT,
  nextEntry,
  progressOf,
  readingOrder,
  resolveWalkthrough,
  sameFocus,
  type WalkthroughFocus,
} from "./utils/walkthrough";

/** What was fetched for the launch mode: a diff, or a folder listing. */
type ViewState =
  | {
      kind: "diff";
      staged: boolean;
      branch: string;
      files: FileInfo[];
      fileDiffs: FileDiffMetadata[];
    }
  | { kind: "folder"; files: FileInfo[]; skipped: FolderTreeResponse["skipped"] };

const EMPTY_FILES: FileInfo[] = [];
const EMPTY_FILE_DIFFS: FileDiffMetadata[] = [];

function parseDiff(patch: string): FileDiffMetadata[] {
  if (!patch) return [];
  try {
    return parsePatchFiles(patch)
      .flatMap((p) => p.files)
      .sort((a, b) => compareByTreeOrder(a.name, b.name));
  } catch {
    return [];
  }
}

function fileType(type: FileDiffMetadata["type"]): FileInfo["type"] {
  if (type === "rename-pure") return "renamed";
  if (type === "rename-changed") return "renamed-changed";
  return type as FileInfo["type"];
}

async function fetchDiffView(staged: boolean): Promise<ViewState> {
  const { patch, info } = await fetchDiff(staged);
  const fileDiffs = parseDiff(patch);
  const files = fileDiffs.map((f) => ({ name: f.name, type: fileType(f.type) }));
  return { kind: "diff", staged, branch: info.branch, files, fileDiffs };
}

async function fetchFolderView(): Promise<ViewState> {
  const { paths, skipped } = await fetchFolderTree();
  const files = paths.map((name) => ({ name })).sort((a, b) => compareByTreeOrder(a.name, b.name));
  return { kind: "folder", files, skipped };
}

/** Fixed once the app has loaded. */
interface Session extends Omit<SessionResponse, "source"> {
  launch: LaunchSource;
  /** A saved review was loaded (`--existing`): its source is the one exported. */
  reviewLoaded: boolean;
}

/** The launch source with the pending view currently shown. */
function viewSource(launch: LaunchSource, staged: boolean): LaunchSource {
  return launch.type === "pending" ? { ...launch, staged } : launch;
}

function loadFailureTitle({ staged }: LoadFailure): string {
  if (staged === null) return "Couldn't load the review.";
  return `Couldn't load ${staged ? "Staged" : "Unstaged"}.`;
}

/** What review.xml holds, to compare the review in the tab against. */
function signaturesOf(files: FileReviewState[]) {
  return { comments: commentsSignature(files), viewed: viewedSignature(files) };
}

/** Folder files fetched at once; "expand all" on a big folder queues the rest. */
const MAX_FILE_FETCHES = 4;

/** Missing, oversized or binary: asking again gives the same answer. */
const PERMANENT_FILE_ERRORS = new Set([404, 413, 415]);

function AppContent() {
  const [session, setSession] = useState<Session | null>(null);
  const [view, setView] = useState<ViewState | null>(null);
  const shownStaged = view?.kind === "diff" && view.staged;
  const [folderFiles, setFolderFiles] = useState<Record<string, FolderFileState>>({});
  // Contents are cached for the session. A transient failure is shown but
  // forgotten, so selecting the file again retries it.
  const [fileQueue] = useState(() =>
    createLoadQueue(MAX_FILE_FETCHES, async (path): Promise<LoadOutcome> => {
      try {
        const content = await fetchFolderFile(path);
        setFolderFiles((prev) => ({ ...prev, [path]: { status: "loaded", content } }));
        return "done";
      } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to load file";
        setFolderFiles((prev) => ({ ...prev, [path]: { status: "error", message } }));
        return err instanceof HttpError && PERMANENT_FILE_ERRORS.has(err.status) ? "done" : "retry";
      }
    }),
  );
  // Only the latest load may apply its result: toggling the pending view
  // quickly must not leave an older response on screen.
  const loadIdRef = useRef(0);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  /** The review as last loaded from or exported to review.xml. */
  const [exported, setExported] = useState(() => signaturesOf([]));
  const [navigationTarget, setNavigationTarget] = useState<NavigationTarget | null>(null);
  // Phones start on the diff: the sidebar would cover it.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(isNarrowScreen);
  // Files on every load, or Walkthrough when the review has one: the view is
  // not persisted.
  const [sidebarView, setSidebarView] = useState<SidebarView>("files");
  // Each view keeps its own search.
  const [queries, setQueries] = useState<Record<SidebarView, string>>({
    files: "",
    comments: "",
    walkthrough: "",
  });
  // Outlives sidebar view switches: it belongs to the walkthrough, not the view.
  const [walkthroughFocus, setWalkthroughFocus] = useState<WalkthroughFocus>(INTENT);
  // The diff follows the walkthrough from the Walkthrough view and shows every
  // file from the Files view; Comments keeps whichever was last.
  const [followWalkthrough, setFollowWalkthrough] = useState(false);
  const [currentCommentId, setCurrentCommentId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [async, dispatchAsync] = useReducer(asyncReducer, INITIAL_ASYNC_STATE);

  const { state, shownFiles, dispatch, addComment, deleteComment, updateComment } = useReview();

  const files = view?.files ?? EMPTY_FILES;
  const fileDiffs = view?.kind === "diff" ? view.fileDiffs : EMPTY_FILE_DIFFS;
  const filePaths = useMemo(() => files.map((f) => f.name), [files]);

  // Checked against the diff: steps hold only its files. None in folder mode.
  const isDiff = view?.kind === "diff";
  const walkthrough = useMemo(
    () => (state.walkthrough && isDiff ? resolveWalkthrough(state.walkthrough, filePaths) : null),
    [state.walkthrough, isDiff, filePaths],
  );
  // A focus the diff no longer has (a reload emptied its step) falls back to
  // the intent.
  const focus = useMemo(() => {
    if (!walkthrough || !followWalkthrough) return ALL_FILES;
    return focusPaths(walkthrough, walkthroughFocus) ? walkthroughFocus : INTENT;
  }, [walkthrough, followWalkthrough, walkthroughFocus]);
  const focusedPaths = useMemo(() => focusPaths(walkthrough, focus), [walkthrough, focus]);
  // The comment list reads in the diff's order: the walkthrough's while one is
  // in use, so `n` moves forward through the steps.
  const commentOrder = useMemo(
    () => (walkthrough && focus.kind !== "all" ? readingOrder(walkthrough) : null),
    [walkthrough, focus.kind],
  );

  const commentSource = useMemo<CommentIndexSource>(
    () =>
      view?.kind === "folder"
        ? { kind: "folder", files: folderFiles }
        : { kind: "diff", fileDiffs: new Map(fileDiffs.map((f) => [f.name, f])) },
    [view, fileDiffs, folderFiles],
  );
  const comments = useCommentIndex(shownFiles, commentSource, queries.comments, commentOrder);

  const reviewedCount = useMemo(
    () => Object.values(shownFiles).filter((f) => f.viewed).length,
    [shownFiles],
  );

  /** Fetches what the launch mode shows; the staged toggle and Retry rerun it.
   *  Until it succeeds, the view on screen stays. */
  const loadView = useCallback(
    async (launch: LaunchSource, staged: boolean) => {
      const loadId = ++loadIdRef.current;
      const isStale = () => loadId !== loadIdRef.current;
      dispatchAsync({ type: "LOAD_START", staged: launch.type === "pending" ? staged : null });
      try {
        const next =
          launch.type === "folder" ? await fetchFolderView() : await fetchDiffView(staged);
        if (isStale()) return;
        const paths = next.files.map((f) => f.name);
        // Together, so that no render pairs the new view with the old files.
        setView(next);
        dispatch({ type: "SHOW_FILES", filePaths: paths });
        setSelectedFile((current) =>
          current && paths.includes(current) ? current : (paths[0] ?? null),
        );
        dispatchAsync({ type: "LOAD_SUCCESS" });
      } catch (err) {
        if (isStale()) return;
        dispatchAsync({ type: "LOAD_ERROR", error: toRequestFailure(err, "Failed to load diff") });
      }
    },
    [dispatch],
  );

  /** Runs once: the launch mode and the saved review. Re-reading the review
   *  later would replace the comments made since with the file's contents. */
  const init = useCallback(async () => {
    dispatchAsync({ type: "LOAD_START", staged: null });
    try {
      const [{ source: launch, ...server }, savedReview] = await Promise.all([
        fetchSession(),
        fetchReview(),
      ]);
      dispatch(
        savedReview
          ? { type: "LOAD_REVIEW", reviewState: savedReview }
          : { type: "SET_SOURCE", source: launch },
      );
      // Opens on the pending view the CLI launched with (the saved review's,
      // with --existing).
      setSession({ ...server, launch, reviewLoaded: savedReview !== null });
      if (savedReview?.walkthrough && launch.type !== "folder") {
        setSidebarView("walkthrough");
        setFollowWalkthrough(true);
      }
      if (savedReview) setExported(signaturesOf(savedReview.files));
      await loadView(launch, launch.type === "pending" && launch.staged);
    } catch (err) {
      dispatchAsync({ type: "LOAD_ERROR", error: toRequestFailure(err, "Failed to load diff") });
    }
  }, [dispatch, loadView]);

  useEffect(() => {
    init();
  }, [init]);

  const current = useMemo(() => signaturesOf(Object.values(state.allFiles)), [state.allFiles]);
  /** Comments only: the title does not flag viewed marks. */
  const unsaved = current.comments !== exported.comments;
  const pendingRef = useRef(false);
  pendingRef.current = unsaved || current.viewed !== exported.viewed;
  useMountEffect(() => {
    const confirmLeave = (event: BeforeUnloadEvent) => {
      if (pendingRef.current || hasDrafts()) event.preventDefault();
    };
    window.addEventListener("beforeunload", confirmLeave);
    return () => window.removeEventListener("beforeunload", confirmLeave);
  });

  const handleStagedChange = useCallback(
    (staged: boolean) => {
      if (session) loadView(session.launch, staged);
    },
    [session, loadView],
  );
  const retryLoad = () => {
    if (session) loadView(session.launch, async.loadError?.staged ?? shownStaged);
    else init();
  };

  const handleLoadFile = useCallback(
    (path: string, priority?: boolean) => fileQueue.request(path, priority),
    [fileQueue],
  );

  const handleExportReview = useCallback(async () => {
    if (!session) return;
    dispatchAsync({ type: "EXPORT_START" });
    try {
      const reviewState: ReviewState = {
        timestamp: new Date().toISOString(),
        // A saved review keeps its source and revision, with pending reviews
        // following the staged toggle. New reviews use the view shown.
        // The server adds `head`/`commit` if absent.
        source:
          session.reviewLoaded && state.source
            ? state.source.type === "pending" && session.launch.type === "pending"
              ? { ...state.source, staged: shownStaged }
              : state.source
            : viewSource(session.launch, shownStaged),
        ...(state.walkthrough && { walkthrough: state.walkthrough }),
        files: Object.values(state.allFiles),
      };
      const result = await submitReview(reviewState, session.reviewPath);
      // What was sent: a comment made meanwhile is still pending.
      setExported(signaturesOf(reviewState.files));
      dispatchAsync({ type: "EXPORT_SUCCESS" });
      alert(`Review exported to: ${result.path}`);
    } catch (err) {
      dispatchAsync({
        type: "EXPORT_ERROR",
        error: toRequestFailure(err, "Failed to export review"),
      });
    }
  }, [state, session, shownStaged]);

  const viewerContent = useMemo<ViewerContent>(
    () =>
      view?.kind === "folder"
        ? { kind: "folder", paths: filePaths, files: folderFiles, onLoadFile: handleLoadFile }
        : { kind: "diff", fileDiffs },
    [view, filePaths, folderFiles, handleLoadFile, fileDiffs],
  );

  // On phones the sidebar lies over the diff: going somewhere means reading it.
  const revealDiff = useCallback(() => {
    if (isNarrowScreen()) setSidebarCollapsed(true);
  }, []);

  /** Every navigation into the diff goes through here: a file outside the
   *  focused entry first switches the focus to the entry holding it. */
  const focusFile = useCallback(
    (filePath: string) => {
      const next = focusForPath(walkthrough, focus, filePath);
      if (!sameFocus(next, focus)) setWalkthroughFocus(next);
    },
    [walkthrough, focus],
  );

  const handleSelectFile = useCallback(
    (filePath: string) => {
      focusFile(filePath);
      setSelectedFile(filePath);
      setNavigationTarget({ file: filePath });
      revealDiff();
    },
    [revealDiff, focusFile],
  );

  const handleSelectFocus = useCallback(
    (next: WalkthroughFocus) => {
      setWalkthroughFocus(next);
      setFollowWalkthrough(true);
      // The tree's selection follows into the entry's files.
      const paths = focusPaths(walkthrough, next);
      if (paths?.length) {
        setSelectedFile((current) => (current && paths.includes(current) ? current : paths[0]));
      }
      revealDiff();
    },
    [walkthrough, revealDiff],
  );

  const handleViewChange = useCallback((next: SidebarView) => {
    setSidebarView(next);
    if (next !== "comments") setFollowWalkthrough(next === "walkthrough");
  }, []);

  const stepProgress =
    focusedPaths && (focus.kind === "step" || focus.kind === "other")
      ? progressOf(focusedPaths, shownFiles)
      : null;
  const setStepViewed = useCallback(
    (viewed: boolean) => {
      if (focusedPaths) dispatch({ type: "SET_VIEWED", paths: [...focusedPaths], viewed });
    },
    [focusedPaths, dispatch],
  );

  const diffFocus = useMemo<DiffFocus | null>(() => {
    if (!walkthrough || !focusedPaths) return null;
    return {
      key: focusKey(focus),
      paths: focusedPaths,
      roles: walkthrough.roles,
      header: (
        <WalkthroughHeader
          walkthrough={walkthrough}
          focus={focus}
          paths={focusedPaths}
          onSelectFocus={handleSelectFocus}
          onSelectFile={handleSelectFile}
        />
      ),
    };
  }, [walkthrough, focus, focusedPaths, handleSelectFocus, handleSelectFile]);

  const handleNavigationHandled = useCallback((target: NavigationTarget) => {
    setNavigationTarget((current) => (current === target ? null : current));
  }, []);

  /** A click opens a file-level or orphaned comment in the file's drawer; `n`/`p`
   *  only scroll to the file, so stepping through never stops on a dialog. */
  const navigateToComment = useCallback(
    (entry: IndexedComment, openDrawer: boolean) => {
      const { comment, kind } = entry;
      focusFile(comment.filePath);
      revealDiff();
      setCurrentCommentId(comment.id);
      setSelectedFile(comment.filePath);
      setNavigationTarget(
        kind === "line" && comment.line !== null
          ? {
              file: comment.filePath,
              comment: { id: comment.id, line: comment.line, side: comment.side },
            }
          : { file: comment.filePath, openDrawer, fileComment: true },
      );
    },
    [revealDiff, focusFile],
  );

  const handleSelectComment = useCallback(
    (entry: IndexedComment) => navigateToComment(entry, true),
    [navigateToComment],
  );

  const handleQueryChange = useCallback(
    (query: string) => setQueries((q) => ({ ...q, [sidebarView]: query })),
    [sidebarView],
  );

  const collapseSidebar = useCallback(() => setSidebarCollapsed(true), []);
  const toggleSidebar = useCallback(() => setSidebarCollapsed((c) => !c), []);

  const openHelp = useCallback(() => setHelpOpen(true), []);

  useGlobalShortcuts({
    toggleSidebar,
    help: openHelp,
    focusSearch: () => {
      setSidebarCollapsed(false);
      // Once the sidebar is visible again: a hidden input can't take focus.
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    },
    nextComment: () => {
      const next = stepComment(comments.all, comments.visible, currentCommentId, 1);
      if (next) navigateToComment(next, false);
    },
    prevComment: () => {
      const prev = stepComment(comments.all, comments.visible, currentCommentId, -1);
      if (prev) navigateToComment(prev, false);
    },
  });

  // Full-screen states only while there is nothing to show yet: on a reload the
  // UI stays mounted so the reader keeps their scroll position, and a failure is
  // a notice.
  if (!session || !view) {
    if (async.loadError && !async.loading) {
      return (
        <div className="flex items-center justify-center h-screen bg-bg">
          <div className="text-center max-w-md">
            <p className="text-danger text-sm font-medium">Error</p>
            <p className="text-muted text-xs mt-2">{async.loadError.message}</p>
            <div className="mt-4">
              <Button onClick={retryLoad}>Retry</Button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="flex items-center justify-center h-screen bg-bg">
        <div className="flex flex-col items-center gap-3">
          <div className="size-6 border-[1.5px] border-hair border-t-accent rounded-full animate-spin" />
          <p className="text-xs text-muted">Loading diff…</p>
        </div>
      </div>
    );
  }

  return (
    <CollapseProvider
      filePaths={filePaths}
      reviewFiles={shownFiles}
      collapsedByDefault={session.launch.type === "folder"}
    >
      {/* Rendered before index.html's <title>, which stands until the first load. */}
      <title>
        {pageTitle(session.launch, session.repo, view.kind === "diff" ? view.branch : "", unsaved)}
      </title>
      <Layout
        sidebarCollapsed={sidebarCollapsed}
        onCollapseSidebar={collapseSidebar}
        toolbar={
          <Toolbar
            source={viewSource(session.launch, async.requestedStaged ?? shownStaged)}
            branch={view.kind === "diff" ? view.branch : ""}
            sidebarCollapsed={sidebarCollapsed}
            reviewedCount={reviewedCount}
            totalFiles={files.length}
            onToggleSidebar={toggleSidebar}
            onStagedChange={handleStagedChange}
            onExportReview={handleExportReview}
            exporting={async.exporting}
          />
        }
        notice={
          async.exportError ? (
            <FailureNotice
              title="Couldn't export."
              error={async.exportError}
              restart={session.restart}
              retryLabel={async.exporting ? "Exporting..." : "Retry export"}
              retrying={async.exporting}
              onRetry={handleExportReview}
            />
          ) : async.loadError ? (
            <FailureNotice
              title={loadFailureTitle(async.loadError)}
              error={async.loadError}
              restart={session.restart}
              retryLabel={async.loading ? "Loading..." : "Retry"}
              retrying={async.loading}
              onRetry={retryLoad}
            />
          ) : null
        }
        sidebar={
          <div className="flex flex-col h-full">
            <SidebarHeader
              view={sidebarView}
              onViewChange={handleViewChange}
              query={queries[sidebarView]}
              onQueryChange={handleQueryChange}
              commentCount={comments.all.length}
              hasWalkthrough={walkthrough !== null}
              inputRef={searchInputRef}
            />
            {/* Both views stay mounted, so each keeps its scroll and the tree
                its expansion. */}
            <div
              className={`flex-1 min-h-0 flex-col ${sidebarView === "files" ? "flex" : "hidden"}`}
            >
              <FileTree
                files={files}
                reviewFiles={shownFiles}
                selectedFile={selectedFile}
                onSelectFile={handleSelectFile}
                search={queries.files}
              />
            </div>
            <div
              className={`flex-1 min-h-0 flex-col ${sidebarView === "comments" ? "flex" : "hidden"}`}
            >
              <CommentsList
                comments={comments.visible}
                total={comments.all.length}
                query={queries.comments}
                source={state.source}
                currentCommentId={currentCommentId}
                hidden={sidebarView !== "comments"}
                onSelectComment={handleSelectComment}
                onSelectFile={handleSelectFile}
              />
            </div>
            {walkthrough ? (
              <div
                className={`flex-1 min-h-0 flex-col ${sidebarView === "walkthrough" ? "flex" : "hidden"}`}
              >
                <WalkthroughList
                  walkthrough={walkthrough}
                  focus={focus}
                  reviewFiles={shownFiles}
                  query={queries.walkthrough}
                  onSelect={handleSelectFocus}
                />
              </div>
            ) : null}
            <SidebarFooter
              skipped={view.kind === "folder" ? view.skipped : undefined}
              view={sidebarView}
              commentCount={comments.all.length}
              onOpenHelp={openHelp}
            />
          </div>
        }
      >
        <div className="flex flex-col h-full">
          <div className="flex-1 min-h-0">
            <ErrorBoundary>
              <DiffViewer
                content={viewerContent}
                diffKey={view.kind === "diff" ? `${view.staged}:${view.branch}` : "folder"}
                navigationTarget={navigationTarget}
                focus={diffFocus}
                reviewFiles={shownFiles}
                onNavigationHandled={handleNavigationHandled}
                onAddComment={addComment}
                onDeleteComment={deleteComment}
                onUpdateComment={updateComment}
              />
            </ErrorBoundary>
          </div>
          {walkthrough && focus.kind !== "all" ? (
            <WalkthroughBar
              walkthrough={walkthrough}
              focus={focus}
              progress={stepProgress}
              next={nextEntry(walkthrough, focus)}
              onSetViewed={setStepViewed}
              onNext={handleSelectFocus}
            />
          ) : null}
        </div>
      </Layout>
      <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </CollapseProvider>
  );
}

export default function App() {
  return (
    <ReviewProvider>
      <SettingsProvider>
        <AppContent />
      </SettingsProvider>
    </ReviewProvider>
  );
}
