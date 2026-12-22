import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { which } from "./which";

describe("which", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "local-review-which-"));
    await writeFile(join(dir, "tool"), "#!/bin/sh\n");
    await chmod(join(dir, "tool"), 0o755);
    await writeFile(join(dir, "plain"), "not executable\n");
    await chmod(join(dir, "plain"), 0o644);
    await mkdir(join(dir, "folder"));
  });

  afterAll(() => rm(dir, { recursive: true, force: true }));

  test("finds an executable in PATH", async () => {
    expect(await which("tool", { PATH: dir }, "linux")).toBe(join(dir, "tool"));
  });

  test("returns null for a missing command", async () => {
    expect(await which("missing", { PATH: dir }, "linux")).toBeNull();
  });

  test("skips a directory", async () => {
    expect(await which("folder", { PATH: dir }, "linux")).toBeNull();
    expect(await which(join(dir, "folder"), {}, "linux")).toBeNull();
  });

  test.skipIf(process.platform === "win32")("skips a file that is not executable", async () => {
    expect(await which("plain", { PATH: dir }, "linux")).toBeNull();
  });
});
