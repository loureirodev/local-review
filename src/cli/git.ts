// Git operations

import { spawn } from "node:child_process";
import { basename, dirname } from "node:path";
import type { DiffSource } from "../shared/types";

/** Run a command and return its trimmed stdout. */
export function run(
  cmd: string[],
  cwd?: string,
  allowedExitCodes: number[] = [0],
): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd[0], cmd.slice(1), { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    proc.on("error", reject);
    // Out of descriptors (EMFILE), Node returns the process without its pipes.
    proc.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    proc.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
    proc.on("close", (exitCode) => {
      if (exitCode === null || !allowedExitCodes.includes(exitCode)) {
        reject(
          new Error(`Command failed: ${cmd.join(" ")}\n${Buffer.concat(stderr).toString("utf8")}`),
        );
        return;
      }
      resolve(Buffer.concat(stdout).toString("utf8").trim());
    });
  });
}

/** `git diff` processes running at once: each one holds two pipes, and all of
 *  them together would exhaust the descriptors of a repository with many files. */
const UNTRACKED_CONCURRENCY = 16;

async function getUntrackedPatch(cwd?: string): Promise<string> {
  const output = await run(["git", "ls-files", "--others", "--exclude-standard"], cwd);
  if (!output) return "";

  const files = output.split("\n").filter(Boolean);
  const patches: string[] = [];
  for (let i = 0; i < files.length; i += UNTRACKED_CONCURRENCY) {
    const batch = files.slice(i, i + UNTRACKED_CONCURRENCY);
    patches.push(
      ...(await Promise.all(
        batch.map((filePath) =>
          run(["git", "diff", "--no-index", "--", "/dev/null", filePath], cwd, [0, 1]),
        ),
      )),
    );
  }
  return patches.filter(Boolean).join("\n");
}

/** Check if we're inside a git repository. */
export async function isGitRepo(cwd?: string): Promise<boolean> {
  try {
    await run(["git", "rev-parse", "--git-dir"], cwd);
    return true;
  } catch {
    return false;
  }
}

/** Get the repository root path. */
export async function getRepoRoot(cwd?: string): Promise<string> {
  return run(["git", "rev-parse", "--show-toplevel"], cwd);
}

/** Repository name from its common git dir: `/x/repo/.git` → `repo`,
 *  `/x/repo.git` (bare) → `repo`. */
export function repoNameFromCommonDir(commonDir: string): string {
  const last = basename(commonDir);
  return last === ".git" ? basename(dirname(commonDir)) : basename(last, ".git");
}

/** Name of the main repository, the same from any of its worktrees; undefined
 *  outside a repository. */
export async function getRepoName(cwd?: string): Promise<string | undefined> {
  try {
    const commonDir = await run(
      ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
      cwd,
    );
    return repoNameFromCommonDir(commonDir) || undefined;
  } catch {
    return undefined;
  }
}

/** Detect the base branch (main, master, or develop). */
export async function getBaseBranch(cwd?: string): Promise<string> {
  const candidates = ["main", "master", "develop"];
  for (const branch of candidates) {
    try {
      await run(["git", "rev-parse", "--verify", branch], cwd);
      return branch;
    } catch {
      // Branch doesn't exist, try next
    }
  }
  // Fallback: try to get the default branch from remote
  try {
    const remoteHead = await run(
      ["git", "symbolic-ref", "refs/remotes/origin/HEAD", "--short"],
      cwd,
    );
    return remoteHead.replace("origin/", "");
  } catch {
    return "main"; // Ultimate fallback
  }
}

/** SHA of `HEAD`, or undefined when the repository has no commits yet. */
async function getHeadCommit(cwd?: string): Promise<string | undefined> {
  try {
    return await run(["git", "rev-parse", "HEAD"], cwd);
  } catch {
    return undefined;
  }
}

/** Checked-out branch and `HEAD` commit, each absent when git can't tell
 *  (detached `HEAD`, no commits yet, not a repository). */
export interface Checkout {
  branch?: string;
  commit?: string;
}

export async function getCheckout(cwd?: string): Promise<Checkout> {
  const [branch, commit] = await Promise.all([
    // `symbolic-ref -q` fails on a detached `HEAD` instead of printing "HEAD".
    run(["git", "symbolic-ref", "--short", "-q", "HEAD"], cwd).catch(() => undefined),
    getHeadCommit(cwd),
  ]);
  return { branch: branch || undefined, commit };
}

/** Branch → worktree path, from `git worktree list --porcelain`. Detached and
 *  bare worktrees have no branch and are left out. */
export function parseWorktreeList(porcelain: string): Map<string, string> {
  const worktrees = new Map<string, string>();
  for (const block of porcelain.split(/\n\s*\n/)) {
    const path = block.match(/^worktree (.+)$/m)?.[1];
    const branch = block.match(/^branch refs\/heads\/(.+)$/m)?.[1];
    if (path && branch) worktrees.set(branch, path);
  }
  return worktrees;
}

export async function findWorktree(branch: string, cwd?: string): Promise<string | undefined> {
  try {
    return parseWorktreeList(await run(["git", "worktree", "list", "--porcelain"], cwd)).get(
      branch,
    );
  } catch {
    return undefined;
  }
}

/** Run git diff for a branch or pending source and return raw patch text. */
export async function getGitDiff(
  source: Extract<DiffSource, { type: "branch" | "pending" }>,
  extraArgs: string[] = [],
  cwd?: string,
): Promise<string> {
  const args = ["git", "diff"];
  if (source.type === "branch") args.push(`${source.base}...HEAD`);
  else if (source.staged) args.push("--cached");
  args.push(...extraArgs);

  try {
    if (source.type === "pending" && !source.staged) {
      const [trackedPatch, untrackedPatch] = await Promise.all([
        run(args, cwd),
        getUntrackedPatch(cwd),
      ]);
      return [trackedPatch, untrackedPatch].filter(Boolean).join("\n");
    }

    return await run(args, cwd);
  } catch (err) {
    // If branch mode fails (e.g. no commits), fall back to unstaged
    if (source.type === "branch") {
      return run(["git", "diff", ...extraArgs], cwd);
    }
    throw err;
  }
}

/** Whether the working tree has any change, tracked or not. */
export async function hasPendingChanges(cwd?: string): Promise<boolean> {
  return (await run(["git", "status", "--porcelain"], cwd)) !== "";
}
