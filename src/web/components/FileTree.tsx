import type { GitStatusEntry } from "@pierre/trees";
import { FileTree as PierreFileTree, useFileTree } from "@pierre/trees/react";
import type { FileReviewState } from "@shared/types";
import { useEffect, useMemo, useRef } from "react";

interface FileTreeProps {
  files: FileInfo[];
  reviewFiles: Record<string, FileReviewState>;
  selectedFile: string | null;
  onSelectFile: (filePath: string) => void;
  /** The path filter, typed in the sidebar header. */
  search: string;
}

export interface FileInfo {
  name: string;
  /** Git change type. Absent in folder mode, where files carry no status. */
  type?: "new" | "deleted" | "renamed" | "renamed-changed" | "change";
}

const FILE_TYPE_TO_GIT_STATUS: Record<NonNullable<FileInfo["type"]>, GitStatusEntry["status"]> = {
  new: "untracked",
  deleted: "deleted",
  renamed: "renamed",
  "renamed-changed": "renamed",
  change: "modified",
};

/* Custom properties are inherited, so these cross the shadow boundary: pointing
   each hook at a role token lets the tree follow the theme with no React
   round-trip. Mapping table in DESIGN.md. */
const TREE_STYLE_BASE = {
  flex: 1,
  minHeight: 0,
  "--trees-bg-override": "transparent",
  "--trees-fg-override": "var(--color-text)",
  "--trees-theme-list-hover-bg": "var(--color-track)",
  "--trees-selected-bg-override": "var(--color-accent-tint)",
  "--trees-selected-fg-override": "var(--color-text)",
  "--trees-focus-ring-color-override": "var(--color-accent)",
  "--trees-selected-focused-border-color-override": "var(--color-accent)",
  "--trees-focus-ring-width-override": "var(--focus-ring-width)",
  "--trees-focus-ring-offset-override": "calc(var(--focus-ring-width) * -1)",
  "--trees-status-untracked-override": "var(--color-success)",
  "--trees-status-added-override": "var(--color-success)",
  "--trees-status-deleted-override": "var(--color-danger)",
  "--trees-status-modified-override": "var(--color-warning)",
  "--trees-status-renamed-override": "var(--color-renamed)",
  "--trees-padding-inline-override": "8px",
  "--trees-font-family-override": "var(--font-body)",
  // Fixed: the font-size control moves the code, not the chrome. See DESIGN.md.
  "--trees-font-size-override": "12px",
} as React.CSSProperties;

// Injected once into the shadow root via unsafeCSS (higher specificity than base layer).
const UNSAFE_CSS = `
  :host {
    /* The library ships "color-scheme: light dark", so its light-dark() calls
       follow the OS and ignore data-theme. Inheriting picks up :root's resolved
       scheme instead. */
    color-scheme: inherit;
  }

  /* The ring is a ::before created on focus: @starting-style gives the fade a
     start colour. */
  [data-item-focused="true"]::before,
  :focus-visible::before {
    transition: outline-color var(--default-transition-duration)
      var(--default-transition-timing-function);
  }

  @starting-style {
    [data-item-focused="true"]::before,
    :focus-visible::before {
      outline-color: transparent;
    }
  }

  /* --trees-bg is transparent here (see TREE_STYLE_BASE), so the truncation
     marker needs the page ground or it overlaps the clipped text. */
  [data-truncate-container] {
    --truncate-marker-background-color: var(--color-bg);
  }

  /* Hide the M/U/D/R git letter — the filename color already conveys the status. */
  [data-item-section='git'] {
    display: none;
  }

  /* When a badge is present, reserve enough width so it's never crushed by a long
     filename. The section keeps flex: 1 1 0 (spacer) so items stay right-aligned;
     min-width only kicks in when there is a child span. */
  [data-item-section='decoration']:has(> span) {
    min-width: 24px;
  }

  [data-item-section='decoration'] > span {
    background-color: var(--color-accent);
    color: var(--color-accent-fg);
    border-radius: 999px;
    padding: 0 5px;
    font-size: 10px;
    font-weight: 600;
    min-width: 16px;
    height: 16px;
    line-height: 16px;
    box-sizing: border-box;
    align-self: center;
    justify-content: center;
    flex-shrink: 0;
  }
`;

/** The tree's shadow root, there as soon as its element is in the page. The
 *  model only knows its container after a second render, too late for the
 *  effects of the first one. */
function shadowRootOf(host: HTMLElement | null): ShadowRoot | null {
  return host?.querySelector("file-tree-container")?.shadowRoot ?? null;
}

export default function FileTree({
  files,
  reviewFiles,
  selectedFile,
  onSelectFile,
  search,
}: FileTreeProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const reviewFilesRef = useRef(reviewFiles);
  reviewFilesRef.current = reviewFiles;
  // Read by the selection listener, which the tree keeps from the first render.
  const filePathSet = useMemo(() => new Set(files.map((f) => f.name)), [files]);
  const selectionRef = useRef({ selectedFile, onSelectFile, filePathSet });
  selectionRef.current = { selectedFile, onSelectFile, filePathSet };

  const { model } = useFileTree({
    paths: files.map((f) => f.name),
    initialExpansion: "open",
    density: "compact",
    unsafeCSS: UNSAFE_CSS,
    // Tree selection → navigation. A real click selects a file that differs from
    // the current selectedFile → navigate. Scroll-driven active tracking sets
    // selectedFile AND focuses that same file, so its selection echo has
    // path === selectedFile and is skipped — no scroll→navigate feedback loop.
    onSelectionChange: (paths) => {
      const { selectedFile, onSelectFile, filePathSet } = selectionRef.current;
      const path = paths[0];
      if (paths.length === 1 && path !== selectedFile && filePathSet.has(path)) {
        onSelectFile(path);
      }
    },
    renderRowDecoration: ({ item }) => {
      if (item.kind !== "file") return null;
      const count = reviewFilesRef.current[item.path]?.comments.length ?? 0;
      return count > 0
        ? { text: String(count), title: `${count} comment${count !== 1 ? "s" : ""}` }
        : null;
    },
  });

  // Sync paths when files change
  useEffect(() => {
    model.resetPaths(files.map((f) => f.name));
  }, [files, model]);

  // Sync git status. Derives only from the file list.
  const gitEntries = useMemo<GitStatusEntry[]>(
    () =>
      files.flatMap((f) =>
        f.type ? [{ path: f.name, status: FILE_TYPE_TO_GIT_STATUS[f.type] }] : [],
      ),
    [files],
  );
  useEffect(() => {
    model.setGitStatus(gitEntries);
  }, [gitEntries, model]);

  // Refresh the comment-count decorations: `renderRowDecoration` reads from a
  // ref, so the tree must be told to re-render. `setComposition` is the only
  // public method that re-renders unconditionally, and round-tripping the
  // current composition changes no state.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reviewFiles is the change trigger; the decoration renderer reads it through a ref
  useEffect(() => {
    model.setComposition(model.getComposition());
  }, [reviewFiles, model]);

  const viewedFiles = useMemo(
    () => Object.keys(reviewFiles).filter((path) => reviewFiles[path].viewed),
    [reviewFiles],
  );

  // Sync viewed state via a custom style element injected into the shadow root.
  useEffect(() => {
    const shadowRoot = shadowRootOf(hostRef.current);
    if (!shadowRoot) return;

    const rules = viewedFiles.map((path) => {
      const escaped = path.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
      return `button[data-item-path="${escaped}"] { opacity: 0.4; }`;
    });

    let style = shadowRoot.querySelector<HTMLStyleElement>("style[data-viewed-css]");
    if (!style) {
      style = document.createElement("style");
      style.setAttribute("data-viewed-css", "");
      shadowRoot.appendChild(style);
    }
    style.textContent = rules.join("\n");
  }, [viewedFiles]);

  // Stamp title=<full-path> on every row button so truncated names show a tooltip.
  // Uses a MutationObserver because the tree is virtualized (rows appear on scroll,
  // and are reused for other paths).
  useEffect(() => {
    const shadowRoot = shadowRootOf(hostRef.current);
    if (!shadowRoot) return;

    const stamp = () => {
      for (const btn of shadowRoot.querySelectorAll<HTMLElement>("button[data-item-path]")) {
        const path = btn.dataset.itemPath ?? "";
        if (btn.title !== path) btn.title = path;
      }
    };
    stamp();
    const observer = new MutationObserver(stamp);
    observer.observe(shadowRoot, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-item-path"],
    });
    return () => observer.disconnect();
  }, []);

  // Reflect selectedFile → tree highlight. Depends on selectedFile ONLY: it must
  // NOT run on raw selection changes from a user click (the click sets the
  // selection first and selectedFile lags by a render) or it would re-focus the
  // stale selectedFile and undo the click.
  useEffect(() => {
    if (selectedFile) model.focusPath(selectedFile);
  }, [selectedFile, model]);

  useEffect(() => {
    model.setSearch(search || null);
  }, [search, model]);

  return (
    <div ref={hostRef} className="contents">
      <PierreFileTree model={model} style={TREE_STYLE_BASE} />
    </div>
  );
}
