# reopen — bring back a stopped UI

Comments and viewed marks live in the browser tab until the user exports, and the tab only reconnects to the port it was opened on. Restarting the server on that port recovers them.

## Step 1 — Protect the tab

Before anything else, tell the user to keep the tab open and not reload it: a reload replaces its state with the review file.

If they already closed or reloaded it, say that what was not exported is lost, offer to open the last export ([open.md](open.md) with `--existing`), and stop here.

## Step 2 — Find the launch

You need the folder, the port and the flags. Take them from the first source that has them:

1. **This conversation**, when the server was started in it. The port is in the URL it printed.
2. **The notice in the tab.** After a failed export it shows the folder and the full restart command: ask the user to paste both.
3. **The port in the tab's address bar**, when there is no notice. Ask for it, and confirm with the user the folder, the review file and the mode.

If the folder was a worktree that no longer exists, recreate it at the `commit` of the review's `<source>`. Ask the user for the commit when the review file is gone or does not record one. Run `git worktree prune`, then:

- **The branch in `head` (or the one the user names) is still at that commit and free**: `git worktree add <worktree> <head>`. A new review takes its branch from the checkout, so this keeps it.
- **Otherwise**: `git worktree add --detach <worktree> <commit>`, and tell the user that a new review will be exported without its branch.

Done when the folder exists and the port is known.

## Step 3 — Restart the server

Check who holds the port: `lsof -nP -iTCP:<port> -sTCP:LISTEN` (Windows: `netstat -ano | findstr :<port>`).

- **Nobody**: continue.
- **This review's server**: `http://localhost:<port>/api/session` answers with this review's file in `restart.command`. It is already back; go to Step 4.
- **Another process**: name it to the user and stop until they free the port. On a different port the tab cannot reconnect.

Run it in the background, from the folder of Step 2. Use the notice's command as it is, or build it:

```bash
local-review --port <port> --no-open --output-file <absolute-review-path> <same flags>
```

`<same flags>` are those of the launch: `--branch <base>` or `--folder <path>`, `--host`, `--theme`, and `git diff` arguments after `--`. If it had `--existing`, pass `--existing --no-check`: a background launch cannot answer the branch prompt and would exit with status 3.

Done when `http://localhost:<port>/api/session` answers 200.

## Step 4 — Export from the original tab

Tell the user to go back to the same tab, without reloading it, and press **Retry export** in the notice, or **Export** in the toolbar if there is no notice. If a full-screen error covers the review, press **Retry** first, then export.
