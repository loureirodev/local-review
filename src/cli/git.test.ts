import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWorktreeList, repoNameFromCommonDir, run } from "./git";

describe("parseWorktreeList", () => {
  test("maps each branch to its worktree, skipping detached and bare ones", () => {
    const porcelain = [
      "worktree /repo",
      "HEAD aaaa",
      "branch refs/heads/main",
      "",
      "worktree /repo-feat",
      "HEAD bbbb",
      "branch refs/heads/feat/x",
      "",
      "worktree /repo-detached",
      "HEAD cccc",
      "detached",
      "",
      "worktree /repo.git",
      "bare",
    ].join("\n");
    expect(parseWorktreeList(porcelain)).toEqual(
      new Map([
        ["main", "/repo"],
        ["feat/x", "/repo-feat"],
      ]),
    );
  });

  test("handles paths with spaces", () => {
    const porcelain = "worktree /home/me/my repo\nHEAD aaaa\nbranch refs/heads/main";
    expect(parseWorktreeList(porcelain).get("main")).toBe("/home/me/my repo");
  });
});

describe("repoNameFromCommonDir", () => {
  test("names the repository the .git dir belongs to", () => {
    expect(repoNameFromCommonDir("/home/me/local-review/.git")).toBe("local-review");
  });

  test("strips the .git suffix of a bare repository", () => {
    expect(repoNameFromCommonDir("/srv/local-review.git")).toBe("local-review");
    expect(repoNameFromCommonDir("/srv/local-review.git/")).toBe("local-review");
  });
});

describe("run", () => {
  test("returns trimmed stdout", async () => {
    // Apple's build adds a suffix: "git version 2.50.1 (Apple Git-155)".
    expect(await run(["git", "--version"])).toMatch(/^git version \S+( \(.+\))?$/);
  });

  test("accepts an allowed non-zero exit", async () => {
    const dir = await mkdtemp(join(tmpdir(), "local-review-run-"));
    try {
      await writeFile(join(dir, "a.txt"), "a\n");
      await writeFile(join(dir, "b.txt"), "b\n");
      const patch = await run(["git", "diff", "--no-index", "--", "a.txt", "b.txt"], dir, [0, 1]);
      expect(patch).toContain("-a\n+b");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects a disallowed exit with the command and its stderr", async () => {
    const error = await run(["git", "rev-parse", "--verify", "no-such-ref-xyz"], tmpdir()).catch(
      (err: Error) => err,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("Command failed: git rev-parse");
    expect((error as Error).message).toContain("fatal");
  });
});
