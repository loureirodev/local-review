import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { type RestartLaunch, restartCommand, restartProgram } from "./restart-command";

const launch = (over: Partial<RestartLaunch> = {}): RestartLaunch => ({
  program: ["local-review"],
  port: 4321,
  reviewPath: "/repo/review.xml",
  source: { type: "pending", staged: false },
  loadExisting: false,
  extraArgs: [],
  ...over,
});
const posix = (over?: Partial<RestartLaunch>) => restartCommand(launch(over), "linux");
const windows = (over?: Partial<RestartLaunch>) => restartCommand(launch(over), "win32");

const BASE = "local-review --port 4321 --no-open --output-file /repo/review.xml";

describe("restartCommand", () => {
  test("pending: no mode flag", () => {
    expect(posix()).toBe(BASE);
    expect(posix({ source: { type: "pending", staged: true } })).toBe(BASE);
  });

  test("branch: the resolved base", () => {
    expect(posix({ source: { type: "branch", base: "main" } })).toBe(`${BASE} --branch main`);
  });

  test("folder: the absolute path", () => {
    expect(posix({ source: { type: "folder", path: "/repo/docs" } })).toBe(
      `${BASE} --folder /repo/docs`,
    );
  });

  test("--existing skips the branch check", () => {
    expect(posix({ loadExisting: true })).toBe(`${BASE} --existing --no-check`);
  });

  test("keeps the theme and the host when given", () => {
    expect(posix({ themeOverride: "dark" })).toBe(`${BASE} --theme dark`);
    expect(posix({ host: "0.0.0.0" })).toBe(
      "local-review --port 4321 --no-open --host 0.0.0.0 --output-file /repo/review.xml",
    );
  });

  test("git diff arguments go last, after --", () => {
    expect(posix({ themeOverride: "light", extraArgs: ["-w", "--", "src/a b.ts"] })).toBe(
      `${BASE} --theme light -- -w -- 'src/a b.ts'`,
    );
  });

  test("runs through a package runner", () => {
    expect(posix({ program: ["npx", "-y", "@loureirodev/local-review@1.2.3"] })).toStartWith(
      "npx -y @loureirodev/local-review@1.2.3 --port 4321 ",
    );
  });
});

describe("quoting", () => {
  test("POSIX: single quotes, only when needed", () => {
    expect(posix({ reviewPath: "/my repo/it's $HOME.xml" })).toEndWith(
      `--output-file '/my repo/it'\\''s $HOME.xml'`,
    );
    expect(posix({ extraArgs: [""] })).toEndWith("-- ''");
  });

  test("Windows: double quotes, only when needed", () => {
    expect(windows({ reviewPath: "C:\\repo\\review.xml" })).toEndWith(
      "--output-file C:\\repo\\review.xml",
    );
    expect(windows({ reviewPath: "C:\\my repo\\it's.xml" })).toEndWith(
      `--output-file "C:\\my repo\\it's.xml"`,
    );
    expect(windows({ extraArgs: ['-Sa "b"', "a b\\"] })).toEndWith(
      String.raw`-- "-Sa \"b\"" "a b\\"`,
    );
  });

  test("Windows: single quotes keep PowerShell from expanding a path", () => {
    expect(windows({ reviewPath: "C:\\it's $app\\review.xml" })).toEndWith(
      "--output-file 'C:\\it''s $app\\review.xml'",
    );
  });

  test("Windows: a scoped package is quoted for PowerShell", () => {
    expect(windows({ program: ["npx", "-y", "@loureirodev/local-review@1.2.3"] })).toStartWith(
      'npx -y "@loureirodev/local-review@1.2.3" ',
    );
  });

  test.skipIf(process.platform === "win32")("a POSIX shell reads back the same arguments", () => {
    const args = ["a b", "it's", '"q"', "$HOME", "`x`", "a\\b", "*", "~", "HEAD~1", "ñ", "a\nb"];
    const command = posix({ program: ["printf", "%s\\0"], extraArgs: args });
    const out = Bun.spawnSync(["sh", "-c", command]).stdout.toString().split("\0");
    expect(out.slice(-args.length - 1, -1)).toEqual(args);
  });
});

describe("restartProgram", () => {
  const PKG = "@loureirodev/local-review@1.2.3";
  let dir: string;
  let script: string;

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "local-review-restart-")));
    script = join(dir, "index.js");
    for (const path of ["bin", "other", "node_modules/.bin"]) {
      await mkdir(join(dir, path), { recursive: true });
    }
    await writeFile(script, "", { mode: 0o755 });
    await writeFile(join(dir, "other/local-review"), "", { mode: 0o755 });
    await writeFile(join(dir, "bin/node"), "", { mode: 0o755 });
    await symlink(script, join(dir, "bin/local-review"));
    await symlink(script, join(dir, "node_modules/.bin/local-review"));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const program = (env: NodeJS.ProcessEnv, onBun = false, version: string | undefined = "1.2.3") =>
    restartProgram(version, script, env, onBun);

  test.skipIf(process.platform === "win32")("installed: the command on PATH", async () => {
    expect(await program({ PATH: join(dir, "bin") })).toEqual(["local-review"]);
  });

  test.skipIf(process.platform === "win32")("anything else runs this very script", async () => {
    const onPath = (path: string) =>
      program({ PATH: [join(dir, path), join(dir, "bin")].join(delimiter) });
    expect(await onPath("other")).toEqual(["node", script]);
    expect(await onPath("node_modules/.bin")).toEqual(["node", script]);
    expect(await program({ PATH: "" })).toEqual([process.execPath, script]);
  });

  test("npx", async () => {
    const env = { npm_command: "exec", npm_lifecycle_event: "npx" };
    expect(await program(env)).toEqual(["npx", "-y", PKG]);
    expect(await restartProgram(undefined, script, env)).toEqual([
      "npx",
      "-y",
      "@loureirodev/local-review",
    ]);
  });

  test("pnpm dlx", async () => {
    expect(await program({ npm_command: "dlx" })).toEqual(["pnpm", "dlx", PKG]);
  });

  test("bunx, on the runtime it was using", async () => {
    const env = { npm_command: "exec", npm_lifecycle_event: "bunx" };
    expect(await program(env)).toEqual(["bunx", PKG]);
    expect(await program(env, true)).toEqual(["bunx", "--bun", PKG]);
  });
});
