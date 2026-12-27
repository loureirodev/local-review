---
name: local-review
description: Reviews in the local-review UI and its review.xml file. Use when the user wants to see changes in the review UI, act on the comments of a review.xml, bring a GitHub PR, GitLab MR or another agent's review into the UI, get a reading order for a change before reviewing it, or bring back a review UI that stopped or fails to export.
---

# local-review

Every action reads or writes one **review file**: `--output` / `--input`, default `./review.xml`. Its format is [assets/review.xsd](assets/review.xsd).

| Action | Does | Flags | Read |
|---|---|---|---|
| `apply` | Implements the review's comments in the working tree | `--input`, `--file`, `--id` | [apply.md](references/apply.md) |
| `import <URL\|file>` | Writes a review from a PR, an MR or an agent review; offers a walkthrough | `--output`, `--last-comment`, `--include-resolved`, `--[no-]walkthrough` | [import.md](references/import.md) |
| `open` | Launches the UI; offers a walkthrough when the review lacks one | `--existing`, `--branch [base]`, `--folder <path>`, `--port`, `--host`, `--input` | [open.md](references/open.md) |
| `reopen` | Brings back a UI whose server stopped, with the changes not exported yet | `--port` | [reopen.md](references/reopen.md) |
| `walkthrough` | Writes the reading order into the review, keeping its comments | `--branch [base]`, `--output` | [walkthrough.md](references/walkthrough.md) |

With `help` or no action, describe this table.

Rules for every action:

- **Working tree only.** Edits stay unstaged and uncommitted; `git add` and `git commit` are the user's.
- **Line numbers belong to a revision.** Before an action reads lines of an existing review against the checkout (`open --existing`, `apply`), run the branch check: [branch-check.md](references/branch-check.md). Never compare branches by reading the XML yourself.
- **Folder reviews** (`<source type="folder">`) are made in the UI only: imports and walkthroughs describe git changes and stop on them.
- **Running the CLI.** If `local-review` is not on `PATH`, run every `local-review …` command in these files as `npx -y "@loureirodev/local-review@^1.0.0-beta.2" …` with the same arguments; without the version, npm may pick a 0.x release that lacks these commands. Only if that fails too (no `npx`, or the CLI does not start), tell the user that local-review needs Node.js 22 or newer and stop.
