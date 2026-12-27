# local-review

> Local code review UI that turns GitHub PRs, GitLab MRs, and local diffs into actionable review files for AI agents.

Import review comments from a PR or MR, review local changes from scratch, or browse an agent-generated review — all in a browser-based diff viewer with syntax highlighting and inline comments. Export the result as a `review.xml` that any AI coding agent can pick up and apply to your working tree.

**Workflow:**

1. **Import** comments from a GitHub PR, GitLab MR, or AI agent review
2. **Review** the diff with syntax highlighting, inline comments, and progress tracking
3. **Export** to `review.xml`
4. **Apply** — let an AI agent implement the review comments as code changes

## Agent Skill

local-review ships an agent skill that automates the import and apply steps. Compatible with any AI coding agent that supports skill invocation (e.g., Claude Code, Cursor, Windsurf).

### Actions

| Command | Description |
|---------|-------------|
| `/local-review import <URL>` | Fetch comments from a GitHub PR or GitLab MR and write `review.xml` |
| `/local-review apply` | Read `review.xml` and apply suggestions / instructions to the working tree |
| `/local-review open` | Launch the review UI in the browser (`--existing` checks the review's branch first) |
| `/local-review reopen` | Bring back a review UI whose server stopped, without losing what you had not exported |
| `/local-review walkthrough` | Write the change's intent, risk and reading steps into `review.xml` (`--branch [base]`) |
| `/local-review help` | Show all available options |

### Setup

Install the skill in your project with [`skills`](https://github.com/vercel-labs/skills), which detects your agent:

```bash
npx skills add loureirodev/local-review
```

Add `-g` to install it for all your projects, and run `npx skills update local-review` to update it.

Or copy it by hand from a clone of this repository:

```bash
cp -r .claude/skills/local-review <your-project>/.claude/skills/local-review
```

Your agent will automatically detect the skill on the next session.

### Requirements

- An AI coding agent that supports skills (e.g., [Claude Code](https://claude.ai/code), Cursor, Windsurf)
- [Node.js](https://nodejs.org) 22 or newer: the skill runs the CLI through `npx` when `local-review` is not installed
- [`gh` CLI](https://cli.github.com) (GitHub) or [`glab` CLI](https://gitlab.com/gitlab-org/cli) (GitLab), **or** a `GITHUB_TOKEN` / `GITLAB_TOKEN` environment variable

### Importing PR/MR comments

```bash
# Import all comments from a GitHub PR
/local-review import https://github.com/owner/repo/pull/42

# Import all comments from a GitLab MR
/local-review import https://gitlab.com/group/project/-/merge_requests/7

# Import only the last comment (useful for AI-generated review summaries)
/local-review import https://github.com/owner/repo/pull/42 --last-comment

# Write to a custom path
/local-review import https://github.com/owner/repo/pull/42 --output /tmp/pr-42.xml
```

**What gets imported:**

- Inline diff comments (attached to specific file + line)
- General PR/MR discussion comments (the agent resolves file references from prose using `git ls-files`)
- Comments with no resolvable file reference are stored under the synthetic path `_discussion`

### Applying code suggestions

```bash
# Apply all suggestions from review.xml
/local-review apply

# Apply suggestions for a single file only
/local-review apply --file src/cli/server.ts

# Apply a specific comment by id
/local-review apply --id gh-102

# Read from a custom path
/local-review apply --input /tmp/pr-42.xml
```

The skill handles three types of comment bodies:

- **GitHub suggestion fences** (` ```suggestion `): replaces the referenced line(s) directly
- **GitLab suggestion fences** (` ```suggestion:-N+M `): replaces the specified line range
- **Prose instructions** (e.g. "rename `foo` to `bar`"): the agent interprets and applies the change

Changes are applied to the working tree only — no automatic `git add` or `git commit`.

### Walkthroughs

A large change is easier to review in the order its author would explain it. `/local-review walkthrough` writes a `<walkthrough>` block into `review.xml`: why the change exists and what it could break, then the files grouped into steps in reading order, each with what to verify. Every import (PR, MR or agent review) and `/local-review open` offer to write one when the review has none; `--walkthrough` / `--no-walkthrough` on an import answer in advance. On an existing review it replaces only the walkthrough and keeps every comment. To start a review from scratch with a walkthrough, accept the offer in a clean `open`: it writes a review with the walkthrough and no comments, and opens it with `--existing`.

In the UI the walkthrough is a sidebar view. The intent opens first, with the risk and a card per step. Selecting a step shows only its files, with its verify block above them and *Mark step as viewed* and *Next* in a bar under the diff. Files no step covers stay under Other changes, and the Files view shows the plain diff.

### Branch check

`review.xml` records the branch and commit it was made on (`head` and `commit` on `<source>`; PR/MR imports take them from the forge). The CLI compares them with your checkout (see [Standalone Usage](#standalone-usage)); before `open --existing` or `apply` the skill runs `local-review check --json`, and on a branch mismatch asks whether to continue, switch to the review's branch, or cancel — before the UI starts or any file is edited. It never stashes or discards local changes without asking.

### XML schema reference

The `review.xml` format is documented by the XSD schema bundled with the skill at `.claude/skills/local-review/assets/review.xsd`.

## Installation

Run it without installing:

```bash
npx @loureirodev/local-review@beta --branch
```

Keep the `@beta` tag until 1.0.0 is released: this README describes that version.

Other package runners work the same way:

```bash
pnpm dlx @loureirodev/local-review@beta
bunx --bun @loureirodev/local-review@beta   # --bun runs it on Bun even without Node
```

If you use it often, install it globally to get the `local-review` command:

```bash
npm install -g @loureirodev/local-review@beta
```

Also available from GitHub Packages — configure `.npmrc` first:

```
@loureirodev:registry=https://npm.pkg.github.com
```

### Requirements

- [Node.js](https://nodejs.org) 22 or newer. [Bun](https://bun.sh) also runs it, but is not required. Without Node, launch it through Bun (see below)
- A git repository (not needed for `--folder`)

### Upgrading from 1.0.0-beta.1 or earlier

The CLI now runs on Node 22 or newer and installs no dependencies (about 18 MB in total).

1. Update the global install, if you have one:

   ```bash
   npm install -g @loureirodev/local-review@beta
   ```

2. Update the skill in your projects, so it matches the CLI. If you copied it by hand, delete that copy first:

   ```bash
   npx skills add loureirodev/local-review
   ```

To keep using Bun without Node, launch the CLI through it:

```bash
bunx --bun @loureirodev/local-review@beta
bun "$(which local-review)"   # the globally installed command
```

The server now listens on `127.0.0.1` only. To open the UI from another device, pass `--host 0.0.0.0`; there is no authentication, so use it only on networks you trust.

## Standalone Usage

The review UI can also be used directly from the CLI, without the agent skill:

The mode is chosen at launch and fixed for the session:

```bash
# Review pending changes (Unstaged | Staged toggle in the UI)
local-review

# Review all changes in current branch vs base (main/master/develop)
local-review --branch

# ...or vs an explicit base
local-review --branch develop

# Review the files of a folder (no diff; works outside a git repo)
local-review --folder ./docs

# Load a previously saved review (the mode comes from the review)
local-review --existing

# Check review.xml against the checkout without launching
local-review check --json
```

With `--existing`, the CLI checks the review against your checkout before starting:

- **Different branch:** in a terminal it asks `Open it anyway? [y/N]`; without one (agents, scripts, CI) it exits with status 3. `--no-check` skips the check.
- **Same branch, different commit:** a warning; lines may be offset.
- **Folder review whose folder is gone:** treated like a different branch.

`local-review check` runs the same comparison and exits `0` (ok), `3` (blocked) or `1` (no review file).

In folder mode binaries and files over 1 MB are left out of the listing, and `.gitignore` is not applied.

### Exporting

Comments and viewed marks live in the browser tab until you press **Export**, which writes them to `review.xml`. That includes the files not on screen, such as those of the other pending view.

If an export fails, the review stays on screen under a notice: "Couldn't export. Your changes are still in this tab: don't reload it." When the server has stopped, the notice also shows the command that restarts it on the same port and the folder to run it from. Run it, then press **Retry export**. Switching between Unstaged and Staged with the server stopped shows the same notice, with **Retry**, and keeps the view you had. With the agent skill, `/local-review reopen` restarts it for you.

The browser asks for confirmation before you close or reload a tab with unexported comments or viewed marks, or with a comment half written.

### CLI Options

```
Modes (fixed for the session):
  (default)            Pending changes, with an Unstaged | Staged toggle in the UI
  --branch [base]      Current branch vs <base> (default: main, master or develop)
  --folder <path>      Review the files of a folder; no git repository needed

Options:
  --port <port>        Port to listen on (default: random available port)
  --host <address>     Address to listen on (default: 127.0.0.1). 0.0.0.0 opens it to
                       the network, without authentication
  --no-open            Don't open the browser automatically
  --output-file <file> Output file for review XML (default: ./review.xml)
  --existing           Load existing review.xml on startup (mode taken from it)
  --no-check           With --existing, skip the branch check
  --json               Print the branch check result as JSON; never prompts
  --theme <theme>      Force the theme for this session: light, dark
  -h, --help           Show this help message
  -v, --version        Show version number
```

## Features

- **Three launch modes**: pending changes (unstaged/staged), full branch diffs, or a folder's files
- **Syntax highlighting**: Powered by Shiki with 300+ language grammars
- **Split & unified views**: Toggle between side-by-side and unified diff
- **Line-level & file-level comments**: Add comments to specific lines or entire files
- **Progress tracking**: Mark files as viewed and track your review progress
- **File filtering**: Quickly find files with search
- **Walkthroughs**: Read a change step by step, in the order an agent proposes
- **Markdown and diagrams**: Comments and walkthroughs render GFM and Mermaid diagrams
- **XML export**: Save your review for AI agents or later reference
- **GitHub/GitLab integration**: Import PR/MR comments via agent skill
- **Cross-platform**: Linux, macOS, and WSL2

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, architecture details, and the release process.

## License

MIT
